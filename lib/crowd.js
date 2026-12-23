// AGAINST THE CROWD, PAPER TEST (Dec 23, owner: "build on paper"). Places NO orders. Every day at 00:00 UTC (3am Nairobi): of the 40 biggest coins over $30M a day
// (without BTC) buy the ones where the fewest accounts are long and short the ones where the most are, equal money, for 24 hours. Two versions: 5 and 10 a side.
// Backtest (scripts/crowd/, 2022 | 23 | 24 | 25 | Jan-Oct 26, % at 1x): 5 a side +50 | +86 | +2 | +70 | +109, fall 31%; 10 a side +35 | +37 | +9 | +38 | +84, fall 18%.
// Result = % on the money at 1x, after 0.14% per changed coin and real funding. Only data from before 00:00 decides, so a late start changes nothing.
// Redis: crowd:cur = the open day, crowd:big = its 40 coins, crowd:log = finished days. Telegram: once at the start, then every Monday. Off: env CROWD_PAPER=0.
'use strict';
const SW = require('./strongweak.js'), DAY = 864e5, MIN = 6e4, F = 'https://fapi.binance.com', SIDES = [5, 10];
async function get(p) { const r = await fetch(F + p, { signal: AbortSignal.timeout(20000) }); if (!r.ok) { const e = new Error('Binance HTTP ' + r.status + ' ' + p.split('?')[0]); e.status = r.status; throw e; } return r.json(); }
const q = s => encodeURIComponent(s);
async function each(list, f, n = 4) { for (let i = 0; i < list.length; i += n) await Promise.all(list.slice(i, i + n).map(f)); }
// long accounts / short accounts, the last 5-minute value known at time d
async function ratio(s, d) { let l; try { l = await get(`/futures/data/globalLongShortAccountRatio?symbol=${q(s)}&period=5m&startTime=${d - 60 * MIN}&endTime=${d}&limit=30`); } catch (e) { if (e.status === 400) return NaN; throw e; } const k = (Array.isArray(l) ? l : []).filter(x => +x.timestamp <= d).sort((a, b) => b.timestamp - a.timestamp)[0]; return k ? +k.longShortRatio : NaN; }
// big: strongweak.biggest(), x: { sym: ratio }
function pick(big, x, d) {
  const c = big.filter(b => b.s !== 'BTCUSDT' && b.v >= 30e6).slice(0, 40).filter(b => x[b.s] > 0).sort((a, b) => x[a.s] - x[b.s]), sets = {}, px = {}; if (c.length < 20) return null;
  for (const n of SIDES) { const L = c.slice(0, n), S = c.slice(-n); sets[n] = { L: L.map(b => b.s), S: S.map(b => b.s) }; [...L, ...S].forEach(b => { px[b.s] = b.o; }); }
  return { day: d, sets, px };
}
async function result(cur) { // price 24 h later and the funding paid while holding: not the payment at the moment of entry, but the one at the end
  const e = cur.day + DAY, end = {}, fund = {};
  await each(Object.keys(cur.px), async s => { let k = []; try { k = await get(`/fapi/v1/klines?symbol=${q(s)}&interval=1d&startTime=${cur.day}&endTime=${e - 1}&limit=2`); } catch (x) { if (x.status !== 400) throw x; } end[s] = k.length ? +k[k.length - 1][4] : cur.px[s]; // removed by Binance: last price
    try { fund[s] = (await get(`/fapi/v1/fundingRate?symbol=${q(s)}&startTime=${cur.day + MIN}&endTime=${e + MIN}&limit=100`)).reduce((a, x) => a + +x.fundingRate, 0); } catch (x) { if (x.status !== 400) throw x; } });
  return SW.settle(cur, end, fund, cur.prev);
}
let done = 0, busy = false, nextTry = 0;
async function run(redis, send, now = Date.now()) {
  const d = Math.floor(now / DAY) * DAY; if (process.env.CROWD_PAPER === '0' || done === d || busy || now < nextTry || now < d + 5 * MIN) return null; busy = true;
  try {
    const cur = JSON.parse((await redis([['GET', 'crowd:cur']]))[0] || 'null'); if (cur && cur.day === d) { done = d; return null; }
    if ((await redis([['SET', 'crowd:lock:' + d, '1', 'NX', 'EX', '900']]))[0] !== 'OK') { nextTry = now + 10 * MIN; return null; }
    const res = cur ? await result(cur) : null, big = SW.biggest(await SW.rows(d), d), x = {};
    await each(big.filter(b => b.v >= 30e6).slice(0, 41).map(b => b.s), async s => { x[s] = await ratio(s, d); });
    const next = pick(big, x, d); if (!next) throw new Error('too few coins with crowd data'); next.prev = cur && cur.day === d - DAY ? cur.sets : null;
    const cmds = [['SET', 'crowd:cur', JSON.stringify(next)], ['SET', 'crowd:big', JSON.stringify({ day: d, l: big.filter(b => b.s !== 'BTCUSDT' && b.v >= 30e6).slice(0, 40).map(b => b.s) })]]; // crowd:big is for lib/crowdlong.js
    if (res) cmds.push(['RPUSH', 'crowd:log', JSON.stringify({ day: cur.day, res, sets: cur.sets })]); await redis(cmds); done = d;
    if (!cur || new Date(d).getUTCDay() === 1) { const log = ((await redis([['LRANGE', 'crowd:log', '0', '-1']]))[0] || []).map(v => { try { return JSON.parse(v); } catch (e) { return null; } }).filter(Boolean); await send(message(next, log, d)); }
    return { day: d, res };
  } catch (e) { nextTry = now + 15 * MIN; throw e; } finally { busy = false; }
}
const pc = v => (v > 0 ? '+' : '') + v.toFixed(1) + '%', nm = s => s.replace(/USDT$/, '');
function fall(a) { let s = 0, t = 0, d = 0; for (const v of a) { s += v; t = Math.max(t, s); d = Math.max(d, t - s); } return d; }
function message(next, log, d) {
  const L = ['👥 AGAINST THE CROWD · daily paper test, NOT traded', ''];
  if (log.length) { L.push('On the money in it, after costs:'); for (const n of SIDES) { const a = log.filter(x => x.res[n]), sum = l => l.reduce((s, x) => s + x.res[n].r, 0), w = a.filter(x => x.day >= d - 7 * DAY), v = sum(w); L.push(`${v > 0 ? '✅' : '❌'} ${n} coins a side: last ${w.length} day${w.length === 1 ? '' : 's'} ${pc(v)} · so far ${pc(sum(a))} in ${a.length} day${a.length === 1 ? '' : 's'}, worst fall ${fall(a.map(x => x.res[n].r)).toFixed(1)}%`); } L.push(''); } else L.push('Started today. The first result comes on Monday, 3am Nairobi.', '');
  const b = next.sets[10]; L.push('Today, 10 a side:', `🟢 Buy, the crowd avoids them: ${b.L.map(nm).join(', ')}`, `🔴 Short, the crowd is long: ${b.S.slice().reverse().map(nm).join(', ')}`, '', 'New coins every day, a message every Monday. Judge it after 2 to 3 months.'); return L.join('\n');
}
module.exports = { run, pick, ratio, result, message, _reset: () => { done = 0; nextTry = 0; busy = false; } };
