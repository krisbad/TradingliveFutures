// Real money R (Dec 24): node scripts/realr-test.js. Nothing is sent or traded.
'use strict';
const T = require('../api/scan.js').__test, R = require('../lib/realr.js'); let bad = 0; const eq = (n, a, b, tol = 0.006) => { if (!(Math.abs(a - b) <= tol)) { bad++; console.log('FAIL', n, a, b); } };
// short from 100, first stop 103 (3%), moved to 103.9 past a CRT high: size made for 3%, so 1R = 3
const base = { side: 'SHORT', entry: 100, stop: 103.9, risk: 3.9, sizeR: 3, crtStop: { from: 103, lvl: 103.5 }, tp1: 97, tp2: 91, tp3: 91, tp3R: 3, w1: 0.6 }, c = 0.14 / 3, tp = { type: 'TP1', r: 1, time: 1 };
const sl = r => ({ type: 'SL', r, time: 2 }), t3 = { type: 'TP3', r: 3, time: 2 }, go = (st, ev, o = {}) => ({ ...base, ...o, status: st, events: ev });
let t = go('SL', [sl(-1)]); eq('full stop', T.tradeR(t), -1.3 - c); eq('card', T.bookedR(t, t.events[0]), -1.3);
t = go('SL', [tp, sl(0)]); eq('TP1 then entry', T.tradeR(t), 0.6 - c); eq('card', T.bookedR(t, t.events[1]), 0.6); eq('TP1 card', T.evR(t, tp), 1);
t = go('TP3', [tp, t3]); eq('TP3', T.tradeR(t), 1.8 - c); eq('card', T.bookedR(t, t3), 1.8);
t = go('TS', [{ type: 'TS', r: -0.5, time: 2 }]); eq('time stop', T.tradeR(t), -0.65 - c);
const thirds = { w1: undefined, tp2: 94 }; t = go('SL', [tp, sl(0)], thirds); eq('thirds TP1', T.tradeR(t), 1 / 3 - c); t = go('SL', [tp, { type: 'TP2', r: 2, time: 1 }, sl(+(3 / 3.9).toFixed(2))], thirds); eq('thirds TP2, stop at TP1', T.tradeR(t), 4 / 3 - c);
const plain = { sizeR: undefined, crtStop: undefined, stop: 103, risk: 3 }; t = go('SL', [sl(-1)], plain); eq('stop not moved', T.tradeR(t), -1 - c); t = go('TP3', [tp, t3], plain); eq('not moved, TP3', T.tradeR(t), 1.8 - c);
const swing = { crtStop: undefined, sizeR: 3, tp1: 96.1, tp3: 88.3 }; t = go('SL', [sl(-1)], swing); eq('swing stop', T.tradeR(t), -1.3 - c); t = go('TP3', [tp, t3], swing); eq('swing TP3', T.tradeR(t), 2.34 - c);
const rec = (rs, rh, rb, o = {}) => R.fixLog({ side: 'SHORT', k: 'RETEST', f: [0, 3, 1], p: [], sp: 3.9, rs, rh, rb, ...o }, 2.5, 0.9);
eq('old log, stop', rec(-1, -1, -1).rs, -1.3); eq('old log, TP1', rec(0.6, 0.6, 1).rs, 0.6); eq('old log, TP3', rec(1.8, 1.8, 3).rs, 1.8); eq('old log, size', rec(-1, -1, -1).sp, 3); eq('old log, swing', rec(-1, -1, -1, { k: 'SMA', sp: 3, f: [0, 3, 1] }).rs, -1.2); eq('new log untouched', rec(-1.3, -1.3, -1.3, { u: 3, sp: 3 }).rs, -1.3);
const J = { entry: 100, stop: 103.9, tp1: 97, closed: 1, tp: 0 }; eq('old journal', R.net({ ...J, r: -1 }), -1.3 - c); eq('old journal TP1', R.net({ ...J, r: 0.6, tp: 1 }), 0.6 - c); eq('new journal', R.net({ ...J, r: -1.3, u: 3 }), -1.3 - c); eq('open', R.net({ ...J, closed: 0, r: 1 }) === null ? 0 : 1, 0);
// 4x ATR on new retest shorts only (outside a scan the stop setting is 2 instead of 2.5: 1.6 x 2 = 3.2, 1.2 x 2 = 2.4)
const lv = (at, kind, r4 = T.RETEST4_FROM) => { T.setWide(T.WIDE_FROM); T.setRetest4(r4); T.wideAt(at); return T.buildLevels('SHORT', [], [], [100], 0, 1, kind, 101, 105, 101).risk; };
eq('new retest', lv(T.RETEST4_FROM, 'RETEST'), 3.2); eq('old retest', lv(T.RETEST4_FROM - 1, 'RETEST'), 2.4); eq('other short', lv(T.RETEST4_FROM, null), 2.4); eq('switched off', lv(T.RETEST4_FROM, 'RETEST', 0), 2.4);
console.log(bad + ' failed'); process.exit(bad ? 1 : 0);
