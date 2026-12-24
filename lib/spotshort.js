// SPOT LISTING SHORT, PAPER TEST (Dec 24). Places NO orders.
// A coin that already trades as a Binance future for 3 days or more gets its first Binance SPOT trade: short the future 15 minutes later. Stop 3 hourly ATR above, a third out at 1R, 2R and 3R, stop to entry after TP1, to TP1 after TP2, the rest closes after 24 hours.
// Backtest (scripts/vps/spottest.js, 2023 - Dec 2026): 72 trades +18.3R, 67% won. Best of 6 versions, seen afterwards, 2 to 4 listings a month at most: a lead, not proven.
// Score = R after 0.20% costs and real funding, entry at the open of the 15m candle that starts 15 minutes after the first spot candle; `late` = how much worse the price was when the bot really looked.
// Redis: sp:known (spot coins already seen), sp:open, sp:log. Off: env SPOT_SHORT=0.
'use strict';
const { get, klines, sgn, nm, px, nbo, el, parse } = require('./bigcandle.js').h, CS = require('./crowdshort.js'), { chart, tally, HOW } = CS.h;
const MIN = 6e4, H = 36e5, Q = 15 * MIN, DAY = 24 * H, COST = 0.002, GOAL = 30, SPOT = 'https://data-api.binance.vision';
const spot = async p => { const r = await fetch(SPOT + p, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw Error('spot ' + r.status); return r.json(); };
const twin = s => [s, s.replace(/^(1000000|1000|1M)(?=[A-Z])/, '')];                                                                       // 1000PEPE as a future = PEPE on spot

// the same stop as the backtest: average true range of the 24 hours before t, built from 15m candles. k = 97 candles that end at t
function plan(sym, t, entry, k) {
  if (k.length !== 97 || k[96][0] + Q !== t || k[0][0] !== t - 97 * Q || !(entry > 0)) return null; let a = 0;
  for (let j = 1; j < 97; j += 4) { const w = k.slice(j, j + 4), hi = Math.max(...w.map(r => r[2])), lo = Math.min(...w.map(r => r[3])), c = k[j - 1][4]; a += Math.max(hi - lo, Math.abs(hi - c), Math.abs(lo - c)) / 24; }
  const R = Math.max(3 * a / entry, 0.006); return R > 0.6 ? null : { sym, t, entry, R, stop: entry * (1 + R), tp1: entry * (1 - R), tp2: entry * (1 - 2 * R), tp3: entry * (1 - 3 * R) };
}
const at = x => x > 0 ? px(x) : 'below zero, time decides';

const G = { bg: 'linear-gradient(150deg,#2b0f3d 0%,#0d0714 65%)', hot: '#d08bff', ink: '#1a0826', up: '#8be36b', dn: '#ff5d6c', mute: '#b3a3bf', white: '#fbf6ff', panel: 'rgba(208,139,255,0.09)' };
function card(p, bars, res, log) {
  const col = res ? (res.r > 0 ? G.up : G.dn) : G.hot, pan = { background: G.panel, border: '1px solid rgba(208,139,255,0.25)', borderRadius: 8 }, box = (a, b, c) => el({ flex: 1, flexDirection: 'column', gap: 4, padding: '14px 18px', ...pan }, [el({ fontSize: 18, color: G.mute }, a), el({ fontSize: 28, fontWeight: 800, color: c || G.white }, b)]);
  return el({ width: 900, height: 860, background: G.bg, color: G.white, fontFamily: 'Inter', position: 'relative' }, [
    el({ position: 'absolute', left: 0, bottom: 0, width: 900, height: 12, background: col }, ''), el({ position: 'absolute', left: 44, top: 0, width: 812, height: 860, flexDirection: 'column' }, [
      el({ marginTop: 32, justifyContent: 'space-between', alignItems: 'center' }, [el({ fontSize: 30, fontWeight: 800, letterSpacing: 4, color: G.hot }, res ? 'SPOT LISTING RESULT' : 'SPOT LISTING SHORT'), el({ fontSize: 20, fontWeight: 700, color: G.hot, border: `2px dashed ${G.hot}`, borderRadius: 6, padding: '6px 16px' }, 'PAPER · NOT TRADED')]),
      el({ marginTop: 10, justifyContent: 'space-between', alignItems: 'flex-end' }, [el({ alignItems: 'baseline', gap: 16 }, [el({ fontSize: nm(p.sym).length > 9 ? 52 : 72, fontWeight: 800 }, nm(p.sym)), el({ fontSize: 30, color: G.mute }, '/USDT')]), el({ fontSize: res ? 52 : 38, fontWeight: 800, color: col, paddingBottom: 8 }, res ? sgn(res.r) + 'R' : 'SELL · 24H')]),
      el({ marginTop: 18, padding: '18px 18px', fontSize: 24, fontWeight: 700, ...pan }, res ? HOW[res.how][1] : `Binance opened it for spot trading at ${nbo(p.listed)}`),
      el({ marginTop: 20 }, [chart(p, bars, res ? { px: res.px, color: col } : null, G)]),
      el({ marginTop: 20, gap: 14 }, res ? [box('Result', HOW[res.how][0], col), box('Targets hit', `${res.tp} of 3`), box('Open for', `${Math.round((res.end - p.t) / H * 10) / 10} h`)] : [box('Entry', px(p.entry)), box('Stop', `${(p.R * 100).toFixed(1)}% above`, G.dn), box('Closes by', nbo(p.t + DAY))]),
      el({ marginTop: 18, justifyContent: 'space-between', fontSize: 19, color: G.mute }, [el({}, 'Paper test: ' + tally(log)), el({}, `Judge at ${GOAL} trades`)])])]);
}
const entryText = (p, log) => [`🟣 <b>SPOT LISTING SHORT · SELL ${p.sym}</b>`, '📝 <b>Paper test: the bot does not trade this</b>', '', `<b>Entry</b>  <code>${px(p.entry)}</code>`, `<b>TP1</b>  <code>${at(p.tp1)}</code>  · 1R · a third out, stop to entry`, `<b>TP2</b>  <code>${at(p.tp2)}</code>  · 2R · a third out, stop to TP1`, `<b>TP3</b>  <code>${at(p.tp3)}</code>  · 3R · the rest`, `<b>Stop</b>  <code>${px(p.stop)}</code>  · ${(p.R * 100).toFixed(1)}% above`, `⏰ Anything left closes ${nbo(p.t + DAY)} Nairobi`, '',
  `<b>Why:</b> Binance opened it for spot trading at ${nbo(p.listed)}. Coins often fall after that news.`, '⚠️ Very wide stop. Not for a small account.', '', `📊 So far: ${tally(log)}. Judge it at ${GOAL} trades.`].join('\n');
const resultText = (p, res, log) => [`${res.r > 0 ? '✅' : '❌'} <b>SPOT LISTING SHORT · ${p.sym} · ${sgn(res.r)}R</b>`, '📝 <b>Paper test, not traded</b>', '', `${HOW[res.how][1]}. Open for ${Math.round((res.end - p.t) / H * 10) / 10} hours.`, `<b>Entry</b>  <code>${px(p.entry)}</code> → <b>last exit</b>  <code>${px(res.px)}</code>`, '', `📊 So far: ${tally(log)}, after fees and funding.`].join('\n');

const loadLog = async redis => ((await redis([['LRANGE', 'sp:log', '0', '-1']]))[0] || []).map(parse).filter(Boolean);
async function post(io, tree, text, reply) { let png = null; try { png = await io.renderPng(tree); } catch (e) {} if (!png) console.error('[spotshort] no picture'); const r = await io.deliver(text, png, reply); if (!r.ok) console.error('[spotshort] not sent'); return r.msgId || null; }
async function results(redis, io, now) {
  const open = parse((await redis([['GET', 'sp:open']]))[0]) || [], keep = [], fin = [];
  for (const p of open) try {
    const bars = await klines(p.sym, '15m', Q, p.t, now, 97), over = now > p.t + 26 * H; let s = CS.follow(p, bars, over);
    if (s.open && over && !bars.length) s = { tp: 0, gross: 0, how: 'time', px: p.entry, end: p.t + DAY, open: false };
    if (s.open) { keep.push(p); continue; }
    let f = 0; try { f = (await get(`/fapi/v1/fundingRate?symbol=${encodeURIComponent(p.sym)}&startTime=${p.t + MIN}&endTime=${s.end}&limit=100`)).reduce((a, x) => a + +x.fundingRate, 0); } catch (e) { if (e.status !== 400) throw e; }
    fin.push({ p, bars: bars.filter(b => b[0] < s.end), res: { r: +(s.gross - (COST - f) / p.R).toFixed(3), tp: s.tp, how: s.how, px: s.px, end: s.end } });
  } catch (e) { keep.push(p); console.error('[spotshort]', p.sym, e.message || e); }
  if (!fin.length) return fin;
  await redis([['SET', 'sp:open', JSON.stringify(keep)], ...fin.map(x => ['RPUSH', 'sp:log', JSON.stringify({ sym: x.p.sym, t: x.p.t, r: x.res.r, tp: x.res.tp, how: x.res.how, end: x.res.end, stop: +(x.p.R * 100).toFixed(2), late: x.p.late })])]);
  const log = await loadLog(redis); for (const x of fin) await post(io, card(x.p, x.bars, x.res, log), resultText(x.p, x.res, log), x.p.msg); return fin;
}
let busy = false;
async function run(redis, io, now = Date.now()) {
  if (process.env.SPOT_SHORT === '0' || busy) return null; busy = true;
  try {
    if ((await redis([['SET', 'sp:lock', '1', 'NX', 'EX', '240']]))[0] !== 'OK') return null;
    try {
      const out = { fin: await results(redis, io, now), sent: [], waiting: [] }, all = (await spot('/api/v3/ticker/price')).map(x => x.symbol).filter(s => /USDT$/.test(s)); if (all.length < 300) return out;   // not a full answer
      const known = parse((await redis([['GET', 'sp:known']]))[0]);
      if (!known) { await redis([['SET', 'sp:known', JSON.stringify(all)]]); await io.deliver('🟣 <b>SPOT LISTING SHORT paper test has started</b>\n\nWhen Binance opens a coin for spot trading that already trades as a future, it shorts the future 15 minutes later, on paper. You get a purple picture with entry, stop and targets, and one message with the result within 24 hours.\n\nIt is rare: about 1 to 4 a month, so weeks of silence are normal.\n\nThe bot does not trade these.', null); return out; }
      const seen = new Set(known), fresh = all.filter(s => !seen.has(s)); if (!fresh.length) return out;
      const info = await get('/fapi/v1/exchangeInfo'), fut = new Map(); for (const s of info.symbols) if (s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && s.status === 'TRADING') for (const q of twin(s.symbol)) if (!fut.has(q) || q === s.symbol) fut.set(q, s);
      const add = [], open = parse((await redis([['GET', 'sp:open']]))[0]) || [];
      for (const q of fresh) try {
        const k = await spot(`/api/v3/klines?symbol=${encodeURIComponent(q)}&interval=15m&startTime=0&limit=1`); if (!k[0]) { out.waiting.push(q); continue; }                                              // announced, not open yet
        const listed = +k[0][0], t = listed + Q, f = fut.get(q); if (now < t) { out.waiting.push(q); continue; } seen.add(q);
        if (now >= t + Q) { if (f) console.error('[spotshort] too late for', q); continue; } if (!f || listed - +f.onboardDate < 3 * DAY) continue;
        const o = await get(`/fapi/v1/klines?symbol=${encodeURIComponent(f.symbol)}&interval=15m&startTime=${t}&limit=1`), h = await klines(f.symbol, '15m', Q, 0, t, 97), p = o[0] && +o[0][0] === t ? plan(f.symbol, t, +o[0][1], h) : null; if (!p) { console.error('[spotshort] no plan for', q); continue; }
        add.push({ ...p, listed, late: +((p.entry - +o[0][4]) / p.entry * 100).toFixed(3), bars: h.slice(-48) });
      } catch (e) { seen.delete(q); console.error('[spotshort]', q, e.message || e); }                                                                                                                 // unknown again: tried at the next scan
      const slim = () => add.map(({ bars, ...p }) => p), save = () => ['SET', 'sp:open', JSON.stringify([...open, ...slim()])]; await redis([['SET', 'sp:known', JSON.stringify([...seen])], ...(add.length ? [save()] : [])]);   // saved before sending: never twice
      if (!add.length) return out; const log = await loadLog(redis); for (const p of add) { p.msg = await post(io, card(p, p.bars, null, log), entryText(p, log)); out.sent.push(p.sym); } await redis([save()]); return out;
    } finally { await redis([['DEL', 'sp:lock']]).catch(() => {}); }
  } finally { busy = false; }
}
async function report(redis) { const [o, k] = await redis([['GET', 'sp:open'], ['GET', 'sp:known']]), l = await loadLog(redis), s = l.reduce((a, x) => a + x.r, 0); return { closed: l.length, won: l.filter(x => x.r > 0).length, totalR: +s.toFixed(1), avgR: l.length ? +(s / l.length).toFixed(3) : null, open: (parse(o) || []).map(p => p.sym), spotCoinsKnown: (parse(k) || []).length, goal: GOAL, note: 'paper only, no orders. Short of the future 15 minutes after its first Binance spot trade, 24 hours at most. R after 0.20% costs and funding' }; }
module.exports = { run, plan, card, entryText, resultText, report };
