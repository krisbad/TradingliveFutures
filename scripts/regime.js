// MARKET MOOD TEST (Dec 22, backtest only). Run with scripts/regime.sh. Why did the live rules make +79.5R in Oct-Dec but lose 15.4R in Jul-Oct?
// Splits both sides by BTC against its own 7-day average, and tests 4 rules with the live limits on the three data sets:
//   shorts only while BTC is below its 7-day average; longs only while it is above; both; pause a side while its last 20 closed trades lost money.
// Only what was known at entry is used (closed 1h BTC candles, trades already closed). R is after costs. A skipped trade does not free its coin earlier.
'use strict';
const { build } = require('./factor.js'), { sim, risk } = require('./portfolio.js'), { boot, thirds } = require('./sessions.js');
const LIMITS = { cap: 6, beta: 4.8 }, H = 3600e3, WEEK = 168, LAST = 20;
const sum = l => l.reduce((s, t) => s + t.r, 0), f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), f2 = v => (v >= 0 ? '+' : '') + v.toFixed(2);
function btcUp(rows) { // rows = BTC 1h candles; true = last closed close above the average of the last 168 closes, null = not enough history
  const at = new Map(rows.map((r, i) => [r[0], i])), cum = [0]; for (const r of rows) cum.push(cum[cum.length - 1] + +r[4]);
  return t => { const i = at.get(Math.floor((t + 1) / H) * H - H); return i === undefined || i < WEEK - 1 ? null : +rows[i][4] > (cum[i + 1] - cum[i + 1 - WEEK]) / WEEK; };
}
function form(T) { // sum of the side's last 20 trades that had closed by time t; null = fewer than 20
  const S = {}; for (const sd of ['LONG', 'SHORT']) S[sd] = T.filter(t => t.side === sd).sort((a, b) => a.e - b.e);
  return t => { const l = S[t.side]; let lo = 0, hi = l.length; while (lo < hi) { const m = (lo + hi) >> 1; if (l[m].e <= t.t) lo = m + 1; else hi = m; } return lo < LAST ? null : sum(l.slice(lo - LAST, lo)); };
}
const RULES = [['shorts only BTC weak', (t, u) => t.side === 'LONG' || u !== true], ['longs only BTC strong', (t, u) => t.side === 'SHORT' || u !== false], ['both of these', (t, u) => t.side === 'LONG' ? u !== false : u !== true], ['pause a losing side', (t, u, q) => q === null || q >= 0]];
function report(list, pn, btc1h, syms, start, end, title) {
  const F = build(pn), place = Object.fromEntries(syms.map((s, i) => [s, i])), w = t => { const v = F.look(t); return v ? Math.max(0.2, v.beta) : 1.2; };
  const T = list.filter(t => t.t >= start && Number.isFinite(t.r) && t.e >= t.t).sort((a, b) => a.t - b.t || place[a.sym] - place[b.sym]), up = btcUp(btc1h), fm = form(T), P = l => thirds(l, start, end).map(sum), L = [title], out = { title, rules: {} };
  const U = new Map(T.map(t => [t, up(t.t)])), Q = new Map(T.map(t => [t, fm(t)])), base = sim(T, LIMITS, w).took; out.base = sum(base); out.fall = risk(base).drop;
  for (const sd of ['LONG', 'SHORT']) for (const [n, v] of [['BTC strong', true], ['BTC weak', false]]) { const l = T.filter(t => t.side === sd && U.get(t) === v); L.push(` ${sd.toLowerCase()}s, ${n}: ${l.length} tr ${f1(sum(l))}R (${f2(l.length ? sum(l) / l.length : 0)})`); }
  const nl = T.filter(t => U.get(t) === null).length; if (nl) L.push(` (${nl} trades without a 7-day average)`);
  L.push(` live limits: ${base.length} tr ${f1(sum(base))}R, fall ${out.fall.toFixed(1)}R`);
  for (const [n, f] of RULES) { const k = sim(T.filter(t => f(t, U.get(t), Q.get(t))), LIMITS, w).took, d = sum(k) - sum(base), A = P(k), B = P(base), better = A.filter((v, i) => v > B[i]).length, g = boot([...k.map(t => ({ t: t.t, r: t.r, in: 1 })), ...base.map(t => ({ t: t.t, r: t.r, in: 0 }))], t => t.in, o => o[0] - o[2], RULES.length);
    out.rules[n] = { n: k.length, r: sum(k), d, better, fall: risk(k).drop, lo: g ? g[0] : null, hi: g ? g[1] : null }; L.push(`  ${n}: ${k.length} tr ${f1(sum(k))}R, fall ${out.rules[n].fall.toFixed(1)}R (${f1(d)}R, ${better}/3)`); }
  return { lines: L, out };
}
function verdict(outs) { // all data sets together
  const L = ['ALL SETS TOGETHER', ` live rules: ${outs.map(o => f1(o.base)).join(' ')}`], pass = []; const N = outs.length;
  for (const [n] of RULES) { const r = outs.map(o => o.rules[n]), all = r.every(x => x.d > 0), per = r.reduce((s, x) => s + x.better, 0), safer = r.every((x, i) => x.fall <= outs[i].fall), sure = r.filter(x => x.lo > 0).length;
    const v = N < 3 ? 'sets missing' : all && per >= 7 ? (sure >= 1 ? 'PASS' : 'PROMISING, could be luck') : r.every(x => x.d <= 0) ? 'NO, worse on every set' : 'NOT STEADY'; if (/PASS|PROM/.test(v)) pass.push(n); L.push(` ${n}: ${r.map(x => f1(x.d)).join(' ')}R, ${per}/${3 * N} periods${safer ? ', smaller falls' : ''} -> ${v}`); }
  return { lines: L, pass };
}
module.exports = { report, verdict, btcUp, form, RULES };
if (require.main === module) { const fs = require('fs'), o = process.argv.slice(2).filter(f => fs.existsSync(f)).map(f => JSON.parse(fs.readFileSync(f, 'utf8'))); console.log(verdict(o).lines.join('\n')); }
