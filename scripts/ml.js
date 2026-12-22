// MODELS TEST (Dec 22, backtest only: nothing here is used by the live bot).  node scripts/backtest.js --interval 15m --days 80 --top 40 --ml 1
//   KNN  = k nearest neighbours: the average net R of the k past setups (same side) that look most like the new one.
//   GBT  = gradient-boosted trees on net R. "transfer" = trees pre-trained on EVERY setup (filters loosened), then fine-tuned with a few more
//          trees on the setups the live rules really take. "own" = the same trees on the live rules' setups only, to see if pre-training helps.
// Fairness: a model only sees trades that were already CLOSED before the test period starts (purged). k, the number of trees and so on are
// chosen inside the training days. The bar is fixed (predicted net R > 0 = take), never tuned on the test days. Two separate tests:
//   Test 1: learn on the first third, judge the second third.   Test 2: learn on the first two thirds, judge the last third.
'use strict';
const FN = ['short', 'stop%', 'atr%', 'volRatio', 'cross', 'trend', 'slope', 'momentum', 'body', 'btcAlign', 'hourSin', 'hourCos', 'adx', 'adxSlope', 'btcRet', 'btcVol', 'retest', 'di', 'crt1h'];
function row(t) { // t.f = scan.js entryFeatures
  const f = t.f, a = f[10] / 24 * 2 * Math.PI, c = (x, m) => Math.max(-m, Math.min(m, x));
  return [f[0] ? 0 : 1, f[1], f[2], Math.log(Math.max(0.05, Math.min(20, f[3]))), c(f[4], 5), c(f[5], 8), c(f[6], 4), c(f[7], 10), c(f[8], 4), f[9], Math.sin(a), Math.cos(a), f[11], c(f[12], 15), c(f[13], 5), Math.log(Math.max(0.05, Math.min(20, f[14]))), t.kind === 'RETEST' ? 1 : 0, t.kind === 'DI' ? 1 : 0, (t.pat || []).includes('crt1h') ? 1 : 0, ...(t.g || [])];
}
// Dec 22: funding + premium, seen from the trade's side (+ = in the trade's favour: a short is PAID when funding is positive). Only values already
// published at the entry candle's close are used. null = this coin has no usable data at that time.
const GN = ['funding', 'funding3d', 'fundingZ', 'premium', 'premiumZ', 'premiumMove8h', 'marketFunding'];
FN.push(...GN);
function fundingFeatures(F) {
  const last = (a, t) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m][0] <= t) lo = m + 1; else hi = m; } return lo - 1; }; // last item published at or before t
  const rate8 = (f, i) => { const h = i > 0 ? Math.max(1, Math.min(8, Math.round((f[i][0] - f[i - 1][0]) / 3600e3))) : 8; return f[i][1] * 8 / h; }; // coins settle every 1, 4 or 8 h: put all on 8 h
  const z = (v, x) => { const m = mean(v), sd = Math.sqrt(mean(v.map(y => (y - m) ** 2))); return sd > 0 ? Math.max(-4, Math.min(4, (x - m) / sd)) : 0; }, c = (x, m) => Math.max(-m, Math.min(m, x));
  const mk = new Map(), syms = Object.keys(F), market = (t) => { const h = Math.floor(t / 3600e3); if (!mk.has(h)) { const v = []; for (const s of syms) { const i = last(F[s].f, h * 3600e3); if (i > 0) v.push(rate8(F[s].f, i)); } v.sort((a, b) => a - b); mk.set(h, v.length ? v[v.length >> 1] : 0); } return mk.get(h); };
  return (t) => {
    const o = F[t.sym]; if (!o) return null; const { f, p } = o, i = last(f, t.t), j = last(p, t.t); if (i < 10 || j < 48 || t.t - f[i][0] > 9 * 3600e3 || t.t - p[j][0] > 3 * 3600e3) return null;
    const d = t.side === 'LONG' ? -1 : 1, r = rate8(f, i); let sum = 0, a = i; while (a >= 0 && f[a][0] > t.t - 3 * 864e5) sum += f[a--][1];
    const fh = []; for (let q = i; q >= 0 && f[q][0] > t.t - 14 * 864e5; q--) fh.push(rate8(f, q)); const ph = p.slice(Math.max(0, j - 167), j + 1).map(x => x[1]);
    return [d * c(r * 1e4, 30), d * c(sum * 1e4, 150), d * z(fh, r), d * c(p[j][1] * 1e4, 60), d * z(ph, p[j][1]), d * c((p[j][1] - p[j - 8][1]) * 1e4, 60), d * c(market(t.t) * 1e4, 15)];
  };
}
const prep = (list) => list.filter(t => Array.isArray(t.f) && t.f.length >= 15 && t.f.every(Number.isFinite) && Number.isFinite(t.r)).map(t => ({ t: t.t, e: t.e || t.t, side: t.side, sym: t.sym, r: t.r, y: Math.max(-1.5, Math.min(2.5, t.r)), x: row(t) }));
const mean = (a) => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

// ---- gradient-boosted trees (squared loss, histogram splits, depth 3)
const BINS = 24;
function binner(rows) { const nf = rows[0].x.length, cuts = []; for (let j = 0; j < nf; j++) { const v = rows.map(r => r.x[j]).sort((a, b) => a - b), u = new Set(); for (let b = 1; b < BINS; b++) u.add(v[Math.floor(b * v.length / BINS)]); cuts.push([...u]); } return cuts; }
const bin = (cuts, x) => x.map((v, j) => { const c = cuts[j]; let lo = 0, hi = c.length; while (lo < hi) { const m = (lo + hi) >> 1; if (v >= c[m]) lo = m + 1; else hi = m; } return lo; });
function growTree(B, g, idx, depth, minLeaf) {
  const G = idx.reduce((s, i) => s + g[i], 0), n = idx.length, leaf = { v: G / (n + 20), n }; // shrunk toward 0
  if (depth === 0 || n < 2 * minLeaf) return leaf;
  let best = null; const nf = B[0].length, base = G * G / (n + 20);
  for (let j = 0; j < nf; j++) {
    const sg = new Float64Array(BINS), sn = new Int32Array(BINS); for (const i of idx) { sg[B[i][j]] += g[i]; sn[B[i][j]]++; }
    let gl = 0, nl = 0; for (let b = 0; b < BINS - 1; b++) { gl += sg[b]; nl += sn[b]; if (nl < minLeaf || n - nl < minLeaf) continue; const gr = G - gl, gain = gl * gl / (nl + 20) + gr * gr / (n - nl + 20) - base; if (gain > 1e-9 && (!best || gain > best.gain)) best = { gain, j, b }; }
  }
  if (!best) return leaf;
  const L = [], R = []; for (const i of idx) (B[i][best.j] <= best.b ? L : R).push(i);
  return { j: best.j, b: best.b, gain: best.gain, n, l: growTree(B, g, L, depth - 1, minLeaf), r: growTree(B, g, R, depth - 1, minLeaf) };
}
const evalTree = (T, b) => { while (T.j !== undefined) T = b[T.j] <= T.b ? T.l : T.r; return T.v; };
function boost(rows, cuts, start, n, lr, minLeaf, seed, valid) { // start = { base, trees }; returns the model and, with valid rows, the best number of new trees
  const m = { base: start ? start.base : mean(rows.map(r => r.y)), trees: start ? start.trees.slice() : [] }, R = rng(seed), had = m.trees.length;
  const B = rows.map(r => bin(cuts, r.x)), p = B.map(b => m.base + m.trees.reduce((s, T) => s + T.lr * evalTree(T, b), 0));
  const VB = valid && valid.map(r => bin(cuts, r.x)), vp = VB && VB.map(b => m.base + m.trees.reduce((s, T) => s + T.lr * evalTree(T, b), 0));
  const loss = () => mean(valid.map((r, i) => (r.y - vp[i]) ** 2)); let bestL = valid ? loss() : 0, bestN = 0;
  for (let k = 1; k <= n; k++) {
    const g = rows.map((r, i) => r.y - p[i]), idx = rows.map((_, i) => i).filter(() => R() < 0.6); if (idx.length < 2 * minLeaf) break;
    const T = growTree(B, g, idx, 3, minLeaf); T.lr = lr; m.trees.push(T); B.forEach((b, i) => { p[i] += lr * evalTree(T, b); });
    if (valid) { VB.forEach((b, i) => { vp[i] += lr * evalTree(T, b); }); const l = loss(); if (l < bestL - 1e-6) { bestL = l; bestN = k; } }
  }
  if (valid) m.trees = m.trees.slice(0, had + bestN);
  return { m, bestN };
}
const predict = (m, cuts, x) => { const b = bin(cuts, x); return m.base + m.trees.reduce((s, T) => s + T.lr * evalTree(T, b), 0); };
function importance(m) { const g = {}; const walk = T => { if (T.j === undefined) return; g[FN[T.j]] = (g[FN[T.j]] || 0) + T.gain; walk(T.l); walk(T.r); }; m.trees.forEach(walk); return Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 5).map(x => x[0]); }

// ---- k nearest neighbours (z-scored features, same side only)
function knn(rows) {
  const nf = rows[0].x.length, mu = [], sd = []; for (let j = 0; j < nf; j++) { const v = rows.map(r => r.x[j]); mu[j] = mean(v); sd[j] = Math.sqrt(mean(v.map(z => (z - mu[j]) ** 2))) || 1; }
  const z = x => Float64Array.from(x, (v, j) => Math.max(-3, Math.min(3, (v - mu[j]) / sd[j]))), mem = rows.map(r => ({ z: z(r.x), y: r.y, side: r.side }));
  return (r, ks) => { const q = z(r.x), d = mem.filter(m => m.side === r.side).map(m => { let s = 0; for (let j = 0; j < nf; j++) { const e = q[j] - m.z[j]; s += e * e; } return [s, m.y]; }).sort((a, b) => a[0] - b[0]); return ks.map(k => mean(d.slice(0, k).map(e => e[1]))); };
}
const KS = [15, 25, 50, 100, 200];

function auc(rows, p) { const o = rows.map((r, i) => [p[i], r.r > 0 ? 1 : 0]).sort((a, b) => a[0] - b[0]); let rs = 0, n1 = 0; for (let i = 0; i < o.length;) { let j = i; while (j < o.length && o[j][0] === o[i][0]) j++; const rk = (i + j + 1) / 2; for (; i < j; i++) if (o[i][1]) { rs += rk; n1++; } } const n0 = o.length - n1; return n1 && n0 ? (rs - n1 * (n1 + 1) / 2) / (n1 * n0) : null; }
// LUCK CORRECTION (Dec 22): every model tried is another chance to win by luck, so the lower end of the range moves out with the number of
// tries (Bonferroni: 5% shared by TRIES). 3 models without funding + 3 with it = 6. Raise it when more models are tried on these same days.
let TRIES = 3;
function judge(rows, p) { // take = p > 0; edge = avg R taken - avg R skipped, range by resampling whole DAYS (trades of one day move together)
  const st = (l) => ({ n: l.length, win: l.length ? Math.round(l.filter(r => r.r > 0).length / l.length * 1000) / 10 : 0, tot: +l.reduce((s, r) => s + r.r, 0).toFixed(1), avg: +mean(l.map(r => r.r)).toFixed(3) });
  const T = rows.filter((_, i) => p[i] > 0), S = rows.filter((_, i) => !(p[i] > 0)), days = {}; rows.forEach((r, i) => { const d = Math.floor(r.t / 864e5); (days[d] = days[d] || []).push([r.r, p[i] > 0]); });
  const D = Object.values(days), R = rng(7), es = []; for (let b = 0; b < 3000; b++) { let ts = 0, tn = 0, ss = 0, sn = 0; for (let k = 0; k < D.length; k++) for (const [r, t] of D[Math.floor(R() * D.length)]) if (t) { ts += r; tn++; } else { ss += r; sn++; } if (tn && sn) es.push(ts / tn - ss / sn); }
  es.sort((a, b) => a - b); const a = auc(rows, p);
  return { all: st(rows), take: st(T), skip: st(S), auc: a === null ? null : +a.toFixed(3), lo: es.length > 1500 ? +es[Math.floor(es.length * 0.05 / TRIES)].toFixed(2) : null, hi: es.length > 1500 ? +es[Math.min(es.length - 1, Math.floor(es.length * (1 - 0.05 / TRIES)))].toFixed(2) : null };
}
function fold(own, broad, from, cut, to) {
  const tr = (l) => l.filter(r => r.t >= from && r.e < cut).sort((a, b) => a.t - b.t), O = tr(own), W = tr(broad), test = own.filter(r => r.t >= cut && r.t < to);
  if (O.length < 80 || W.length < 200 || test.length < 40) return { few: `${O.length} own / ${W.length} broad training trades, ${test.length} test trades` };
  const vCut = from + (cut - from) * 0.7, early = l => l.filter(r => r.e < vCut), late = O.filter(r => r.t >= vCut), out = { trainOwn: O.length, trainBroad: W.length, test: test.length, models: {} };
  const leaf = n => Math.max(15, Math.round(n * 0.02));
  // KNN: choose k on the late part of the training days
  { const Q = knn(early(W)), err = KS.map(() => 0); late.forEach(r => Q(r, KS).forEach((v, i) => { err[i] += (r.y - v) ** 2; })); const k = late.length ? KS[err.indexOf(Math.min(...err))] : 50; const F = knn(W); out.models['KNN (k=' + k + ')'] = { kind: 'KNN', p: test.map(r => F(r, [k])[0]) }; }
  // trees
  const cuts = binner(W), eW = early(W), eO = early(O);
  const own0 = boost(eO, cuts, null, 200, 0.05, leaf(eO.length), 11, late), ownM = boost(O, cuts, null, own0.bestN, 0.05, leaf(O.length), 11).m;
  out.models['Trees, own trades only'] = { kind: 'OWN', p: test.map(r => predict(ownM, cuts, r.x)), top: importance(ownM) };
  const pre0 = boost(eW, cuts, null, 300, 0.05, leaf(eW.length), 13, late), ft0 = boost(eO, cuts, pre0.m, 80, 0.03, leaf(eO.length), 17, late);
  const pre = boost(W, cuts, null, pre0.bestN, 0.05, leaf(W.length), 13).m, ft = boost(O, cuts, pre, ft0.bestN, 0.03, leaf(O.length), 17).m;
  // the pre-trained model's average comes from ALL setups; re-centre it on the live rules' own trades (part of the fine-tuning)
  const shift = mean(O.map(r => r.y - predict(ft, cuts, r.x))); out.models['Trees, transfer learning'] = { kind: 'TL', p: test.map(r => predict(ft, cuts, r.x) + shift), top: importance(ft), trees: `${pre0.bestN}+${ft0.bestN}` };
  for (const m of Object.values(out.models)) { m.res = judge(test, m.p); m.side = {}; for (const sd of ['LONG', 'SHORT']) { const ix = test.map((r, i) => r.side === sd ? i : -1).filter(i => i >= 0); if (ix.length) m.side[sd] = judge(ix.map(i => test[i]), ix.map(i => m.p[i])); } }
  return out;
}
function report(ownRaw, broadRaw, start, end, funding) {
  TRIES = funding ? 6 : 3; if (funding) { ownRaw = ownRaw.filter(t => t.g); broadRaw = broadRaw.filter(t => t.g); }
  const own = prep(ownRaw), broad = prep(broadRaw), th = (end - start) / 3, L = [], pass = {};
  const folds = [fold(own, broad, start, start + th, start + 2 * th), fold(own, broad, start, start + 2 * th, end)];
  const w = own.filter(r => r.r > 0).length; L.push(`class balance: ${w} wins / ${own.length - w} losses in the live-rule trades, ${broad.length} setups for pre-training`, `inputs: price, volume, BTC${funding ? ' + FUNDING RATE and PREMIUM' : ''}; range corrected for ${TRIES} models tried`);
  folds.forEach((f, n) => {
    L.push('', `TEST ${n + 1}: ${n ? 'learn on the first 2/3, judged on the LAST 1/3' : 'learn on the first 1/3, judged on the MIDDLE 1/3'}`);
    if (f.few) { L.push('  too few trades: ' + f.few); return; }
    const a = Object.values(f.models)[0].res.all; L.push(`  no model (take all): ${a.n} tr ${a.win}% ${a.tot}R (${a.avg}R/tr)`);
    for (const [name, m] of Object.entries(f.models)) {
      const r = m.res; L.push(`  ${name}${m.trees ? ' [' + m.trees + ' trees]' : ''}`, `    TAKE ${r.take.n} tr ${r.take.win}% ${r.take.tot}R (${r.take.avg}R/tr) | SKIP ${r.skip.n} tr ${r.skip.tot}R (${r.skip.avg}R/tr) | AUC ${r.auc}`,
        `    edge range ${r.lo === null ? 'n/a' : r.lo + ' to ' + r.hi + 'R'} | ` + ['LONG', 'SHORT'].filter(s => m.side[s]).map(s => `${s} take ${m.side[s].take.tot}R of ${m.side[s].all.tot}R`).join(', ') + (m.top && m.top.length ? ` | uses ${m.top.join(', ')}` : ''));
      (pass[m.kind] = pass[m.kind] || []).push(r.take.tot > r.all.tot && r.auc > 0.5 && r.lo !== null && r.lo > 0);
    }
  });
  const nm = { KNN: 'KNN', OWN: 'Trees, own trades only', TL: 'Trees, transfer learning' };
  L.push('', ...Object.entries(nm).map(([k, v]) => { const p = pass[k] || []; return `${v}: ${p.length === 2 && p.every(Boolean) ? 'PASS in both tests -> worth a live paper tag' : p.some(Boolean) ? 'MIXED (passed one test of two) -> not good enough' : 'FAIL -> do not use'}`; }), 'PASS = more total R than taking every trade, AND the whole edge range above 0, in both tests.');
  return { lines: L, folds, pass };
}
// ---- Dec 22: funding as SIMPLE SKIP RULES (--ml rules). Nothing is fitted: 4 rules x 2 sides, levels fixed before looking at any result.
// "against" = the trade's side is the crowded side and pays (long with high funding, short with very negative funding).
const RULES = [
  { name: 'funding 3bp+ per 8h against', hit: g => g[0] <= -3 },
  { name: 'funding unusually far against the trade, for that coin', hit: g => g[2] <= -1 },
  { name: '15bp+ of funding against over 3 days', hit: g => g[1] <= -15 },
  { name: 'premium unusually far against the trade, for that coin', hit: g => g[4] <= -1 },
];
function rulesReport(ownRaw, start, end) {
  const own = ownRaw.filter(t => t.g && Number.isFinite(t.r)), th = (end - start) / 3, L = [], K = RULES.length * 2, pass = [];
  const f = (l) => `${l.length} tr ${l.reduce((s, t) => s + t.r, 0).toFixed(1)}R`, tot = l => l.reduce((s, t) => s + t.r, 0);
  L.push(`${own.length} live-rule trades with funding data. Each rule SKIPS the trades shown; a good rule skips trades that LOSE (minus R).`, `luck correction: ${K} tries`);
  for (const sd of ['LONG', 'SHORT']) {
    const S = own.filter(t => t.side === sd); L.push('', `${sd}S, no rule: ${[0, 1, 2].map(n => f(S.filter(t => t.t >= start + n * th && t.t < start + (n + 1) * th))).join(' | ')} | all ${f(S)}`);
    for (const r of RULES) {
      const sk = S.filter(t => r.hit(t.g)), kp = S.filter(t => !r.hit(t.g)), P = [0, 1, 2].map(n => sk.filter(t => t.t >= start + n * th && t.t < start + (n + 1) * th));
      const days = {}; S.forEach(t => { const d = Math.floor(t.t / 864e5); (days[d] = days[d] || []).push([t.r, r.hit(t.g)]); }); const D = Object.values(days), R = rng(7), es = [];
      if (sk.length >= 20 && kp.length >= 20) for (let b = 0; b < 4000; b++) { let a = 0, an = 0, k = 0, kn = 0; for (let i = 0; i < D.length; i++) for (const [v, h] of D[Math.floor(R() * D.length)]) if (h) { a += v; an++; } else { k += v; kn++; } if (an && kn) es.push(a / an - k / kn); }
      es.sort((a, b) => a - b); const hi = es.length > 2000 ? es[Math.min(es.length - 1, Math.floor(es.length * (1 - 0.05 / K)))] : null;
      const enough = sk.length >= 20 && P.every(p => p.length >= 5), every = P.every(p => tot(p) < 0), ok = enough && every && hi !== null && hi < 0; if (ok) pass.push(sd + ' ' + r.name);
      L.push(`  ${r.name}`, `    skips: ${P.map(f).join(' | ')} | all ${f(sk)} (${sk.length ? (tot(sk) / sk.length).toFixed(3) : 0}R/tr, kept ${kp.length ? (tot(kp) / kp.length).toFixed(3) : 0}R/tr) -> ` +
        (ok ? 'PASS' : !enough ? 'TOO FEW skipped trades to judge' : tot(sk) >= 0 ? 'FAIL, it skips winners' : every ? 'PROMISING: loses in all 3 periods, but could still be luck' : 'FAIL, not steady: only loses in some periods'));
    }
  }
  L.push('', 'columns: first third | middle third | last third | all 80 days', 'PASS: ' + (pass.join('; ') || 'none') + '. A rule passes only if the skipped trades lose in all 3 periods AND do worse than the kept ones beyond luck.');
  return { lines: L, pass };
}
module.exports = { bin, setTries: (n) => { TRIES = n; }, rulesReport, RULES, fundingFeatures, report, prep, fold, judge, auc, boost, predict, binner, knn, FN };
