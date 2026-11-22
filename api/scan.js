// Short-timeframe signal scanner + result tracker for Binance USDT-M perpetual futures (Vercel Function).
const BASE = 'https://fapi.binance.com';
let MIN_STOP_PCT = 0.6;    
let MAX_STOP_PCT = 3;      
let TIME_STOP_BARS = 12;   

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

let BG_ON = true;         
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

function entryCard(x, ohlc, n, interval, useTrend) {
  const stopPct = x.risk / x.entry * 100;
  const maxLev = Math.max(1, Math.min(25, Math.floor(25 / stopPct))); 
  const marginRisk = Math.min(25, (stopPct * maxLev)).toFixed(1);
  
  const tree = cardTree({
    sym: x.sym, side: x.side, tag: `${x.side} • ${interval.toUpperCase()} • SMA20 CROSS${useTrend ? ' + SMA50' : ''} + HTF`,
    rows: levelRows(x), ohlc, from: Math.max(0, n - 28), to: n
