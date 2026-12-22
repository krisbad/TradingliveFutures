// SIGNAL FORMULAS + STRICTER TESTING (Dec 22, backtest only: nothing here is used by the live bot).
//   node scripts/backtest.js --interval 15m --days 80 --top 40 --ml alphas
// Formulas: 25 of the "101 Formulaic Alphas" (Kakushadze 2016, arXiv 1601.00991); idea to test them this way: stefan-jansen/machine-learning-for-trading.
// Own code. ADAPTED: 15m candles of coins instead of daily stocks, price moves in % (coins differ in price), volume against the coin's own average.
// Left out: formulas needing vwap or industry groups, and those that rank raw prices across coins (coin prices barely change rank).
// Every value = the coin's place among all tested coins at the entry candle's CLOSE (-0.5..+0.5), turned to the trade's side: + = formula agrees with the trade.
//   PART 1  each formula ALONE. Screened on the first 2/3 of the days, confirmed on the last 1/3.
//   PART 2  walk-forward: 6 blocks of days, learn on the past, judge the next block (4 tests). Training trades must have CLOSED a day before the
//           test block starts. Formulas are picked again inside each training period, so the test days never help choose them.
//   PART 3  SHAP: which inputs the model leans on, in R per trade, on the test trades.
'use strict';
const M = require('./ml.js');
const NAMES = M.FN.slice(0, 19), DAY = 864e5, mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

// ---- operators on one coin's series (NaN = not enough data); index i only ever looks at candles <= i
const mk = (n, f) => { const o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = f(i); return o; };
const map = (f, ...s) => mk(s[0].length, i => f(...s.map(x => x[i])));
const delay = (x, d) => mk(x.length, i => i >= d ? x[i - d] : NaN);
const delta = (x, d) => mk(x.length, i => i >= d ? x[i] - x[i - d] : NaN);
const chg = (x, d) => mk(x.length, i => i >= d ? x[i] / x[i - d] - 1 : NaN);
const roll = (x, w, f) => mk(x.length, i => i >= w - 1 ? f(x, i - w + 1, i) : NaN);
const sma = (x, w) => roll(x, w, (a, s, e) => { let t = 0; for (let i = s; i <= e; i++) t += a[i]; return t / (e - s + 1); });
const tmin = (x, w) => roll(x, w, (a, s, e) => { let t = Infinity; for (let i = s; i <= e; i++) { if (a[i] !== a[i]) return NaN; if (a[i] < t) t = a[i]; } return t; });
const tmax = (x, w) => roll(x, w, (a, s, e) => { let t = -Infinity; for (let i = s; i <= e; i++) { if (a[i] !== a[i]) return NaN; if (a[i] > t) t = a[i]; } return t; });
const std = (x, w) => roll(x, w, (a, s, e) => { const n = e - s + 1; let m = 0; for (let i = s; i <= e; i++) m += a[i]; m /= n; let v = 0; for (let i = s; i <= e; i++) v += (a[i] - m) ** 2; return Math.sqrt(v / n); });
const tsrank = (x, w) => roll(x, w, (a, s, e) => { let c = 0; for (let i = s; i <= e; i++) { if (a[i] !== a[i]) return NaN; c += a[i] < a[e] ? 1 : a[i] === a[e] ? 0.5 : 0; } return c / (e - s + 1); });
const corr = (x, y, w) => mk(x.length, e => { if (e < w - 1) return NaN; let mx = 0, my = 0; for (let i = e - w + 1; i <= e; i++) { mx += x[i]; my += y[i]; } mx /= w; my /= w; let a = 0, b = 0, c = 0; for (let i = e - w + 1; i <= e; i++) { const p = x[i] - mx, q = y[i] - my; a += p * q; b += p * p; c += q * q; } if (a !== a) return NaN; return b > 1e-18 * mx * mx && c > 1e-18 * my * my && b * c > 0 ? Math.max(-1, Math.min(1, a / Math.sqrt(b * c))) : 0; });
// ---- operators over all coins at once: X = [series per coin]
const each = (P, f) => P.map(f);
function rank(X) { // place among the coins at each candle, 0..1; ties share a place; NaN when under 10 coins have a value
  const n = X[0].length, out = X.map(() => new Float64Array(n).fill(NaN)), ix = [];
  for (let i = 0; i < n; i++) { ix.length = 0; for (let k = 0; k < X.length; k++) if (Number.isFinite(X[k][i])) ix.push(k); const m = ix.length; if (m < 10) continue; ix.sort((a, b) => X[a][i] - X[b][i]);
    for (let a = 0; a < m;) { let b = a; while (b + 1 < m && X[ix[b + 1]][i] === X[ix[a]][i]) b++; const r = (a + b) / 2 / (m - 1); for (; a <= b; a++) out[ix[a]][i] = r; } }
  return out;
}
const zip = (f, ...Xs) => Xs[0].map((_, k) => map(f, ...Xs.map(X => X[k])));
const ALPHAS = {
  a2: ['volume rising with green candle', P => { const a = rank(each(P, p => delta(map(Math.log, p.v), 2))), b = rank(each(P, p => map((c, o) => c / o - 1, p.c, p.o))); return a.map((x, k) => map(q => -q, corr(x, b[k], 6))); }],
  a6: ['price and volume moving apart', P => each(P, p => map(q => -q, corr(p.o, p.v, 10)))],
  a9: ['steady 5-candle drift, else fade', P => each(P, p => { const d = p.r, lo = tmin(d, 5), hi = tmax(d, 5); return map((x, l, h) => l !== l ? NaN : l > 0 || h < 0 ? x : -x, d, lo, hi); })],
  a12: ['fade the move on rising volume', P => each(P, p => map((v, r) => -Math.sign(v) * r, delta(p.v, 1), p.r))],
  a14: ['fade speeding-up returns', P => { const a = rank(each(P, p => delta(p.r, 3))); return a.map((x, k) => map((u, w) => -u * w, x, corr(P[k].o, P[k].v, 10))); }],
  a17: ['fade a stretched high on volume', P => zip((a, b, c) => -a * b * c, rank(each(P, p => tsrank(p.c, 10))), rank(each(P, p => delta(p.r, 1))), rank(each(P, p => tsrank(p.rv, 5))))],
  a18: ['fade big candle bodies', P => each(P, p => { const b = map((c, o) => c / o - 1, p.c, p.o); return map((s, x, q) => -(s * 100 + x * 100 + q), std(map(Math.abs, b), 5), b, corr(p.c, p.o, 10)); })],
  a20: ['open against last candle', P => { const g = f => rank(each(P, p => map((o, x) => o / x - 1, p.o, delay(p[f], 1)))); return zip((a, b, c) => -a * b * c, g('h'), g('c'), g('l')); }],
  a22: ['high/volume link breaking', P => zip((a, b) => -a * b, each(P, p => delta(corr(p.h, p.v, 5), 5)), rank(each(P, p => std(p.r, 20))))],
  a23: ['fade a new push above average', P => each(P, p => map((m, h, d) => m !== m ? NaN : m < h ? -d : 0, sma(p.h, 20), p.h, chg(p.h, 2)))],
  a24: ['slow trend: distance from low', P => each(P, p => { const m = sma(p.c, 100), dm = mk(m.length, i => i >= 100 ? (m[i] - m[i - 100]) / p.c[i - 100] : NaN); return map((q, c, l, d) => q !== q ? NaN : q <= 0.05 ? -(c / l - 1) : -d, dm, p.c, tmin(p.c, 100), chg(p.c, 3)); })],
  a26: ['volume and highs peaking together', P => each(P, p => map(q => -q, tmax(corr(tsrank(p.v, 5), tsrank(p.h, 5), 5), 3)))],
  a30: ['3 same-colour closes on volume', P => { const s = each(P, p => mk(p.c.length, i => i < 3 ? NaN : Math.sign(p.c[i] - p.c[i - 1]) + Math.sign(p.c[i - 1] - p.c[i - 2]) + Math.sign(p.c[i - 2] - p.c[i - 3]))); return zip((a, x, y) => (1 - a) * x / y, rank(s), each(P, p => sma(p.v, 5)), each(P, p => sma(p.v, 20))); }],
  a33: ['fade the candle', P => each(P, p => map((o, c) => o / c - 1, p.o, p.c))],
  a34: ['calm coin after a dip', P => zip((a, b) => 2 - a - b, rank(each(P, p => map((x, y) => y > 0 ? x / y : NaN, std(p.r, 2), std(p.r, 5)))), rank(each(P, p => p.r)))],
  a35: ['volume up, price quiet', P => each(P, p => map((a, b, c) => a * (1 - b) * (1 - c), tsrank(p.v, 32), tsrank(map((c, h, l) => c + h - l, p.c, p.h, p.l), 16), tsrank(p.r, 32)))],
  a37: ['long memory of candle bodies', P => { const ob = each(P, p => map((o, c) => o / c - 1, p.o, p.c)); return zip((a, b) => a + b, rank(P.map((p, k) => { const d = delay(ob[k], 1); d[0] = 0; return corr(d, p.c, 200); })), rank(ob)); }],
  a38: ['fade a 10-candle high', P => zip((a, b) => -a * b, rank(each(P, p => tsrank(p.c, 10))), rank(each(P, p => map((c, o) => c / o, p.c, p.o))))],
  a40: ['fade wild coins on volume', P => zip((a, b) => -a * b, rank(each(P, p => map((s, c) => s / c, std(p.h, 10), p.c))), each(P, p => corr(p.h, p.v, 10)))],
  a43: ['busy volume after a 7-candle drop', P => each(P, p => map((a, b) => a * b, tsrank(p.rv, 20), tsrank(map(x => -x, chg(p.c, 7)), 8)))],
  a46: ['trend bending', P => each(P, p => mk(p.c.length, i => { if (i < 20) return NaN; const c = p.c, x = ((c[i - 20] - c[i - 10]) / 10 - (c[i - 10] - c[i]) / 10) / c[i]; return x > 0.0025 ? -1 : x < 0 ? 1 : -p.r[i]; }))],
  a53: ['close position against 9 candles ago', P => each(P, p => map(x => -x, delta(map((c, h, l) => h > l ? (2 * c - h - l) / Math.max(c - l, (h - l) * 0.05) : 0, p.c, p.h, p.l), 9)))],
  a54: ['close near the low', P => each(P, p => map((o, h, l, c) => h > l ? -((l - c) * (o / c) ** 5) / (l - h) : -0.5, p.o, p.h, p.l, p.c))],
  a55: ['12-candle position vs volume', P => { const a = rank(each(P, p => map((c, l, h) => h > l ? (c - l) / (h - l) : 0.5, p.c, tmin(p.l, 12), tmax(p.h, 12)))), b = rank(each(P, p => p.rv)); return a.map((x, k) => map(q => -q, corr(x, b[k], 6))); }],
  a101: ['strong candle body', P => each(P, p => map((o, h, l, c) => h > l ? (c - o) / (h - l) : 0, p.o, p.h, p.l, p.c))],
};
const IDS = Object.keys(ALPHAS), label = id => `#${id.slice(1)} ${ALPHAS[id][0]}`;

function panel(k, syms, iv, ivMs) { // all coins on one time grid
  const have = syms.filter(s => k[s + ':' + iv] && k[s + ':' + iv].length > 300); let t0 = Infinity, t1 = 0;
  for (const s of have) { const a = k[s + ':' + iv]; t0 = Math.min(t0, a[0][0]); t1 = Math.max(t1, a[a.length - 1][0]); }
  const n = Math.round((t1 - t0) / ivMs) + 1;
  const P = have.map(s => { const p = { sym: s }; for (const f of 'ohlcv') p[f] = new Float64Array(n).fill(NaN); for (const r of k[s + ':' + iv]) { const i = Math.round((r[0] - t0) / ivMs); p.o[i] = +r[1]; p.h[i] = +r[2]; p.l[i] = +r[3]; p.c[i] = +r[4]; p.v[i] = Math.max(+r[5], 1e-9); } p.r = chg(p.c, 1); const m = sma(p.v, 20); p.rv = map((a, b) => a / b, p.v, m); return p; });
  return { P, t0, n, ivMs, at: Object.fromEntries(have.map((s, i) => [s, i])) };
}
const barOf = (pn, t) => Math.floor((t - pn.t0) / pn.ivMs); // t = close time of the entry candle -> that same candle, never a later one
function attach(pn, lists, log) { // t.a = [25 values]; one formula in memory at a time
  for (const l of lists) for (const t of l) t.a = [];
  for (const id of IDS) { const R = rank(ALPHAS[id][1](pn.P)); for (const l of lists) for (const t of l) { const s = pn.at[t.sym], i = barOf(pn, t.t), v = s === undefined || i < 0 || i >= pn.n ? NaN : R[s][i]; t.a.push(Number.isFinite(v) ? (v - 0.5) * (t.side === 'LONG' ? 1 : -1) : NaN); } if (log) log(id); if (global.gc) global.gc(); }
}

// ---- PART 1: one formula alone
function ranks(v) { const ix = v.map((_, i) => i).sort((a, b) => v[a] - v[b]), r = new Float64Array(v.length); for (let a = 0; a < ix.length;) { let b = a; while (b + 1 < ix.length && v[ix[b + 1]] === v[ix[a]]) b++; const m = (a + b) / 2; for (; a <= b; a++) r[ix[a]] = m; } return r; }
// Fees cost more R on a tight stop, and longs and shorts have different averages. Both make a formula look useful on purely random prices,
// so the part explained by side and stop size is taken out before measuring.
function clean(v, st, rows) { const o = new Float64Array(v.length); for (const sd of ['LONG', 'SHORT']) { const ix = []; rows.forEach((r, i) => { if (r.side === sd) ix.push(i); }); if (!ix.length) continue; const mv = mean(ix.map(i => v[i])), ms = mean(ix.map(i => st[i])); let a = 0, b = 0; for (const i of ix) { a += (v[i] - mv) * (st[i] - ms); b += (st[i] - ms) ** 2; } const k = b > 0 ? a / b : 0; for (const i of ix) o[i] = v[i] - mv - k * (st[i] - ms); } return o; }
function ic(rows, j, tries, B = 6000) { // rank correlation of the formula with the trade's net R; range from resampling whole days, widened for the number of tries
  const n = rows.length; if (n < 60) return null; const st = ranks(rows.map(r => r.x[1])), x = clean(ranks(rows.map(r => r.a[j])), st, rows), y = clean(ranks(rows.map(r => r.r)), st, rows), D = {};
  rows.forEach((r, i) => { const d = Math.floor(r.t / DAY), q = D[d] = D[d] || [0, 0, 0, 0, 0, 0], a = x[i] / n, b = y[i] / n; q[0]++; q[1] += a; q[2] += b; q[3] += a * a; q[4] += b * b; q[5] += a * b; });
  const L = Object.values(D), cor = s => { const u = s[3] - s[1] * s[1] / s[0], w = s[4] - s[2] * s[2] / s[0]; return u > 0 && w > 0 ? (s[5] - s[1] * s[2] / s[0]) / Math.sqrt(u * w) : 0; }, add = (a, b) => { for (let i = 0; i < 6; i++) a[i] += b[i]; return a; };
  const v = cor(L.reduce(add, [0, 0, 0, 0, 0, 0])); if (L.length < 8) return { ic: v, n, lo: null, hi: null }; const R = rng(97 + j), es = new Float64Array(B);
  for (let b = 0; b < B; b++) { const s = [0, 0, 0, 0, 0, 0]; for (let i = 0; i < L.length; i++) add(s, L[Math.floor(R() * L.length)]); es[b] = cor(s); }
  // days are few, so the range uses the resampled spread with a small-sample margin instead of the extreme resamples themselves
  const m = mean([...es]), se = Math.sqrt(mean([...es].map(e => (e - m) ** 2))) * Math.sqrt(L.length / (L.length - 1)), z = tcrit(0.05 / tries / 2, L.length - 1);
  return { ic: v, n, lo: v - z * se, hi: v + z * se };
}
function tcrit(p, df) { let lo = -8, hi = 0; for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; ncdf(m) < p ? lo = m : hi = m; } const z = -lo; return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df * df); } // Student t from the normal (Cornish-Fisher)
function ncdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI), p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x < 0 ? p : 1 - p; }
function screen(rows, from, to) { // -> formulas that predict R beyond luck (25 tries), with the same sign in both halves of the days
  const mid = (from + to) / 2, A = rows.filter(r => r.t < mid), B = rows.filter(r => r.t >= mid), out = [];
  IDS.forEach((id, j) => { const q = ic(rows, j, IDS.length), a = ic(A, j, 1, 10), b = ic(B, j, 1, 10); if (q) out.push({ id, j, ...q, h: [a && a.ic, b && b.ic], ok: q.lo !== null && q.lo * q.hi > 0 && !!a && !!b && a.ic * b.ic > 0 && a.ic * q.ic > 0 }); });
  return out;
}

// ---- PART 2: the transfer-learning trees from ml.js, with or without formulas as extra inputs
const leaf = n => Math.max(15, Math.round(n * 0.02));
function trainTL(O, W, vCut, pick) {
  const X = l => l.map(r => ({ ...r, x: pick.length ? r.x.concat(pick.map(j => r.a[j])) : r.x })), o = X(O), w = X(W), cuts = M.binner(w), early = l => l.filter(r => r.e < vCut), late = o.filter(r => r.t >= vCut), eO = early(o), eW = early(w);
  const p0 = M.boost(eW, cuts, null, 300, 0.05, leaf(eW.length), 13, late), f0 = M.boost(eO, cuts, p0.m, 80, 0.03, leaf(eO.length), 17, late);
  const m = M.boost(o, cuts, M.boost(w, cuts, null, p0.bestN, 0.05, leaf(w.length), 13).m, f0.bestN, 0.03, leaf(o.length), 17).m, shift = mean(o.map(r => r.y - M.predict(m, cuts, r.x)));
  return { m, cuts, shift, names: NAMES.concat(pick.map(j => label(IDS[j]))), x: r => pick.length ? r.x.concat(pick.map(j => r.a[j])) : r.x };
}
const score = (T, r) => M.predict(T.m, T.cuts, T.x(r)) + T.shift;

// ---- PART 3: exact SHAP for small trees (depth 3 = at most 7 different inputs per tree). Sum of all inputs + base = the prediction.
function shap(T, r) {
  const b = M.bin(T.cuts, T.x(r)), phi = new Float64Array(T.names.length); let base = T.m.base + T.shift;
  for (const t of T.m.trees) {
    const F = []; (function w(q) { if (q.j === undefined) return; if (!F.includes(q.j)) F.push(q.j); w(q.l); w(q.r); })(t); const m = F.length, V = new Float64Array(1 << m);
    for (let S = 0; S < 1 << m; S++) V[S] = (function f(q) { if (q.j === undefined) return q.v; if (S >> F.indexOf(q.j) & 1) return f(b[q.j] <= q.b ? q.l : q.r); return (q.l.n * f(q.l) + q.r.n * f(q.r)) / (q.l.n + q.r.n); })(t);
    base += t.lr * V[0]; const W = WT[m];
    for (let k = 0; k < m; k++) { let s = 0; for (let S = 0; S < 1 << m; S++) if (!(S >> k & 1)) s += W[bits(S)] * (V[S | 1 << k] - V[S]); phi[F[k]] += t.lr * s; }
  }
  return { base, phi };
}
const bits = x => { let c = 0; while (x) { c += x & 1; x >>= 1; } return c; }, fact = n => n < 2 ? 1 : n * fact(n - 1);
const WT = Array.from({ length: 8 }, (_, m) => Array.from({ length: m }, (_, s) => fact(s) * fact(m - s - 1) / fact(m)));

const prep = list => list.filter(t => t.a && t.a.every(Number.isFinite)).map(t => { const p = M.prep([{ ...t, g: undefined }])[0]; return p && { ...p, a: t.a }; }).filter(Boolean).sort((a, b) => a.t - b.t);
function report(ownRaw, wideRaw, start, end) {
  const own = prep(ownRaw), wide = prep(wideRaw), L = [], f3 = v => (v >= 0 ? '+' : '') + v.toFixed(3), cut = start + (end - start) * 2 / 3;
  L.push(`${own.length} live-rule trades and ${wide.length} setups (all filters loosened); ${IDS.length} formulas`);
  // part 1
  const S = screen(wide.filter(r => r.t < cut && r.e < cut), start, cut), hit = S.filter(s => s.ok), last = wide.filter(r => r.t >= cut), ownLast = own.filter(r => r.t >= cut), passed = [];
  L.push('', 'PART 1: EACH FORMULA ALONE', 'number = link with the trade result: 0 = useless, + = agree with the formula, - = do the opposite. Real ones are usually only 0.02 to 0.10.');
  for (const s of S.slice().sort((a, b) => Math.abs(b.ic) - Math.abs(a.ic)).filter((s, i) => i < 6 || s.ok)) {
    let v = 'could be luck'; const c = ic(last, s.j, Math.max(1, hit.length)), o = ic(ownLast, s.j, 1);
    if (s.ok) { const good = c && c.lo !== null && c.lo * c.hi > 0 && c.ic * s.ic > 0; v = good && o && o.ic * s.ic <= 0 ? 'works on all setups, NOT on your live-rule trades' : good ? 'PASS' : c && c.ic * s.ic > 0 ? 'same direction later, but could be luck' : 'FAIL on the last third'; if (v === 'PASS') passed.push(s); }
    L.push(`  ${label(s.id)}`, `    first 2/3 ${f3(s.ic)} (${f3(s.lo)} to ${f3(s.hi)}) | last 1/3 ${c ? f3(c.ic) : 'n/a'} | live rules, last 1/3 ${o ? f3(o.ic) : 'too few'} -> ${v}`);
  }
  L.push(`PASSED ALONE: ${passed.map(s => label(s.id)).join('; ') || 'none'} (${hit.length} of ${IDS.length} got past the first 2/3)`);
  // part 2
  M.setTries(8); // 6 model versions were already tried on these days + these 2
  const th = (end - start) / 6, pool = { base: [], plus: [] }, tests = [], imp = {}; let anyPick = 0;
  L.push('', 'PART 2: MODEL, 4 WALK-FORWARD TESTS');
  for (let k = 2; k < 6; k++) {
    const from = start + k * th, to = from + th, lim = from - DAY, tr = l => l.filter(r => r.e < lim), O = tr(own), W = tr(wide), T = own.filter(r => r.t >= from && r.t < to);
    if (O.length < 80 || W.length < 200 || T.length < 15) { L.push(`  test ${k - 1}: too few trades (${O.length} own / ${W.length} setups to learn from, ${T.length} to judge)`); continue; }
    const pick = screen(W, start, lim).filter(s => s.ok).map(s => s.j), vCut = start + (lim - start) * 0.7, A = trainTL(O, W, vCut, []), B = pick.length ? trainTL(O, W, vCut, pick) : A; anyPick += pick.length;
    const pa = T.map(r => score(A, r)), pb = pick.length ? T.map(r => score(B, r)) : pa; T.forEach((r, i) => { pool.base.push([r, pa[i]]); pool.plus.push([r, pb[i]]); });
    const sum = p => T.reduce((s, r, i) => s + (p[i] > 0 ? r.r : 0), 0), all = T.reduce((s, r) => s + r.r, 0); tests.push({ all, a: sum(pa), b: sum(pb) });
    L.push(`  test ${k - 1} (${new Date(from).toISOString().slice(5, 10)} to ${new Date(to).toISOString().slice(5, 10)}): take all ${T.length} tr ${all.toFixed(1)}R | model ${sum(pa).toFixed(1)}R | model + formulas ${sum(pb).toFixed(1)}R (${pick.map(j => '#' + IDS[j].slice(1)).join(' ') || 'no formula was good enough'})`);
    const step = Math.max(1, Math.ceil(T.length / 250)), H = {}; for (let i = 0; i < T.length; i += step) { const z = B.x(T[i]), q = shap(B, T[i]).phi; B.names.forEach((n, j) => { (H[n] = H[n] || []).push([z[j], q[j]]); }); }
    for (const [n, v] of Object.entries(H)) { const mx = mean(v.map(a => a[0])), mp = mean(v.map(a => a[1])), cv = mean(v.map(a => (a[0] - mx) * (a[1] - mp))); (imp[n] = imp[n] || []).push([mean(v.map(a => Math.abs(a[1]))), Math.sign(cv)]); }
  }
  const verdict = {};
  for (const [key, nm] of [['base', 'Model'], ['plus', 'Model + formulas']]) {
    if (pool[key].length < 60) { verdict[key] = 'too few trades'; continue; } if (key === 'plus' && !anyPick) { verdict[key] = 'same as the model: no formula was ever picked'; L.push(`${nm}: ${verdict[key]}`); continue; }
    const r = M.judge(pool[key].map(a => a[0]), pool[key].map(a => a[1])), won = tests.filter(t => (key === 'base' ? t.a : t.b) > t.all).length, ok = tests.length === 4 && r.take.tot > r.all.tot && r.lo !== null && r.lo > 0 && won >= 3;
    verdict[key] = ok ? 'PASS -> worth a live paper tag' : 'FAIL -> do not use';
    L.push(`${nm}, all tests: TAKE ${r.take.n} tr ${r.take.win}% ${r.take.tot}R (${r.take.avg}R/tr) | SKIP ${r.skip.n} tr ${r.skip.tot}R | take all ${r.all.tot}R | AUC ${r.auc}`, `    edge range ${r.lo === null ? 'n/a' : r.lo + ' to ' + r.hi + 'R'}, better than take-all in ${won} of ${tests.length} tests -> ${verdict[key]}`);
  }
  // part 3
  L.push('', 'PART 3: WHAT THE MODEL LEANS ON (SHAP, R per trade it moves the score)');
  const n = tests.length, top = Object.entries(imp).map(([k, v]) => ({ k, w: v.reduce((s, a) => s + a[0], 0) / n, up: v.filter(a => a[1] > 0).length, dn: v.filter(a => a[1] < 0).length, seen: v.length })).filter(a => a.w > 0.0005).sort((a, b) => b.w - a.w).slice(0, 8);
  for (const a of top) L.push(`  ${a.k.padEnd(12)} ${a.w.toFixed(3)}R  ${a.up === n ? 'higher = better in every test' : a.dn === n ? 'higher = worse in every test' : a.seen < n ? `used in ${a.seen} of ${n} tests` : 'CHANGES DIRECTION between tests -> looks like noise'}`);
  if (!top.length) L.push('  nothing: the model found no useful input, it scores every trade about the same');
  L.push('', 'PASS in part 2 = more total R than taking every trade, the whole edge range above 0 (8 tries), and better in at least 3 of 4 tests.');
  return { lines: L, screen: S, passed, verdict, pool, tests };
}
module.exports = { report, panel, attach, rank, ic, screen, shap, trainTL, score, prep, ALPHAS, IDS, barOf, corr, tsrank, tcrit };
