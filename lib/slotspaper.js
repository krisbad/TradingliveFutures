// SLOTS PAPER TEST (Dec 23, owner: "let it run on paper test"). Changes nothing live. The same finished 15m trades (trade log: every setup that passed the filters, also
// those the live limit left out) go through two paper accounts: LIVE limits (BTC weight 4.8, 6 trades a side) and FEWER LONGS, MORE SHORTS (longs 2.4 / 3, shorts 7.2 / 9).
// Both: coins over $30M, longs at half stake, -2R day stop, one trade per coin per UTC day, R after costs. Backtest, 320 days: +172.9R against +128.7R, better in all
// 4 stretches, not beyond luck. A trade counts only once it is finished, so the numbers of the last hours can still change.
'use strict';
const DAY = 864e5, SINCE = Date.UTC(2026, 11, 23, 2), GOAL = 100, WAVG = 1.2;
const PLANS = { live: { beta: [4.8, 4.8], cap: [6, 6] }, paper: { beta: [2.4, 7.2], cap: [3, 9] } };
// l: [{ t, e, sym, side, w, r }] sorted by time; same rules as sim2 in scripts/blockers.js
function take(l, P, dayStop = 2) {
  const took = []; let open = []; const seen = new Set();
  for (const x of l) { open = open.filter(o => o.e > x.t); const k = x.side === 'LONG' ? 0 : 1, d = Math.floor(x.t / DAY), same = open.filter(o => o.side === x.side), id = x.sym + d;
    if (dayStop && took.reduce((s, o) => o.e <= x.t && Math.floor(o.e / DAY) === d ? s + o.r : s, 0) <= -dayStop) continue;
    if (same.length >= P.cap[k] || (same.length && same.reduce((s, o) => s + o.w, 0) + x.w > P.beta[k] + 1e-9) || open.some(o => o.sym === x.sym) || seen.has(id)) continue; seen.add(id); open.push(x); took.push(x); }
  return took;
}
function stats(l) { const e = l.slice().sort((a, b) => a.e - b.e); let s = 0, top = 0, drop = 0, most = 0; for (const x of e) { s += x.r; top = Math.max(top, s); drop = Math.max(drop, top - s); } for (const x of l) most = Math.max(most, l.filter(o => o.t <= x.t && o.e > x.t).length);
  const sd = k => { const z = l.filter(x => x.side === k); return { trades: z.length, R: +z.reduce((a, x) => a + x.r, 0).toFixed(1) }; }; return { trades: l.length, R: +s.toFixed(1), fall: +drop.toFixed(1), mostOpen: most, LONG: sd('LONG'), SHORT: sd('SHORT') }; }
function report(recs, netR, minVol = 3e7) { // recs = trade log records of 15m
  const L = recs.filter(r => r.t >= SINCE && r.dv >= minVol && Number.isFinite(netR(r))).sort((a, b) => a.t - b.t || b.dv - a.dv).map(r => ({ t: r.t, e: r.t + (r.held || 0), sym: r.sym, side: r.side, w: Number.isFinite(r.bwt) ? Math.max(0.2, r.bwt) : WAVG, r: netR(r) * (r.side === 'LONG' ? 0.5 : 1) }));
  const a = take(L, PLANS.live), b = take(L, PLANS.paper), key = x => x.sym + x.t + x.side, A = new Set(a.map(key)), B = new Set(b.map(key)), only = a.filter(x => !B.has(key(x))).length + b.filter(x => !A.has(key(x))).length;
  return { since: new Date(SINCE).toISOString().slice(0, 10), goal: GOAL, setups: L.length, live: stats(a), paper: stats(b), differentTrades: only, note: 'paper only. live = the limit used until Dec 26, weight 4.8 and 6 trades a side; paper = longs 2.4 / 3, shorts 7.2 / 9. R after fees, longs at half stake. Judge once the paper account has ' + GOAL + '+ trades' };
}
const sg = v => (v > 0 ? '+' : '') + v.toFixed(1) + 'R';
const line = r => `Limits test since ${r.since}: old limit ${sg(r.live.R)} in ${r.live.trades} · fewer longs, more shorts ${sg(r.paper.R)} in ${r.paper.trades} (paper, judge at ${r.goal})`;
module.exports = { report, take, stats, line, PLANS, SINCE };
