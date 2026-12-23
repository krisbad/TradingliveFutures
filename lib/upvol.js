// UP-VOLUME, PAPER TEST (Dec 23, owner: "yes build the paper test"). Places NO orders. Every day at 00:00 UTC (3am Nairobi): of the 40 biggest coins over $30M a day
// (without BTC) buy the ones with the largest share of the last week's volume in rising 15m candles, short the ones with the smallest, equal money, for 7 days.
// A new basket starts every day, so 7 run side by side, each with a seventh of the money. Two versions: 5 and 10 a side.
// Backtest (scripts/crowd/d3.js, upv.js, 2022 | 23 | 24 | 25 | Jan-Nov 26, % at 1x): 10 a side -7 | +11 | +22 | +46 | +44%; 5 a side -8 | +7 | +31 | +62 | +56%. Promising, not proven.
// Result = % on the money at 1x, after 0.14% per changed coin (against the basket of 7 days before) and real funding. Only data from before 00:00 decides.
// Redis: upv:cur = the open baskets, upv:log = finished ones. Telegram: once at the start, then every Monday. Off: env UPVOL_PAPER=0.
'use strict';
const SW = require('./strongweak.js'), DAY = 864e5, MIN = 6e4, HOLD = 7, F = 'https://fapi.binance.com', SIDES = [5, 10];
async function get(p) { const r = await fetch(F + p, { signal: AbortSignal.timeout(20000) }); if (!r.ok) { const e = new Error('Binance HTTP ' + r.status + ' ' + p.split('?')[0]); e.status = r.status; throw e; } return r.json(); }
const q = s => encodeURIComponent(s);
async function each(list, f, n = 4) { for (let i = 0; i < list.length; i += n) await Promise.all(list.slice(i, i + n).map(f)); }
// share of the volume of the 672 closed 15m candles before d that traded while the price rose (close over the close before)
function share(k) { let up = 0, dn = 0; for (let i = 1; i < k.length; i++) { const a = +k[i - 1][4], b = +k[i][4], v = +k[i][7]; if (b > a) up += v; else if (b < a) dn += v; } return k.length >= 650 && up + dn > 0 ? up / (up + dn) : NaN; }
async function upShare(s, d) { let k; try { k = await get(`/fapi/v1/klines?symbol=${q(s)}&interval=15m&startTime=${d - 672 * 15 * MIN}&endTime=${d - 1}&limit=672`); } catch (e) { if (e.status === 400) return NaN; throw e; } return share((Array.isArray(k) ? k : []).filter(x => +x[0] < d)); }
// big: strongweak.biggest(), x: { sym: share }
function pick(big, x, d) {
  const c = big.filter(b => b.s !== 'BTCUSDT' && b.v >= 30e6).slice(0, 40).filter(b => x[b.s] >= 0).sort((a, b) => x[b.s] - x[a.s]), sets = {}, px = {}; if (c.length < 20) return null;
  for (const n of SIDES) { const L = c.slice(0, n), S = c.slice(-n); sets[n] = { L: L.map(b => b.s), S: S.map(b => b.s) }; [...L, ...S].forEach(b => { px[b.s] = b.o; }); }
  return { day: d, sets, px };
}
async function result(b) { // price 7 days later and the funding paid while holding: not the payment at the moment of entry, but the one at the end
  const e = b.day + HOLD * DAY, end = {}, fund = {};
  await each(Object.keys(b.px), async s => { let k = []; try { k = await get(`/fapi/v1/klines?symbol=${q(s)}&interval=1d&startTime=${b.day}&endTime=${e - 1}&limit=${HOLD + 1}`); } catch (x) { if (x.status !== 400) throw x; } end[s] = k.length ? +k[k.length - 1][4] : b.px[s]; // removed by Binance: last price
    try { fund[s] = (await get(`/fapi/v1/fundingRate?symbol=${q(s)}&startTime=${b.day + MIN}&endTime=${e + MIN}&limit=1000`)).reduce((a, x) => a + +x.fundingRate, 0); } catch (x) { if (x.status !== 400) throw x; } });
  return SW.settle(b, end, fund, b.prev);
}
let done = 0, busy = false, nextTry = 0;
async function run(redis, send, now = Date.now()) {
  const d = Math.floor(now / DAY) * DAY; if (process.env.UPVOL_PAPER === '0' || done === d || busy || now < nextTry || now < d + 5 * MIN) return null; busy = true;
  try {
    const cur = JSON.parse((await redis([['GET', 'upv:cur']]))[0] || 'null'); if (cur && cur.day === d) { done = d; return null; }
    if ((await redis([['SET', 'upv:lock:' + d, '1', 'NX', 'EX', '900']]))[0] !== 'OK') { nextTry = now + 10 * MIN; return null; }
    const open = cur ? cur.open : [], due = open.filter(b => b.day + HOLD * DAY <= d), fin = []; for (const b of due) fin.push({ day: b.day, res: await result(b), sets: b.sets });
    const big = SW.biggest(await SW.rows(d), d), x = {};
    await each(big.filter(b => b.v >= 30e6).slice(0, 41).map(b => b.s), async s => { x[s] = await upShare(s, d); });
    const next = pick(big, x, d); if (!next) throw new Error('too few coins with 15m data'); const old = due.find(b => b.day === d - HOLD * DAY); next.prev = old ? old.sets : null;
    const cmds = [['SET', 'upv:cur', JSON.stringify({ day: d, open: [...open.filter(b => !due.includes(b)), next] })], ...fin.map(f => ['RPUSH', 'upv:log', JSON.stringify(f)])]; await redis(cmds); done = d;
    if (!cur || new Date(d).getUTCDay() === 1) { const log = ((await redis([['LRANGE', 'upv:log', '0', '-1']]))[0] || []).map(v => { try { return JSON.parse(v); } catch (e) { return null; } }).filter(Boolean); await send(message(next, log, d, !cur)); }
    return { day: d, fin };
  } catch (e) { nextTry = now + 15 * MIN; throw e; } finally { busy = false; }
}
const pc = v => (v > 0 ? '+' : '') + v.toFixed(1) + '%', nm = s => s.replace(/USDT$/, '');
function fall(a) { let s = 0, t = 0, d = 0; for (const v of a) { s += v; t = Math.max(t, s); d = Math.max(d, t - s); } return d; }
function message(next, log, d, first) {
  const L = ['📈 UP-VOLUME · weekly baskets, paper test, NOT traded', ''];
  if (log.length) { L.push('On the money in it, after costs:'); for (const n of SIDES) { const a = log.filter(x => x.res[n]), sum = l => l.reduce((s, x) => s + x.res[n].r / HOLD, 0), w = a.filter(x => x.day + HOLD * DAY > d - 7 * DAY), v = sum(w); L.push(`${v > 0 ? '✅' : '❌'} ${n} coins a side: last 7 days ${pc(v)} (${w.length} basket${w.length === 1 ? '' : 's'} finished) · so far ${pc(sum(a))} in ${a.length} basket${a.length === 1 ? '' : 's'}, worst fall ${fall(a.map(x => x.res[n].r / HOLD)).toFixed(1)}%`); } L.push(''); }
  else L.push(first ? 'Started today. Each basket runs 7 days, so the first results come after a week.' : 'No basket has finished yet: each one runs 7 days.', '');
  const b = next.sets[10]; L.push('Newest basket, 10 a side:', `🟢 Buy, most volume on rising candles: ${b.L.map(nm).join(', ')}`, `🔴 Short, least of it: ${b.S.slice().reverse().map(nm).join(', ')}`, '', 'A new basket every day, a message every Monday. Judge it after 2 to 3 months.'); return L.join('\n');
}
module.exports = { run, pick, share, upShare, result, message, _reset: () => { done = 0; nextTry = 0; busy = false; } };
