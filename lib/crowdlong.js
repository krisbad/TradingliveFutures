// CROWD PILED IN, PAPER TEST for 15m longs (Dec 23, owner: yes). Blocks nothing and places no orders. Every 4 hours the 40 biggest coins (the day's list of lib/crowd.js,
// without BTC) are ranked by how many accounts are long. Finished 15m trades are then split: entered while the coin was in the top quarter (crowd piled in), the lowest
// quarter (crowd avoids it) or between. Backtest (scripts/crowd/ideas.js, a close copy of the live long rules, 2022-26): piled in 469 trades -96R, minus in every
// period; avoided 530 trades -23R. No such gap for shorts, they are only counted as a check.
// Redis: crowd:big = list of the day (lib/crowd.js), crowd:hist = { start of the 4 hours: { coin: place 0..1 } }, kept 120 days. Off: env CROWD_LONG=0.
'use strict';
const STEP = 144e5, DAY = 864e5, MIN = 6e4, GOAL = 100, HIGH = 0.75, LOW = 0.25;
const stepOf = t => Math.floor(t / STEP) * STEP;
function places(x) { // x: { coin: long accounts / short accounts }
  const l = Object.keys(x).filter(s => x[s] > 0).sort((a, b) => x[a] - x[b]); return l.length < 20 ? null : Object.fromEntries(l.map((s, i) => [s, +(i / (l.length - 1)).toFixed(3)]));
}
let done = 0, busy = false, nextTry = 0;
async function run(redis, now = Date.now(), ratio = require('./crowd.js').ratio) {
  const t = stepOf(now); if (process.env.CROWD_LONG === '0' || done === t || busy || now < nextTry) return null; busy = true;
  try {
    const [has, raw] = await redis([['HEXISTS', 'crowd:hist', String(t)], ['GET', 'crowd:big']]); if (+has) { done = t; return null; }
    const big = JSON.parse(raw || 'null'); if (!big || t - big.day > 2 * DAY) { nextTry = now + 10 * MIN; return null; } // no list yet: it is made at 00:05 UTC
    const x = {}; for (let i = 0; i < big.l.length; i += 4) await Promise.all(big.l.slice(i, i + 4).map(async s => { x[s] = await ratio(s, t - 15 * MIN); })); // as in the backtest: known 15 minutes before
    const p = places(x); if (!p) throw new Error('too few coins with crowd data');
    await redis([['HSET', 'crowd:hist', String(t), JSON.stringify(p)]]); done = t;
    if (t % DAY === 0) { const old = ((await redis([['HKEYS', 'crowd:hist']]))[0] || []).filter(k => +k < t - 120 * DAY); if (old.length) await redis([['HDEL', 'crowd:hist', ...old]]); }
    return { step: t, coins: Object.keys(p).length };
  } catch (e) { nextTry = now + 10 * MIN; throw e; } finally { busy = false; }
}
async function load(redis) { const a = (await redis([['HGETALL', 'crowd:hist']]))[0], o = {}; const put = (k, v) => { try { o[k] = typeof v === 'string' ? JSON.parse(v) : v; } catch (e) {} }; if (Array.isArray(a)) for (let i = 0; i < a.length; i += 2) put(a[i], a[i + 1]); else for (const k in a || {}) put(k, a[k]); return o; }
function report(recs, netR, hist) { // recs = trade log records of 15m; r.t = close of the signal candle (..:59.999)
  const st = l => { const R = l.reduce((a, r) => a + netR(r), 0); return { closed: l.length, winRate: l.length ? Math.round(l.filter(r => netR(r) > 0).length / l.length * 100) + '%' : 'n/a', totalR: +R.toFixed(1), avgR: l.length ? +(R / l.length).toFixed(3) : null }; };
  const steps = Object.keys(hist).map(Number), from = steps.length ? Math.min(...steps) : null, l = recs.filter(r => from !== null && r.t + 1 >= from && Number.isFinite(netR(r))).map(r => ({ r, h: hist[stepOf(r.t + 1)] }));
  const side = sd => { const a = l.filter(x => x.r.side === sd), pl = f => st(a.filter(x => x.h && x.h[x.r.sym] !== undefined && f(x.h[x.r.sym])).map(x => x.r)); return { piledIn: pl(p => p >= HIGH), middle: pl(p => p > LOW && p < HIGH), avoided: pl(p => p <= LOW), notRanked: st(a.filter(x => !x.h || x.h[x.r.sym] === undefined).map(x => x.r)) }; };
  return { since: from === null ? null : new Date(from).toISOString().slice(0, 16).replace('T', ' '), goal: GOAL, rankings: steps.length, LONG: side('LONG'), SHORT: side('SHORT'), note: 'paper only, nothing blocked. Place of the coin among the 40 biggest by how many accounts are long, at the entry: piledIn = top quarter, avoided = lowest quarter, notRanked = not one of the 40. netR after fees, open-trade limits not counted. Judge once piledIn longs have ' + GOAL + '+ trades' };
}
const sg = v => (v > 0 ? '+' : '') + v.toFixed(1) + 'R';
const line = r => `Crowd test, longs: piled in ${sg(r.LONG.piledIn.totalR)} in ${r.LONG.piledIn.closed} · avoided ${sg(r.LONG.avoided.totalR)} in ${r.LONG.avoided.closed} (paper, judge at ${r.goal})`;
module.exports = { run, load, report, line, places, stepOf, _reset: () => { done = 0; nextTry = 0; busy = false; } };
