// SPLIT VOLUME GATE (Dec 22, backtest only).   node scripts/backtest.js --interval 15m --days 80 --top 40 --ml split
// 0.5x on both sides (live since Dec 22) against shorts 0.3x + longs 0.8x, replayed together because both sides share the coins. R is after costs.
// "live limits" = BTC weight 4.8 per side, max 6 per side, one trade per coin per UTC day.
'use strict';
const { build } = require('./factor.js'), { sim, risk } = require('./portfolio.js'), { boot, thirds } = require('./sessions.js');
const LIMITS = { cap: 6, beta: 4.8 }, BASE = '0.5 both', NEW = 'S 0.3 / L 0.8';
const GATES = [{ name: '0.8 both', long: '0.8', short: '0.8' }, { name: BASE, long: '0.5', short: '0.5' }, { name: '0.3 both', long: '0.3', short: '0.3' }, { name: NEW, long: '0.8', short: '0.3' }];
const sum = l => l.reduce((s, t) => s + t.r, 0), f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), only = (l, sd) => l.filter(t => t.side === sd);
function report(sets, pn, syms, start, end) {
  const F = build(pn), place = Object.fromEntries(syms.map((s, i) => [s, i])), w = t => { const v = F.look(t); return v ? Math.max(0.2, v.beta) : 1.2; }, all = {}, lim = {}, L = [], out = {};
  for (const g of Object.keys(sets)) { all[g] = sets[g].filter(t => t.t >= start && Number.isFinite(t.r) && t.e >= t.t).sort((a, b) => a.t - b.t || place[a.sym] - place[b.sym]); lim[g] = sim(all[g], LIMITS, w).took; }
  const P = l => thirds(l, start, end).map(sum);
  const judge = (a, b) => { const d = sum(a) - sum(b), A = P(a), B = P(b), up = A.filter((v, i) => v > B[i]).length, g = boot([...a.map(t => ({ t: t.t, r: t.r, in: 1 })), ...b.map(t => ({ t: t.t, r: t.r, in: 0 }))], t => t.in, o => o[0] - o[2], 2);
    const v = !g ? 'too few to judge' : g[0] > 0 && up === 3 ? 'BETTER, beyond luck' : g[1] < 0 && up === 0 ? 'WORSE, beyond luck' : d > 0 ? 'more R, but could be luck' : d < 0 ? 'less R, but could be luck' : 'no difference'; return { d, up, g, v }; };
  for (const [k, title, T] of [['lim', 'WITH THE LIVE LIMITS (what counts)', lim], ['all', 'EVERY TRADE', all]]) {
    L.push(title);
    for (const g of Object.keys(T)) L.push(` ${g}: ${T[g].length} tr ${f1(sum(T[g]))}R, fall ${risk(T[g]).drop.toFixed(1)}R`, `   periods ${P(T[g]).map(f1).join(' ')}`, `   longs ${only(T[g], 'LONG').length} tr ${f1(sum(only(T[g], 'LONG')))}R, shorts ${only(T[g], 'SHORT').length} tr ${f1(sum(only(T[g], 'SHORT')))}R`);
    const j = out[k] = judge(T[NEW], T[BASE]); L.push(` SPLIT against 0.5 both: ${f1(j.d)}R, better in ${j.up} of 3${j.g ? `, likely ${f1(j.g[0])} to ${f1(j.g[1])}R` : ''}`, ` -> ${j.v}`, '');
  }
  L.push('Periods: first, middle, last ~27 days, all used in earlier tests.'); return { lines: L, out, all, lim };
}
module.exports = { report, GATES };
