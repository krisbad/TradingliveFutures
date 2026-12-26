// Checks of lib/wavepaper.js: node scripts/wavepaper-test.js
const V = require('../lib/wavepaper.js'), M = 6e4, H = 36e5, D = 864e5, t0 = V.SINCE + D; let bad = 0;
const T = (n, c, x) => { if (!c) bad++; console.log((c ? 'ok   ' : 'FAIL ') + n, c ? '' : JSON.stringify(x)); };
const tr = (sym, t, o = {}) => ({ sym, side: 'SHORT', closeTime: t, dv: 5e7, status: 'OPEN', ...o }), mk = (tr_, n = 50) => { const by = {}; for (let i = 0; i < n; i++) by['C' + i] = { sym: 'C' + i, dvn: 5e7, trades: [] }; for (const t of tr_) (by[t.sym] ??= { sym: t.sym, dvn: 1e6, trades: [] }).trades.push(t); return Object.values(by); };
let l = Array.from({ length: 9 }, (_, i) => tr('C' + i, t0 + i * 10 * M)); V.tag(mk(l)); // all 9 within 2 h
T('9 of 50 coins within 2 hours = a wave at the 9th, not at the 8th', l[8].wv === .18 && l[8].wv >= V.SHARE && l[7].wv === .16, l.map(x => x.wv));
l = [tr('C0', t0), tr('C1', t0 + 2 * H), tr('C2', t0 + 2 * H - 15 * M), tr('C1', t0 + 2 * H - 30 * M)]; V.tag(mk(l)); T('exactly 2 hours old no longer counts, a coin counts once', l[1].wv === .04, l[1].wv);
l = [tr('C0', t0), tr('C1', t0, { side: 'LONG' }), tr('C2', t0, { dv: 2e7 }), tr('C3', t0 + 15 * M), tr('C4', V.SINCE - H)]; V.tag(mk(l)); T('longs, small coins and later setups do not count', l[0].wv === .02 && l[1].wv === undefined && l[2].wv === undefined && l[4].wv === undefined, l);
l = [tr('C0', t0)]; T('too few coins read: no tag', V.tag(mk(l, 19)) === null && l[0].wv === undefined);
const rec = (i, t, o = {}) => ({ iv: '15m', sym: 'C' + i, side: 'SHORT', t, dv: 5e7 - i, held: 5 * H, bwt: .5, net: 1, wv: .05, ...o }), R = (r, c = [], at) => V.report(r, x => x.net, mk(c), at || t0 + D);
let r = R(Array.from({ length: 12 }, (_, i) => rec(i, t0, { wv: .3 }))); T('in a wave: 6 trades live, 9 on paper at 1.5x', r.live.trades === 6 && r.live.R === 6 && r.wave.trades === 9 && r.wave.R === 13.5 && r.wave.inWave.trades === 9, r);
r = R(Array.from({ length: 12 }, (_, i) => rec(i, t0))); T('no wave: both the same', r.live.trades === 6 && r.wave.trades === 6 && r.wave.R === 6 && r.wave.inWave.trades === 0, r);
r = R(Array.from({ length: 12 }, (_, i) => rec(i, t0, { wv: .3, bwt: 1.2 }))); T('BTC weight 4.8 / 7.2: 4 and 6 trades', r.live.trades === 4 && r.wave.trades === 6, r);
r = R([...[0, 1].map(i => rec(i, t0, { net: -1.05, held: H })), rec(2, t0 + 2 * H, { wv: .3 }), rec(3, t0 + D)]); T('day stop at -2R for both, over the next day', r.live.trades === 3 && r.wave.trades === 3, r);
r = R([rec(7, t0 + H)], Array.from({ length: 6 }, (_, i) => tr('C' + i, t0, { bwt: .5 }))); T('open trades hold their slots and are not scored', r.live.trades === 0 && r.live.open === 6, r);
r = R([rec(0, t0)], [tr('C0', t0, { status: 'TP3' }), tr('C1', t0, { status: 'SL' })]); T('finished trades are not counted twice', r.live.trades === 1 && r.live.open === 0, r);
r = R([rec(0, V.SINCE - 1), rec(1, t0, { side: 'LONG' }), rec(2, t0, { dv: 1e7 }), rec(3, t0, { wv: undefined })]); T('before the start, longs and small coins are out; a missing tag is no wave', r.live.trades === 1 && r.everyShort.unknown === 1 && r.wave.R === 1, r);
r = R([], Array.from({ length: 10 }, (_, i) => tr('C' + i, t0)), t0); T('shows a wave that is on now', r.now.wave && r.now.withShort === 10, r.now);
T('empty log', V.line(R([])) === 'Wave test: old limit 0.0R in 0 · more in a wave 0.0R in 0 (paper, 0/100 wave trades)', V.line(R([]))); JSON.stringify(R([]));
process.env.WAVE_PAPER = '0'; T('WAVE_PAPER=0 = off', V.tag(mk(l)) === null && V.report([], x => x, []) === null);
console.log(bad, 'failed'); process.exit(bad ? 1 : 0);
