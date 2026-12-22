// VOLUME GATE + DOUBLE BOTTOM STAKE (Dec 22, backtest only: nothing here is used by the live bot).
//   node scripts/backtest.js --interval 15m --days 80 --top 40 --ml gate
// PART 1: the volume gate at 0.3x (what the owner wants) against 0.8x (what jobs.txt was found on). 0.5x and "off" are shown for context only.
// PART 2: do 15m longs with a double bottom earn more, and what does the 1.5x stake on them add?
// R is after costs. "live limits" = BTC weight 4.8 per side, max 6 per side, one trade per coin per UTC day.
'use strict';
const { build } = require('./factor.js'), { sim, risk } = require('./portfolio.js'), { boot, thirds } = require('./sessions.js');
const LIMITS = { cap: 6, beta: 4.8 }, DB = 1.5, GATES = ['0.8', '0.5', '0.3', '0'];
const sum = l => l.reduce((s, t) => s + t.r, 0), avg = l => l.length ? sum(l) / l.length : 0, f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), f2 = v => (v >= 0 ? '+' : '') + v.toFixed(2);
const key = t => t.sym + t.side + t.t, name = g => g === '0' ? 'gate off' : 'gate ' + g + 'x';
const txt = l => `${l.length} tr ${f1(sum(l))}R, ${l.length ? Math.round(l.filter(t => t.r > 0).length / l.length * 100) : 0}% win, ${f2(avg(l))}R/tr`;
function report(sets, pn, syms, start, end) { // sets: { '0.8': trades, ... }, each trade { t, e, side, sym, r, db }
  const F = build(pn), place = Object.fromEntries(syms.map((s, i) => [s, i])), w = t => { const v = F.look(t); return v ? Math.max(0.2, v.beta) : 1.2; }, L = [], T = {}, lim = {};
  for (const g of Object.keys(sets)) { T[g] = sets[g].filter(t => t.t >= start && Number.isFinite(t.r) && t.e >= t.t).sort((a, b) => a.t - b.t || place[a.sym] - place[b.sym]); lim[g] = sim(T[g], LIMITS, w).took; }
  const per = l => thirds(l, start, end).map(x => f1(sum(x))).join(' ');
  const gain = (a, b) => boot([...a.map(t => ({ t: t.t, r: t.r, in: 1 })), ...b.map(t => ({ t: t.t, r: t.r, in: 0 }))], t => t.in, o => o[0] - o[2], 3); // both change together, day by day
  const judge = (a, b) => { const d = sum(a) - sum(b), g = gain(a, b), A = thirds(a, start, end).map(sum), B = thirds(b, start, end).map(sum), up = A.filter((v, i) => v > B[i]).length;
    return { d, up, g, v: !g ? 'too few to judge' : g[0] > 0 && up === 3 ? 'BETTER, beyond luck' : g[1] < 0 && up === 0 ? 'WORSE, beyond luck' : d > 0 ? 'more R, but could be luck' : d < 0 ? 'less R, but could be luck' : 'no difference' }; };
  L.push('PART 1: VOLUME GATE (3 periods | total)'); const out = { gate: {} };
  for (const sd of ['ALL', 'LONG', 'SHORT']) {
    const S = g => sd === 'ALL' ? T[g] : T[g].filter(t => t.side === sd); L.push(`${sd === 'ALL' ? 'BOTH SIDES' : sd + 'S'}, every trade:`);
    for (const g of Object.keys(T)) L.push(`  ${name(g)}: ${per(S(g))} | ${txt(S(g))}`);
    const a = S('0.3'), b = S('0.8'), kb = new Set(b.map(key)), ka = new Set(a.map(key)), added = a.filter(t => !kb.has(key(t))), lost = b.filter(t => !ka.has(key(t))), j = judge(a, b);
    out.gate[sd] = { ...j, added, lost }; L.push(`  trades 0.3x adds: ${txt(added)}`, `  trades 0.3x loses (coin was already busy): ${txt(lost)}`, `  0.3x against 0.8x: ${f1(j.d)}R, better in ${j.up} of 3 periods${j.g ? `, likely range ${f1(j.g[0])} to ${f1(j.g[1])}R` : ''} -> ${j.v}`);
  }
  L.push('WITH THE LIVE LIMITS (what the account could take):');
  for (const g of Object.keys(T)) { const k = risk(lim[g]); L.push(`  ${name(g)}: ${per(lim[g])} | ${txt(lim[g])}, worst fall ${k.drop.toFixed(1)}R`); }
  const jl = judge(lim['0.3'], lim['0.8']); out.limits = jl; L.push(`  0.3x against 0.8x: ${f1(jl.d)}R, better in ${jl.up} of 3 periods${jl.g ? `, likely range ${f1(jl.g[0])} to ${f1(jl.g[1])}R` : ''} -> ${jl.v}`);
  L.push('', 'PART 2: LONGS WITH A DOUBLE BOTTOM (gate 0.3x)');
  for (const [nm, all] of [['every trade', T['0.3']], ['with the live limits', lim['0.3']]]) {
    const X = all.filter(t => t.side === 'LONG'), d = X.filter(t => t.db), o = X.filter(t => !t.db), P = thirds(d, start, end), few = d.length < 100 || P.some(p => p.length < 10);
    const own = d.length >= 20 ? boot(d, () => true, q => q[1] ? q[0] / q[1] : null, 2) : null, dif = d.length >= 20 && o.length >= 20 ? boot(X, t => t.db, q => q[1] && q[3] ? q[0] / q[1] - q[2] / q[3] : null, 2) : null;
    const v = P.every(p => sum(p) > 0) && own && own[0] > 0 && dif && dif[0] > 0 ? 'BETTER, beyond luck' : sum(d) <= 0 ? 'NO: they lose money, a bigger stake loses more' : avg(d) <= avg(o) ? 'NO: no better than other longs' : 'better so far, but could be luck';
    const boosted = k => risk(all.map(t => t.side === 'LONG' && t.db ? { ...t, r: t.r * k } : t)); const b1 = boosted(1), b2 = boosted(DB);
    out[nm] = { with: d, without: o, own, dif, v, few };
    L.push(`${nm}:`, `  with:    ${per(d)} | ${txt(d)}`, `  without: ${per(o)} | ${txt(o)}`, `  R/tr of the "with" longs, likely range: ${own ? own.map(f2).join(' to ') : 'too few'}; difference to other longs: ${dif ? dif.map(f2).join(' to ') : 'too few'}`,
      `  1.5x stake instead of 1x: ${f1(sum(d) * (DB - 1))}R; instead of the bandit's 1.35x: ${f1(sum(d) * (DB - 1.35))}R`, `  whole account: ${f1(b1.tot)}R, worst fall ${b1.drop.toFixed(1)}R -> ${f1(b2.tot)}R, worst fall ${b2.drop.toFixed(1)}R with 1.5x`, `  -> ${v}${few ? ' (under 100 trades or a thin period: not enough yet)' : ''}`);
  }
  L.push('', 'Periods are the first, middle and last ~27 days. These days were used in many earlier tests, so treat a small gain as noise.'); return { lines: L, out };
}
module.exports = { report, GATES };
