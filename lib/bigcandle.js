// BIG CANDLE, PAPER TEST (Dec 23, owner: "yes build the paper test ... alert should be unique and have an image too"). Places NO orders.
// Every 4 hours: buy a coin whose 4h candle closed very big and green (body over 2 ATR), only if few accounts are long on it (lowest quarter of the day's 40 biggest coins).
// Stop 3 hourly ATR under the entry. A third out at 1R, 2R and 3R; stop to entry after TP1, to TP1 after TP2; whatever is left closes after 24 hours. One trade per coin per 24 h.
// Backtest (scripts/crowd/day24.js, 2022 | 23 | 24 | 25 | Jan-Nov 26): +8 | +49 | +24 | +21 | -4R, 1,192 trades, +0.083R each. A weak lead, best of 1,108 versions, not proven.
// Score = R after 0.14% costs and real funding, entry at the open of the next 15m candle, stop checked before the targets inside a candle.
// Redis: big:open = open paper trades, big:log = finished ones. Needs crowd:big (lib/crowd.js) and crowd:hist (lib/crowdlong.js). Off: env BIG_CANDLE=0.
'use strict';
const C = require('./crowd.js'), CL = require('./crowdlong.js'), MIN = 6e4, H = 36e5, Q = 15 * MIN, H4 = 4 * H, COST = 0.0014, LOW = 0.25, GOAL = 100, LATE = 20 * MIN, F = 'https://fapi.binance.com';
async function get(p) { const r = await fetch(F + p, { signal: AbortSignal.timeout(20000) }); if (!r.ok) { const e = new Error('Binance HTTP ' + r.status + ' ' + p.split('?')[0]); e.status = r.status; throw e; } return r.json(); }
// closed candles only, as [open time, open, high, low, close]
async function klines(s, iv, ms, from, to, limit) { let k; try { k = await get(`/fapi/v1/klines?symbol=${encodeURIComponent(s)}&interval=${iv}${from ? '&startTime=' + from : ''}&endTime=${to - 1}&limit=${limit}`); } catch (e) { if (e.status === 400) return []; throw e; } return (Array.isArray(k) ? k : []).map(x => [+x[0], +x[1], +x[2], +x[3], +x[4]]).filter(x => x[0] + ms <= to); }
const atr = (b, n) => { let a = 0; return b.map((x, i) => { const p = i ? b[i - 1][4] : x[1], tr = Math.max(x[2] - x[3], Math.abs(x[2] - p), Math.abs(x[3] - p)); return a = i < n ? (a * i + tr) / (i + 1) : a + (tr - a) / n; }); };

// k4, k1 = closed 4h and 1h candles up to the check at time t. null = no signal
function signal(k4, k1, t) {
  const n = k4.length - 1; if (n < 200 || k1.length < 49 || k4[n][0] + H4 !== t || k1[k1.length - 1][0] + H !== t) return null;
  const a = atr(k4, 14), big = i => k4[i][4] - k4[i][1] > 2 * a[i - 1]; if (!big(n)) return null;
  let free = 0; for (let i = 15; i < n; i++) if (i >= free && big(i)) free = i + 6; if (n < free) return null;       // one trade per coin per 24 hours
  const h = atr(k1, 24); return { atr: h[h.length - 1], body: (k4[n][4] - k4[n][1]) / a[n - 1] };
}
function plan(sym, t, entry, sg) { const R = Math.max(3 * sg.atr / entry, 0.006); if (!(entry > 0) || !(R < 0.25)) return null; return { sym, t, entry, R, stop: entry * (1 - R), tp1: entry * (1 + R), tp2: entry * (1 + 2 * R), tp3: entry * (1 + 3 * R), body: +sg.body.toFixed(1) }; }
// follows the trade on closed 15m candles from the entry on. gross = R before costs; end = null while it is open
function follow(p, bars, over) {
  const at = x => (x / p.entry - 1) / p.R; let tp = 0, st = -1, got = 0, left = 1; const end = (b, z, how, px) => ({ tp, gross: z, how, px, end: b[0] + Q, open: false });
  for (let j = 0; j < bars.length && j < 96; j++) { const b = bars[j];
    if (at(b[3]) <= st) { const f = Math.min(st, at(b[1])); return end(b, got + left * f, tp ? (tp === 1 ? 'entry' : 'tp1') : 'stop', p.entry * (1 + f * p.R)); }
    while (tp < 3 && at(b[2]) >= tp + 1) { got += (tp + 1) / 3; left -= 1 / 3; tp++; } if (tp === 3) return end(b, got, 'tp3', p.tp3); st = tp - 1;
    if (j === 95 || (over && j === bars.length - 1)) return end(b, got + left * at(b[4]), 'time', b[4]); }
  return { tp, open: true };
}
const sgn = (v, d = 2) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d), nm = s => s.replace(/USDT$/, ''), px = x => x >= 100 ? x.toFixed(2) : x >= 1 ? x.toFixed(4) : x.toPrecision(5);
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], nbo = t => { const d = new Date(t + 3 * H); return DAYS[d.getUTCDay()] + ' ' + d.toISOString().slice(11, 16); };
const tally = log => { const s = log.reduce((a, x) => a + x.r, 0); return log.length ? `${log.length} finished, ${log.filter(x => x.r > 0).length} won, ${sgn(s, 1)}R` : 'this is the first one'; };
const HOW = { stop: ['STOPPED', 'The stop was hit'], entry: ['OUT AT ENTRY', 'TP1 was hit, then the rest closed at the entry price'], tp1: ['TP2 HIT', 'TP2 was hit, then the rest closed at TP1'], tp3: ['TP3 HIT', 'All three targets were hit'], time: ['24 HOURS UP', 'The rest closed at the 24-hour limit'] };

// ---- its own picture: gold on dark blue, green and red zones, the signal candle marked, a bar for the crowd
const G = { bg: 'linear-gradient(160deg,#0b1224 0%,#101a33 100%)', gold: '#f5b83d', ink: '#0b1224', up: '#2dd4a0', dn: '#ff6b6b', mute: '#9fb0cf', white: '#f5f8ff', line: 'rgba(159,176,207,0.16)', panel: 'rgba(255,255,255,0.05)' };
const el = (style, kids, type = 'div') => ({ type, props: { style: { display: 'flex', ...style }, children: kids } }), sv = (type, props) => ({ type, props });
function chart(p, bars, mark, exit) {
  const W = 812, HH = 440, ax = 118, pw = W - ax, room = exit ? 0.02 : 0.24, cw = pw * (1 - room), n = bars.length, step = cw / n, bw = Math.max(3, Math.min(22, step * 0.64));
  let lo = Math.min(p.stop, ...bars.map(b => b[3])), hi = Math.max(p.tp3, ...bars.map(b => b[2])); const pad = (hi - lo) * 0.05; lo -= pad; hi += pad;
  const y = v => +(HH - (v - lo) / (hi - lo) * HH).toFixed(1), x = i => +(i * step + step / 2).toFixed(1), x0 = exit ? 0 : x(n - 1) + step / 2, k = [], over = [];
  k.push(sv('rect', { x: x0, y: y(p.tp3), width: pw - x0, height: y(p.entry) - y(p.tp3), fill: G.up, opacity: 0.15 }), sv('rect', { x: x0, y: y(p.entry), width: pw - x0, height: y(p.stop) - y(p.entry), fill: G.dn, opacity: 0.17 }));
  const LV = [['TP3', p.tp3, G.up], ['TP2', p.tp2, G.up], ['TP1', p.tp1, G.up], ['ENTRY', p.entry, G.gold], ['STOP', p.stop, G.dn]];
  for (const [, v, c] of LV) k.push(sv('line', { x1: x0, x2: pw, y1: y(v), y2: y(v), stroke: c, strokeWidth: v === p.entry ? 3 : 2, strokeDasharray: v === p.entry ? '0' : '7 6' }));
  bars.forEach((b, i) => { const c = b[4] >= b[1] ? G.up : G.dn, m = i === mark; if (m) k.push(sv('rect', { x: x(i) - bw / 2 - 7, y: y(b[2]) - 9, width: bw + 14, height: y(b[3]) - y(b[2]) + 18, rx: 7, fill: 'rgba(245,184,61,0.20)', stroke: G.gold, strokeWidth: 3 })); k.push(sv('line', { x1: x(i), x2: x(i), y1: y(b[2]), y2: y(b[3]), stroke: c, strokeWidth: 2 }), sv('rect', { x: x(i) - bw / 2, y: y(Math.max(b[1], b[4])), width: bw, height: Math.max(2, Math.abs(y(b[1]) - y(b[4]))), fill: c })); });
  if (exit) k.push(sv('circle', { cx: Math.min(pw - 12, x(n - 1)), cy: y(exit.px), r: 11, fill: exit.color, stroke: '#ffffff', strokeWidth: 4 }));
  const tag = 38; let tops = LV.map(l => ({ l, t: y(l[1]) - tag / 2 })); for (let i = 1; i < tops.length; i++) tops[i].t = Math.max(tops[i].t, tops[i - 1].t + tag + 3); for (let i = tops.length - 1, m = HH - tag; i >= 0; i--, m = tops[i + 1].t - tag - 3) tops[i].t = Math.min(tops[i].t, m); // tags never cover each other
  for (const { l: [a, v, c], t } of tops) over.push(el({ position: 'absolute', left: pw + 6, top: Math.round(t), width: ax - 6, height: tag, borderRadius: 7, background: c, color: G.ink, flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }, [el({ fontSize: 13, fontWeight: 800 }, a), el({ fontSize: 16, fontWeight: 700 }, px(v))]));
  return el({ position: 'relative', width: W, height: HH }, [sv('svg', { width: W, height: HH, viewBox: `0 0 ${W} ${HH}`, children: k }), ...over]);
}
function card(p, bars, mark, res, log) {
  const win = res && res.r > 0, col = res ? (win ? G.up : G.dn) : G.gold, box = (a, b, c) => el({ flex: 1, flexDirection: 'column', gap: 4, padding: '14px 18px', borderRadius: 14, background: G.panel }, [el({ fontSize: 18, color: G.mute }, a), el({ fontSize: 28, fontWeight: 800, color: c || G.white }, b)]);
  const share = Math.round(p.long * 100), low = res ? null : el({ flexDirection: 'column', gap: 10, marginTop: 20, padding: '16px 18px', borderRadius: 14, background: G.panel }, [
    el({ justifyContent: 'space-between', fontSize: 21 }, [el({ color: G.white, fontWeight: 700 }, `Only ${share}% of accounts are long`), el({ color: G.mute }, `${p.rank} of ${p.of}, fewest longs first`)]),
    el({ width: 776, height: 16, borderRadius: 8, background: 'rgba(159,176,207,0.28)' }, [el({ width: Math.max(8, Math.round(7.76 * share)), height: 16, borderRadius: 8, background: G.gold }, '')])]);
  return el({ width: 900, height: 940, background: G.bg, color: G.white, fontFamily: 'Inter', position: 'relative' }, [
    el({ position: 'absolute', left: 0, top: 0, width: 900, height: 10, background: col }, ''), el({ position: 'absolute', left: 44, top: 0, width: 812, height: 940, flexDirection: 'column' }, [
    el({ marginTop: 40, justifyContent: 'space-between', alignItems: 'center' }, [el({ fontSize: 30, fontWeight: 800, letterSpacing: 4, color: G.gold }, res ? 'BIG CANDLE RESULT' : 'BIG CANDLE'), el({ fontSize: 20, fontWeight: 700, color: G.gold, border: `2px solid ${G.gold}`, borderRadius: 20, padding: '6px 18px' }, 'PAPER · NOT TRADED')]),
    el({ marginTop: 14, justifyContent: 'space-between', alignItems: 'flex-end' }, [el({ alignItems: 'baseline', gap: 16 }, [el({ fontSize: nm(p.sym).length > 9 ? 52 : 74, fontWeight: 800 }, nm(p.sym)), el({ fontSize: 30, color: G.mute }, '/USDT')]), el({ fontSize: res ? 52 : 38, fontWeight: 800, color: col, paddingBottom: 8 }, res ? sgn(res.r) + 'R' : 'BUY · 4H')]),
    el({ marginTop: 18, padding: 0 }, [chart(p, bars, mark, res ? { px: res.px, color: col } : null)]),
    el({ marginTop: 22, gap: 14 }, res ? [box('Result', HOW[res.how][0], col), box('Targets hit', `${res.tp} of 3`), box('Open for', `${Math.round((res.end - p.t) / H * 10) / 10} h`)] : [box('Candle size', `${p.body}x normal`, G.gold), box('Stop', `${(p.R * 100).toFixed(1)}% away`, G.dn), box('Closes by', nbo(p.t + 24 * H))]),
    ...(low ? [low] : [el({ marginTop: 20, padding: '18px 18px', borderRadius: 14, background: G.panel, flexDirection: 'column', gap: 6 }, [el({ fontSize: 22, fontWeight: 700 }, HOW[res.how][1]), el({ fontSize: 20, color: G.mute }, 'After fees and funding')])]),
    el({ marginTop: 22, justifyContent: 'space-between', fontSize: 19, color: G.mute }, [el({}, 'Paper test: ' + tally(log)), el({}, `Judge at ${GOAL} trades`)]),
  ])]);
}
const entryText = (p, log) => [`🕯 <b>BIG CANDLE · BUY ${p.sym}</b> · 4h`, '📝 <b>Paper test: the bot does not trade this</b>', '', `<b>Entry</b>  <code>${px(p.entry)}</code>`, `<b>TP1</b>  <code>${px(p.tp1)}</code>  · 1R · a third out, stop to entry`, `<b>TP2</b>  <code>${px(p.tp2)}</code>  · 2R · a third out, stop to TP1`, `<b>TP3</b>  <code>${px(p.tp3)}</code>  · 3R · the rest`, `<b>Stop</b>  <code>${px(p.stop)}</code>  · ${(p.R * 100).toFixed(1)}% away`, `⏰ Anything left closes ${nbo(p.t + 24 * H)} Nairobi`, '',
  `<b>Why:</b> the last 4h candle was green and ${p.body} times its normal size, and only ${Math.round(p.long * 100)}% of accounts are long (${p.rank} of ${p.of}, fewest longs first).`, '', `📊 So far: ${tally(log)}. Judge it at ${GOAL} trades.`].join('\n');
const resultText = (p, res, log) => [`${res.r > 0 ? '✅' : '❌'} <b>BIG CANDLE · ${p.sym} · ${sgn(res.r)}R</b>`, '📝 <b>Paper test, not traded</b>', '', `${HOW[res.how][1]}. Open for ${Math.round((res.end - p.t) / H * 10) / 10} hours.`, `<b>Entry</b>  <code>${px(p.entry)}</code> → <b>last exit</b>  <code>${px(res.px)}</code>`, '', `📊 So far: ${tally(log)}, after fees and funding.`].join('\n');

const parse = v => { try { return v ? JSON.parse(v) : null; } catch (e) { return null; } }, loadLog = async redis => ((await redis([['LRANGE', 'big:log', '0', '-1']]))[0] || []).map(parse).filter(Boolean);
async function post(io, tree, text, reply) { let png = null; try { png = await io.renderPng(tree); } catch (e) {} if (!png) console.error('[bigcandle] no picture'); const r = await io.deliver(text, png, reply); if (!r.ok) console.error('[bigcandle] not sent'); return r.msgId || null; }
async function results(redis, io, now) {
  const open = parse((await redis([['GET', 'big:open']]))[0]) || [], keep = [], fin = [];
  for (const p of open) {
    try {
      const bars = await klines(p.sym, '15m', Q, p.t, now, 97), over = now > p.t + 26 * H; let s = follow(p, bars, over);
      if (s.open && over && !bars.length) s = { tp: 0, gross: 0, how: 'time', px: p.entry, end: p.t + 24 * H, open: false };             // removed by Binance
      if (s.open) { keep.push(p); continue; }
      let f = 0; try { f = (await get(`/fapi/v1/fundingRate?symbol=${encodeURIComponent(p.sym)}&startTime=${p.t + MIN}&endTime=${s.end}&limit=100`)).reduce((a, x) => a + +x.fundingRate, 0); } catch (e) { if (e.status !== 400) throw e; }
      fin.push({ p, bars: bars.filter(b => b[0] < s.end), res: { r: +(s.gross - (COST + f) / p.R).toFixed(3), tp: s.tp, how: s.how, px: s.px, end: s.end } });
    } catch (e) { keep.push(p); console.error('[bigcandle]', p.sym, e.message || e); }
  }
  if (!fin.length) return fin;
  await redis([['SET', 'big:open', JSON.stringify(keep)], ...fin.map(x => ['RPUSH', 'big:log', JSON.stringify({ sym: x.p.sym, t: x.p.t, r: x.res.r, tp: x.res.tp, how: x.res.how, end: x.res.end, stop: +(x.p.R * 100).toFixed(2), place: x.p.place })])]);
  const log = await loadLog(redis); for (const x of fin) await post(io, card(x.p, x.bars, -1, x.res, log), resultText(x.p, x.res, log), x.p.msg); return fin;
}
async function crowdAt(redis, t) { // place 0..1 of each coin by how many accounts are long, known 15 minutes before
  const [h, raw] = await redis([['HGET', 'crowd:hist', String(t)], ['GET', 'crowd:big']]), had = parse(h); if (had) return had; const big = parse(raw); if (!big || t - big.day > 48 * H) return null;
  const x = {}; for (let i = 0; i < big.l.length; i += 4) await Promise.all(big.l.slice(i, i + 4).map(async s => { x[s] = await C.ratio(s, t - Q); })); return CL.places(x);
}
let done = 0, busy = false;
async function run(redis, io, now = Date.now()) {
  if (process.env.BIG_CANDLE === '0' || busy) return null; busy = true;
  try {
    if ((await redis([['SET', 'big:lock', '1', 'NX', 'EX', '240']]))[0] !== 'OK') return null;                                           // only one host at a time
    try {
      const fin = await results(redis, io, now), t = Math.floor(now / H4) * H4, out = { fin, sent: [] };
      if ((await redis([['SET', 'big:start', '1', 'NX']]))[0] === 'OK') await io.deliver('🕯 <b>BIG CANDLE paper test has started</b>\n\nEvery 4 hours it looks for a very big green 4h candle on a coin where few accounts are long. You get an alert with a gold picture, entry, stop and three targets, and one message with the result within 24 hours.\n\nThe bot does not trade these. Expect about 4 or 5 a week; some days none.', null);
      if (done === t || now - t > LATE) return out; if ((await redis([['GET', 'big:step']]))[0] === String(t)) { done = t; return out; }
      const pl = await crowdAt(redis, t); if (!pl) return out; const all = Object.keys(pl), low = all.filter(s => pl[s] <= LOW), hit = [];
      for (let i = 0; i < low.length; i += 4) await Promise.all(low.slice(i, i + 4).map(async s => {
        const [k4, k1] = await Promise.all([klines(s, '4h', H4, 0, t, 300), klines(s, '1h', H, 0, t, 300)]), sg = signal(k4, k1, t); if (!sg) return;
        const o = await get(`/fapi/v1/klines?symbol=${encodeURIComponent(s)}&interval=15m&startTime=${t}&limit=1`), p = plan(s, t, Array.isArray(o) && o[0] && +o[0][0] === t ? +o[0][1] : k4[k4.length - 1][4], sg); if (!p) return;
        const x = await C.ratio(s, t - Q); hit.push({ p: { ...p, place: pl[s], rank: Math.round(pl[s] * (all.length - 1)) + 1, of: all.length, long: x > 0 ? x / (1 + x) : 0 }, k4 }); }));
      const open = parse((await redis([['GET', 'big:open']]))[0]) || [], add = hit.filter(h => !open.some(o => o.sym === h.p.sym)).sort((a, b) => a.p.place - b.p.place);
      await redis([['SET', 'big:open', JSON.stringify([...open, ...add.map(h => h.p)])], ['SET', 'big:step', String(t)]]); done = t; if (!add.length) return out;    // saved before sending: never twice
      const log = await loadLog(redis); for (const h of add) { const b = h.k4.slice(-42); h.p.msg = await post(io, card(h.p, b, b.length - 1, null, log), entryText(h.p, log)); out.sent.push(h.p.sym); }
      await redis([['SET', 'big:open', JSON.stringify([...open, ...add.map(h => h.p)])]]); return out;
    } finally { await redis([['DEL', 'big:lock']]).catch(() => {}); }
  } finally { busy = false; }
}
async function report(redis) { const [o] = await redis([['GET', 'big:open']]), l = await loadLog(redis), s = l.reduce((a, x) => a + x.r, 0); return { closed: l.length, won: l.filter(x => x.r > 0).length, totalR: +s.toFixed(1), avgR: l.length ? +(s / l.length).toFixed(3) : null, tp3: l.filter(x => x.tp === 3).length, open: (parse(o) || []).map(p => p.sym), goal: GOAL, note: 'paper only, no orders. Very big green 4h candle, coin in the lowest quarter by accounts long, stop and three targets, 24 hours at most. R after fees and funding' }; }
module.exports = { h: { get, klines, atr, sgn, nm, px, nbo, el, sv, parse }, crowdAt, run, signal, plan, follow, card, entryText, resultText, report, _reset: () => { done = 0; busy = false; } };
