// see wildlev2.sh and LEV2-PLAN.md. Made from wildlev.js
'use strict';
const fs = require('fs'), path = require('path'), O = path.join(__dirname, '../../bt-out/wild/'), DAY = 864e5, B0 = +process.argv[2] || 15, HALF = B0 / 2, A = Date.UTC(2022, 0, 1), Z = Date.UTC(2026, 11, 1);
const sum = a => a.reduce((x, y) => x + y, 0), L = console.log, p = (s, n) => String(s).padStart(n), mid = a => [...a].sort((x, y) => x - y)[a.length >> 1];
const S = []; for (const f of fs.readdirSync(O).filter(f => /^m-.*json$/.test(f)).sort()) for (const [t, c] of JSON.parse(fs.readFileSync(O + f)).steps) if (t >= A && t < Z) S.push([t, c.filter(q => q.k >= 0).sort((x, y) => x.k - y.k).map(q => ({ s: q.s, R: q.R, d: q.e - t, r: q.g - (.0014 - q.f) / q.R }))]);
const lev = R => Math.max(1, Math.min(5, Math.floor(1 / (1.4 * R + .05)))), MINP = 5.5, one = (e, R) => Math.min(e * .01 / R, e);
// position in $ for a balance and a stop; 0 = skip
const now = (e, R) => one(e, R) >= MINP ? one(e, R) : MINP * R > .05 * e ? 0 : MINP;
const V = { 'x5 = $10': () => 10, 'x10 = $20': () => 20, 'x15 = $30': () => 30, 'x25 = $50 (LIVE)': () => 50, 'x25 without the 80% limit': () => 50, 'old small size, about $5': now }, X = { 'x5 = $10': 5, 'x10 = $20': 10, 'x15 = $30': 15, 'x25 = $50 (LIVE)': 25, 'x25 without the 80% limit': 25 }, G = n => /^x/.test(n) && !/without/.test(n), LIVE = 'x25 = $50 (LIVE)';
const all = []; { let op = []; const rest = {}; for (const [t, c] of S) { op = op.filter(x => x > t); for (const q of c) { if (op.length >= 3) break; if ((rest[q.s] || 0) > t) continue; rest[q.s] = t + DAY; op.push(t + q.d); all.push(q.r); } } }
function run(steps, size, cut, x, guard) { const lv = R => x || lev(R);
  let eq = B0, low = B0, op = [], n = 0, risk = 0; const rest = {};
  for (const [t, c] of steps) {
    for (const x of op.filter(x => x.e <= t).sort((x, y) => x.e - y.e)) { eq = Math.max(0, eq + x.usd); low = Math.min(low, eq); } op = op.filter(x => x.e > t);
    for (const q of c) { if (op.length >= 3) break; if ((rest[q.s] || 0) > t) continue; const pos = eq > 0 ? size(eq, q.R) : 0, m = pos / lv(q.R); if (!pos || m > .95 * (eq - sum(op.map(x => x.m))) || guard && pos * q.R + sum(op.map(x => x.loss)) > .8 * eq + 1e-9) continue;
      rest[q.s] = t + DAY; risk += pos * q.R / eq; n++; op.push({ e: t + q.d, usd: pos * q.R * (q.r - cut), m, loss: pos * q.R }); } }
  for (const x of op) { eq = Math.max(0, eq + x.usd); low = Math.min(low, eq); } return { eq, low, n, risk };
}
const N4 = 168, blocks = []; for (let i = 0; i + N4 <= S.length; i += N4 / 4) blocks.push(S.slice(i, i + N4)); let seed = 7; const rnd = () => (seed = (Math.imul(seed,1103515245)+12345&2147483647)) / 2147483648, NR = +process.env.RUNS || 4000;
const drawn = Array.from({ length: NR }, () => Array.from({ length: 13 }, () => Math.floor(rnd() * blocks.length))), build = o => o.flatMap((b, k) => blocks[b].map((x, i) => [(k * N4 + i) * 144e5, x[1]]));
const real = []; for (let m = 0; ; m++) { const a = Date.UTC(2022, m, 1), b = Date.UTC(2022, m + 12, 1); if (b > Z) break; real.push(S.filter(x => x[0] >= a && x[0] < b)); }
const avg = sum(all) / all.length, res = {};
L(`======== WILD COIN SHORT, 2 USDT, AS IT RUNS LIVE, $${B0} BALANCE (send this) ========`); L(`${all.length} trades 2022 to Nov 2026, ${sum(all) >= 0 ? '+' : ''}${sum(all).toFixed(0)}R; one year each`); L('');
const names = Object.keys(V), KS = [['real', `${real.length} real start months`, 0], ['full', 'edge as tested', 0], ['half', 'realistic edge', avg - .035], ['none', 'no edge', avg]], out = {}; for (const n of names) for (const [k] of KS) out[n + k] = [];
for (const s of real) for (const n of names) out[n + 'real'].push(run(s, V[n], 0, X[n], G(n)));
for (const d of drawn) { const s = build(d); for (const n of names) for (const [k, , cut] of KS.slice(1)) out[n + k].push(run(s, V[n], cut, X[n], G(n))); }
for (const n of names) { L(n); for (const [k, txt] of KS) { const r = out[n + k], T = sum(r.map(x => x.n)), o = res[n + k] = { mid: mid(r.map(x => x.eq)), half: 100 * r.filter(x => x.low < HALF).length / r.length };
  L(` ${txt.padEnd(20)} middle $${o.mid.toFixed(0)}, half gone ${o.half.toFixed(0)}%, nearly all gone ${(100 * r.filter(x => x.low < 3).length / r.length).toFixed(0)}%, ends lower ${(100 * r.filter(x => x.eq < B0).length / r.length).toFixed(0)}%, ${(T / r.length).toFixed(0)} trades, ${T ? (100 * sum(r.map(x => x.risk)) / T).toFixed(1) : 0}% at risk`); } }
const F = res[LIVE + 'full'], H = res[LIVE + 'half'], c = [['edge as tested: half gone in at most 20% of years', F.half <= 20], [`edge as tested: middle end over $${B0}`, F.mid > B0], ['realistic edge: half gone in at most 35%', H.half <= 35]];
L(''); L('ANSWER for: 2 USDT x 25, as live'); for (const [n, ok] of c) L(`${ok ? 'yes' : 'NO '}  ${n}`); L(c.every(x => x[1]) ? 'PASS' : 'NOT PASSED'); L(''); L('The 15m bot, which uses the same balance, is not in these numbers.'); L('======== END ========');
