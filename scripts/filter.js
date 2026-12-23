// TWO TESTS (Dec 23, backtest only). STRONG FILTER and JUMP FILTER: the saved 15m trades of the live bot (over $30M, -2R day stop, longs at half stake and without a
// time stop), kept or skipped by what the coin did on the DAILY chart before. Ideas come from STRONG-WEAK and CROWDED. Only finished days count.
'use strict';
const fs = require('fs'), path = require('path'), { eras } = require('./combo.js'), { sim } = require('./shorts.js'), { risk } = require('./portfolio.js'), N = require('./next.js'), X = require('./slowdata.js');
const DAY = 864e5, LIVE = { cap: 6, beta: 4.8, day: 2 }, W = t => t.w, sum = l => l.reduce((s, t) => s + t.r, 0), tot = a => a.reduce((x, y) => x + y, 0), f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), f2 = v => (v >= 0 ? '+' : '') + v.toFixed(2);
const row = k => `  ${k.map(l => `${f1(sum(l))} (${risk(l).drop.toFixed(0)})`).join(' | ')} = ${f1(tot(k.map(sum)))}R, ${tot(k.map(l => l.length))} tr`;
function tag(E, T, R) { // rank 0 = weakest, 1 = strongest of that day's 40 biggest coins
  const memo = {}, ret = (s, i, g) => { const c = T.D[s] && T.D[s].c; const v = c ? c[i - 1] / c[i - 1 - g] - 1 : NaN; return v; };
  const list = (i, g) => memo[i + ':' + g] || (memo[i + ':' + g] = R[Math.min(i, R.length - 1)].map(s => ret(s, i, g)).filter(v => v === v).sort((a, b) => a - b)); let miss = 0, n = 0;
  for (const e of E) e.T = e.T.filter(t => t.v >= 3e7).map(t => { const i = Math.floor((t.t - X.FROM) / DAY), o = { ...t, r: t.side === 'LONG' ? t.r / 2 : t.r, q: {} }; n++; for (const g of [7, 14, 28]) { const v = ret(t.sym, i, g), l = list(i, g); o.q[g] = v === v && l.length >= 20 ? l.filter(x => x < v).length / l.length : null; } o.d1 = ret(t.sym, i, 1); o.d3 = ret(t.sym, i, 3); if (o.q[7] === null) miss++; return o; });
  return { miss, n };
}
function luck(E, f, real, n = 200) { let s = 31, beat = 0; const Rn = () => (s = (s * 16807) % 2147483647) / 2147483647, K = ['q', 'd1', 'd3']; // the coins' daily history dealt to the wrong trades of the same side
  for (let k = 0; k < n; k++) { let r = 0; for (const e of E) { const T = e.T.slice(); for (const sd of ['LONG', 'SHORT']) { const id = []; T.forEach((t, i) => { if (t.side === sd) id.push(i); }); const v = id.map(i => K.map(x => e.T[i][x])); for (let i = v.length - 1; i > 0; i--) { const j = Math.floor(Rn() * (i + 1)); [v[i], v[j]] = [v[j], v[i]]; } id.forEach((i, z) => { T[i] = { ...T[i], q: v[z][0], d1: v[z][1], d3: v[z][2] }; }); } r += sum(sim(T.filter(f), LIVE, W)); } if (real > r) beat++; } return Math.round(beat / n * 100); }
const L = t => t.side === 'LONG', ok = (v, f) => v === null || v !== v || f(v); // unknown = let through
const STRONG = [7, 28].flatMap(g => { const n = g === 7 ? '1 week' : '4 weeks'; return [[`longs only in the stronger half (${n})`, t => !L(t) || ok(t.q[g], q => q >= 0.5)], [`shorts only in the weaker half (${n})`, t => L(t) || ok(t.q[g], q => q < 0.5)], [`both rules (${n})`, t => ok(t.q[g], q => L(t) ? q >= 0.5 : q < 0.5)], [`only skip the wrong end: no longs in the weakest quarter, no shorts in the strongest (${n})`, t => ok(t.q[g], q => L(t) ? q >= 0.25 : q < 0.75)]]; });
const JUMP = [['no shorts after a day of +10% or more', t => L(t) || ok(t.d1, d => d < 0.10)], ['no shorts after a day of +20% or more', t => L(t) || ok(t.d1, d => d < 0.20)], ['no shorts after +25% in 3 days', t => L(t) || ok(t.d3, d => d < 0.25)], ['no longs after a day of -10% or worse', t => !L(t) || ok(t.d1, d => d > -0.10)], ['no longs after a day of +10% or more', t => !L(t) || ok(t.d1, d => d < 0.10)]];
function run(E, RULES, G) {
  const out = [E.map(e => e.k).join(' | '), 'R (worst fall)'], good = [], base = E.map(e => sim(e.T, LIVE, W)); out.push('the bot today (LIVE)', row(base));
  for (const [n, f] of RULES) { const k = E.map(e => sim(e.T.filter(f), LIVE, W)), j = N.judge(k, base, RULES.length), cut = tot(E.map(e => e.T.filter(t => !f(t)).length)), lk = cut < 40 ? null : luck(E, f, tot(k.map(sum))), v = cut < 40 ? `too few to judge (${cut} skipped)` : j === 'PASS' && lk >= 95 ? 'PASS' : /PASS|better/.test(j) ? (lk >= 95 ? 'HELD UP, not proven' : 'better, could be luck') : j; out.push(`${n} -> ${v}`, row(k) + (lk === null ? '' : `, beats ${lk}% of random`)); if (/PASS|HELD/.test(v)) good.push(`${n} (${v})`); }
  out.push('', 'EVERY TRADE, no limits: trades, R per trade'); for (const [n, g] of G) { const l = E.map(e => e.T.filter(g)); out.push(` ${n}: ${l.map(x => `${x.length} ${x.length ? f2(sum(x) / x.length) : ''}`).join(' | ')} = ${f1(tot(l.map(sum)))}R`); }
  out.push('', 'WORTH A CLOSER LOOK: ' + (good.join('; ') || 'none'), `(luck-corrected for ${RULES.length} rules)`); return { lines: out, good };
}
const qt = (sd, a, b) => t => t.side === sd && t.q[7] !== null && t.q[7] >= a && t.q[7] < b, dd = (sd, a, b) => t => t.side === sd && t.d1 >= a && t.d1 < b;
const GS = ['LONG', 'SHORT'].flatMap(sd => [['weakest quarter', 0, 0.25], ['2nd', 0.25, 0.5], ['3rd', 0.5, 0.75], ['strongest quarter', 0.75, 9]].map(([n, a, b]) => [`${sd.toLowerCase()}s, ${n} of the week`, qt(sd, a, b)])), GJ = ['LONG', 'SHORT'].flatMap(sd => [['fell 10%+', -9, -0.10], ['-10 to 0%', -0.10, 0], ['0 to +10%', 0, 0.10], ['jumped 10%+', 0.10, 99]].map(([n, a, b]) => [`${sd.toLowerCase()}s, the day before ${n}`, dd(sd, a, b)]));
module.exports = { tag, run, STRONG, JUMP, GS, GJ };
if (require.main === module) {
  const m = process.argv[2], S = [1, 2, 3, 4, 5, 6, 7, 8].map(i => `bt-out/data-${i}-ts0.json`).filter(f => fs.existsSync(f)).map(f => JSON.parse(fs.readFileSync(f, 'utf8'))), mf = path.join(X.DIR, 'meta.json'); if (S.length !== 8 || !fs.existsSync(mf)) { console.log(S.length !== 8 ? 'saved trades missing: run scripts/longsexit.sh first' : 'daily prices missing: run scripts/trend.sh first'); process.exit(1); }
  const meta = JSON.parse(fs.readFileSync(mf, 'utf8')), T = X.daily([...meta.live, ...meta.gone]), R = X.ranks(T), E = eras(S), i = tag(E, T, R), [n, a, b] = m === 'jump' ? ['JUMP FILTER', JUMP, GJ] : ['STRONG FILTER', STRONG, GS];
  console.log(`\n======== ${n} (send this) ========\n${run(E, a, b).lines.join('\n')}\n(${i.n} trades, no daily history for ${i.miss})`);
}
