// BTC FACTOR (Dec 22, backtest only: nothing here is used by the live bot).
//   node scripts/backtest.js --interval 15m --days 80 --top 40 --ml factor
// beta = how much the coin moves when BTC moves 1% (1.4 = 1.4%); link = how closely it follows (correlation). Both from its last 5 days of 1-hour moves
// (15m moves alone understate it), only candles up to the entry candle's close.
//   PART 1  is the number steady enough to use?   PART 2  4 skip rules x 2 sides, levels fixed before any result was seen, 8 tries luck-corrected.
'use strict';
const { barOf } = require('./alphas.js'), { skipTable } = require('./vol.js');
const DAY = 864e5, TRIES = 8, mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
function build(pn) {
  const h = Math.max(1, Math.round(3600e3 / pn.ivMs)), W = Math.max(120, Math.round(5 * DAY / pn.ivMs)) /* 4h candles: 20 days */, back = Math.max(1, Math.round(3 * 3600e3 / pn.ivMs)), b = pn.at.BTCUSDT, n = pn.n;
  const mv = (p, i, d) => i >= d ? Math.log(p.c[i] / p.c[i - d]) : NaN, ret = pn.P.map(p => Float64Array.from({ length: n }, (_, i) => mv(p, i, h))), X = ret[b];
  const cum = ret.map(Y => { const C = [0, 1, 2, 3, 4, 5].map(() => new Float64Array(n + 1)); for (let i = 0; i < n; i++) { const x = X[i], y = Y[i], ok = Number.isFinite(x) && Number.isFinite(y), v = ok ? [1, x, y, x * x, y * y, x * y] : [0, 0, 0, 0, 0, 0]; for (let j = 0; j < 6; j++) C[j][i + 1] = C[j][i] + v[j]; } return C; });
  const stat = (k, e, w) => { if (e + 1 < w || e >= n) return null; const s = cum[k].map(c => c[e + 1] - c[e + 1 - w]); if (s[0] < w * 0.9) return null; const vx = s[3] / s[0] - (s[1] / s[0]) ** 2, vy = s[4] / s[0] - (s[2] / s[0]) ** 2, c = s[5] / s[0] - s[1] * s[2] / s[0] ** 2; return vx > 0 && vy > 0 ? { beta: c / vx, link: c / Math.sqrt(vx * vy) } : null; };
  const memo = new Map(), look = new Map(), at = i => { if (!memo.has(i)) { const q = pn.P.map((_, k) => k === b ? null : stat(k, i, W)), sort = f => q.filter(Boolean).map(f).sort((x, y) => x - y); memo.set(i, { q, beta: sort(z => z.beta), link: sort(z => z.link) }); } return memo.get(i); };
  const place = (a, v) => { let lo = 0; for (const z of a) if (z < v) lo++; return a.length > 1 ? lo / (a.length - 1) : null; };
  return { stat, W, b, look(t) { const kk = t.sym + t.t + t.side; if (look.has(kk)) return look.get(kk); let r = null; const s = pn.at[t.sym], i = barOf(pn, t.t);
    if (s !== undefined && i >= W && i < n) { const m = at(i), q = m.q[s], d = t.side === 'LONG' ? 1 : -1, bm = mv(pn.P[b], i, back), cm = mv(pn.P[s], i, back); if (q && m.beta.length >= 8 && Number.isFinite(bm) && Number.isFinite(cm)) r = { beta: q.beta, link: q.link, pb: place(m.beta, q.beta), pl: place(m.link, q.link), push: d * q.beta * bm * 100, own: d * (cm - q.beta * bm) * 100 }; } look.set(kk, r); return r; } };
}
const RULES = [
  { name: 'moves the most with BTC (top 20% of coins)', hit: v => v.pb >= 0.8 },
  { name: 'barely follows BTC (bottom 20% of coins)', hit: v => v.pl <= 0.2 },
  { name: 'BTC pushing against it (0.5%+ over 3 h, by its beta)', hit: v => v.push <= -0.5 },
  { name: 'its move is only BTC, none of its own (3 h)', hit: v => v.own <= 0 },
];
function report(own, wide, pn, start, end) {
  const F = build(pn), L = [], ok = t => t.t >= start && Number.isFinite(t.r) && F.look(t), O = own.filter(ok), A = wide.filter(ok), from = Math.max(start, pn.t0 + F.W * pn.ivMs), th = (end - from) / 3, per = l => [0, 1, 2].map(n => l.filter(t => t.t >= from + n * th && (n === 2 || t.t < from + (n + 1) * th))), pass = [], hint = [];
  L.push(`${O.length} live-rule trades and ${A.length} setups (all filters loosened)`, '', 'PART 1: IS THE NUMBER STEADY?');
  // beta now against beta over the NEXT 5 days, across coins, at 10 or more moments
  const cs = [], er = [], all = []; for (let i = F.W; i + F.W < pn.n; i += F.W) { const q = []; pn.P.forEach((_, k) => { if (k === F.b) return; const a = F.stat(k, i, F.W), z = F.stat(k, i + F.W, F.W); if (a && z) { q.push([a.beta, z.beta]); all.push([k, a.beta, a.link]); er.push(Math.abs(a.beta - z.beta)); } }); if (q.length >= 8) { const mx = mean(q.map(v => v[0])), my = mean(q.map(v => v[1])); let a = 0, b = 0, c = 0; for (const [x, y] of q) { a += (x - mx) * (y - my); b += (x - mx) ** 2; c += (y - my) ** 2; } if (b * c > 0) cs.push(a / Math.sqrt(b * c)); } }
  const by = pn.P.map((p, k) => ({ s: p.sym.replace('USDT', ''), b: mean(all.filter(v => v[0] === k).map(v => v[1])) })).filter((_, k) => k !== F.b).sort((x, y) => y.b - x.b), c = mean(cs), sh = l => l.map(x => `${x.s} ${x.b.toFixed(1)}`).join(', ');
  L.push(`  average coin: moves ${mean(all.map(v => v[1])).toFixed(2)}% per 1% of BTC, link ${mean(all.map(v => v[2])).toFixed(2)} (1 = copies BTC)`, `  most: ${sh(by.slice(0, 5))}`, `  least: ${sh(by.slice(-5).reverse())}`, `  this 5 days against the next 5: agreement ${c.toFixed(2)} (1 = same order of coins), usual miss ${mean(er).toFixed(2)} -> ${c >= 0.5 ? 'STEADY enough to use' : c >= 0.25 ? 'ONLY PARTLY steady' : 'NOT steady, treat it as noise'}`);
  L.push('', 'PART 2: SKIP THE TRADE?', 'R of the trades each rule would skip: 3 periods | total. A good rule skips trades that LOSE.'); skipTable(O, A, RULES, F.look, per, TRIES, L, pass, hint);
  L.push('', `PASSED: ${pass.join('; ') || 'none'}`, `PROMISING: ${hint.join('; ') || 'none'}`, `PASS = loses in all 3 periods AND worse than the kept trades beyond luck (corrected for ${TRIES} tries).`); return { lines: L, pass, hint, F };
}
module.exports = { report, build, RULES };
