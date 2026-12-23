// CROWD SHORT, PAPER TEST (Dec 23, owner: "Yes build the paper test and push to main"). Places NO orders.
// Every 4 hours: if accounts are heavily long across the day's 40 biggest coins, short the coins with the most accounts long. At most 3 open, one trade per coin at a time.
// Stop 3 hourly ATR above the entry. A third out at 1R, 2R and 3R; stop to entry after TP1, to TP1 after TP2; whatever is left closes after 24 hours.
// Two versions side by side, each with its own 3 places. A (alerts): the average long/short ratio (geometric) is over 2.60, about 72% of accounts long. B (counted silently, no messages):
// it is in the top third of its own last 30 days. Backtest (scripts/crowd/when2.py, 2022 | 23 | 24 | 25 | Jan-Nov 26): A +97 | +23 | +28 | +8 | 0R, 1,491 trades, no signal at all in 2026;
// B +98 | +3 | +39 | +19 | +16R, 2,882 trades. Leads, picked from about 1,600 rules, not proven.
// Score = R after 0.14% costs and real funding, entry at the open of the next 15m candle, stop checked before the targets inside a candle.
// Redis: cs:open, cs:log, cs:step, cs:level. Needs crowd:big (lib/crowd.js). Off: env CROWD_SHORT=0.
'use strict';
const C = require('./crowd.js'), { get, klines, atr, sgn, nm, px, nbo, el, sv, parse } = require('./bigcandle.js').h;
const MIN = 6e4, H = 36e5, Q = 15 * MIN, H4 = 4 * H, COST = 0.0014, GOAL = 100, LATE = 20 * MIN, CAP = 3, LEVEL = Math.log(2.5985), share = r => r / (1 + r);

function plan(sym, t, entry, a) { const R = Math.max(3 * a / entry, 0.006); if (!(entry > 0) || !(R < 0.25)) return null; return { sym, t, entry, R, stop: entry * (1 + R), tp1: entry * (1 - R), tp2: entry * (1 - 2 * R), tp3: entry * (1 - 3 * R) }; }
// follows the short on closed 15m candles from the entry on. gross = R before costs
function follow(p, bars, over) {
  const at = x => (1 - x / p.entry) / p.R; let tp = 0, st = -1, got = 0, left = 1; const end = (b, z, how, x) => ({ tp, gross: z, how, px: x, end: b[0] + Q, open: false });
  for (let j = 0; j < bars.length && j < 96; j++) { const b = bars[j];
    if (at(b[2]) <= st) { const f = Math.min(st, at(b[1])); return end(b, got + left * f, tp ? (tp === 1 ? 'entry' : 'tp1') : 'stop', p.entry * (1 - f * p.R)); }
    while (tp < 3 && at(b[3]) >= tp + 1) { got += (tp + 1) / 3; left -= 1 / 3; tp++; } if (tp === 3) return end(b, got, 'tp3', p.tp3); st = tp - 1;
    if (j === 95 || (over && j === bars.length - 1)) return end(b, got + left * at(b[4]), 'time', b[4]); }
  return { tp, open: true };
}
// x = { coin: ratio now }, hist = averages (log) of the last 30 days, one per 4 hours
function level(x, hist, of) {
  const l = Object.values(x).filter(v => v > 0); if (l.length < 20 || l.length <= of / 2) return null; const v = l.reduce((a, r) => a + Math.log(r), 0) / l.length, s = [...hist].sort((a, b) => a - b), k = (s.length - 1) * 0.67, i = Math.floor(k);
  const cut = s.length >= 90 ? s[i] + (k - i) * ((s[i + 1] ?? s[i]) - s[i]) : null; return { ratio: +Math.exp(v).toFixed(3), A: v > LEVEL, B: cut !== null && v > cut, cutB: cut === null ? null : +Math.exp(cut).toFixed(3) };
}
const tally = log => { const s = log.reduce((a, x) => a + x.r, 0); return log.length ? `${log.length} finished, ${log.filter(x => x.r > 0).length} won, ${sgn(s, 1)}R` : 'this is the first one'; };
const HOW = { stop: ['STOPPED', 'The stop was hit'], entry: ['OUT AT ENTRY', 'TP1 was hit, then the rest closed at the entry price'], tp1: ['TP2 HIT', 'TP2 was hit, then the rest closed at TP1'], tp3: ['TP3 HIT', 'All three targets were hit'], time: ['24 HOURS UP', 'The rest closed at the 24-hour limit'] };

// ---- its own picture: pink on dark purple, a crowd of 20 people of which the long ones are lit
const LOOK = { bg: 'linear-gradient(200deg,#2a1046 0%,#120a24 70%)', hot: '#ff6fb5', ink: '#1a0d2e', up: '#4be3b0', dn: '#ff8a5c', mute: '#b9a6d6', white: '#fbf7ff', panel: 'rgba(255,255,255,0.07)', off: 'rgba(185,166,214,0.28)' };
function chart(p, bars, exit, G = LOOK) {
  const W = 812, HH = 400, ax = 118, pw = W - ax, n = bars.length, step = pw * (exit ? 0.98 : 0.76) / n, bw = Math.max(3, Math.min(22, step * 0.64)); let lo = Math.min(p.tp3, ...bars.map(b => b[3])), hi = Math.max(p.stop, ...bars.map(b => b[2])); const pad = (hi - lo) * 0.05; lo -= pad; hi += pad;
  const y = v => +(HH - (v - lo) / (hi - lo) * HH).toFixed(1), x = i => +(i * step + step / 2).toFixed(1), x0 = exit ? 0 : x(n - 1) + step / 2, k = [], over = [];
  k.push(sv('rect', { x: x0, y: y(p.stop), width: pw - x0, height: y(p.entry) - y(p.stop), fill: G.dn, opacity: 0.18 }), sv('rect', { x: x0, y: y(p.entry), width: pw - x0, height: y(p.tp3) - y(p.entry), fill: G.up, opacity: 0.14 }));
  const LV = [['STOP', p.stop, G.dn], ['SHORT', p.entry, G.hot], ['TP1', p.tp1, G.up], ['TP2', p.tp2, G.up], ['TP3', p.tp3, G.up]];
  for (const [, v, c] of LV) k.push(sv('line', { x1: x0, x2: pw, y1: y(v), y2: y(v), stroke: c, strokeWidth: v === p.entry ? 3 : 2, strokeDasharray: v === p.entry ? '0' : '3 6' }));
  bars.forEach((b, i) => { const c = b[4] >= b[1] ? G.up : G.dn; k.push(sv('line', { x1: x(i), x2: x(i), y1: y(b[2]), y2: y(b[3]), stroke: c, strokeWidth: 2 }), sv('rect', { x: x(i) - bw / 2, y: y(Math.max(b[1], b[4])), width: bw, height: Math.max(2, Math.abs(y(b[1]) - y(b[4]))), fill: c })); });
  if (exit) k.push(sv('circle', { cx: Math.min(pw - 12, x(n - 1)), cy: y(exit.px), r: 11, fill: exit.color, stroke: '#ffffff', strokeWidth: 4 }));
  const tag = 38, tops = LV.map(l => ({ l, t: y(l[1]) - tag / 2 })); for (let i = 1; i < tops.length; i++) tops[i].t = Math.max(tops[i].t, tops[i - 1].t + tag + 3); for (let i = tops.length - 1, m = HH - tag; i >= 0; i--, m = tops[i + 1].t - tag - 3) tops[i].t = Math.min(tops[i].t, m);
  for (const { l: [a, v, c], t } of tops) over.push(el({ position: 'absolute', left: pw + 6, top: Math.round(t), width: ax - 6, height: tag, borderRadius: 19, background: c, color: G.ink, flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }, [el({ fontSize: 13, fontWeight: 800 }, a), el({ fontSize: 16, fontWeight: 700 }, px(v))]));
  return el({ position: 'relative', width: W, height: HH }, [sv('svg', { width: W, height: HH, viewBox: `0 0 ${W} ${HH}`, children: k }), ...over]);
}
const G = LOOK, people = s => sv('svg', { width: 776, height: 54, viewBox: '0 0 776 54', children: Array.from({ length: 20 }, (_, i) => { const c = i < Math.round(s * 20) ? G.hot : G.off, x = i * 38.9 + 18; return [sv('circle', { cx: x, cy: 13, r: 9, fill: c }), sv('path', { d: `M ${x - 14} 52 L ${x - 14} 40 Q ${x - 14} 26 ${x} 26 Q ${x + 14} 26 ${x + 14} 40 L ${x + 14} 52 Z`, fill: c })]; }).flat() });
function card(p, bars, res, log) {
  const col = res ? (res.r > 0 ? G.up : G.dn) : G.hot, box = (a, b, c) => el({ flex: 1, flexDirection: 'column', gap: 4, padding: '14px 18px', borderRadius: 24, background: G.panel }, [el({ fontSize: 18, color: G.mute }, a), el({ fontSize: 28, fontWeight: 800, color: c || G.white }, b)]);
  const crowd = el({ marginTop: 18, flexDirection: 'column', gap: 12, padding: '18px 18px', borderRadius: 24, background: G.panel }, [el({ justifyContent: 'space-between', fontSize: 23 }, [el({ fontWeight: 800 }, `${Math.round(p.long * 100)}% of accounts are long ${nm(p.sym)}`), el({ color: G.mute, fontSize: 20 }, `${p.rank} of ${p.of}, most longs first`)]), people(p.long)]);
  return el({ width: 900, height: 940, background: G.bg, color: G.white, fontFamily: 'Inter', position: 'relative' }, [
    el({ position: 'absolute', left: 0, top: 0, width: 12, height: 940, background: col }, ''), el({ position: 'absolute', left: 44, top: 0, width: 812, height: 940, flexDirection: 'column' }, [
    el({ marginTop: 34, justifyContent: 'space-between', alignItems: 'center' }, [el({ fontSize: 30, fontWeight: 800, letterSpacing: 4, color: G.hot }, res ? 'CROWD SHORT RESULT' : 'CROWD SHORT'), el({ fontSize: 20, fontWeight: 700, color: G.ink, background: G.hot, borderRadius: 20, padding: '7px 18px' }, 'PAPER · NOT TRADED')]),
    el({ marginTop: 12, justifyContent: 'space-between', alignItems: 'flex-end' }, [el({ alignItems: 'baseline', gap: 16 }, [el({ fontSize: nm(p.sym).length > 9 ? 52 : 72, fontWeight: 800 }, nm(p.sym)), el({ fontSize: 30, color: G.mute }, '/USDT')]), el({ fontSize: res ? 52 : 38, fontWeight: 800, color: col, paddingBottom: 8 }, res ? sgn(res.r) + 'R' : 'SELL · 24H')]),
    ...(res ? [] : [crowd]), el({ marginTop: 20 }, [chart(p, bars, res ? { px: res.px, color: col } : null)]),
    el({ marginTop: 20, gap: 14 }, res ? [box('Result', HOW[res.how][0], col), box('Targets hit', `${res.tp} of 3`), box('Open for', `${Math.round((res.end - p.t) / H * 10) / 10} h`)] : [box('All 40 coins', `${Math.round(p.all * 100)}% long`, G.hot), box('Stop', `${(p.R * 100).toFixed(1)}% above`, G.dn), box('Closes by', nbo(p.t + 24 * H))]),
    ...(res ? [el({ marginTop: 20, padding: '20px 18px', borderRadius: 24, background: G.panel, flexDirection: 'column', gap: 8 }, [el({ fontSize: 24, fontWeight: 700 }, HOW[res.how][1]), el({ fontSize: 20, color: G.mute }, 'After fees and funding')])] : []),
    el({ marginTop: 20, justifyContent: 'space-between', fontSize: 19, color: G.mute }, [el({}, 'Paper test: ' + tally(log)), el({}, `Judge at ${GOAL} trades`)]) ])]);
}
const entryText = (p, log) => [`👥 <b>CROWD SHORT · SELL ${p.sym}</b>`, '📝 <b>Paper test: the bot does not trade this</b>', '', `<b>Entry</b>  <code>${px(p.entry)}</code>`, `<b>TP1</b>  <code>${px(p.tp1)}</code>  · 1R · a third out, stop to entry`, `<b>TP2</b>  <code>${px(p.tp2)}</code>  · 2R · a third out, stop to TP1`, `<b>TP3</b>  <code>${px(p.tp3)}</code>  · 3R · the rest`, `<b>Stop</b>  <code>${px(p.stop)}</code>  · ${(p.R * 100).toFixed(1)}% above`, `⏰ Anything left closes ${nbo(p.t + 24 * H)} Nairobi`, '',
  `<b>Why:</b> ${Math.round(p.all * 100)}% of accounts are long across the 40 biggest coins, and ${Math.round(p.long * 100)}% on this one (${p.rank} of ${p.of}, most longs first).`, '', `📊 So far: ${tally(log)}. Judge it at ${GOAL} trades.`].join('\n');
const resultText = (p, res, log) => [`${res.r > 0 ? '✅' : '❌'} <b>CROWD SHORT · ${p.sym} · ${sgn(res.r)}R</b>`, '📝 <b>Paper test, not traded</b>', '', `${HOW[res.how][1]}. Open for ${Math.round((res.end - p.t) / H * 10) / 10} hours.`, `<b>Entry</b>  <code>${px(p.entry)}</code> → <b>last exit</b>  <code>${px(res.px)}</code>`, '', `📊 So far: ${tally(log)}, after fees and funding.`].join('\n');

const loadLog = async (redis, k) => ((await redis([['LRANGE', 'cs:log', '0', '-1']]))[0] || []).map(parse).filter(x => x && (!k || x.k === k));
async function post(io, tree, text, reply) { let png = null; try { png = await io.renderPng(tree); } catch (e) {} if (!png) console.error('[crowdshort] no picture'); const r = await io.deliver(text, png, reply); if (!r.ok) console.error('[crowdshort] not sent'); return r.msgId || null; }
async function results(redis, io, now) {
  const open = parse((await redis([['GET', 'cs:open']]))[0]) || [], keep = [], fin = [];
  for (const p of open) {
    try {
      const bars = await klines(p.sym, '15m', Q, p.t, now, 97), over = now > p.t + 26 * H; let s = follow(p, bars, over);
      if (s.open && over && !bars.length) s = { tp: 0, gross: 0, how: 'time', px: p.entry, end: p.t + 24 * H, open: false };             // removed by Binance
      if (s.open) { keep.push(p); continue; }
      let f = 0; try { f = (await get(`/fapi/v1/fundingRate?symbol=${encodeURIComponent(p.sym)}&startTime=${p.t + MIN}&endTime=${s.end}&limit=100`)).reduce((a, x) => a + +x.fundingRate, 0); } catch (e) { if (e.status !== 400) throw e; }
      fin.push({ p, bars: bars.filter(b => b[0] < s.end), res: { r: +(s.gross - (COST - f) / p.R).toFixed(3), tp: s.tp, how: s.how, px: s.px, end: s.end } });   // a short receives positive funding
    } catch (e) { keep.push(p); fin.failed = true; console.error('[crowdshort]', p.sym, e.message || e); }
  }
  if (!fin.length) return fin;
  await redis([['SET', 'cs:open', JSON.stringify(keep)], ...fin.map(x => ['RPUSH', 'cs:log', JSON.stringify({ k: x.p.k, sym: x.p.sym, t: x.p.t, r: x.res.r, tp: x.res.tp, how: x.res.how, end: x.res.end, stop: +(x.p.R * 100).toFixed(2), all: +x.p.all.toFixed(3) })])]);
  if (fin.some(x => x.p.k === 'A')) { const log = await loadLog(redis, 'A'); for (const x of fin) if (x.p.k === 'A') await post(io, card(x.p, x.bars, x.res, log), resultText(x.p, x.res, log), x.p.msg); } return fin;
}
async function crowdNow(coins, t) { // ratio of each coin 15 minutes before t, and the average of every 4 hours of the last 30 days
  const x = {}, sum = {};
  for (let i = 0; i < coins.length; i += 4) await Promise.all(coins.slice(i, i + 4).map(async s => { const v = await C.ratio(s, t - Q); if (v > 0) x[s] = v; let l = []; try { l = await get(`/futures/data/globalLongShortAccountRatio?symbol=${encodeURIComponent(s)}&period=4h&limit=181`); } catch (e) { if (e.status !== 400) throw e; }
    for (const r of Array.isArray(l) ? l : []) { const k = +r.timestamp, z = +r.longShortRatio; if (k < t - Q && z > 0) { const a = (sum[k] ??= [0, 0]); a[0] += Math.log(z); a[1]++; } } }));
  return { x, hist: Object.keys(sum).filter(k => sum[k][1] > coins.length / 2).map(k => sum[k][0] / sum[k][1]) };
}
let done = 0, busy = false;
async function run(redis, io, now = Date.now()) {
  if (process.env.CROWD_SHORT === '0' || busy) return null; busy = true;
  try {
    if ((await redis([['SET', 'cs:lock', '1', 'NX', 'EX', '240']]))[0] !== 'OK') return null;                                            // only one host at a time
    try {
      const fin = await results(redis, io, now), t = Math.floor(now / H4) * H4, out = { fin, sent: [] };
      if (done === t || now - t > LATE || fin.failed) return out; const [step, raw] = await redis([['GET', 'cs:step'], ['GET', 'crowd:big']]); if (step === String(t)) { done = t; return out; }
      const big = parse(raw); if (!big || t - big.day > 48 * H) return out;
      const { x, hist } = await crowdNow(big.l, t), lv = level(x, hist, big.l.length); if (!lv) return out; out.level = lv;
      const open = parse((await redis([['GET', 'cs:open']]))[0]) || [], rank = Object.keys(x).sort((a, b) => x[b] - x[a]), memo = {}, add = [];
      const look = s => memo[s] ??= (async () => { const [k1, o] = await Promise.all([klines(s, '1h', H, 0, t, 300), get(`/fapi/v1/klines?symbol=${encodeURIComponent(s)}&interval=15m&startTime=${t}&limit=1`)]); if (k1.length < 49 || k1[k1.length - 1][0] + H !== t) return null; const a = atr(k1, 24), p = plan(s, t, Array.isArray(o) && o[0] && +o[0][0] === t ? +o[0][1] : k1[k1.length - 1][4], a[a.length - 1]); return p && { p, k1 }; })();
      for (const k of ['A', 'B']) { if (!lv[k]) continue; const mine = open.filter(o => o.k === k); let free = CAP - mine.length;
        for (const s of rank) { if (free <= 0) break; if (mine.some(o => o.sym === s)) continue; const f = await look(s); if (!f) continue; add.push({ p: { ...f.p, k, rank: rank.indexOf(s) + 1, of: rank.length, long: share(x[s]), all: share(lv.ratio) }, k1: f.k1 }); free--; } }
      const save = () => ['SET', 'cs:open', JSON.stringify([...open, ...add.map(h => h.p)])];
      const [first] = await redis([['SET', 'cs:start', '1', 'NX'], save(), ['SET', 'cs:step', String(t)], ['SET', 'cs:level', JSON.stringify({ t, ...lv })]]); done = t;                    // saved before sending: never twice
      if (first === 'OK') await io.deliver(`👥 <b>CROWD SHORT paper test has started</b>\n\nEvery 4 hours it checks how many accounts are long across the 40 biggest coins. When the average is over ${Math.round(share(Math.exp(LEVEL)) * 100)}%, it shorts the coins with the most longs, at most 3 at a time, each finished within 24 hours. You get a pink picture for every trade and its result.\n\nNow: <b>${(share(lv.ratio) * 100).toFixed(1)}%</b> are long. This signal is rare: it can stay quiet for months.\n\nThe bot does not trade these.`, null);
      const show = add.filter(h => h.p.k === 'A'); if (!show.length) return out; const log = await loadLog(redis, 'A');
      for (const h of show) { h.p.msg = await post(io, card(h.p, h.k1.slice(-48), null, log), entryText(h.p, log)); out.sent.push(h.p.sym); } await redis([save()]); return out;
    } finally { await redis([['DEL', 'cs:lock']]).catch(() => {}); }
  } finally { busy = false; }
}
async function report(redis) {
  const [o, l] = await redis([['GET', 'cs:open'], ['GET', 'cs:level']]), log = await loadLog(redis), op = parse(o) || [], lv = parse(l);
  const st = k => { const a = log.filter(x => x.k === k), s = a.reduce((z, x) => z + x.r, 0); return { closed: a.length, won: a.filter(x => x.r > 0).length, totalR: +s.toFixed(1), avgR: a.length ? +(s / a.length).toFixed(3) : null, open: op.filter(p => p.k === k).map(p => p.sym) }; };
  return { crowdNow: lv ? { accountsLong: (share(lv.ratio) * 100).toFixed(1) + '%', ratio: lv.ratio, at: new Date(lv.t).toISOString().slice(0, 16).replace('T', ' ') } : null, needsForAlert: (share(Math.exp(LEVEL)) * 100).toFixed(1) + '%', alerts: st('A'), silentLast30Days: st('B'), goal: GOAL, note: 'paper only, no orders. Shorts of the coins with the most accounts long, 3 open at most, 24 hours at most. alerts = crowd over the fixed level; silentLast30Days = crowd high against its own last 30 days, no messages. R after fees and funding' };
}
module.exports = { h: { chart, tally, HOW, share }, run, level, plan, follow, card, entryText, resultText, report, _reset: () => { done = 0; busy = false; } };
