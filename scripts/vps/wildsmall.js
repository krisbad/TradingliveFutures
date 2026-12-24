// see wildsmall.sh
'use strict';
const fs = require('fs'), path = require('path'), O = path.join(__dirname, '../../bt-out/wild/'), DAY = 864e5, B0 = +process.argv[2] || 12, HALF = B0 / 2, A = Date.UTC(2022, 0, 1), Z = Date.UTC(2026, 11, 1);
const sum = a => a.reduce((x, y) => x + y, 0), L = console.log, p = (s, n) => String(s).padStart(n), mid = a => [...a].sort((x, y) => x - y)[a.length >> 1];
const S = []; for (const f of fs.readdirSync(O).filter(f => /^m-.*json$/.test(f)).sort()) for (const [t, c] of JSON.parse(fs.readFileSync(O + f)).steps) if (t >= A && t < Z) S.push([t, c.filter(q => q.k >= 0).sort((x, y) => x.k - y.k).map(q => ({ s: q.s, R: q.R, d: q.e - t, r: q.g - (.0014 - q.f) / q.R }))]);
const lev = R => Math.max(1, Math.min(5, Math.floor(1 / (1.4 * R + .05)))), MINP = 5.5, one = (e, R) => Math.min(e * .01 / R, e);
// position in $ for a balance and a stop; 0 = skip
const V = {
  'as it is now, 1%': (e, R) => one(e, R) < 5.1 ? 0 : one(e, R),
  'A smallest, max 5% lost': (e, R) => one(e, R) >= MINP ? one(e, R) : MINP * R > .05 * e ? 0 : MINP,
  'A smallest, no 5% rule': (e, R) => Math.max(MINP, one(e, R)),
  'B 2 USDT margin': (e, R) => Math.max(2 * lev(R), one(e, R)),
  'C 2 USDT at the stop': (e, R) => Math.max(2 / R, one(e, R)),
};
const all = []; { let op = []; const rest = {}; for (const [t, c] of S) { op = op.filter(x => x > t); for (const q of c) { if (op.length >= 3) break; if ((rest[q.s] || 0) > t) continue; rest[q.s] = t + DAY; op.push(t + q.d); all.push(q.r); } } }
function run(steps, size, cut) {
  let eq = B0, low = B0, op = [], n = 0, risk = 0; const rest = {};
  for (const [t, c] of steps) {
    for (const x of op.filter(x => x.e <= t).sort((x, y) => x.e - y.e)) { eq += x.usd; low = Math.min(low, eq); } op = op.filter(x => x.e > t);
    for (const q of c) { if (op.length >= 3) break; if ((rest[q.s] || 0) > t) continue; const pos = eq > 0 ? size(eq, q.R) : 0, m = pos / lev(q.R); if (!pos || m > .95 * (eq - sum(op.map(x => x.m)))) continue;
      rest[q.s] = t + DAY; risk += pos * q.R / eq; n++; op.push({ e: t + q.d, usd: pos * q.R * (q.r - cut), m }); } }
  for (const x of op) { eq += x.usd; low = Math.min(low, eq); } return { eq, low, n, risk };
}
const N4 = 168, blocks = []; for (let i = 0; i + N4 <= S.length; i += N4 / 4) blocks.push(S.slice(i, i + N4)); let seed = 7; const rnd = () => (seed = (Math.imul(seed,1103515245)+12345&2147483647)) / 2147483648, NR = +process.env.RUNS || 4000;
const drawn = Array.from({ length: NR }, () => Array.from({ length: 13 }, () => Math.floor(rnd() * blocks.length))), build = o => o.flatMap((b, k) => blocks[b].map((x, i) => [(k * N4 + i) * 144e5, x[1]]));
const real = []; for (let m = 0; ; m++) { const a = Date.UTC(2022, m, 1), b = Date.UTC(2022, m + 12, 1); if (b > Z) break; real.push(S.filter(x => x[0] >= a && x[0] < b)); }
const avg = sum(all) / all.length, res = {};
L(`======== WILD COIN SHORT WITH $${B0} (send this) ========`); L(`${all.length} trades 2022 to Nov 2026, ${sum(all) >= 0 ? '+' : ''}${sum(all).toFixed(0)}R; one year each`); L('');
const names = Object.keys(V), KS = [['real', `${real.length} real start months`, 0], ['full', 'redrawn, full edge', 0], ['half', 'redrawn, half edge', avg / 2], ['none', 'redrawn, no edge', avg]], out = {}; for (const n of names) for (const [k] of KS) out[n + k] = [];
for (const s of real) for (const n of names) out[n + 'real'].push(run(s, V[n], 0));
for (const d of drawn) { const s = build(d); for (const n of names) for (const [k, , cut] of KS.slice(1)) out[n + k].push(run(s, V[n], cut)); }
for (const n of names) { L(n); for (const [k, txt] of KS) { const r = out[n + k], T = sum(r.map(x => x.n)), o = res[n + k] = { mid: mid(r.map(x => x.eq)), half: 100 * r.filter(x => x.low < HALF).length / r.length };
  L(` ${txt.padEnd(20)} middle $${o.mid.toFixed(0)}, half gone ${o.half.toFixed(0)}%, ends lower ${(100 * r.filter(x => x.eq < B0).length / r.length).toFixed(0)}%, ${(T / r.length).toFixed(0)} trades, ${T ? (100 * sum(r.map(x => x.risk)) / T).toFixed(1) : 0}% at risk`); } }
const F = res['A smallest, max 5% lostfull'], H = res['A smallest, max 5% losthalf'], c = [['full edge: half gone in at most 20% of years', F.half <= 20], [`full edge: middle end over $${B0}`, F.mid > B0], ['half edge: half gone in at most 35%', H.half <= 35]];
L(''); L('ANSWER for: A smallest, max 5% lost'); for (const [n, ok] of c) L(`${ok ? 'yes' : 'NO '}  ${n}`); L(c.every(x => x[1]) ? 'PASS' : 'NOT PASSED'); L(''); L('The 15m bot, which uses the same balance, is not in these numbers.'); L('======== END ========');
