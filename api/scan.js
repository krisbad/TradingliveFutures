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
    el('div', { position: 'absolute', left: 0, top: 0, width: 900, height: H, background: 'linear-gradient(180deg, rgba(8,10,18,0.10) 0%, rgba(8,10,18,0.22) 35%, rgba(10,14,23,0.80) 55%, #0a0e17 66%, #0a0e17 100%)' }, ''),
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
    sent, imageError: lastImageError,
    errors: errors.slice(0, 20), errorCount: errors.length,
  });
};

module.exports.__test = { cardTree, entryCard, outcomeCard, renderPng, analyse };

// Paste your Base64 string here if you want the background image back.
const BG_IMG = 'data:image/jpeg;base64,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'; 
