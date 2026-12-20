// Market-data server (Dec 20). Runs always-on on Render and keeps Binance USDT-M futures market data live over websockets,
// so the Vercel functions stop hammering Binance's REST API from Vercel's shared IP addresses (shared IPs = ban risk).
//
// It answers the SAME URLs and JSON as Binance, so the app only swaps the host (lib/md.js) and falls back to Binance if this is down:
//   GET /fapi/v1/klines?symbol=&interval=&limit=   candles from memory, kept live by <sym>@kline_<iv> streams
//   GET /fapi/v1/ticker/24hr[?symbol=]             from the !ticker@arr stream
//   GET /fapi/v1/ticker/price[?symbol=]            from the !ticker@arr stream
//   GET /fapi/v1/premiumIndex[?symbol=]            from the !markPrice@arr@1s stream
//   GET /fapi/v1/exchangeInfo                      REST, cached 30 min
//   GET /health                                    status (no key needed)
// Every other request needs header x-md-key = MD_KEY. No dependencies: Node 22+ has fetch and WebSocket built in.
//
// Candles are loaded once over REST the first time a coin/interval is asked for, then kept up to date by its stream.
// Anything not asked for in 6 hours is dropped and unsubscribed. If a stream drops or lags, the next request tops up from REST
// (a small limit=99 call), so an answer is never older than the request. Binance REST weight is watched: above 1800/min, or
// after a 418/429, REST calls wait or the last good data is served.
'use strict';
const http = require('http');

const PORT = +process.env.PORT || 10000;
const KEY = process.env.MD_KEY || '';
const REST = process.env.MD_REST || 'https://fapi.binance.com';
const WSS = process.env.MD_WSS || 'wss://fstream.binance.com/stream';
const KEEP = 1000;                 // candles kept per coin/interval (Binance max per request)
const IDLE_MS = 6 * 3600e3;        // drop a coin/interval nobody asked for in this long
const PER_CONN = 200;              // streams per websocket connection (Binance allows 1024)
const IV_MS = { '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '2h': 7200e3, '4h': 14400e3, '6h': 21600e3, '8h': 28800e3, '12h': 43200e3, '1d': 86400e3 };

process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));
process.on('uncaughtException', (e) => console.error('uncaughtException', e));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- Binance REST, weight-aware
let usedW = 0, usedAt = 0, bannedUntil = 0;
const stats = { rest: 0, restW: 0, served: 0, fromRest: 0, topups: 0, errors: 0, started: Date.now() };
async function rest(path, w = 1) {
  if (Date.now() < bannedUntil) throw new Error('binance cool-down ' + Math.ceil((bannedUntil - Date.now()) / 1000) + 's');
  if (Date.now() - usedAt < 60e3 && usedW + w > 1800) await sleep(61e3 - (Date.now() - usedAt)); // stay well under 2400/min
  stats.rest++; stats.restW += w;
  const r = await fetch(REST + path, { signal: AbortSignal.timeout(10e3) });
  const uw = +r.headers.get('x-mbx-used-weight-1m'); if (uw >= 0) { usedW = uw; usedAt = Date.now(); }
  if (r.status === 418 || r.status === 429) {
    const ra = +r.headers.get('retry-after') || 60; bannedUntil = Date.now() + ra * 1000; stats.errors++;
    log('BINANCE', r.status, 'retry-after', ra); throw new Error('binance ' + r.status);
  }
  if (!r.ok) { stats.errors++; throw new Error('binance HTTP ' + r.status + ' ' + (await r.text()).slice(0, 120)); }
  return r.json();
}
const klW = (lim) => lim < 100 ? 1 : lim < 500 ? 2 : lim <= 1000 ? 5 : 10;

// ---------------------------------------------------------------- websocket pool
const conns = []; // { ws, streams:Set, open, id }
let msgId = 1;
const want = new Map(); // stream name -> conn
function connFor(stream) {
  let c = conns.find(x => x.streams.size < PER_CONN);
  if (!c) { c = { streams: new Set(), open: false, queue: [], id: conns.length }; conns.push(c); openConn(c); }
  return c;
}
function openConn(c) {
  const ws = new WebSocket(WSS); c.ws = ws; c.open = false; c.openedAt = Date.now();
  ws.onopen = () => {
    c.open = true; c.queue = [];
    if (c.streams.size) sendSub(c, 'SUBSCRIBE', [...c.streams]);
    log('ws', c.id, 'open,', c.streams.size, 'streams');
  };
  ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch (e) { return; } if (m && m.stream && m.data) onData(m.stream, m.data); };
  ws.onclose = () => {
    c.open = false; log('ws', c.id, 'closed, reconnecting');
    for (const s of c.streams) { const k = candles.get(streamKey(s)); if (k) k.gap = true; } // missed messages while down: top up from REST on next ask
    setTimeout(() => openConn(c), 2000 + Math.random() * 3000);
  };
  ws.onerror = () => {};
}
function sendSub(c, method, params) { // Binance: max 10 incoming messages/s per connection -> batches of 100, 250 ms apart
  for (let i = 0; i < params.length; i += 100) c.queue.push({ method, params: params.slice(i, i + 100), id: msgId++ });
  pump(c);
}
function pump(c) {
  if (c.pumping) return; c.pumping = true;
  (async () => { while (c.queue.length && c.open) { try { c.ws.send(JSON.stringify(c.queue.shift())); } catch (e) {} await sleep(250); } c.pumping = false; })();
}
function subscribe(stream) {
  if (want.has(stream)) return; const c = connFor(stream); c.streams.add(stream); want.set(stream, c);
  if (c.open) sendSub(c, 'SUBSCRIBE', [stream]);
}
function unsubscribe(stream) {
  const c = want.get(stream); if (!c) return; want.delete(stream); c.streams.delete(stream);
  if (c.open) sendSub(c, 'UNSUBSCRIBE', [stream]);
}
// Binance drops every connection after 24 h: reopen each one a little before that, one at a time
setInterval(() => { for (const c of conns) if (c.open && Date.now() - c.openedAt > 23 * 3600e3) { try { c.ws.close(); } catch (e) {} break; } }, 60e3);

// ---------------------------------------------------------------- candles
const candles = new Map(); // 'BTCUSDT|15m' -> { sym, iv, rows:[binance rows], lastMsg, lastAsk, gap, loading }
const streamOf = (sym, iv) => sym.toLowerCase() + '@kline_' + iv;
const streamKey = (s) => { const m = /^(.+)@kline_(.+)$/.exec(s); return m ? m[1].toUpperCase() + '|' + m[2] : null; };
function rowOf(k) { return [k.t, k.o, k.h, k.l, k.c, k.v, k.T, k.q, k.n, k.V, k.Q, '0']; }
function merge(e, rows) { // rows sorted by openTime; replaces same-openTime rows, appends newer, keeps the last KEEP+1
  if (!e.rows.length) { e.rows = rows.slice(-(KEEP + 1)); return; }
  const byT = new Map(e.rows.map((r, i) => [r[0], i]));
  for (const r of rows) { const i = byT.get(r[0]); if (i !== undefined) e.rows[i] = r; else if (r[0] > e.rows[e.rows.length - 1][0]) { e.rows.push(r); byT.set(r[0], e.rows.length - 1); } }
  if (e.rows.length > KEEP + 1) e.rows = e.rows.slice(-(KEEP + 1));
}
function onData(stream, d) {
  if (stream === '!ticker@arr') return onTickers(d);
  if (stream === '!markPrice@arr@1s') return onMarks(d);
  if (!d.k) return;
  const e = candles.get(d.k.s + '|' + d.k.i); if (!e) return;
  const last = e.rows[e.rows.length - 1], ms = IV_MS[e.iv];
  if (last && d.k.t > last[0] + ms) e.gap = true; // skipped a candle (missed messages)
  merge(e, [rowOf(d.k)]); e.lastMsg = Date.now(); if (d.k.x) e.closedT = d.k.t;
}
const bucket = (iv, t) => Math.floor(t / IV_MS[iv]) * IV_MS[iv];
function fresh(e, need) {
  if (e.gap || e.rows.length < Math.min(need, KEEP)) return false;
  const c = conns.find(x => x.streams.has(streamOf(e.sym, e.iv))); if (!c || !c.open) return false;
  const now = Date.now(), b = bucket(e.iv, now), last = e.rows[e.rows.length - 1];
  // the candle that just closed must have its final (closed) update; the stream sends it right at the close
  if (now - b < 15e3 && e.closedT !== b - IV_MS[e.iv] && last[0] <= b - IV_MS[e.iv]) return false;
  if (last[0] < b - IV_MS[e.iv]) return false; // more than a full candle behind
  return true;
}
async function getKlines(sym, iv, limit) {
  const key = sym + '|' + iv; let e = candles.get(key);
  if (!e) { e = { sym, iv, rows: [], lastMsg: 0, lastAsk: 0, gap: false }; candles.set(key, e); subscribe(streamOf(sym, iv)); }
  e.lastAsk = Date.now();
  if (!fresh(e, limit)) {
    if (!e.loading) e.loading = (async () => {
      const full = e.rows.length < Math.min(limit, KEEP), lim = full ? (limit < 500 ? 499 : KEEP) : 99; // top-ups are cheap (weight 1)
      const rows = await rest(`/fapi/v1/klines?symbol=${sym}&interval=${iv}&limit=${lim}`, klW(lim));
      if (full) e.rows = []; merge(e, rows); e.gap = false; stats.fromRest++; if (!full) stats.topups++;
      const b = bucket(iv, Date.now()); if (rows.some(r => r[0] === b - IV_MS[iv])) e.closedT = b - IV_MS[iv];
    })().finally(() => { e.loading = null; });
    try { await e.loading; } catch (err) { if (e.rows.length < Math.min(limit, 50)) throw err; } // Binance unhappy: serve what we have
  }
  stats.served++;
  return e.rows.slice(-limit);
}
setInterval(() => { // drop what nobody uses
  const t = Date.now();
  for (const [k, e] of candles) if (t - e.lastAsk > IDLE_MS) { candles.delete(k); unsubscribe(streamOf(e.sym, e.iv)); }
}, 10 * 60e3);

// ---------------------------------------------------------------- tickers, mark prices, exchange info
const tick = new Map(); let tickAt = 0;
function onTickers(arr) {
  for (const t of arr) {
    const o = tick.get(t.s) || { symbol: t.s };
    Object.assign(o, { priceChange: t.p, priceChangePercent: t.P, weightedAvgPrice: t.w, lastPrice: t.c, lastQty: t.Q, openPrice: t.o, highPrice: t.h, lowPrice: t.l,
      volume: t.v, quoteVolume: t.q, openTime: t.O, closeTime: t.C, firstId: t.F, lastId: t.L, count: t.n });
    tick.set(t.s, o);
  }
  tickAt = Date.now();
}
const mark = new Map(); let markAt = 0;
function onMarks(arr) {
  for (const m of arr) {
    const o = mark.get(m.s) || { symbol: m.s, interestRate: '0.00010000' };
    Object.assign(o, { markPrice: m.p, indexPrice: m.i, estimatedSettlePrice: m.P, lastFundingRate: m.r, nextFundingTime: m.T, time: m.E });
    mark.set(m.s, o);
  }
  markAt = Date.now();
}
async function tickers() {
  if (Date.now() - tickAt > 20e3 || tick.size < 50) { // stream quiet or not loaded yet: REST snapshot (weight 40)
    const a = await rest('/fapi/v1/ticker/24hr', 40); a.forEach(t => tick.set(t.symbol, t)); tickAt = Date.now();
  }
  return tick;
}
async function marks() {
  if (Date.now() - markAt > 20e3 || mark.size < 50) { const a = await rest('/fapi/v1/premiumIndex', 10); a.forEach(m => mark.set(m.symbol, m)); markAt = Date.now(); }
  return mark;
}
let exInfo = null, exAt = 0, exLoading = null;
async function exchangeInfo() {
  if (exInfo && Date.now() - exAt < 30 * 60e3) return exInfo;
  if (!exLoading) exLoading = rest('/fapi/v1/exchangeInfo', 1).then(j => { exInfo = j; exAt = Date.now(); }).finally(() => { exLoading = null; });
  try { await exLoading; } catch (e) { if (!exInfo) throw e; }
  return exInfo;
}

// ---------------------------------------------------------------- HTTP
const send = (res, code, obj) => { const b = JSON.stringify(obj); res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(b); };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), q = Object.fromEntries(u.searchParams);
  try {
    if (u.pathname === '/health' || u.pathname === '/') {
      return send(res, 200, { ok: true, upMin: Math.round((Date.now() - stats.started) / 60e3), keys: candles.size, streams: want.size,
        conns: conns.map(c => ({ open: c.open, streams: c.streams.size })), tickers: tick.size, tickAgeS: tickAt ? Math.round((Date.now() - tickAt) / 1000) : null,
        marks: mark.size, binanceWeight1m: usedW, coolDownS: Math.max(0, Math.round((bannedUntil - Date.now()) / 1000)), ...stats });
    }
    if (!KEY || req.headers['x-md-key'] !== KEY) return send(res, 401, { msg: 'unauthorized' });
    if (req.method !== 'GET') return send(res, 405, { msg: 'GET only' });
    const sym = q.symbol ? String(q.symbol).toUpperCase() : null;
    switch (u.pathname) {
      case '/fapi/v1/klines': {
        const iv = q.interval, limit = Math.max(1, Math.min(KEEP, +q.limit || 500));
        if (!sym || !IV_MS[iv] || q.startTime || q.endTime) { // not cached (time ranges, odd intervals): straight to Binance
          const qs = u.search; return send(res, 200, await rest('/fapi/v1/klines' + qs, klW(+q.limit || 500)));
        }
        return send(res, 200, await getKlines(sym, iv, limit));
      }
      case '/fapi/v1/ticker/24hr': { const t = await tickers(); if (sym) { const o = t.get(sym); return o ? send(res, 200, o) : send(res, 400, { code: -1121, msg: 'Invalid symbol.' }); } return send(res, 200, [...t.values()]); }
      case '/fapi/v1/ticker/price': { const t = await tickers(), one = (o) => ({ symbol: o.symbol, price: o.lastPrice, time: o.closeTime });
        if (sym) { const o = t.get(sym); return o ? send(res, 200, one(o)) : send(res, 400, { code: -1121, msg: 'Invalid symbol.' }); } return send(res, 200, [...t.values()].map(one)); }
      case '/fapi/v1/premiumIndex': { const m = await marks(); if (sym) { const o = m.get(sym); return o ? send(res, 200, o) : send(res, 400, { code: -1121, msg: 'Invalid symbol.' }); } return send(res, 200, [...m.values()]); }
      case '/fapi/v1/exchangeInfo': return send(res, 200, await exchangeInfo());
      default: return send(res, 404, { msg: 'not served here' });
    }
  } catch (e) { stats.errors++; return send(res, 502, { msg: String(e.message || e) }); }
}).listen(PORT, () => {
  log('market-data server on', PORT, KEY ? '' : '(MD_KEY not set: data endpoints refuse every request)');
  subscribe('!ticker@arr'); subscribe('!markPrice@arr@1s');
});
