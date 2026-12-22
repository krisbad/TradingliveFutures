// PAIRS TRADING (Dec 22, backtest only: nothing here is used by the live bot).
//   node scripts/backtest.js --interval 15m --days 80 --top 40 --ml pairs
// Idea: two coins whose gap keeps drifting back to normal. When the gap is unusually wide, short the one that ran up, buy the one that lagged, close when
// it is normal again. BTC matters little: one leg covers the other. Own code; idea: pairs chapters of stefan-jansen/machine-learning-for-trading (MIT).
//   4 walk-forward tests: every pair is checked on the 27 days BEFORE a block (Engle-Granger test, half-life 4 to 72 h), the 10 best are traded in the block.
//   Hourly closes decide, the next 15m candle's open fills. In at 2 "spreads" from normal, out at 0.5, stop at 4, time stop 72 h; a stopped pair rests for the block.
//   Cost 0.14% of each leg's size for in + out, like the bot. Not modelled: funding, partial fills, one leg failing.
// Results are in % of the money in BOTH legs together. Entry levels 1.5 and 2.5 are shown too, so 3 tries are luck-corrected.
'use strict';
const { range } = require('./vol.js');
const DAY = 864e5, HOUR = 3600e3, mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0, sum = a => a.reduce((s, v) => s + v, 0), FEE = 0.14, CRIT = -3.34, TOP = 10, OUT = 0.5, STOP = 4, MAXH = 72, ENTRIES = [2, 1.5, 2.5];
function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
function hourly(pn) { const m = Math.round(HOUR / pn.ivMs), off = (m - Math.round((pn.t0 % HOUR) / pn.ivMs)) % m, ix = []; for (let i = off + m - 1; i < pn.n; i += m) ix.push(i); return { ix, m, L: pn.P.map(p => Float64Array.from(ix, i => Math.log(p.c[i]))) }; } // ix = the 15m candle that closes each hour
function fitPair(x, y, a, b) { // y = c + beta * x on hours a..b-1, then: does the gap pull back? (Dickey-Fuller with one lag on the gap)
  const n = b - a; let sx = 0, sy = 0; for (let i = a; i < b; i++) { if (x[i] !== x[i] || y[i] !== y[i]) return null; sx += x[i]; sy += y[i]; } sx /= n; sy /= n; let xx = 0, xy = 0; for (let i = a; i < b; i++) { xx += (x[i] - sx) ** 2; xy += (x[i] - sx) * (y[i] - sy); }
  if (!(xx > 0)) return null; const beta = xy / xx, c = sy - beta * sx; if (!(beta >= 0.33 && beta <= 3)) return null; const e = new Float64Array(n); let v = 0; for (let i = 0; i < n; i++) { e[i] = y[a + i] - c - beta * x[a + i]; v += e[i] * e[i]; } const sd = Math.sqrt(v / n); if (!(sd > 0)) return null;
  let A = 0, B = 0, C = 0, p = 0, q = 0, k = 0; for (let i = 2; i < n; i++) { const d = e[i] - e[i - 1], u = e[i - 1], w = e[i - 1] - e[i - 2]; A += u * u; B += u * w; C += w * w; p += u * d; q += w * d; k++; } const det = A * C - B * B; if (!(det > 0)) return null; const g = (p * C - q * B) / det, h = (q * A - p * B) / det;
  let s2 = 0; for (let i = 2; i < n; i++) { const r = e[i] - e[i - 1] - g * e[i - 1] - h * (e[i - 1] - e[i - 2]); s2 += r * r; } const t = g / Math.sqrt(s2 / (k - 2) * C / det), half = g < 0 && g > -1 ? -Math.LN2 / Math.log(1 + g) : Infinity; return { beta, c, sd, t, half };
}
function trade(pn, H, i, j, f, a, b, inZ, fee = FEE) { // pair i (x) / j (y) on hours a..b-1 with the fit f from before a
  const X = pn.P[i], Y = pn.P[j], z = h => (H.L[j][h] - f.c - f.beta * H.L[i][h]) / f.sd, out = [], wy = 1 / (1 + f.beta), wx = 1 - wy; let pos = null;
  for (let h = a; h < b; h++) { const v = z(h), k = H.ix[h] + 1; if (v !== v || k >= pn.n) continue; const px = X.o[k], py = Y.o[k]; if (!(px > 0 && py > 0)) continue;
    if (!pos) { if (h < b - 1 && Math.abs(v) >= inZ && Math.abs(v) < STOP - 0.5) pos = { d: v > 0 ? -1 : 1, h, px, py, k, z: v }; continue; } // gap too wide: short y, buy x
    const back = pos.d * v >= -OUT, stop = pos.d * v <= -STOP, late = h - pos.h >= MAXH, end = h === b - 1; if (!(back || stop || late || end)) continue;
    const ry = pos.d * (py / pos.py - 1), rx = -pos.d * (px / pos.px - 1); let ax = 0, ay = 0; for (let q = pos.k; q < k; q++) { ay = Math.max(ay, pos.d > 0 ? 1 - Y.l[q] / pos.py : Y.h[q] / pos.py - 1); ax = Math.max(ax, pos.d > 0 ? X.h[q] / pos.px - 1 : 1 - X.l[q] / pos.px); }
    out.push({ t: pn.t0 + pos.k * pn.ivMs, e: pn.t0 + k * pn.ivMs, a: X.sym, b: Y.sym, r: (wy * ry + wx * rx) * 100 - fee, gross: (wy * ry + wx * rx) * 100, why: stop ? 'stop' : back ? 'back' : late ? 'time' : 'end', worstLeg: Math.max(ax, ay) * 100, risk: (STOP - Math.abs(pos.z)) * f.sd * wy * 100 + fee }); pos = null; if (stop) break; }
  return out;
}
function report(pn, start, end) {
  const H = hourly(pn), n = pn.P.length, th = (end - start) / 6, hAt = t => { let lo = 0, hi = H.ix.length; while (lo < hi) { const m = (lo + hi) >> 1; if (pn.t0 + (H.ix[m] + 1) * pn.ivMs <= t) lo = m + 1; else hi = m; } return lo; }, L = [], all = {}, rnd = [], R = rng(17), tests = [], short = s => s.replace('USDT', ''), picks = {}; ENTRIES.forEach(z => { all[z] = []; });
  L.push(`${n - 1} coins, ${(n - 1) * (n - 2) / 2} possible pairs; % = result on the money in both legs, after fees`, '', 'PART 1: PAIRS THAT PULL BACK TOGETHER, THEN THE NEXT 13 DAYS');
  for (let k = 2; k < 6; k++) {
    const a = hAt(start + k * th), b = Math.min(H.ix.length, hAt(start + (k + 1) * th)), a0 = Math.max(0, a - 27 * 24), F = []; let tried = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { if (pn.P[i].sym === 'BTCUSDT' || pn.P[j].sym === 'BTCUSDT') continue; const f = fitPair(H.L[i], H.L[j], a0, a); if (!f) continue; tried++; F.push({ i, j, f }); }
    const good = F.filter(q => q.f.t < CRIT && q.f.half >= 4 && q.f.half <= 72).sort((x, y) => x.f.t - y.f.t), used = {}, sel = []; for (const q of good) { if ((used[q.i] || 0) >= 2 || (used[q.j] || 0) >= 2) continue; used[q.i] = (used[q.i] || 0) + 1; used[q.j] = (used[q.j] || 0) + 1; sel.push(q); if (sel.length >= TOP) break; } // a coin in 2 pairs at most
    sel.forEach(q => { const nm = short(pn.P[q.i].sym) + '/' + short(pn.P[q.j].sym); picks[nm] = (picks[nm] || 0) + 1; }); const T = {}; for (const z of ENTRIES) { T[z] = sel.flatMap(q => trade(pn, H, q.i, q.j, q.f, a, b, z)); all[z].push(...T[z]); }
    const usable = F.filter(q => q.f.half >= 4 && q.f.half <= 72 * 4); for (let m = 0; m < 200 && usable.length; m++) { const q = usable[Math.floor(R() * usable.length)]; rnd.push(...trade(pn, H, q.i, q.j, q.f, a, b, ENTRIES[0])); }
    const still = sel.filter(q => { const g = fitPair(H.L[q.i], H.L[q.j], a, b); return g && g.t < -2.5; }).length, r = sum(T[ENTRIES[0]].map(t => t.r)); tests.push(r);
    L.push(`  test ${k - 1} (${new Date(start + k * th).toISOString().slice(5, 10)} on): ${good.length} of ${tried} pairs passed (luck alone: about ${Math.round(tried * 0.05)}), traded ${sel.map(q => short(pn.P[q.i].sym) + '/' + short(pn.P[q.j].sym)).slice(0, 4).join(', ') || 'none'}${sel.length > 4 ? ' +' + (sel.length - 4) : ''}`, `    ${T[ENTRIES[0]].length} trades ${r >= 0 ? '+' : ''}${r.toFixed(1)}% | the link still held in ${still} of ${sel.length} pairs`);
  }
  L.push('', 'PART 2: DOES IT MAKE MONEY?'); const f2 = v => (v >= 0 ? '+' : '') + v.toFixed(2), sm = l => l.length ? `${l.length} trades, ${Math.round(l.filter(t => t.r > 0).length / l.length * 100)}% winners, ${f2(mean(l.map(t => t.r)))}% a trade, total ${f2(sum(l.map(t => t.r)))}%` : 'no trades', M = all[ENTRIES[0]], g = {};
  for (const z of ENTRIES) { g[z] = all[z].length >= 20 ? range(all[z].map(t => [t.t, t.r, true]), s => s[0] / s[1], ENTRIES.length) : null; L.push(`  enter at ${z.toFixed(1)}${z === ENTRIES[0] ? ' (main)' : ''}: ${sm(all[z])}${g[z] ? `, range ${f2(g[z].lo)} to ${f2(g[z].hi)}%` : ''}`); }
  if (!M.length) { L.push('', 'VERDICT: no trades, nothing to judge'); return { lines: L, all, tests, ok: false }; }
  const c = w => M.filter(t => t.why === w), av = f => mean(M.map(t => t.gross - f)), rm = mean(rnd.map(t => t.r)), inR = sum(M.map(t => t.r / t.risk)); let mo = 0; const ev = M.flatMap(t => [[t.t, 1], [t.e, -1]]).sort((x, y) => x[0] - y[0] || x[1] - y[1]); let o = 0; for (const q of ev) { o += q[1]; mo = Math.max(mo, o); }
  L.push(`  how they ended: gap closed ${c('back').length} (${f2(mean(c('back').map(t => t.r)))}% each), stopped ${c('stop').length} (${f2(mean(c('stop').map(t => t.r)))}%), out of time ${c('time').length + c('end').length} (${f2(mean([...c('time'), ...c('end')].map(t => t.r)))}%)`, `  random pairs, same rules: ${f2(rm)}% a trade (${rnd.length} trades)`, `  before fees ${f2(av(0))}% a trade; at 0.20% cost ${f2(av(0.2))}%, at 0.30% ${f2(av(0.3))}%`, `  risking 1R to the stop like the bot: ${f2(inR)}R in total; most pairs open at once: ${mo} (${mo * 2} positions)`);
  L.push('', 'PART 3: COULD YOUR ACCOUNT TRADE IT?', `  one leg moved 3.5%+ against you in ${Math.round(M.filter(t => t.worstLeg >= 3.5).length / M.length * 100)}% of trades (about liquidation at 25x isolated), 9%+ in ${Math.round(M.filter(t => t.worstLeg >= 9).length / M.length * 100)}% (10x)`, `  average time in a trade: ${Math.round(mean(M.map(t => (t.e - t.t) / HOUR)))} hours`);
  const G = g[ENTRIES[0]], ok = !!G && G.lo > 0 && tests.filter(v => v > 0).length >= 3 && mean(M.map(t => t.r)) > rm && av(0.2) > 0; L.push('', `VERDICT: ${ok ? 'PASS -> worth a paper test' : sum(M.map(t => t.r)) > 0 ? (G && G.lo <= 0 ? 'made money, but could be luck -> do not trade it' : 'made money, but not steady enough -> do not trade it') : 'FAIL, it loses money'}`, 'PASS = beyond luck (3 tries), money in at least 3 of 4 tests, better than random pairs, and still positive at 0.20% cost.'); return { lines: L, all, tests, ok, picks };
}
module.exports = { report, fitPair, trade, hourly };
