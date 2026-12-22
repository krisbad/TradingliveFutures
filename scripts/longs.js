// WHERE DO THE LONGS LOSE? (Dec 22, backtest only).   node scripts/backtest.js --interval 15m --days 80 --top 40 --ml longs
// Volume gate 0.5x. PART 1 splits the longs by what was known at entry, PART 2 by how they ended, PART 3 replays them with other exits. R is after costs.
// Part 2 describes trades that are already over: it shows where the R goes, it can't be used as a filter.
'use strict';
const { build } = require('./factor.js'), { sim } = require('./portfolio.js'), { boot, thirds, sessOf } = require('./sessions.js');
const LIMITS = { cap: 6, beta: 4.8 }, COST = 0.14; // % round trip, as in scan.js
const RUNS = [{ name: 'exits as live', q: {} }, { name: 'no time stop', q: { ltimestop: '0' } }, { name: 'time stop 24 candles', q: { ltimestop: '24' } }, { name: 'stop never moves', q: { lstopmove: '0' } }];
const sum = (l, k = 'r') => l.reduce((s, t) => s + t[k], 0), f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), f2 = v => (v >= 0 ? '+' : '') + v.toFixed(2);
// best price in the trade's favour before it ended, in R, from the candles after the entry candle
function paths(list, k, ivMs) {
  const by = {}, out = new Map(); for (const t of list) if (t.side === 'LONG' && t.f) (by[t.sym] = by[t.sym] || []).push(t);
  for (const s of Object.keys(by)) { const rows = k[s + ':15m'] || [], at = new Map(rows.map((r, i) => [r[0], i])); for (const t of by[s]) {
    const i = at.get(t.t + 1 - ivMs); if (i === undefined) continue; const e = +rows[i][4], risk = e * t.f[1] / 100; let best = 0;
    for (let j = i + 1; j < rows.length && rows[j][0] + ivMs - 1 < t.e; j++) best = Math.max(best, +rows[j][2] - e); // the last candle is left out: high and stop can't be ordered inside it
    out.set(s + t.t, best / risk); } } return out;
}
const vol = t => t.f[3], ENTRY = [
  ['Trigger', t => t.kind], ['Volume', t => vol(t) < 0.8 ? '0.5-0.8x' : vol(t) < 1.5 ? '0.8-1.5x' : 'over 1.5x'],
  ['Trend strength (ADX)', t => t.f[11] < 25 ? 'under 25' : t.f[11] < 35 ? '25-35' : 'over 35'],
  ['BTC at entry', t => t.f[13] > 0 ? 'rising' : 'not rising'],
  ['Above SMA50 by', t => t.f[5] < 1.5 ? 'under 1.5 ATR' : t.f[5] < 3 ? '1.5-3 ATR' : 'over 3 ATR'],
  ['Stop size', t => t.f[1] < 1.2 ? 'under 1.2%' : t.f[1] < 2 ? '1.2-2%' : 'over 2%'],
  ['Time (Nairobi)', t => sessOf(t.t)], ['Double bottom', t => t.db ? 'yes' : 'no'],
];
function report(sets, pn, path, syms, start, end) {
  const F = build(pn), place = Object.fromEntries(syms.map((s, i) => [s, i])), w = t => { const v = F.look(t); return v ? Math.max(0.2, v.beta) : 1.2; }, L = [], out = { leaks: [], entry: {}, end: {}, exits: {} };
  const clean = l => l.filter(t => t.t >= start && Number.isFinite(t.r) && t.e >= t.t).sort((a, b) => a.t - b.t || place[a.sym] - place[b.sym]), long = l => l.filter(t => t.side === 'LONG'), P = (l, k) => thirds(l, start, end).map(x => sum(x, k));
  const T = {}, lim = {}; for (const g of Object.keys(sets)) { T[g] = clean(sets[g]); lim[g] = long(sim(T[g], LIMITS, w).took); T[g] = long(T[g]); }
  const base = RUNS[0].name, X = T[base].filter(t => t.f), row = l => `${P(l).map(f1).join(' ')} | ${l.length} tr ${f1(sum(l))}R (${f2(l.length ? sum(l) / l.length : 0)})`;
  L.push('3 periods | total (R per trade)', `ALL LONGS: ${row(T[base])}`, `with the live limits: ${row(lim[base])}`, '', 'PART 1: BY ENTRY');
  const groups = ENTRY.map(([n, f]) => [n, [...X.reduce((m, t) => { const g = f(t); m.set(g, (m.get(g) || []).concat(t)); return m; }, new Map())]]), K = groups.reduce((s, g) => s + g[1].length, 0);
  for (const [n, gs] of groups) { L.push(n); gs.sort((a, b) => sum(a[1]) - sum(b[1])); for (const [g, l] of gs) {
    const p = thirds(l, start, end), few = l.length < 60 || p.some(x => x.length < 10), b = few ? null : boot(l, () => true, o => o[1] ? o[0] / o[1] : null, K), bad = p.every(x => sum(x) < 0), good = p.every(x => sum(x) > 0);
    const v = few ? 'few' : bad && b && b[1] < 0 ? 'LEAK, beyond luck' : bad ? 'loses in all 3, maybe luck' : good && b && b[0] > 0 ? 'EARNS, beyond luck' : good ? 'wins in all 3, maybe luck' : ''; if (/loses|LEAK/.test(v)) out.leaks.push(`${n}: ${g} (${l.length} tr ${f1(sum(l))}R${/LEAK/.test(v) ? ', beyond luck' : ''})`);
    out.entry[n + ': ' + g] = { l, v }; L.push(`  ${g}: ${row(l)}${v ? ' <- ' + v : ''}`); } }
  L.push('', 'PART 2: HOW THEY ENDED'); const kind = t => t.st === 'TS' ? (t.tp > 0 ? 'closed early after a TP' : 'time stop') : t.st === 'TP3' ? 'TP3 (full win)' : t.tp >= 2 ? 'TP2, then stop' : t.tp === 1 ? 'TP1, then stop' : t.r > 0 || (t.st === 'SL' && t.r > -0.5) ? 'locked by the +0.3R rule' : 'stop, no TP';
  for (const g of ['stop, no TP', 'time stop', 'TP1, then stop', 'TP2, then stop', 'TP3 (full win)', 'locked by the +0.3R rule', 'closed early after a TP']) { const l = X.filter(t => kind(t) === g); out.end[g] = l; if (l.length) L.push(`  ${g}: ${l.length} tr (${Math.round(l.length / X.length * 100)}%) ${f1(sum(l))}R, ${f2(sum(l) / l.length)} each`); }
  const lost = X.filter(t => kind(t) === 'stop, no TP').map(t => path.get(t.sym + t.t)).filter(Number.isFinite), pc = x => lost.length ? Math.round(lost.filter(v => v >= x).length / lost.length * 100) : 0; out.lost = lost;
  L.push(`  Full losers that were first ahead by 0.3R: ${pc(0.3)}%, by 0.5R: ${pc(0.5)}%, by 0.8R: ${pc(0.8)}%`);
  L.push('', 'PART 3: OTHER EXITS (every long | with the live limits)');
  const cmp = (n, a, b, la, lb) => { const d = sum(a) - sum(b), up = P(a).filter((v, i) => v > P(b)[i]).length, dl = sum(la) - sum(lb), ul = P(la).filter((v, i) => v > P(lb)[i]).length, bt = (p, q) => boot([...p.map(t => ({ t: t.t, r: t.r, in: 1 })), ...q.map(t => ({ t: t.t, r: t.r, in: 0 }))], t => t.in, o => o[0] - o[2], 5), g = bt(la, lb);
    const v = g && g[0] > 0 && ul === 3 && d > 0 ? 'BETTER, beyond luck' : ul === 3 && d > 0 ? 'better in all 3, maybe luck' : g && g[1] < 0 && ul === 0 ? 'WORSE' : dl > 0 ? 'more R, not steady' : 'no gain'; out.exits[n] = { d, up, dl, ul, v }; L.push(`  ${n}: ${f1(sum(a))}R | ${P(la).map(f1).join(' ')} = ${f1(sum(la))}R -> ${v}`); };
  L.push(`  exits as live: ${f1(sum(T[base]))}R | ${P(lim[base]).map(f1).join(' ')} = ${f1(sum(lim[base]))}R`);
  for (const g of RUNS.slice(1)) cmp(g.name, T[g.name], T[base], lim[g.name], lim[base]);
  const one = l => l.map(t => t.tp > 0 && t.f ? { ...t, r: 1 - COST / t.f[1] } : t); cmp('all out at TP1', one(T[base]), T[base], one(lim[base]), lim[base]); // same trades, +1R when TP1 was reached
  L.push('', 'LEAKS: ' + (out.leaks.join('; ') || 'no entry group loses in all 3 periods'), `Luck check covers ${K} entry groups. These days were used in earlier tests.`); return { lines: L, out };
}
module.exports = { report, paths, RUNS };
