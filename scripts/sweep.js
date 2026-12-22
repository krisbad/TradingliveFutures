// ASIAN and CRT sweeps as an entry of their own, and 8 ways to improve them (Dec 22, backtest only). scripts/asian.sh, scripts/crt.sh
// Entry as in sessions.js: price pokes out of a range, a 15m candle closes back inside within 2 hours -> trade to the other side. Stop past the wick
// (0.9% to 3%), at least 1R of room to the target. Ranges: Asian 3-11am (entry 11am-7pm), midday 11am-7pm (entry 7pm-3am, the live paper alerts),
// the 4h candle before (4h CRT), yesterday's high/low (daily CRT). Times are Nairobi. Costs 0.14% a round trip.
// Exits: "far" = all out at the other side; "half" = half at the middle of the range, stop to entry, the rest at the other side.
// The first 40-coin, 80-day test (Oct-Dec) is where the idea was seen; Feb-Oct (3 stretches) has never been used for sweeps, so it decides.
'use strict';
const fs = require('fs'), { series, atrs, range, boot } = require('./sessions.js'), { sim } = require('./shorts.js'), { risk } = require('./portfolio.js');
const H = 3600e3, DAY = 24 * H, BAR = 900e3, COST = 0.14, HOLD = 192, LIVE = { cap: 6, beta: 4.8, day: 2 };
const BOX = { asian: ['ASIAN RANGE (entry 11am-7pm)', DAY, 0, 8 * H, 8 * H], midday: ['MIDDAY RANGE (entry 7pm-3am)', DAY, 8 * H, 8 * H, 8 * H], crt4h: ['4H CRT (the 4h candle before)', 4 * H, 0, 4 * H, 4 * H], crt1d: ['DAILY CRT (yesterday high/low)', DAY, 0, DAY, DAY] };
const WAYS = [['no filter', () => true], ['with the coin trend (2 days)', f => f.trend], ['with the BTC trend (2 days)', f => f.btc], ['strong close back inside', f => f.close >= 0.7], ['high volume on the sweep', f => f.vol >= 1.5], ['shallow poke (under 0.5 ATR)', f => f.poke < 0.5], ['deep poke (over 1 ATR)', f => f.poke > 1], ['back inside within 30 min', f => f.bars <= 2], ['2R or more of room', f => f.rr >= 2]];
const sum = l => l.reduce((s, t) => s + t.r, 0), f0 = v => (v >= 0 ? '+' : '') + v.toFixed(0), f3 = v => (v >= 0 ? '+' : '') + v.toFixed(3);

// exit from bar i's close; the stop is checked before the target, and after the first half the stop sits at the entry from the next candle on
function play(S, i, d, rk, mid, far, half) {
  const e = S.c[i], cost = COST / (rk / e * 100); let stop = e - d * rk, got = 0, w = 1, j = i + 1;
  for (; j < S.t.length && j <= i + HOLD; j++) {
    if (d > 0 ? S.l[j] <= stop : S.h[j] >= stop) return { r: got + w * d * (stop - e) / rk - cost, e: S.ct[j] };
    if (half && w === 1 && (d > 0 ? S.h[j] >= mid : S.l[j] <= mid)) { got = 0.5 * d * (mid - e) / rk; w = 0.5; stop = e; }
    if (d > 0 ? S.h[j] >= far : S.l[j] <= far) return { r: got + w * d * (far - e) / rk - cost, e: S.ct[j] };
  }
  return j - 1 < i + HOLD ? null : { r: got + w * d * (S.c[j - 1] - e) / rk - cost, e: S.ct[j - 1] };
}
function sma(a, n) { const o = []; let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; o[i] = i >= n - 1 ? s / n : null; } return o; }
function collect(data, kind) {
  const [, step, off, len, win] = BOX[kind], out = [], load = s => { const rows = data.k[s + ':15m'] || [], S = series(rows); S.v = rows.map(r => +r[5]); S.ma = sma(S.c, 192); S.va = sma(S.v, 96); return S; }, B = load('BTCUSDT');
  for (const sym of data.syms) { const S = load(sym); if (!S.t.length) continue; const A = atrs(S);
    for (let q = Math.ceil(data.testStart / step) * step; q < data.end; q += step) { const b = range(S, q + off, q + off + len); if (!b) continue; const from = q + off + len;
      for (const side of ['LONG', 'SHORT']) { const L = side === 'LONG', d = L ? 1 : -1; let first = -1, ext = null, vm = 0;
        for (let t = from; t < from + win; t += BAR) { const i = S.at.get(t); if (i === undefined) break; if (first < 0 && !(L ? S.l[i] < b.lo : S.h[i] > b.hi)) continue; if (first < 0) first = i;
          ext = ext === null ? (L ? S.l[i] : S.h[i]) : L ? Math.min(ext, S.l[i]) : Math.max(ext, S.h[i]); vm = Math.max(vm, S.v[i]); if (i - first >= 8) break; if (!(S.c[i] > b.lo && S.c[i] < b.hi)) continue;
          const e = S.c[i], a = A[i] || 0, rk = Math.max(Math.abs(e - ext) + 0.15 * a, e * 0.009), far = L ? b.hi : b.lo; if (rk / e > 0.03 || Math.abs(far - e) < rk || !(a > 0) || S.ma[i] === null) break;
          const m = (b.hi + b.lo) / 2, mid = d * (m - e) >= 0.5 * rk ? m : (e + far) / 2, x = play(S, i, d, rk, mid, far, false), y = play(S, i, d, rk, mid, far, true), bi = B.at.get(S.t[i]), sp = S.h[i] - S.l[i]; if (!x || !y) break;
          out.push({ t: S.ct[i], sym, side, w: 1.2, far: x, half: y, f: { trend: d * (e - S.ma[i]) > 0, btc: bi !== undefined && B.ma[bi] !== null && d * (B.c[bi] - B.ma[bi]) > 0, close: sp > 0 ? (L ? e - S.l[i] : S.h[i] - e) / sp : 0, vol: S.va[i] ? vm / S.va[i] : 0, poke: Math.abs(ext - (L ? b.lo : b.hi)) / a, bars: i - first + 1, rr: Math.abs(far - e) / rk } }); break; } } } }
  return out;
}
const NAMES = ['Oct-Dec', 'Jul-Oct', 'Apr-Jul', 'Feb-Apr'];
function report(kind, E, tries) { // E: 4 stretches (newest first), each a list from collect
  const L = ['', BOX[kind][0]], good = [], all = [], span = E.filter(l => l.length).length;
  for (const side of ['SHORT', 'LONG']) for (const x of ['far', 'half']) for (const [n, ok] of WAYS) {
    const T = E.map(l => l.filter(t => t.side === side && ok(t.f)).map(t => ({ t: t.t, sym: t.sym, side, w: t.w, r: t[x].r, e: t[x].e }))), A = T.flat(), r = T.map(sum), N = A.length, few = T.some(l => l.length < 25);
    const b = !few && r.every(v => v > 0) ? boot(A, () => true, o => o[1] ? o[0] / o[1] : null, tries) : null, fresh = r.slice(1).every(v => v > 0);
    const v = span < 4 ? 'stretches missing' : few ? 'too few' : b && b[0] > 0 ? 'PASS' : r.every(q => q > 0) ? 'PROMISING, could be luck' : fresh ? 'good on the unseen days, not on Oct-Dec' : r.every(q => q < 0) ? 'loses every time' : 'not steady'; all.push({ side, x, n, T, r, N, v, m: N ? sum(A) / N : 0 }); }
  const line = o => `  ${o.r.map(f0).join(' | ')} = ${o.N} tr ${f3(o.m)} -> ${o.v}`;
  for (const side of ['SHORT', 'LONG']) { const X = all.filter(o => o.side === side); L.push(`${side}S`);
    for (const x of ['far', 'half']) { const o = X.find(q => q.x === x && q.n === 'no filter'); L.push(` as it is, ${x === 'far' ? 'all out at the far side' : 'half at the middle'}`, line(o)); }
    const best = X.filter(o => o.n !== 'no filter' && !/few|missing/.test(o.v)).sort((a, b) => /PASS|PROM/.test(b.v) - /PASS|PROM/.test(a.v) || b.m - a.m).slice(0, 3); if (best.length) L.push(' best 3 changes:'); for (const o of best) L.push(` ${o.n}, ${o.x === 'far' ? 'far side' : 'half'}`, line(o)); }
  for (const o of all.filter(q => /PASS|PROM/.test(q.v)).sort((a, b) => b.m - a.m).slice(0, 3)) { const k = o.T.map(l => sim(l.slice().sort((p, q) => p.t - q.t || (p.sym < q.sym ? -1 : 1)), LIVE, t => t.w)); good.push(`${BOX[kind][0].split(' (')[0]} ${o.side.toLowerCase()}s, ${o.n}, ${o.x === 'far' ? 'far side' : 'half'} (${o.v}): in the account ${k.map(l => f0(sum(l))).join(' | ')}R, fall ${Math.max(...k.map(l => risk(l).drop)).toFixed(0)}`); }
  return { L, good, all };
}
module.exports = { collect, report, play, BOX, WAYS };
if (require.main === module) { const [, , cmd, ...a] = process.argv;
  if (cmd === 'collect') { const [kinds, out, file] = a, data = JSON.parse(fs.readFileSync(file, 'utf8')), o = {}; for (const s of ['BTCUSDT', ...data.syms]) for (const k of Object.keys(data.k)) if (k.startsWith(s + ':') && !k.endsWith(':15m')) delete data.k[k]; for (const k of kinds.split(',')) o[k] = collect(data, k); fs.writeFileSync(out, JSON.stringify(o)); console.log(out.replace(/.*\//, ''), kinds.split(',').map(k => k + ' ' + o[k].length).join(', ')); }
  else { const [title, kinds, ...files] = [cmd, ...a], S = files.map(f => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null), K = kinds.split(','), tries = K.length * WAYS.length * 4, L = [], good = []; // files: 4 stretches x (top 40, coins 41-80)
    for (const k of K) { const E = NAMES.map((_, i) => [S[2 * i], S[2 * i + 1]].flatMap(s => s ? s[k] : [])), r = report(k, E, tries); L.push(...r.L); good.push(...r.good); }
    console.log(`======== ${title} (send this) ========\nR after costs: ${NAMES.join(' | ')}\n80 coins, every sweep counted${L.join('\n')}\n\nWORTH A CLOSER LOOK: ${good.length ? '\n ' + good.join('\n ') : 'none'}\n(luck-corrected for ${tries} tries)`); } }
