#!/usr/bin/env node
// BACKTEST (Dec 21). Replays the REAL scan.js over the last N days of Binance futures candles, tunes on the first 2/3 of the days
// and checks the result on the last 1/3 (days it was not tuned on). Nothing is sent, traded or written to Redis.
//
// On the VPS:   cd /opt/bot && git pull && nice -n 19 node --max-old-space-size=320 scripts/backtest.js --interval 30m --days 80 --top 50
// One side:     --side LONG or --side SHORT; for shorts:  (tunes for longs; a change must help both halves of the tune days, and keep 30%+ of the trades)
// Options:      --interval 15m|30m|1h   --days 80   --top 50   --tune 0 (only base vs live)   --refresh 1 (download candles again)
//               --exits 1   normal exits vs all-at-TP1 vs TP1 + re-enter, CRT stop move on vs off (2 full runs)
//               --ml sessions the live trades by session / 4h CRT / Asian range, and the sweep as an entry of its own
//               --ml rules    funding / premium as simple skip rules on the live rules' trades
//               --ml funding  the same models with funding rate + premium added (downloads them once)
//               --ml alphas   25 published signal formulas one by one, then in the model, with SHAP (scripts/alphas.js)
//               --ml vol      volatility forecast: skip rules and a wider stop when a wild move is coming (scripts/vol.js)
//               --ml factor   how hard a coin follows BTC as a number, and 4 skip rules on it (scripts/factor.js)
//               --ml portfolio  the live cap (2 per side) against other limits on open trades (scripts/portfolio.js)
//               --ml report   performance report at 5% and 3% risk with the live limits, and what the next 80 days could look like (scripts/report.js)
//               --ml gate     volume gate 0.3x against 0.8x, and the 1.5x stake on double-bottom longs (scripts/gate.js)
//               --ml shorts   shorts breakdown and open-trade limits (all three data sets: scripts/shorts.sh)
//               --ml regime   both sides by BTC's 7-day trend, and 4 rules on it (all three data sets: scripts/regime.sh)
//               --ml near50   skip longs less than 1.5 ATR above SMA50 (scripts/near50.js; all three data sets: scripts/near50.sh)
//               --ml longs    where the longs lose: entries, endings, other exits (scripts/longs.js)
//               --ml split    volume gate 0.5x on both sides against shorts 0.3x + longs 0.8x (scripts/split.js)
//               --ml pairs    pairs trading: two coins whose gap closes again, own strategy, only needs the candles (scripts/pairs.js)
//               --ml 1      test two models (nearest neighbours, boosted trees with transfer learning), see scripts/ml.js
//               --try "sretest=1&di=1|stopatr=1.5"  test these exact sets (| between sets) against live, no tuning (fast)
// Candles are cached in bt-cache/ (a second run downloads nothing). Full results go to bt-out/<interval>-<time>.json.
// Send the SUMMARY block it prints at the end.
'use strict';
const fs = require('fs');
const path = require('path');

const args = {}; process.argv.slice(2).forEach((a, i, all) => { if (a.startsWith('--')) args[a.slice(2)] = all[i + 1]; });
const IV = args.interval || '30m';
const DAYS = +(args.days || 80);
const TOP = +(args.top || 50);
const TUNE = args.tune !== '0';
const SKIP = Math.max(0, +(args.skip || 0)), AGO = Math.max(0, +(args.ago || 0)); // --skip 40 = leave out the 40 biggest coins; --ago 80 = end the test 80 days ago
const TAG = (SKIP ? '-skip' + SKIP : '') + (AGO ? '-ago' + AGO : '');
const SIDE = (args.side || '').toUpperCase() === 'LONG' ? 'LONG' : (args.side || '').toUpperCase() === 'SHORT' ? 'SHORT' : null; // --side LONG: tune for longs only
const IV_MS = { '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '4h': 14400e3 }[IV];
if (!IV_MS) { console.error('interval must be 15m, 30m, 1h or 4h'); process.exit(1); }
const HTF = { '15m': '1h', '30m': '4h', '1h': '4h', '4h': '1d' }[IV];
const ROOT = path.join(__dirname, '..');
const CACHE = path.join(ROOT, 'bt-cache'); const OUT = path.join(ROOT, 'bt-out');
fs.mkdirSync(CACHE, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });

// ---- settings: the bot's own .env, minus anything that could send, trade or write
try { fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n').forEach(line => { const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) {}
Object.keys(process.env).forEach(k => { if (/REDIS|^KV_|TELEGRAM|^TG_|CANDLES_|TRADE_|BINANCE|OLD_REDIS|MIGRATE/.test(k)) delete process.env[k]; });
process.env.CRON_SECRET = 'backtest'; process.env.SCAN_BUDGET_MS = String(1e9);
const TRADES_FILE = path.join(OUT, '.trades.json'); process.env.BT_TRADES_FILE = TRADES_FILE;

const realFetch = global.fetch;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = 'https://fapi.binance.com';
async function getJ(url) {
  for (let k = 0; k < 5; k++) {
    const r = await realFetch(url);
    if (r.status === 429 || r.status === 418) { const w = +(r.headers.get('retry-after') || 60); console.log('Binance busy, waiting ' + w + 's'); await sleep(w * 1000); continue; }
    if (!r.ok) throw new Error(url + ' HTTP ' + r.status);
    const used = +(r.headers.get('x-mbx-used-weight-1m') || 0); if (used > 1200) await sleep(30e3); // leave room for the live bot
    return r.json();
  }
  throw new Error('Binance kept refusing ' + url);
}
async function history(sym, iv, fromMs, toMs) { // every candle open in [fromMs, toMs), 1500 per call
  const ms = { '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '4h': 14400e3, '1d': 86400e3 }[iv], out = [];
  for (let t = fromMs; t < toMs;) {
    const rows = await getJ(`${BASE}/fapi/v1/klines?symbol=${sym}&interval=${iv}&startTime=${t}&endTime=${toMs - 1}&limit=1500`);
    if (!rows.length) break;
    out.push(...rows); t = rows[rows.length - 1][0] + ms; await sleep(700);
    if (rows.length < 1500) break;
  }
  return out.map(r => [r[0], +r[1], +r[2], +r[3], +r[4], +r[5], r[6]]); // compact: numbers only (memory), expanded when served
}

async function loadData() {
  const file = path.join(CACHE, `${IV}-${DAYS}d-top${TOP}${TAG}.json`);
  if (fs.existsSync(file) && args.refresh !== '1') { console.log('candles from cache ' + path.basename(file)); return JSON.parse(fs.readFileSync(file, 'utf8')); }
  const end = Math.floor((Date.now() - AGO * 86400e3) / IV_MS) * IV_MS;          // last closed candle
  const testStart = end - DAYS * 86400e3;
  const warm = 260 * IV_MS, htfWarm = 220 * { '1h': 3600e3, '4h': 14400e3, '1d': 86400e3 }[HTF];
  console.log('picking coins...');
  const info = await getJ(`${BASE}/fapi/v1/exchangeInfo`);
  const tick = await getJ(`${BASE}/fapi/v1/ticker/24hr`);
  const vol = {}; tick.forEach(t => { vol[t.symbol] = +t.quoteVolume; });
  const pick = info.symbols.filter(s => s.contractType === 'PERPETUAL' && s.status === 'TRADING' && s.quoteAsset === 'USDT' && s.onboardDate < testStart - htfWarm && s.symbol !== 'BTCUSDT')
    .map(s => s.symbol).sort((a, b) => (vol[b] || 0) - (vol[a] || 0)).slice(SKIP, SKIP + TOP);
  const syms = ['BTCUSDT', ...pick], data = { end, testStart, syms: pick, tick: tick.filter(t => syms.includes(t.symbol)), k: {} };
  for (const [n, s] of syms.entries()) {
    process.stdout.write(`\rdownloading ${n + 1}/${syms.length} ${s}        `);
    data.k[s + ':' + IV] = await history(s, IV, testStart - warm, end);
    data.k[s + ':' + HTF] = await history(s, HTF, testStart - htfWarm, end);
  }
  console.log('');
  fs.writeFileSync(file, JSON.stringify(data));
  return data;
}

// ---- Dec 22: funding rate + premium index (idea from the crypto case study in stefan-jansen/machine-learning-for-trading, MIT). Own cache file.
async function loadFunding(data) {
  const file = path.join(CACHE, `${IV}-${DAYS}d-top${TOP}${TAG}-funding.json`);
  if (fs.existsSync(file)) { const o = JSON.parse(fs.readFileSync(file, 'utf8')); if (o.end === data.end) { console.log('funding from cache'); return o.k; } }
  const from = data.testStart - 21 * 86400e3, k = {}, bad = [];
  for (const [n, s] of data.syms.entries()) {
    process.stdout.write(`\rfunding ${n + 1}/${data.syms.length} ${s}        `);
    const f = [], p = [];
    try {
      for (let t = from; t < data.end;) { const r = await getJ(`${BASE}/fapi/v1/fundingRate?symbol=${s}&startTime=${t}&endTime=${data.end - 1}&limit=1000`); await sleep(700); r.forEach(x => f.push([+x.fundingTime, +x.fundingRate])); if (r.length < 1000) break; t = +r[r.length - 1].fundingTime + 1; }
      for (let t = from; t < data.end;) { const r = await getJ(`${BASE}/fapi/v1/premiumIndexKlines?symbol=${s}&interval=1h&startTime=${t}&endTime=${data.end - 1}&limit=1500`); await sleep(400); r.forEach(x => p.push([+x[0] + 3600e3, +x[4]])); if (r.length < 1500) break; t = +r[r.length - 1][0] + 3600e3; } // [close time, close]
      k[s] = { f, p };
    } catch (e) { bad.push(s + ' ' + e.message); }
  }
  console.log('\nfunding loaded for ' + Object.keys(k).length + '/' + data.syms.length + ' coins' + (bad.length ? '; missing: ' + bad.join(', ').slice(0, 300) : ''));
  if (!bad.length) fs.writeFileSync(file, JSON.stringify({ end: data.end, k }));
  return k;
}
// ---- serve the history to scan.js in place of Binance (klines + 24h tickers); anything else goes out as normal
function patchFetch(data) {
  global.fetch = async (url, opts) => {
    let u = null; try { u = new URL(String(url)); } catch (e) {}
    if (u && u.hostname === 'fapi.binance.com') {
      if (u.pathname === '/fapi/v1/klines') {
        const rows = data.k[u.searchParams.get('symbol') + ':' + u.searchParams.get('interval')];
        const full = rows && rows.map(r => typeof r[1] === 'string' ? r : [r[0], String(r[1]), String(r[2]), String(r[3]), String(r[4]), String(r[5]), r[6], '0', 0, '0', '0', '0']);
        return full ? new Response(JSON.stringify(full), { status: 200, headers: { 'content-type': 'application/json' } }) : new Response('[]', { status: 400 });
      }
      if (u.pathname === '/fapi/v1/ticker/24hr') return new Response(JSON.stringify(data.tick), { status: 200 });
    }
    if (u && /api\.telegram\.org/.test(u.hostname)) return new Response('{"ok":false}', { status: 403 }); // never sends
    return realFetch(url, opts);
  };
}

let scan;
// Dec 22 FIX: "LIVE" now means the real scan link of this interval in jobs.txt (lretest, lstop, lhtf, adxmin, volx ...). Before this,
// every run used scan.js defaults, so switches that exist only in the link (e.g. 15m retest longs) were missing from the results.
// --link "a=1&b=2" uses those switches instead; --link none = scan.js defaults.
const NOT_RULES = new Set(['key', 'interval', 'pairs', 'top', 'minvol', 'window', 'dry', 'only', 'report', 'settings', 'percoin', 'perCoin', 'mintrades', 'cmlive']);
const LINK = (() => {
  let qs = null, from = '';
  if (args.link !== undefined) { qs = args.link === 'none' ? '' : args.link; from = '--link'; }
  else try {
    for (let l of fs.readFileSync(path.join(ROOT, 'jobs.txt'), 'utf8').split(/\r?\n/)) {
      l = l.replace(/#.*$/, '').trim(); if (!l) continue;
      const u = new URL(l.split(/\s+/)[1], 'http://localhost');
      if (u.pathname === '/api/scan' && u.searchParams.get('interval') === (args.linkiv || IV) && !u.searchParams.get('only') && !u.searchParams.get('report')) { qs = u.search.slice(1); from = 'jobs.txt'; break; }
    }
  } catch (e) {}
  const q = {}; new URLSearchParams(qs || '').forEach((v, k) => { if (!NOT_RULES.has(k)) q[k] = v; });
  console.log('LIVE settings from ' + (from || 'scan.js defaults (no ' + IV + ' scan link found in jobs.txt)') + ': ' + (Object.entries(q).map(([k, v]) => k + '=' + v).join(' ') || 'no extra switches'));
  return q;
})();
// Dec 21: every finished light run is saved in bt-out/.runs/, keyed by the settings, the candles and the scan.js code.
// A run that was stopped and started again with the same command skips everything already done and carries on.
const RUNS = path.join(OUT, '.runs'); fs.mkdirSync(RUNS, { recursive: true });
const CODE = require('crypto').createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'api', 'scan.js'))).digest('hex').slice(0, 12);
function runKey(data, q, env) { return require('crypto').createHash('sha1').update(JSON.stringify([IV, DAYS, TOP + TAG, data.end, CODE, ...(data.syms.length < 9 && args.ml ? [data.syms.join()] : []), Object.entries(Object.assign({}, LINK, q)).sort(), Object.entries(env || {}).sort()])).digest('hex').slice(0, 20); }
let reused = 0;
async function run(data, q, env, light) {
  const keyFile = light ? path.join(RUNS, runKey(data, q, env) + '.json') : null;
  if (keyFile && fs.existsSync(keyFile)) { try { reused++; return { body: null, trades: JSON.parse(fs.readFileSync(keyFile, 'utf8')) }; } catch (e) {} }
  const out = await runFresh(data, q, env, light);
  if (keyFile && out.trades.length) fs.writeFileSync(keyFile, JSON.stringify(out.trades));
  return out;
}
async function runFresh(data, q, env, light) {
  const saved = {}; Object.entries(env || {}).forEach(([k, v]) => { saved[k] = process.env[k]; process.env[k] = v; });
  process.env.BT_LIGHT = light ? '1' : '0';
  try { fs.unlinkSync(TRADES_FILE); } catch (e) {}
  let body = null;
  const res = { statusCode: 200, headers: {}, status(c) { this.statusCode = c; return this; }, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, json(o) { body = o; return this; }, send(o) { body = o; return this; }, end() { return this; } };
  const query = Object.assign({ interval: IV, key: 'backtest', dry: '1', pairs: data.syms.join(','), minvol: '0', top: '0', window: '5' }, LINK, q);
  try { await scan({ query, headers: {}, method: 'GET', url: '/api/scan' }, res); }
  finally { Object.entries(saved).forEach(([k, v]) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; }); }
  let trades = []; try { trades = JSON.parse(fs.readFileSync(TRADES_FILE, 'utf8')); } catch (e) {}
  return { body, trades };
}

function stat(list) {
  const rs = list.map(t => t.r).filter(r => r !== null && isFinite(r));
  const tot = rs.reduce((a, b) => a + b, 0);
  return { n: rs.length, win: rs.length ? Math.round(rs.filter(r => r > 0).length / rs.length * 1000) / 10 : 0, totalR: Math.round(tot * 10) / 10, avgR: rs.length ? Math.round(tot / rs.length * 1000) / 1000 : 0 };
}
function split(data, trades) {
  const cut = data.testStart + (data.end - data.testStart) * 2 / 3;
  const inT = trades.filter(t => t.t >= data.testStart);
  const A = inT.filter(t => t.t < cut), B = inT.filter(t => t.t >= cut), mid = data.testStart + (cut - data.testStart) / 2;
  const by = (list) => ({ all: stat(list), LONG: stat(list.filter(t => t.side === 'LONG')), SHORT: stat(list.filter(t => t.side === 'SHORT')),
    A1: list === A ? by1(A.filter(t => t.t < mid)) : null, A2: list === A ? by1(A.filter(t => t.t >= mid)) : null });
  const by1 = (list) => ({ all: stat(list), LONG: stat(list.filter(t => t.side === 'LONG')), SHORT: stat(list.filter(t => t.side === 'SHORT')) });
  const kinds = {}; inT.forEach(t => { const k = t.kind + ' ' + t.side; kinds[k] = kinds[k] || { A: [], B: [] }; kinds[k][t.t < cut ? 'A' : 'B'].push(t); });
  const pats = {}; inT.forEach(t => t.pat.forEach(p => { const k = p + ' ' + t.side; pats[k] = pats[k] || { A: [], B: [] }; pats[k][t.t < cut ? 'A' : 'B'].push(t); }));
  const two = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { A: stat(v.A), B: stat(v.B) }]));
  return { A: by(A), B: by(B), kinds: two(kinds), patterns: two(pats) };
}
const sideLine = (name, s, sd) => `${name.padEnd(30)} ${sd} tune1 ${s.A.A1[sd].n} tr ${s.A.A1[sd].totalR}R | tune2 ${s.A.A2[sd].n} tr ${s.A.A2[sd].totalR}R | TEST ${s.B[sd].n} tr ${s.B[sd].win}% ${s.B[sd].totalR}R (${s.B[sd].avgR}R/tr)`;
const line = (name, s) => `${name.padEnd(30)} A(tune): ${String(s.A.all.n).padStart(4)} tr ${String(s.A.all.win).padStart(5)}% ${String(s.A.all.totalR).padStart(7)}R | B(test): ${String(s.B.all.n).padStart(4)} tr ${String(s.B.all.win).padStart(5)}% ${String(s.B.all.totalR).padStart(7)}R   [L A ${s.A.LONG.totalR} B ${s.B.LONG.totalR} | S A ${s.A.SHORT.totalR} B ${s.B.SHORT.totalR}]`;

// candidate changes, one at a time (q = scan link switches, env = env switches); each is kept only if it helps the TUNE days
const CANDIDATES = [
  { name: 'HTF against blocks longs again', q: { htfagainst: 'block' } },
  { name: 'SMA20-cross longs back', q: { smalong: '1' } },
  { name: 'swing stop on', q: { swingstop: '1' } },
  { name: 'CRT stop move on', q: { crtstop: '1' } },
  { name: 'EMA stack for longs', q: { emastack: '1' } },
  { name: 'break rule for longs (lbreak)', q: { lbreak: '1' }, env: { PAPER_RULES: 'lmm' } },
  { name: 'measured-move rule longs (lmm)', q: { lmm: '1' }, env: { PAPER_RULES: 'lbreak' } },
  { name: 'retest shorts', q: { sretest: '1' } },
  { name: 'DI cross trigger on', q: { di: '1' } },
  { name: 'rally rule off (shorts)', q: { rally: '0' } },
  { name: 'big red candle rule off', q: { sbody: '0' } },
  { name: 'volume gate off', q: { vol: '0' } },
  { name: 'volume gate 1.1x', q: { volx: '1.1' } },
  { name: 'volume spike skip (2x)', q: { volmax: '2' } },
  { name: 'ADX min 25', q: { adxmin: '25' } },
  { name: 'ADX min off', q: { adxmin: '0' } },
  { name: 'flat HTF blocks longs', q: { htfflat: 'block' } },
  { name: 'BTC below SMA50 blocks longs', q: { btcsma: 'block' } },
  { name: 'no short after 4h CRT sweep', q: { nocrt4h: '1' } },
  { name: 'shorts need 1h CRT sweep', q: { crt1h: '1' } },
  { name: 'bad short patterns veto', q: { badpat: '1' } },
  { name: 'short structure rule', q: { structshort: '1' } },
  { name: 'BTC-follower short skip', q: { follow: '1' } },
  { name: 'stop 1.5x ATR', q: { stopatr: '1.5' } },
  { name: 'stop 2.5x ATR', q: { stopatr: '2.5' } },
  { name: 'sell-the-rally shorts', q: { spull: '1' } },
  { name: 'shorts all out at TP1', q: { stp1: '1' } },
  { name: 'shorts need 1h CRT sweep (again)', q: { crt1h: '1' } },
];

const LONG_CANDIDATES = [
  { name: 'skip long after 12-candle drop', q: { ldrop: '1' } },
  { name: 'skip long if SMA20 not rising', q: { lsmaflat: '1' } },
  { name: 'EMA stack for longs', q: { emastack: '1' } },
  { name: 'HTF against blocks longs', q: { htfagainst: 'block' } },
  { name: 'flat HTF blocks longs', q: { htfflat: 'block' } },
  { name: 'BTC below SMA50 blocks longs', q: { btcsma: 'block' } },
  { name: 'SMA20-cross longs back', q: { smalong: '1' } },
  { name: 'break rule longs (lbreak)', q: { lbreak: '1' }, env: { PAPER_RULES: 'lmm' } },
  { name: 'measured-move rule (lmm)', q: { lmm: '1' }, env: { PAPER_RULES: 'lbreak' } },
  { name: 'pattern stop longs (lstop)', q: { lstop: '1' } },
  { name: 'strict HTF longs (lhtf)', q: { lhtf: '1' } },
  { name: 'pullback entry longs', q: { pull: '1' } },
  { name: 'sweep entry', q: { sweep: '1' } },
  { name: 'DI cross trigger on', q: { di: '1' } },
  { name: 'volume gate off', q: { vol: '0' } },
  { name: 'volume gate 1.1x', q: { volx: '1.1' } },
  { name: 'volume spike skip (2x)', q: { volmax: '2' } },
  { name: 'ADX min off', q: { adxmin: '0' } },
  { name: 'ADX min 25', q: { adxmin: '25' } },
  { name: 'swing stop on', q: { swingstop: '1' } },
  { name: 'CRT stop move on', q: { crtstop: '1' } },
  { name: 'stop 1.5x ATR', q: { stopatr: '1.5' } },
  { name: 'stop 2.5x ATR', q: { stopatr: '2.5' } },
];
async function tuneSide(data, sd) { // a change is kept only if the side improves on the tune days AND neither half of them gets worse, and it keeps 30%+ of the trades
  let best = { q: {}, env: {} }; const live = split(data, (await run(data, {}, {}, true)).trades); let cur = live; const kept = [];
  console.log(sideLine('LIVE settings now', live, sd));
  const list = sd === 'LONG' ? LONG_CANDIDATES : CANDIDATES;
  for (let pass = 1; pass <= 2; pass++) {
    let changed = false;
    for (const c of list) {
      if (kept.includes(c.name)) continue;
      const q = Object.assign({}, best.q, c.q), env = Object.assign({}, best.env, c.env || {});
      const s = split(data, (await run(data, q, env, true)).trades);
      const ok = s.A[sd].totalR >= cur.A[sd].totalR + 1 && s.A.A1[sd].totalR >= cur.A.A1[sd].totalR - 1 && s.A.A2[sd].totalR >= cur.A.A2[sd].totalR - 1 && s.A[sd].n >= 0.3 * live.A[sd].n;
      console.log(sideLine((ok ? '+ ' : '  ') + c.name, s, sd));
      if (ok) { best = { q, env }; cur = s; kept.push(c.name); changed = true; }
    }
    if (!changed) break;
  }
  const full = await run(data, best.q, best.env, false), fs2 = split(data, full.trades);
  const file = path.join(OUT, `${IV}-${sd}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ interval: IV, side: sd, kept, q: best.q, env: best.env, live, tuned: fs2, patterns: fs2.patterns, kinds: fs2.kinds }, null, 1));
  const pats = Object.entries(fs2.patterns).filter(([k, v]) => k.endsWith(sd) && v.A.n >= 15 && v.B.n >= 8).sort((x, y) => (y[1].A.avgR + y[1].B.avgR) - (x[1].A.avgR + x[1].B.avgR)).slice(0, 6).map(([k, v]) => `${k}: tune ${v.A.n} tr ${v.A.avgR}R/tr, test ${v.B.n} tr ${v.B.avgR}R/tr`).join('\n  ');
  console.log(`\n======== ${sd} SUMMARY (send this) ========`);
  if (reused) console.log(reused + ' runs reused from an earlier (stopped) run');
  console.log(sideLine('LIVE now', live, sd)); console.log(sideLine('TUNED', fs2, sd));
  console.log('kept: ' + (kept.join(', ') || 'none'));
  console.log('link switches: ' + (Object.entries(best.q).map(([k, v]) => '&' + k + '=' + v).join('') || '-') + (Object.keys(best.env).length ? '  env: ' + JSON.stringify(best.env) : ''));
  console.log('by trigger: ' + Object.entries(fs2.kinds).filter(([k]) => k.endsWith(sd)).map(([k, v]) => `${k} tune ${v.A.totalR}R test ${v.B.totalR}R`).join(' | '));
  console.log('patterns:\n  ' + (pats || '-'));
  console.log(`BETTER THAN LIVE ON UNSEEN DAYS: ${fs2.B[sd].totalR > live.B[sd].totalR ? 'YES' : 'NO'} (${fs2.B[sd].totalR}R vs ${live.B[sd].totalR}R)`);
  console.log('full results: ' + file);
}

(async () => {
  const t0 = Date.now();
  const data = await loadData();
  console.log(`${IV}: ${data.syms.length} coins, test days ${new Date(data.testStart).toISOString().slice(0, 10)} to ${new Date(data.end).toISOString().slice(0, 10)} (tune = first 2/3, test = last 1/3)`);
  patchFetch(data);
  scan = require('../api/scan.js');
  if (SIDE && !args.try) { await tuneSide(data, SIDE); process.exit(0); }
  if (args.ml === 'pairs') { // no replay of the bot: a separate strategy on the same candles
    for (const k of Object.keys(data.k)) if (!k.endsWith(':' + IV)) delete data.k[k];
    const pn = require('./alphas.js').panel(data.k, ['BTCUSDT', ...data.syms], IV, IV_MS); data.k = {}; if (global.gc) global.gc();
    console.log('\n======== PAIRS (send this) ========\n' + require('./pairs.js').report(pn, data.testStart, data.end).lines.join('\n')); process.exit(0);
  }
  if (args.ml) { // --ml 1: nearest neighbours and boosted trees (with transfer learning), see scripts/ml.js. Backtest only.
    const EX = args.mlexits === 'live' ? {} : { stimestop: '0', sstopmove: '0', ltimestop: '12' }; // the per-side exits (Dec 22); --mlexits live = exits as in the link
    const WIDE = { lretest: '2', sretest: '1', di: '1', lbreak: '0', lmm: '0', lhtf: '0', htfflat: 'paper', htfagainst: 'paper', btcsma: 'paper', ldrop: '0', lsmaflat: '0', emastack: '0', vol: '0', volmax: '0', adxmin: '0', rally: '0', sbody: '0', badpat: '0', structshort: '0', nocrt4h: '0', crt1h: '0', follow: '0', cooldown: '0' };
    // 8 coins at a time, so the server's 512 MB is enough next to the live bot; each batch is saved, a stopped run carries on
    const all = data.syms, batched = async (q, name) => { let out = []; for (let i = 0; i < all.length; i += 8) { data.syms = all.slice(i, i + 8); const r = (await run(data, q, {}, true)).trades;
      for (const t of r) if (t.t >= data.testStart) out.push({ t: t.t, e: t.e, side: t.side, sym: t.sym, kind: t.kind, r: t.r, f: t.f, pat: (t.pat || []).includes('crt1h') ? ['crt1h'] : [], db: (t.pat || []).includes('double') ? 1 : 0, ...(args.ml === 'longs' || args.ml === 'shorts' || args.ml === 'pool' ? { tp: t.tp, st: t.st } : {}) }); if (global.gc) global.gc(); console.log(`${name}: ${Math.min(i + 8, all.length)}/${all.length} coins, ${out.length} trades`); } data.syms = all; return out; };
    if (args.ml === 'pool') { // live rules on one data set, saved for scripts/plan.js (SAFER MIX and COIN PICK)
      const list = await batched({ vol: '1', volx: '0.5', lnear50: '0', ...Object.fromEntries(new URLSearchParams(typeof args.set === 'string' ? args.set : '')) }, args.set ? 'live rules, ' + args.set : '1/1 live rules');
      for (const k of Object.keys(data.k)) if (!k.endsWith(':' + IV)) delete data.k[k];
      const pn = require('./alphas.js').panel(data.k, ['BTCUSDT', ...data.syms], IV, IV_MS); data.k = {}; if (global.gc) global.gc();
      fs.writeFileSync(args.json, JSON.stringify(require('./plan.js').pool(list, pn, data.syms, data.testStart, data.end, args.title))); process.exit(0);
    }
    if (args.ml === 'shorts') { // shorts breakdown + open-trade limits, one data set at a time, see scripts/shorts.js
      const G = require('./shorts.js'), sets = {};
      for (const [i, g] of (args.only === 'live' ? G.RUNS.slice(0, 1) : G.RUNS).entries()) sets[g.name] = await batched({ vol: '1', volx: '0.5', lnear50: '0', ...g.q }, `${i + 1}/${args.only === 'live' ? 1 : G.RUNS.length} ${g.name}`);
      for (const k of Object.keys(data.k)) if (!k.endsWith(':' + IV)) delete data.k[k];
      const pn = require('./alphas.js').panel(data.k, ['BTCUSDT', ...data.syms], IV, IV_MS); data.k = {}; if (global.gc) global.gc();
      fs.writeFileSync(args.json, JSON.stringify(G.one(sets, pn, data.syms, data.testStart, data.end, args.title))); process.exit(0);
    }
    if (args.ml === 'regime') { // both sides by BTC's 7-day trend, see scripts/regime.js. Same replay as near50 'no skip', so its saved runs are reused.
      const G = require('./regime.js'), list = await batched({ vol: '1', volx: '0.5', lnear50: '0' }, '1/1 live rules'), btc = data.k['BTCUSDT:1h'];
      for (const k of Object.keys(data.k)) if (!k.endsWith(':' + IV)) delete data.k[k];
      const pn = require('./alphas.js').panel(data.k, ['BTCUSDT', ...data.syms], IV, IV_MS); data.k = {}; if (global.gc) global.gc();
      const day = x => new Date(x).toISOString().slice(0, 10), R = G.report(list, pn, btc, data.syms, data.testStart, data.end, `${args.title || 'MARKET MOOD'}: ${day(data.testStart)} to ${day(data.end)}`);
      if (args.json) fs.writeFileSync(args.json, JSON.stringify(R.out)); console.log('\n' + R.lines.join('\n')); process.exit(0);
    }
    if (args.ml === 'near50') { // skip longs close above SMA50, see scripts/near50.js
      const G = require('./near50.js'), sets = {};
      for (const [i, x] of G.LEVELS.entries()) sets[x] = await batched({ vol: '1', volx: '0.5', lnear50: x }, `${i + 1}/${G.LEVELS.length} ${x === '0' ? 'no skip' : 'skip under ' + x + ' ATR'}`);
      for (const k of Object.keys(data.k)) if (!k.endsWith(':' + IV)) delete data.k[k];
      const pn = require('./alphas.js').panel(data.k, ['BTCUSDT', ...data.syms], IV, IV_MS); data.k = {}; if (global.gc) global.gc();
      const day = x => new Date(x).toISOString().slice(0, 10), title = `${args.title || 'NEAR SMA50'}: ${data.syms.length} coins, ${day(data.testStart)} to ${day(data.end)}`;
      console.log('\n' + G.report(sets, pn, data.syms, data.testStart, data.end, title).lines.join('\n')); process.exit(0);
    }
    if (args.ml === 'longs') { // where the 15m longs lose: by entry, by how they end, and with other exits
      const G = require('./longs.js'), sets = {};
      for (const [i, g] of G.RUNS.entries()) sets[g.name] = await batched({ vol: '1', volx: '0.5', ...g.q }, `${i + 1}/${G.RUNS.length} ${g.name}`);
      for (const k of Object.keys(data.k)) if (!k.endsWith(':' + IV)) delete data.k[k];
      const paths = G.paths(sets[G.RUNS[0].name], data.k, IV_MS), pn = require('./alphas.js').panel(data.k, ['BTCUSDT', ...data.syms], IV, IV_MS); data.k = {}; if (global.gc) global.gc();
      console.log('long exits in the live link: time stop ' + (LINK.ltimestop ?? 'default') + ', stop move ' + (LINK.lstopmove ?? 'default'));
      console.log('\n======== LONGS (send this) ========\n' + G.report(sets, pn, paths, data.syms, data.testStart, data.end).lines.join('\n')); process.exit(0);
    }
    if (args.ml === 'split') { // 0.5x on both sides (the owner's choice) against shorts 0.3x + longs 0.8x
      const G = require('./split.js'), sets = {};
      for (const [i, g] of G.GATES.entries()) sets[g.name] = await batched({ vol: '1', volx: g.short, volxl: g.long, volxs: g.short }, `${i + 1}/${G.GATES.length} ${g.name}`);
      for (const k of Object.keys(data.k)) if (!k.endsWith(':' + IV)) delete data.k[k];
      const pn = require('./alphas.js').panel(data.k, ['BTCUSDT', ...data.syms], IV, IV_MS); data.k = {}; if (global.gc) global.gc();
      console.log('\n======== SPLIT GATE (send this) ========\n' + G.report(sets, pn, data.syms, data.testStart, data.end).lines.join('\n')); process.exit(0);
    }
    if (args.ml === 'gate') { // the link's own exits; only the volume gate changes between the runs
      const G = require('./gate.js'), sets = {}; console.log('volume gate in the live link right now: ' + (LINK.vol === '0' ? 'off' : LINK.volx || 'not set (code default 0.8)'));
      for (const g of G.GATES) sets[g] = await batched(g === '0' ? { vol: '0' } : { volx: g, vol: '1' }, G.GATES.indexOf(g) + 1 + '/4 volume gate ' + (g === '0' ? 'off' : g + 'x'));
      for (const k of Object.keys(data.k)) if (!k.endsWith(':' + IV)) delete data.k[k];
      const pn = require('./alphas.js').panel(data.k, ['BTCUSDT', ...data.syms], IV, IV_MS); data.k = {}; if (global.gc) global.gc();
      console.log('\n======== GATE + DOUBLE BOTTOM (send this) ========\n' + G.report(sets, pn, data.syms, data.testStart, data.end).lines.join('\n')); process.exit(0);
    }
    const own = await batched(EX, 'live rules'), wide = args.ml === 'rules' || args.ml === 'sessions' || args.ml === 'portfolio' || args.ml === 'report' ? [] : await batched(Object.assign({}, WIDE, EX), 'all setups');
    if (args.ml === 'sessions') { // sessions + 4h CRT, see scripts/sessions.js (15m candles only)
      if (IV !== '15m') { console.error('--ml sessions needs --interval 15m'); process.exit(1); }
      for (const k of Object.keys(data.k)) if (!k.endsWith(':15m')) delete data.k[k]; if (global.gc) global.gc();
      const rep = require('./sessions.js').report(own, data.k, data.syms, data.testStart, data.end, scan.__test.crtAt); console.log('\n======== SESSIONS + CRT (send this) ========\n' + rep.lines.join('\n')); process.exit(0);
    }
    if (args.ml === 'vol') { // one extra replay with a 1.4x wider stop, then scripts/vol.js
      const wider = await batched(Object.assign({}, EX, { stopatr: String(+(1.4 * +(LINK.stopatr || (IV === '15m' ? 2.5 : 2))).toFixed(2)) }), 'wider stop');
      for (const k of Object.keys(data.k)) if (!k.endsWith(':' + IV)) delete data.k[k];
      const pn = require('./alphas.js').panel(data.k, ['BTCUSDT', ...data.syms], IV, IV_MS); data.k = {}; if (global.gc) global.gc(); console.log('forecasting...');
      console.log('\n======== VOLATILITY (send this) ========\n' + require('./vol.js').report(own, wide, wider, pn, data.testStart, data.end).lines.join('\n')); process.exit(0);
    }
    if (args.ml === 'factor') { // no extra replay: uses the saved live-rule trades and all setups
      for (const k of Object.keys(data.k)) if (!k.endsWith(':' + IV)) delete data.k[k];
      const pn = require('./alphas.js').panel(data.k, ['BTCUSDT', ...data.syms], IV, IV_MS); data.k = {}; if (global.gc) global.gc();
      console.log('\n======== BTC FACTOR (send this) ========\n' + require('./factor.js').report(own, wide, pn, data.testStart, data.end).lines.join('\n')); process.exit(0);
    }
    if (args.ml === 'portfolio' || args.ml === 'report') { // only the live-rule trades are needed
      for (const k of Object.keys(data.k)) if (!k.endsWith(':' + IV)) delete data.k[k];
      const pn = require('./alphas.js').panel(data.k, ['BTCUSDT', ...data.syms], IV, IV_MS); data.k = {}; if (global.gc) global.gc();
      console.log('\n======== ' + (args.ml === 'report' ? 'REPORT' : 'PORTFOLIO') + ' (send this) ========\n' + require('./' + args.ml + '.js').report(own, pn, data.syms, data.testStart, data.end).lines.join('\n')); process.exit(0);
    }
    if (args.ml === 'alphas') { // 25 formulas alone, then as model inputs in 4 walk-forward tests, plus SHAP
      for (const k of Object.keys(data.k)) if (!k.endsWith(':' + IV)) delete data.k[k];
      const A = require('./alphas.js'), pn = A.panel(data.k, data.syms, IV, IV_MS); data.k = {}; if (global.gc) global.gc();
      A.attach(pn, [own, wide], id => process.stdout.write(`\rformula ${A.IDS.indexOf(id) + 1}/${A.IDS.length}   `)); pn.P = []; if (global.gc) global.gc(); console.log('\ntesting the models...');
      console.log('\n======== FORMULAS (send this) ========\n' + A.report(own, wide, data.testStart, data.end).lines.join('\n')); process.exit(0);
    }
    data.k = {}; if (global.gc) global.gc();
    const M = require('./ml.js');
    if (args.ml === 'rules') { const g = M.fundingFeatures(await loadFunding(data)); own.forEach(t => { t.g = g(t); }); console.log('\n======== FUNDING RULES (send this) ========\n' + M.rulesReport(own, data.testStart, data.end).lines.join('\n')); process.exit(0); }
    if (args.ml === 'funding') { const F = await loadFunding(data), g = M.fundingFeatures(F); for (const l of [own, wide]) l.forEach(t => { t.g = g(t); }); console.log(`trades with funding data: ${own.filter(t => t.g).length}/${own.length} live rules, ${wide.filter(t => t.g).length}/${wide.length} all setups`); }
    const rep = M.report(own, wide, data.testStart, data.end, args.ml === 'funding');
    console.log('\n======== MODELS (send this) ========\n' + rep.lines.join('\n'));
    process.exit(0);
  }
  if (args.exits) { // --exits 1: normal TP1-3 plan vs close-all-at-TP1 vs close-at-TP1-and-re-enter, with the CRT stop move on and off
    const cut = data.testStart + (data.end - data.testStart) * 2 / 3;
    const ex = (list, key) => { const v = list.map(t => t[key]).filter(x => x !== null && x !== undefined && isFinite(x)); const tot = v.reduce((a, b) => a + b, 0); return `${v.length} tr ${tot.toFixed(1)}R (${v.length ? (tot / v.length).toFixed(3) : 0}R/tr)`; };
    console.log('\n======== EXITS (send this) ========');
    for (const [name, q] of [['CRT stop move as live now', {}], ['CRT stop move OFF', { crtstop: '0' }]]) {
      const tr = (await runFresh(data, q, {}, false)).trades.filter(t => t.t >= data.testStart && t.x2 !== null);
      console.log('\n' + name);
      const kc = {}; tr.forEach(t => { const k = t.kind + ' ' + t.side; kc[k] = kc[k] || [0, 0]; kc[k][0]++; kc[k][1] += t.r || 0; });
      console.log('  trade types: ' + Object.entries(kc).map(([k, v]) => `${k} ${v[0]} tr ${v[1].toFixed(1)}R`).join(' | '));
      for (const sd of ['LONG', 'SHORT']) for (const [pn, pl] of [['tune', tr.filter(t => t.side === sd && t.t < cut)], ['TEST', tr.filter(t => t.side === sd && t.t >= cut)]]) {
        console.log(`  ${sd} ${pn.padEnd(4)}  normal ${ex(pl, 'r')} | all at TP1 ${ex(pl, 'x1')} | TP1 + re-enter ${ex(pl, 'x2')}`);
      }
    }
    process.exit(0);
  }
  const rows = [];
  let best = { q: {}, env: {}, name: 'LIVE settings now' };
  let cur = split(data, (await run(data, {}, {}, true)).trades); const live = cur; rows.push(line('LIVE settings now', cur));
  console.log(rows[0]);
  if (args.try) { // fixed sets only, light runs, no tuning
    console.log('\n======== TRY (send this) ========');
    console.log(line('LIVE now', live));
    for (const set of String(args.try).split('|')) {
      const q = Object.fromEntries(new URLSearchParams(set.replace(/^&/, '')));
      const env = {}; Object.keys(q).filter(k => /^[A-Z_]+$/.test(k)).forEach(k => { env[k] = q[k]; delete q[k]; });
      const s = split(data, (await run(data, q, env, true)).trades);
      console.log(line(set.slice(0, 30), s));
      console.log('    by trigger: ' + Object.entries(s.kinds).map(([k, v]) => `${k} A ${v.A.totalR} B ${v.B.totalR}`).join(' | '));
    }
    process.exit(0);
  }
  const kept = [];
  if (TUNE) for (let pass = 1; pass <= 2; pass++) {
    let changed = false;
    for (const c of CANDIDATES) {
      if (kept.includes(c.name)) continue;
      const q = Object.assign({}, best.q, c.q), env = Object.assign({}, best.env, c.env || {});
      const s = split(data, (await run(data, q, env, true)).trades);
      const ok = s.A.all.n >= 40 && s.A.all.totalR >= cur.A.all.totalR + 1;
      const l = line((ok ? '+ ' : '  ') + c.name, s); console.log(l); rows.push(l);
      if (ok) { best = { q, env }; cur = s; kept.push(c.name); changed = true; }
    }
    if (!changed) break;
  }
  // full runs (paper tests, bandit and cluster model included) for live and for the tuned set
  const fullLive = await run(data, {}, {}, false);
  const fullBest = kept.length ? await run(data, best.q, best.env, false) : fullLive;
  const sBest = split(data, fullBest.trades), sLive = split(data, fullLive.trades);
  const pick = (b) => b && b.body ? { stats: b.body.stats, banditShadow: b.body.banditShadow, model: b.body.model, clusterModel: b.body.clusterModel, learning: b.body.learning && b.body.learning.bySide, blockedShadow: b.body.blockedShadow, patternShadow: b.body.patternShadow } : null;
  const file = path.join(OUT, `${IV}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ interval: IV, days: DAYS, coins: data.syms, live: { split: sLive, scan: pick(fullLive) }, tuned: { kept, q: best.q, env: best.env, split: sBest, scan: pick(fullBest) }, rows }, null, 1));
  const sideVerdict = (sd) => { const a = sBest.A[sd], b = sBest.B[sd]; return `${sd}: tune ${a.n} tr ${a.avgR}R/tr, test ${b.n} tr ${b.avgR}R/tr -> ${a.avgR > 0 && b.avgR > 0 ? 'KEEP ON' : 'OFF (paper)'}`; };
  const topKinds = Object.entries(sBest.kinds).map(([k, v]) => `${k}: A ${v.A.n} tr ${v.A.totalR}R, B ${v.B.n} tr ${v.B.totalR}R`).join('\n  ');
  const goodPats = Object.entries(sBest.patterns).filter(([, v]) => v.A.n >= 15 && v.B.n >= 8).sort((x, y) => (y[1].A.avgR + y[1].B.avgR) - (x[1].A.avgR + x[1].B.avgR)).slice(0, 8).map(([k, v]) => `${k}: A ${v.A.n} tr ${v.A.avgR}R/tr, B ${v.B.n} tr ${v.B.avgR}R/tr`).join('\n  ');
  console.log('\n======== SUMMARY (send this) ========');
  console.log(`${IV}, ${DAYS} days, ${data.syms.length} coins, ${Math.round((Date.now() - t0) / 60000)} min`);
  console.log(line('LIVE now', sLive));
  console.log(line('TUNED', sBest));
  console.log('kept changes: ' + (kept.length ? kept.join(', ') : 'none'));
  console.log('link switches: ' + (Object.entries(best.q).map(([k, v]) => '&' + k + '=' + v).join('') || '-') + (Object.keys(best.env).length ? '  env: ' + JSON.stringify(best.env) : ''));
  console.log(sideVerdict('LONG')); console.log(sideVerdict('SHORT'));
  console.log('by trigger:\n  ' + topKinds);
  console.log('best patterns (both periods):\n  ' + (goodPats || '-'));
  const bs = fullBest.body && fullBest.body.banditShadow; if (bs) console.log(`bandit: flat ${bs.flatR}R vs bandit ${bs.banditR}R`);
  const cm = fullBest.body && fullBest.body.clusterModel; if (cm && cm.paperTest) console.log('cluster model paper test: ' + JSON.stringify(cm.paperTest).slice(0, 300));
  console.log('PROFITABLE ON UNSEEN DAYS: ' + (sBest.B.all.totalR > 0 ? 'YES' : 'NO') + ` (test days ${sBest.B.all.totalR}R vs live settings ${sLive.B.all.totalR}R)`);
  console.log('full results: ' + file);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
