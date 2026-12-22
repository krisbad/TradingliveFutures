// PERFORMANCE REPORT (Dec 22, backtest only: nothing here is used by the live bot).
//   node scripts/backtest.js --interval 15m --days 80 --top 40 --ml report
// The live-rule trades with the live limits (BTC weight 4.8 per side, max 6 per side, one trade per coin per UTC day), risked at 5% (live) and 3% (paper).
//   PART 1  what happened: weeks, losing runs, time under water, by side.
//   PART 2  what could happen in the NEXT 80 days: the same weeks drawn again in random order 4,000 times, once as they were and once with HALF the edge
//           (backtests usually look better than real trading). Drawing whole weeks keeps trades that lost together, together.
// Not modelled: bandit stake, 20% daily loss limit, missed fills, wider swing stops.
'use strict';
const { build } = require('./factor.js'), { sim } = require('./portfolio.js');
const DAY = 864e5, WEEK = 7 * DAY, sum = a => a.reduce((s, v) => s + v, 0), f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), pc = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(0) + '%';
const LIVE = { cap: 6, beta: 4.8 };
function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
function curve(rs, pct) { let b = 1, top = 1, drop = 0; for (const r of rs) { b = Math.max(0, b * (1 + pct * r / 100)); if (b > top) top = b; const d = 1 - b / top; if (d > drop) drop = d; } return { end: b - 1, drop }; }
function future(weeks, pct, cutR, n = 4000) { const R = rng(41), E = [], D = []; for (let k = 0; k < n; k++) { const rs = []; for (let i = 0; i < weeks.length; i++) for (const r of weeks[Math.floor(R() * weeks.length)]) rs.push(r - cutR); const c = curve(rs, pct); E.push(c.end); D.push(c.drop); } E.sort((a, b) => a - b); D.sort((a, b) => a - b); const q = (a, p) => a[Math.min(n - 1, Math.floor(p * n))];
  return { mid: q(E, 0.5), bad: q(E, 0.05), good: q(E, 0.95), lose: E.filter(v => v < 0).length / n, half: D.filter(v => v >= 0.5).length / n, midDrop: q(D, 0.5), badDrop: q(D, 0.95) }; }
function report(own, pn, syms, start, end) {
  const F = build(pn), place = Object.fromEntries(syms.map((s, i) => [s, i])), w = t => { const v = F.look(t); return v ? Math.max(0.2, v.beta) : 1.2; }, T = own.filter(t => t.t >= start && Number.isFinite(t.r) && t.e >= t.t).sort((a, b) => a.t - b.t || place[a.sym] - place[b.sym]);
  const S = sim(T, LIVE, w), X = S.took.slice().sort((a, b) => a.e - b.e), rs = X.map(t => t.r), L = []; if (X.length < 30) return { lines: ['too few trades: ' + X.length] };
  const nW = Math.max(1, Math.round((end - start) / WEEK)), weeks = Array.from({ length: nW }, () => []); X.forEach(t => weeks[Math.max(0, Math.min(nW - 1, Math.floor((t.t - start) / WEEK)))].push(t.r)); const wr = weeks.map(sum);
  const win = rs.filter(r => r > 0), los = rs.filter(r => r < 0), tot = sum(rs), avg = tot / rs.length; let run = 0, worst = 0, eq = 0, top = 0, since = X[0].t, under = 0, drop = 0; for (const t of X) { run = t.r < 0 ? run + 1 : 0; worst = Math.max(worst, run); eq += t.r; if (eq > top) { top = eq; since = t.e; } drop = Math.max(drop, top - eq); under = Math.max(under, t.e - since); }
  L.push(`${T.length} live-rule trades, ${X.length} taken with the live limits (most open at once: ${S.most})`, '', 'PART 1: THE LAST ' + Math.round((end - start) / DAY) + ' DAYS', `  total ${f1(tot)}R, ${f1(avg * 100).replace(/\.0$/, '')} cents per $1 risked, ${Math.round(win.length / rs.length * 100)}% winners`, `  average win ${f1(sum(win) / Math.max(1, win.length))}R, average loss ${f1(sum(los) / Math.max(1, los.length))}R, $ won per $ lost: ${(sum(win) / Math.max(0.01, -sum(los))).toFixed(2)}`);
  for (const sd of ['LONG', 'SHORT']) { const q = X.filter(t => t.side === sd); L.push(`  ${sd}S: ${q.length} tr ${f1(sum(q.map(t => t.r)))}R`); }
  L.push(`  longest losing run: ${worst} trades in a row; worst fall ${drop.toFixed(1)}R; longest wait for a new high: ${Math.round(under / DAY)} days`, `  weeks: ${wr.map(f1).join(' ')}`, `  ${wr.filter(v => v > 0).length} of ${nW} weeks made money, best ${f1(Math.max(...wr))}R, worst ${f1(Math.min(...wr))}R; without the best 2 weeks: ${f1(tot - sum(wr.slice().sort((a, b) => b - a).slice(0, 2)))}R`);
  const now = {}; for (const p of [5, 3]) { now[p] = curve(rs, p); L.push(`  at ${p}% per trade: ${pc(now[p].end)}, worst fall ${(now[p].drop * 100).toFixed(0)}%`); }
  L.push('', 'PART 2: THE NEXT 80 DAYS, 4,000 POSSIBLE VERSIONS', 'middle = half end above it. bad = 1 in 20 ends below it. Each line: result | fall along the way'); const fut = {};
  for (const [nm, cut] of [['same edge as the test', 0], ['half the edge (safer guess)', avg > 0 ? avg / 2 : 0]]) { L.push(nm + ':'); for (const p of [5, 3]) { const q = fut[p + (cut ? 'h' : '')] = future(weeks, p, cut); L.push(`  ${p}%: middle ${pc(q.mid)}, bad ${pc(q.bad)}, chance to lose money ${(q.lose * 100).toFixed(0)}% | usual fall ${(q.midDrop * 100).toFixed(0)}%, bad fall ${(q.badDrop * 100).toFixed(0)}%, chance to lose half on the way ${(q.half * 100).toFixed(0)}%`); } }
  const a = fut['5h'] || fut[5], b = fut['3h'] || fut[3]; L.push('', `BEFORE YOU WITHDRAW: at 5% expect a fall of about ${(a.midDrop * 100).toFixed(0)}% at some point, and be ready for ${(a.badDrop * 100).toFixed(0)}%. At 3%: ${(b.midDrop * 100).toFixed(0)}% and ${(b.badDrop * 100).toFixed(0)}%.`); return { lines: L, X, fut, now };
}
module.exports = { report, curve, future };
