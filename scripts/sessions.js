// SESSIONS + 4H CRT (Dec 22). Used by: scripts/backtest.js --ml sessions. Backtest only, nothing live reads this file.
// Part 1: the live rules' own trades, split by session, by 4h CRT sweep and by the day's Asian range.
// Part 2: a new entry of its own: price sweeps a level (Asian range, or the previous 4h candle), closes back inside -> trade to the other side.
// Hours are UTC, fixed (London daylight saving is ignored): Asia 00-08, London 08-13, New York 13-21, late 21-24. Nairobi = UTC+3.
'use strict';
const H = 3600e3, DAY = 24 * H, BAR = 900e3, COST = 0.14, MIN_STOP = 0.9, MAX_STOP = 3, HOLD = 192; // % round trip, % stop limits of the 15m bot, 48h
const hourOf = (t) => Math.floor((t % DAY) / H);
const SESS = [['Asia 3am-11am', 0, 8], ['London 11am-4pm', 8, 13], ['New York 4pm-midnight', 13, 21], ['late midnight-3am', 21, 24]];
const sessOf = (t) => SESS.find(s => hourOf(t) >= s[1] && hourOf(t) < s[2])[0];
const sum = (l) => l.reduce((s, t) => s + t.r, 0), avg = (l) => l.length ? sum(l) / l.length : 0;
function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
function series(rows) { const o = { t: [], o: [], h: [], l: [], c: [], ct: [] }; for (const r of rows) { o.t.push(r[0]); o.o.push(+r[1]); o.h.push(+r[2]); o.l.push(+r[3]); o.c.push(+r[4]); o.ct.push(r[0] + BAR - 1); } o.at = new Map(o.t.map((t, i) => [t, i])); return o; }
function atrs(S, n = 14) { const a = []; let v = null; for (let i = 1; i < S.t.length; i++) { const tr = Math.max(S.h[i] - S.l[i], Math.abs(S.h[i] - S.c[i - 1]), Math.abs(S.l[i] - S.c[i - 1])); v = v === null ? tr : v + (tr - v) / n; a[i] = v; } return a; }
function range(S, from, to) { const need = (to - from) / BAR; let hi = -Infinity, lo = Infinity, n = 0; for (let t = from; t < to; t += BAR) { const i = S.at.get(t); if (i === undefined) continue; hi = Math.max(hi, S.h[i]); lo = Math.min(lo, S.l[i]); n++; } return n === need && hi > lo ? { hi, lo } : null; }

// one trade from bar i's close. exit 'range': all out at the other side. exit 'thirds': 1R / 2R / 3R, stop stays (the live short plan). Stop is checked before the target.
function play(S, i, side, risk, exit, target) {
  const d = side === 'LONG' ? 1 : -1, e = S.c[i], stop = e - d * risk, cost = COST / (risk / e * 100);
  const tps = exit === 'range' ? [target] : [1, 2, 3].map(k => e + d * k * risk), w = 1 / tps.length; let got = 0, k = 0, j = i;
  for (j = i + 1; j < S.t.length && j <= i + HOLD; j++) {
    if (d > 0 ? S.l[j] <= stop : S.h[j] >= stop) return { r: got - (1 - k * w) - cost, e: S.ct[j] };
    while (k < tps.length && (d > 0 ? S.h[j] >= tps[k] : S.l[j] <= tps[k])) { got += w * d * (tps[k] - e) / risk; k++; }
    if (k === tps.length) return { r: got - cost, e: S.ct[j] };
  }
  if (j - 1 < i + HOLD) return null; // still open at the end of the data: not counted
  return { r: got + (1 - k * w) * d * (S.c[j - 1] - e) / risk - cost, e: S.ct[j - 1] };
}
// price pokes out of the box inside [from, to) and closes back inside within 2 hours: entry on that close, stop past the wick. One per side.
function sweeps(S, A, box, from, to, sym, out, tally) {
  for (const side of ['LONG', 'SHORT']) {
    let first = -1, ext = null; const L = side === 'LONG'; if (tally) tally.box++;
    for (let t = from; t < to; t += BAR) {
      const i = S.at.get(t); if (i === undefined) break;
      const poke = L ? S.l[i] < box.lo : S.h[i] > box.hi;
      if (first < 0 && !poke) continue;
      if (first < 0) { first = i; if (tally) tally.swept++; }
      ext = ext === null ? (L ? S.l[i] : S.h[i]) : L ? Math.min(ext, S.l[i]) : Math.max(ext, S.h[i]);
      if (i - first >= 8) break;
      if (!(S.c[i] > box.lo && S.c[i] < box.hi)) continue;
      if (tally) tally.back++;
      const e = S.c[i], raw = Math.abs(e - ext) + 0.15 * (A[i] || 0), risk = Math.max(raw, e * MIN_STOP / 100); if (risk / e * 100 > MAX_STOP) { if (tally) tally.wide++; break; }
      const target = L ? box.hi : box.lo, base = { t: S.ct[i], sym, side };
      const a = Math.abs(target - e) >= risk ? play(S, i, side, risk, 'range', target) : null, b = play(S, i, side, risk, 'thirds');
      if (tally && a) { tally.rr++; if (a.r > 0) tally.hit++; }
      if (a) out.push(Object.assign({ x: 'range' }, base, a)); if (b) out.push(Object.assign({ x: 'thirds' }, base, b));
      break;
    }
  }
}
function strategies(k, syms, start, end) {
  const asia = [], crt = [], ctl = [], T = { asia: {}, crt: {}, ctl: {} }; Object.values(T).forEach(o => Object.assign(o, { box: 0, swept: 0, back: 0, wide: 0, rr: 0, hit: 0 }));
  for (const s of syms) {
    const rows = k[s + ':15m']; if (!rows || !rows.length) continue; const S = series(rows), A = atrs(S);
    for (let d = Math.ceil(start / DAY) * DAY; d < end; d += DAY) {
      const a = range(S, d, d + 8 * H); if (a) sweeps(S, A, a, d + 8 * H, d + 16 * H, s, asia, T.asia);
      const c = range(S, d + 8 * H, d + 16 * H); if (c) sweeps(S, A, c, d + 16 * H, d + 24 * H, s, ctl, T.ctl);
    }
    for (let q = Math.ceil(start / (4 * H)) * 4 * H; q < end; q += 4 * H) { const b = range(S, q - 4 * H, q); if (b) sweeps(S, A, b, q, q + 4 * H, s, crt, T.crt); }
  }
  return { asia, crt, ctl, T };
}
// tags for a live-rule trade, from candles closed at its entry only
function tagsOf(S, t, crtAt) {
  const i = S.at.get(t.t + 1 - BAR); if (i === undefined) return null; const other = t.side === 'LONG' ? 'SHORT' : 'LONG', L = t.side === 'LONG', out = [sessOf(t.t)];
  const w = crtAt(t.side, S.h, S.l, S.c, S.ct, i, BAR, 4 * H), a = crtAt(other, S.h, S.l, S.c, S.ct, i, BAR, 4 * H);
  out.push(w && !a ? '4h CRT sweep, our way' : a && !w ? '4h CRT sweep, against us' : 'no clear 4h CRT sweep');
  const d = Math.floor((t.t + 1 - BAR) / DAY) * DAY; if (S.t[i] >= d + 8 * H) { const b = range(S, d, d + 8 * H); if (b) {
    let hi = -Infinity, lo = Infinity; for (let j = S.at.get(d + 8 * H); j <= i; j++) { hi = Math.max(hi, S.h[j]); lo = Math.min(lo, S.l[j]); }
    const c = S.c[i], swept = L ? lo < b.lo && c > b.lo && c < b.hi : hi > b.hi && c < b.hi && c > b.lo;
    out.push(swept ? 'after an Asian range sweep, our way' : (L ? c >= b.hi : c <= b.lo) ? 'already broken out of the Asian range' : 'other place in the Asian range'); } }
  return out;
}
const GROUPS = [...SESS.map(s => s[0]), '4h CRT sweep, our way', '4h CRT sweep, against us', 'no clear 4h CRT sweep', 'after an Asian range sweep, our way', 'already broken out of the Asian range', 'other place in the Asian range'];
// range of a value when whole DAYS are redrawn (coins move together). f(sums) gets [sum in, n in, sum out, n out]
function boot(list, isIn, f, K, B = 6000) {
  const days = {}; for (const t of list) { const d = Math.floor(t.t / DAY), o = days[d] = days[d] || [0, 0, 0, 0], k = isIn(t) ? 0 : 2; o[k] += t.r; o[k + 1]++; }
  const D = Object.values(days), R = rng(7), es = []; for (let b = 0; b < B; b++) { const o = [0, 0, 0, 0]; for (let i = 0; i < D.length; i++) { const x = D[Math.floor(R() * D.length)]; for (let j = 0; j < 4; j++) o[j] += x[j]; } const v = f(o); if (v !== null) es.push(v); }
  if (es.length < B / 2) return null; es.sort((a, b) => a - b); const q = 0.025 / K; return [es[Math.floor(es.length * q)], es[Math.min(es.length - 1, Math.ceil(es.length * (1 - q)))]];
}
const thirds = (l, start, end) => { const w = (end - start) / 3; return [0, 1, 2].map(n => l.filter(t => t.t >= start + n * w && t.t < start + (n + 1) * w)); };
const fmt = (l) => `${l.length} tr ${sum(l).toFixed(1)}R`;
function report(own, k, syms, start, end, crtAt) {
  const L = [], pass = [], cache = {}; const S = (s) => cache[s] || (cache[s] = series(k[s + ':15m'] || []));
  const mine = []; for (const s of syms) { for (const t of own) if (t.sym === s && Number.isFinite(t.r)) { const g = tagsOf(S(s), t, crtAt); if (g) mine.push({ t: t.t, side: t.side, r: t.r, g }); } delete cache[s]; }
  L.push('Times are Nairobi. Columns: first third | middle third | last third | all 80 days', '', `PART 1: your live-rule trades, split (${mine.length} trades)`); const K1 = GROUPS.length * 2;
  for (const sd of ['LONG', 'SHORT']) {
    const X = mine.filter(t => t.side === sd); L.push('', `${sd}S, all: ${thirds(X, start, end).map(fmt).join(' | ')} | ${fmt(X)} (${avg(X).toFixed(3)}R/tr)`);
    for (const g of GROUPS) {
      const inn = X.filter(t => t.g.includes(g)), P = thirds(inn, start, end), out = X.filter(t => !t.g.includes(g)); if (!inn.length) continue;
      const b = inn.length >= 20 && out.length >= 20 ? boot(X, t => t.g.includes(g), o => o[1] && o[3] ? o[0] / o[1] - o[2] / o[3] : null, K1) : null, few = !b || P.some(p => p.length < 5);
      const lose = P.every(p => sum(p) < 0), win = P.every(p => sum(p) > 0);
      const v = few ? 'too few to judge' : lose && b[1] < 0 ? 'AVOID (passes)' : win && b[0] > 0 ? 'BETTER (passes)' : lose ? 'loses in all 3, may be luck' : win ? 'wins in all 3, not clearly better than the rest' : 'not steady';
      if (/passes/.test(v)) pass.push(`${sd} ${g}: ${v}`);
      L.push(`  ${g}: ${P.map(fmt).join(' | ')} | ${fmt(inn)} (${avg(inn).toFixed(3)}R/tr) -> ${v}`);
    }
  }
  const Z = strategies(k, syms, start, end), sets = [['Asian range sweep (entry 11am-7pm)', Z.asia], ['4h CRT sweep, any time', Z.crt], ['4h CRT sweep, Asian hours only', Z.crt.filter(t => hourOf(t.t) < 8)]], K2 = sets.length * 4;
  L.push('', '', 'PART 2: sweep and close back inside, as its own entry (every coin, no other filter)');
  const one = (name, list, judged) => { L.push('', name); for (const sd of ['LONG', 'SHORT']) for (const x of ['range', 'thirds']) {
    const l = list.filter(t => t.side === sd && t.x === x), P = thirds(l, start, end), b = l.length >= 60 ? boot(l, () => true, o => o[1] ? o[0] / o[1] : null, judged ? K2 : 1) : null;
    const v = !judged ? 'control' : !b || P.some(p => p.length < 15) ? 'too few to judge' : P.every(p => sum(p) > 0) ? (b[0] > 0 ? 'PASS' : 'PROMISING: wins in all 3, may be luck') : 'FAIL'; if (v === 'PASS') pass.push(`${name} ${sd}, ${x}`);
    L.push(`  ${sd} ${x === 'range' ? 'target other side' : 'TP 1R/2R/3R     '}: ${P.map(fmt).join(' | ')} | ${fmt(l)} ${l.length ? Math.round(l.filter(t => t.r > 0).length / l.length * 100) : 0}% win (${avg(l).toFixed(3)}R/tr) -> ${v}`); } };
  sets.forEach(([n, l]) => one(n, l, true)); one('CONTROL, same rule on the 11am-7pm range (if this does as well, Asia is not special)', Z.ctl, false);
  const pc = (a, b) => b ? Math.round(a / b * 100) + '%' : '-'; L.push('', 'How often it happens:'); for (const [n, o] of [['Asian range', Z.T.asia], ['4h candle', Z.T.crt], ['control range', Z.T.ctl]]) L.push(`  ${n}: a side gets swept ${pc(o.swept, o.box)}, closes back inside within 2h ${pc(o.back, o.swept)}, then wins to the other side ${pc(o.hit, o.rr)} (of ${o.rr} with 1R+ of room)`);
  L.push('', 'PASS: ' + (pass.join('; ') || 'none'), `luck correction: ${K1} tries in part 1, ${K2} in part 2. Costs ${COST}% are taken off everywhere.`);
  return { lines: L, pass, mine, Z };
}
module.exports = { report, strategies, sweeps, play, series, atrs, tagsOf, range, sessOf, boot, thirds };
