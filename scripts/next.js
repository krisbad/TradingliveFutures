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
  for (const [n, f] of [['THE BOT TODAY', l => l], ['ONLY OVER $30M A DAY', big], ['OVER $30M + LONGS AT HALF STAKE', l => half(big(l))]]) { const T = E.map(e => f(e.T)), base = T.map(l => sim(l, lim(2), W)); L.push('', n);
    for (const d of [2, 0, 3, 4]) { const k = d === 2 ? base : T.map(l => sim(l, lim(d), W)), v = d === 2 ? '(LIVE)' : '-> ' + judge(k, base, 9); L.push(`${d ? `stop at -${d}R` : 'no day stop'} ${v}`, row(k)); if (/PASS|better/.test(v)) good.push(`${n}: ${d ? '-' + d + 'R' : 'none'} (${v.slice(3)})`); }
    let days = 0, all = 0; T.forEach((l, i) => { const seen = {}; for (const t of base[i]) { const q = Math.floor(t.e / DAY); (seen[q] = seen[q] || []).push(t); } for (const o of Object.values(seen)) { all++; let s = 0; if (o.sort((a, b) => a.e - b.e).some(t => (s += t.r) <= -2)) days++; } }); L.push(` the -2R stop is hit on ${Math.round(days / Math.max(1, all) * 100)}% of days`); }
  L.push('', 'BETTER THAN -2R: ' + (good.join('; ') || 'none')); return { lines: L, good };
}
function longsexit(X) { // X: { 12: sets, 24: sets, 0: sets }
  const E = Object.fromEntries(Object.entries(X).map(([k, S]) => [k, eras(S)])), e0 = E[12], L = [e0.map(e => e.k).join(' | '), 'R (worst fall), longs and shorts together'], base = e0.map(e => sim(e.T, lim(2), W)), good = [], ok = k => E[k].length === e0.length && X[k].length === X[12].length;
  for (const [k, n] of [[12, 'time stop after 3 h (LIVE)'], [24, 'after 6 h'], [0, 'no time stop']]) { if (!ok(k)) { L.push(`${n} -> sets missing`); continue; } const l = E[k].map(e => sim(e.T, lim(2), W)), v = k === 12 ? '' : judge(l, base, 2), every = E[k].map(e => sum(longs(e.T))); L.push(`${n}${v ? ' -> ' + v : ''}`, row(l), `  longs only: ${l.map(x => f1(sum(longs(x)))).join(' | ')}; every long: ${every.map(f1).join(' | ')}`); if (/PASS|better/.test(v)) good.push(`${n} (${v})`); }
  const T = e0.map(e => longs(e.T)); L.push('', "WHERE TODAY'S LONGS LOSE, every long: trades, R per trade");
  const G = [['How they end', t => t.st === 'TS' ? 'time stop' : t.st === 'TP3' ? 'full win' : t.tp >= 1 ? 'TP1, then stop' : 'stop, no TP', 1], ['Time of day', t => sessOf(t.t)], ['$ volume a day', t => t.v >= 1e8 ? 'a. over 100M' : t.v >= 3e7 ? 'b. 30-100M' : t.v >= 1e7 ? 'c. 10-30M' : 'd. under 10M'], ['Coin speed (ATR %)', t => t.atr < 0.5 ? 'a. under 0.5' : t.atr < 0.9 ? 'b. 0.5-0.9' : 'c. over 0.9'], ['Stop size', t => t.sp < 1.5 ? 'a. under 1.5%' : t.sp < 2.2 ? 'b. 1.5-2.2%' : 'c. over 2.2%'], ['Above SMA50 (ATR)', t => t.d50 === null ? '?' : t.d50 < 1.5 ? 'a. under 1.5' : t.d50 < 3 ? 'b. 1.5-3' : 'c. over 3']], leaks = [], wins = [];
  for (const [n, f, known] of G) { L.push(n); for (const g of [...new Set(T.flat().map(f))].sort()) { const l = T.map(x => x.filter(t => f(t) === g)), r = l.map(sum), few = l.some(x => x.length < 25), b = !few && !known ? boot(l.flat(), () => true, o => o[1] ? o[0] / o[1] : null, 17) : null; let v = '';
    if (!known && !few && l.length === 4) { if (r.every(x => x < 0)) { v = b && b[1] < 0 ? 'LEAK, beyond luck' : 'loses every time, could be luck'; leaks.push(`${n} ${g} (${v})`); } else if (r.every(x => x > 0)) { v = b && b[0] > 0 ? 'EARNS, beyond luck' : 'earns every time, could be luck'; wins.push(`${n} ${g} (${v})`); } }
    L.push(` ${g}: ${l.map(x => `${x.length} ${x.length ? f2(sum(x) / x.length) : ''}`).join(' | ')}${v ? ' <- ' + v : ''}`); } }
  L.push('', 'LOSES EVERYWHERE: ' + (leaks.join('; ') || 'none'), 'EARNS EVERYWHERE: ' + (wins.join('; ') || 'none'), 'BETTER EXIT: ' + (good.join('; ') || 'none')); return { lines: L, good, leaks, wins };
}
module.exports = { daystop, longsexit };
if (require.main === module) { const m = process.argv[2]; console.log(m === 'daystop' ? '======== DAY STOP (send this) ========\n' + daystop(load('')).lines.join('\n') : '======== LONGS EXIT (send this) ========\n' + longsexit({ 12: load(''), 24: load('-ts24'), 0: load('-ts0') }).lines.join('\n')); }
