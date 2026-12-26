// See pause30.sh (made from why30.js, with only the history of that moment). Redis: reads only (every other command is dropped here, before it leaves). Telegram and signed Binance calls: refused.
'use strict';
const fs = require('fs'), path = require('path'), BOT = process.env.BOT || '/opt/bot', LOG = console.log, real = global.fetch, RD = Date, API = process.env.MD_API || 'https://fapi.binance.com';
const SECRET = /KEY|SECRET|TOKEN|PASS|URL|EMAIL|CHAT|HOOK|MAIL|PATH|HOME/;
// what the running bot was started with (pm2 keeps old values), then .env, as server.js does it
const pm = {}; try { for (const p of fs.readdirSync('/proc').filter(x => /^\d+$/.test(x))) { let c = ''; try { c = fs.readFileSync(`/proc/${p}/cmdline`, 'utf8'); if (!/server\.js/.test(c) || fs.readlinkSync(`/proc/${p}/cwd`) !== fs.realpathSync(BOT)) continue; fs.readFileSync(`/proc/${p}/environ`, 'utf8').split('\0').forEach(l => { const i = l.indexOf('='); if (i > 0) pm[l.slice(0, i)] = l.slice(i + 1); }); break; } catch (e) {} } } catch (e) {}
const used = new Set(); for (const d of ['api', 'lib']) for (const f of fs.readdirSync(path.join(BOT, d)).filter(x => /\.js$/.test(x))) for (const m of fs.readFileSync(path.join(BOT, d, f), 'utf8').matchAll(/process\.env\.([A-Z0-9_]+)/g)) used.add(m[1]);
const rule = k => (used.has(k) || /^(SIDES|SHORT_RULES|LONG_RULES)_/.test(k)) && !SECRET.test(k);
const env = {}; try { fs.readFileSync(path.join(BOT, '.env'), 'utf8').split('\n').forEach(l => { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) {}
const show = o => Object.keys(o).filter(rule).sort().map(k => k + '=' + o[k]).join(' ') || 'none';
LOG('Settings the bot was started with: ' + show(pm)); LOG('Settings in .env: ' + show(env));
Object.entries({ ...env, ...Object.fromEntries(Object.entries(pm).filter(([k]) => used.has(k) || k in env)) }).forEach(([k, v]) => { process.env[k] = v; });
Object.assign(process.env, { SCAN_BUDGET_MS: '1000000000' }); const MU=(process.env.CANDLES_URL||'').replace(/\/+$/,''),MK=process.env.CANDLES_KEY||''; delete process.env.CANDLES_URL; if (!process.env.CRON_SECRET) process.env.CRON_SECRET = 'x';
const RU = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '', READ = /^(GET|MGET|HGET|HMGET|HGETALL|HLEN|HEXISTS|EXISTS|SCAN|SMEMBERS|SISMEMBER|LRANGE|LLEN|ZRANGE|ZREVRANGE|ZRANGEBYSCORE|ZCARD|ZSCORE|ZMSCORE|TTL)$/i;
const MOM = process.argv[2] ? JSON.parse(process.argv[2]) : [['12-21 20:29', 'CHIP'], ['12-22 02:29', 'SUI'], ['12-22 07:29', 'C POL PYTH TIA WIF'], ['12-22 12:59', 'AVAX NEAR XRP'], ['12-22 13:29', 'CHZ'], ['12-24 10:59', 'ESPORTS']];
const close = s => RD.UTC(2026, 11, +s.slice(3, 5), +s.slice(6, 8), +s.slice(9, 11)) + 6e4 - 3 * 36e5, nap = ms => new Promise(r => setTimeout(r, ms)), IV = { '15m': 9e5, '30m': 18e5, '1h': 36e5, '4h': 144e5, '1d': 864e5 };
let now = 0; const J = (o, c = 200) => new Response(JSON.stringify(o), { status: c });
async function kl(s, iv, end, lim) { for (let i = 0; i < 4; i++) { try { const r = await real(`${API}/fapi/v1/klines?symbol=${encodeURIComponent(s)}&interval=${iv}&endTime=${end}&limit=${lim}`, { headers: { 'User-Agent': 'Mozilla/5.0' } }); if (r.ok) return await r.json(); } catch (e) {} await nap(700); } return []; }
let tick = [], dropped = 0, later = 0; const ASOF = process.env.ASOF === '1', HB = iv => iv === '15m' ? 9e5 : 18e5; // ASOF=1: only trades that had finished before that moment and were in the log by then
global.fetch = async (u, o) => {
  const s = String(u);
  if (RU && s.startsWith(RU)) { const b = JSON.parse(o.body), many = Array.isArray(b[0]), L = many ? b : [b], ok = L.filter(c => READ.test(c[0])); dropped += L.length - ok.length;
    let got = []; if (ok.length) { const r = await real(u, { ...o, body: JSON.stringify(many ? ok : ok[0]) }); if (!r.ok) return r; const x = await r.json(); got = many ? x : [x]; }
    if (ASOF && now) ok.forEach((c, i) => { if (/^HMGET$/i.test(c[0]) && c[1] === 'tlh' && got[i] && got[i].result) got[i].result = got[i].result.map(v => { try { const r = JSON.parse(v); return r && r.t + (r.held || 0) > now - 25e3 - HB(r.iv) ? (later++, null) : v; } catch (e) { return v; } }); });
    const out = L.map(c => READ.test(c[0]) ? got.shift() : { result: null }); return J(many ? out : out[0]); }
  const U = new URL(s);
  if (U.pathname === '/fapi/v1/klines') { const sy = U.searchParams.get('symbol'), iv = U.searchParams.get('interval'), lim = +U.searchParams.get('limit') || 499, T = now - 25e3, a = await kl(sy, iv, T - 1, lim); if (!a.length) return J([], 400);
    const l = a[a.length - 1]; // candle still open at that moment: only what had traded by then
    if (l[6] >= T) { const m = (await kl(sy, '15m', T - 1, 20)).filter(x => x[0] >= l[0]); l[4] = m[m.length - 1][4]; l[2] = '' + Math.max(...m.map(x => +x[2])); l[3] = '' + Math.min(...m.map(x => +x[3])); l[5] = '' + m.reduce((q, x) => q + +x[5], 0); }
    else a.push([l[6] + 1, l[4], l[4], l[4], l[4], '0', l[6] + IV[iv], '0', 0, '0', '0', '0']); return J(a.slice(-lim)); }
  if (U.pathname === '/fapi/v1/ticker/24hr') return J(tick);
  return J({}, 503);
};
global.Date = class extends RD { constructor(...a) { a.length ? super(...a) : super(now); } static now() { return now; } };
// what the bot itself wrote down every 6 hours about its 30m pauses, and what the new log line says
async function past() {
  try { const r = await real(RU.replace(/\/+$/, '') + '/pipeline', { method: 'POST', headers: { Authorization: 'Bearer ' + (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN), 'Content-Type': 'application/json' }, body: JSON.stringify([['LRANGE', 'lm:hist:30m', '0', '-1']]) }), l = ((await r.json())[0].result || []).map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(x => x && x.t >= RD.UTC(2026, 11, 20, 12)).sort((a, b) => a.t - b.t);
    LOG('\nSAVED EVERY 6 HOURS (30m): day and time, average of shorts, p = how many sides and coins were paused'); { const o = l.map(x => `${new RD(x.t + 108e5).toISOString().slice(8, 16).replace('T', ' ')} ${x.shortR}R p${x.paused}`); for (let i = 0; i < o.length; i += 3) LOG(o.slice(i, i + 3).join(' | ')); }; if (!l.length) LOG('   nothing found'); } catch (e) { LOG('   not readable: ' + String(e.message).slice(0, 80)); }
  try { const f = path.join(process.env.PM2_HOME || path.join(process.env.HOME || '/root', '.pm2'), 'logs/bot-out.log'), x = fs.readFileSync(f, 'utf8').split('\n').filter(y => y.includes('[shorts30]')); LOG(`\nNEW LOG LINE, last of ${x.length}:`); x.slice(-3).forEach(y => LOG('   ' + y.slice(y.indexOf('[shorts30]') + 11).slice(0, 330))); } catch (e) { LOG('no log file'); }
}
(async () => {
if (!ASOF) {
  // helper price server (Render) against Binance itself, right now
  if (!MU || !MK) LOG('Helper price server: not used by this bot'); else {
    const md = async q => { try { const r = await real(MU + q, { headers: { 'x-md-key': MK }, signal: AbortSignal.timeout(9000) }); return r.ok ? await r.json() : null; } catch (e) { return null; } };
    const bn = async q => { try { const r = await real(API + q, { headers: { 'User-Agent': 'Mozilla/5.0' } }); return r.ok ? await r.json() : null; } catch (e) { return null; } };
    const C = 'BTC XRP AVAX NEAR SUI CHZ TIA WIF POL PYTH LINK DOGE ESPORTS ENA'.split(' ').map(x => x + 'USDT'); let bad = [], n = 0, no = 0;
    for (const s of C) for (const iv of ['30m', '4h']) { const q = `/fapi/v1/klines?symbol=${s}&interval=${iv}&limit=60`, [a, b] = await Promise.all([md(q), bn(q)]); if (!a || !b) { no++; continue; } const T = RD.now() - 5e3, B = b.filter(x => x[6] < T), A = new Map(a.map(x => [+x[0], x])); n++;
      const w = B.filter(x => { const y = A.get(+x[0]); return !y || +y[4] !== +x[4] || Math.abs(+y[5] - +x[5]) > 1e-6 * +x[5]; }); if (w.length) bad.push(`${s} ${iv} ${w.length} wrong${w.includes(B[B.length - 1]) ? ', also the newest' : ''}`); }
    const [ta, tb] = await Promise.all([md('/fapi/v1/ticker/24hr'), bn('/fapi/v1/ticker/24hr')]); let off = 0, m = 0; if (ta && tb) { const P = new Map(tb.map(x => [x.symbol, +x.lastPrice])); for (const x of ta) if (P.get(x.symbol) > 0) { m++; if (Math.abs(+x.lastPrice / P.get(x.symbol) - 1) > 0.005) off++; } }
    LOG(`Helper price server against Binance now: ${n} candle lists compared, ${bad.length} with wrong candles, ${no} not readable; prices more than 0.5% off: ${ta && tb ? off + ' of ' + m : 'not readable'}`); bad.slice(0, 8).forEach(x => LOG('      ' + x)); }
  } else await past();
  now = close(MOM[0][0]); const scan = require(path.join(BOT, 'api/scan.js')); console.log = () => {}; console.error = () => {}; LOG('');
  for (const [t, cs] of MOM) {
    now = close(t) + 25e3; const S = cs.split(' ').map(x => x + 'USDT'); tick = []; for (const s of ['BTCUSDT', ...S]) { const a = await kl(s, '30m', now - 25e3 - 1, 1); if (a[0]) tick.push({ symbol: s, quoteVolume: '300000000', lastPrice: a[0][4], priceChangePercent: '0' }); }
    let b = null; const res = { statusCode: 200, headersSent: false, setHeader() {}, getHeader() {}, status() { return this; }, json(o) { b = o; return this; }, send(o) { b = o; return this; }, end() { return this; } };
    await scan({ query: { interval: '30m', key: process.env.CRON_SECRET, dry: '1', pairs: S.join(','), minvol: '0', window: '29', volx: '0.8', top: '150', autotrade: '0' }, headers: {}, method: 'GET', url: '/api/scan' }, res);
    b = b || {}; const sg = (b.signals || []).map(x => typeof x === 'string' ? x : x.sym + ' ' + x.side); const why = {}; (b.skipped || []).forEach(x => { const k = x.replace(/^[^:]+: (SHORT |LONG )?/, '').replace(/\(([^)]*)\)/, (m, y) => '(' + y.replace(' trades, avg ', ' tr, ') + ')'); (why[k] = why[k] || []).push(x.split(':')[0].replace('USDT', '')); });
    LOG(`${t} SENDS ${sg.map(x => x.replace('USDT SHORT', '')).join(' ') || 'NOTHING'}` + Object.entries(why).map(([k, v]) => ` | ${v.join(' ')}: ${k}`).join(''));
    { const L = b.learning || {}, z = (L.sides || L.bySide || {}).SHORT || L.short || L.SHORT; if (z) LOG(`   shorts known then: ${z.trades}, avg ${z.avgR}R`); }
    if (b.error || b.redisErr) LOG('      error: ' + (b.error || b.redisErr));
  }
  if (process.env.QUIET !== '1') LOG(`\nNothing was sent, traded or saved (${dropped} writes were blocked).`); process.exit(0);
})().catch(e => { LOG('ERROR ' + (e.stack || e).toString().slice(0, 400)); process.exit(1); });
