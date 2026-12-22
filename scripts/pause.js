// TWO TESTS (Dec 22, backtest only). SHORT PAUSE: scripts/pause.sh. VOLUME LEVEL: scripts/level.sh. They read the data sets saved by safer.sh / coins.sh.
// SHORT PAUSE: after the closed trades since the last pause (or since 00:00 UTC) add up to -X R, open nothing for H hours, then start counting from zero.
// VOLUME LEVEL: is "only coins over $30M a day" a solid level, or do the levels next to it fail? R is after costs, live limits everywhere.
'use strict';
const { risk } = require('./portfolio.js'), { sim } = require('./shorts.js'), { rankAll, vol7 } = require('./plan.js'), { thirds } = require('./sessions.js');
const DAY = 864e5, H = 3600e3, LIVE = { cap: 6, beta: 4.8 }, sum = l => l.reduce((s, t) => s + t.r, 0), f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), wOf = t => t.w, fall = l => risk(l).drop;
function simPause(T, P, w) { // live limits plus the pause; only trades that were already closed count
  const open = [], took = [], day = new Set(); let until = 0, since = 0, waiting = [], total = 0, paused = 0;
  for (const t of T) {
    waiting.sort((a, b) => a.e - b.e); while (waiting.length && waiting[0].e <= t.t) { const c = waiting.shift(), d0 = Math.floor(c.e / DAY) * DAY; if (d0 > since) { since = d0; total = 0; } if (c.e < until) continue; total += c.r; if (total <= -P.loss) { until = c.e + P.hours * H; total = 0; paused++; } } // closes during a pause don't count: it already runs
    for (let i = open.length - 1; i >= 0; i--) if (open[i].e <= t.t) open.splice(i, 1);
    if (t.t < until) continue; const same = open.filter(o => o.side === t.side);
    if (same.length >= LIVE.cap) continue; if (same.length && same.reduce((s, o) => s + w(o), 0) + w(t) > LIVE.beta + 1e-9) continue;
    open.push(t); const k = t.sym + Math.floor(t.t / DAY); if (day.has(k)) continue; day.add(k); took.push(t); waiting.push(t);
  }
  took.paused = paused; return took;
}
const eras = S => { const o = {}; for (const s of S) { const k = s.title.split(' ')[0]; (o[k] = o[k] || []).push(s); } return Object.entries(o).map(([k, l]) => ({ k, start: l[0].start, end: l[0].end, T: rankAll(l) })); };
// LUCK TESTS: skipping trades at random also cuts a loss, so a rule must beat 95% of random versions of itself.
function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
const TRIES = 200, tot = a => a.reduce((x, y) => x + y, 0);
function pauseLuck(E, taken, hours, n = TRIES) { // the same number of pauses of the same length, at random times
  const R = rng(17), real = tot(taken.map(sum)); let beat = 0;
  for (let k = 0; k < n; k++) { let r = 0; E.forEach((e, i) => { const s = Array.from({ length: taken[i].paused }, () => e.start + R() * (e.end - e.start)).sort((a, b) => a - b); let j = 0, until = 0; const L = e.T.filter(t => { while (j < s.length && s[j] <= t.t) until = Math.max(until, s[j++] + hours * H); return t.t >= until; }); r += sum(sim(L, LIVE, wOf)); }); if (real > r) beat++; }
  return Math.round(beat / n * 100);
}
function levelLuck(S, E, m, real, n = TRIES) { // the same volumes, dealt to the wrong coins
  const R = rng(23), dv = E.map(e => Object.assign({}, ...S.filter(s => s.title.split(' ')[0] === e.k).map(s => s.dv))), memo = {}; let beat = 0;
  const v = (i, sym, d) => { const k = i + sym + d; return memo[k] !== undefined ? memo[k] : (memo[k] = vol7(dv[i][sym] || {}, d)); };
  for (let k = 0; k < n; k++) { let r = 0; E.forEach((e, i) => { const a = Object.keys(dv[i]), b = a.slice(); for (let q = b.length - 1; q > 0; q--) { const z = Math.floor(R() * (q + 1)); [b[q], b[z]] = [b[z], b[q]]; } const map = new Map(a.map((x, q) => [x, b[q]])); r += sum(sim(e.T.filter(t => v(i, map.get(t.sym), Math.floor(t.t / DAY)) >= m * 1e6), LIVE, wOf)); }); if (real > r) beat++; }
  return Math.round(beat / n * 100);
}
const PLANS = [{ name: 'live now' }, { name: 'whole day off after -2R', day: 2 }, ...[3, 6, 12].map(h => ({ name: `${h} h pause after -2R`, loss: 2, hours: h })), ...[3, 6].map(h => ({ name: `${h} h pause after -3R`, loss: 3, hours: h }))];
function pause(S) {
  const sets = S.map(s => rankAll([s])), E = eras(S), L = ['Sets: ' + S.map(s => s.title).join(' | '), 'R (worst fall). Second line: all 80 coins in one account'], good = [];
  const go = (p, T) => p.hours ? simPause(T, p, wOf) : sim(T, { ...LIVE, ...(p.day ? { day: p.day } : {}) }, wOf);
  const R = PLANS.map(p => { const k = sets.map(T => go(p, T)), a = E.map(e => go(p, e.T)); return { p, k, a, r: k.map(sum), f: k.map(fall), ar: a.map(sum), af: a.map(fall) }; }), b = R[0];
  for (const x of R) { const F = [...x.f, ...x.af], G = [...b.f, ...b.af], safe = F.every((v, i) => v <= G[i] + 0.05) && Math.max(...F) < 0.9 * Math.max(...G), more = tot(x.r) >= tot(b.r) && tot(x.ar) >= tot(b.ar), v = x === b ? '(LIVE)' : S.length < 4 ? '-> sets missing' : safe && more ? '-> SAFER, no less R' : safe ? '-> SAFER, but less R' : more && Math.max(...F) < 0.9 * Math.max(...G) ? '-> more R, falls not smaller everywhere' : '-> no clear gain', luck = x.p.hours && S.length === 4 ? pauseLuck(E, x.a, x.p.hours) : null;
    if (/no less R/.test(v) && luck >= 95) good.push(x.p.name); L.push(`${x.p.name} ${v}`, `  ${x.r.map((r, i) => `${f1(r)} (${x.f[i].toFixed(0)})`).join(' | ')} = ${f1(tot(x.r))}R`, `  ${E.map((e, i) => `${e.k} ${x.a[i].length} tr ${f1(x.ar[i])} (${x.af[i].toFixed(0)})`).join(' | ')} = ${f1(tot(x.ar))}R${x.p.hours ? `, ${x.a.reduce((s, l) => s + l.paused, 0)} pauses` : ''}`); if (luck !== null) L.push(`  beats ${luck}% of random pauses${luck >= 95 ? '' : ' (needs 95%)'}`); }
  L.push('WORTH A CLOSER LOOK: ' + (good.join('; ') || 'none')); return { lines: L, R, good };
}
const LEVELS = [0, 5, 10, 20, 30, 50, 75, 100];
function level(S) {
  const E = eras(S), L = [`All 80 coins in one account: ${E.map(e => e.k).join(' | ')}`, 'trades, R, worst fall'], P = (l, e) => thirds(l, e.start, e.end).map(sum);
  const run = (m, pick = () => true) => E.map(e => sim(e.T.filter(t => t.v >= m * 1e6 && pick(t)), LIVE, wOf)), base = run(0), R = {};
  for (const m of LEVELS) { const k = run(m), d = k.map((x, i) => sum(x) - sum(base[i])), up = k.reduce((s, x, i) => { const a = P(x, E[i]), b = P(base[i], E[i]); return s + a.filter((v, j) => v > b[j] + 1e-9).length; }, 0), safe = k.every((x, i) => fall(x) <= fall(base[i]) + 0.05), ok = m > 0 && d.every(x => x > 0) && safe; R[m] = { d, up, ok };
    L.push(` ${m ? 'over $' + m + 'M' : 'all coins'}: ${k.map(x => `${x.length} tr ${f1(sum(x))}R, ${fall(x).toFixed(0)}`).join(' | ')}${m ? ` -> ${ok ? 'better in both' : d.every(x => x > 0) ? 'more R in both, fall not smaller' : 'not in both'}, ${up}/6` : ''}`); }
  L.push('', '$30M on two halves of the coins (gain in R):'); const names = [...new Set(E.flatMap(e => e.T.map(t => t.sym)))].sort(), half = new Map(names.map((s, i) => [s, i % 2])); let halves = 0;
  for (const h of [0, 1]) { const a = run(30, t => half.get(t.sym) === h), b = run(0, t => half.get(t.sym) === h), d = a.map((x, i) => sum(x) - sum(b[i])); if (d.reduce((x, y) => x + y, 0) > 0) halves++; L.push(` half ${h + 1}: ${d.map(f1).join(' | ')}`); }
  const near = [20, 30, 50].filter(m => R[m].ok).length, luck = S.length < 4 ? 0 : levelLuck(S, E, 30, tot(run(30).map(sum))); L.push(` beats ${luck}% of random coin picks of the same size (needs 95%)`);
  const v = S.length < 4 ? 'sets missing' : luck < 95 ? 'NOT PROVEN: picking coins at random does about as well too often' : near === 3 && halves === 2 ? 'SOLID: the levels around $30M help too, on both halves' : near >= 2 && halves === 2 ? 'FAIRLY SOLID: most levels around $30M help, on both halves' : R[30].ok ? 'SHAKY: $30M helps, but not the levels or coins around it' : 'NO';
  L.push(`$30M LEVEL: ${v}`); return { lines: L, R, v };
}
module.exports = { levelLuck, simPause, pause, level, PLANS };
if (require.main === module) { const fs = require('fs'), S = process.argv.slice(3).filter(f => fs.existsSync(f)).map(f => JSON.parse(fs.readFileSync(f, 'utf8'))); if (!S.length) { console.log('no data set finished'); process.exit(1); }
  console.log(process.argv[2] === 'level' ? '======== VOLUME LEVEL (send this) ========\n' + level(S).lines.join('\n') : '======== SHORT PAUSE (send this) ========\n' + pause(S).lines.join('\n')); }
