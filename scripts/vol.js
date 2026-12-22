// VOLATILITY FORECAST (Dec 22, backtest only: nothing here is used by the live bot).
//   node scripts/backtest.js --interval 15m --days 80 --top 40 --ml vol
// Forecast = how much the coin will move over the next 2 hours (HAR regression: its last 1 h, 4 h, 24 h and 3 days, volume, BTC, hour of day).
// The days are cut in 6 blocks. Each block is forecast by a model fitted only on candles that ENDED before the block starts; block 1 is for learning.
//   PART 1  is the forecast better than what the bot uses now (current ATR)?
//   PART 2  4 skip rules x 2 sides.  PART 3  wider stop (1.4x) when the forecast is high, 3 rules x 2 sides. Levels fixed before any result was seen.
// "high" = in the top 20% of that coin's own last 14 days. The luck correction counts all 14 tries.
'use strict';
const { panel, barOf, tcrit } = require('./alphas.js');
const DAY = 864e5, H = 8, TRIES = 14, NF = 15, mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0, sum = a => a.reduce((s, v) => s + v, 0);
function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

function volSeries(p) { // log of the average candle range (Parkinson variance) over the last w candles; future = the next H candles
  const n = p.c.length, C = new Float64Array(n + 1), V = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { const ok = p.h[i] === p.h[i] && p.l[i] > 0, pc = i && p.c[i - 1] === p.c[i - 1] ? p.c[i - 1] : p.o[i], q = ok ? Math.log(Math.max(p.h[i], pc) / Math.min(p.l[i], pc)) : NaN; C[i + 1] = C[i] + (ok ? q * q : 0); V[i + 1] = V[i] + (p.v[i] === p.v[i] ? p.v[i] : 0); }
  return { past: (i, w) => i + 1 >= w ? 0.5 * Math.log((C[i + 1] - C[i + 1 - w]) / w + 1e-10) : NaN, next: i => i + H < n ? 0.5 * Math.log((C[i + 1 + H] - C[i + 1]) / H + 1e-10) : NaN, vol: i => i >= 95 ? Math.log(((V[i + 1] - V[i - 3]) / 4 + 1e-9) / ((V[i + 1] - V[i - 95]) / 96 + 1e-9)) : NaN };
}
function feats(S, B, i, t, x) { // only candles up to and including i
  const a = 2 * Math.PI * ((t / 3600e3) % 24) / 24; x[0] = 1; x[1] = S.past(i, 4); x[2] = S.past(i, 16); x[3] = S.past(i, 96); x[4] = S.past(i, 256); x[5] = S.vol(i); x[6] = B.past(i, 4); x[7] = B.past(i, 16); x[8] = B.past(i, 96); x[9] = B.vol(i);
  x[10] = Math.sin(a); x[11] = Math.cos(a); x[12] = Math.sin(2 * a); x[13] = Math.cos(2 * a); x[14] = S.past(i, 1); return x;
}
function solve(A, b, k) { // normal equations with a small ridge
  const M = Array.from({ length: k }, (_, i) => [...Array.from({ length: k }, (_, j) => A[i * k + j] + (i === j ? 1e-6 * (A[i * k + i] + 1) : 0)), b[i]]);
  for (let c = 0; c < k; c++) { let p = c; for (let r = c + 1; r < k; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]]; for (let r = 0; r < k; r++) if (r !== c) { const f = M[r][c] / M[c][c]; if (f) for (let j = c; j <= k; j++) M[r][j] -= f * M[c][j]; } }
  return M.map((r, i) => r[k] / r[i]);
}
const dot = (w, x) => { let s = 0; for (let j = 0; j < w.length; j++) s += w[j] * x[j]; return s; };
function fit(SS, B, pn, i0, i1) { // rows i0..i1-1 whose 2 h future also ended before i1
  const A = new Float64Array(NF * NF), b = new Float64Array(NF), x = new Float64Array(NF), a = [0, 0, 0, 0, 0];
  for (const S of SS) for (let i = i0; i + H < i1; i += 2) { feats(S, B, i, pn.t0 + (i + 1) * pn.ivMs, x); const y = S.next(i), z = S.past(i, 14); if (!(x.every(Number.isFinite) && Number.isFinite(y)) || y < -11) continue; for (let r = 0; r < NF; r++) { b[r] += x[r] * y; for (let c = 0; c < NF; c++) A[r * NF + c] += x[r] * x[c]; } a[0]++; a[1] += z; a[2] += y; a[3] += z * z; a[4] += z * y; }
  const sl = (a[4] - a[1] * a[2] / a[0]) / (a[3] - a[1] * a[1] / a[0]); return { w: solve(A, b, NF), atr: [(a[2] - sl * a[1]) / a[0], sl], n: a[0] };
}
function forecast(pn, start, end) { // -> look(trade) = where the forecast sits in the coin's own last 14 days (0..1); skill per block
  const SS = pn.P.map(volSeries), b = pn.at.BTCUSDT, B = SS[b], alts = SS.filter((_, i) => i !== b), th = (end - start) / 6, look = new Map(), skill = [], W = Math.round(14 * DAY / pn.ivMs), x = new Float64Array(NF), key = t => t.sym + t.t + t.side;
  const models = []; for (let k = 1; k < 6; k++) models[k] = fit(alts, B, pn, Math.max(256, barOf(pn, start) - 200), barOf(pn, start + k * th));
  for (let k = 1; k < 6; k++) { const m = models[k]; let e1 = 0, e2 = 0, v0 = 0; for (const S of alts) { const Y = []; for (let i = barOf(pn, start + k * th) + 1; i < barOf(pn, start + (k + 1) * th) - H; i += 4) { feats(S, B, i, pn.t0 + (i + 1) * pn.ivMs, x); const y = S.next(i); if (!x.every(Number.isFinite) || y < -11) continue; Y.push([y, dot(m.w, x), m.atr[0] + m.atr[1] * S.past(i, 14)]); } const my = mean(Y.map(q => q[0])); for (const [y, f, a] of Y) { e1 += (y - f) ** 2; e2 += (y - a) ** 2; v0 += (y - my) ** 2; } } skill.push({ f: 1 - e1 / v0, a: 1 - e2 / v0 }); }
  const place = (S, m, i, f) => { const now = f(S, m, i); if (!Number.isFinite(now)) return null; let lo = 0, n = 0; for (let j = Math.max(256, i - W); j < i; j += 2) { const v = f(S, m, j); if (Number.isFinite(v)) { n++; if (v < now) lo++; } } return n >= 300 ? lo / n : null; };
  const fc = (S, m, i) => dot(m.w, feats(S, B, i, pn.t0 + (i + 1) * pn.ivMs, x)), jump = (S, m, i) => fc(S, m, i) - S.past(i, 14), btcMemo = new Map();
  return { skill, models, look(t) { const kk = key(t); if (look.has(kk)) return look.get(kk); const k = Math.min(5, Math.floor((t.t - start) / th)), s = pn.at[t.sym], i = barOf(pn, t.t); let r = null;
    if (k >= 1 && s !== undefined) { const m = models[k], bk = k + ':' + i; if (!btcMemo.has(bk)) btcMemo.set(bk, place(B, m, i, fc)); r = [place(SS[s], m, i, fc), place(SS[s], m, i, jump), btcMemo.get(bk)]; if (r.some(v => v === null)) r = null; } look.set(kk, r); return r; } };
}
const RULES = [
  { name: 'coin about to be wild (top 20%)', hit: v => v[0] >= 0.8, stop: 1 },
  { name: 'move bigger than its ATR shows (top 20%)', hit: v => v[1] >= 0.8, stop: 1 },
  { name: 'BTC about to be wild (top 20%)', hit: v => v[2] >= 0.8, stop: 1 },
  { name: 'coin about to be dead quiet (bottom 20%)', hit: v => v[0] <= 0.2 },
];
function range(rows, stat, tries = TRIES) { // rows = [t, value, flag]; range by resampling whole days, widened for all tries
  const D = {}; for (const r of rows) { const d = Math.floor(r[0] / DAY), q = D[d] = D[d] || [0, 0, 0, 0]; if (r[2]) { q[0] += r[1]; q[1]++; } else { q[2] += r[1]; q[3]++; } }
  const L = Object.values(D), tot = l => { const s = [0, 0, 0, 0]; for (const q of l) for (let i = 0; i < 4; i++) s[i] += q[i]; return s; }, R = rng(31), es = []; if (L.length < 10) return null;
  for (let b = 0; b < 4000; b++) { const v = stat(tot(L.map(() => L[Math.floor(R() * L.length)]))); if (Number.isFinite(v)) es.push(v); } if (es.length < 3500) return null;
  const v = stat(tot(L)), m = mean(es), se = Math.sqrt(mean(es.map(e => (e - m) ** 2)) * L.length / (L.length - 1)), z = tcrit(0.05 / tries / 2, Math.min(L.length, L.filter(q => q[1]).length) - 1); return { v, lo: v - z * se, hi: v + z * se };
}
const f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), f2 = v => (v >= 0 ? '+' : '') + v.toFixed(2);
// O = live-rule trades, A = all setups; prints what each rule would skip, per side (also used by scripts/factor.js)
function skipTable(O, A, rules, look, per, tries, L, pass, hint) {
  for (const sd of ['LONG', 'SHORT']) { const S = O.filter(t => t.side === sd), Q = A.filter(t => t.side === sd); L.push(`${sd}S, no rule: ${per(S).map(p => f1(sum(p.map(t => t.r)))).join(' ')} | ${S.length} tr ${f1(sum(S.map(t => t.r)))}R`);
    for (const r of rules) { const hit = t => r.hit(look(t)), sk = S.filter(hit), P = per(sk).map(p => sum(p.map(t => t.r))), edge = s => s[0] / s[1] - s[2] / s[3], a = range(S.map(t => [t.t, t.r, hit(t)]), edge, tries), w = range(Q.map(t => [t.t, t.r, hit(t)]), edge, tries), all3 = P.every(v => v < 0), few = sk.length < 20 || per(sk).some(p => p.length < 4);
      const v = few ? 'TOO FEW trades' : all3 && a && a.hi < 0 ? 'PASS' : all3 && w && w.hi < 0 ? 'PROMISING: also bad on all setups' : sum(P) >= 0 ? 'FAIL, it skips winners' : all3 ? 'loses in all 3 periods, but could be luck' : 'FAIL, not steady'; if (v === 'PASS') pass.push(`skip ${sd}: ${r.name}`); if (/^PROM/.test(v)) hint.push(`skip ${sd}: ${r.name}`);
      L.push(`  ${r.name}`, `    ${P.map(f1).join(' ')} | ${sk.length} tr ${f1(sum(P))}R (${sk.length ? f2(sum(P) / sk.length) : 0}R/tr) | all setups: skipped ${w ? f2(w.v) + 'R/tr against kept' : 'n/a'} -> ${v}`); } }
}
function report(own, wide, wider, pn, start, end) {
  const F = forecast(pn, start, end), from = start + (end - start) / 6, th = (end - from) / 3, L = [], ok = t => t.t >= from && Number.isFinite(t.r) && F.look(t), O = own.filter(ok), A = wide.filter(ok), per = l => [0, 1, 2].map(n => l.filter(t => t.t >= from + n * th && (n === 2 || t.t < from + (n + 1) * th)));
  const better = F.skill.filter(s => s.f > s.a).length, sf = mean(F.skill.map(s => s.f)), sa = mean(F.skill.map(s => s.a));
  L.push(`${O.length} live-rule trades and ${A.length} setups (all filters loosened) from ${new Date(from).toISOString().slice(5, 10)} on; the first 13 days are only for learning`, '', 'PART 1: CAN WE FORECAST THE NEXT 2 HOURS?', `  share of the ups and downs explained on unseen days (100% = perfect): forecast ${(sf * 100).toFixed(0)}%, current ATR ${(sa * 100).toFixed(0)}%`, `  forecast better than ATR in ${better} of 5 blocks -> ${better >= 4 && sf > sa ? 'YES, it adds something' : 'NO, ATR is as good'}`);
  L.push('', 'PART 2: SKIP THE TRADE?', 'R of the trades each rule would skip: 3 periods | total. A good rule skips trades that LOSE.'); const pass = [], hint = [];
  skipTable(O, A, RULES, F.look, per, TRIES, L, pass, hint);
  const wk = new Map(wider.map(t => [t.sym + t.t + t.side, t.r])), M = O.filter(t => Number.isFinite(wk.get(t.sym + t.t + t.side))).map(t => ({ ...t, d: wk.get(t.sym + t.t + t.side) - t.r }));
  L.push('', 'PART 3: WIDER STOP (1.4x, same money at risk) WHEN IT IS ABOUT TO BE WILD?', `R gained or lost against the normal stop, on the ${M.length} trades both runs have: 3 periods | total`);
  for (const sd of ['LONG', 'SHORT']) { const S = M.filter(t => t.side === sd); L.push(`${sd}S, wider on EVERY trade: ${per(S).map(p => f1(sum(p.map(t => t.d)))).join(' ')} | ${S.length} tr ${f1(sum(S.map(t => t.d)))}R (for comparison, not a rule)`);
    for (const r of RULES.filter(r => r.stop)) { const h = S.filter(t => r.hit(F.look(t))), P = per(h).map(p => sum(p.map(t => t.d))), a = range(h.map(t => [t.t, t.d, true]), s => s[0] / s[1]), few = h.length < 20 || per(h).some(p => p.length < 4), up = P.every(v => v > 0), v = few ? 'TOO FEW trades' : up && a && a.lo > 0 ? 'PASS' : sum(P) <= 0 ? 'FAIL, worse than the normal stop' : up ? 'better in all 3 periods, but could be luck' : 'FAIL, not steady'; if (v === 'PASS') pass.push(`wider stop ${sd}: ${r.name}`); L.push(`  ${r.name}`, `    ${P.map(f1).join(' ')} | ${h.length} tr ${f1(sum(P))}R -> ${v}`); } }
  L.push('', `PASSED: ${pass.join('; ') || 'none'}`, `PROMISING: ${hint.join('; ') || 'none'}`, `PASS = right in all 3 periods AND beyond luck (corrected for ${TRIES} tries).`); return { lines: L, pass, hint, F };
}
module.exports = { range, skipTable, report, forecast, volSeries, RULES };
