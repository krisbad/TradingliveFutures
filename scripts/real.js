#!/usr/bin/env node
// REAL ACCOUNT vs PLAN (Dec 22).  On the VPS:  cd /opt/bot && node scripts/real.js --days 7
// Every real Binance trade is matched to the bot alert it came from, and that alert is replayed on the candles with the account's own exit
// rules. The gap is split into: entry price, fees, funding, exits. Also: alerts that were never traded, and trades with no alert (by hand).
// READ ONLY: it can only send GET requests to Binance, and writes nothing to Redis.
'use strict';
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '..');
const SPLIT_AT = Date.UTC(2026, 11, 22, 7, 21); // the per-side exits went live on the account (shorts: stop stays, no time stop; longs: 3 h time stop)
const NO_TS = Date.UTC(2026, 11, 22, 21, 5); // from here on longs have no time stop
const BAR = { '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3 };

// fills -> positions (one-way mode). A position runs from flat to flat; fills that close something opened before the window are ignored.
function positions(fills) {
  const out = []; let p = null;
  for (const f of [...fills].sort((a, b) => a.time - b.time || a.id - b.id)) {
    let q = +f.qty; const s = f.side === 'BUY' ? 1 : -1, px = +f.price; let fee = +f.fee || 0, pnl = +f.realizedPnl || 0;
    if (!p) { if (Math.abs(pnl) > 0) continue; p = { sym: f.symbol, oid: f.orderId, side: s === 1 ? 'LONG' : 'SHORT', s, t0: f.time, pos: 0, oq: 0, on: 0, cq: 0, cn: 0, pnl: 0, fee: 0, exits: [] }; }
    if (s === p.s) { p.pos += q; p.oq += q; p.on += q * px; p.fee += fee; continue; }
    const c = Math.min(q, p.pos), part = c / q; p.pos -= c; p.cq += c; p.cn += c * px; p.pnl += pnl; p.fee += fee * part; p.t1 = f.time; p.exits.push([f.time, px, c]);
    if (p.pos < p.oq * 1e-6) { p.closed = true; out.push(p); p = null; if (q - c > 1e-12 * q && part < 0.999999) p = { sym: f.symbol, oid: f.orderId, side: s === 1 ? 'LONG' : 'SHORT', s, t0: f.time, pos: q - c, oq: q - c, on: (q - c) * px, cq: 0, cn: 0, pnl: 0, fee: fee * (1 - part), exits: [] }; }
  }
  if (p) out.push(p);
  return out.map(x => Object.assign(x, { entry: x.on / x.oq, exit: x.cq ? x.cn / x.cq : null }));
}
// the alert replayed on closed candles from its own candle on. Same order as api/scan.js: time stop, then stop, then targets. Returns gross R.
function replay(a, k, rule) {
  const long = a.side === 'LONG', d = long ? 1 : -1, R = Math.abs(a.entry - a.stop), bar = BAR[a.iv], t0 = Math.ceil(a.t / bar) * bar, tps = [a.tp1, a.tp2, a.tp3];
  const c = k.filter(x => x.t >= t0); let stop = a.stop, tp = 0, got = 0; const left = () => (3 - tp) / 3, r = p => d * (p - a.entry) / R;
  for (let j = 0; j < c.length; j++) {
    const x = c[j];
    if (rule.ts > 0 && tp === 0 && j >= rule.ts) { const rr = r(c[j - 1].c); if (rr >= 0.5 && j < rule.ts * 2) { const lk = a.entry + d * 0.3 * R; if (d * (lk - stop) > 0) stop = lk; } else return { r: got + rr, why: 'time stop', tp, end: c[j - 1].t + bar }; }
    if (long ? x.l <= stop : x.h >= stop) return { r: got + left() * r(stop), why: tp ? 'stop after TP' + tp : 'stop', tp, end: x.t + bar };
    let n = tp; tps.forEach((v, m) => { if (long ? x.h >= v : x.l <= v) n = Math.max(n, m + 1); });
    if (n > tp) { for (let m = tp; m < n; m++) got += r(tps[m]) / 3; tp = n; if (tp === 3) return { r: got, why: 'TP3', tp, end: x.t + bar }; if (rule.sm > 0) { const ns = tp >= 2 ? a.tp1 : a.entry; if (d * (ns - stop) > 0) stop = ns; } }
  }
  return { r: c.length ? got + left() * r(c[c.length - 1].c) : 0, why: 'still open', tp, open: true };
}
const ruleAt = (side, t) => t < SPLIT_AT ? { sm: 1, ts: 0 } : side === 'SHORT' ? { sm: 0, ts: 0 } : { sm: 1, ts: t < NO_TS ? 12 : 0 };
function match(pos, alerts) { // the latest alert on that coin and side sent before the fill, at most 70 min earlier (pullback limits wait up to 60)
  const used = new Set();
  for (const p of pos) { const c = alerts.filter(a => !used.has(a) && a.sym === p.sym && a.side === p.side && p.t0 >= a.t - 5000 && p.t0 - a.t <= 70 * 60e3).sort((x, y) => (y.iv === '15m') - (x.iv === '15m') || y.t - x.t)[0]; if (c) { used.add(c); p.a = c; } }
  return alerts.filter(a => !used.has(a));
}
// $ gap between plan and reality on the SAME size: real net = plan + entry + exits + fees + funding (adds up exactly)
function explain(p, sim) {
  const d = p.side === 'LONG' ? 1 : -1, risk = p.oq * Math.abs(p.a.entry - p.a.stop), plan = sim.r * risk, entry = d * (p.a.entry - p.entry) * p.oq, net = p.pnl - p.fee + p.fund;
  return { risk, plan, entry, fees: -p.fee, fund: p.fund, exits: p.pnl - plan - entry, net };
}
// Binance allows 2400 weight a minute per IP address and the live bot shares it (Dec 23: this report hit the limit). So at most about 600 a minute here, and a long
// wait when Binance says it is too much. A ban message stops the report at once.
const WEIGHT = { '/fapi/v1/income': 30, '/fapi/v1/userTrades': 5, '/fapi/v1/klines': 5 };
function pacer(req, nap, perMin = 600) { let next = 0; return async (p, q, signed) => { for (let k = 0; ; k++) { const w = next - Date.now(); if (w > 0) await nap(w); next = Math.max(next, Date.now()) + (WEIGHT[p] || 1) * 60000 / perMin;
  try { return await req(p, q, signed); } catch (e) { const m = String(e.message || e); if (/banned/i.test(m) || k >= 3 || !/-1003|too many requests/i.test(m)) throw e; process.stdout.write('\rBinance is busy, waiting 90 seconds      '); await nap(90000); } } }; }
// Who opened it (Dec 23): Binance puts its own label on orders from its apps (android_, ios_, web_ ...). Orders without one came through the API key: the bot, or
// the old trade buttons on our site. first = the oldest alert in the journal: before it, "no alert" says nothing about who traded.
const label = id => { const m = /^(android|ios|web|electron|mac|windows|h5|lite)[_-]/i.exec(String(id || '')); return m ? 'app' : /autoclose|settlement/i.test(String(id || '')) ? 'binance' : id ? 'api' : '?'; };
const GROUPS = [['bot', 'matched to a bot alert'], ['app', 'NO ALERT: opened in the Binance app or website'], ['api', 'NO ALERT: through the API key (bot re-entry or our old trade buttons)'], ['old', 'through the API key before the journal began (bot or buttons, unknown)'], ['?', 'NO ALERT: Binance gave no label']];
const groupOf = (p, first) => p.a ? 'bot' : p.who === 'app' ? 'app' : p.who === 'api' ? (p.t0 < first ? 'old' : 'api') : '?';
function who(pos, first) {
  const closed = pos.filter(p => p.closed), net = p => p.pnl - p.fee + p.fund, L = ['WHO OPENED THEM: trades, USDT, won'], one = l => `${l.length} tr ${usd(sum(l, net))}, ${l.filter(p => net(p) > 0).length} won`;
  for (const [k, n] of GROUPS) { const l = closed.filter(p => groupOf(p, first) === k); if (l.length) L.push(`${n}`, `  ${one(l)} (longs ${one(l.filter(p => p.side === 'LONG'))}; shorts ${one(l.filter(p => p.side === 'SHORT'))})`); }
  const hb = closed.filter(p => p.a && p.who === 'app'); if (hb.length) L.push(`of the matched ones, opened by hand in the app: ${one(hb)}`); L.push(`the journal begins ${day(first)}`);
  L.push('', 'BY DAY (Nairobi): bot alerts | app | API without alert'); const D = {}; for (const p of closed) { const d = day(p.t0).slice(0, 5), g = groupOf(p, first), i = g === 'bot' ? 0 : g === 'app' ? 1 : 2; (D[d] = D[d] || [[], [], []])[i].push(p); }
  for (const d of Object.keys(D).sort()) L.push(`  ${d}: ${D[d].map(l => l.length ? `${l.length} ${usd(sum(l, net))}` : '-').join(' | ')}`);
  const rest = closed.filter(p => !p.a && net(p) < 0).sort((a, b) => net(a) - net(b)); if (rest.length) L.push('', 'the 6 biggest losses without an alert:', ...rest.slice(0, 6).map(p => `  ${day(p.t0)} ${p.sym.replace('USDT', '')} ${p.side} ${usd(net(p))}, $${p.on.toFixed(0)} size, held ${((p.t1 - p.t0) / 3600e3).toFixed(1)} h, ${p.who === 'app' ? 'app' : p.who === 'api' ? 'API' : 'no label'}`));
  return L;
}
const usd = v => (v >= 0 ? '+' : '-') + Math.abs(v).toFixed(2), sum = (l, f) => l.reduce((s, x) => s + f(x), 0), day = t => new Date(t + 3 * 3600e3).toISOString().slice(5, 16).replace('T', ' ');

function report(pos, missed, logs, days) {
  const L = [], closed = pos.filter(p => p.closed), bot = closed.filter(p => p.a && p.sim), hand = closed.filter(p => !p.a), net = p => p.pnl - p.fee + p.fund;
  const wl = l => { const w = l.filter(p => net(p) > 0), x = l.filter(p => net(p) <= 0); return `${l.length} trades, ${usd(sum(l, net))} USDT, ${w.length}W/${x.length}L, avg win ${usd(w.length ? sum(w, net) / w.length : 0)}, avg loss ${usd(x.length ? sum(x, net) / x.length : 0)}`; };
  L.push(`last ${days} days, closed trades: ${wl(closed)}`, `  from bot alerts: ${wl(bot)}`, `  no alert found (by hand, re-entries): ${wl(hand)}`, `  still open now: ${pos.length - closed.length}`);
  for (const [nm, l] of [['LONG', bot.filter(p => p.side === 'LONG')], ['SHORT', bot.filter(p => p.side === 'SHORT')], ['ALL', bot]]) {
    if (!l.length) continue; const s = k => sum(l, p => p.x[k]);
    L.push('', `${nm} (${l.length} bot trades): plan ${usd(s('plan'))} -> real ${usd(s('net'))} USDT`, `  entry price ${usd(s('entry'))} | exits ${usd(s('exits'))} | fees ${usd(s('fees'))} | funding ${usd(s('fund'))}`);
  }
  if (bot.length) { const e = bot.map(p => p.x); L.push(`  costs per trade: ${(sum(bot, p => p.fee) / sum(bot, p => p.on) * 100).toFixed(3)}% fees, entry ${(-sum(e, x => x.entry) / sum(bot, p => p.on) * 100).toFixed(3)}% worse than the alert (backtest assumes 0.14% in total)`);
    L.push('', 'biggest gaps, plan vs real:'); [...bot].sort((a, b) => Math.abs(b.x.net - b.x.plan) - Math.abs(a.x.net - a.x.plan)).slice(0, 8).forEach(p => L.push(`  ${day(p.t0)} ${p.sym.replace('USDT', '')} ${p.side} ${p.a.iv}: plan ${usd(p.x.plan)} (${p.sim.why}) real ${usd(p.x.net)} | entry ${usd(p.x.entry)} exits ${usd(p.x.exits)}`)); }
  const m = missed.filter(a => a.sim), md = m.filter(a => !a.sim.open), rr = l => `${l.length} alerts, ${l.reduce((s, a) => s + a.sim.r - 0.14 / (Math.abs(a.entry - a.stop) / a.entry * 100), 0).toFixed(1)}R`;
  L.push('', `15m alerts NOT traded: ${rr(m)} after costs (finished ones: ${rr(md)}; longs ${rr(m.filter(a => a.side === 'LONG'))}; shorts ${rr(m.filter(a => a.side === 'SHORT'))})`);
  const why = {}; for (const a of m) { const g = logs.find(o => o.sym === a.sym && Math.abs(o.at - a.t) < 70 * 60e3 && (o.skip || o.error)); const w = g ? String(g.skip || g.error).replace(/[-+]?\d[\d.]*/g, '#').slice(0, 60) : 'reason not in the log any more'; (why[w] = why[w] || []).push(a); }
  Object.entries(why).sort((a, b) => b[1].length - a[1].length).slice(0, 6).forEach(([w, l]) => L.push(`  ${w}: ${rr(l)}`));
  return L;
}
module.exports = { pacer, who, label, groupOf, positions, replay, match, explain, report, ruleAt, SPLIT_AT };

if (require.main === module) (async () => {
  const args = {}; process.argv.slice(2).forEach((a, i, all) => { if (a.startsWith('--')) args[a.slice(2)] = all[i + 1]; });
  const days = Math.max(1, Math.min(30, +(args.days || 7))), now = Date.now(), from = now - days * 864e5, nap = ms => new Promise(r => setTimeout(r, ms));
  try { fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n').forEach(l => { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) {}
  const { redis, loadKey } = require('../api/auth.js'), { client } = require('../lib/stopmove.js');
  const users = (await redis([['SMEMBERS', 'aut:on']]))[0] || []; if (!users.length) throw new Error('nobody has auto-trade switched on');
  const [ks] = await redis([['ZRANGEBYSCORE', 'jrz', String(from - 2 * 3600e3), '+inf']]); const js = ks && ks.length ? (await redis([['HMGET', 'jr', ...ks]]))[0] : [];
  const alerts = (js || []).map(v => { try { return JSON.parse(v); } catch (e) { return null; } }).filter(a => a && BAR[a.iv] && a.entry > 0 && a.stop > 0 && a.tp1 > 0 && a.tp2 > 0 && a.tp3 > 0 && !a.late);
  console.log(`${alerts.length} alerts in the journal`);
  for (const [n, email] of users.entries()) {
    const key = await loadKey(email); if (!key) { console.log('user ' + (n + 1) + ': no saved Binance key'); continue; }
    const B = client(key); await B.sync(); const get = pacer((p, q, signed) => B.req('GET', p, q, signed), nap); // GET only
    const inc = []; for (let a = from; a < now; a += 7 * 864e5) { let s = a; const e = Math.min(now, a + 7 * 864e5 - 1); for (;;) { const r = await get('/fapi/v1/income', { startTime: s, endTime: e, limit: 1000 }); inc.push(...r); if (r.length < 1000) break; s = +r[r.length - 1].time + 1; } }
    const syms = [...new Set(inc.filter(x => x.symbol && /REALIZED_PNL|COMMISSION/.test(x.incomeType)).map(x => x.symbol))]; let bnb = 0;
    const pos = [];
    for (const [i, sym] of syms.entries()) {
      process.stdout.write(`\rreading ${i + 1}/${syms.length} ${sym}          `); const f = [];
      for (let a = from; a < now; a += 7 * 864e5) { let s = a; const e = Math.min(now, a + 7 * 864e5 - 1); if (!inc.some(x => x.symbol === sym && +x.time >= a - 6e4 && +x.time <= e + 6e4)) continue; for (;;) { const r = await get('/fapi/v1/userTrades', { symbol: sym, startTime: s, endTime: e, limit: 1000 }); f.push(...r); if (r.length < 1000) break; s = +r[r.length - 1].time + 1; } }
      for (const x of f) { x.fee = +x.commission; if (x.commissionAsset === 'BNB') { bnb = bnb || +(await get('/fapi/v1/ticker/price', { symbol: 'BNBUSDT' }, false)).price; x.fee *= bnb; } }
      const seen = new Set(), P = positions(f.filter(x => !seen.has(x.id) && seen.add(x.id)));
      P.forEach(p => { p.fund = sum(inc.filter(x => x.symbol === sym && x.incomeType === 'FUNDING_FEE' && x.time >= p.t0 && x.time <= (p.closed ? p.t1 : now) + 1000), x => +x.income); }); pos.push(...P);
    }
    for (const [i, p] of pos.entries()) { process.stdout.write(`\rwho opened it ${i + 1}/${pos.length}          `); try { p.who = label((await get('/fapi/v1/order', { symbol: p.sym, orderId: p.oid })).clientOrderId); } catch (e) { p.who = '?'; } }
    const missed = match(pos, alerts).filter(a => a.iv === '15m' && a.t >= Math.max(from, 0)), cache = {};
    for (const a of [...pos.filter(p => p.a).map(p => p.a), ...missed]) {
      const id = a.sym + a.iv; if (!cache[id]) { const all = []; let s = from - 3 * 3600e3; for (;;) { const r = await get('/fapi/v1/klines', { symbol: a.sym, interval: a.iv, startTime: Math.floor(s), limit: 1000 }, false); all.push(...r); if (r.length < 1000) break; s = +r[r.length - 1][0] + 1; } cache[id] = all.filter(x => +x[6] < now).map(x => ({ t: +x[0], h: +x[2], l: +x[3], c: +x[4] })); }
      a.sim = replay(a, cache[id], ruleAt(a.side, a.t));
    }
    pos.forEach(p => { if (p.a) { p.sim = p.a.sim; p.x = explain(p, p.sim); } });
    const [lg] = await redis([['LRANGE', 'aut:log:' + email, '0', '49']]), logs = (lg || []).map(v => { try { const o = JSON.parse(v); o.at = Date.parse(String(o.at).replace(' UTC', 'Z').replace(' ', 'T')); return o; } catch (e) { return null; } }).filter(Boolean);
    console.log('\n\n======== REAL vs PLAN (send this) ========\n' + report(pos, missed, logs, days).join('\n'));
    console.log('\n======== WHO TRADED (send this too) ========\n' + who(pos, alerts.length ? Math.min(...alerts.map(a => a.t)) : now).join('\n'));
  }
  process.exit(0);
})().catch(e => { console.error('\nstopped: ' + (e.message || e)); process.exit(1); });
