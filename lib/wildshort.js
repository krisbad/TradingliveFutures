// WILD COIN SHORT, PAPER TEST (Dec 23, owner's wish: trades that finish within 1 to 24 hours). Places NO orders.
// Every 4 hours, of the day's 40 biggest coins: short the ones in the top fifth by accounts long AND in the top quarter by how much they move an hour (hourly ATR in %).
// Most longs first, at most 3 open, one trade per coin per 24 hours. Stop 3 hourly ATR above, a third out at 1R, 2R and 3R, stop to entry after TP1, to TP1 after TP2, the rest closes after 24 hours.
// Backtest (scripts/crowd/crowdwild.py, 2022 | 23 | 24 | 25 | Jan-Nov 26): +59 | -12 | +17 | +47 | +59R, 2,620 trades, +0.065R each, worst fall 25R. Shaped on all five years, so not proven.
// Score = R after 0.14% costs and real funding, entry at the open of the next 15m candle, stop checked before the targets inside a candle.
// Redis: ws:open, ws:log, ws:step. Needs crowd:big (lib/crowd.js). Off: env WILD_SHORT=0.
'use strict';
const C = require('./crowd.js'), CS = require('./crowdshort.js'), { get, klines, atr, sgn, nm, px, nbo, el, sv, parse } = require('./bigcandle.js').h, { chart, tally, HOW, share } = CS.h;
const MIN = 6e4, H = 36e5, Q = 15 * MIN, H4 = 4 * H, COST = 0.0014, GOAL = 100, LATE = 20 * MIN, CAP = 3, LONGS = 0.8, WILD = 0.75;

const place = x => { const l = Object.keys(x).filter(s => Number.isFinite(x[s])).sort((a, b) => x[a] - x[b]); return l.length < 20 ? null : Object.fromEntries(l.map((s, i) => [s, i / (l.length - 1)])); };
// x = { coin: long / short accounts }, w = { coin: hourly ATR as a share of the price }. All coins that fit, most longs first
function pick(x, w) { const a = place(x), b = place(w); if (!a || !b) return null; return Object.keys(a).filter(s => a[s] >= LONGS && b[s] >= WILD).sort((p, q) => x[q] - x[p]).map(s => ({ sym: s, longs: a[s], wild: b[s] })); }

// ---- its own picture: ice blue on black, how long the crowd is and how wild the coin moves
const G = { bg: 'linear-gradient(150deg,#03222c 0%,#060d12 65%)', hot: '#4fd8ff', ink: '#04161d', up: '#8be36b', dn: '#ff5d6c', mute: '#93b3bf', white: '#f3fbff', panel: 'rgba(79,216,255,0.08)' };
function pulse(k) { let d = 'M 0 28'; for (let i = 0; i < 24; i++) { const v = [6, 20, 9, 25, 14, 22, 8, 26][i % 8] * (0.35 + 0.65 * k) * (i % 2 ? 1 : -1); d += ` L ${(i + 0.5) * 14.8} ${(28 + v).toFixed(1)}`; } return sv('svg', { width: 356, height: 56, viewBox: '0 0 356 56', children: [sv('path', { d: d + ' L 356 28', fill: 'none', stroke: G.hot, strokeWidth: 4, strokeLinejoin: 'round' })] }); }
function card(p, bars, res, log) {
  const col = res ? (res.r > 0 ? G.up : G.dn) : G.hot, pan = { background: G.panel, border: '1px solid rgba(79,216,255,0.22)', borderRadius: 8 }, box = (a, b, c) => el({ flex: 1, flexDirection: 'column', gap: 4, padding: '14px 18px', ...pan }, [el({ fontSize: 18, color: G.mute }, a), el({ fontSize: 28, fontWeight: 800, color: c || G.white }, b)]), pc = Math.round(p.long * 100);
  const why = el({ marginTop: 18, gap: 14 }, [
    el({ width: 399, flexDirection: 'column', gap: 10, padding: '16px 18px', ...pan }, [el({ fontSize: 23, fontWeight: 800 }, `${pc}% of accounts long`), el({ marginTop: 8, width: 361, height: 22, background: 'rgba(147,179,191,0.25)', borderRadius: 4 }, [el({ width: Math.round(3.61 * pc), height: 22, background: G.hot, borderRadius: 4 }, '')]), el({ fontSize: 18, color: G.mute, marginTop: 6 }, `Longs: ${p.rank} of ${p.of}`)]),
    el({ width: 399, flexDirection: 'column', gap: 6, padding: '16px 18px', ...pan }, [el({ fontSize: 23, fontWeight: 800 }, `Moves ${(p.move * 100).toFixed(1)}% an hour`), pulse((p.wild - WILD) / (1 - WILD)), el({ fontSize: 18, color: G.mute }, `Wildest: ${p.wrank} of ${p.of}`)])]);
  return el({ width: 900, height: 940, background: G.bg, color: G.white, fontFamily: 'Inter', position: 'relative' }, [
    el({ position: 'absolute', left: 0, bottom: 0, width: 900, height: 12, background: col }, ''), el({ position: 'absolute', left: 44, top: 0, width: 812, height: 940, flexDirection: 'column' }, [
    el({ marginTop: 32, justifyContent: 'space-between', alignItems: 'center' }, [el({ fontSize: 30, fontWeight: 800, letterSpacing: 4, color: G.hot }, res ? 'WILD COIN RESULT' : 'WILD COIN SHORT'), el({ fontSize: 20, fontWeight: 700, color: G.hot, border: `2px dashed ${G.hot}`, borderRadius: 6, padding: '6px 16px' }, 'PAPER · NOT TRADED')]),
    el({ marginTop: 10, justifyContent: 'space-between', alignItems: 'flex-end' }, [el({ alignItems: 'baseline', gap: 16 }, [el({ fontSize: nm(p.sym).length > 9 ? 52 : 72, fontWeight: 800 }, nm(p.sym)), el({ fontSize: 30, color: G.mute }, '/USDT')]), el({ fontSize: res ? 52 : 38, fontWeight: 800, color: col, paddingBottom: 8 }, res ? sgn(res.r) + 'R' : 'SELL · 24H')]),
    ...(res ? [] : [why]), el({ marginTop: 20 }, [chart(p, bars, res ? { px: res.px, color: col } : null, G)]),
    el({ marginTop: 20, gap: 14 }, res ? [box('Result', HOW[res.how][0], col), box('Targets hit', `${res.tp} of 3`), box('Open for', `${Math.round((res.end - p.t) / H * 10) / 10} h`)] : [box('Entry', px(p.entry)), box('Stop', `${(p.R * 100).toFixed(1)}% above`, G.dn), box('Closes by', nbo(p.t + 24 * H))]),
    ...(res ? [el({ marginTop: 20, padding: '20px 18px', ...pan, flexDirection: 'column', gap: 8 }, [el({ fontSize: 24, fontWeight: 700 }, HOW[res.how][1]), el({ fontSize: 20, color: G.mute }, 'After fees and funding')])] : []),
    el({ marginTop: 18, justifyContent: 'space-between', fontSize: 19, color: G.mute }, [el({}, 'Paper test: ' + tally(log)), el({}, `Judge at ${GOAL} trades`)]) ])]);
}
const entryText = (p, log) => [`⚡ <b>WILD COIN SHORT · SELL ${p.sym}</b>`, '📝 <b>Paper test: the bot does not trade this</b>', '', `<b>Entry</b>  <code>${px(p.entry)}</code>`, `<b>TP1</b>  <code>${px(p.tp1)}</code>  · 1R · a third out, stop to entry`, `<b>TP2</b>  <code>${px(p.tp2)}</code>  · 2R · a third out, stop to TP1`, `<b>TP3</b>  <code>${px(p.tp3)}</code>  · 3R · the rest`, `<b>Stop</b>  <code>${px(p.stop)}</code>  · ${(p.R * 100).toFixed(1)}% above`, `⏰ Anything left closes ${nbo(p.t + 24 * H)} Nairobi`, '',
  `<b>Why:</b> ${Math.round(p.long * 100)}% of accounts are long (${p.rank} of ${p.of}, most longs first) and it moves ${(p.move * 100).toFixed(1)}% an hour (${p.wrank} of ${p.of}, wildest first).`, '', `📊 So far: ${tally(log)}. Judge it at ${GOAL} trades.`].join('\n');
const resultText = (p, res, log) => [`${res.r > 0 ? '✅' : '❌'} <b>WILD COIN SHORT · ${p.sym} · ${sgn(res.r)}R</b>`, '📝 <b>Paper test, not traded</b>', '', `${HOW[res.how][1]}. Open for ${Math.round((res.end - p.t) / H * 10) / 10} hours.`, `<b>Entry</b>  <code>${px(p.entry)}</code> → <b>last exit</b>  <code>${px(res.px)}</code>`, '', `📊 So far: ${tally(log)}, after fees and funding.`].join('\n');

const loadLog = async redis => ((await redis([['LRANGE', 'ws:log', '0', '-1']]))[0] || []).map(parse).filter(Boolean);
async function post(io, tree, text, reply) { let png = null; try { png = await io.renderPng(tree); } catch (e) {} if (!png) console.error('[wildshort] no picture'); const r = await io.deliver(text, png, reply); if (!r.ok) console.error('[wildshort] not sent'); return r.msgId || null; }
async function results(redis, io, now) {
  const open = parse((await redis([['GET', 'ws:open']]))[0]) || [], keep = [], fin = [];
  for (const p of open) {
    try {
      const bars = await klines(p.sym, '15m', Q, p.t, now, 97), over = now > p.t + 26 * H; let s = CS.follow(p, bars, over);
      if (s.open && over && !bars.length) s = { tp: 0, gross: 0, how: 'time', px: p.entry, end: p.t + 24 * H, open: false };             // removed by Binance
      if (s.open) { keep.push(p); continue; }
      let f = 0; try { f = (await get(`/fapi/v1/fundingRate?symbol=${encodeURIComponent(p.sym)}&startTime=${p.t + MIN}&endTime=${s.end}&limit=100`)).reduce((a, x) => a + +x.fundingRate, 0); } catch (e) { if (e.status !== 400) throw e; }
      fin.push({ p, bars: bars.filter(b => b[0] < s.end), res: { r: +(s.gross - (COST - f) / p.R).toFixed(3), tp: s.tp, how: s.how, px: s.px, end: s.end } });   // a short receives positive funding
    } catch (e) { keep.push(p); fin.failed = true; console.error('[wildshort]', p.sym, e.message || e); }
  }
  if (!fin.length) return fin;                                                                                                              // failed = a result is unknown, so are the free places: try again at the next scan
  await redis([['SET', 'ws:open', JSON.stringify(keep)], ...fin.map(x => ['RPUSH', 'ws:log', JSON.stringify({ sym: x.p.sym, t: x.p.t, r: x.res.r, tp: x.res.tp, how: x.res.how, end: x.res.end, stop: +(x.p.R * 100).toFixed(2), long: +x.p.long.toFixed(3), wild: +x.p.wild.toFixed(2) })])]);
  const log = await loadLog(redis); for (const x of fin) await post(io, card(x.p, x.bars, x.res, log), resultText(x.p, x.res, log), x.p.msg); return fin;
}
// everything pick() needs, read from Binance: accounts long, hourly movement. Also used by the live version (lib/wildlive.js)
async function gather(l, t) {
  const x = {}, w = {}, k1 = {}, a1 = {};
  for (let i = 0; i < l.length; i += 4) await Promise.all(l.slice(i, i + 4).map(async s => { const [v, k] = await Promise.all([C.ratio(s, t - Q), klines(s, '1h', H, 0, t, 300)]); if (k.length < 49 || k[k.length - 1][0] + H !== t) return; if (v > 0) x[s] = v; const a = atr(k, 24); k1[s] = k; a1[s] = a[a.length - 1]; w[s] = a1[s] / k[k.length - 1][4]; }));
  return { x, w, k1, a1 };
}
let done = 0, busy = false;
async function run(redis, io, now = Date.now()) {
  if (process.env.WILD_SHORT === '0' || busy) return null; busy = true;
  try {
    if ((await redis([['SET', 'ws:lock', '1', 'NX', 'EX', '240']]))[0] !== 'OK') return null;                                            // only one host at a time
    try {
      const fin = await results(redis, io, now), t = Math.floor(now / H4) * H4, out = { fin, sent: [] };
      if ((await redis([['SET', 'ws:start', '1', 'NX']]))[0] === 'OK') await io.deliver('⚡ <b>WILD COIN SHORT paper test has started</b>\n\nEvery 4 hours it looks for coins that swing the most while most accounts are long, and shorts them. You get a blue picture with entry, stop and three targets, and one message with the result within 24 hours.\n\nAt most 3 are open at once. Expect about 10 a week.\n\nThe bot does not trade these.', null);
      if (done === t || now - t > LATE || fin.failed) return out; const [step, raw] = await redis([['GET', 'ws:step'], ['GET', 'crowd:big']]); if (step === String(t)) { done = t; return out; }
      const big = parse(raw); if (!big || t - big.day > 48 * H) return out;
      const open = parse((await redis([['GET', 'ws:open']]))[0]) || [], log = await loadLog(redis), rest = new Set([...open, ...log.filter(l => l.t > t - 24 * H)].map(o => o.sym)), add = []; let free = CAP - open.length;
      const { x, w, k1, a1 } = await gather(free > 0 ? big.l : [], t);
      const fit = free > 0 ? pick(x, w) : []; if (!fit) return out; const byLong = Object.keys(x).sort((a, b) => x[b] - x[a]), byWild = Object.keys(w).sort((a, b) => w[b] - w[a]);
      for (const f of fit) { if (free <= 0) break; const s = f.sym; if (rest.has(s)) continue; const o = await get(`/fapi/v1/klines?symbol=${encodeURIComponent(s)}&interval=15m&startTime=${t}&limit=1`), p = CS.plan(s, t, Array.isArray(o) && o[0] && +o[0][0] === t ? +o[0][1] : k1[s][k1[s].length - 1][4], a1[s]); if (!p) continue;
        add.push({ ...p, long: share(x[s]), move: w[s], wild: f.wild, rank: byLong.indexOf(s) + 1, wrank: byWild.indexOf(s) + 1, of: byLong.length }); free--; }
      const save = () => ['SET', 'ws:open', JSON.stringify([...open, ...add])]; await redis([save(), ['SET', 'ws:step', String(t)]]); done = t; if (!add.length) return out;                  // saved before sending: never twice
      for (const p of add) { p.msg = await post(io, card(p, k1[p.sym].slice(-48), null, log), entryText(p, log)); out.sent.push(p.sym); } await redis([save()]); return out;
    } finally { await redis([['DEL', 'ws:lock']]).catch(() => {}); }
  } finally { busy = false; }
}
async function report(redis) { const [o] = await redis([['GET', 'ws:open']]), l = await loadLog(redis), s = l.reduce((a, x) => a + x.r, 0); return { closed: l.length, won: l.filter(x => x.r > 0).length, totalR: +s.toFixed(1), avgR: l.length ? +(s / l.length).toFixed(3) : null, tp3: l.filter(x => x.tp === 3).length, open: (parse(o) || []).map(p => p.sym), goal: GOAL, note: 'paper only, no orders. Shorts of coins in the top fifth by accounts long and the top quarter by hourly movement, 3 open at most, 24 hours at most. R after fees and funding' }; }
module.exports = { run, pick, gather, card, entryText, resultText, report, _reset: () => { done = 0; busy = false; } };
