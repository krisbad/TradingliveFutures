// TWO TESTS (Dec 23, backtest only) on 240 OLDER days (Jun 2025 - Feb 2026) that no test has used. All rules were chosen on Feb-Dec 2026, so nothing is tuned here.
// UNSEEN: last night's choices, one on top of the other. RECHECK: the three filters whose removal looked best in BLOCKERS, and more room for shorts.
// 80 coins = today's biggest: many did not exist or were small then (the $30M rule uses the volume of that time). Coins that died since are missing: flatters longs.
'use strict';
const fs = require('fs'), { eras } = require('./combo.js'), { risk } = require('./portfolio.js'), { boot } = require('./sessions.js'), { sim2 } = require('./blockers.js'), { run } = require('./next.js');
const IDS = [9, 10, 11, 12, 13, 14], sum = l => l.reduce((s, t) => s + t.r, 0), tot = a => a.reduce((x, y) => x + y, 0), f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), f3 = v => (v >= 0 ? '+' : '') + v.toFixed(3);
const load = sfx => IDS.map(i => `bt-out/data-${i}${sfx}.json`).filter(f => fs.existsSync(f)).map(f => JSON.parse(fs.readFileSync(f, 'utf8')));
const LIVE = { beta: [4.8, 4.8], cap: [6, 6], per: 1, day: 2 }, NODAY = { ...LIVE, day: 0 }, MORE = { beta: [2.4, 7.2], cap: [3, 9], per: 1, day: 2 };
const big = l => l.filter(t => t.v >= 3e7), half = l => l.map(t => t.side === 'LONG' ? { ...t, r: t.r / 2 } : t), sh = l => l.filter(t => t.side === 'SHORT');
const row = k => `  ${k.map(l => `${f1(sum(l))} (${risk(l).drop.toFixed(0)})`).join(' | ')} = ${f1(tot(k.map(sum)))}R, ${tot(k.map(l => l.length))} tr`;
const ci = (l, K) => l.length >= 60 ? boot(l, () => true, o => o[1] ? o[0] / o[1] : null, K) : null;
const diff = (a, b, K) => boot([...a.flat().map(t => ({ t: t.t, r: t.r, in: 1 })), ...b.flat().map(t => ({ t: t.t, r: t.r, in: 0 }))], t => t.in, o => o[0] - o[2], K);
function judge(k, b, K) { const r = k.map(sum), q = b.map(sum), up = r.filter((v, i) => v > q[i]).length, d = tot(r) - tot(q), g = diff(k, b, K); return d <= 0 ? 'NO' : up === r.length && g && g[0] > 0 ? 'PASS' : up >= r.length - 1 ? 'HELD UP, could be luck' : 'not steady'; }
const money = (k, p = 2.5) => { const a = run(k.flat().sort((x, y) => x.e - y.e).map(t => t.r), p); return `$100 at ${p}% -> $${a.b.toFixed(0)}, worst fall ${a.d.toFixed(0)}%`; };
function unseen(A, B) { // A: 3 h time stop, B: no time stop on longs
  const a = eras(A), b = eras(B), L = [a.map(e => e.k).join(' | '), 'R (worst fall), each line adds one choice to the line above']; let prev = null;
  const S = [['as it was: all coins, no day stop', a, l => l, NODAY], ['+ day stop at -2R', a, l => l, LIVE], ['+ only over $30M', a, big, LIVE], ['+ longs at half stake', a, l => half(big(l)), LIVE], ['+ no time stop on longs = THE BOT TODAY', b, l => half(big(l)), LIVE], ['paper test: fewer longs, more shorts', b, l => half(big(l)), MORE]], held = [];
  let first = null, today = null; for (const [n, E, f, P] of S) { const k = E.map(e => sim2(f(e.T), P)), v = prev ? judge(k, prev, S.length - 1) : ''; L.push(`${n}${v ? ' -> ' + v : ''}`, row(k)); if (/PASS|HELD/.test(v)) held.push(n.replace('+ ', '')); if (/TODAY/.test(n)) today = k; first = first || k; prev = k; }
  const s = b.map(e => sim2(sh(big(e.T)), LIVE)); L.push(`no longs at all -> ${judge(s, today, 5)} (against today)`, row(s));
  const all = today.flat(), c = ci(all, 1), m = sum(all) / Math.max(1, all.length); L.push('', `ALL CHOICES TOGETHER against as it was: ${judge(today, first, 1)}`, `THE BOT TODAY: ${f3(m)}R a trade${c ? ` (likely ${f3(c[0])} to ${f3(c[1])})` : ''} -> ${c && c[0] > 0 ? 'A REAL EDGE, beyond luck' : m > 0 ? 'profit, but could be luck' : 'NO PROFIT on unseen days'}`, `  ${money(today)}; ${money(today, 1)}`);
  for (const [n, g] of [['longs', 'LONG'], ['shorts', 'SHORT']]) { const l = b.map(e => half(big(e.T)).filter(t => t.side === g)), z = l.flat(), i = ci(z, 2); L.push(`every ${n.slice(0, -1)} over $30M: ${l.map(x => f1(sum(x))).join(' | ')} = ${z.length} tr ${f3(z.length ? sum(z) / z.length : 0)}R${i ? ` (${f3(i[0])} to ${f3(i[1])})` : ''}`); }
  L.push('', 'HELD UP ON UNSEEN DAYS: ' + (held.join('; ') || 'none')); return { lines: L, held, today };
}
const OFF = [['htf', '1h trend filter off', 'htf=0'], ['flat', 'flat 1h trend (longs) off', 'htfflat=paper'], ['cool', '4 hours rest per coin off', 'cooldown=0']];
function recheck(B, V) {
  const b = eras(B), L = [b.map(e => e.k).join(' | '), 'R (worst fall), against the bot today'], held = [], T = E => E.map(e => half(big(e.T))), base = T(b).map(l => sim2(l, LIVE)); L.push('THE BOT TODAY', row(base)); const K = OFF.length + 3;
  const add = (n, k) => { const v = judge(k, base, K); L.push(`${n} -> ${v}`, row(k)); if (/PASS|HELD/.test(v)) held.push(`${n} (${v})`); };
  for (const [k, n] of OFF) { if (!V[k] || V[k].length !== B.length) { L.push(n + ': sets missing'); continue; } const E = eras(V[k]); add(n, T(E).map(l => sim2(l, LIVE))); const key = t => t.sym + t.t + t.side, x = T(E).map((l, i) => { const s = new Set(b[i].T.map(key)); return l.filter(t => !s.has(key(t))); }), z = x.flat(); L.push(`  trades it blocks: ${z.length} tr ${f3(z.length ? sum(z) / z.length : 0)}R each`); }
  for (const [n, P] of [['fewer longs, more shorts (2.4/3, 7.2/9)', MORE], ['shorts 7.2 / 9 trades', { ...LIVE, beta: [4.8, 7.2], cap: [6, 9] }], ['shorts 9.6 / 12 trades', { ...LIVE, beta: [4.8, 9.6], cap: [6, 12] }]]) add(n, T(b).map(l => sim2(l, P)));
  L.push('', 'HELD UP: ' + (held.join('; ') || 'none'), `(luck-corrected for ${K} ideas; all six looked better on Feb-Dec 2026)`); return { lines: L, held };
}
module.exports = { unseen, recheck, OFF };
if (require.main === module) { const m = process.argv[2]; if (m === 'list') console.log(OFF.map(o => o[0] + '|' + o[2]).join('\n')); else { const A = load(''), B = load('-ts0'); if (B.length !== 6 || (m === 'unseen' && A.length !== 6)) { console.log('some data sets did not finish: paste the line again to carry on'); process.exit(1); }
  console.log(m === 'unseen' ? '\n======== UNSEEN (send this) ========\n' + unseen(A, B).lines.join('\n') : '\n======== RECHECK (send this) ========\n' + recheck(B, Object.fromEntries(OFF.map(o => [o[0], load('-' + o[0])]))).lines.join('\n')); } }
