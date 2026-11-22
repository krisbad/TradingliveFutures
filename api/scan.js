// Short-timeframe signal scanner + result tracker for Binance USDT-M perpetual futures (Vercel Function).
const BASE = 'https://fapi.binance.com';
let MIN_STOP_PCT = 0.6;    
let MAX_STOP_PCT = 3;      
let TIME_STOP_BARS = 12;   

// Entry cards use the bird background (BG_IMG at the bottom). TP/stop cards stay plain.
// Add ?bgimg=0 to the URL to disable it if rendering ever fails.
const VERSION = 'v3-reference-cards';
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
// Chart exactly like the reference card: no price axis, no time axis, no grid, no labels.
// Dashed TP/entry/stop lines, thin candles, one white dot on the entry candle.
function chartSvg(ohlc, from, to, levels, markIdx, W, H) {
  const cs = ohlc.slice(from, to + 1);
  let lo = Math.min(...cs.map(c => c[2]), ...levels.map(v => v.price));
  let hi = Math.max(...cs.map(c => c[1]), ...levels.map(v => v.price));
  const pad = (hi - lo) * 0.06 || hi * 0.01; lo -= pad; hi += pad;
  const y = (v) => +(H - (v - lo) / (hi - lo) * H).toFixed(1);
  const step = W / cs.length, bw = Math.max(2, +(step * 0.6).toFixed(1));
  const xAt = (idx) => +((idx - from) * step + step / 2).toFixed(1);
  const kids = [];
  levels.forEach(v => kids.push(node('line', { x1: 0, x2: W, y1: y(v.price), y2: y(v.price), stroke: v.color, strokeWidth: 2, strokeDasharray: '9 7', opacity: 0.9 })));
  cs.forEach((c, i) => {
    const x = +(i * step + step / 2).toFixed(1), col = c[3] >= c[0] ? BIN_G : BIN_R;
    kids.push(node('line', { x1: x, x2: x, y1: y(c[1]), y2: y(c[2]), stroke: col, strokeWidth: 2 }));
    kids.push(node('rect', { x: +(x - bw / 2).toFixed(1), y: y(Math.max(c[0], c[3])), width: bw, height: Math.max(2, +Math.abs(y(c[0]) - y(c[3])).toFixed(1)), fill: col }));
  });
  if (markIdx >= from && markIdx <= to)
    kids.push(node('circle', { cx: xAt(markIdx), cy: y(ohlc[markIdx][3]), r: 8, fill: '#ffffff', stroke: '#0a0e17', strokeWidth: 3 }));
  return el('div', { position: 'relative', width: W, height: H }, [node('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, children: kids })]);
}

function cardTree(o) {
  const sideCol = o.side === 'LONG' ? C.green : C.red;
  const row = (r) => el('div', {
    height: 64, borderRadius: 10, overflow: 'hidden', alignItems: 'center',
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
  const chartH = 230;
  const H = o.banner ? 1072 : 1040;   // entry card 900x1040 (reference); result cards end right under the banner
  const tree = el('div', { width: 900, height: H, background: o.bg ? 'rgba(0,0,0,0)' : C.bg, color: C.white, fontFamily: 'Inter', position: 'relative' }, [el('div', { width: 812, height: H - 80, flexDirection: 'column', margin: '40px 44px', position: 'relative' }, [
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
    el('div', { marginTop: 22, background: o.bg ? C.panel : 'rgba(11,14,17,0.80)', borderRadius: 14, padding: 12 }, [chartSvg(o.ohlc, o.from, o.to, o.levels, o.mark, 788, chartH)]),
    el('div', { flexDirection: 'column', gap: 10, marginTop: 22 }, o.rows.map(row)),
    bottom,
  ])]);
  tree.useBg = !!o.bg;
  return tree;
}

let lastImageError = null;
let lastBgMode = null;
async function renderPng(tree) {
  try {
    const satori = (await import('satori')).default;
    const { Resvg } = await import('@resvg/resvg-js');
    const fonts = loadFonts();
    if (!fonts) throw new Error('fonts not found');
    let svg = await satori(tree, { width: 900, height: tree.props.style.height, fonts });
    if (tree.useBg) {
      const Hh = tree.props.style.height;
      const hasBird = BG_ON && typeof BG_IMG !== 'undefined' && BG_IMG.length > 1000;
      const layer = hasBird
        ? `<image x="0" y="0" width="900" height="${Hh}" preserveAspectRatio="xMidYMid slice" xlink:href="${BG_IMG}"/><rect x="0" y="0" width="900" height="${Hh}" fill="rgb(8,10,18)" fill-opacity="0.55"/>`
        : `<rect x="0" y="0" width="900" height="${Hh}" fill="#0a0e17"/>`;
      svg = svg.replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ').replace(/<svg[^>]*>/, (m) => m + layer);
      lastBgMode = hasBird ? 'svg-injected' : 'solid';
    }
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
    { name: 'TP1', price: t.tp1, color: C.green }, { name: 'TP2', price: t.tp2, color: C.green },
    { name: 'TP3', price: t.tp3, color: C.green }, { name: 'STOP', price: t.stop, color: C.red },
  ];
}

function entryCard(x, ohlc, n, interval, useTrend) {
  const stopPct = x.risk / x.entry * 100;
  const maxLev = Math.max(1, Math.min(25, Math.floor(25 / stopPct))); 
  const marginRisk = Math.min(25, (stopPct * maxLev)).toFixed(1);
  
  const tree = cardTree({
    sym: x.sym, side: x.side, tag: `${x.side} • ${interval.toUpperCase()} • SMA20 CROSS${useTrend ? ' + SMA50' : ''} + HTF`,
    rows: levelRows(x), ohlc, from: Math.max(0, n - 48), to: n, levels: levelLines(x), mark: x.idx, bg: true,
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
  const start = Math.max(0, end - 99);
  const tree = cardTree({
    sym: t.sym, side: t.side, tag: `${t.side} • ${interval.toUpperCase()} • ${lev}X`,
    rows: levelRows(t, e.type), ohlc, from: start, to: end, levels: levelLines(t, e.type), mark: t.idx,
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

  // DEMO: ?demo=1[&sym=BTCUSDT][&side=LONG|SHORT][&outcome=SL|TP1|TP2|TP3] sends ONE sample card to Telegram (entry card = bird background).
  if (q.demo === '1') {
    try {
      const sym = (q.sym || 'BTCUSDT').toUpperCase();
      const side = (q.side || 'LONG').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
      BG_ON = q.bgimg !== '0'; // demo path: explicit per-call value
      const raw = await getJSON(`${BASE}/fapi/v1/klines?symbol=${sym}&interval=${interval}&limit=200`);
      const k = raw.slice(0, -1);
      const h = k.map(x => +x[2]), l = k.map(x => +x[3]), c = k.map(x => +x[4]);
      const ohlc = k.map(x => [+x[1], +x[2], +x[3], +x[4], x[6]]);
      const n = c.length - 1, dir = side === 'LONG' ? 1 : -1;
      const oc = (q.outcome || '').toUpperCase(), isOut = ['SL', 'TP1', 'TP2', 'TP3'].includes(oc);
      const ei = isOut ? n - 12 : n, entry = c[ei];
      let risk = 2 * atr(h, l, c);
      if (risk < entry * 0.006) risk = entry * 0.006;
      let vol = 0;
      try { const tk = await getJSON(`${BASE}/fapi/v1/ticker/24hr?symbol=${sym}`); vol = +tk.quoteVolume; } catch (e) {}
      const x = {
        sym, side, entry, risk, idx: ei, closeTime: +k[ei][6], vol, live: entry,
        zoneLo: entry * 0.998, zoneHi: entry * 1.002, stop: entry - dir * risk,
        tp1: entry + dir * risk, tp2: entry + dir * risk * 2, tp3: entry + dir * risk * 3,
      };
      let card;
      if (isOut) {
        const px = oc === 'SL' ? x.stop : x[oc.toLowerCase()], r = oc === 'SL' ? -1 : +oc.slice(2);
        const e = { type: oc, time: +k[n][6], price: px, r, idx: n };
        const t = { ...x, events: [e], status: oc === 'SL' ? 'SL' : oc };
        card = outcomeCard(t, e, ohlc, n, interval, parseFloat(q.lev) || 5, true);
      } else card = entryCard(x, ohlc, n, interval, true);
      const d = await deliver('🧪 DEMO CARD\n\n' + card.caption, await renderPng(card.tree));
      return res.status(200).json({ demo: 'sent', version: VERSION, sym, side, via: d.via, bgOn: BG_ON, bgLoaded: BG_IMG.length > 1000, bgMode: lastBgMode, imageError: lastImageError });
    } catch (e) { return res.status(500).json({ demo: 'failed', error: String(e.message || e), imageError: lastImageError }); }
  }

  const parseIntSafe = (val, def) => { const p = parseInt(val, 10); return isNaN(p) ? def : p; };
  const parseFloatSafe = (val, def) => { const p = parseFloat(val); return isNaN(p) ? def : p; };

  const windowMin = parseFloatSafe(q.window, parseFloatSafe(process.env.SCAN_WINDOW_MIN, Math.min(10, barMin - 1)));
  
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
  BG_ON = q.bgimg !== '0'; // always reset per request: warm Vercel instances keep module variables, so an old bgimg=0 call must not stick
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

  // ---------- daily per-coin report: &report=coins (cron e.g. 00:05 UTC). &dry=1 previews, &mintrades=3, &topn=5 ----------
  if (q.report === 'coins') {
    const minT = parseIntSafe(q.mintrades, 3), topN = parseIntSafe(q.topn, 5);
    const rankCoins = (list) => {
      const by = {};
      list.forEach(t => { const r = tradeR(t); if (r === null) return; (by[t.sym] = by[t.sym] || []).push(r); });
      return Object.entries(by).filter(([, l]) => l.length >= minT).map(([sym, l]) => {
        const tot = l.reduce((a, b) => a + b, 0);
        return { sym, trades: l.length, wins: l.filter(r => r > 0).length, totalR: +tot.toFixed(1), avgR: +(tot / l.length).toFixed(2) };
      }).sort((a, b) => b.totalR - a.totalR);
    };
    const coinLine = (c) => `${c.sym.replace('USDT', '')}  ${c.wins}/${c.trades} wins  ${c.totalR >= 0 ? '+' : ''}${c.totalR}R`;
    const coinSection = (title, rows) => {
      if (!rows.length) return `<b>${title}</b>\n<i>not enough trades yet (need ${minT}+ per coin)</i>`;
      const best = rows.slice(0, topN), worst = rows.slice(topN).slice(-topN).reverse(); // worst never repeats a coin already in best
      return `<b>${title}</b>\n<b>Best:</b>\n${best.map(coinLine).join('\n')}` + (worst.length ? `\n<b>Worst:</b>\n${worst.map(coinLine).join('\n')}` : '');
    };
    const coinDate = new Date(now - 3600000).toISOString().slice(0, 10);
    const coinCaption = `🪙 <b>COIN REPORT — ${coinDate}</b> (${interval})\n\n${coinSection('SHORTS', rankCoins(closed.filter(t => t.side === 'SHORT')))}\n\n${coinSection('LONGS', rankCoins(closed.filter(t => t.side === 'LONG')))}\n\n<i>Small samples (${minT}+ trades per coin). Theoretical, no fees/slippage. Any TP counts as a win.</i>`;
    if (dry) return res.status(200).json({ report: 'coins dry run (not sent)', preview: coinCaption });
    const cd = await deliver(coinCaption, null);
    return res.status(200).json({ report: 'coins sent', via: cd.via });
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
        let d;
        try { d = await deliver(caption, await renderPng(tree)); } catch (e) { d = { ok: false, via: ['error:' + String(e.message || e)] }; }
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
        let d;
        try { d = await deliver(caption, await renderPng(tree), replyTo); } catch (er) { d = { ok: false, via: ['error:' + String(er.message || er)] }; }
        if (!d.ok) { try { await redis([['DEL', key]]); } catch (er) {} }
        sent.push({ sym: t.sym, type: e.type, via: d.via });
      } else {
        nOut++;
        const { tree, caption } = outcomeCard(t, e, r.ohlc, r.n, interval, lev, useTrend);
        sent.push({ sym: t.sym, type: e.type, via: (await deliver(caption, await renderPng(tree), replyTo)).via });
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
    sent, version: VERSION, bgOn: BG_ON, bgLoaded: typeof BG_IMG !== 'undefined' && BG_IMG.length > 1000, bgMode: lastBgMode, imageError: lastImageError,
    errors: errors.slice(0, 20), errorCount: errors.length,
  });
};

module.exports.__test = { cardTree, entryCard, outcomeCard, renderPng, analyse };

// Paste your Base64 string here if you want the background image back.
const BG_IMG = 'data:image/jpeg;base64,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'; 
