// TWO TESTS (Dec 22, backtest only). LONGS FIX: scripts/longsfix.sh. COMBO: scripts/combo.sh.
// Base = the bot as it runs since Dec 22: limit take-profits and the -2R day stop. 80 coins in one account, live limits, R after costs.
// Four stretches of 80 days. Feb-Apr was not used in any test before; the ideas come from the other three, so Feb-Apr decides.
// Luck check: the same rule with the coins' volumes dealt to the wrong coins and the longs' SMA50 distances shuffled among the longs, 200 times.
'use strict';
const { risk } = require('./portfolio.js'), { sim } = require('./shorts.js'), { rankAll, vol7 } = require('./plan.js'), { tpShare } = require('./fees.js'), { boot } = require('./sessions.js');
const DAY = 864e5, COST = 0.14, LIVE = { cap: 6, beta: 4.8, day: 2 }, FRESH = 'Feb-Apr', TRIES = 200, wOf = t => t.w, sum = l => l.reduce((s, t) => s + t.r, 0), tot = a => a.reduce((x, y) => x + y, 0), f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), f3 = v => (v >= 0 ? '+' : '') + v.toFixed(3), fall = l => risk(l).drop;
const cost = t => t.sp > 0 ? { ...t, r: t.r + tpShare(t) * 0.05 / t.sp } : t; // take-profits as limits: 0.02% instead of 0.07%
const eras = S => { const o = {}; for (const s of S) { const k = s.title.split(' ')[0]; (o[k] = o[k] || []).push(s); } return Object.entries(o).map(([k, l]) => ({ k, start: l[0].start, end: l[0].end, dv: Object.assign({}, ...l.map(s => s.dv)), T: rankAll(l).map(cost) })); };
function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
const shuffle = (a, R) => { const b = a.slice(); for (let q = b.length - 1; q > 0; q--) { const z = Math.floor(R() * (q + 1)); [b[q], b[z]] = [b[z], b[q]]; } return b; };
const near = t => t.side === 'LONG' && t.d50 !== null && t.d50 < 1.5, half = l => l.map(t => t.side === 'LONG' ? { ...t, r: t.r / 2 } : t);
const FIX = [['as live', T => T], ['longs at half stake', T => half(T)], ['skip longs near SMA50', T => T.filter(t => !near(t))], ['skip near + half stake', T => half(T.filter(t => !near(t)))], ['no longs at all', T => T.filter(t => t.side === 'SHORT')]];
const MIX = [['as live', T => T], ['skip longs near SMA50', T => T.filter(t => !near(t))], ['only over $30M', T => T.filter(t => t.v >= 3e7)], ['skip near + over $30M', T => T.filter(t => !near(t) && t.v >= 3e7)], ['skip near + over $10M', T => T.filter(t => !near(t) && t.v >= 1e7)], ['no longs + over $30M', T => T.filter(t => t.side === 'SHORT' && t.v >= 3e7)]];
function luck(E, f, real, n = TRIES) {
  const R = rng(31), memo = {}, v = (i, s, d) => { const k = i + s + d; return memo[k] !== undefined ? memo[k] : (memo[k] = vol7(E[i].dv[s] || {}, d)); }; let beat = 0;
  for (let k = 0; k < n; k++) { let r = 0; E.forEach((e, i) => { const a = Object.keys(e.dv), map = new Map(shuffle(a, R).map((s, q) => [a[q], s])), L = e.T.filter(t => t.side === 'LONG'), d = shuffle(L.map(t => t.d50), R); let q = 0; r += sum(sim(f(e.T.map(t => ({ ...t, v: v(i, map.get(t.sym), Math.floor(t.t / DAY)), d50: t.side === 'LONG' ? d[q++] : t.d50 }))), LIVE, wOf)); }); if (real > r) beat++; }
  return Math.round(beat / n * 100);
}
function table(E, PLANS, withLuck) {
  const L = [E.map(e => e.k + (e.k === FRESH ? ' (FRESH)' : '')).join(' | '), 'R (worst fall)'], fi = E.findIndex(e => e.k === FRESH), out = [], good = [];
  for (const [n, f] of PLANS) { const k = E.map(e => sim(f(e.T), LIVE, wOf)), r = k.map(sum), d = k.map(fall), b = out[0], x = { n, k, r, d }; out.push(x);
    const up = b ? r.filter((v, i) => v > b.r[i]).length : 0, safe = b ? d.filter((v, i) => v <= b.d[i] + 0.05).length : 0, freshOk = b && fi >= 0 && r[fi] > b.r[fi] && d[fi] <= b.d[fi] + 0.05, lk = b && withLuck(n) && E.length >= 4 ? luck(E, f, tot(r)) : null;
    const v = !b ? '(LIVE)' : E.length < 4 ? '-> stretches missing' : freshOk && up === E.length && safe >= E.length - 1 && (lk === null || lk >= 95) ? '-> PASS' : freshOk && up >= E.length - 1 ? '-> HELD UP, not proven' : up === 0 ? '-> NO' : freshOk ? '-> better on fresh days, not steady' : '-> FAILED on the fresh days'; if (/PASS|HELD/.test(v)) good.push(n + (/PASS/.test(v) ? ' (PASS)' : ''));
    L.push(`${n} ${v}`, `  ${r.map((q, i) => `${f1(q)} (${d[i].toFixed(0)})`).join(' | ')} = ${f1(tot(r))}R, ${tot(k.map(l => l.length))} tr${lk !== null ? `, beats ${lk}% of random` : ''}`); }
  return { L, out, good };
}
function longsfix(S) {
  const E = eras(S), { L, out, good } = table(E, FIX, n => n === 'skip longs near SMA50'), side = x => out[0].k.map(l => l.filter(t => t.side === x)), R = {};
  L.push('', 'LONGS AND SHORTS TODAY, R per trade'); for (const x of ['LONG', 'SHORT']) { const l = side(x), a = l.flat(), b = a.length > 100 ? boot(a, () => true, o => o[1] ? o[0] / o[1] : null, 2) : null, m = a.length ? sum(a) / a.length : 0, v = !b ? 'too few' : b[1] < 0 ? 'LOSE, beyond luck' : b[0] > 0 ? 'EARN, beyond luck' : m < 0 ? 'lose, but could be luck' : 'earn, but could be luck'; R[x] = v; L.push(` ${x === 'LONG' ? 'longs ' : 'shorts'}: ${l.map(y => f1(sum(y))).join(' | ')} = ${a.length} tr ${f3(m)}${b ? ` (likely ${f3(b[0])} to ${f3(b[1])})` : ''} -> ${v}`); }
  L.push('WORTH A CLOSER LOOK: ' + (good.join('; ') || 'none')); return { lines: L, good, out, R };
}
function combo(S) {
  const E = eras(S), { L, out, good } = table(E, MIX, () => true), best = out.slice(1).filter(x => good.some(g => g.startsWith(x.n))).sort((a, b) => tot(b.r) - tot(a.r))[0] || out[0], A = best.k.flat(), b = A.length > 100 ? boot(A, () => true, o => o[1] ? o[0] / o[1] : null, MIX.length) : null, m = A.length ? sum(A) / A.length : 0;
  L.push('', `IS THERE A REAL EDGE? Best one: ${best.n}`, ` ${f3(m)}R a trade${b ? `, likely ${f3(b[0])} to ${f3(b[1])}` : ''} -> ${b && b[0] > 0 ? 'YES, beyond luck' : m > 0 ? 'profit, but it could still be luck' : 'NO'}`, 'WORTH A CLOSER LOOK: ' + (good.join('; ') || 'none')); return { lines: L, good, out };
}
module.exports = { eras, longsfix, combo };
if (require.main === module) { const fs = require('fs'), S = process.argv.slice(3).filter(f => fs.existsSync(f)).map(f => JSON.parse(fs.readFileSync(f, 'utf8'))); if (!S.length) { console.log('no data set finished'); process.exit(1); }
  console.log(process.argv[2] === 'combo' ? '======== COMBO (send this) ========\n' + combo(S).lines.join('\n') : '======== LONGS FIX (send this) ========\n' + longsfix(S).lines.join('\n')); }
