// TWO TESTS (Dec 22, backtest only). LONGS EXIT: scripts/longsexit.sh. DAY STOP: scripts/daystop.sh. 80 coins, 4 stretches of 80 days, live limits,
// limit take-profits, R after costs. LONGS EXIT replays the longs with a time stop of 3 h (live), 6 h and none, and shows where today's longs lose.
// DAY STOP compares none, -2R (live), -3R and -4R on three versions of the bot.
'use strict';
const fs = require('fs'), { eras } = require('./combo.js'), { sim } = require('./shorts.js'), { risk } = require('./portfolio.js'), { boot, sessOf } = require('./sessions.js');
const DAY = 864e5, W = t => t.w, sum = l => l.reduce((s, t) => s + t.r, 0), tot = a => a.reduce((x, y) => x + y, 0), f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), f2 = v => (v >= 0 ? '+' : '') + v.toFixed(2), fall = l => risk(l).drop, longs = l => l.filter(t => t.side === 'LONG');
const load = sfx => [1, 2, 3, 4, 5, 6, 7, 8].map(i => `bt-out/data-${i}${sfx}.json`).filter(f => fs.existsSync(f)).map(f => JSON.parse(fs.readFileSync(f, 'utf8')));
const lim = day => ({ cap: 6, beta: 4.8, ...(day ? { day } : {}) }), half = l => l.map(t => t.side === 'LONG' ? { ...t, r: t.r / 2 } : t), big = l => l.filter(t => t.v >= 3e7);
// is a better than b on the same days? whole days redrawn, K tries
const diff = (a, b, K) => boot([...a.flat().map(t => ({ t: t.t, r: t.r, in: 1 })), ...b.flat().map(t => ({ t: t.t, r: t.r, in: 0 }))], t => t.in, o => o[0] - o[2], K);
function judge(k, b, K) { const r = k.map(sum), q = b.map(sum), up = r.filter((v, i) => v > q[i]).length, g = diff(k, b, K), d = tot(r) - tot(q); return k.length < 4 ? 'stretches missing' : up === 4 && g && g[0] > 0 ? 'PASS' : up >= 3 && d > 0 ? 'better, could be luck' : d <= 0 ? 'NO' : 'not steady'; }
const row = k => `  ${k.map(l => `${f1(sum(l))} (${fall(l).toFixed(0)})`).join(' | ')} = ${f1(tot(k.map(sum)))}R, ${tot(k.map(l => l.length))} tr`;
function daystop(S) {
  const E = eras(S), L = [E.map(e => e.k).join(' | '), 'R (worst fall)'], good = [];
  for (const [n, f] of [['THE BOT TODAY (over $30M)', big], ['+ LONGS AT HALF STAKE', l => half(big(l))], ['+ NO LONGS', l => big(l).filter(t => t.side === 'SHORT')]]) { const T = E.map(e => f(e.T)), base = T.map(l => sim(l, lim(2), W)); L.push('', n);
    for (const d of [2, 0, 3, 4]) { const k = d === 2 ? base : T.map(l => sim(l, lim(d), W)), v = d === 2 ? '(LIVE)' : '-> ' + judge(k, base, 9); L.push(`${d ? `stop at -${d}R` : 'no day stop'} ${v}`, row(k)); if (/PASS|better/.test(v)) good.push(`${n}: ${d ? '-' + d + 'R' : 'none'} (${v.slice(3)})`); }
    let days = 0, all = 0; T.forEach((l, i) => { const seen = {}; for (const t of base[i]) { const q = Math.floor(t.e / DAY); (seen[q] = seen[q] || []).push(t); } for (const o of Object.values(seen)) { all++; let s = 0; if (o.sort((a, b) => a.e - b.e).some(t => (s += t.r) <= -2)) days++; } }); L.push(` the -2R stop is hit on ${Math.round(days / Math.max(1, all) * 100)}% of days`); }
  L.push('', 'BETTER THAN -2R: ' + (good.join('; ') || 'none')); return { lines: L, good };
}
function longsexit(X) { // X: { 12: sets, 24: sets, 0: sets }
  const E = Object.fromEntries(Object.entries(X).map(([k, S]) => [k, eras(S)])), e0 = E[12], L = [e0.map(e => e.k).join(' | '), 'R (worst fall), longs and shorts together'], base = e0.map(e => sim(big(e.T), lim(2), W)), good = [], ok = k => E[k].length === e0.length && X[k].length === X[12].length;
  for (const [k, n] of [[12, 'time stop after 3 h (LIVE)'], [24, 'after 6 h'], [0, 'no time stop']]) { if (!ok(k)) { L.push(`${n} -> sets missing`); continue; } const l = E[k].map(e => sim(big(e.T), lim(2), W)), v = k === 12 ? '' : judge(l, base, 2), every = E[k].map(e => sum(longs(big(e.T)))); L.push(`${n}${v ? ' -> ' + v : ''}`, row(l), `  longs only: ${l.map(x => f1(sum(longs(x)))).join(' | ')}; every long: ${every.map(f1).join(' | ')}`); if (/PASS|better/.test(v)) good.push(`${n} (${v})`); }
  const T = e0.map(e => longs(big(e.T))); L.push('', "WHERE TODAY'S LONGS LOSE, every long over $30M: trades, R per trade");
  const G = [['How they end', t => t.st === 'TS' ? 'time stop' : t.st === 'TP3' ? 'full win' : t.tp >= 1 ? 'TP1, then stop' : 'stop, no TP', 1], ['Time of day', t => sessOf(t.t)], ['$ volume a day', t => t.v >= 1e8 ? 'a. over 100M' : 'b. 30-100M'], ['Coin speed (ATR %)', t => t.atr < 0.5 ? 'a. under 0.5' : t.atr < 0.9 ? 'b. 0.5-0.9' : 'c. over 0.9'], ['Stop size', t => t.sp < 1.5 ? 'a. under 1.5%' : t.sp < 2.2 ? 'b. 1.5-2.2%' : 'c. over 2.2%'], ['Above SMA50 (ATR)', t => t.d50 === null ? '?' : t.d50 < 1.5 ? 'a. under 1.5' : t.d50 < 3 ? 'b. 1.5-3' : 'c. over 3']], leaks = [], wins = [];
  for (const [n, f, known] of G) { L.push(n); for (const g of [...new Set(T.flat().map(f))].sort()) { const l = T.map(x => x.filter(t => f(t) === g)), r = l.map(sum), few = l.some(x => x.length < 25), b = !few && !known ? boot(l.flat(), () => true, o => o[1] ? o[0] / o[1] : null, 17) : null; let v = '';
    if (!known && !few && l.length === 4) { if (r.every(x => x < 0)) { v = b && b[1] < 0 ? 'LEAK, beyond luck' : 'loses every time, could be luck'; leaks.push(`${n} ${g} (${v})`); } else if (r.every(x => x > 0)) { v = b && b[0] > 0 ? 'EARNS, beyond luck' : 'earns every time, could be luck'; wins.push(`${n} ${g} (${v})`); } }
    L.push(` ${g}: ${l.map(x => `${x.length} ${x.length ? f2(sum(x) / x.length) : ''}`).join(' | ')}${v ? ' <- ' + v : ''}`); } }
  L.push('', 'LOSES EVERYWHERE: ' + (leaks.join('; ') || 'none'), 'EARNS EVERYWHERE: ' + (wins.join('; ') || 'none'), 'BETTER EXIT: ' + (good.join('; ') || 'none')); return { lines: L, good, leaks, wins };
}
// STOP SIZE: costs are 0.14% a round trip, so they eat 0.12R of a trade with a 1.2% stop and 0.05R with a 3% stop. Skip the trades with a tight stop?
const LV = [1, 1.25, 1.5, 2];
function luck(T, x, real, n = 200) { // the same stop sizes dealt to the wrong trades
  let s = 31, beat = 0; const R = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < n; k++) { let r = 0; for (const l of T) { const sp = l.map(t => t.sp); for (let i = sp.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [sp[i], sp[j]] = [sp[j], sp[i]]; } r += sum(sim(l.filter((t, i) => sp[i] >= x), lim(2), W)); } if (real > r) beat++; } return Math.round(beat / n * 100);
}
function stopsize(S) {
  const E = eras(S), T = E.map(e => big(e.T)), base = T.map(l => sim(l, lim(2), W)), L = [E.map(e => e.k).join(' | '), '', 'EVERY TRADE OVER $30M, by stop size: trades, R per trade'], good = [];
  const G = [['under 1%', 0, 1], ['1-1.25%', 1, 1.25], ['1.25-1.5%', 1.25, 1.5], ['1.5-2%', 1.5, 2], ['2% and more', 2, 99]];
  for (const sd of ['LONG', 'SHORT']) { L.push(sd + 'S'); for (const [n, a, b] of G) { const l = T.map(x => x.filter(t => t.side === sd && t.sp >= a && t.sp < b)), q = l.flat(); if (!q.length) continue; L.push(` ${n}: ${l.map(x => `${x.length} ${x.length ? f2(sum(x) / x.length) : ''}`).join(' | ')} (costs ${(q.reduce((s, t) => s + 0.14 / t.sp, 0) / q.length).toFixed(2)}R each)`); } }
  L.push('', 'SKIP TIGHT STOPS, live limits: R (worst fall)', 'all stops (LIVE)', row(base));
  for (const x of LV) { const k = T.map(l => sim(l.filter(t => t.sp >= x), lim(2), W)), j = judge(k, base, LV.length), lk = E.length === 4 ? luck(T, x, tot(k.map(sum))) : 0, v = j === 'PASS' && lk < 95 || j.startsWith('better') ? (lk >= 95 ? 'HELD UP, not proven' : 'better, could be luck') : j; L.push(`only stops of ${x}% and more -> ${v}`, row(k) + `, beats ${lk}% of random`); if (/PASS|HELD/.test(v)) good.push(`${x}% (${v})`); }
  L.push('', 'WORTH A CLOSER LOOK: ' + (good.join('; ') || 'none')); return { lines: L, good };
}
// RISK: what the account does at 5, 3, 2 and 1% a trade over all stretches in a row, and in 2,000 random versions (whole weeks redrawn)
const PC = [5, 3, 2, 1], WEEK = 7 * DAY;
function run(rs, p) { let b = 100, top = 100, d = 0; for (const r of rs) { b *= Math.max(0, 1 + r * p / 100); top = Math.max(top, b); d = Math.max(d, 1 - b / top); } return { b, d: d * 100 }; }
function riskpct(S) {
  const E = eras(S), L = [`${E.length * 80} days in a row, $100 at the start, coins over $30M, -2R day stop`, 'at the end, worst fall | chance to lose half on the way | half of all versions end above'], out = [];
  for (const [n, f] of [['THE BOT TODAY', l => l], ['LONGS AT HALF STAKE', half], ['NO LONGS', l => l.filter(t => t.side === 'SHORT')]]) { const A = E.flatMap(e => sim(f(big(e.T)), lim(2), W)).sort((a, b) => a.e - b.e), wk = {}; for (const t of A) (wk[Math.floor(t.e / WEEK)] = wk[Math.floor(t.e / WEEK)] || []).push(t.r); const D = Object.values(wk); L.push('', `${n}: ${A.length} tr ${f1(sum(A))}R`);
    for (const p of PC) { let s = 7; const R = () => (s = (s * 16807) % 2147483647) / 2147483647, m = run(A.map(t => t.r), p), ends = []; let hit = 0; for (let k = 0; k < 2000; k++) { const x = run(D.flatMap(() => D[Math.floor(R() * D.length)]), p); ends.push(x.b); if (x.d >= 50) hit++; } ends.sort((a, b) => a - b); const o = { n, p, end: m.b, fall: m.d, half: hit / 20, med: ends[1000] }; out.push(o); L.push(` ${p}%: $${m.b.toFixed(0)}, fall ${m.d.toFixed(0)}% | ${o.half.toFixed(0)}% | $${o.med.toFixed(0)}`); } }
  L.push('', 'The reinforced stake (0.5x to 1.5x) is not in here: at 1.3x, 5% is really about 6.5%.'); return { lines: L, out };
}
// NEW BOT (Dec 23): the live rules of tonight together: over $30M, -2R day stop, longs at half stake and without a time stop
function newbot(A, B) {
  const a = eras(A), b = eras(B), L = [a.map(e => e.k).join(' | '), 'R (worst fall)']; if (A.length !== 8 || B.length !== 8) return { lines: ['sets missing: run scripts/longsexit.sh first'] };
  const base = a.map(e => sim(big(e.T), lim(2), W)), k = b.map(e => sim(half(big(e.T)), lim(2), W)), h = a.map(e => sim(half(big(e.T)), lim(2), W));
  L.push('before tonight', row(base), 'longs at half stake', row(h), `half stake + no time stop (NEW BOT) -> ${judge(k, base, 2)}`, row(k), '', 'RISK, all longs without a time stop'); L.push(...riskpct(B).lines.map(x => x.replace('THE BOT TODAY', 'LONGS AT FULL STAKE').replace('LONGS AT HALF STAKE', 'LONGS AT HALF STAKE (NEW BOT)'))); return { lines: L };
}
module.exports = { judge, newbot, daystop, longsexit, stopsize, riskpct, run };
if (require.main === module) { const m = process.argv[2], o = { daystop: ['DAY STOP', () => daystop(load(''))], longsexit: ['LONGS EXIT', () => longsexit({ 12: load(''), 24: load('-ts24'), 0: load('-ts0') })], stopsize: ['STOP SIZE', () => stopsize(load(''))], risk: ['RISK', () => riskpct(load(''))], newbot: ['NEW BOT', () => newbot(load(''), load('-ts0'))] }[m];
  console.log(`======== ${o[0]} (send this) ========\n` + o[1]().lines.join('\n')); }
