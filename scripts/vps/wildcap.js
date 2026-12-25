// see wildcap.sh and CAP-PLAN.md. Made from wildlev2.js
'use strict';
const fs = require('fs'), path = require('path'), O = path.join(__dirname, '../../bt-out/wild/'), DAY = 864e5, B0 = +process.argv[2] || 15, HALF = B0 / 2, A = Date.UTC(2022, 0, 1), Z = Date.UTC(2026, 11, 1);
const sum = a => a.reduce((x, y) => x + y, 0), L = console.log, p = (s, n) => String(s).padStart(n), mid = a => [...a].sort((x, y) => x - y)[a.length >> 1];
const S = []; for (const f of fs.readdirSync(O).filter(f => /^m-.*json$/.test(f)).sort()) for (const [t, c] of JSON.parse(fs.readFileSync(O + f)).steps) if (t >= A && t < Z) S.push([t, c.filter(q => q.k >= 0).sort((x, y) => x.k - y.k).map(q => ({ s: q.s, R: q.R, d: q.e - t, r: q.g - (.0014 - q.f) / q.R }))]);
const lev = R => Math.max(1, Math.min(5, Math.floor(1 / (1.4 * R + .05)))), MINP = 5.5, one = (e, R) => Math.min(e * .01 / R, e);
// position in $ for a balance and a stop; 0 = skip
const now = (e, R) => one(e, R) >= MINP ? one(e, R) : MINP * R > .05 * e ? 0 : MINP;
const cap = c => (e, R) => { const x = Math.min(50, c * e / R); return x >= MINP ? x : MINP * R <= Math.max(c, .05) * e ? MINP : 0; }, CAPS = [3, 5, 8, 10, 15];
const V = { 'x25 = $50 (LIVE)': () => 50, 'x5 = $10': () => 10, 'small sizes, risk 2% (can be set today)': (e, R) => { const x = Math.min(e * .02 / R, e); return x >= MINP ? x : MINP * R > .05 * e ? 0 : MINP; } }, X = { 'x25 = $50 (LIVE)': 25, 'x5 = $10': 5 }, G = () => true; for (const c of CAPS) { const n = `up to x25, a stop costs at most ${c}%`; V[n] = cap(c / 100); X[n] = 0; }
const all = []; { let op = []; const rest = {}; for (const [t, c] of S) { op = op.filter(x => x > t); for (const q of c) { if (op.length >= 3) break; if ((rest[q.s] || 0) > t) continue; rest[q.s] = t + DAY; op.push(t + q.d); all.push(q.r); } } }
function run(steps, size, cut, x, guard) { 
  let eq = B0, low = B0, op = [], n = 0, risk = 0; const rest = {};
  for (const [t, c] of steps) {
    for (const x of op.filter(x => x.e <= t).sort((x, y) => x.e - y.e)) { eq = Math.max(0, eq + x.usd); low = Math.min(low, eq); } op = op.filter(x => x.e > t);
    for (const q of c) { if (op.length >= 3) break; if ((rest[q.s] || 0) > t) continue; const pos = eq > 0 ? size(eq, q.R) : 0, m = x ? pos / x : Math.max(pos / 25, Math.min(2, pos)); if (!pos || m > .95 * (eq - sum(op.map(x => x.m))) || guard && pos * q.R + sum(op.map(x => x.loss)) > .8 * eq + 1e-9) continue;
      rest[q.s] = t + DAY; risk += pos * q.R / eq; n++; op.push({ e: t + q.d, usd: pos * q.R * (q.r - cut), m, loss: pos * q.R }); } }
  for (const x of op) { eq = Math.max(0, eq + x.usd); low = Math.min(low, eq); } return { eq, low, n, risk };
}
const N4 = 168, blocks = []; for (let i = 0; i + N4 <= S.length; i += N4 / 4) blocks.push(S.slice(i, i + N4)); let seed = 7; const rnd = () => (seed = (Math.imul(seed,1103515245)+12345&2147483647)) / 2147483648, NR = +process.env.RUNS || 4000;
const drawn = Array.from({ length: NR }, () => Array.from({ length: 13 }, () => Math.floor(rnd() * blocks.length))), build = o => o.flatMap((b, k) => blocks[b].map((x, i) => [(k * N4 + i) * 144e5, x[1]]));
const real = []; for (let m = 0; ; m++) { const a = Date.UTC(2022, m, 1), b = Date.UTC(2022, m + 12, 1); if (b > Z) break; real.push(S.filter(x => x[0] >= a && x[0] < b)); }
const avg = sum(all) / all.length, res = {};
L(`======== WILD COIN SHORT, 2 USDT, UP TO x25 WITH A CAP, $${B0} BALANCE (send this) ========`); L(`${all.length} trades 2022 to Nov 2026, ${sum(all) >= 0 ? '+' : ''}${sum(all).toFixed(0)}R; one year each`); L('');
const names = Object.keys(V), KS = [['real', `${real.length} real start months`, 0], ['full', 'edge as tested', 0], ['half', 'realistic edge', avg - .035], ['none', 'no edge', avg]], out = {}; for (const n of names) for (const [k] of KS) out[n + k] = [];
for (const s of real) for (const n of names) out[n + 'real'].push(run(s, V[n], 0, X[n], G(n)));
for (const d of drawn) { const s = build(d); for (const n of names) for (const [k, , cut] of KS.slice(1)) out[n + k].push(run(s, V[n], cut, X[n], G(n))); }
for (const n of names) { L(n); for (const [k, txt] of KS) { const r = out[n + k], T = sum(r.map(x => x.n)), o = res[n + k] = { mid: mid(r.map(x => x.eq)), half: 100 * r.filter(x => x.low < HALF).length / r.length };
  L(` ${txt.padEnd(20)} middle $${o.mid.toFixed(0)}, half gone ${o.half.toFixed(0)}%, nearly all gone ${(100 * r.filter(x => x.low < 3).length / r.length).toFixed(0)}%, ends lower ${(100 * r.filter(x => x.eq < B0).length / r.length).toFixed(0)}%, ${(T / r.length).toFixed(0)} trades, ${T ? (100 * sum(r.map(x => x.risk)) / T).toFixed(1) : 0}% at risk`); } }
// second code: walk the trades one by one from a flat list
let ok = 0, tot = 0; for (const n of names.filter(n => /most/.test(n))) real.forEach((st, k) => { const F = st.flatMap(([t, c]) => c.map(q => ({ t, ...q }))), P = [], c = +n.match(/(\d+)%/)[1] / 100; for (const q of F) { const open = P.filter(x => x.end > q.t); if (open.length === 3 || P.some(x => x.s === q.s && q.t - x.t < DAY)) continue; const e = P.filter(x => x.end <= q.t).sort((a, b) => a.end - b.end).reduce((a, x) => Math.max(0, a + x.u), B0); if (e <= 0) continue; let w = Math.min(50, e * c / q.R); if (w < 5.5) w = 5.5 * q.R > e * Math.max(c, .05) ? 0 : 5.5; const mg = z => Math.max(z / 25, Math.min(2, z)); if (!w || mg(w) > .95 * (e - open.reduce((a, x) => a + mg(x.w), 0)) || w * q.R + open.reduce((a, x) => a + x.w * x.R, 0) > .8 * e + 1e-9) continue; P.push({ s: q.s, t: q.t, end: q.t + q.d, w, R: q.R, u: w * q.R * q.r }); }
  const e = P.sort((a, b) => a.end - b.end).reduce((a, x) => Math.max(0, a + x.u), B0); tot++; ok += Math.abs(e - out[n + 'real'][k].eq) < 1e-6; });
const sh = (a, f) => 100 * a.filter(f).length / a.length, C = names.filter(n => /most/.test(n)).map(n => ({ n, f: res[n + 'full'], h: res[n + 'half'] })).filter(x => x.f.half <= 20 && x.h.half <= 35).sort((a, b) => b.h.mid - a.h.mid)[0];
L(''); L(`balances by second code: ${ok} of ${tot} equal`); if (!C) L('ANSWER: no cap keeps both limits. NOT PASSED'); else { const r = out[C.n + 'real'], z = out[C.n + 'none'], c = [['half gone: at most 20% as tested, 35% realistic', true], [`realistic edge: middle end over $${B0}`, C.h.mid > B0], [`real start months: middle over $${B0}, at most 25% lower`, res[C.n + 'real'].mid > B0 && sh(r, x => x.eq < B0) <= 25], ['no edge: nearly all gone in at most 10%', sh(z, x => x.low < 3) <= 10]]; L(`ANSWER for: ${C.n}`); for (const [n, k] of c) L(`${k ? 'yes' : 'NO '}  ${n}`); L(c.every(x => x[1]) ? 'PASS' : 'NOT PASSED'); }
L(''); L('The 15m bot, which uses the same balance, is not in these numbers.'); L('======== END ========');
