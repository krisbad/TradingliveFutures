// Short-timeframe signal scanner + result tracker for Binance USDT-M perpetual futures (Vercel Function).
const BASE = 'https://fapi.binance.com';
let MIN_STOP_PCT = 0.6;    
let MAX_STOP_PCT = 3;      
let TIME_STOP_BARS = 12;   

// Entry cards use the bird background (BG_IMG at the bottom). TP/stop cards stay plain.
// Add ?bgimg=0 to the URL to disable it if rendering ever fails.
let BG_ON = true;          

const R_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const R_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const HAS_REDIS = !!(R_URL && R_TOKEN);
const TTL = 14 * 24 * 3600;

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

const TL_TTL = 90 * 24 * 3600;
const MIN_SIDE_TRADES = 30, MIN_COIN_TRADES = 8;
const tradeR = (t) => {
  const tp = t.events.filter(e => /^TP\d$/.test(e.type)).map(e => +e.type.slice(2));
  const best = tp.length ? Math.max(...tp) : 0;
  if (best > 0) return best;
  if (t.status === 'SL') return -1;
  if (t.status === 'TS') { const ts = t.events.find(e => e.type === 'TS'); return ts ? ts.r : 0; }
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
  const h = k.map(x => +x[2]), l = k.map(x => +x[3]), c = k.map(x => +x[4]), ct = k.map(x => +x[6]);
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

function bgLayers(H) {   
  if (!BG_ON || typeof BG_IMG === 'undefined' || !BG_IMG) return [];
  return [
    { type: 'img', props: { src: BG_IMG, width: 900, height: 782, style: { position: 'absolute', left: 0, top: 0, width: 900, height: 782 } } },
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
    if (!fonts) throw new Error('fonts not found');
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

function entryCard(x, ohlc, n, interval, useTrend) {
  const stopPct = x.risk / x.entry * 100;
  const maxLev = Math.max(1, Math.min(25, Math.floor(25 / stopPct))); 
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
      if (ts && ts.r > 0) rep.tp1.push(t); 
      else rep.sl.push(t); 
    } else rep.openList.push(t);
  }
  rep.total = trades.length;
  rep.wins = rep.tp1.length + rep.tp2.length + rep.tp3.length;
  rep.losses = rep.sl.length;
  rep.open = rep.openList.length;
  rep.winRate = rep.wins + rep.losses ? (rep.wins / (rep.wins + rep.losses) * 100).toFixed(0) + '%' : 'n/a';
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

  const useLearn = q.learn !== '0';
  let learning = null, logged = 0, logSize = 0;
  if (HAS_REDIS && !dry) {
    try { logged = await logClosedTrades(ok.flatMap(x => x.trades).filter(t => t.status !== 'OPEN' || t.events.some(e => /^TP\d$/.test(e.type))), tick); } catch (e) { redisErr = String(e.message || e); }
  }
  if (HAS_REDIS) {
    try { const log = await loadTradeLog(); logSize = log.length; learning = buildLearning(log); } catch (e) { redisErr = String(e.message || e); }
  }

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
    sent, bgOn: BG_ON, bgLoaded: typeof BG_IMG !== 'undefined' && BG_IMG.length > 1000, imageError: lastImageError,
    errors: errors.slice(0, 20), errorCount: errors.length,
  });
};

module.exports.__test = { cardTree, entryCard, outcomeCard, renderPng, analyse };

// Paste your Base64 string here if you want the background image back.
const BG_IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAMOA4QDASIAAhEBAxEB/8QAHAAAAwEBAQEBAQAAAAAAAAAAAQIDBAAFBgcI/8QAQBAAAgICAQMDAwIEBQMDAgUFAAECEQMhMQQSQQVRYQYTInGBBxQykSNCUqGxFTNiJMHRQ3IWJZLh8PE0NWOy/8QAGwEAAwEBAQEBAAAAAAAAAAAAAAECAwQFBgf/xAAtEQEBAAICAgEEAgEEAgMBAAAAAQIRAxIhMQQTIkFRBTJhFCMzcYGRUmKhQv/aAAwDAQACEQMRAD8A+DOQaGSPAfoEchkcFIVXFIPZqxq9maCNEGlommvB9peM29cEIsrDwyA1Y27RsxujDitbNMJUTU1sjPZeGWjFCVotGW1Ymdanl0IpvuJOapnRkm7sE6bYydaGc34Mqnq0GM9gNNUXXnY8XfJCDtsdSpgNNC4GqhMcrSopTa2BBdhXwGMeQtUALwwd2wsk2740I1k92d3CKSUW5Oktt+w0PzhGcWnGStP3QA9jCJfI7AnKNndljQ4HptWwCTgJ2lpbFaAJU1aF4KyVUyT2/gDTkrFa0h5I5xugMjOcbRRxBwwCdJKjlG0Gg+RloKpE+23ZViUAI0/AGvcolQMgBCfj2Pqv4ZRr6nTfH2Z/8Hy0nfPg9r6V9Xx+i+o/zWXFLIuxx7V8mvDZM5a5/lY3Liyxx9vK63fWZl5+5L/ln0X8N32/VOFv+n7WT/gydZ6l6K1nn03pmRZ8idSnO0m/gf0r13ofT/W49bh6SccccH2vtp+WqbNMdY59tseTtnxXCY/hi9d6r0vL02OHpmLNDMskvuSyO7Xij2etxOf8N/Tn06fYuobzV7/J850eXo8fXZ55unllwOMlCLdNN8M9f6d9dfpvT5uk6jDHqOhzL8sUvD90GOcttv5Lk48sccZj+PLwYw7Y/Ij2fRdf6l6R/L5YdD6dOOXIq75yvt/Q8rr59Pnzxn0mD7MFFJxvl+5lljJ+XRhncvc0xqLYewpFbGaIaJJUBopQK0AIo+51FFG0Hs0BppBSHUQqNiMtf2OSHapbFQHHR07P0f6J+qPS/RvRI4OplkWbvcpJRvk/Omjo6Zpxct4r2jD5HxsfkYdMn1n119Tw9cljw9LBx6fG+7ufLZ8mgvbOS9ieTkvJl2yXw8OPDh0w9DyNRyVDJWQ2Kgtb2PVAa2AB23xoK8gSGSA9DWgrwFINAWgoG70Na9jr9gCcjktjPYOGBitMSTpjXZzqwLSb3tA42O0qJz45Ayt29CPyOmxX8DLRG9HPZ2/Y72AtOSGiqSsKQUrX6DKw0fgFWCFofVgkh3bqx69mdXuMkWhWjRKKaAoWARSS/UbtVcFXBWN2aAM/brQO2y7jsVx0BoOOwNFWhdWASlHQtbWysycmkgGk5OmTlIXJOvJGU/7AcguX9iM5pN+wJzVEJT/LyNWle/VpEMtybOctUJKWmMaSkn4A5aC/1JPmrGNFnKxHK0gTkSlLdFBVyrg4ipnBo2RcDeBktHVsbSQqKL4QtDLjaErSmMtFWycKsvjXsTQrj1otBeCcF5ZeMUSFYa0VXgSHJatElRg68j9zJpUF8Aiq2FP2JwbbsquPkE1WJRf1IlEooioWxydNlIbIY0/JpxoAtgdPZor2M8dFIypiTpRJrgZb5E7237EPT+rj1nVeoYcfPSOKf7hoaaGqbIz1IrN7ZOSvYw8H6z6yfSfTvVTxup5KxRa/8mfSrA+m9O9MT0v5WCa+aPlPrbppdR6RhUH/AE9RGVe6s+79cUceD03Hw5YtN+6XA76Fnr/LzUMI9MdbSok9KQVloJdomFbHoEhStiTV6Q0lWxXa5ENJzjXJKUdaK5L03wJFewKifY6GUaWy0Yv2OlGkA2g1ptEmjQ0JJaGE6pbAUr3OkmBp+BOWVaA0BJeBZ7Y/aK42xhJoVlew7t1wAT7QdlLRftOUQSj26Qz9iqh/cHaxpTSt75NGLE5JdqbbdJLycsbbSirb0q5Puvo30zp+i9S6WPqEFk63NuGHn7a/1SNeLjvJlph8jmnFjt8b13p/U9BKC6vE8byR7op+xmo+t/iPmWf6lyQjxhgoHyyTJ5cZhlcYfByXk45lfyj2nKJZwB2UzNsWK8B7dDxj7jUGwjFe4aXgq4g7Q2aPbYYYpZJqGOMpT9oq7LwxSyTjCCuUnSSPt59Lh+kvQ45ZQjP1XqF+LavsNOPj77t9Rhzc/wBPWM82vlo/TvqTirwdrlxGU0n/AGPP6zo8/R5Xj6rFPFP2khsmfNnzPLmyzllbvucmfd+k4F9S/SPU4eo/Pq+l1jyeeLReHHjy7mPtPJz58Gss/T89jFoZIpKPuqYEc7u3sGqCkMkjmtiASXsdXuclXAzVgegreuDqvgKQyQAjYVzoMlav5CtAAf8AucFfAJc7AA/byCtWwvQXwAI3TJyn+VFZNJk32ye1sD07zROT3saTp8iyEeiMMVfgDWwx1ZWxY6vFBjGhXPtFeRaaYJ0o/wDcVtkpZeDu9Me03FeN1ZSNMjCTbS8IonrQFYZ0+L0CrDEdRGnRUrGSpDpeEdXIERRTOrY/wK1sARqmLRSr5Ek/yA0ZciUrvgrOjPldKkxHITLL8tcGfJNoM3V7M2bJ/capiEmn+pmyypBnl7bZjzTtXZR6PLJ7iymRlK0mK5c7Ho9Lud8sVy1oj3f3B32MaNKdIlKT3QZu/JHJkHBos3RCc9i5ZuiEp6Wy5E1ojPRxk7vk4eg2rgZRAkPFEVvCj1a+TmikFpCAxjejRji0hIRo0443yibQaMdbLQjfAIxvZfGtEWkaC1wM9tDJaBPVUInMXlhdthURpoxXsWhrkRLRRLgCqkSsFtaJxXktFeRUlKplcfuTW2i+NaEFFVbCml4FT8Am6VeWBaM5XLZ5v8LJLq/qP6i6fMt5UbU982eP9L5V6R/ERTlJRx9Vcfiy8Rljcsbp9H12J9N1M8M+Ysz2W+tuqj0H1L0+LMu3F1kX9vI+O9f5TNfvom+E4ecZXi/VP3I9N0/UY4uSwZlOcV5jwz1/4r9dPD9N+idf0Uv6MkWpL9LS/c8r6rjkfouXJgbWTE1NV59z56H1BD1b0DL6T18lFOPbif8Aokv6X/7F4zem/wBO5YzKfh9n6X6nh9W6PF1eCu3Ir7f9MvKPSxXqz8k+iPWJekep/wAt1D/9Nll2zXiL90fr+OC7U9NeGvJPJj1qMp42rF+wzkvBKmgRtSIZ6Uk75Fe2kxW/yHlymgBJxa0gQjRW75CopJgYRTrYs9orVoFXyBM7So6vxotKKrgm1sD9pSj+QHEo427FGEpqhGqLyVidgjRp2c0UcQ9uxkmoh7fFFEguIFUVHYyjf6jqNDV7Bsk3G/AFB3rkuk2fZ+g/T+fo+g/6lm6WWfqX/wBjDWk/9TNeLjvJdRz8/PjwzdeZ0XSYvQOlh1fXRjPr8ivBgl/kX+pnp/w9xZOr9f6n1DqJuc4Qtyfuzxev9H9b6rq8nUZ+lzTyTdtv/hH2n0T6d1HQeg9bPNglDqMl1FrfB18ON+pJJ4jzvk5ycVty3lX5/wCtdR/N+sdZmlvuyy/5MTgen13pXV9Gnm6rE8fdLSlzIyuN+Diz32u3o8Vx6SYs/ZoDx72a4QTkk3SvbPcj0nofau7rs3dW6gGOHb1RnyzD3HzSho5w9kfS/wAp6Feuuz//AKB/5P0Ktdbn/eBX0b+2f+pn6r5XtZzhrg15oR+5L7f9F6/Qmoe5k6d7j3PoD07+d9ehLIrx4F3v9fBT6/6p9X67kjf4YUoJf8nu/wAMsUY4+vyf5tI+L9WyPL6n1c5PbyM7Mr0+PJPy87j/ANz5eV/+MeY4Vwj9F/hZFrovUG/6XJL/AGZ8F2dyr3P0b6TgvS/ozqeqnrvUpq/0pC+HP9zf6X/JXfF1/dj836uKXU5a475f8mev9zRkduTfLdkqOPK7r08JqSB4DV0FIZrQtrI1s6K2HyNX4oNmHB1X5GcU0gaToAWzn4o5RBewPTvk5bYavRyQAp3LC6oVt0AJkaTozylSu92Pklbu9mbLJtguRdyTClb5MCyNsosjXAH1asklGOyDyUSyZvBmllb8jExaZZlRJ5UZHM6/kej6tDybQ0Mjv9zKn5KwfDBNj0MT5Zpgzz4TaSovjyfkDOxtXGgxsnjlSr2GjLzQ2elO6kFPTJ939h1K1oBo1hvdi1uznKqQbLRbu9k5cjvSslOQHIlOW3szZJq9sfLKrMeSWmJpInnybezHkm2yuV70ZszfuVD0lOVt2RlwPN7ZKT0VD0SbVITvSBkZNvZQ0qpct8k5TaFcqJZZoeho05trkhKVcsSc98kZzbXwVIm07k237Epvwhe7Qbt2XpG3U34OFc5XpnAHq150NHYP1HgZVu5X7GiCtISCtmnHChWmfHBPbLxVOgY00WitEWk6MXdl4R0JFf2Kx4EkWdVsW+UVjx8iBO3XAyiqGaAosCFLZSIFHSCuQLSq+CuP5Jxaq/PsFPfIhpe0UhLhEE15Y8Gk2BNEpUtEnK/1OTtKyc5wxyj3zUe+XbG/L9gGlE937Hy/1Nlx4fVMHe+zuqePJ/pkj6aVpu/0PC+rOgfXelz7FeXF/iR/9ysfbTjvXJ9T9a9F/wDif+H0Ouw/l1fSJZH2865o+P8Ao76iXqeD+S6uVddiS7W//qx/+Uaf4U/V0eg6j/p3qDvps34Jy49qPn/4m/TOX6Z+oY9b6fKUei6h/cwZIf5H/ps1mEs6set4s7hfV9Puc8I58U8cl+M4uLs/IvVujn0nXZcU1TjJ7PvvpX6ix+sdJHD1DUOvgqa8ZF7r5+CH1h0EZ4IdSsKkk+2clyvYjG3C6rs4ZLetfnWSbWTufL5Z+q/RH1Li6zpel6DqJV1Kh2xk3/U14Py7rMKj/TwZ+m6ifT5oSxylGUHcZJ7TN8sO8RnOl65P6FctfIqbTuzw/pf1letek48rr+ax/jlivPyj2ot1s474umOWHW+VU7VlFvTRONVyFTBnYC6nF/PfybdZvs/eS943RV64PjPqfrp+lfV3pnXu/svEoS9nG6a/3PtH26cGpQklKLXlPgdml5YdZL+xu+TrQj0d3ITPR7XJHJuQ0pJUJJ2wMUrFlGjtnPb5GC0GijqxZLQjI0D9h0guIERKw0N27D2gVIo2co7KpaoKjYJpYrtaa01uz1ofUfqkI9q6zIktJHndq8nfbKxzyx/rWWfHjn/abesvqD1Wa11mQ+y9R6/q+i+jcOaWaX81kS/Pzs+C9PfT4sql1UZygndQ8n0Xrfr3Teq+n4+mWDLi+3TjtVo6+Hm1jlbl5ed8j48ueMxx8b8vnuu6zqfUJxfV5Xkcf6b8EowS5RSOPS9x1HRx3K5Xdd8kxmozuK8WBY2+Eauy/AVj+BHtn+20he12bft+wv2tMQ2yODFlA1uFeBHD4DapX038OupWPrep6WT3limv2Pm/Wukl0/qnVY5LjI2HpsuXpepx5sEnHJF2mez13X9D6n25OtxZMPUJU5Y9qR095nxTC+45OmXFzXkk3K+e9O6TJ1nW4unxK5TlT1wvc+v+s+ux9L6dg9H6WS/BL7ley8Hlw9U6f03FOPpWGX35qnnycpfB4OSc8mR5MsnKcnbk+WE5JxYXHH3VfSy5+SZ5zUnpmyRJ9qXuaXG3vgHar2cr0ZWdx2gPktOO9CuAKiY72guOjq8gZd9orKNXYslS+Q2cCtWxXFWNb4oEtoDcuQNqxVfgZcWGxpz4M+aVJUVcvFmbLOL5fAbVjijmlszZHS2WlKLZmzu5OuAayEutpgc3WmLxERsZ6FztuycmCTfdVCOV8jAsHyI5AcvLKTTuWy0XVGdOLGUt6egLT0MbVa5LYataMMJ000bMUrpiRlGxS1zQ1vt2Zvuex3e2JGmtSXuNGXxZlhJDrJQDq0Kbv2E7tuyfdfkVzpXYF1WnOkZc2SlyJLNb5IZMicdMDmLpyt2+TNke9Bcr5Yk5KhtJEcpmn5NE+OTPlabVeCoemee2QndbLvfBKS9yi0hK1JJk5NJsfK7dEJvwXC0E5OtMzSb8ltrknkWiomoS+GI3qgyTRNsuM6Pk5N0xG3sm5UhpVs4j3o4eht76VlI8gSHgtmFbxbEtGrGjPj0qNWN6IqtLRjS0x0TjIZvZIWTQ1ojEcEni9loujKntFsf/ACIVa/gK5ORydiI74o5nN1R1+4Ho3dQVIlJqjoy1yA0t30OnfBncrk6Y8HrkC01Rk/J4X1nHI/RvuYm1LDljktco9j7n4k80VlwzhkSlGSaafkJ4oxnl6OJfzvonQ9fj3PLBd6X+pcsyXr9dB+kerwy+m+o6CGX/ABMUpKN8xZ4Xp3rsJ9e+i69rHlvtjkek37MPNrX6WXmz8Pmfqn0x+mdf9/p7WHI+5f8Ai/Y+l9M+qsHq3ocvSfWks2Jx7VKfMX4aPU9U6KPWdLk6fOk+5af+l+6PzH1Pos3p/VSx5E015XEjXG9muOE5cdZIdd0fU+kdenCddku7Hlg9NeGmfoX0z9T9H6z08uh9UUcfUZI9l8RyfPwz8+y9VPJ0/wBue4ra+DzXNwl8raZvcJnPPthl/t3T6L6m9Lzem9bkwSi5JbjJL+peGfNZE0/y0fS9N9Qy9R6H/p/qWVxyRVYepe2v/GXx8njdTinCco5Em09vkfHvHxWnLZz47nuN/wBJ+r5PTPUcT+5KMG+178PyfqX0/wCvYvVHPp5Sj/N470v/AKi90fiUvxetNGjpOvzdNmx5sOSUMmN2mmTycPbzGOPJjZ0z/wDb98WRXQ135dHy/wBO/UvT+orp8eeSx9VkVW3+MpH1Fdkt6OOyz2M+O43T5n6wUOtxT6Ob/wAeCWbB455j+jNH8P8A1V9f6ZPoczvN0j/G3twfj9if1t0T6jp8HV9M0suJODV02vFH5zHqup6Lq55cOSeOUn+TWnZcnaad2PDjycM0/cXpb5EPL+nfWI+t+mRyql1OKo5oL/8A6Xwz04oj14edlhcbqg3b0C6H1YrWwS5bKdtr5ESoogKlS3QzjyGrY6WtiJNKtHNDpbCwBVDT2FKh0h1G0CamlY0Y7KKA6igTanVuh4wtWUUCsYewItQ7CmOO1oqsbdWUjAE2kUArGXjAqsfwCNs0IDLGaVj3wMsQF2ZVj0N9uzZHDrYVi+B6T3ee8Yv2l7HoyxfBJ4rVsRzNgnj38k3DTPQ+1zonPE0JpMtvPlGvBKeO2ehLF8EJY6u0JrjkxuHIvbZqcfInZYNJWeUUI4miUNiSiC5UWrFki/aTmmCkrpbFb7kO1t2BqvIKicovkXdFGBxA02jrVUNWibe3sDkTae/Yx5v6/g2Sd+THmq79gaYsk24k+6+Q5m2Ta4G0kTm922TcrjrwCTbB+hR2Ov3EbTfkMr8cC+RpK22/KO+DnYV7lFoVyFJ2BDLnYgrCReGSuLM61wN3a+RJsbIztOx3NVdmOM6Wxu9XwJPVphkd0UttGRS2P9xKtgLitPM4ql4JPP8Ajt8kcs0014Ms5/jSYzmLXPNS+DP9zZmeVtUxY5KYaPTauLYkpbv2IrI3yxHN3Q9DR5vejNJ7dhc+SOTJT0ODTpSSlryQnNNCZJ/8knNPngstDJ+SUtvQ9prkm3sqCle7JzVrQ750BlRFjPKJGUTVLRCaKlZ2M78k5FZL3Jz2XGdSpo4Lezhp0+nQ8XTJp6+Qp2c1dUaMcr5NGNulRkxcmiDpCprrTKxZCL4LRlSRBqJ6OvZJy2On5AtKJNFIv/Yi+bGi6AaaVJ0g3RFS0d3qnuhDSjm7GU35IKRzkGjVlJ/sL3U9EXNnKWg0WmlclI68mWMr/Y0Y9gNKRnX6D93tyZ3UWcpNCGnznrv3/TPUl1vRzeOOTmuLPnPWetj1U1m7XjzX+SXDfuj9D6vp4dZ08seRJp8X4Pz/ANX9My9LmkpQk4+JVo1ws/Lr47csfHt6/on1TkhBY+qbzJa3zX6nu+oRwer9H3dJOMpxWk1tfDR+a9soStaNWD1DNgkp4Zyx5Y7UkysuLzvE5yT3ZqtHVYFHLKGXF9rKnTj4PK6nDTpbR9LL1fpfWscY+oxWDrUqWaOoy+H7Hj9X08sWSS7l+xphbjfI5ZjzY7ePXbP8jWsklFW20hMsbe1wT73FG39nneeK1TI8eRXGTv2Ms07FyL/NH+x0ZKSp8mkmo5uTk7Xz7bOlzyhFRjJqUXaa9z9H+lPrGOeGLovVZVNfjDN7/D/+T8u8aL9Nl/JKbp+GY8vFMo6eHm3rHN+8ep9B/P8AQZsF7krxyXv4aPyrrcORZJxzr/Ei+2X6noeh/V/VemZMfe/vdNKu+EntP3TPY+opdH6l0y9T9OUZwnrNFL8oP3aOLrca9b416W4X1Xzn0x63k9D9Yx5f6sb/ABnHxKL5R+tek+pdL6t0j6jo5XFOpR8xfyfinU9PbtP5N/oHq/UejddHPg2v6cmN8TReWMy8xlz8Fv8A2/ZLuQaM3pPWYPU+kh1fST7scuV5g/ZmuqswedZZ4rt0FM5chS3oE0yXkagJN+QxTQJ0NUMo20GKKRWxFSdlMoo6Q/bseK+ATamolFHY6jQyWw2i0qjRWERoQbZohDWkDPKpxgUhj+C0cejRjx/A2VyZ4YrRaGP3LY8W6o048FV7Dk2yyz0yRw93BaHTt+DfiwryqLxw1Wtms42GXNp566Z1wH+XdbPVjh0jnjRf02X13jvBrgjLD8HsyxKuCMsKrgi8bTHleRLEl4M+XG6PXni26M2TFbejO4t8OR5UoaM+SFnqZcbrgx5MbRFjpwzYnAR4zZPHrglKLjEmtscmSUfFE5p3s1STojKNsTWVDsElFFpLdCyVIFxnkSktmiTXBOSXgbSJ+BZKlZWVV8ksvG2ColbIZJVY7l5M058g0mLpSfBmzPVNjd/KZnyOrsGkieZezM7b4KylbJt9z0VF6SapcC72NLb0xXfkZA+CcrbHfwK0VC0UHPB3h6Of6DLQ9wb3bE4Ob0BWKxlpndysk5aQU+Q0Wlk92FPdkbXuCWSloR6Wlk1yK8rdOzG8j3sX7g9E0yzc7IzyURnk1vgk565KkDT32cmmmZlK3yPGVMNBoUmkLPIJ9xE5S8iM2SVJGfLIeUm1tkci/EqFYnKViMZrYslbKSCTTA+R0tbOaHE1OhWM17CvgZE1dEplmSlVlRFZ8l8meW0acltaIyWmXGdiFNnDUcUh9EmkNGSsmcuTndUaoySKqZjUisZaFYbTGeysZ6MqyJeCinaJsC6lspGSoyOVlYvgRtUZWtjJkIyobutiPSvfTOtEW/Ivd8hoaaFNcBUrRl73eh1PQ9FpY5ciKQ0WIKpePctC4rnROKbpj+d8ARk7Olw/ZHJV+gz5dcAQ4o98ITi1KEuJJ6F9Q6V9V0k8MZKMuU6s+Nn1HX+hep5oYcjfTyl3xg9ppn0Xpn1L0vVtQy/4OZ6p8BcbPLfHDLH7sXyvq/pGXp5VLtbe9M8PJilDTTP1brehw9bj/LtclxJHy3qXpP2pOOSDV8OtMvHl14rtx48eefqviZxqVnLLlj/TN2ev1Xpzi7XB5mTp5R1WzpxzxycXN8bk4ruEj1UZpxyqpe4s4RluDTJZcf8AqRJ3D+lmsx/Thz5r6zmxnGXkSWvFMdZfc6S7t+C5/ly5YzLziRTaHUvKISTTCm0VZNMJllK3Ysr/AFR6nQ9Zl6VuWDI49yppe36Hi9NNd6t1ZtyY/wAVKDObkxm3s/E5bcd+2/F11ycOoST8NE+ob7lLHK64ME5qcHGf4TXEvDJYepljl2T2vcmcf5jpz+ZP6Z+v2+3+jfX5+k9TOcFePJGp4nw37n6X6J6t03rfTPJ0r7c8P+7gb/JfK90fhscipThLZs9O9U6jo+sx9R0uSWLqIPUl5MMuLfkcsw5Z/l+6edjpNf2PF+nvqXpPWFDD1ModP1so/wBS1DJ/8Mx9R6zP6b9bfpnqql/0/I+/Bmq3BPw/dWYda48uHKXrZ5fUIZJ0dGp4o5McozxSVxlF2mh0tITF0eSsfcSMf3HXshJqsVeytaROCLR9hIoxVooocUCMS8I6Bna7HDwaYqqBCOzRCG0OMMsnY4po0Y8Z2PGascb0aTFz55lxY9mvFi3R2PHVUbsGPyzowwcnJyBiwcXwaI4IoaC2VSZ14cc04ss7U1jSXAJYo1wXUGBwaNOn+Ed2CeLZOWPZvlFWTnFGOXG2x5Hm5MS2ZM2Okz1ckeTHlizmzxdPHnXl5IWuDJlx7PUyY0zLlitnPlHZhmwzh+JCeO1RsnH2IyhozsdOOTHkxmeUFybckaRCcPcnToxyZJLfBKSpfJqlGrIyh8ibY1llBbFWNVd7NMo2iElSoGku0ZxM2a3o1TqMH5Mc7Briz5HUfkxSyU2mrN092Y8kVYNsWWWR9ws5dwZx/Jk2qXI2pWq/ViSXbwFt8it7KgLJXH9SUr8FXwTktDBU1XyBpML4sXu/EY0DdvTBNidzvRzt8lJdz+orfuc/kR82BaPdoF1yK5OtAk9bGTu9iyyeBP14Ek3uh6BXPbA50xZcNsk5a4HolHOxWyakK5laJSUq4O+44v5IylsVPYaG2tSso+OTNB6seU2LR7Um7RKb0Dv0TcrewkGx8geznSFVu2VpNPf40c2KnQrbBNc/+BW/7nN02Tct2uRk6TslNoMpX8Epv5KiaEnohN+CkmRmy4yoOr4OFtnDQ95PXJ10hLOb9zF07OnQ3dwRD3UGgv3fOikZ6RlTvgrF0haNrjK2VizJjfkt365JVGtSjXIXJL9DF3VtFFkukLStLSbrTEv5Ec7jR3cqAH7kNGTZJvXyNBgNNMGy0PBnxt2asSvkktLY0vJZQ0SirWi8E3Qk6TcX+w6WuCko1o5RukGw8z1n0zF1mH7mSThPGv6krPifU+heJ9+LNCaTu4P/ANj9Qhj07R8r9TehyTfU9HC4vc4LwVhk6eDOX7Mny/Teq9X00k45pxktc6Z9F0P1f3RUPUenjkj/AKonzGXC6alHZnnCk/Bp1xy9tst4+X3Xb6f6i3Lo82N+XjlqSPM6j07Fe4K/lnyXdLHJSVr2aZoXqGeNOGWV/wDkT9Cz+tbYfNmtZzbb1npS/LsR43UdFKD4PUx+uJfj1OJ+1xLrJ0vVJPFlipez0aY5cmHtny8fxvk/1uq+WyQae0Jbjw9H0fU+nue0k78o8vqPT8kU3GL0dOPNL7eT8j+O5eP7sPMY8csctT0zsmJLcWmhZwceUImaSfpw5Z+Ouc8jtLjZTF1E8b09ezE5XJzix2S+2Uzyxu8a1SzRywakqdGeu1k3aDGXa1YpjJ6Vnz3P+3tSORqlbRsSkqcXZlfbPdIviklGnb9ico6ODOz+1ev0PqHCknGa/wAyPqM3r8fVfSv5D1u8n21fT9RFXPG/C+Uz8/lPWm0/dGvpPUJuSjmUZJea2c2XF+Y9HD5eGesOT8eq+t+kvqvqvRJ/bnefo26nik/6f09j9a9L6/pfVul/mPTsnfFbnjf9cP1R+EN4M/5YJ9uR8wlru/c1+g+tdd6N6hHN00pRcH/t7fKMc8N+VcvFhyf1vl+9RhJJNqk1afwDSZ4PS+tdN9U+mxl6f1X8l6rj/Lsv8Jv2a+TT6F6zh63K+i61LpfU8b7Z4paUvlGFxcN48pLueY9yLRSHgSUXF9r0x48EsatFovCV8GRJp6NOJ8oGeUasTdmzEvcx4dGvG9IqOXNqxJWasUUzJjejbgkqRvg4+RqxQ2tGyKVUZ8TSaNMOTs444eS1WES6jQmNLyVXB3ceM05MqKQGhkczXrEbrPOJHJFGuXBnmjn5MW2FZZxrwZskb5NmQzz4Zx8mLp46w5MaM2TEjfOmZsqTXycuUdeGVefOFPgzZFrRumt14M+Vc0Y2OzDJ581szzTtm6UTPKO2Z11YZMk00iUla0bMqqPBB3RLbG7Z560Rmr/Q05VezNkl4QbbY+WfL/S0ZJJduzVldR+TK3bd+RN8WWapNoz5a5ZpzNK0ZpVWxtozTVkJx0aZV4JZFfkbSM0+OCOSk9F26WzPktSsqKJKVJ0yfdegvbehXrYz0ZvVIlOVJ0NGVoSTSkMaI7XDDFugPYW6RSbHN+5N8nPbodY7XAFpMErovPHLG3GSqS8CSHKOrPN1yRf6miaXsSa18FQtJS2iU3opP+pk5bHE1Jtr9yUm70WnyiMqTKRXO2gxemJWgNjJTvDGbaI2cpb2Br2LYndukBsCPKW+TrvgRO0FVYGo5a+RHI5k5upAQt0JJ6Oct7Jydr4GkJSvYjegOXsLJqiojKlm9slKXsxpNV8Em9FxjXW35OFckjikvd7lR1ivTBZg6tHUvc5uxLvkNgNHiPGROLHQji0ZDKVsgmGMqYtLjQpVyd3U9EnP2De7Ee1VJsZSZKJWCtBTh4O+SsV8E4pLhlo8WSrS0GaYT0jLFloc/BNHVtxtOqNOPTRkw/BrgqJRYdJPbGhGmLFlErEmxfGisYKnZLHrgfLkcMU2o9zSul5BLyPWfRsGfDJ9N02FZVt2uT4Hr+gy4sko5Ydkl4o+0xfVvRSk458eXDK6drg2fznpPqULyyxZFH/VpjmWWLu4s8sZrKbj8uy9PJedGXLgcfF/ofo/rHpmKSc/S49LLHX9CdyPkupwZIT7cuNw+GqN8OWtsvj8fLjueHzk4yT3/uSpxd8Hs5ul06RjydP8HTjySvO5vh54+mbH1WbH/wBvLJfFl4eqZlaypTRGWB3wQlhabKkxycv1Ofh9VfNmxZv8riZ+2N0mL2sD0aSa9OPk5cs7vOGcQU1+gHL5OUvkpjuObYaT8Auxoq/IhPIx/F6H7tbFSaOaYl+vRrsK5EqvcIaHZRTlSSfGzRDqZWm2+5cP2MdsZMm4xrhzZT1Xr9P6jnxdRDJgn9rKuHHR7cvVes9UyY+ozTvqMevux1L9z5JZF2peUasXVSjTi6fx5OfPi/T0eH5k3979c+lfrzIpY+g9ZXd/ljkepV8n6PGMZ44ZOnksmKf9LR/NfTepuTrqIrLHjfK/c/QvpX1+bwPpum6txbX4wm9xl4p+Tk5OO43yfJ8fDl+7iur+n6nF3VFcfJ5H016tD1fpWpQ+z1+LWfC1W1/mXwezBaTXsZa1Xm8kuNuN9xbHdmqD4M2NVT9zTi+RxzZtOFv20bcSMuLwasb2bY+HHyNuLwbcb0efjbRqxzd0dfHlpw8mO27HLgvF6MMZMtCTo7ePkcuWDTYLJ97BbZteRn1GciU3qx3XkhllujDPJpjE5MzzZWcqszzkcmddWERyPky5HRpk72zNlfg5snVgjKVmfIrLS1wSkzKunFnyR9iLi2nZodMTJqNIjTfGsL9vYhkasvlVSfsZ5tPSIrqwjPkk3daMmV0aM1p6M2aLeiXVh4Rm+4zZPxTZpzLthfkyTlcarYN8WfLwZ8ro0zRmnBuQ22KK9mDMo+NFZRpfJnzNNDikZR4sh1NX8FpSUfkzzbl+hUUgm6fyJN2ijqPkg5bKVosnWgNW00NLbsVNe4w58C034Kxp0V+xOUJThBuEeWGxpmpjOcqaXtoL+TT6d0v811eLEuG9v2QrU3wPqtrr5QfKxwv/APSYZLezd6tkWT1Tqpf+df20YZ8hiuzxE5q2Ta8FnsnNqH7lxGmeddxCUVd2aJVLfklNJaKlRYhJEp2zRNexBoqIuKb9hZaHdWK3sotEld6BY74J8vQypro5u2K7YYr3Ajx1s6Wkcn7BlxQGm5bBJjSW1TJydMCrpNEZT8HTb7q8CS52VEZBP3FbdDPegS1EplUm+b8CXoaQhURQo45nDTp7XKFsLO/QxdkcuR6Av0HST5EenIeO2BccBjoRyCLV8DrYGCtDFXyUrZNWiqaEcholIMmmv0HVX7E1Ui0WWi0zND2sqtE09LxW7LwM0HadFoXaFVab+n4tmmLMeGejXikpeCKixft1fuVhz8CR4SKJpaEiwYypj3s7H2ydcAlF3oEafL/UPoP3ckup6ZL8tzi/c+Uy4ZYZSgrTR+prHppq4vlM+X9c+npyby9CrT28ft+heOX7d3By4665PiJ5MsW+2Uo/o2JPqc2SKjkyzkl7s9PqPTM+JOWRKDXh8mLL0utq2bTLFrnxZXzGSeXLTqb/AHM0s2Rc8GufSt8WSydPJLybY3FxcuHLPTM83vaJrJB3ZTLiknsl2OzWacOd5N+Ql28pk2lQ0ov2ESZccmd/wHagOOx2mdTK2yuMqfaDaeijSQr2NFmjQb3tDpk0qYXVC0qXwZ8ci7AmH9gKuO7gJnAWz3Y8ScXspHnZNXirjls29LnlimpJtO/DMEdMtCfHwZZ47dnDyda/U/on6mh/1PpZ9c39zG1FZVy4+VL3R+xzjCDUsMlLFNd0GvKZ/LPQ55Y5KUXT8H7v/Df1yfqv0/Lpc259E4qMvLizizw1tr83DvjObH/qvsVKq1o04t8GSG6ZpxypmMeVnG3FqqNOONswwnxZtxTTNsa5OSVrg/BeBljKy8JqjoxrlyjXArFmTHMupaOjDJzZYtKkqYvceW+u6bq45sGHqowzK4vdOL/Q+d6z6l6z0BqHrHSTz9OuOqwK017teC7ySL4/i58l1jPP6fZznqiEpf3PkcX8Q/p/Ov8A+87H5Uo00dn+u/QcWKWT+djJLwvJjlzY38t8fgfInjpf/T6fJLlmXNlhjX+JkjD/AO50fl/rP8VIuUoenQUYriUvJ+ees/WvXdXllPJlnkknaV6ObLl3dYvV4P4fls3yXrP/ANf0Tl6vAk2+oxJf/cjNj6vB1EmsObHka8Rkmz+Xs31J6nmUpPqnTlXYHofVvUOm6ldT0+eeLIt3GVWTccvy6sP4vG71l5/6f07kyKP9TUV/5OjL1PW9Lginn6nDC+Lmtn80esfUvqvqOS+s67O1f9Pe/wDg9H0P0n1r199vTY59kFXdml2pf3FeO+znwsMf75P6FWSM4qcJxlB8Si7TIzyO+dH5v9P+nes/SXU4p+o9b08vTMjccsXl/o+VZ936d1nS+pdN9/os0c2JPt7omWU0zy45jfF3F5ytszZNStIvPRByu0zK1phGeT7rvkz5m1Ki+ZpNv3Mk7buxOnCJZPz0Z5QqW+DS/bkhlaS2DfFly/1EppuiuSPdtE5p8A1jPN1fmzNPbo1TfjRnyJvwNpGXIubJNVH3Zeat7fBLJrgqKkRmk4uzM6ss7unwJ28tIqKQe79jscO6W+BpRqxf9hhpxuFfJqnKUPSuqmm1H8Ype7swYIynNRirlJ0l7m/1ucMGPp/T4v8AONSnX+oiqnmyPOnqTs+i9C6b7HQZ+vyfikqh8/8A8Z5XR9Gupnc7jijuUv8A2NP1V6tHD6bg6LB+M2qpBbvwjPHtZJ/5ePHK80smTlym3Z048SflidPjePDjxrcuP1bH6maXULEncMcav3fkuePC7926V6/QjkW6H70kI2mymeke32Fmtl6dE5JlSlYg1yq2Z5R2aneycoOipUWMrVcg7Ssk2I4lI0k0K41F+5bt+BHFbQ9lYikPBaC4jJUGy06tiTfwPeicm/IDRX4ZOXLHk0kSfNlRFTlbZPd7KtuxHZUTQegNnMSTpDZ10qsk+KGA+SmdCjgW/Bww9mjlwUlGgKJht2yDHgf9jqB4EejvgUDbbOT2xKkFSOuwN0wNgrSl6GjIiikfcDkUT2UUkiSehrsmqkVhK2VT0zPFjxYlaasV+TTBmXE7o0QeyaemrG2mjdi/p7jBi5NkW9LdEVGUbMbtl1TiZcOqNMeSWdgqNMpBW9gdspCOgZ2DVnQi20h0lVFUu1aewL0xdf6X03WQ/wDUYo93+pLaPmuv+m0pP+XyKUfaXJ6P1X1XqXSY/u9FkX2Wqkqtr5PiMvrXqMp3PqJ/sy8cbfTt4Ms8ZvfhfrPTuo6eTT6aaS8paPLz5HF9soqL+R8/qvVytPqMu/8AyPNzTllblkk5P3Ztjhfy2z+Tf0pP7bbujPl+0m9om1FbSEmlKzoxjh5ea2ek5dtvaJy7V5DKFcWI4P2ZrHmZ2/oNBsHawqLr5L8Oa7BoFV+pRI5x0Gy6pUMkqOca8hpUBaK0gWGVVoRjRXOzk3YEFDSZFLJpjp7FVSqJjRdEk6YykRprjk3YJeD9B/hp65H031SMMv8A2s34SV+D82xzpnq9DmcMkJLVHLzY7j1Pj5Tklwy/L+pscUlFqScWk4v3Q65PiP4aety6/pX6bmyKeXEu/FO9teYn2sXb2cdeXzcWXDncMvwvjls14pKKMONVv3LRdMcunLnjtvhk4orjyGHE3ZqhI1mTmzw034rasvGVLZjx5KQfuO+TomWo5bhusPrf0/0Hqqc8sZYs/KzYn2yPy/6l9G9V6NTXQ/UEMmHf+Hnn2y/3P2BTbW2ef6lDoVink9QxYZ4o7bnFMnPVd3xPlZ8GWvc/T+Y+rebBmmssseWd7lB2jzs3WOWu2j9B/iH9UdI5ZOh9E9Pw9Lj4yZXjSlL9PY/MMj222ZY4R9dOfky45llNLxn3yt8FfvQhHUY38nnPP26tEp5G+GjTox+tJGzLkhOXcoRiQl1H4tJ0jOrb9zb6f6X1fqWeGHo8M8k20tLgrxj7ZXPK+kfS+oz4vUIT6PAs/U8RUod1foj7zp/pn619amupyzl0uq7py7HX6I/Qfoj6L6b6e6XvyKOfrZtSeRx3FeyPr1aX5WY5c3nUjz+Tn1ftfief6ay+n+udH0nr/US9XbwPN9hZWnadaXk0+s+qfUeLFFehdF/LemL/ALf8tFS/v8njfVefrOt/iTnUO9dRDqI4sSXMYqqaPuvXPVMnpHrk8Poqhn6rJg+51HS3UVJf5l8+48vS5uat87ed9H+u/U3U5/teoenZMuBc5JLscf8A5Pu+NvTZ+S5Pr71/07r0vUsMHjk77HGlXwz9G9E9X6f1v0+HV9JJOL/qj5i/ZmHJjfbTX5bcqTWzLNV+heV2Ry6MGuMQm65MmVbVF5y3ohkk26B0YxKbJ5HasM+aEb0NrIjk2rJSX4ou67ScvKQ1s0opt+NGbKqs2NNbMuVNyY4qRmlHm/AsUlKis4tapp/JToMP3urxQmtSe6K2r8bM+jnHoHlcUoydq+a9zy5xpn1Pq0vvSfTdOu+bqNR3x4R5nWY+n9BSyddKOXrXuOHxD5YpuljnLNX3Wro8eD0foH1/XpfflG8OPyvlnzvp8c3qPVy6vPNY8e3KcuIx9zyfUPVcnqnWTy9XlawRdyd8/CRn9V9an1mGPS9PH7XSQ4guX8sucdq8Z035819Hm9cw5JSh0n4dNg2m+ZP3Z5EG+v6h9VOdpNqMX4Pncby5ciwY7/J7o+t6XDh6HpFLM6itv3k/Yq4TDz+T7S/bjF3k+zg7/wD60/xxryvkzzdfj7aMUc8+r6155a7eF4S8I0N9zvyTJ53V5Trjob2FcgVLkClbZTBVy8E3dsF+51jBa2wTVoMnvfAL22hosQcfy1oRxaZokvPAk1qhp0jNUyUlZZoRx2UViTR0uCvaTcab9h7TYR2TlsrLkSSqykVKkK1uilaFa2OIsRkhaKNVyKyk1KaJzRaSuhJLQ2dSp3Yj1ZR6JTZSKVt3o4790cNL6OrWhlEpFeR1FM5dvTkZ2mn8Cy+C2WNERjRAxOOp2B6dKr0ALF8grQlI8ExkByHCn4EtoK3yI5FYlYNNko6RWOyatbHf7GnHz+pnhwjVhapWiKbRidPZvxNOjDBW7N+DUfgioyjVFJMtB0Sgk6aLxikSypse5e5ohF7tCYkk7ZVSuVgzopcksk+1PZXJNVpbM+Rfin7gUjNll3qUZJSi+Uz5b170JLF93osdyu3Gz6XI+17JdzlorG6bY5XF+a9R02TEk8sez4fJFLxSaP0PregwdSms2KMvlcnidb6P0uNNwzrF8SN8eTbWWV8wscGnapk300dtGzqenhiv7eaOR/CMslkXC/3Llv4XZjfcSl06r5M2XHCBfJLJdNqzNOLb3KzXDbj5rjrUibUUxJNXpBcd+RZRfg2jzc7S9yO7rO7Tkhsbskr8hS0MxHpjRrXkJL5FS1odJNWzqV6HtNmydp3gduhXse03HQWFMX9Q/sNBk/gZSER3gnSplpbvNXTZWnzRh7tDRlRGWO46OPl63cfWfT/rub0j1Dp+s6ebvHLaXlH759J/UPT/AFD0TyYpxfUY/wDuQXleGfzB0+VJ0/J9Z9I+uZvQ/UMfVdK3GUdNeJL2Zx8nHp6WeGPzMP8A7R/SmPa5KLk8H6e+o+i9c6SOTBKOPqOJ4r8/B7MHfJz608TPjywvXKarTGevkrjkyEaKwkuCowyjVCf5FYyMyY8Z7+TWZMLi1pquT47+IXq/8h6blfT445c+JdzlL+nHfl/PwfUuftwfl38Ws6z9DkgpPF0uOaTr/wCtk+fdIdssdPwOHvz4yvxrqusydVlyZOom8mSUnJuzz8stls/bFSlF1FvXyZW+62tlYR9Pz2zwll/It6d0mfruqx9N08JZMuR9sYryIod3ij9Q/gl6Xiy+o9V1eWClPDBKDa4b8lZ5dY4c51lzv4V+nP4V5cjjk9UzLHG9wjyfpXoH0/0HoXSvD0OHtcnbm9tnrpVZ0ns5Llb7cHJ8jPPx+A8CzaqR0nT0Tk+7gllI8Nei9Nh9W631SGKMutzR02uKWqPx76Mh13VfxCx5JqcsiyzedvdLdpn7zJVs8r070jo/TZ9Rl6bElmzzc5z8tsqZ6ldWGepZX5T6j9RR9O+oOs9L9T6PF1Hp8c7UVOP5Y4t+H7H3/pHpnp3ROPUem4liWWN/g9NP4MH119H4PX0+pwVh6+MaUlxP4Z6/pPT5em9H6PDnillxY1CX6oWdlm43xs0tkba0Z8kmi8uaIZE23XBg3xZ2Qnfk1TioxM02/CBvijJdvJJ86LSTk7FWKcpVGLb9kEayoN9vySyeGac2GcZ9mm/jdfBo6L0nN1mRqMoRpW+500vcc2LnjjO1ryvtyySShuTdFOtwYfTOnl1PXy/w4qoxveSXsjR6x9R+kfTvfi6Wuq6yqb5SZ8Zg6yHrXWT6z6g6v7eKD/w8EVf7I0mP5GNy5POtR6vT58vXN5ssVHJmk5KMeF7JH0fR+nPoemn1XVzjgk12x7+Yry6Pms31f0XQSU/TOkjcXSnPb/Y+c9Y+ps/X5pZMuXJJyXl8DmFya5Y5ZanrH/8AX13qP1b0Xo+KWD0jE59RJVLqsnP7Lwfnnqnq8uqyyl+WTJJ7lJ2eb1uaWZ3f5PbFxxpc0jpx4pJ5YdphbMP/AGM5TnS/siuHuco4sacsktJCqaT/AB5K4url0sX9mMVlfM+Waf8AQl1+XvdNi6f0nB93O1LO1/Tezzup63L13UJy/p8RXCMEJZOoyXOTk29tn0PpHpblLvaXbVuX+lGGWsfNdPHvL16aeiwdvTSk2rVX8hb/ACSL55wUe3FqMePkyznbtmePlpmLklo6LVOic0LGdXRTKrNpQt8iKT9ybnaFbpjkTVpNVvk5SVaJJ91/BznVBoLS83RO1bC3onJ0rGmhL4BWg8hGRaEktFeWBxsabGeUdCOOto0SXgWUbHKmxNR1sjOP5aLu1oWkxosZmhKNLirIyToqVnYm9eCco6KtCteSkWM01SJT4NGV+CE4lRnYkcPS8o4pOn08XSHTrZJS9xlNNHLXqQcm0ReysnaJPQGRLY0l7HRex0r5QbPSLR1FXFCtAeiUFDNaOSFtWnJBigpDwjrYjdFbLY1bE7fYtjjQrVaVx+xpxLgljje/BogtEUNGJavya4SaSXgzY9otBp6ZNTWvG62jXBq0YcbaReGS0kSi4tfclwxlP9zJGd3bCpuKu0JFwaM2VtexGWeosy5+pSfNk3ljJDPoOXP7kvu1Fvgz9Tk/IhPLpLwVINLZuok4tKXg+O9Sh1OPK/uytPhn0U8jdkpxjlh25IqSNsfAmWnyMvuPyKlOTSbZ9LH0rD+co9zfiJ5+X03qFK1D+xfeNZJl528fJhbfkWPSt3Wz2ZdFkxx7s0XFP3JTnHCmsUHJ+/gczv4O/Gwv3V5kun7VxtkMmKnvRpzTyOTbaS9kZMrXyzXHdcXN9OeolNJcMk9Fav4A4V5NpXn543LzEmxaKuIte5UrnuBFwdWxnGhWCbNObj5Fb/0oK/2DXshld1N2uUG/gaS1sQaLjXOTAn5BJ7BaY2d8KXfsMmRjaHuwsVMlVPaNuPN+HLT/AFPOiysXvRnlht1cPPcK+k9F9Z6noM8cmDJKLUlLT9j97+i/qzpfW+j7c+SOPrYUnF67/lH81YcladHo+n+oZemzRniySi07tM4+Ti/MehlMPlYdc/f7f1fCW64LxZ+e/TH8Qeh6zoMEPUn9vqI1GU/F+599iyQyY45MU4zxyVqUXaaOfWnj8/BnxXWUXjMdPaZGL3sdSK25rio50flf8WsUuqx5p/09L0EI8cSyTf8A8H6fJ8nzX1n6UvWOhwdHVY8mZSyuPNJNj26vhZzi5plX839S70lSRmg6X5cext9Tg8eecV/TFtf2Z5kpNKlydGHmPd+R4y3WiO2n4R+o/wAHfVsXSep5ekyTSXUJJWq2fkqm92/2PQ9P62fTzU8U3DInaknwTyY2xnj15cbhfy/q2UqlTVAaV2fn38P/AKz/AOpQw9F6jKCypVDK3/V8M/QXpKzlryObgy4MumRJckf8zHyS2yUmTSxjpvRCbKS4JT4ZNa4xGfJDI/3Lt6ISV3sTfFnmv7k5bNOPC5runOMIXXdJ0mzzfUfqL0/0zL/KdL2dT1fnJL+mHuwmO20yyt1hN1ePTZc/d9uDpbuuTL6j/KenYoz9R6qGKT/+nHcpfofJev8A8Qc38pPp+jySyZJv8s0lSX/2r2PksP1I+mlPPOH8x1j4y5d9v6I1x4rW+HHn7zun6l03XRzx/mZdNHoOkjuOTM7nJfETxfWPrbpYSy4+gxvFijqeV/1y/T2Py31T13rOuzynlzTafjudGKXVfdg1mlJ60zacFvspeKZbvl9r6p9eZ5QXT+m4oYMS13Lcm/ezyX9S9WumnB9TlTybm09y/VnybyezB3tm84JET5Ux8SPRzdZLJJS//qLHqZpW7afFmBPZdZFGKTlfwXeOQp8rK3zVZ5pN3J/sTnnadRE774HUYUpN2/YOshXlyz9V0HNrSLY8bbucv2FjNLUUUqWSkk17k1vx4z/s8nGCqKt/A+DBLM1a/ZF+k6T7jSjF9x9B6b6bxkypxS/3MM+WY+nfx/H7fdl6Z/SvSu53NqK03fhHr9XnhCDw9Kmsa5l/qLdTiyLpnPIliwx0k9OR5sstQmklUlWznm8rutcrNax9FcnTJ91unpAUm3ROT/J70aMlMkr44SohKXI0pppdv7kpPkqItUU2v1F722TcrDGWqaHpK0ZqnfIjmnKifcjoSTY9Ftd5Du6/0JPkeL4EDrhWPWuRFtHc8jGj2kDu1YvIfAisdyB8A7qFlJ0xxNhXzsVsEpe5Nz2VE0W+RPOwyByNnkWSJyVorWhZJUVGdZpRuyckaK2RkqKlZ2IHDpa4OKTp6ynfkKn8kO5MHeldGGnoxqUr5Y8ZKRkWQrjmTpUaoxRRJe5nxzd02acatImtJE5LfAHH4NHalytiSXvwG1aSS0HtsPaPGIFonaVjHQVBrVFIxtfIrThVHgpFUwxjdUVjHdsm1R8SqqLwtP4EhwUi+CQvDkrCu4jGVXY6lTdckpsao1VorFRr5MUZPjfaNkyNIWi0tPKo3tGeWa096M+TK/2IvKxyH1aJzTJzy0teDP8AcdckMmbleC5C9LZczm38Gd5n+wksvPsyHdZUiMmhTtlIGZc6LQbKZNK/pMfqvUz6bp1LDByk+XWkaYy1TDOKnHtkk4vlMSsbqvksvVZ8r/KTbfuyWWWSSSv+x9D1fpfck+lil72Zo+k9QlX2W2/7FzKR0Sdvy+eeGTbu7HfTNRVo9mfQZMdyywpr3MuTJX9MLfiypyb9D/S4ybyYP5Vxi5T0jNlik9M09Rky5f8AuSpLwuDNNeEa47/Lj5pjJrGIMSRdQ3s5wp6RrtwZcVqKi2CSiv1KPjWic05cDlZZYamk3yBOh1FVsVovbCzQ3a4ElrwdbivgH5SWgZ27BrRNqmUar5FcXzRTOwE9Bi0BrQFQy9Gb9gxfhCpo5X76FobaISS5stiy1JW9exjcvbkHe1yRcdt8Oe4V7izrH+eLJrirP0f6B/iFl9K6SXQ9X/i4krxuXh+x+QQyP3NGHK4yUu6jnz4fHh34/Jw5Z15JuP6p+lfqz0/6hg/sTWLqFzik9/sfRStPemfyX6X6tm6Hq458GWUJRfcmvc/WPp/+KcH0Mf8AqWN5WtNJ7XymcuWFxY83wu17cPn/AA/W+7XJLJJNM+K6P+InpmfNBZMcsOGfGW+5J/K8H0C9W6BwjN9d06g1ak5oz8/hzZfG5OO/di/H/wCI3oD9Ongngx3jWKssorSk5Nq/2PznMu2Vn7F/E/6r6HL0M/TvTHHI5by5ef2R+PTl3PjR1cO9PUtyy4p39o3bXgaM3XwJK3N/ps6DTbTvXg6NeHNjnZXvek+ovp5p/i6XP/7+D9s+ifqXH1HpmDD1c6yuNqTd0vk/n7Dk+y4NK48SXufR/T3qc+h9W6d4clxirSlx/wDb+5x8vHrzHo3HH5PH1y9v6KlKmTcvc8/0n1KPqPR48uODinHf6+V+qNUpXI5a8j6dxuqeU9E3PuQuSdchxx7k5NqMFzJi9q1pKcqEzuPT4pZc7pJajdOR4vr31Z0npcnHAo5Mkf8ANJ8foj88+ovrTrPUu1QrGopq4rZWOFvp2cXxs89W+I9j6w+pMzzyxxzRhjg6jjx7Pzzq/Up/4nbN3NVJkOp6yU225O37nnZsjlJuzr4uHXt1cnPjxY9ePweWeTe2SyZdCd18iPbOqYyPN5OW5A5N+Dm2FX7HN7otgCQasaOjkkxKmJXGkGo+bHjB9tDLHYttccN/h0Ix4svCEW+RI4nV1RSGKTetEWunjws/DRixQt0zb02DFJxU5qPvZlw9NklxZvw9Bkk1fdZz55Se69T4+N/+L2ukyem9GrUpZ8vtFa/ubX6p1GaS+zjx4I+HW0ef03QrDUsqqt7Hy5LXZBVFcHNqW+HVlqT7ndf1Es+ROUm0l5fkzKUXKpfsdLaXuT7e16NJNOa0yfuTk0no6T014Elr9ypE0JPZOTdDPR2qetlRnUrfAzYsn7BTGkvLKxpErd6GS8gFrQ0WSvgZCNVOtWFEvYPdoDU03oM34JJv3B3O+QLYzZOUtCuWxW9DkRaLdok3vkfhMnJUUmnT3ycuUTj4KRrQ0U0hWPyw9oJ0g1tqiOSNmtx8oScbXA5UWMvZ8HFXaZxW06BTOUrIXo6LI06pWqOysDNjmaMTsmtcWmG2asEmlTMuJ7RqxyijOtotJ7Ebth7037AtdwjNGNjKNMaC2XjG60K1WghHQ3YUXI6ikTsJxj2jUOloNaFsyx5ootIWvgL150LYUsbup2RcnrYrensC00xnYmTKn5Ifda1ZnyydhoaaJyTWmZ5yvgn3OhHP3KkKquVRM0nbOlkttEZTp8lyM8lJVRLyC2GPyVGWSkWWjKv0IVodPWmCV1LZaLvgywf9y0GTTbcNeSi6n7Kk6UqXBiU3w2crb2TYvHxXi+odTk6jK5ZOX49kedlmkj6XN02HI7lBHgS6TJLqJSljlGDeteC8bI3vJcvEeZO5v/2DHA5cLZ6Uejal/T+mjVh6fH06781tvXaXeXXo8PjdrvJ5H8lNxclqgSxYsca/qmbusy/cfakowXt/7mNRUU/b3HMrfZcnFjL4Yp4tt+CU2lqJo6ifd/Rx7mVxbejfG/t5XyJ1usUmgS0uC8cT8glBJUzTs5LxXW6yNNts62kWmlbom4l725csdeirkDTYVp7R0pOvYafx5TlHQtUilPgDQ9ouJErOsL5FrfI2djr0A7dnW0Mh7qKQy0tk0K070K47VMrPTUs3NPZbD1EoqvfwefG0yim1ZFwlbYc+WPl7vSdcoY/yerNC9SdPH3v7T8ex87HI0lvRbFPvVt6/Qxy4J7d3H/IZ3Ubc8pOf4ttP5FnGSq1QI5+2LSa+Bo5vu405P8vd6DWmnfHP8pziqvf6lGlGDlL+pbJZJSlGSjVoR907TfKK0yuUl8Q88151GP8AS0aukydvURjK3Ew48fbOLfCZtxZlijkTX9S/F+xGc3NRt8bOzLd8P3f+GOZdX0axwyueeeFTlj/1U+3u/XhM+xl0eXufc4wr3ez8S/hl1mfH6op4crhkxQnKLT8U+5f+/wCxuy/WvqbnJz6hZov/AFI87PHzptyfEz5eS5cdmn6j6l6j0Pp2B96eXNx8I+I+o/qlyx/aWVWt0k0j4n1L6jzdTJvvat7i/wD2PA9Q6qWWTuTftbsrHiuXttx/H4vjztl5rd6p6pk6qUrlGrv8Y0eNkzteRJ5bXyZsjZ2YccjHm+Vb6Nkm5bJs7lbC1o2nhw5W5Ekq/Q5LdD1caE7WmNNxMk02BK2Nur8hjFJbErrt3ZrkMYMdQbTKQ/HlWTctN8ePaSTRTHdqzViwQyuos2Q9Ol8GWXJJ7dnF8bK+kMM8VVNNfJu6XHgnTc0kOvTqpKNs14fTm9dlfoYZ8k14r0eLhyxvmPQ9P9MXUf8AblDt9+5HprAsOJ4sOJZJ1/X5R5eH01wdyfaka124V/ht3/qs5ru1vndT2j1cbjCVuTa38GKWuDZOb7GlfBlmjTHwwyu0pSTSpUCUPxi7tt7S8AlqxVcd20y2YZYpNVsnfjQZO0xFdlRNCaVO/BN+4742TVt8aKRQByFo4aNOa+RorYqqxlzsDPwdfnwBsXuEo9gbuxG3YGxppm2mgSlSElJ+4sm2CaaxW65Fv2OfyUmub+TrtbFabZyW37DQZbHim3oSOi2JWIOhrkpWzoxWxktAVI9CS42UkRyOxxFS7vg4Ol5OGl5/da0MmZ1IeMirGmNaIs0Y5dpjUtDrJZFjfHJ6Ec1vZWGWndnnQlbNEMtKnsixrMtt33E18lMU/wAlowwyWqo2dMk6omxpK3wnTNEJJoyRx93DNGH8VTMquRogq2Wa1ZnjNFk7a3okaNVho6KDaAwa9uRZryNJ7sjObv4AOTSJ5cm9cCzyMhKW7HIByTaZylfkz5cm2JHLRekWtWTSM+TJekhZZbJy2xyJtc5bEbbfB0pJMm5O+SozyU7h4SIIfHLt5GitEWmG0iF/I0W2LRLxl7DxmyMZIdS0JUXjPeyrldbM8eEy0fnwJUisHuisd6EjtrRaOnwRTheq/wADp55Yxja4/U+Wyzk5NybcpbZ9vHEsuNxmk4tUzwuo9DyyyPscKvWwxsjfjzmtbfPTilFyk6RkyScrSWj2/V/T59LKGOc4yk13NLwYcHTOU6aNscpJtVxufiPM+02/yRqh0f8Ah90tI9VdLDFj7s0Py8IzTzx728yuNUoxH3uXov8AT4Yecnl9TKMIuOOOvcwbbPQy43La0vC9iUOmk/BvhlJPLy+fiyzz8emb7d7ZPIlwjZkh2NRW2TeJR/KT/YuZOXPh1NRha0I7NOVWuKINOzSVxZ4a9B3XpHSpJeWd26O0Uzu/yRLdsD9h9AcWrbGmwrEaGbF8jjOuQL+RZbYOCmdy0axk7ESsaKpi0Jbaft4NEY0uaRGJWyK6OPU8ulT8i9/i9Ab2BxsSrb+F8Mq/QEp9syNtcDrdSlyGlTK60rDK6fcqVjuX33SdKOyH9VhwtpySRFn5bceV3p9z9BzydLi9Q6iUXrpnnx+zcWk/9mePkzJJ2z2ug6mHSfSU3KXblby4Ip+VKMX/AMo+Xk3JnJjO1tetnnePwbJk7mSnvkbtfaJfubSacueVy9kbpk3tlasEYWy9setpHF8rgZf0sMri2uQJNsNjWqSOpHeeNFOztfA6V8LYWqmFvioqOyyimltFMcO509D/AGG9om5N8OG63CQg0/g2w6X7iTTEwwa01s9Po8UpU4tV5Rhnnp3cHDL7YodHKMrSPQ6RThJRbaX9z2ei9Nz9TBzhjUo/D2jbj9HlFpzil+5zZcu/Fd2GGOF8Vl9OyJT/AMfEssHw06o9yEemcreKeNV72S6fp8eCCUVcvngbNK5d0tGPujO7vhkzLd79tmXMndLg152ndGaUJdrZcQzSfK8Em1uy/aklfLJ5YostIVTvTIzei+RVwTb8UXE2M9Om6FlfsVkluhXGytp0jJWI/wAdJFnpiT/J6Q0WJ8vZ0qC4v2OaVDSRJfsF+BtAlsY0WL/sczlyc1b0BBfFgfPwNIV7TAUjf9gI6QOCkV17OBdsagRfI/A0YqgJ6KQYDQdtarRTFSCk3wNFUtiGjJHM7uWtaB3Jr2DZWIyk02qJzloab3pkJydFRnU23ZwXKK5OGjTzGzkxE2GzSiVVSGjLRGI9k2LlaISrgpGbszRZWGibG+NbMWuDf081FI8yMqRqwycqMq6cHr458U9loyvkwYpJeSsZtcMzsbRugy8Mi0jDDJoqpeUQNN3ffkVujE8skvkpHJa2IaaVLuiRyS7QKXklmbbSHBomSXkzzyUdkk1avZmySfdTLkTl4NOVsFiRewPyWyouewPI2LYjbsaKdy+DhE/YNsCMvgKJ93yNFsaTp72PGTJqhk9gFou0NFoknRWDTJOLY9tGiO3RnhraNWJaJq4viW6NMYkccTZBpIzp6VxyqFFMce7nyZoO3zs0Q7l5JLR8nSdP1ElLLhhOVVbR4vrP2ulzKOLFCKir0j34alyZPUvT8XXYqyXGfClFi358tePk6V8P1fVz6vK/7a4MmTD2q6Z9n0/0z0+Nruyza9kjz/W8HS4OoWDBjp41cpN7bZtM5PEbSzk8Pnun6bufdPS9mU6hrs7MKXf5l7FM7cl+OjPTcoxjtlb35Pr1nWPPmpRtLcvclkxtc2eusCimnt+WZ8kVllXEUa45uHl+N4eTLHKT0tE3Cm0el1EUtIxdjk6V17m+OW3ncnB1ZXH2BKBqjha5A8bltJ0aTJy5cVvtj7d0CSNGSNLXJnaKl25ssOvgjViSLKLp3wTcfYqVllhU3yhX/Ux5aZ0YlbY2OhyOkBKnwN3CtXjNOWmN4ElbZ3DEuXQuWwqbb0hXsMdINHLdi75Y3fUafIl2w/5k2I96WglSXlmvo8Sn1EWuFz+xgi5dyf8AY+i9Ax444c+TJSVdik/d/wD7WY8v2x3/AA5M8vP4bvqPIodRHpcTvFjUJ8f5nBHkKN8mjrczz9TkyyduT5+Fpf7UZ5T/AASMcJqadnJe2Vtc1VkGuClyevAFG3TLZ3z6H8KEvdpFKilVbB270GzuJErXyFIoo1Kys8XD8MLkJxWkUe9cbDgxv7lNbL4I1KkXlhcJqSM7lp148G5MkJYKpq78mrpsUppNLXlGrDh+7Huo04MEsbtcPlGWXI7OPg1dxFdLT0ueLNvS9C+609eT6X6ex4s6WLP0+Oarui2to9rJ0PS4knjxxjL2o5suSrvLjhl1seB6ZgyQn/hOUUuWj1czTklz80aO1cR0q8GfJGm97Mk5597tmyRUbojNKvcvlkrSZmyuteCocZ5bdPgjO60aJ7dInKNRfuVFMUle3oSfBbITlxRcGmebvbM8/wCo1OKd+5KcfYqUrKhLhCu/Gy1bo5xVlbLTN2W+Ng7KZokq4FlHTHtnYi1rbEkh5KmJMcLRGhdKxm6/USXlFIvgXpgu+BbflnX8jSZr3FlxoK/UWXKqgLZJcnONjAKRfJap7DsLd3aAk2wLRoq2VhF2CEWpDtpMW1dVoJJC5NLQsnSuyTy/uhQr4G2l8CTyPwdkmnGiMmypGddKT8k5y0HuROT9yozpHLfBxxw0vNQyYiewp7NLESqqwoRPQ6dktIN0XxysitlYaJrfD20Q4dmnBKlRkhItjbZlXXg3xlorGVGTE3yy6kZujTRHIq5LwnS/U89vwaO5pL2FYGiU2wRnWiCyNMaMkxaDVHK6DOVwd8mXu5RTutUn4DRIyuxJR2Plk4tWgwakit6TraCjTHcNMt2oPbfAbLoyduxXE1/bq35M8k7HKzuKVeyOaKwj3DPHXJW0dWdqvAy9h5x2Tqg2mw1NchA9hQFo8FaLQWyULNUGuUTVSK4kktovCS0Qxu0ysIk1enoQaceQ25GWE5dyXg146aM6amNOzXjkoqjIpNeBe+Xet6FRrbf3pu0Xxb4Rgxc8m7FKotWSViuro83r/RMHW5pZnN45y5rZu7/yHU21pWIpbj5jysH070kJReXLOdP+54XrfTLp+vyOOJY8d/gkvB9jJOtqjF6n6XH1GMW8jjkgqXsVMv21w5LLvJ8LlSlF0v1M046Wv1Pr4fTE5UsmeEUv9KD656L0vQ+n4uxOcpv8ps1x5JF55TLw+Lng+5Taaj/yTyQSdRWlo9XJDvkowX6I0dP9P9Vmm5Tg8eOMe+UnxRp9TTLPjkfOLp5ZHrXuT6lfa/FVR7GRwxpqCuTMkPT8vU5YxxQc5TdJLyzTHPz5Y8vBJPt9vHhjllyUkCeCpOtn0XXemy9Nnl6eVPJCXbJr9OBfTfSeo9R6iOHpcTlJvb8RXu2XOaOS/C8br5qcHwl+wMijjx+O98r2Pe+pMHTendTPD0nULqJR/FyitL3Xzs+adyk29s34728uD5GOPF4nmpdoVyx2hoxXaa7cHUrX7CMo/YWWgKwt0qAnoDYPKGWzpjKxUtjxsVOBQ0Ve/AVFvg09Lgc5qNNt+CblqNsOO53UP6f0kuqzLHBO+W/ZHq5orBih00OE+6X6lsGGXQ4pdrUc89a8RM8oydeWcuWfa/4ezx8H0sNfmp9rp+wyxNraqy3ZqgpPtFavHj8+WdxSnrZzjvg0QxtzQ7xPuSS22HY/p7Z54P6XQz6d9tqL9zdnwNQT+DXgw92JedGdz06sPjzLw8uOByxp1svhxOePtrhm+GD8ajF65KdPgcG6RF5PDfD4+rGP+VuSceDXDp24p9vB9B6X6K+t6TJmjqSnUU+GjVH0PqILt7I/rZjeRrjlx42zaP076Vh6vFljNuE4O+5eU/g9T/8AD0cc9ZFKNVtGn0rpP5FSTacp1dHsJd0U+bMbbXJyfIyxy+2+HmdD0UOjVxbcuDRnVwRXJF2taM2aSsTPdzu6lNuKtGeck9mi1JGfLXA2kZ8tOKfkyyNWSm6X6GenGWhxrEXpvRGdybNU9cGTK2m7Ki4zz+SMrb0WkmmmhJW0ilINOwOD9i9WvFitPwh7Gmft90LVPgu4t8iulyPYsSq0I9FZKuCM9sadJS8kchWapISW0XKzuKMkqslN7LSVIjPeyoyyjpPQqOb0C7KRoV5OpgtoNjKwr0jlzsLAgLRuUPFpCJ+b0dKQHpojtiuO9i43ux3LvEEpvVEW9MpN7ohkdFRlRm/IHLXIrYsmUzrpO2Iwt7Ek9FIrrfujifccPSdsIyFQ8VbLRHIZAQxLSQ0eSyf9iUUUUSK3x2eL3o045Vsyx0VhLRFjo48tN0Za0UUrMUMnuXjkXKIsdMz21QWtlP3IRyaOc74I0rbTGLpvwNEnilap+xaFPQj9hKO78D49SVlY47jaEhBXsWxpWUVJbiRnBRejZDtao7JhUlQtjTGnYylTpeB5Y1ElJjKml8kpopHfyFxVcD9J9oRVFEvcChbZVY97DZaSyRTjtGZxtm11RN472qHKnKMyiFRdle3nQUktj2zsBKmVg0Tr4HVWAkaMT9jQtIy4ysMluiVNWPbTLLnRkUqRfHkVU/JFVppjb5HSSIQyOyqbZNPS2L3rRdZKeuDOn2oaLt6Emxq1KNlYOo6M0WlHbGnNtUkSWmtz7l+h2OVXvkhBvwXgrathS00KP49wcmOGfH2ZYKcPZjuK7NMEE7+CUbZ8HpvR4sinDp4KXuehkgsuGeN/0zi4v9xIq1aKxqqY9s8ra+Lw/RmSfWTeXqYrBeqWz630j0TovS4r7EO7LX/clyarqklv9DJ6j6v0vpuF5M+T8l/lXLK7ZZeCyyzz8Mvqn090HU9dPrusm4YtOa4X6nyP1Z9T9H0nTZfTfp/HGGKSrJljpyXweT9TfUvU+qZp41klDpU9Y06/v7nyOfI1b8s6uHhvvJlzcnSfdUs83KW93/sQkqOk6lfk7m2ehJqPHzzudtIwps6thRbH25qhJMs6ohPkUGU1E3yHwdy/gZIusoMN6ZSKYsVs14MTytRxx7pMzyunTxcVzuleg6afU5Ywxxtn0PTdHDoe+Xcp5mqT9i3pPSPpelhUayz/AKn7L2Ncund8Uzz+Tl7V9H8b4k48d2eXmxxSlJtu2/cOKFttLSN0umlCPd5bGWOsXal4I7fp0/S8+Xm/bcsktcFI4Ll2o9Pp+mqK7ldlek6OWfqHGEG3yK8hzimmLpulSi3JD4ul780UlwevPpGofhH9T3PS/QJZugnmSrL/AJEzO8i8+nHj9z5LJ07fcqvZ6fTdBKGHG5waUlcX7ns9N6Jmy5nB43Gntvg+vj0GB9PjwzxqUYKkTc7Yx5flYcV8eXxvQ+gy6rpMmTFqalSvyBfT3UfdUZQ7Ve2fdY8OPp8ax4YqMeRZrRG3LPnZ23Xp5PT4I9N08MONaiq/Ua9F8qrgjJf2Yky781OSXdo04pdkF5IJe/7DKVKqA75Pml7cGLLFNvdl8rb4ZB6uwXhNIyl2ukiLp7LNpNsg3Vt0DaI5IVJvwZ5S3Rpm/wAfgyS3bQ2mKWSTsyzdtmn+q0yLxpPkqNYi+AKN6He72dailXIHISUOxJtbEe/BXI3J6Ecf7jipEpaiSlT5K5NKiM/Iz0m3dk5PQzdEpP5KianN0yb92x5MnJlxFhJtPyRfNDvbFr3LjKwsoNcCSb8FZNsRr3HEWEfJzYWgUPadBbY6joEUr0P4QbHUKFqink5xDZXEsHSG7qQri+74BJrwCdFlLeyOSQ8miM3bZcZZOcrFbOfgDKZ0GLILEnbscZ11WccteTikaYoooKuRlyOjEUUSvgWKstBURWuML2tMpBU/cavc6kmidt5jojWwJ0PLgm2EF8KKZWGQydxSMhaVM22OTXwVhK9owKZfFlom4tcOT9t8ZdrKxyxRgea0J91p6I6tfqSPax9Uo8Ky0MkZu6o8XHldI14cyil7k3FUz29Hvp64GU3yYHmbfI8Mra+Cep9mpSvknLHpsRS+S0ZprYvRpJUN3VQ+RJK0RTsftNXTVBTXKZHuSB3qr8hobPOPlHQ0mK8h3cMnPyia18juSsDrmhorr0CraBd6oKdIBFk6QY86Jb5HV2I9NCbfkdN9vgjB/j8jR4puhU40Qk7Rqxzqr2Y8aadstGTctckVTSp26ND0iGCG+6X9yzyY09K/1IBots0Rxtc8eCGLJ2tOtG2Eu+EU0tvTFU2FhSku40wlGVpKjNJds2tFemb79pu/ZCTl6au6kkhu78djPpdOayKC9sjo8/r/AFT03oY1n66Hf7Y/yYdbfTDtK9PCpZHUUQ6/rcfp8HLPLHFL/VNKz4r1T6lwTTWDqOukl471Ff7HxnW9XLPNzyzk43w5W3+5thwXL2nOzHza+w9c+t+vnKWP094sUF/mht/3Z8d1fqHU9XOWTqs88j5e/Jiy5W4tR4fghmk67b0d2HDJ+HFy/Ik/qpl6jdIjO5W2ycVUu4EptvZ0THTgy5Ll5yJN7Y+PUd8iuLbHrtRVY47l2nN/kGGwSTbCvxQJ/I3umCWkzpO3o7JrGA9pIpGNuydpDRbuh1GNkWuCfufWfQfp2TruvnKEb7I2kfKY8d0z9T/hN0rhg6vqnpOoI5Pk5dcHq/B327a9NvWelz6fPiwxg5ZauSSF6vovsZo4mrmlcv1Z9rKl+dLufnyTlhxzn3yhFyflo8rs9rH5d/MfFdT6bPHhx5cypTdJfBp9I9En1fUKXbWFNdzfsfZSxY8sO3JFSS2rRfFjUIqMUlH2QdqjP5l66k8vkc/o2Z9XkxYcL7e99r8UfReiei4fToylL88uRfk34PRi+1llJUPbl5fk5549fw8v/oXT/wAx321Bu+09X7cccFHGkklVIClZ0pVoHPlyZ5/2pYcuytqP7Eu5IV5AKzZ5zshOdIEpbsz5cmxWtMMRkrbfgSSul7CPI1+gHk0JvJXTkkqXJCUt+4XJNckpOhtMYecvxZGbWqYO63V6JzdNpA0kNkpp2zJJ+5Vv5ISdsGuMCb09GZ3ev0LO9iVXI2k8IJdrZHIrlovl+PJPiINIjNaZPkpJrYvge1wnx5Elod6olPYzJOSa5IT40Um6TtIjJ6oqBLi2SeismRky4VhZsi22Ua8iP45KiU22dY9W2c4quBouO0wStFpRVEpavQ9puGiON0PGNICWgpO9hsSB2pM5jPSElsC06vg6L0cmL50VEWOk+SMtsd8iN09DjPJObVk5bY7VvYrRcY0rCtnONVYfI2Vjq8k5XXgd2lQjZTOl/scBpt6OGlk5GXIi5KRKqcTxKxZJcFIURW+KkQi3SsWydNe2jSauiXlhbtitjkRa4ZMFnfuCdmvYydCcMN7BUqsWNbJp1QbJ0uZr45cFlkrRlT0Ndi0uZNUcm9F8eRqzFF7KRk60Tpcybnm4XA0cnlmKMuLNEEmibGsy22KfdFEpvdWTWRR0Snl2TIdyispP3OjPdNkZZNE+6mVpFvlrc6fJXG3Lk89Tp7L4ctfoFhytLGSuPOiPdv4KQlSSskHVJ7Obt6Aty+BkkCjp/ihsdSloX8ZUkacGO34JtVI6EXukHtrRSUrvt0kSduXLJ2elIW2asC7mqXBngndI3dNH7aUmibRpoz4O3tSfiyU4rt0tmqH+Kowcqd8lY9Mk3bTXuRst6edGTwxcnjnkS/0kMnrai6x4f6f9TPajjUVcFSIZl0GON9Z9lefkJTmU/Lxcv1B1CVrHii/0syZ/XPU8qbWZ41/4qjT6n6z6RCT+z0P3JrSk5dqR8l13qUss5KKUI3/THwbYcdoy5OPGbyjT1fWZ5tvN1U5/rNs8rP1Cu0m37ksmVsgl3O2/7nZhxyPL5vledYHy9RKXPBBty5eg5JRWlsmts2k087k5Lb5ozk0tCJNjSVjQjXJXpjrtSqF0g/Yb2aMS5rk1YY43/XLfsRlnp2cXxpn7YPsvROSrXsfTQ6R/yscmPGpucu2Frlksv07l+x1OaeTtwdPC8mRrTn/pXuRjy7uq05/izCeHzL5EyJxo0uChTfNcGeX5S2dErys8dBBNsOZO64PoPpf6fzerzzZI0sPTpSm35+EZ/XegXT54Y4pvLK5SS4gvCI+rO2m2Pxsrx9q8NQK44/l7jqFR2PjW1/uXcmWPHqtfR9O82SEIpuUnVI/cfQ+ix+n+l4OnxxUfxTlXlnwv0F6NWfp+tyq49jdNfOj9DUnd0eT8rk7Zaj3ODi6YaaJNtL2QYyZJS8WNGSOZemmDVo0RaTMUJbdFYSd22DPLFob2gxYncqR3doGfVXuexHkvkk57FnNJAcwUnPYrnSIud+QSlpguYHlMzZW27HlLVWScqe2DTGadK+33Jt0tDd/4slN6G0xhXPixcjsnJu7Ec377E1mJpPhpiSlRzdvkSQL06UiTf+40uNEnzbGuQHK1QrlSs5ur+BLsa4ScnZKT8jy2JJeKBcK67fAtWh6pUxZNR42C0Mi3yRk6/Uplmm7oz5GuUyoac9slOm+RpS0yEt0VIAkyUuSj1omy4mllbAMwpc2MtBBXyc17hgvIz42G1aT4EkkyromEqbC1qgMp5F0UnSclS5EbGmyDbvY4zp265EcqEcthvn2LkZZUJSdv5E7mgz4Qv6DZ0RGuBxXwNnQfyBnNMBTOuEY1/IshsqW0cA4pLEnbKx0SiUiyqjBRPQ68Ekx4u0Q2lUk9aFC3oW9gdyEUZiWGkXIa9wx3yLbYY2PSZTXsCuwpeRktCXtyGXAApiVKdDIVB8iVKpHkpF0iMZb4HUvgWmkyWi9Foy1XgyqXBTuqqJsXMlbQkhe/QO/YtDsa9AtbsRzTQncudjkK5K2mUxyrkyqXsMpOqYaEybo5LdFFKmY4ToupJk2NJk0qfllMT7m7dGeMtVRTH/VomxpjWuEVV3s14mouL8mTFFuSS4NcIUuUZVrD6lJ68lIYW1SDixyptr9DZhwypySTrwRapOGP7ceLK4YZMkkq48FIqXLRswYZPFNuTx2tNcom1Nvgs44+mxSn1E440vd7Z4/V/UeHFFxwKMvmR5vq3pHV5c8pQ6uWZN8TdHnP0PqFCbnXcuFfJrjhjfNqJde4PqP1D1OfuX3pU/8ALHSPJydZlmkr3+tmrJ6T1EG3NwgvdsxTwKE671J+6N8JjPTPK51mydzk++dmeU4p6NHUKMG92zIdGMed8jPV06ctfJFtsaSbehkklvk19OC7yqfaUhCwUnL2HrwrC0Y4T2WlevYfHDuklQceNzdJGvHiukmRlnp08XBcrtH7LUvxt+56XQenS6jPihTub0W6Ho3ky48aVuXJ936J6ZHDkeaUUv8ALD4S8nJy82pp6fH8bHD7sl/T/Tek6dQnkin9uNXLiPuz4n6v9Uzeo5smPCnHoMXEYqk/k/Rc/TRzY5Y524vlLyfIfWOBvHk6focFJuMssl/aMUY8GX3eWfPN4+H53lV22QivyZ6/rHpeb03q302evuRjFyXtaujy8lxvVM9TGyzw8Xl47Luv03+FeXDP0rr+nX/fWRT35VUif1P0mH0vD1WSSWbrMyqUktY4v/5Mn8JsHfn67MsiUorscPLT4Z6n1jglkw4fTuijKeXPmUss3tt+LZwZ3ry16fD93FH5pnjS1X7C4kvOr1fseh6n0j6bPONNQtuN+Y21f+zPPX5S+DtxvaOPPHrnt+w/SufHm9D6X7Mk/tx7JV4aPbjLwfHfw76bPh9Oy5pST6fPTiv/ACR9dC21Z5HJNZV6+N3NtCdrkaOkTTrj9AxZCdLxb58FVdGaMvA7y/AIsXc6B91t14IqVrgW64YDpF3J9z3yCT8Mkn5s5z1wA6qWTnKv1B3CSdbBUjnLZKcmmNOXFEJSBeMN3+EJOb3RJya2Tc+RrmJ3LYjn+QkpV+5OU6DTSRSWQDlZneS+TozHpWlr8it+xB5bdMdTS4Bcg5GmmR/yjOSl5Jyv9gVIPLqgPTvwNHYZL8NiVEck1aTZGbTZ2ZdztaEf9O2ORcSlTZmnq9lsjRmmy5BtOTpaJP4HkxK2Wm0kuTuGFrezoQvZRexW2M4JoeMafAZKmRtpJpCu1P3Ft2UyE0hwqaMU1sEo2c2kqCn3JsaSeP8Agk1yi7WiTWm2VCsRlRGS0WkSfFFxjkilTs6WloMtIV8FsK7lHJDrgVoE0rAFgGzpZCe5R8C0lwUzyTdA5GYrGzqblvg4Y4aNsVVwOhUMjSscaKHj+pJvYU9k6X2WQWJFji0fZzFCwDRa4eIo0UBynQa0ckMSvZa2hqGSbO7aEewOGSBJAty4HXuJEahHsyDbEs7uFpW9nTB3COYncPRbU8gbpHJ6FsBs3drTGTJKrHjQUTasZexfG3aM8VRpwLfyTWmNu2rAk5/lxRowRTltNEYdkNPcikcjrSMq68fDfBxUPkvhg50lHbejB0z73TPSj1UcNY4K6/zGWTTbVjl2a8x0a+mnJzpLbMnTJZJ3V72a3kWF/jVmVVfTZ3QxW8it+xmz9ZJril4owZc7ldtmLrOvx9NC5yt+F7lTDbK+PNa8+dRuUpJJe54vqHrUU3HAu5/6meN1/qGXqcjcm+3xFcGPtll1wjow4deayy5vxi0Zusnmb75uXwYss5S86DNxx/itkJylLjSOjHBycvNdaLPnnYlNjqNBddmuTX04rLl5qTVaXIK9x4xfnkft9x7KYW+SQg+S0celZTBiuSv+xZwvJSMrm6+P4/jdHFHthpfk9G307pXkzK43CP5Mp03S9y7peEfR+kdEo9HnnJf1VBHLycmnq8XD11aX6b6N5OtlNx/pTd/Pg+xxYezFCP8ApRi9E6RYOnuWpzd/t4PWxxff2+Dlyu6jmz+7ULGHA3/T45c+CTSUIZPuSVctcF8OJ38Ho4cXuhSuLkz1HkL6T9P6jqc/U9Zj+7PLk7m5I+J/iJ9DqEJ+o+j432x/7mGK8e6P1furHJJ0RlOMI1p2t35NcObLC7cWWN5Pb+d/pb1eXonq+PqKbhfbkj7x9j9pw4Olzxw9VjSaku+LXm/J+e/xE+k30mefqnp+N/y033Zca/yP3/Q0fw7+ouyK9M6yaUOcU5Pj/wATo5pOTH6mK/j24/ZXtfUf01D1TquinFRx48fdGaWvxT0v+T4j6r+mcnpOaWbB3ZOjk9PzH4Z+tzf4u+CWTFDLiljyRU8clTi/KOfj58sL5dWfFM55fnP0H60unyr03qJ1gyu8cn4kfoWO1pp2vc/K/q30HJ6L1iz9O2+knK4S8xfsz7r6Q9bXrHpyx5HfW4Y1L/yXuac+Ev34lwcln2ZPc7g91S0Z1Pexu7g5XX1aFIezMpbKxlSoE2KxlvYJMWPD2B/NgnXk0Ww1sTwd3UBjLgRzSvZPrM7wdNKUMTyy9k60ZsfUw6jEsmOVxfj2Hq62MfN00vIn5IzlbpE3JJk8mRX8hGsxO5basi5ciOZKeW2UuRWc9aJ95KU7J27fsGlSKSkrbTOUtOyc2nECaSoFyGb3o7ua87F8g8gpRNt7QX42C+1Au7EDp0LLJ+AJy7YGWWS2/YDkNOfhEMz8WGUjPknbKkUDdmfIVkyOTkuEm2Bct2NNVx5JpWyipuR4SS0Td+ApOwE9tCkiOSTs6AmZ3wJcoN9zBboWL0B8DTaK+TpOkJfNiyfyVpHY/dfIs77RL+TuUPSexXyIwyu9iSbsqM8qEkTekyjehCmVLG1Hk7zsEvFHO/JTO1zdvRz4OSBY4muYkuQvwLIbO0r8k5OmO9WSm9FRllQlPejhNvg4eme02tIB12BvZbGUQoUZNgNqRHEjyOhHsDkFHAlyQyTsC0MtgNqR5HceBcW+S9cEVtj5KtCvbHaBVCUCQL2US0JLSYl+iBT2DkDQxs1iSkvBztE/IaFyUe+BWcmc2Acn4CntCpPYUqARRL3Gi98Cx2zV0+Lu/cm3TWS0sVfgvF00MoPG6lG2BwcnwTa1mOhxz/L8jTi/JUhMWFRvv5Zr6SMU7a4M8rpvhjfypjTgPhhOcrXuWeNZMqUeK5NmLp1ij3J2ZWtdDGU8MF4Xlkn1EsrrwLmzOf4+ESUvtq0rYpBWidQhJuSvwfPdZ6dmz5XOWZNs9GeZt02TlkSZpjvFhnZk81elpL8pq/cz9VPDgj9vF+TXk0eqdYlB44O7W2eNCMpTN8Zb5rnzy63WJHFzldaKdijSZ6HT9G3ic5/jFbtmLO13Oi5lv0zvFMZuoZKt0JCDb4Kwi3tm7penbxSnVRjzfuVctRGHDeSsqxqKfudixuTbaNMoVUVyaul6dynGEVbbM7nqOrDh3dIY8dRujX0HRvLO5BzQTz/bj/QnX6n0HovSK++UXS/3OfPOyO3HCe/0j/K9ubsSd6R9b0nTQx9JHC14TZhx9On1SyvwuD1YLj3OXK2nzcnaTS+OFP4WkaKajoSCvyaIRq62JwZZeV+lVpNm+El2q0eepfbgvktjzOq8e4OXOdlss9KPBnySjHfP/sdKfc7fgydRN38ewzwwDq3DPgyYsiUoTi4tP2Z+IfVHQf8ARPWZ4McpfaX+Jjl8H6r6/wCt9L6L00cvVXJzdRhHln5J9aeu/wDW/Uo5oY3DFCHZCPmvk7PiY5W/4Y/Kyxwx3Pb7T6L+q312aHQ9fL/EarHkb5/U+2lLtVH8/YMjUYyxPtnHa+T3el+p/UF0yfT9Xlxygu1xvu7vnZXL8Xd3irg+XLJM/b9a6rpcHqPTZOn6mKliyKnfj5PytTzfTvr2SPT5Zf4E6vi17HrQ+teuh0eDJ0+PFk+3HtyqW5SfufJ+terZPUuvydVnSjPJWlwh8HFlN45K+Rz442ZR+t+m+q9P6v0v3+nuEuZ43zF+6+DfF2fkP036lP0n1PDnyPu6fI+2avlH6t0fqHQ9XOOPpOphPJNWocSObm4bhl49Ozg5sc8NtkVwXxLuSSW70RjUYylkkoY4q5TlpJHy/rP1/DoZS6f0WMHWnnkrk/0MsMLn6Pkz1PD7eHRdQ02sGTtW2+0zdReN1JNP5VH51k/iB6xNSrq5/np/I/VfXvW9H0yxRnHqupe5ZcqTUH7RRt/psr4jD63WdsrH36dqxHJL9T8tn9feuT/r6mPb7fbSRbo/r/qotLrOnhmjfMfxY78TOek4/N4vy/SM0ta5R8fg6uXQ/V/UdDF3g6iP3VH/AESonk+vem+zL7fRTc3wpSVWYPpTpuo9S9YzesdVaVOMdUnft8Dx4rhjbmu8+PJnjOP9vtHMjKf5DSdckZPejB6ENKVIi5aBkkyXdQ9Kh++2TlPbElIEZIejUvXJ3cyXcN3Ug0qKd2vk6FuSYsJW9oLaT0Kms2q2Sll7Wyfe2uSWSTYtKh5ZG1slJ0uRXOvJKctlSK2Zz07IykuUDJwTKkSfvROUq+QdytCOVsqQtm7rGSRNSS8BTbfOgB3zoaMd1R0GkuB+6kIwlUVwQdN7HnLuJpWwMJreiUpeB8j3ZnvbLkZ5UG6YJSObROTsuRjlloe4PeSbFbZWmdyWlLuEkxO9gt8hpNyMm0K2kjr0I3ZWkXLR79hW/fkW6YrlsemdyM5q6ObRNS5AmPSLke7O8AToNgnZJ8GacrdGmfBmnplxGVL+jOOOGz2mggSCi2MctD0Kl5KJWI9bBcjo7tDwLZaE6jhq0BgtIeEbZ0YlscUmLYxx3T44FWgwr4H0kZ2uiRPtEaLOicnfAHfCbbX6C82Fo5IZb2WhJvwVqybWwCbugRT8lGtCqL8DGg/QV2VUbVVsKxoWz61NcUUhGwrH7lIxp6FavDGgo1RoxtpaFii2LHaTZFb4z9L4fzX57ZvxdNxKMbRl6fE2+NHpKUlFQimomOd/Tr48f2lPpqrSVlPsrHiarbHxYpPJG+LNGVKWR70jPa9O6GEYJyfLK9Tk/wANxWiMsigqS/chll+P5ci1ui3wRTSuyefJ+NILX4kMv/a1zZpIzyqbd9zozdRObh+HPBolLtg4x3ZFqzWObPyxYvT5zleSS9zZi6THjelbKY6W2wZcjjCThuVDttRj4YfUOpcpfbi6jH2M2PC8sr9lZaHRZZ7kqfOz1fT+ljjtP8pS0VbMZ4OTtd5PP9P9MydROLaccfLfubPVOzFJYMWoY1uvc+kw44Y8cW9NeEfL58U+r62fZFpdz37mMzuV8umSYTwj0+GWVy7Fbqz2vT+mePH3S/qa/sU6Loo9Nl7ou9dqPT6fF3O2uCc8jxung9L0WTP1TilpPbPqulxLFjWOPCJ48aTfjyacG5e5jldquXjTTDGuUbMcUmtE+mS7WbIKLejOsMsj4lv20aVtUnolGCqrKJxxp+4OfK7dNLtrwBdzVcIRZE2Sz9R26i7GJjb4XyZO3S4MObPUtckn1Fydnnep9bDo+jzdTNOSxxbaHJu6a44dZuvjP4k5r9a6VzanihhT7b82fD9TlWScnSTfsi3qfW5eu6rLn6iTlObvfhex585V+57PDx9cY8L5XPMrdegUuyap8j4Mn2eolKHBnk7asN0ze47efOTVbIdQ4Zcii6T00TnkclVIgr72xvHApjJWt5ssppqx5F/K9j97Pf8ASPqPN6Z9nLghj+9i/HucbtM+X7qQFPVJkZcUy9tcPmZcfp9p619UdR61D/1XUyxwir7Iqk/g+a6nrPuYlBY4Rj4pbX7mOMlW2PFJ2ycOHHBpyfMy5JIb7ra0xJTk3vYK+RfPJpJHNc8r4e19MLpX6li/n8KzYXKpRbPv+u+jvSMkXKGCWO/9Ej819Pajmg22kpJtr9T9Wxev+j9TBOPqEMUYxVrJFpnB8nvMt4Pb+HOHLj1nHk9N9K+l4Mve8eTIoq/yekel6B1K6z095YqMcX3JRxxiqSinSPC+pvqTFmwvoPQHkk8/45M7VNr2ifQejdJ/IeldP07/AKoR/Kvc58+3Ted8uzh6XP8A25qRqycWZpvZeUrWjLndPRlHaTJMhOT9zpu2JOqdFgHK+RHL2A5k27bHo9rKewd+9kdUqYHJeOQ0pqhkrhnSyO/YyxlsMp2/di0e1pT/ANhHkSeyMp3+5PJJ1oNK2pkmu7Qnc7slboLeh6G1HPWzPKf5fAXvngm6tjkTaNsDexJSpnXZWi2dP+5RcEE/YaM98i0Oy8WkgqTeiKdtjx0m22GldjNp+AN9tpgUl7gyO+BDaUn+X6kJNpjye2Rm+TSM8qWT8sVv3Fk7Eu9mkc2WRmxG2wryBqhs7QsNiydMRytj0zuWlHIRyEc9i945GdzO2LKQspC9xWkXMXJhg2JYVwPSOx72d3tCWC9Bouynda+SMx/3ElwORNyTbOFbVnFaR2FBFjyOuQoxFIdaFQ9aEuQyZ3Jy0UivIj67KkHwc6vQaFtOjR5KJ0TiNYqfpSEqei6lrZmgvJRy0KxrjdRRzT0BolGVlExH7co+5zSXgN+4HtUB6Jyw9mhqoaEXJpC2ciXah4wS8FuxR55OlTiLbaYaJGMOd2KxkguHsI9bT7Xf6FIw+R443Rph09fknYrWmPHtCOJto040qUaGWNtLtVmjBgcXclSIuTTHHVbOmxqOJN+2hJZJ+yWys8kVHtv4M729syb70vizOO3uiU+oubZHLkpVF/uZ5SauypijLNsee07uiUs3u79jJLJ78CvIm9cFTHTK8jVPM6ITm+G2kK5KK4/cnKbdeSpizyzNNu9DU1z5Ip/kGUmytMuysuPgWPOgW2hl7LgB7aMavk39Nh7Y9717GLBS52bp5P8ADUeEZ5N8JrzTZcrk9PaOxJKqXPNEoblTLxVNdu2TfCva+ON/qbcT7IJeTLgVVfLNipNeTPKqkXXCtcmjBj9uSbaUYqrS8lsUqVkFWnHHt/c1Y1TUVyZMXP5cGvC6lF+ESyyaopxjcvBGc7bbO6jLae9eCCyrt2JnMfyfJOoa/uY8kuKdhzZUl2ryZMuSkkhxrjjoZSXds+B+t/X49Up9D0kqxRl+cl/nZ7f1f6sug9OePG/8fMqjX+VeWfl2TK33dztnd8bh7fdXF875P050iWWW9EZSsebWzPOR6kj5zkzNY62RTKwKsZ43Z4hboFnSfuS1t8Eb2ck9OtHVsuk3D9B70zmPYlbHtpMt0vSZeqmseHHKc5Okki3V+m9Z0eOGTq8M8UJScE5LyjO5zett5w563pgjKv1Hgrkj6X0T6R6r1HB/MZZrp8T/AKO5bl+x9H6R9IdJ0sYS61/fzJ8J/iY8nycMfEdnx/4/l5NW+I+d9I+met9Q6KWbF2Y4t1Fzdd36GqH0Z6j31LJhUfL7j9EilHGoxSjFKlFLg7dPRwX5Wdvh7OPwePUleB6F9O9P6Y1lm/vdSl/W+I/oe2+B37USyvVIxyyuV3XZx4Y4TWKOWVOkZMsrTK5Jc7IZJL3HI0RmyMpeB5yu0yMnSKhhJiXXAPIk5UytELbEcqA5uiM5WGj2t9ynQO7emRUqBY9DazlaB3pvZO2c5Bo5VU9fAknb0cpVGhWLStu7lwJNMHnQZtLyNNqYrYXLfuL7+xWkbFPYyIuVDY5fkw0Jk0waoPf+LRJTA5C0rsfvC3rRG7TEU34Hou5pcttEsjphlNkZ223ZUjLPMr3wCxlxYr5Lc9o8CyaDeic9D0nK6hW9iN7Deic3suRhlk5yQt6Ac2VIxuTr0C7AweKK0z7GvwFOkTbOsNDso5bDaJJ0dYaTclG96Eb0C9C2PRdwfJxzVvk4E7jlyOtk0xkwrWVRPyURKJRcE1pj5NEbg6LoN2S0gjJAjQ6Yj07t0FaZ1sCsCsUT0D3EbXkCn8gDp0yiZC7Gj7iEqydr5ObpiRHbTViXPKkd8jp1ZFy2d9xvQmksxP3seO2RVseMml8iVjdqqKbKRXbwLjd8lpTqKS9yLXRjibHBypvk14sUu3el8mRZHSG+77vgiy1rLI2KcVVOwTyWudGT7sY7vkDydkm7TrgXU7nFZZLd8LwPDO2qMTyKbb4vZynW2ytMu7TKXd50RnL8XFcsSWRV7EpyfhlSM883NuS0tcHJdtW1+gIt9vwTf/JWmFyXnO+BYy3sk3vQO4ekXJaUt6O35Jw278lkrCnLs0LejRDHeufkjBVpGnHXC5ZNbYRXFFIebd0yamotV4Cu6W20Ztdr4uTd06i27MGJS7lSs3dLcW1wiclR6EIRUdr9xoQfPhDY3BRTLySeNOCpS5RjaomR6ioq78j4+5VaZbBj/JO7RSUq8CL/AAeD47lo14/yg6apmCMnJ1eh5S7VSZKLNq5Zu0rSSVE1Ok7IOf5O2Qy57tR1Q9KmJsuZptvgz5s8I45ZJyUYQXdKT4RJzuVM+A+qfWeozZ83Rxfb08Jf0p8v5NuLiud0jn5seHHtWH6k9T/6j6jkyxtY0u2CvwjwpS0Pmlf7i48GTJjnJRf24f1S8I9fDGYR8vz8uXNnUWyUtvZXJGtImjaOHOXeq5cDJi0FIdE8KpgkwRXkLJXvZ8aNOHWv7meOkWhLsi2/JGTo4dTy9r0fqnh6rDKD7XCSdn6Xnw4uuiv5jHHJGVTqW9n5Z6Lhefq8ONJvumtL9T9cSrjjg8v5XjLw+m+Fl34/uiipQSpJLSSAophtVsMXSOWuv14jnpWI5UjptSRObS86AwlPy2Z5ZLkPJpmbK9ukVIZMjtszZHuikm3slPyXBtPlizWh/wCngnN2UIlJ14Iz2yk/knIYSk2lom2PMm0MBfgPkC5BJ0x6LZnKlyBN9yIud2BTp6Y9CZNL55F7/wByEpt+QJoWh3aLpiSbfkXuJ5HrkNC5GlKmL3CoSTorTO0XsMXuyTlQVKx6Lsv3f3B3e5JP+5zkGh2aO7Qr+CV8HOYaFyF3Yj5C3YGxxFpVwzqT5GoHb/cbKlpUSyvTss+NkMhUZZ1CUqYLtWGS+BfGy458qH6AfAXzoFFs9gBvYXoRjTRBexWc2NFottsFgbFbHpncj2cmJbR10Gi2azibezg0NmixrJJ0OnaCxrMlYS0Ui/czxdFL4sixtjk0JjIipUykZJkVtKrHgZMnYb0JWzt/B10I5UByDSbRlLYtiyYfBWmezXVbHjKRO7oZfNiq4tDfkL06TJxdbR3d5J007SKTfsxYyJuVsZLWg0W91aE7KxezNG0Wg/LJrfCtSkk6CsiXLMznTdCSk2ydNvqaaMmXero559UZu6o7/QXu3yHVF5WpZLavaGnmvSMrkFZP7j6pvI0qf4/I16uzMpLdjqfdSTFou5u63TD3KqEULt+Q00PSba5OlV6DtrnQtbA2xorrpncnRWh1HVjSaPgtBE4RfsWimkTa2wxWhBFWu1X/AGJXpUF5LatWvYzb71DcvRXH/VQsfyVJFoYn2937Coi+H8ab0W+43SS4M0Zt2/KZp6enLZnW8benk5JHpwl+NL9DHgwtU9Gju7d2ZUNWKSjDZDPlbaSDil3afAMqjH9USNGxTae+BZZqe2R7+UQyN72PQkXeTulpkZN2xO6o8ceRXkTi+R6PTP6n1X8l0GfqG9wjr9T8s6vI8uSWWbuUnbPufrjOl6RihGTTnk2vej89yTfB6XxMPG3hfyvNdzAjlcj6/qukfT/SUYpK2oyk0udnzfpPRT63rscYq4JqUn7I+v8AqLL9r0rsSfbJ9v6GnPn90xjL+O4f9vPlz/WnwmTkm9MfJzr3Jt2zqjyOT+zrDyLYbpjZnWkMt+CfK5KwFV4+T40lyhpPuktaRtj6dmfpk+saahGagr8/JjUaaszmUroywywkl/L6f6HhGXrGLue4pv8A2P0mLPzP6Pl2+s9P28ttP+x+jY5vtPL+V5zfTfB/4Y0qqGXGqIKV0VjI5nVSt7IZt2i0mqIyWxwRLt0RycmiejPNWVFITSIsvIlOmygjLgi3TKyX5EpIqGnNkpMrLgm1b+CoEZPRNspJbYriMk+GSyPbKzJOXIyqXdYt+QSYPBUjO0ykc50TbAPSey3cdKWiaYUw0Ow3QsmDuFbGi0f1FctHdwJO2NNrlIPcTOSDSex23fOh1wiS2ykZWGh2MmdyK3/YK8/IaHYU7VBdAYtsJE3Jz29k5rQ4t6ZUZ1nnsRlJ8k2UxpTv2CdsotFlsmyjehOWOM8oVoUo+BHoplYV6EY0/gRlRlYIrfsG68CjRSttM4LVs4aXX7jJk7oKFY0xyUT0Ui9Ek/A6aSVE2Npksn4KLkzxe/JVNa2RY2xzVb+RlLXkn3ewL+RaX2PJ2jk70AaKvgQ9g/g6LtnPkERlfai+Q2lwK3QjlsWldtLKVqmCyd/I8Q0UuzLkotE1yMuaJaYqR/J7Y3dQvBOc9i1tr26rTknwyXfzsk5AsemeXJtbu1tnJpK7I3oZ80/Yek91O9sMJE4umMuXQtCZWrp3wUxryiELXJaFpE1eKyWtCy0GLqOhbtiaW+HW6BQaHSpgWnJLRXGuRErZeCFVSHjxwUhG4ts6ESsbqkiLW+MSS2cotvZVRd8FYw+BbPWyYY7XJpb7VSFUK34HhG2pPfsRauY6VWNOnrjZr6bHFSi0icIrtXdyb+mik0Z2tI0w0t6It2xs8ldRfBGDbk2iD01YnTSYmbI3JprfhgeRY6MnUdRb1sJAqpttiN6Exyagn7gyu4fJWgnkycryTb/G2cqT3wTzT264KkK18n9b9ReTpsC5jFzf7nyU+5tKKtt0kel651n856jnyNuu7tin7Ib6fwRz+q4VJWovu/sepxz6fG+X+Tl/qfkan7fU+g+nR6Lo9u8uRJyft8Hz/wBQeoT6jJLG3UIOkvc+r6jPDpMU8sv8qtL5PgOvzSz58mWX+dt/oYcE753KvS+flPj8M4sWSbJDt/2EZ6MfM5XdBjR2xXdjR5QJh4qmb+g6OfWZ8eHCrnJ/2Ma/Q+m+iJ//AJnKFXeNmPNlccbY7/hcc5OWY19V1fRRy+hz6SCX4wVfqj86zxcZOvB+pt/awymldRZ+YdW+7LOT8uzi+Llbt7P8rhjJjp7P0b//AJrDb8N/7H6DGTdUfmX01nfT+rYJqfZ+VP8ATyfpN9rpGXyprN0/xuXbhbIuqH7/AJM0J1S8lk1RzOyne9oDTY0EnyD9AJDJF3ojKPuapk2rQ4e2SUeWZ5xZukq8EckLKh7Y2Slx8miapkJclDaE0Tlp6LzVEMnJQ2R7QjVIq9LYkuNge2eZCS2XmiM9NlRFrPLkXwPL5JlsbXAv2D5+AebXA0bcmdYG1XIrl7DLY27A37CtsHLDRbNezueDkthWgAfqdyN2g44Giu2kC2Hk4aLRQeELdAbArTKWw+eRGxkwLZnySkh2/wBBJcjhW+CSRJ8lJNUT8DSDpaFkdLkT3HCtc2BHNpgZcY2uEl+p0ntk5OxsrRYrOegWVGdrn8iv9TrA2Uyo2cA4CIMmKcM8aa9hsVBRK9qxkPGRGLGXIrFzJoTsKaRKL8DrkltjltZMfvpaIxkM5NsmxrKa97C3RMaWuBDYXZwPkFjQdUOmyS3wU4SYrFY1WPvYeCalRzl7snTWZTSndaEkDuAw0Vy2Vv2BegM6ytMrTIomT3oogqsTFILVCwVs0KKVEWtsIVIokdBdzoace3SI226+Nh8Bi6FStjRToaTJ2wrn5FTp6Q8eeNiVIrCNtWzViikZ8d2bMEU3ctIjKtsMdqwVq64GgvysMmnpaXwX6bHdexna36hjx2tlliSqjTDF2r9QOH5GdqpNJLFfCHUFCNeUXhGvIIwcpfqLagx4+6Ka4NcX2xXwJ2qKVOl7EpT5S4J9mbLkb2yUMkkxZz1RJyfJUgWyZG7IKVyEyTYkMjtj0TV3Olt6JzyOxHkdEm9tochW6Wc7iRyZI44TyTdRgu5sWc6VHh/VPXrF0cemg6yZXb/QvDC5ZSMeblnHhcq+S66f3uqy5dVKbkqPY+joR+9nytXOCSX7nh5N8npfTXUPD6hNf5ZQbf7Hpck3hp818XKf6iZX9vX+qeqcccOmjxXdL5Z8pldm31HqX1PUznJ/1OzBJ268Bw49Yr5/N9TktSnoUebvkT9TojysnUNwBcDV7AUUxLult6PsfoeGOP8AMTr/ABVSv4PjsUbk648n3P0dCK6DLJL8++mcny79j2/4nHfLK+nbTxv9GflvVqs2RS57mfprelR8B9SdP/LepZY/5Zfkv3OX4t1dPU/lMbcJXn9PKsia5R+kelZJZOg6ebbuUE2fmuD/ALmz9J9GX/5Z0tqvwL+XPTH+Lv8AaPShLey0ZujIm7RZS0qOF6zWpjaZnUmVi7jsNEM17EpWWv5FcL42BJdtk8iNElSI5E2kM2LNF2RlDTNeWLatGeWrRUDNPghkuzRk1wQki07SEk9bHlpEZXsZ7LLmiORbKvdE8nBUTay5CTNGRLkg0yoyyKzrQWnQhTOg+Bf0GAhotAajjlyA2aMfIyW/c56joVOhK2bzvgRtWdKeiTdlSM8sjuXJyZJvRylQ9Mbkq2BMW7Df9xp7HFk60LbrYspBobM5ActaJOTBbpUPQ2aTECB6A4HkWXlDWJIcFpW/YVsMuRSowyDwKx2K+CoxyI2Dk6QCmVcK2B2c3Y0V1nAOGC3wFCjrkCgoJ3ALBWxXI6EXI8RVUUiNYiGIrfGmTtjJpEvc5aFpUyVcvJ3dsnJ6OtBoXNSwN0JJ6Bfuw0m5qp+SndWjOnvQe5ho5npfuF7iSfuMmGj77Usa9CRCTVyiwpbA1bKqLr5A5NhBFkl4FjEookWtcZpyjXI8XbQGnS0GMWS0jRHWw13CJNJF8cbrRFbTz4LGFPYX8I0dlR+ScoqxbX10jVseMW2Msd+C2ONNMNiYjiXujRdUuCd3tFIR7miK2xmmjCn3K9noYLjWjPhgklq6NmLaRllW0acb/wBSNDxQlC+CEaVUO86jpGZl+y0udBVL4BLJ3KrqiGSdNtsNWgc0t6INtiTyr9yTy6ouQ9mnPSFUr2TcrAPRbUk7RFunoM5a0Rluyom1dZLVA7tX7EtJCudD0Vp5ulbPjPqDuzeo5bbTi448ft7n105dyo8f1vov5nDHJF9rxd0n86NuCzHLy4fnYXk4tR8pDHkfZq++XZH5aPSngj0HX9Rjg26xqN/LE9NxyfV+nY5JpY4vJL+9l/V+phn6vLOKXNWvJ13K26eRxcUwwvJ+dvKzP85V7kpeR5u5Epc6NsY4OTLd2V6FfI4kuS2FB+KKQ4JclYOkgpT2rFeEfZ/Rjf8ALZ147l/wfHYdtX7n130frF1K/wDNHH8n+r3P4r/l2+oaR899W9G8nSQ6hLeN1J/DPo8f5cmb1mMH6X1UZ8LGzz+PLrluPf8AkYTPjsr83jrKfpnQfj0fTxXCxr/g/Mb7pKXufpPo9v0/pm3f4I6vlepXl/xfvKNyuyuNUtiqNqyi4RxPXUjwxkIloPAErDgr3JeDNGVRpjLIm6FoKT2QyKh5SQsmpIAzTb48Gaa5NWRLwZpL3KgZpog1yaZ6ITXLLlJHlcEpLRWhZIqJrM07BKJplEnJDLTHOOiVGvJwzNNMuIyQnyI+SskI1/cqMqR64OZzFY2fpyDwwUBpjTaPcde9i0BLdsekdqMnbEaZR02BocTfKTboV7Y8kKNnYaLDdk7aYY8gUMB70c/gF+4G7tAlvYWwAY6FnVhkxJND0e9FfIGc2JsekWuasDWwtgY00r8iuxgPgqMMiS8CSKUhGimVIwNaGaA9opBbOC0cBFQUBIYBI6zuWChqAxitjoEdDE1pjBWloZCrYUS1xEDYXwhWODIHyED5OsGexbOsBwDY+eRkxUhgEHkZCxHQquHjQ0VbFiViqIrfGbNGOykYnQQ8V7kWuiYmiisYaBjVloqqIta44p9tcDKFp0iyha0imPH+xNqpigoSotjWirik9HdqSFtUmhuwNBa1ZyfuJcoKktoZeBXt27HgrfwJRoxdUa8MLSEhFdukXwk2tZGnG0kVxt2kiaW0M7rWjOtIvGfa0myU8v5szzm7+RJZKXyGlbXl1HO9izypx022zEpvuBLI2+RyItWeTdvYqkSk9r3B3ePJWiW71Y6lSM17tjKVBo9mnK38CXoE5WxX8BpNp7J5JNvgXud6ObtFaTa5SEybi0F+ES6rqcfS43PI05eIeWOf4TlZJuvN9Xz4+mxfil96apfET51yqOzR1Ty9Vny5mvxW78L4Mc5aO7iw1Hz3y+e5ZbnojdtsV8hXByR0POvkr4EkPIWhs6VIeG2BbHSpBRFcX9SR9n9Ip/y+e9XI+NwLaPvfQMX2cM+alT/2OH5V8ae//EY7y29mEu1JmX1fqsGDocr6impRaUP9RqjC0vY+G+o82TqPUuo+33zw4Kja4icnDh3yev8AM5/pce57rw8a/Jdulev7n6l6V0/8v6f02K7cYL/c/N+jw/f6vDBcSkl/ufqGNOCivZUb/LvqPN/ip/bJePAy4RJSY6fFHE9hU6xVxyG0lvkAEnQnd+QMjtEJNjJoeTYFlTfBmeSkcpeQ0bRKmmyM4+wymqCl4AMs8bTtkZLdG7MkZ5RtlSkyuFeCbjs1uN8iSgitlpma40JNItMjLymMMuT5ISSs1ZFsjkVcFxjkzZPKRKi01diOJUZ1FoFFe1gaK2ixOgNDtWK0NnSNM6qG8CSGgeQPSsGzmBbLIVa5Ha9xZL2KiaUHkJ1DS7dnMEnQjkB705sKehG3Z3cPSdmkxLBKQExyIuTmddI5goC7B5OsPk5oZb2UDHoVocRSPQsh2BoplYk0BDtCjToVKvBwrOAaDtOHS4DXsLapj4JQ0UqCk7DQbPqUKds5oKWwODXsNQYhJaQv6gaBJ2d5HEZUGhbGfJw2f5cggXAyYlyCjn8HBj7genR/QeAEPFE1eJorSLR5Vk1wPBbRFdGDRjTf6DuO9HY+EVxx2Z2unGOwxdmqMN0LCNOzXjWrM7W0xBQ0Mo/BWEbfBRQ0Rtemb7fhhcEkXlAnKPcPZaRmtVYvHBdY2/AJw8UGz0nFfj8loY3Qq06KxsSofDF7RqxxUf1ExRrfuWj/AFaIrWKJ7J5sutaHbSVmbLK3ZLROUm3yRyT8BySpkJS20aSM8stH79C92wXrRye+B6Rs6bOb9wOSYra5BWz3xsDk7JpnWBbO3Z3don3eBboek3JRyqgJuTpV+5m6jPDDjeTI6X/J5OTqeo9Tn2dPF48K/wD5svHC1hyc8w8e629b6th6d9mD/Fy/7Iw4+l6nrp/dztqL5Zt6X0vF09Sl/iZPd8GqdrG3dJbdFbmPjFjePLk88vr9PJ9bnjwdPj6XCqb3I8NrZq6nK8/UTm23fH6Gftd0dfHOseN8rL6me56TetMVj5Yyg4uaatWiVms8uPL7fFEEuNHLbGkqaQ06IlootsVLRSCCjGLdPHumo+7o/SemgoYYRfiKX+x8B6ZieTq8KS5mj9CT5+DzvlXzI+m/icNYWqZJTXSZftV9ztfbfueD/KR9P+m+qj1LTyZYuU37vwe/jcVF93J8l69DJ1XUy6aH8xlk5WlLSX6GHF5unZ8qSTtrd9PN+nME+o9TwLF/lffJ+1H6I5Wzwfp30z/p2CUsi/8AUZP6vhex7KfuVz598vDP4PBeLj+73WiLtD2Z1JfI3da0Y6de2hSdh7l5M9t8DuVLYjHIyU2/J0nfB0uBkhNtsWL5KPkSStjCkNpFoNolFaRWOhEL2TcfctprQsgVEJRVEZKuC8mZ8svA4EJkJ8l3yTcLe+C0VmmmyUoto3vHonKA5U3Fhlj0I4b4Nc40SkqRUrO4ssosnLg0TWiLVbKiLE2rFaod/IroqM8om+AeR2hWNnYWQoZaANFhXQHY1bDQ9kmLJjSFvXBSKRgSGq2GtgUm0m96BehmtvQknyUm+AbsCACxsrTBXIq1YRp2ZHATA2JW3SAc37HDKh5BQzBwNOiMVooxasE6JXwcNRwxoIrgerFXIwqvFx1DdttDdpO19SKIUqHSO7UGx10RBs5o5IZFaA1Q4GtDKxOwBUeQUDOwy4sMUBaHQVUgpDRVAXAyiS0kFK3seMToq2ViibWmOLlEpCO0ckWUWRa3xmhjrRowp0ShGzXjWuDPJtgMEzXirSZLGlJl4raIrfFaNFYJNElyWgtEKCUb4QPt8VyXSG7ELapEFBpULLHa+TUo+/Iko7+A2emT7a9ikYe6Ldn9zlDYbOR0BlyFuK0/BNv5EY5J1EhOX46DketmacqQ5Bsk5XeyVtvgLlyBNFs7dicmc/fk5unwMoZbQWrQifuNehK2KXIk9DX5FkggtI3oh1GaOHE8mR0l/uXlyeL1s31vXR6eH9Ef6maYTs5ubk6Y+PdJhxZPUszy521iXCPXw4444dkYpR9gY4xhCMYKorgpFWwyy369Dj4pj5vmi271wZPU8jh0cknU5tJJeTXNL32ZFg+71CzT4hqCfH6ix17VyS2dZ+XnR6NYelyZMi/Lmg+n9E4dNkz5o+LV+Dfkx/fywhJPtTuRqzr7i+2tQ8peTS8lc+Px8e2/0+T9Ql9zMp06cdX7GJrZ6frmRS62UYKljSiqPNrds7OP+rwPlf8ALYbHBykkuW6NHW41DJUE+2Om/kr6NjWTroJq0rl/Y2df032ugcpSX3MmW/2Jyz1lpvw/H7cNzeMkOuQ1TYYQ7i7XPjj50936awrJ1mJ/6XdfB9kl/c+f9K6T+W9Rxr//AEJ/vez6BbR5fNd5PrPhYdOPRnqIkWu9ScU5cdzQ+Vx7EuPJHF/Sop2vcxjsuqsncn4sLFgt0znrTGmmUqO+4xJSuhLHpFVU9j9+9mZSp6G77XyGi20qSGcrVUZlMeGT/wDqLQ2ql7gq234OUr0GMQGwbp6CpNS5Oatgivy2AXitWLOk9BT18HNCVEWreyGSJpkhHG5IDZ1jCsezQsdsd4x7LTI4OiWSFU6NzhohljYSjTz8sd8Gab26N2RaZinHZpKzyiEiUky84kpPxRcZ1CSElyUYkkVGWRRfI1AaGzLJWxO0d8nNcbGmwlUdJuhq0K2ktIadJSVs6tbHpMWQ9p0VAYeELJjK3RJO3XgkyknsSS0XGGVTo5LYz1wct+CmVLwg2c9goCg3o445bA3HBSOoDcc0EKAaI0KlyUa8iMabC0cdZwbTquORyQ1BVxyKR4ESKJPRFbYikCSKJaA4sW12eEaBwyso7Jtb+SpWVx0FWxlHezkNewpSFcUkibSKy5FpBBlE6GjsLQYoaZiaKKxhpCwReK4ItdGGIQhReEdgivCK44tsztdExGMEU7B4472VjjWiLVzEkIl4A7KaoqoVRO1yaNjq9FVyCEK5KJJMm1choRdl4P8AHZKNsokTVxoi12jppko1SZ3c+VwSrarS8MWXGuRFLZzmuA0ezqktvYNe5OWRCd1sNHs8pKyMpb/UGSSXkhKVochWmyZLdIhOXyLOeyTd8lyIuR+Xoaq9hE34HS9xkKdIWb5Obq0LLgDH5CuBL0FMBtS9gbFbA+AFR6jJ9vDkl5SMHo+FrFPK/wCqbNXqr7ehyfsd0S7enxr4NJdY+HNrty+fwuloKsCew7XJm6I7JtBSSS40LJO1TBdpjLbo6TdeTz/VOt/lotQ/7j4+DdOSSb8UfL9bmeXNOT8s14sO18uL5vP9LDx7rLkm5TlKTtt2wLbQJLZ6PonSrP1LlNfjBWduWUxx28Di48ubkmP7ev6D6fGHTvNNfnkVJeyJfUUoxxY8aStu/wBKPVeePTdN3y0ortS92fL9flefM5ye349jj49559q9z5PTg4PpY+2WvmzT0Ue7qMUErcpJUZo/7n0n010F5f5jKtV+Nm/LlMcfLz/icV5OSSPfhj/9XKdVUFE1weyL09IeNvbR5lfVYzQ5ZUrfCOwdrjGcFSfCOlUou+DselFJaWhK2pLkST+RZZbTfhOhLuV2xyItUbJyfswOV/oI3orSbR7thU7JWMmGk2rp6Q0XurIuVLQFINFtrjKikMl8sxKY+OehaPbU57DHwQTfdV8lIyp/AhK0QdjvgjH+rXBa9ELhGhlFWdY3hUB7GETpKgx9vYLQjiUlr4ozTg29GyfBFq2OGwZoJaZlmkuDfmjdmOWPRpiixhyvfBGfHBsyY3WiMo1yi5WWWLM0mJOD8GhxoTstsvbK4s9HSjqzR2JWTmq8BsuukWkTa2X7dWTlEqVFxTaA0h2mB1Q0WE8a4JS5Hk60IVGYPgSTpD3aJyHEZEkJKh2Ci2GRDqoZgY0WFDR1B8DIAoAyDYgLkJ1hXIlBWjkGgcAAYjHbAxpJRwW6OAaP26D2jpaGSdE7azFNRaHRRwpWBRrkVq5iKXsFRYYrY6iTttIk4Vsi1s1Sjol21IcqM8Ua0CqLSWhGtFbZXHRUBqxkdWwKwqQ0VsaMRu0VqscRS3ovBEolYMiujCLQjwaMarXuTxI14sd7MrXTjiaMPBeOKhsSur8GiEL2yLWkxZ44nZSOOnZoji0P2caJ2fVBR1vkZRWtF+xNcAUHaoNgqjSCm72NN9tCrYgZPWyU8lLR08jTq9GecrY9Faqsmzu8z93sB5K8j0XZV5NiPJTI/c3Ykp2+R6Ps0PImtkpTpMg5U+RZS8bHMU3kGU78nJiJhTK0ne1Ysraoz3xQyb4EcqjdgZzdC9zFo9ub0FC8jcjOOsFs58AfGhHWb1GLydHlS5qw9JT6bDJeYlppNNPitmb0+TisvTy5xu1+jL//AJYa1yb/AG1qgt2khbtnUS125r8vihZLWh6sSbdaAMvWSf2J1qos+Xe0r5Po/UWo9Hlb9j5uPg6+CeNvE/kr90jmrkfS+idP9no+6X9U3Z5PpvRvqcq0+xcs+mwxUVGKWlpE8+fjrG38b8ey/Ury/W8n+MsSf4xR40rb2el6s0+ty9vCdHn17lcc1ix+XlcuWm6XC8ueEF/mdH3fSQjihGK0oqtHz/oHSpy+9JaWofLPpMCqjm+Rn2unrfxvB9PDtfyd86GTSjoFbA9ccHM9IUw3TYl0densZFcrTvyTvYZv8X8E2xxnRb8M7uJtvTB3FItO3tBjtk+BovQ02qNgsF8gbAtqJ7Gg6/SySY3dQhtoU2mP3Jszd6b5HUtoWlRsxz0i3eYI5KLRyLt2ydLlaO/3GUjK5ebGjP3Fo9tcXQHk2zN3+zHi97Fo9qybCo6sWP5RHj/sSqVmlB2SlDdUb5xVcEWk38j2bBkxWQnhPQyq3XuRyY3wkXKVxeb9t274JSg1JnpPH7ohkxlTJFw2w9vuLKPyanjJTVMqVNwZmiM1Rpm1+hny8lxjlEpMVtjPglKWy4ypZ7ZNsZtU9k5FRlXWBnAscZUGrAPQa3orabilRzRSmCSDaLim1sDQ9HVaKRcU6o4ZgoE6cjjkF8AYBfBy4OAFOCc0MiUcNRwE0KNDJbGSsatmW3ZIVptBUBkh1wLapCxhQyQargZLQlyJtE5JFmTfkDsSapCS4Kz2tE3FlRllEx0rOUfgeC0O1MxKOkFRvwVitaRNrXHEiW6otjgLGLsvBN0Ta0mKmNbNuKKfyjLjXJpwvaRlW+Ma8MNv2NuOPvwZcT2bsbU6M7W0ho47elo5xp0accH28iSUVfcyNiouKQj1dHZZxSdMj32ioiknLueznkUI/qTnqW2RyzVUmVIm10smxJS82QyZKEjO2aaZdvK7ZKcvHkPd/clk5CQWu76F7ti8gaK0i5GlydYG7fwH/kC2aK2B8hrZwHty2MCOnsN0xKlOK7sF0xk7A3JD1XAqG5EsGtCttodvVAlwAqTM2X/A6vD1Ffi32T/R8GxmT1N10OS9U1X6lT2yz9b/AE1uPbJo7yGD7oxcuWl/wFXRDVN6Fa06KtVtk9fohh53rUq6GnVykj539Nt6PZ9dyJ5IYo77dv2sx+l9P9/rccWtJ2zs4vtw28L5f+7zzGPpvS+nXT9Fjjruatl5Vj7pPhK2dB9vJk9XzLH0c0n+U9JfByf2ye5qcXH/ANPCyz+7llJ8ydlOj6SXVdQoL+n/ADMzY7c0ly3SPrfSukWHpYWqyS3I6OTPpPDy/jcN5+TeTT0uKOKMIQX4RWjXBfIkYui8V7nDbt7+MmM1AfkSXDHa3oX9SVJvkRvemmvgn6n93+TyfYf5Jf3Mvo+PJDo08rf5O0nyi5PG2dz+7q2Seib3wNInLXAQqFX5BwGTSvwJJ65KZ2i5WMpaojfyMp0PSbVG/Y7uE7rB3JLyCdnvymN3WSu0By2Gj2qp7spHJu7MykgxatBodmzvtplIzVc7M0a9wOSROlTJqWV+R4ysxxk3Rog+BaVK0RdvZTurZGH9RW/F6Jq404npF4K1SMWOfBX7jS0RVxplG9MjLHvQFl1sKl38CVCSXwLr2stXIGl+gbNlyQVmXLFeDfkXdtMx5o0VKemPI0tGbNX6GnOl4Mmbi0aRGTPN70Z8jKyfyQntmsc2acmJLY0lsHaWwvlOhWntNFZRpE22xxGWJGFRvkam0dGLY9o6mjD3Cob0FIolSYttJhLEXDYjVF5K3oScWOVnlggwMZrwc9FyuezSb4OGZzQ2dhaOQVs4ZA0clQ1AXkAXyB7C3QsgKus4XZw07egmFciRYe6mZO6U4zpIl3MPcJe1FIdS0Z1IbvFo5kd7Ykm15O7jv6mB7I+BXGyjXgaEb8hsuu0lBlEqXBXsH7HQrkqYaRirZRLwd270h4J2K1eMNGKoolVBiqooopk2tZBxpPRfHB8oTHCzViXb8kWrkNhTXJswp6rRCHG1RtwpOkZ2tItDI0knwR6iSUdMvkpLTMWZ3ZM8i+GaU90gOYMi7dkZy/BmsjG0ZzbVkG97FlJ1sS22XIyuRcosdMdpu0xaopmLduxZbZx1DFpaBRRIHkElS5GSDXNDJCOQKs6vgfwLIFFb3QO4N0K2AM/DOUgJ2jm/YD2fuDYiZ17Fo9q38B2TTbDwvkSpTPW37Hj9V1LzzWKVKKl/c9LqJ9mKcn7HndD0ryTWTKvwXHyaYSSbrDnttmGL1otS/p48FIoXGtfA6aT0ZuqQJnmerzlDBFQf9Tpnpye7MPW4VlwzUruP5IrD35Z8+7hZHzmS23Z6n07ib6mWTlQjs87Ij0vp6T+5mj8HVyf0uni/F/55t6PX9T/K9tRUnLwzx+r6mXUZXKelWl7Hrer4XkwrIv8AJ4PAmlejLhxmtuz5nJnMuv4en6H0qy9S5yVqCv8Ac+nwrZ5foEUuhjKqc25Nnr4tmHLlbXofD45hxz/KtWrY3DOhd/AZ8a5MHbHNaJsbbD70lYxWeV79mJxSXHsUa2JJU9DRSS+OSU/YrISrscSjLkRsfItsk3tlxlXS/QHydJgY2dpu47u8EW2gqW6K0jst3LgTJOmLJk22/IaLsqp2HuIt8B7n+waG2qM9cnORn7tcjxloWlTJphKi0J2tPZkUi+Fp8E2NJdtmF+WVm1ejIpduky0cmkmzOxrKtCVMr3eTO5p8cg+5wLS5WnvRWEl4MHc2iuFsVipW5tiuWuScp/gl7GfJN3+LJ0qKZMm0iGSVp2LkerIym0ipFbTz6iZMm4s0SfcnshNsuIyY5Q37EpR5NU9vRCSNJWOWKDWzmq4K0LIrbPqk/wCknKK8lXYrX7lSsspskdjqOjkqfsMkGxMS6Q7eheBqEvQP/cWaZSkwSQ0WMslTYrRolHZKcS5XNniQV80O0/AvaVthcQSODwBu0MrHNit0cLIab4c2K2Bv5BY4ztc2cI5bOGhuUqSO7hUAzdu1O4Vy3yI2K7DRXJZO2FMjGWykWFh45bUTspFcEoqnZWDt7IrfA/ngpjhsWLtlcbSIroxkVUFW0c7XgeMtHP8ApJXYizlrkZqjqsC0aKsvCOiUI/JWMiaqNEatUWx8kMSt2XTSquSa0i8UqXuVhOmtmeDdFoLaZNOVfJJyx8GaUWqs1Y+182HIvx4X6k+jvl52XjZnk01o09TzSM3a3waRhkhm4VCxjotKPFgUf2LZWESFlHZRp+4te7GVSkvYFFWt6B2sadE0lQUtoft9xoKwLRO0Pboeq2K+RKgcRJydFJbiSmqQ4LSOR12c0CxpEKdi+LsKAC+dHI5IZLQlQUw8gqndh/YSolLEskk8juK4RdLjSoHbY1UCpNeTcLXB39gPZzryJe3SRPqPx6fK/wDxf/BST8Aa7otNWnoc9pz8yvlJb/c9H0Go9RkTe5R0R6/pZdNN6/w+YyO9Jml12K92dWV7Y+Hi8WN4+abez1+VY+jy35VHz/a5NJeT2fVscsnSXH/K+483oo92aF72jPDxjt1/IxvJyzF9R0OH7ODHjXiJuxr4Ekksr7dLVfpRWDp0jkyu69jGTGSHjpL3KJCVb/QZc+SGhWqlSE5dovJJ0yahSpAmoyX7HUvGyjjfIlNIpNSnHeiEns1S50Y+ryw6XpZdVnVwhxH/AFy9ip5Z55STdQ9Q62Hp2FTUYz6rLrHCSul/qf8A7EsLnLDB5UlNra9jH0mLL1nUz9Q63c8juEa1/b4Wkeia2SeHNhllne99JyBaoZ+Sb0xQUGgML0I3spI8+QCSdC23sabVLX7gv3Es7usNFsykuB01XOyC0w9waG2hTryWw5KfwZIyvbLY5rgmxeOXlthO0OpbMcZ0/JSM+L0iLG8ya1NUPGXc0Z9OKfuUg6JsaytSTSRRSSWuTL9xr3Y6zeCdLlXlJ9t2Z5TbfJ0shGfvbFo9nlLVEZz8bR1tOyWSVlSHsspUSc9hb1dE5MqRFrpyrjZG7GdMSipE9nS0icuRnLwL5GmkezmNwCrdlM7A5Op2Nwjk7YjjqGWkGqR3sB+itex3Cqhmjmxp0Wt8E5QvhFlTC4htNx2yuGro6qNEkq4JtK9FbZXGM+SLJSVGp/JHKqXwVKxzwQk6FuzpciGkcuV0Mq2TkFsm+C2NrmcJLb0zg0nb0gfqCwszdsoUBhsDsCLQ8WKcBy6VUmVi6M8WVUtEWNscl4yKxmZO6tjwlT2TY2mbbCSor3GKE/7DrJRGmszaW1dBtWQjkOcn4DR9o1qSqjoszQk/JeL0To5k0RnRaM0ZL0UxPu0LSuzbjnZpxptMwY1s9Hp+SLF41XHFoOS6+CsEnyPKK7dkbVXmZItt6Izjrg25VtkZqkXKyrI4AUVZarFklFclbRpnaVvYJRHfIEvJSamo0HttlNewUg2mRPsD2pIrQslsD0nVIm+Wy0lV0Qmq4HCpHL4FlLWzpWJJspG3WKd5HUQIFwFI5LZWKXlBTkKo2EZIatC2uQjR0rQz+RPPIlGTo5ysSTa8guwPaqfsLJipujrfkBsybY5OLHsFRPPjjlj2TimlwjJ0np+LFnjki3+PBvW9jY1vig7WTSLxY5ZbsLPGpRlGXDMHR9Dkj1CcqjCL1s9JrZSC8K/cXbUXeOZZStEJNyT5s0QaTsz4+TRGmtmVdEXi0FL8r2TjHRaEdkrGvcWSVlWn2iNPudoQqaWqFlDTKtUCMHOXavJURl4Y5OMIznkl2Y4K5SfhHgJv1zr/ALs4uHRYXUIe5X1PLL1fr/5Ho3fS4neTIuJP/wCPY9PFghgxRx4lUYqkbT7Z/lx2/Vvj1CZF+i9l7EHo0ZOGZ5bFF1N6Jy5KSQklspnU5PZNvY8uRJFRnSSe9gs6QreikWmsW6BfyI5DK0/cdZOxkw0SkZMpGRBcjxbFVY1pT+Q93yQUmNF37E2NZk1qfgrHJaMXf7Mop6Isa45tn3HVeDoyV8mVZGNGbsWmnZt7kxZy0Z1LwCUmkLS5kq5CSdciqQk52Eh9nOSSM05b0PKWiE3suM8snOQLsRsCdD0zmR73sLE7jrsNK7GC1+IvcDuAtmktCrQe6weRntRbQa3smtO0MpfIhsZOmdyBnNjLYppchsn5BYaTaeT1yTkc5MSTtMciKEpEptuLQz22I+C4xyQmTZaaVkZGkcfJCS8k2PMn4Lc9A444pLcn5ChFIKejJ2Smv3A37ADaEe3HPk4DYAWxu7RNvQLDQmSqlodS9yNoZsWlzNaM9DKZBS0PD5JsaY5tEZIdSIeUUWya2lWhJtl4S9yEFouk3XsQ0kUWzRiWlRDGjXjimTV4za+BPk2YNSM2OoxRpxP8rbM61jZj+R5caJQn3OvA7Zmqs+SLtidujU1zojKLX7lSprLKLS0SlHnRra5IyiXEWMco+aOSZZrfwCm9UVtNiajvQHzwW7ROytgWgiCT2BvTJNu7Gm003ZLtbYyu/wBRoqkxl7Z5Rpk5KjTKJKUWxyosSS2iqQFAdK0GxBrYa2PFXyFR+BbaSFqgPQziTlzsW16Cb0SbKS4JyaRSLSt+51gfJ1/A9J2aw+BExkxHKeLHiJGvYrFXbFWkopBS0vDDFBXBLWQUtlLtiwW9jwjzwKqk0eHJeBCK2acaSWyacXj+pWOlRFcUisWRWh70gU7b5GW9oK5EAnHSo8D171CbmvTug31GTWSUf8q9jb9Q+p/9O6aOLEu7q8uoL/Sn5I+h+lvo8DzdQu7qsu5N+Pg1wmp2rk5cvqX6eP8A5U9N6DH0HSxw4knLmcvdjzVXZqm0jPL5Fvd2uYzGajJ1HPyR8GrLG2SmqRcrPJnnaRFq1ZfIyU+CoioSW7JS2VZKei4ypHoR8DN2TbGilYAnJFICqGjpM5LYe3Yg5PQyOUaHSFVQNjXXk4WxLUTHSZKLVlYciVKdLQ64QqOlVE6azIzkBzvkm5WK2Gh2U7qFnLRPusWUh6PuLdE5M7uFkxyIuRXydYLOTKRsU1RzdM6xW97Eexs7uBF0CTHodjRlv2GcmRXIWw0UzPY8WmQ7r4Hiw0qZqt0Bu/IG7FtC0Lka/wC5zlYLtgT0PRbcxWFsSx6TaEn+WhWjm96BeyoytJJEZItMlJaLjnziMib4KyEZcc2SZw6OKQsnsZPeif7hTojTaZHsbwTTtDqSrgVjTGnEkwtiNiO5DYt70CRyGz2dPQ3IiKRXuKrlMkUjQqRQmt8IK5LQROKKxRnXRjFYbReKbRDGacbIraKwjo047SJR/pKp+OCK1kWjqjRiMyekXxS/JEVcjZhlsuqe2ZITS4KfcvyTYbVpQb8mabFeZ1SZNz0EiadvkjJruC8hKcl3aKia6bJqWwOWlvYCkWnUgS3+4ltcjRa+Rp2nNVpE2vcvJK+BHDQ5Upxjsoo+wVGikY6A5EpQSJTgau1ezJSi1+gSixncaOjGyrOimx7Ejox06HivdDxR1J+CdtJCPTZCS2apRSISW2Ep1nfIk4lnH2JsqMrEaOQ7QCk6J4CjhU9hRFoMqnWiEd8FYk1pitHkeK9ycEXS0rIreOit0VjDzyCHOi1aTFVkS8lYvhC6/cZRf7CC8XopFcEo6XJSMqJqlovtXuZvUuvh6d0cs+Su6qhHzJhz9Ri6fFLNnfbjgrZ4HQ4sn1B6l/OdUnHo8T/CHh/A8MN+b6Yc3Lcfsx91p9A9Oy9RmfqnqCcsmTeOMvHye9k4ZXvtJNKlojllfArlcqeGEwmmfK63WiMnq2WnLuh2taTshPjZUFpHv9yORUUYmTaKjOs01fBGad0aWqIzTv4LiKzS0Skr2aZIjJaKZZRnkvBOS3stKN8iuJTOxOvY4eleg9v5DSRDVsaMUd2sDFILSOWjmxGDWib5GbsVvYFVIKmUTqXwJj4GnyqE0irloWTtCrjkavYWj2V6A9nSFYHsLoSTOlfsLJj0m5A+BJMMnrQj4KRch8hsVDAW3Wd+p2gNgrYiyZ1vyBu0BbcB+TmBjK0E34KIV14OX+4aEqqZyETCmJcotWDgKYH+oC0jYt7Ok6YjZWkXIdivWwutCyfsNnlXN2IzrA37FRllU5IRxKMDRUrG47To4po4e09CWFAoKApTLgKYFwMkKrldegcjdp1CVS1sKQ1MNaDZzFyQ0Vo6MWNQrVyGit7KR2Tin5opFEVtipHRSJNbKRIrpxUgzRBmaLReHCIraNOORaMjNF7Kxbr4IsXKvGRRPZFMdOiV7aIyfCG7q0+TPGWwuVuxaK1o7klyJKf4og5v3Jub4sek2qyn8iueyUnbB3MqRFq6Y5nUq2VjKx6Rs8qo6IL9wrb0AN5OezkdoQdFWVjFUTS3yVXAjgSWtEprRcm0Bs0o7DCLTseXOjnsZwyVK/cK4aDDf6DPQlJT0yL5ZaX6kpIIKk9sm17laYGimdiDjsHaWcdCuOh7TpGUdE3HgvJCpbGWixKR0wRQ6TYmkWx75L46XgjjLwIrfGqxja4HUbBjWlRaEWtkWtInGG/kZaKvUr0TnuNgBTsKlSbk1GKV2/BJyppJHh+r9bk63qF6b0T7nJ1kkv8AgrHDtWXJyzjm/wAkz5cnr/qCwYbj0WN7fv8ALPqcGLH0+KOLEu2EVSRk9L6PH0HTRw460rlLzJ+WapSDPLfiemfDx3H78/dU7/xaRFz5s5eWJN0iJG1CUqJzdxB3b2LJ7LjOp37gatUNLngRy0NFK0JJaHu2JKXOioVQknbIzjSNEtMnNdxTOxnasXt/uWrVCuOx7RYj2/kMo7Kdvsd2j2Wk2th7bHoR6YDQcCyGbA0MqmlY6x86DjVMst3YtlIko0jqvko4utiPTBQLke0Tq2GgEdLXBNseYjSsBSze9E3seWuCbeyoilfAGFvQjY4jZkzhUxkMSuOYfYVsR7dYOAtbA+QG3XYDqOoZCtB8gSHfCsSoHkL0APgRyu4QjfsGTsWTHBaDEe2Ft18iORUZWuEYW6Fb0UztA7wCxkr4Gh1AaKPgRrQj0T+xwTgGkwxWw0MkWwgIeIB4aFV4x1MbtGSGRFbSES0HtGDGqFtpICVcga2UO7fItrmJUhthr3OSEqTRotpDJiPjQVbJsaSrxrRaLpIzwlorGXuTY1laIsrCRmTHjLZOldmruHUmZu4ZToWldmjuFc3eiP3LW2BzQaK5Kyn8iOdkpTvgFj0zuSvdvkN70SuxoMek7Wj7FYv2IrSKQEcUsMX7CrleRl58CM9qjm6Jt6BF2nYEtB7oqm7pGZSpfJSMg0cq1izlQHLwic27JW7k5OvkS6QUxmtFjX4EiVq+SVRKSEca5L0v1EkvgYQrQrRZx0K1SGmpV8COOyzQGhlpBxF7SzoDiMtEUdBjGiijrQVH4FVSOSorj2wQjeiyg417MitcT421GjUkuxW9mb2orHulxSS8t0ia03qC1olJ0kis6UnHui5Lntdo8f1z1OPpyUXDvySTaT4XyGONyuonk5Jhj3vpH1v1H7EY9P0z7upya1/lX/yafRPTP+nYO+e+oybm/b4PO+mOgySyy67rIv7kt4+7x8n1D0n8mudmP2xzcMvLfq5/+CJ72Ccq4YP3O02kzJ1UVPj9BMsrC0rdcEpc0NNK2CTVHNVzyD4HE0JS1RMd/oTlopnQk6Fk7DLgnLkcKhJE70MwMaaSW2hXyOKNLvAWCgjIGiclso+DqAtJduxuy2rCo7sso3QbLSLhXA6XDKKN8nNbvwI9JyqiMlbLNCNWMWJpHD9tCZPgaQZOetI5z90LKVjK0r3yJLkZ8iv+oaKRrQtDvYj4KRXUGxVycNOzt7BJ60LZzYFsQMHnZwHsTkBcBi6YHFYR0rOe+QKSp2K3yS03BCJfk5sNFtzEkwvkVtDibQYkh2K1sqIqb22clbHCo7HtPVJrY0R5RBQFp1Niy0M3Xkm+AFdfwcDfucPSdgv9x0Tj/uUiVWWIxRRISJQmtYKVOxuUI2/IUyVyn15OXxwLyFMTSU6CvgRPaHjyS0lFaDQaOE0haOqh6OaA9Ah06FXuG7EasZNjJsmtMe/gRxWEtbBOa5RPuYjYtFclfue5zmTW/gNO68D0m1RbD7ULFUh4+4DZlyUr2EiikBKhoIsnQkUh0v7Eqhk7A34s6KVaEm6Ax7tnKXuS7ju4ek2rdyvRSMjMmPF2LQlaoyBJ2SUhu4WlyllbY8dIHByYBaPk0R2jNj+S8XRNaYmSQj5Y6YGqEpKa3QrWyrViMaUa2CnZRrYktDIFEDi7KLgHjYAENSVe4Gh4xsFSDDlForVeBIrRaKbWiKuI58ywY55J6jBWz5zBi6z1iU8ssrx4G/xXv+iN/Xd3q3WLo8L/APTYneWfu/Y9OOOGGEYwqGOC/ZI0l6z/ACxyn1b/APWPmerj1fok4zw5rx5L4+PdGb0tP1X1JR6rJKSdybb5+D0Xjn6918mnXQ4H2p+5D1noIel5MXUdG5Q/LhvzybY2er7efyY3fef0j6yKikq4WkM5a+DN0PU/zfR4M7XbLJDua+Ssno5bPPl68ylxljn/ALBQidsZNhobBsR7C9vbF7rY02g15EfNjt6YkuENJGCX6DfqK0MqjLkXbY8uRa2NOiS5BLjY8lYGtbGmxF/7sHBTtsWS2MtOVC+QtUC/YCFbGq0dFbKKPyFokKolEkgQjfI9C2vRdMV8sZtx0I3sE0jWhG6TGm9EpclRFrr9yU5f2Gk6JS2NnaWXAjvyM2BplaRsLFb2cznwNNpJPYL+Tpi2ikURTrOAnAsNHUMgsKZzQK0AMwKRzdqgC0rZvfZzbBfwdYaG3HWBnBobF+RQ2cB7Bo5KwtBoYDtOUdjI6Ij0El4J0WexJKmOJyiMhGykkTmvJUYZBZwtnD0nYxYysmmMnRVjLGrRdDrZFO0VjwRW+N2LOWwM5OlQmkpkw/qImMtiVKfihosRf0jRJa41VPXJ0RPPwOhWNMaZPwc0A7wSrY6Zy0zkcwGzpvwFsSKC7AuxrsPaLHko3oA5LR1VtnRtjPwAtBWUSFoePAhFEh1HZOPJdVQlwyVUPFeWCKvYzVLklcLLXBKU7i78jzTdUTlBgVJwgJgdpgspFU7h4MhHkrFioit+wyltEU9jXtCXF7ORNsMWJTRB0VUrZmUikHvkWlRpjwF0ycHY5Kwa18itMN2cATat8AcUUqzu0ZaIkc0O1pArYGVJDwQGthgJUFJcGD1jquohkxdJ0Ll96S7pV4PRS2DDijjySmo/nN7b5/QJdXdLKXKdYn6Z0/8ALdHjxSio5HudctmX1Rz63P8AyPSS/wAPnPkXj4D6n6lCDn0vS2+sm1FO9Kzb6fgh0vT/AG00/M5vy/1H5n3VF1l/t4+vyTpcEOlwww4vxxxX9/k8D1LLL1rqY4Okg/s4pVKfh+7PU9UlPrcz6Lopql/3sq4S9kaei6XH0eJYsEUorz7lY3r935Rnh9T/AG5/WKYcKwYYYoajCKiv2OdlHxtEmzP26dSTUBOhk7/Qm+fgKkUi0W/AjC3aEvQENgbf7AYHsYdyA5iMADWhFzoZu0CvYZB5G7WzlF2UStgWknG1oV435NKh8HSjrgW1TFjkhFHZfJH4FUNocqLHRjoKQ8Y6GSrwGy0VDeAVSBJgZZ8k3tjy2RldjiMisR75HfBOStFM6Se3SEdFASjZSLE0vAKv9SvigVsNl1R7eTqRatCuI9jSEoWmSlE1UTnAcqMsUKOop2+51D2nSdHNDtAGnRKpnNaGaFfAFSXR17pBfAEUkQoHsNYgUCCzgNwUjkMgOOSR36HAfOhHK5tuzlyd7nAq0W9gatC3QXJoaLSSIzRaXJOXBUZZJUcMcPaNI6GTJhT+C655VYsomQ7tDxYrF45aXsVy2JZyZOmvdSI6fsJD5GsS5Tp+RkyUSlk2NccjJjWJEcnTWZGTVBQgY87YtL2pYAJhsBsbrYVsR7GhyIlYqkcdeggexi6Yy3+xMeL8CCi+RkhVsdJCXIaC8FoEE6ZSMqEqLxa8DvggpaKKWiauOfAmR7KMLimuAOsslaEqzQ4aE7dj2i4p9tBj8jy0qFoCsFDeBdfudwBmvfA6EWwp+BHtWHJSPJFP2Gi2uWKqlascq0UcjNCWi8XomtIK9kMtgQ0Y2I3VoPaP26Or9gNNi9u7TKSVC+NcgCtb2CEW2PXl8jR0Bilol12Z9N0k8kVeTiEVy5eC0b7mdKKcoyaTa4+BfkX14eP6R6UsT/mOrueeT7q9mafWY554Y9N0i/xc39XtGPyb0G93W65Hct3aJxyY9Z+WX0voo9B0v2lPvk3cn8l5f1Dt6JO7F78rk6zUF/0iy2dehO6hi0stWmTWhpPYL0NIdz4YHo692C9jJ1+DvILB3b0AGTEbs5sFDGxdBSO5GitUJUgxsd8hSoZLYrVaNBboGSNvQy09DLYhpleMVwpmyUUiM1sCsRUXYW6ZRr2JS5KTYEmJLgeSJu2hopGJLgo1oRoaaR+dCNeGVkqQj+SkWJ9oFEpWw0BaRqvAatWM40zlpDIgsh6A1sBpOS1Yva9labYGq2PabEu39hXGkWUdiuOw2ViDjbB21wXcdiyW1RW0XFBxbfyJJeDTJbJyjse0XFKgeSnaLJbHtNxKwJ8jNa2BIaQ8h5OS1sKAAvkbwDyHwBwDqCB6Aq5+aAzhW9aDSbkDYGwSYHIrSLk5vRNvRzYrY9IuQPk4DOHpPZEKA2cqNK54ZDrwTDdEqU4ChUFPkS5VUxvBJMNi00mSidoZMiuBkxWLma6kN3aIWGydNJmspBTIJ0UTsWlzJXuGWyKHT4J00mSjDF1IRSCuBaVtZWMxI8BsRmGRNDR+AOKxfBSO7JRY8X7E1cP50PHjZO0N4Eo6dIdOmShwUhyKnF41Q0aJQex09krhnFPgWUVEdcAaA9M8+Tki7hYOykx7T1RcQMq0LWw2NOitHVvQ0VYyiGz0RI7fn3HS2GvADQ42aY7ozpVovB0qJrSLR5Q65JReysSVaMuR0hE1z5HXFiPRWtCSRar3RKS22AIzr2vAyOX6AR1HSaf6nSrl8C3oDbYGDC3oRsLf9gGw7mLOTo58k3t/qOFs1smwt00BvQyJJ6FZ1nPa0MnCOR0pbJuXyMtqdwqba5J91NHJ6HorVG9gtipr32cnoQ2dPaGUn3aIlMdbsK0laYvyOnb0RUklwOpkr2pKT8DRlohKVs5y+RDbRdoVvbQilwdKQJ26SRKWmNJonJ2Mq5ga1oH6h8/A0lavkVr2KKnYsqGnSdaBJJr2KPgnKhxFicqXAtsaSViPRSTMV8nX+IATQehfHAz5/QUYdwhHf7jM7h2ABcbO4CBcMCBpUK9jHJaGlOthpDUB+4bGkmrZOa3ss9iVZUqLEXyApNUyZUrKwV8nNewu1yMnaGlwbAzgLYisNiyewhWl4YrdMMpVwTcrSKkZWi9is5sWypGdoMnLkaW2I+BotGzhGcMbTYU9MV7lX7hopnB5mMluzqCvcRyGtBXwKmFCaQzezog8jCBkFCoZCVKPAbAcJco2NFieAxexLlVT0d3CryC6FppuqqRSDszJ2WhpNk2LxrRF6DZJDp7JaxQaPBNPY8XaEqVRDR0JEaxLh78hTJ2MnoRqwdMe9kUx07aEasXXA8Hu2QXJSD2TVxdSH7k0Qsa64EtVPZz5ETB3AZmkdBWL3Bg9fqAOo70M1YIvaDF9za9hHorWkNGOxt9oapMNjRXD+4y0xo7Qa2LapBjZZO0RiqeikRVUhouikXrZJypcHQkSNL+4POxHNoLdq/cBoPILO7tCOWuBgWwvQknoXuYxabS8gt++hW9nNjSVvewOVMEnTZGU/dBCNOXuBT9ycpfB1oek7M5bZzdInJ3wTk2hp2bIyLkCUtAKibTKRykIgt0Gi2a6sMZUtk7sNhoSqqVlsc0lwZkwxfgVjTGrvJT1oKycbM+STUEwQldMWldvLcnrYvd4M7m3KKOc7/UWj7Lxn+Q/ezL3vt+Q92h6Laznv4B3KiHc6B30Gi2taCyMZMdyAbU4O/Qn3NhctAW3Sf8AsTkFu2CT4Gm1OXyJJjytsjJvgpFHu0cpaEQRpp7vkD4ADu0IRz5of9SeN92WT8LRQDCtg4C+Rb2NNdXwHgIJcgWiyQrGcrr4Jt2MqDF4GbFlyhxNTm9E0NJ2xaKjLJz4Z0Gu3QVoWX401w/BSNnb2K2dO7oVrgCyFiPkMtAsaKV0LQW2BFM6WSFaoo1YktDZ0jFYzFZSKWjhjgJ//9k='; 
