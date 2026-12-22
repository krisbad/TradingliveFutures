// SKIP LONGS CLOSE ABOVE SMA50 (Dec 22, backtest only). Run with scripts/near50.sh: the 80 days where the leak was found (flatters the rule),
// the 80 days before them, and 40 other coins. Rule judged = 1.5 ATR; 1.0 and 2.0 only show whether the result hangs on that exact number.
'use strict';
const { build } = require('./factor.js'), { sim, risk } = require('./portfolio.js'), { boot, thirds } = require('./sessions.js');
const LIMITS = { cap: 6, beta: 4.8 }, LEVELS = ['0', '1', '1.5', '2'], RULE = '1.5';
const sum = l => l.reduce((s, t) => s + t.r, 0), f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), f2 = v => (v >= 0 ? '+' : '') + v.toFixed(2);
function report(sets, pn, syms, start, end, title) {
  const F = build(pn), place = Object.fromEntries(syms.map((s, i) => [s, i])), w = t => { const v = F.look(t); return v ? Math.max(0.2, v.beta) : 1.2; }, all = {}, lim = {}, L = [title];
  for (const x of Object.keys(sets)) { all[x] = sets[x].filter(t => t.t >= start && Number.isFinite(t.r) && t.e >= t.t).sort((a, b) => a.t - b.t || place[a.sym] - place[b.sym]); lim[x] = sim(all[x], LIMITS, w).took; }
  const long = l => l.filter(t => t.side === 'LONG'), P = l => thirds(l, start, end).map(sum), near = long(all['0']).filter(t => t.f && t.f[5] < +RULE), far = long(all['0']).filter(t => t.f && t.f[5] >= +RULE), per = l => l.length ? sum(l) / l.length : 0;
  L.push(` near longs (under ${RULE}): ${P(near).map(f1).join(' ')} | ${near.length} tr ${f1(sum(near))}R (${f2(per(near))})`, ` other longs: ${P(far).map(f1).join(' ')} | ${far.length} tr ${f1(sum(far))}R (${f2(per(far))})`, ' live limits, longs + shorts:');
  for (const x of LEVELS) L.push(`  ${x === '0' ? 'no skip  ' : 'skip <' + x.padEnd(3)}: ${lim[x].length} tr ${f1(sum(lim[x]))}R, fall ${risk(lim[x]).drop.toFixed(1)}R, longs ${f1(sum(long(lim[x])))}R`);
  const a = lim[RULE], b = lim['0'], d = sum(a) - sum(b), up = P(a).filter((v, i) => v > P(b)[i]).length, g = boot([...a.map(t => ({ t: t.t, r: t.r, in: 1 })), ...b.map(t => ({ t: t.t, r: t.r, in: 0 }))], t => t.in, o => o[0] - o[2], 1);
  const v = near.length < 40 ? 'too few near longs to judge' : sum(near) >= 0 ? 'NO: here the near longs made money' : d <= 0 ? 'NO: the account gains nothing' : per(near) >= per(far) ? 'NO: they were no worse than other longs' : g && g[0] > 0 && up === 3 ? 'YES, beyond luck' : up >= 2 ? 'YES, but could be luck' : 'UNCLEAR: helps in ' + up + ' of 3 periods';
  L.push(` skip <${RULE} against no skip: ${f1(d)}R, better in ${up} of 3${g ? `, likely ${f1(g[0])} to ${f1(g[1])}R` : ''}`, ` -> ${v}`); return { lines: L, v, d, up, near, far };
}
module.exports = { report, LEVELS };
