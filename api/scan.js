Here is the complete, corrected scan.js file.

I have restored the entire file structure, fixed the background image layering so your artwork won't wash out the text, and applied all the logic patches (25x leverage, Stop-Loss zone fix, Time-Stop reporting fix, and API timeouts).

⚠️ IMPORTANT: I have left the BG_IMG variable at the very bottom as 'data:image/jpeg;base64,...'. You must copy and paste your original massive Base64 string from your old file into that spot, otherwise the background image won't show up.

```javascript
// Short-timeframe signal scanner + result tracker for Binance USDT-M perpetual futures (Vercel Function).
// Closed candles only. LONG: close crosses ABOVE SMA20 (and is above SMA50). SHORT: the mirror image.
// Stop = 2x ATR14. TP1/2/3 = 1R/2R/3R. Sends a formatted IMAGE CARD + caption for every entry and every
// outcome (TP1/TP2/TP3/stop hit), found by replaying recent candles - no database needed.
// Env vars: TG_TOKEN, TG_CHAT_ID, CRON_SECRET, DISCORD_WEBHOOK (optional), LEVERAGE (optional, ROI display),
//           PAIRS (optional: unset/ALL = scan the top pairs by volume, or a comma list), TOP_PAIRS, MIN_VOL_USDT (optional)
// SELF-LEARNING: every closed trade is logged to Redis (tl:*). Before each alert the bot checks its own history and skips a side / coin
//   whose rolling R is negative (min 30 trades per side, 8 per coin). Rules reverse automatically when results recover. learn=0 turns it off.
// Stats: add &perCoin=1 (per-coin worst/best, &mintrades=3) and see 'bySide' / 'log' in the JSON.
// Daily report: call /api/scan?interval=15m&report=daily (cron 00:00 UTC); add &dry=1 to preview, &hours=24 to change the window.
// Query params: interval=15m|30m|1h|2h|4h (default 1h), top=<n> (default 100, 0 = every pair), minvol=<24h USDT vol>,
//               pairs=A,B,C, maxalerts=<n, default 5>, maxout=<n, default 5>, lev=<x>, risk=<%>, window=<min>,
//               trend=0, live=0, drift=<%>, dry=1, all=1, test=1,
//               htf=0 (higher-timeframe filter off), htfint=1h|4h|1d (default 1h for 15m, 4h for 1h), vol=0 (volume filter off), volx=<x avg, default 1.5>

const BASE = 'https://fapi.binance.com';
let MIN_STOP_PCT = 0.6;    // Increased to 0.6% to ensure it stays outside the 0.4% entry zone
let MAX_STOP_PCT = 3;      // max stop distance in % of entry (override: &maxstop=<%>, 0 = off)
let TIME_STOP_BARS = 12;   // close a trade that has not reached TP1 after this many candles (15m x 12 = 3h). &timestop=<bars>, 0 = off

// ---- Upstash Redis (REST): remembers which entries were REALLY sent, so results are only posted for those ----
const R_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const R_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const HAS_REDIS = !!(R_URL && R_TOKEN);
const TTL = 14 * 24 * 3600;

// Safe fetch with timeout to prevent worker hangs
const fetchWithTimeout = (url, opts = {}) => {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), 8000);
  return fetch(url, { ...opts, signal: controller.signal }).finally(() => clearTimeout(id));
};

async function redis(cmds) {
  const r = await fetchWithTimeout(R_URL + '/pipeline', {
    method: 'POST', headers: { Authorization: 'Bearer ' + R_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error('redis HTTP ' + r.status);
  return (await r.json()).map(x => x.result);
}

// ---- Self-learning trade log (Redis): one record per closed trade, keyed so repeated scans never double count ----
const TL_TTL = 90 * 24 * 3600;
const MIN_SIDE_TRADES = 30, MIN_COIN_TRADES = 8;
const tradeR = (t) => { // realised R: best target reached (TP1 then stop still counts as a win at that TP), else -1 for stop
  const tp = t.events.filter(e => /^TP\d$/.test(e.type)).map(e => +e.type.slice(2));
  const best = tp.length ? Math.max(...tp) : 0;
  if (best > 0) return best;
  if (t.status === 'SL') return -1;
  if (t.status === 'TS') { const ts = t.events.find(e => e.type === 'TS'); return ts ? ts.r : 0; } // time stop: realised R at exit
  return null;
};
const volBucket = (v) => v >= 5e8 ? 'huge' : v >= 1e8 ? 'large' : v >= 2e7 ? 'mid' : 'small';

async function logClosedTrades(closedTrades, tick) {
  const recs = closedTrades.map(t => {
    const r = tradeR(t); if (r === null) return null;
    const last = t.events[t.events.length - 1];
    return { key: `tl:${t.sym}:${t.closeTime}`, rec: {
      sym: t.sym, side: t.side, t: t.closeTime, r, stopPct: +(t.risk / t.entry * 100).toFixed(2),
      vol: tick[t.sym] ? tick[t.sym].vol : 0, held: last ? last.time - t.closeTime : 0 } };
  }).filter(Boolean);
  if (!recs.length) return 0;
  const res = await redis(recs.map(x => ['SET', x.key, JSON.stringify(x.rec), 'NX', 'EX', TL_TTL]));
  return res.filter(v => v === 'OK').length;
}

async function loadTradeLog() {
  const keys = []; let cursor = '0', guard = 0;
  do {
    const res = await redis([['SCAN', cursor, 'MATCH', 'tl:*', 'COUNT', 1000]]);
    const scanData = res[0];
    if (!scanData || !scanData[1]) break;
    const [c, ks] = scanData;
    cursor = String(c); keys.push(...ks);
  } while (cursor !== '0' && ++guard < 50);
  const out = [];
  for (let i = 0; i < keys.length; i += 500) {
    const vals = await redis(keys.slice(i, i + 500).map(k => ['GET', k]));
    vals.forEach(v => { try { if (v) out.push(JSON.parse(v)); } catch (e) {} });
  }
  return out;
}

function summarise(list) {
  const n = list.length, wins = list.filter(x => x.r > 0).length, totalR = list.reduce((a, x) => a + x.r, 0);
  return { trades: n, wins, winRate: n ? +(wins / n * 100).toFixed(1) : null, totalR: +totalR.toFixed(1), avgR: n ? +(totalR / n).toFixed(2) : null };
}

function buildLearning(log) {
  // 14-day rolling window: allows the bot to unblock coins/sides if the market regime changes
  const cutoff = Date.now() - 14 * 24 * 3600 * 1000;
  const recentLog = log.filter(x => x.t >= cutoff);

  const sides = { LONG: summarise(recentLog.filter(x => x.side === 'LONG')), SHORT: summarise(recentLog.filter(x => x.side === 'SHORT')) };
  const blockSide = {}, blockCoin = {};
  for (const s of ['LONG', 'SHORT']) if (sides[s].trades >= MIN_SIDE_TRADES && sides[s].avgR < 0) blockSide[s] = sides[s];
  
  const bySym = {};
  recentLog.forEach(x => (bySym[x.sym] = bySym[x.sym] || []).push(x));
  const coins = Object.entries(bySym).map(([sym, l]) => ({ sym, ...summarise(l) }));
  coins.forEach(c => { if (c.trades >= MIN_COIN_TRADES && c.avgR < -0.25) blockCoin[c.sym] = c; });
  
  const bucket = {};
  ['small', 'mid', 'large', 'huge'].forEach(b => { bucket[b] = summarise(recentLog.filter(x => volBucket(x.vol) === b)); });
  return { sides, blockSide, blockCoin, coins, bucket };
}

const INTERVAL_MIN = { '5m': 5, '15m': 15, '30m': 30, '1h': 60, '2h': 120, '4h': 240 };
const CONCURRENCY = 20;          
const TIME_BUDGET_MS = 40000;    
const SEND_GAP_MS = 1000;        
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const getJSON = async (url) => {
  const r = await fetchWithTimeout(url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
};

const sma = (a, p, end) => a.slice(end - p + 1, end + 1).reduce((x, y) => x + y, 0) / p;
function atr(h, l, c, p = 14) {
  const tr = [];
  for (let i = 1; i < c.length; i++) tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
  let a = tr.slice(0, p).reduce((x, y) => x + y, 0) / p;
  for (let i = p; i < tr.length; i++) a = (a * (p - 1) + tr[i]) / p;
  return a;
}
const fmt = (x) => x >= 100 ? x.toFixed(2) : x >= 1 ? x.toFixed(4) : x >= 0.01 ? x.toFixed(6) : x.toFixed(8).replace(/0+$/, ''); 
const sgn = (x, d = 2) => (x >= 0 ? '+' : '') + x.toFixed(d);
const fmtVol = (v) => v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(0) + 'K' : String(Math.round(v));
function dur(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return [d ? d + 'd' : '', h ? h + 'h' : '', mm ? mm + 'm' : ''].filter(Boolean).join(' ') || '0m';
}

// ---------------------------------------------------------------- strategy
function signalAt(h, l, c, i, useTrend, v, volX) {
  if (i < 50) return null;
  const smaNow = sma(c, 20, i), smaPrev = sma(c, 20, i - 1);
  let side = null;
  if (c[i - 1] <= smaPrev && c[i] > smaNow) side = 'LONG';
  if (c[i - 1] >= smaPrev && c[i] < smaNow) side = 'SHORT';
  if (!side) return null;
  if (useTrend) {
    const s50 = sma(c, 50, i);
    if ((side === 'LONG' && c[i] < s50) || (side === 'SHORT' && c[i] > s50))
      return { side: null, filtered: `${side} against SMA50 trend` };
  }
  if (v && volX > 0) { 
    const avg = v.slice(i - 20, i).reduce((x, y) => x + y, 0) / 20;
    if (avg > 0 && v[i] < avg * volX) return { side: null, filtered: `${side} on weak volume (${(v[i] / avg).toFixed(1)}x avg, need ${volX}x)` };
  }
  const a = atr(h.slice(0, i + 1), l.slice(0, i + 1), c.slice(0, i + 1));
  const dir = side === 'LONG' ? 1 : -1, entry = c[i];
  let risk = 2 * a;
  
  // HARD FIX: Ensures the stop is mathematically OUTSIDE the 0.4% entry zone (KOUSDT bug fix)
  const minRisk = entry * 0.006; 
  if (risk < minRisk) risk = minRisk;
  
  if (MIN_STOP_PCT > 0 && risk / entry * 100 < MIN_STOP_PCT) risk = entry * MIN_STOP_PCT / 100;
  
  if (MAX_STOP_PCT > 0 && risk / entry * 100 > MAX_STOP_PCT) 
    return { side: null, filtered: `${side} stop too wide (${(risk / entry * 100).toFixed(1)}% away, max ${MAX_STOP_PCT}%)` };
  return {
    side, entry, risk, atr: a,
    zoneLo: entry * 0.998, zoneHi: entry * 1.002,
    stop: entry - dir * risk,
    tp1: entry + dir * risk, tp2: entry + dir * risk * 2, tp3: entry + dir * risk * 3,
  };
}

function buildHtf(raw, label) {
  const k = raw.slice(0, -1);
  if (k.length < 55) return null;
  const c = k.map(x => +x[4]), ct = k.map(x => +x[6]);
  const dirs = c.map((_, i) => i < 49 ? null : (c[i] >= sma(c, 50, i) ? 'LONG' : 'SHORT'));
  return { label: label.toUpperCase(), dirAt(t) {
    let lo = 0, hi = ct.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (ct[m] < t) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans >= 0 ? dirs[ans] : null;
  } };
}

function analyse(sym, raw, useTrend, volX, htf, btc) {
  const k = raw.slice(0, -1); 
  if (k.length < 60) return null;
  const h = k.map(x => +x[2]), l = k.map(x => +x[3]), c = k.map(x => +x[4]), ct = k.map(x => x[6]);
  const ohlc = k.map(x => [+x[1], +x[2], +x[3], +x[4], x[6]]); 
  const vols = k.map(x => +x[5]);
  const n = c.length - 1;
  const trades = [];
  let entry = null, filtered = null;

  for (let i = 50; i <= n; i++) {
    const s = signalAt(h, l, c, i, useTrend, vols, volX);
    if (!s) continue;
    if (s.side === 'LONG' && btc && sym !== 'BTCUSDT') { 
      const bs = btc.dirAt(ct[i]);
      if (bs === 'SHORT') { if (i === n) filtered = `LONG while BTC below ${btc.label} SMA50`; continue; }
    }
    if (s.side && htf) { 
      const hs = htf.dirAt(ct[i]);
      if (hs && hs !== s.side) { if (i === n) filtered = `${s.side} against ${htf.label} trend`; continue; }
    }
    if (!s.side) { if (i === n) filtered = s.filtered; continue; }
    const t = { sym, ...s, idx: i, closeTime: ct[i], events: [], status: 'OPEN' };
    const long = t.side === 'LONG', tps = [t.tp1, t.tp2, t.tp3];
    let tp = 0;
    for (let j = i + 1; j <= n; j++) {
      if (TIME_STOP_BARS > 0 && tp === 0 && j - i > TIME_STOP_BARS) {
        const jj = j - 1, rr = long ? (c[jj] - t.entry) / t.risk : (t.entry - c[jj]) / t.risk;
        t.events.push({ type: 'TS', time: ct[jj], price: c[jj], r: +Math.max(-1, Math.min(1, rr)).toFixed(2), idx: jj });
        t.status = 'TS';
        break;
      }
      if (long ? l[j] <= t.stop : h[j] >= t.stop) {
        t.events.push({ type: 'SL', time: ct[j], price: t.stop, r: -1, idx: j });
        t.status = 'SL';
        break;
      }
      let reached = tp;
      tps.forEach((lv, m) => { if (long ? h[j] >= lv : l[j] <= lv) reached = Math.max(reached, m + 1); });
      if (reached > tp) {
        tp = reached;
        t.events.push({ type: 'TP' + tp, time: ct[j], price: tps[tp - 1], r: tp, idx: j });
        if (tp === 3) { t.status = 'TP3'; break; }
      }
    }
    trades.push(t);
    if (i === n) entry = t;
  }
  return { sym, trades, entry, filtered, ohlc, n };
}

// ---------------------------------------------------------------- image card (satori + resvg-js)
const C = { bg: 'linear-gradient(160deg,#0a0e17 0%,#140b15 100%)', panel: 'rgba(255,255,255,0.055)', green: '#22c55e', red: '#ef4444', mute: '#8b93a7', white: '#f3f5f9', soft: '#cbd5e1' };
const el = (type, style, children) => ({ type, props: { style: { display: 'flex', ...style }, children } });
const node = (type, props) => ({ type, props });

let fontCache;
function loadFonts() {
  if (fontCache !== undefined) return fontCache;
  try {
    const fs = require('fs');
    fontCache = [
      { name: 'Inter', data: fs.readFileSync(require.resolve('@fontsource/inter/files/inter-latin-400-normal.woff')), weight: 400, style: 'normal' },
      { name: 'Inter', data: fs.readFileSync(require.resolve('@fontsource/inter/files/inter-latin-700-normal.woff')), weight: 700, style: 'normal' },
      { name: 'Inter', data: fs.readFileSync(require.resolve('@fontsource/inter/files/inter-latin-800-normal.woff')), weight: 800, style: 'normal' },
    ];
  } catch (e) { fontCache = null; } 
  return fontCache;
}

const BIN_G = '#0ECB81', BIN_R = '#F6465D';
function chartSvg(ohlc, from, to, levels, markIdx, W, H, extra) {
  const axisW = 104, botH = 32, plotW = W - axisW, plotH = H - botH;
  const cs = ohlc.slice(from, to + 1);
  let lo = Math.min(...cs.map(c => c[2]), ...levels.map(v => v.price));
  let hi = Math.max(...cs.map(c => c[1]), ...levels.map(v => v.price));
  const pad = (hi - lo) * 0.12 || hi * 0.01; lo -= pad; hi += pad;
  const y = (v) => +(plotH - (v - lo) / (hi - lo) * plotH).toFixed(1);
  const step = plotW / cs.length, bw = Math.max(6, step * 0.7);
  const xAt = (idx) => +((idx - from) * step + step / 2).toFixed(1);
  const kids = [];
  for (let g = 1; g <= 4; g++) { const gy = +(plotH * g / 5).toFixed(1); kids.push(node('line', { x1: 0, x2: plotW, y1: gy, y2: gy, stroke: 'rgba(132,142,156,0.16)', strokeWidth: 1 })); }
  levels.forEach(v => kids.push(node('line', { x1: 0, x2: plotW, y1: y(v.price), y2: y(v.price), stroke: v.color, strokeWidth: v.bold ? 2.8 : 1.6, strokeDasharray: v.solid ? '0' : '9 7', opacity: v.bold ? 1 : 0.85 })));
  cs.forEach((c, i) => {
    const x = +(i * step + step / 2).toFixed(1), col = c[3] >= c[0] ? BIN_G : BIN_R;
    kids.push(node('line', { x1: x, x2: x, y1: y(c[1]), y2: y(c[2]), stroke: col, strokeWidth: 2.5 }));
    kids.push(node('rect', { x: +(x - bw / 2).toFixed(1), y: y(Math.max(c[0], c[3])), width: +bw.toFixed(1), height: Math.max(2, +Math.abs(y(c[0]) - y(c[3])).toFixed(1)), fill: col }));
  });
  if (extra && extra.path && extra.path.length > 1) { 
    for (let k = 1; k < extra.path.length; k++) {
      const p = extra.path[k - 1], q = extra.path[k];
      kids.push(node('line', { x1: xAt(p.idx), y1: y(p.price), x2: xAt(q.idx), y2: y(q.price), stroke: extra.color, strokeWidth: 4, strokeDasharray: '2 8', strokeLinecap: 'round' }));
    }
  }
  if (markIdx >= from && markIdx <= to)
    kids.push(node('circle', { cx: xAt(markIdx), cy: y(ohlc[markIdx][3]), r: 9, fill: '#ffffff', stroke: '#0a0e17', strokeWidth: 3 }));
  if (extra && extra.exit && extra.exit.idx >= from && extra.exit.idx <= to)
    kids.push(node('circle', { cx: xAt(extra.exit.idx), cy: y(extra.exit.price), r: 12, fill: extra.color, stroke: '#ffffff', strokeWidth: 3.5 }));

  const over = [];
  levels.forEach(v => { 
    const ty = Math.max(0, Math.min(plotH - 40, y(v.price) - 20));
    over.push(el('div', { position: 'absolute', left: plotW + 4, top: Math.round(ty), width: axisW - 4, height: 40, borderRadius: 6, background: v.color, flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }, [
      el('div', { fontSize: 12, fontWeight: 800, color: '#0B0E11', letterSpacing: 1 }, v.name || ''),
      el('div', { fontSize: 16, fontWeight: 700, color: '#0B0E11' }, fmt(v.price)),
    ]));
  });
  ((extra && extra.labels) || []).forEach(L => { 
    if (L.idx < from || L.idx > to) return;
    const w = L.text.length * 13 + 30, h = 34;
    const px = Math.max(4, Math.min(plotW - w - 4, xAt(L.idx) - w / 2));
    const yy = y(L.price), fitsUp = yy - h - 20 >= 2, fitsDown = yy + 20 + h <= plotH - 2;
    let up = L.above; if (up && !fitsUp && fitsDown) up = false; else if (!up && !fitsDown && fitsUp) up = true; 
    const py = Math.max(2, Math.min(plotH - h - 2, up ? yy - h - 20 : yy + 20));
    over.push(el('div', { position: 'absolute', left: Math.round(px), top: Math.round(py), width: w, height: h, borderRadius: 8, background: L.bg, color: L.fg || '#ffffff', fontSize: 19, fontWeight: 800, letterSpacing: 1, alignItems: 'center', justifyContent: 'center' }, L.text));
  });
  const every = Math.max(1, Math.round(cs.length / 5));
  for (let i = from; i <= to; i += every) { 
    const t = ohlc[i][4], cx = xAt(i);
    if (!t || cx - 30 < 0 || cx + 30 > plotW) continue;
    over.push(el('div', { position: 'absolute', left: Math.round(cx - 30), top: plotH + 8, width: 60, justifyContent: 'center', fontSize: 15, color: '#848E9C' }, new Date(t).toISOString().slice(11, 16)));
  }
  return el('div', { position: 'relative', width: W, height: H }, [node('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, children: kids }), ...over]);
}

let BG_ON = true;         
function bgLayers(H) {   
  if (!BG_ON || typeof BG_IMG === 'undefined' || !BG_IMG) return [];
  return [
    { type: 'img', props: { src: BG_IMG, width: 900, height: 782, style: { position: 'absolute', left: 0, top: 0, width: 900, height: 782 } } },
    // RESTORED GRADIENT: This darkens the image so the text/candles are perfectly readable
    el('div', { position: 'absolute', left: 0, top: 0, width: 900, height: H, background: 'linear-gradient(180deg, rgba(8,10,18,0.40) 0%, rgba(8,10,18,0.55) 30%, rgba(10,14,23,0.97) 60%, #0a0e17 100%)' }, ''),
  ];
}

function cardTree(o) {
  const sideCol = o.side === 'LONG' ? C.green : C.red;
  const row = (r) => el('div', {
    height: 60, borderRadius: 10, overflow: 'hidden', alignItems: 'center',
    background: r.hit ? r.color + '2b' : C.panel, border: `2px solid ${r.hit ? r.color : 'transparent'}`,
  }, [
    el('div', { width: 8, height: '100%', background: r.color }),
    el('div', { flex: 1, justifyContent: 'space-between', alignItems: 'center', padding: '0 22px' }, [
      el('div', { alignItems: 'baseline', gap: 12 }, [
        el('div', { fontSize: 26, fontWeight: 800, color: r.color, letterSpacing: 1 }, r.label),
        r.sub ? el('div', { fontSize: 20, color: C.mute }, r.sub) : el('div', {}, ''),
      ]),
      el('div', { fontSize: 30, fontWeight: 700, color: C.white }, r.value),
    ]),
  ]);
  const bottom = o.banner
    ? el('div', { marginTop: 22, flexDirection: 'column', alignItems: 'center', gap: 6, border: `2px solid ${o.banner.color}`, borderRadius: 14, padding: '16px 20px', background: o.banner.color + '1c' }, [
        el('div', { fontSize: 36, fontWeight: 800, color: o.banner.color, letterSpacing: 1 }, o.banner.title),
        el('div', { fontSize: 22, fontWeight: 700, color: C.white }, o.banner.sub),
      ])
    : el('div', { marginTop: 22, justifyContent: 'space-between', fontSize: 20, color: C.mute }, o.footer.map(t => el('div', {}, t)));
  const chartH = o.chartH || 230;
  const H = (o.banner ? 1150 : 1040) + (chartH - 230); 
  return el('div', { width: 900, height: H, background: C.bg, color: C.white, fontFamily: 'Inter', position: 'relative' }, [...(o.bg ? bgLayers(H) : []), el('div', { width: 812, height: H - 80, flexDirection: 'column', margin: '40px 44px', position: 'relative' }, [
    el('div', { justifyContent: 'space-between', alignItems: 'center' }, [
      el('div', { alignItems: 'center', gap: 14 }, [
        el('div', { width: 46, height: 46, borderRadius: 11, background: '#e11d48', alignItems: 'center', justifyContent: 'center', fontSize: 26, fontWeight: 800 }, 'S'),
        el('div', { flexDirection: 'column' }, [
          el('div', { fontSize: 28, fontWeight: 800, letterSpacing: 3 }, 'SIGNALS'),
          el('div', { fontSize: 13, letterSpacing: 7, color: C.mute }, 'BOT'),
        ]),
      ]),
      el('div', { fontSize: 17, color: C.mute, letterSpacing: 2 }, 'BINANCE FUTURES · USDT-M PERP'),
    ]),
    el('div', { fontSize: 84, fontWeight: 800, marginTop: 20, letterSpacing: -1 }, o.sym),
    el('div', { marginTop: 8 }, [
      el('div', { border: `2px solid ${sideCol}`, borderRadius: 12, padding: '8px 22px', fontSize: 23, fontWeight: 700, color: sideCol, letterSpacing: 2 }, o.tag),
    ]),
    el('div', { marginTop: 22, background: 'rgba(11,14,17,0.80)', borderRadius: 14, padding: 12 }, [chartSvg(o.ohlc, o.from, o.to, o.levels, o.mark, 788, chartH, o.extra)]),
    el('div', { flexDirection: 'column', gap: 10, marginTop: 22 }, o.rows.map(row)),
    bottom,
  ])]);
}

let lastImageError = null;
async function renderPng(tree) {
  try {
    const satori = (await import('satori')).default;
    const { Resvg } = await import('@resvg/resvg-js');
    const fonts = loadFonts();
    if (!fonts) throw new Error('fonts not found (is @fontsource/inter installed?)');
    const svg = await satori(tree, { width: 900, height: tree.props.style.height, fonts });
    return Buffer.from(new Resvg(svg, { fitTo: { mode: 'width', value: 900 } }).render().asPng());
  } catch (e) { lastImageError = String(e && e.message || e); return null; }
}

function levelRows(t, hitType) {
  return [
    { label: 'ENTRY', value: `${fmt(t.zoneLo)} - ${fmt(t.zoneHi)}`, color: C.soft },
    { label: 'TP1', sub: '1R', value: fmt(t.tp1), color: C.green, hit: hitType === 'TP1' },
    { label: 'TP2', sub: '2R', value: fmt(t.tp2), color: C.green, hit: hitType === 'TP2' },
    { label: 'TP3', sub: '3R', value: fmt(t.tp3), color: C.green, hit: hitType === 'TP3' },
    { label: 'STOP', value: fmt(t.stop), color: C.red, hit: hitType === 'SL' },
  ];
}
function levelLines(t, hitType) {
  return [
    { name: 'ENTRY', price: t.entry, color: '#e2e8f0' },
    { name: 'TP1', price: t.tp1, color: C.green, bold: hitType === 'TP1' }, { name: 'TP2', price: t.tp2, color: C.green, bold: hitType === 'TP2' },
    { name: 'TP3', price: t.tp3, color: C.green, bold: hitType === 'TP3' }, { name: 'STOP', price: t.stop, color: C.red, bold: hitType === 'SL' },
  ];
}

// ---------------------------------------------------------------- messages
function entryCard(x, ohlc, n, interval, useTrend) {
  const stopPct = x.risk / x.entry * 100;
  const maxLev = Math.max(1, Math.min(25, Math.floor(25 / stopPct))); // 25x Leverage cap
  const marginRisk = Math.min(25, (stopPct * maxLev)).toFixed(1);
  
  const tree = cardTree({
    sym: x.sym, side: x.side, tag: `${x.side} • ${interval.toUpperCase()} • SMA20 CROSS${useTrend ? ' + SMA50' : ''} + HTF`,
    rows: levelRows(x), ohlc, from: Math.max(0, n - 28), to: n, levels: levelLines(x), mark: x.idx, bg: true, chartH: 400,
    extra: { color: C.green, labels: [{ idx: x.idx, price: x.entry, text: x.side + ' ENTRY', bg: '#EAECEF', fg: '#0B0E11', above: x.side !== 'LONG' }] },
    footer: [`STOP ${stopPct.toFixed(1)}% AWAY`, `MAX ~${maxLev}X LEVERAGE`, `24H VOL $${fmtVol(x.vol || 0)}`],
  });
  const caption =
`🚨 <b>${x.side} — ${x.sym}</b> · ${interval.toUpperCase()}

<b>Entry:</b> <code>${fmt(x.zoneLo)} - ${fmt(x.zoneHi)}</code>
<b>Now:</b> <code>${x.live ? fmt(x.live) : 'n/a'}</code>
<b>TP1:</b> <code>${fmt(x.tp1)}</code> (1R)
<b>TP2:</b> <code>${fmt(x.tp2)}</code> (2R)
<b>TP3:</b> <code>${fmt(x.tp3)}</code> (3R)
<b>Stop Loss:</b> <code>${fmt(x.stop)}</code> (${stopPct.toFixed(1)}% away)
<b>Max leverage:</b> ~${maxLev}x (stop ≈ ${marginRisk}% of margin)
<b>24H Vol:</b> $${fmtVol(x.vol || 0)}

<b>Setup:</b> ${interval} close crossed ${x.side === 'LONG' ? 'above' : 'below'} SMA20${useTrend ? ', SMA50 trend confirmed' : ''}; stop = 2x ATR14, min ${MIN_STOP_PCT}% away
<i>Candle closed ${new Date(x.closeTime).toISOString().slice(11, 16)} UTC. Not financial advice.</i>`;
  return { tree, caption };
}

function outcomeCard(t, e, ohlc, n, interval, lev, useTrend) {
  const dir = t.side === 'LONG' ? 1 : -1;
  const move = dir * (e.price - t.entry) / t.entry * 100;
  const stopPct = t.risk / t.entry * 100;
  const win = e.type.startsWith('TP') || (e.type === 'TS' && e.r > 0);
  const title = e.type === 'TS' ? 'TIME STOP' : e.type === 'SL' ? 'STOP LOSS HIT' : e.type === 'TP3' ? 'FINAL TP3 HIT' : `${e.type} HIT`;
  const head = e.type === 'TS' ? '⏱️ TIME STOP — closed, no TP1 in time' : e.type === 'SL' ? '🛑 STOP LOSS HIT' : e.type === 'TP3' ? '🎯 TP3 FINAL TARGET HIT' : `✅ ${e.type} HIT`;
  const held = dur(e.time - t.closeTime);
  const end = Math.min(n, e.idx + 3);
  const start = Math.max(0, Math.min(end - 1, t.idx - 14, end - 45)); 
  const exitText = e.type === 'SL' ? 'STOP LOSS' : e.type === 'TS' ? 'TIME STOP' : e.type + ' HIT', upExit = e.price >= t.entry;
  const tree = cardTree({
    sym: t.sym, side: t.side, tag: `${t.side} • ${interval.toUpperCase()} • ${lev}X`,
    rows: levelRows(t, e.type), ohlc, from: start, to: end, levels: levelLines(t, e.type), mark: t.idx, chartH: 440,
    extra: { color: win ? BIN_G : BIN_R, exit: { idx: e.idx, price: e.price }, labels: [
      { idx: e.idx, price: e.price, text: exitText, bg: win ? BIN_G : BIN_R, above: upExit },
      { idx: t.idx, price: t.entry, text: 'ENTRY', bg: '#EAECEF', fg: '#0B0E11', above: !upExit },
    ], path: t.idx >= start ? [{ idx: t.idx, price: t.entry }, { idx: e.idx, price: e.price }] : null },
    banner: { color: win ? C.green : C.red, title, sub: `MOVE ${sgn(move)}% • ${lev}X ROI ${sgn(move * lev)}% • ${sgn(e.r)}R • ${held}` },
  });
  let caption =
`${head} — <b>${t.sym} ${t.side}</b>

<b>Entry:</b> <code>${fmt(t.entry)}</code>
<b>${e.type === 'SL' ? 'Stop' : e.type === 'TS' ? 'Exit' : e.type}:</b> <code>${fmt(e.price)}</code>
<b>Price Move:</b> ${sgn(move)}%
<b>${lev}x ROI:</b> ${sgn(move * lev)}%
<b>R Multiple:</b> ${sgn(e.r)}R
<b>Time Held:</b> ${held}
<b>SETUP:</b> ${interval.toUpperCase()} SMA20 cross${useTrend ? ' + SMA50 trend' : ''}`;
  if (e.type !== 'SL' && e.type !== 'TS' && e.type !== 'TP3') caption += '\n\n<i>Trade still open, stop unchanged.</i>';
  if (stopPct * lev >= 100) caption += `\n\n⚠️ At ${lev}x the ${stopPct.toFixed(1)}% stop is beyond liquidation: a real trade would have been liquidated first.`;
  caption += '\n\n<i>Theoretical: entry at candle close, no fees/slippage; stop counted first if a candle touches both.</i>';
  return { tree, caption };
}

// ---------------------------------------------------------------- daily report card
function reportCard(rep, dateLabel) {
  const W = 900;
  const groups = [
    { key: 'TP3', label: 'TP3 HIT', color: C.green, items: rep.tp3 },
    { key: 'TP2', label: 'TP2 HIT', color: C.green, items: rep.tp2 },
    { key: 'TP1', label: 'TP1 HIT', color: '#86efac', items: rep.tp1 },
    { key: 'SL', label: 'STOP LOSS', color: C.red, items: rep.sl },
  ].filter(g => g.items.length);
  const chip = (t, color) => el('div', { padding: '8px 16px', borderRadius: 10, background: color + '22', border: `2px solid ${color}`, fontSize: 22, fontWeight: 700, color: C.white }, t.sym.replace('USDT', '') + (t.side === 'LONG' ? ' L' : ' S'));
  const groupBlock = (g) => {
    const shown = g.items.slice(0, 18);
    const more = g.items.length - shown.length;
    return el('div', { flexDirection: 'column', marginTop: 18, background: C.panel, borderRadius: 14, padding: '16px 20px', borderLeft: `8px solid ${g.color}` }, [
      el('div', { justifyContent: 'space-between', alignItems: 'center' }, [
        el('div', { fontSize: 26, fontWeight: 800, color: g.color, letterSpacing: 1 }, g.label),
        el('div', { fontSize: 24, fontWeight: 700, color: C.white }, String(g.items.length)),
      ]),
      el('div', { flexWrap: 'wrap', gap: 10, marginTop: 12 }, shown.map(t => chip(t, g.color)).concat(more > 0 ? [el('div', { fontSize: 20, color: C.mute, alignItems: 'center' }, `+${more} more`)] : [])),
    ]);
  };
  const rows = groups.reduce((a, g) => a + Math.ceil(Math.min(g.items.length, 18) / 6), 0);
  const H = 640 + groups.length * 110 + rows * 52;
  const good = rep.totalR >= 0;
  const stat = (label, value, color) => el('div', { flex: 1, flexDirection: 'column', alignItems: 'center', background: C.panel, borderRadius: 14, padding: '16px 8px' }, [
    el('div', { fontSize: 18, color: C.mute, letterSpacing: 2 }, label),
    el('div', { fontSize: 40, fontWeight: 800, color: color || C.white, marginTop: 6 }, value),
  ]);
  return el('div', { width: W, height: H, background: C.bg, color: C.white, fontFamily: 'Inter' }, [el('div', { width: 812, height: H - 80, flexDirection: 'column', margin: '40px 44px' }, [
    el('div', { justifyContent: 'space-between', alignItems: 'center' }, [
      el('div', { alignItems: 'center', gap: 14 }, [
        el('div', { width: 46, height: 46, borderRadius: 11, background: '#e11d48', alignItems: 'center', justifyContent: 'center', fontSize: 26, fontWeight: 800 }, 'S'),
        el('div', { flexDirection: 'column' }, [
          el('div', { fontSize: 28, fontWeight: 800, letterSpacing: 3 }, 'SIGNALS'),
          el('div', { fontSize: 13, letterSpacing: 7, color: C.mute }, 'BOT'),
        ]),
      ]),
      el('div', { fontSize: 17, color: C.mute, letterSpacing: 2 }, 'BINANCE FUTURES · USDT-M PERP'),
    ]),
    el('div', { fontSize: 64, fontWeight: 800, marginTop: 22, letterSpacing: -1 }, 'DAILY REPORT'),
    el('div', { fontSize: 24, color: C.mute, marginTop: 4, letterSpacing: 2 }, `${dateLabel} · ${rep.interval.toUpperCase()} SIGNALS`),
    el('div', { gap: 12, marginTop: 24 }, [
      stat('POSTED', String(rep.total)),
      stat('WINS', String(rep.wins), C.green),
      stat('LOSSES', String(rep.losses), C.red),
      stat('OPEN', String(rep.open), C.soft),
    ]),
    el('div', { gap: 12, marginTop: 12 }, [
      stat('WIN : LOSS', `${rep.wins} : ${rep.losses}`, good ? C.green : C.red),
      stat('WIN RATE', rep.winRate, good ? C.green : C.red),
      stat('TOTAL R', (rep.totalR >= 0 ? '+' : '') + rep.totalR + 'R', good ? C.green : C.red),
    ]),
    ...groups.map(groupBlock),
    el('div', { marginTop: 22, justifyContent: 'center', fontSize: 18, color: C.mute }, 'Theoretical: entry at candle close, no fees/slippage. TP1 then stop counts as a win.'),
  ])]);
}

function buildReport(trades, interval) {
  const rep = { interval, tp1: [], tp2: [], tp3: [], sl: [], openList: [] };
  for (const t of trades) {
    const tpEv = t.events.filter(e => /^TP\d$/.test(e.type));
    const best = tpEv.length ? Math.max(...tpEv.map(e => +e.type.slice(2))) : 0;
    if (best === 3) rep.tp3.push(t);
    else if (best === 2) rep.tp2.push(t);
    else if (best === 1) rep.tp1.push(t);
    else if (t.status === 'SL') rep.sl.push(t);
    else if (t.status === 'TS') {
      const ts = t.events.find(e => e.type === 'TS');
      if (ts && ts.r > 0) rep.tp1.push(t); // Profitable time-stops count as a win
      else rep.sl.push(t); // Losing time-stops count as a loss
    } else rep.openList.push(t);
  }
  rep.total = trades.length;
  rep.wins = rep.tp1.length + rep.tp2.length + rep.tp3.length;
  rep.losses = rep.sl.length;
  rep.open = rep.openList.length;
  rep.winRate = rep.wins + rep.losses ? (rep.wins / (rep.wins + rep.losses) * 100).toFixed(0) + '%' : 'n/a';
  
  // Accurate R calculation including partial time-stop profits
  rep.totalR = [...rep.tp1, ...rep.tp2, ...rep.tp3, ...rep.sl].reduce((sum, t) => sum + (tradeR(t) || 0), 0);
  rep.totalR = +rep.totalR.toFixed(1);
  return rep;
}

function reportCaption(rep, dateLabel) {
  const list = (a) => a.map(t => t.sym.replace('USDT', '')).join(', ') || '-';
  return `📊 <b>DAILY REPORT — ${dateLabel}</b> (${rep.interval})

<b>Posted:</b> ${rep.total}  |  <b>Win : Loss</b> ${rep.wins} : ${rep.losses}  |  <b>Win rate:</b> ${rep.winRate}
<b>Total:</b> ${rep.totalR >= 0 ? '+' : ''}${rep.totalR}R  |  <b>Still open:</b> ${rep.open}

🎯 <b>TP3 (${rep.tp3.length}):</b> ${list(rep.tp3)}
✅ <b>TP2 (${rep.tp2.length}):</b> ${list(rep.tp2)}
✅ <b>TP1/TS (${rep.tp1.length}):</b> ${list(rep.tp1)}
🛑 <b>Stop loss (${rep.sl.length}):</b> ${list(rep.sl)}

<i>Theoretical results, no fees/slippage. TP1 then stop counts as a win.</i>`;
}

// ---------------------------------------------------------------- delivery
const toMd = (s) => s.replace(/<b>(.*?)<\/b>/g, '**$1**').replace(/<[^>]+>/g, '');
async function deliver(caption, png, replyTo) {
  const out = [];
  const { TG_TOKEN, TG_CHAT_ID, DISCORD_WEBHOOK } = process.env;
  const hasTg = !!(TG_TOKEN && TG_CHAT_ID);
  const hasDc = !!DISCORD_WEBHOOK;
  
  let tgOk = true, dcOk = true, msgId = null;

  if (hasTg) {
    const call = (usePhoto) => {
      if (usePhoto) {
        const fd = new FormData();
        fd.append('chat_id', TG_CHAT_ID); fd.append('caption', caption); fd.append('parse_mode', 'HTML');
        if (replyTo) { fd.append('reply_to_message_id', String(replyTo)); fd.append('allow_sending_without_reply', 'true'); }
        fd.append('photo', new Blob([png], { type: 'image/png' }), 'signal.png');
        return fetchWithTimeout(`https://api.telegram.org/bot${TG_TOKEN}/sendPhoto`, { method: 'POST', body: fd });
      }
      return fetchWithTimeout(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: TG_CHAT_ID, text: caption, parse_mode: 'HTML', ...(replyTo ? { reply_to_message_id: +replyTo, allow_sending_without_reply: true } : {}) }),
      });
    };
    let r = await call(!!png);
    if (r.status === 429) { 
      let wait = 3;
      try { wait = Math.min(15, (await r.json()).parameters.retry_after || 3); } catch (e) {}
      await sleep(wait * 1000);
      r = await call(!!png);
    }
    if (!r.ok && png) r = await call(false); 
    try { msgId = (await r.clone().json()).result.message_id; } catch (e) {}
    tgOk = r.ok;
    out.push('telegram:' + r.status);
  }

  if (hasDc) {
    let r;
    if (png) {
      const fd = new FormData();
      fd.append('payload_json', JSON.stringify({ content: toMd(caption).slice(0, 1900) }));
      fd.append('files[0]', new Blob([png], { type: 'image/png' }), 'signal.png');
      r = await fetchWithTimeout(DISCORD_WEBHOOK, { method: 'POST', body: fd });
    } else {
      r = await fetchWithTimeout(DISCORD_WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: toMd(caption).slice(0, 1900) }) });
    }
    dcOk = r.ok;
    out.push('discord:' + r.status);
  }

  return { via: out, ok: (hasTg ? tgOk : true) && (hasDc ? dcOk : true), msgId };
}

// ---------------------------------------------------------------- handler
module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(500).json({ error: 'Set CRON_SECRET in Vercel env vars' });
  const q = req.query || {};
  let redisErr = null;
  if (!(req.headers.authorization === `Bearer ${secret}` || q.key === secret))
    return res.status(401).json({ error: 'unauthorized' });

  if (q.test === '1') return res.status(200).json({ test: (await deliver('✅ Signal scanner connected.', null)).via, redis: HAS_REDIS });

  const interval = q.interval || process.env.SCAN_INTERVAL || '1h';
  const barMin = INTERVAL_MIN[interval];
  if (!barMin) return res.status(400).json({ error: 'interval must be one of ' + Object.keys(INTERVAL_MIN).join(', ') });

  const parseIntSafe = (val, def) => { const p = parseInt(val, 10); return isNaN(p) ? def : p; };
  const parseFloatSafe = (val, def) => { const p = parseFloat(val); return isNaN(p) ? def : p; };

  const windowMin = parseFloatSafe(q.window, parseFloatSafe(process.env.SCAN_WINDOW_MIN, Math.min(10, barMin - 1)));
  const risk = parseFloatSafe(q.risk, parseFloatSafe(process.env.RISK_PCT, 1));
  
  // DEFAULT LEVERAGE IS 25X
  const lev = parseFloatSafe(q.lev, parseFloatSafe(process.env.LEVERAGE, 25)); 
  
  const dry = q.dry === '1';
  const useTrend = q.trend !== '0';
  const useLive = q.live !== '0';
  const maxDrift = parseFloatSafe(q.drift, 0.5);
  const top = q.top !== undefined ? parseIntSafe(q.top, 100) : parseIntSafe(process.env.TOP_PAIRS, 100);
  const maxAlerts = parseIntSafe(q.maxalerts, 20);
  const maxOut = parseIntSafe(q.maxout, 10);
  const volX = q.vol === '0' ? 0 : parseFloatSafe(q.volx, 1.5);
  const useHtf = q.htf !== '0';
  const useBtc = q.btc !== '0'; 
  MIN_STOP_PCT = q.minstop !== undefined ? parseFloatSafe(q.minstop, MIN_STOP_PCT) : MIN_STOP_PCT;
  BG_ON = q.bgimg !== undefined ? q.bgimg !== '0' : BG_ON;
  MAX_STOP_PCT = q.maxstop !== undefined ? parseFloatSafe(q.maxstop, MAX_STOP_PCT) : MAX_STOP_PCT;
  TIME_STOP_BARS = q.timestop !== undefined ? parseIntSafe(q.timestop, TIME_STOP_BARS) : TIME_STOP_BARS;
  const HTF_MAP = { '5m': '15m', '15m': '1h', '30m': '1h', '1h': '4h', '2h': '4h', '4h': '1d' };
  const htfInt = q.htfint || HTF_MAP[interval];

  // ---------- pair list ----------
  const envPairs = (q.pairs || process.env.PAIRS || '').trim().toUpperCase();
  const explicit = !!envPairs && envPairs !== 'ALL';
  let pairs;
  try {
    if (explicit) pairs = envPairs.split(',').map(x => x.trim()).filter(Boolean);
    else {
      const info = await getJSON(`${BASE}/fapi/v1/exchangeInfo`);
      pairs = info.symbols.filter(x => x.contractType === 'PERPETUAL' && x.status === 'TRADING' && x.quoteAsset === 'USDT').map(x => x.symbol);
    }
  } catch (e) {
    return res.status(502).json({ error: 'Could not load Binance futures symbols: ' + e.message + (/451|403/.test(e.message) ? ' (Binance blocks some regions, set a non-US Vercel function region)' : '') });
  }
  const tick = {}; 
  try { (await getJSON(`${BASE}/fapi/v1/ticker/24hr`)).forEach(t => { tick[t.symbol] = { price: +t.lastPrice, vol: +t.quoteVolume }; }); } catch (e) {}
  const haveTick = Object.keys(tick).length > 0;
  const minVol = parseFloatSafe(q.minvol, parseFloatSafe(process.env.MIN_VOL_USDT, 2000000)); 
  if (minVol && haveTick) pairs = pairs.filter(x => (tick[x] ? tick[x].vol : 0) >= minVol);
  const listed = pairs.length;
  if (!explicit && top > 0 && haveTick) pairs = pairs.sort((a, b) => (tick[b] ? tick[b].vol : 0) - (tick[a] ? tick[a].vol : 0)).slice(0, top);

  let btcTrend = null;
  if (useBtc && htfInt) {
    try { const rb = await fetchWithTimeout(`${BASE}/fapi/v1/klines?symbol=BTCUSDT&interval=${htfInt}&limit=200`); if (rb.ok) btcTrend = buildHtf(await rb.json(), htfInt); } catch (e) {}
  }

  // ---------- fetch + analyse with limited concurrency ----------
  const deadline = Date.now() + TIME_BUDGET_MS;
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < pairs.length) {
      const sym = pairs[next++];
      if (Date.now() > deadline) { results.push({ sym, timedOut: true }); continue; }
      try {
        const r = await fetchWithTimeout(`${BASE}/fapi/v1/klines?symbol=${sym}&interval=${interval}&limit=499`); 
        if (!r.ok) { results.push({ sym, error: 'HTTP ' + r.status }); continue; }
        let htf = null;
        if (useHtf && htfInt) {
          try {
            const rh = await fetchWithTimeout(`${BASE}/fapi/v1/klines?symbol=${sym}&interval=${htfInt}&limit=200`);
            if (rh.ok) htf = buildHtf(await rh.json(), htfInt);
          } catch (e) {}
        }
        results.push(analyse(sym, await r.json(), useTrend, volX, htf, btcTrend) || { sym, short: true });
      } catch (e) { results.push({ sym, error: String(e.message || e) }); }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const ok = results.filter(x => x.trades);
  const errors = results.filter(x => x.error);
  const timedOut = results.filter(x => x.timedOut).length;
  const tooNew = results.filter(x => x.short).length;
  const now = Date.now();
  const all = q.all === '1';

  // ---------- self-learning ----------
  const useLearn = q.learn !== '0';
  let learning = null, logged = 0, logSize = 0;
  if (HAS_REDIS && !dry) {
    try { logged = await logClosedTrades(ok.flatMap(x => x.trades).filter(t => t.status !== 'OPEN' || t.events.some(e => /^TP\d$/.test(e.type))), tick); } catch (e) { redisErr = String(e.message || e); }
  }
  if (HAS_REDIS) {
    try { const log = await loadTradeLog(); logSize = log.length; learning = buildLearning(log); } catch (e) { redisErr = String(e.message || e); }
  }

  // ---------- new entries ----------
  const skipped = ok.filter(x => x.filtered).map(x => `${x.sym}: ${x.filtered}`);
  const byRes = new Map(ok.map(x => [x.sym, x]));
  const fresh = ok.map(x => x.entry).filter(e => e && (all || now - e.closeTime < windowMin * 60000));
  for (const x of fresh) {
    const t = tick[x.sym];
    x.vol = t ? t.vol : 0;
    x.live = t ? t.price : null;
    x.drift = useLive && x.live ? Math.abs(x.live - x.entry) / x.entry * 100 : 0;
  }
  let alerts = fresh.filter(x => !useLive || x.drift <= maxDrift);
  fresh.filter(x => !alerts.includes(x)).forEach(x => skipped.push(`${x.sym}: price moved ${x.drift.toFixed(2)}% from entry`));
  if (useLearn && learning) { 
    const keep = [];
    for (const x of alerts) {
      if (learning.blockSide[x.side]) { const s = learning.blockSide[x.side]; skipped.push(`${x.sym}: ${x.side} paused by learning (${s.trades} trades, avg ${s.avgR}R)`); continue; }
      if (learning.blockCoin[x.sym]) { const c = learning.blockCoin[x.sym]; skipped.push(`${x.sym}: coin paused by learning (${c.trades} trades, avg ${c.avgR}R)`); continue; }
      keep.push(x);
    }
    alerts = keep;
  }
  alerts.sort((a, b) => b.vol - a.vol); 
  if (HAS_REDIS && !dry && alerts.length) {
    try {
      const vals = await redis(alerts.map(x => ['GET', `e:${x.sym}:${x.closeTime}`]));
      const keep = [];
      alerts.forEach((x, i) => { if (vals[i]) skipped.push(`${x.sym}: setup already sent`); else keep.push(x); });
      alerts = keep;
    } catch (e) { redisErr = String(e.message || e); }
  }
  const notSent = alerts.slice(maxAlerts).map(x => `${x.sym} ${x.side}`);
  alerts = alerts.slice(0, maxAlerts);

  // ---------- outcomes of earlier signals ----------
  const forceAny = q.outcomes === 'any'; 
  const trades = ok.flatMap(x => x.trades);
  const catchupMin = parseFloatSafe(q.catchup, 360);
  let outcomes = [];
  if (HAS_REDIS) {
    const cand = [];
    for (const t of trades) for (const e of t.events) if (all || now - e.time < catchupMin * 60000) cand.push({ t, e });
    const keys = [...new Set(cand.map(c => `e:${c.t.sym}:${c.t.closeTime}`))];
    const sentEntry = {};
    try {
      if (keys.length) (await redis(keys.map(k => ['GET', k]))).forEach((v, i) => { sentEntry[keys[i]] = v; });
    } catch (e) { redisErr = String(e.message || e); }
    for (const c of cand) {
      const v = sentEntry[`e:${c.t.sym}:${c.t.closeTime}`];
      if (v && v !== 'pending') outcomes.push({ ...c, replyTo: /^\d+$/.test(v) ? v : null });
    }
    outcomes.sort((a, b) => a.e.time - b.e.time); 
  } else if (forceAny) {
    for (const t of trades) {
      const evs = all ? t.events : t.events.filter(e => now - e.time < windowMin * 60000);
      if (evs.length) outcomes.push({ t, e: evs[evs.length - 1], replyTo: null });
    }
    outcomes.sort((a, b) => b.e.time - a.e.time);
  }
  const outAlerts = outcomes;

  // ---------- backtest stats ----------
  const closed = ok.flatMap(x => x.trades).filter(t => t.status !== 'OPEN' || t.events.some(e => /^TP\d$/.test(e.type)));
  const scored = (list) => {
    const rs = list.map(tradeR).filter(r => r !== null);
    const w = rs.filter(r => r > 0).length, tot = rs.reduce((a, b) => a + b, 0);
    return { closed: rs.length, wins: w, losses: rs.length - w, winRate: rs.length ? +(w / rs.length * 100).toFixed(1) + '%' : 'n/a', totalR: +tot.toFixed(1), avgR: rs.length ? +(tot / rs.length).toFixed(2) : null,
      tp3: list.filter(t => tradeR(t) === 3).length };
  };
  const stats = { candlesPerPair: 499, ...scored(closed), open: ok.flatMap(x => x.trades).filter(t => t.status === 'OPEN' && !t.events.length).length };
  stats.long = scored(closed.filter(t => t.side === 'LONG'));
  stats.short = scored(closed.filter(t => t.side === 'SHORT'));

  // ---------- per-coin breakdown ----------
  let perCoin = null;
  if (q.perCoin === '1' || q.percoin === '1') {
    const minT = parseIntSafe(q.mintrades, 3);
    const rank = (list) => {
      const by = {};
      list.forEach(t => { const r = tradeR(t); if (r === null) return; (by[t.sym] = by[t.sym] || []).push(r); });
      const rows = Object.entries(by).filter(([, l]) => l.length >= minT).map(([sym, l]) => {
        const tot = l.reduce((a, b) => a + b, 0);
        return { sym, trades: l.length, wins: l.filter(r => r > 0).length, totalR: +tot.toFixed(1), avgR: +(tot / l.length).toFixed(2) };
      }).sort((a, b) => a.totalR - b.totalR);
      return { coins: rows.length, worst10: rows.slice(0, 10), best10: rows.slice(-10).reverse() };
    };
    perCoin = { mintrades: minT, ...rank(closed), shorts: rank(closed.filter(t => t.side === 'SHORT')), longs: rank(closed.filter(t => t.side === 'LONG')) };
  }

  // ---------- daily report ----------
  if (q.report === 'daily') {
    if (!HAS_REDIS) return res.status(200).json({ error: 'daily report needs Upstash Redis (to know which entries were posted)' });
    const hours = parseFloatSafe(q.hours, 24);
    const cutoff = now - hours * 3600000;
    const cands = trades.filter(t => t.closeTime >= cutoff);
    let posted = [];
    try {
      const keys = cands.map(t => `e:${t.sym}:${t.closeTime}`);
      const vals = keys.length ? await redis(keys.map(k => ['GET', k])) : [];
      posted = cands.filter((t, i) => vals[i] && vals[i] !== 'pending');
    } catch (e) { return res.status(200).json({ error: 'redis: ' + String(e.message || e) }); }
    const rep = buildReport(posted, interval);
    const dateLabel = new Date(now - 3600000).toISOString().slice(0, 10);
    if (!dry && posted.length) {
      const d = await deliver(reportCaption(rep, dateLabel), await renderPng(reportCard(rep, dateLabel)));
      return res.status(200).json({ report: 'sent', via: d.via, total: rep.total, wins: rep.wins, losses: rep.losses, open: rep.open, totalR: rep.totalR, imageError: lastImageError });
    }
    return res.status(200).json({ report: dry ? 'dry run (not sent)' : 'nothing posted in window', total: rep.total, wins: rep.wins, losses: rep.losses, open: rep.open, totalR: rep.totalR, tp3: rep.tp3.map(t => t.sym), tp2: rep.tp2.map(t => t.sym), tp1: rep.tp1.map(t => t.sym), sl: rep.sl.map(t => t.sym) });
  }

  // ---------- send ----------
  const sent = [];
  if (!dry) {
    for (const x of alerts) {
      const r = byRes.get(x.sym);
      const { tree, caption } = entryCard(x, r.ohlc, r.n, interval, useTrend);
      if (HAS_REDIS) { 
        const key = `e:${x.sym}:${x.closeTime}`;
        let got;
        try { got = (await redis([['SET', key, 'pending', 'NX', 'EX', TTL]]))[0]; } catch (e) { redisErr = String(e.message || e); continue; }
        if (got !== 'OK') { skipped.push(`${x.sym}: setup already sent`); continue; }
        const d = await deliver(caption, await renderPng(tree));
        try { await redis([d.ok ? ['SET', key, String(d.msgId || '1'), 'EX', TTL] : ['DEL', key]]); } catch (e) {}
        sent.push({ sym: x.sym, type: 'entry', via: d.via });
      } else {
        sent.push({ sym: x.sym, type: 'entry', via: (await deliver(caption, await renderPng(tree))).via });
      }
      await sleep(SEND_GAP_MS);
    }
    let nOut = 0;
    for (const { t, e, replyTo } of outAlerts) {
      if (nOut >= maxOut) break;
      const r = byRes.get(t.sym);
      if (HAS_REDIS) { 
        const key = `o:${t.sym}:${t.closeTime}:${e.type}`;
        let got;
        try { got = (await redis([['SET', key, '1', 'NX', 'EX', TTL]]))[0]; } catch (er) { redisErr = String(er.message || er); continue; }
        if (got !== 'OK') continue;
        nOut++;
        const { tree, caption } = outcomeCard(t, e, r.ohlc, r.n, interval, lev, useTrend);
        const d = await deliver(caption, await renderPng(tree), replyTo);
        if (!d.ok) { try { await redis([['DEL', key]]); } catch (er) {} }
        sent.push({ sym: t.sym, type: e.type, via: d.via });
      } else {
        nOut++;
        const { tree, caption } = outcomeCard(t, e, r.ohlc, r.n, interval, lev, useTrend);
        sent.push({ sym: t.sym, type: e.type, via: (await deliver(caption, await renderPng(tree))).via });
      }
      await sleep(SEND_GAP_MS);
    }
  }

  res.status(200).json({
    interval, windowMin, scanned: ok.length, listed, top: explicit ? 'custom list' : top, tooNew, timedOut,
    signals: alerts.map(x => `${x.sym} ${x.side}`),
    outcomes: sent.filter(x => x.type !== 'entry').map(x => `${x.sym} ${x.type}`),
    dedupe: HAS_REDIS ? 'redis' : 'OFF - add Upstash Redis; results disabled', redisErr,
    btcFilter: useBtc ? (btcTrend ? 'on' : 'on but BTC data failed to load') : 'off', skipped, notSent, stats, perCoin,
    learning: learning ? { enabled: useLearn, logged, logSize, minSide: MIN_SIDE_TRADES, minCoin: MIN_COIN_TRADES, bySide: learning.sides, pausedSides: Object.keys(learning.blockSide), pausedCoins: Object.keys(learning.blockCoin), byVolume: learning.bucket } : null,
    sent, imageError: lastImageError,
    errors: errors.slice(0, 20), errorCount: errors.length,
  });
};

module.exports.__test = { cardTree, entryCard, outcomeCard, renderPng, analyse };

// IMPORTANT: Paste your original massive base64 string here. 
// The gradient overlay above is fixed, so it will look perfect once you put your image back.
const BG_IMG = 'data:image/jpeg;base64,...'; 
```
