// Daily signal bot (Vercel Function) - closed daily candles only.
// LONG: daily close crosses ABOVE SMA20. SHORT: crosses BELOW. Stop = 2x ATR14 (never closer than 0.5% to entry).
// Uses the same env vars as scan.js: TG_TOKEN, TG_CHAT_ID, CRON_SECRET, PAIRS, DISCORD_WEBHOOK (optional)
//
// Aligned with scan.js: alerts are now the same image card (Liverpool artwork + chart + levels) made by scan.js's
// own card engine, with the same minimum-stop floor and 24h volume floor. Put this file next to scan.js in /api.
//
// No collisions with scan.js / intraday.js:
//   - its Redis claim key stays  d:SYM:closeTime  (scan.js and intraday.js use e: / o: / tl:), so a daily setup can
//     never block, or be mistaken for, a 15m setup on the same coin;
//   - the strategy, the pairs list and the 00:05 UTC schedule are unchanged;
//   - alerts are paced 1.1 s apart so a daily run cannot trip Telegram's rate limit while a 15m scan is sending.
// If the card engine ever fails, the old plain-text alert is sent instead, so a signal is never lost.
// Filters now match scan.js: SMA50 trend, volume >= volx x 20-day average, no longs while BTC's daily close is below its SMA50, stop cap (default 12%, daily stops are wide).
// Query params: window=<min>, risk=<%>, dry=1, all=1, test=1, minvol=<24h USDT volume>, minstop=<%>, maxstop=<% 0=off>, volx=<x, 0=off>, trend=0, btc=0, card=0 (plain text)

const { mdFetch } = require('../lib/md.js'); // Dec 20: market data via our websocket server, Binance as fallback
const BASE = 'https://fapi.binance.com';   // USDT-M futures, same data and symbols as scan.js (was spot)

// Optional Upstash Redis (same env vars as intraday.js) so each daily setup is sent exactly once.
const R_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const R_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const HAS_REDIS = !!(R_URL && R_TOKEN);
async function redis(cmds) {
  const r = await fetch(R_URL + '/pipeline', {
    method: 'POST', headers: { Authorization: 'Bearer ' + R_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) { let why = ''; try { why = String((await r.json()).error || ''); } catch (e) {} throw new Error('redis HTTP ' + r.status + (why ? ': ' + why.replace(/[A-Za-z0-9_-]{30,}/g, '…').slice(0, 160) : '')); }
  return (await r.json()).map(x => x.result);
}
const DEFAULT_PAIRS = 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,DOGEUSDT,ADAUSDT,AVAXUSDT,LINKUSDT,TONUSDT';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const sma = (a, p, end) => a.slice(end - p + 1, end + 1).reduce((x, y) => x + y, 0) / p;
function atr(h, l, c, p = 14) {
  const tr = [];
  for (let i = 1; i < c.length; i++) tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
  let a = tr.slice(0, p).reduce((x, y) => x + y, 0) / p;
  for (let i = p; i < tr.length; i++) a = (a * (p - 1) + tr[i]) / p;
  return a;
}
const fmt = (x) => x >= 100 ? x.toFixed(2) : x >= 1 ? x.toFixed(4) : x.toPrecision(5);

function analyse(sym, raw, o) {
  const k = raw.slice(0, -1); // drop the still-forming daily candle
  if (k.length < 55) return null;
  const h = k.map(x => +x[2]), l = k.map(x => +x[3]), c = k.map(x => +x[4]), v = k.map(x => +x[5]);
  const n = c.length - 1;
  const smaNow = sma(c, 20, n), smaPrev = sma(c, 20, n - 1);
  let side = null;
  if (c[n - 1] <= smaPrev && c[n] > smaNow) side = 'LONG';
  if (c[n - 1] >= smaPrev && c[n] < smaNow) side = 'SHORT';
  if (!side) return { sym, side: null };
  const closeTime = k[n][6], skip = (why) => ({ sym, side: null, closeTime, filtered: `${side} ${why}` });
  if (o.trend && ((side === 'LONG' && c[n] < sma(c, 50, n)) || (side === 'SHORT' && c[n] > sma(c, 50, n)))) return skip('against SMA50 trend');
  if (o.volX > 0) {
    const avg = v.slice(n - 20, n).reduce((x, y) => x + y, 0) / 20;
    if (avg > 0 && v[n] < avg * o.volX) return skip(`on weak volume (${(v[n] / avg).toFixed(1)}x avg, need ${o.volX}x)`);
  }
  if (side === 'LONG' && o.btcBelow && sym !== 'BTCUSDT') return skip('while BTC daily close is below its SMA50');
  const a = atr(h, l, c), dir = side === 'LONG' ? 1 : -1;
  const entry = c[n];
  let risk = 2 * a;
  if (o.minStopPct > 0 && risk / entry * 100 < o.minStopPct) risk = entry * o.minStopPct / 100; // stop floor, same idea as scan.js
  if (o.maxStopPct > 0 && risk / entry * 100 > o.maxStopPct) return skip(`stop too wide (${(risk / entry * 100).toFixed(1)}% away, max ${o.maxStopPct}%)`);
  return {
    sym, side, closeTime, entry, risk, atr: a,
    zoneLo: entry * 0.995, zoneHi: entry * 1.005,
    stop: entry - dir * risk,
    tp1: entry + dir * risk, tp2: entry + dir * risk * 2, tp3: entry + dir * risk * 3,
    idx: n, ohlc: k.map(x => [+x[1], +x[2], +x[3], +x[4], x[6]]), // [open, high, low, close, closeTime] for the chart
  };
}

async function send(text) { // plain-text fallback (the original alert)
  const out = [];
  const { TG_TOKEN, TG_CHAT_ID, DISCORD_WEBHOOK } = process.env;
  if (TG_TOKEN && TG_CHAT_ID) {
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: TG_CHAT_ID, text }),
    });
    out.push('telegram:' + r.status);
  }
  if (DISCORD_WEBHOOK) {
    const r = await fetch(DISCORD_WEBHOOK, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: text }),
    });
    out.push('discord:' + r.status);
  }
  return out;
}

function textAlert(x, risk) {
  const stopPct = (x.risk / x.entry * 100);
  const maxLev = Math.max(1, Math.floor(50 / stopPct)); // leverage where stop ~ 50% margin loss is NOT reached; keep well below
  return `🚨 Daily Signal
COIN: ${x.sym}
TYPE: ${x.side}
EXCHANGE: Binance
ENTRY ZONE: ${fmt(x.zoneLo)} - ${fmt(x.zoneHi)}
TP1: ${fmt(x.tp1)} (1R)
TP2: ${fmt(x.tp2)} (2R)
TP3: ${fmt(x.tp3)} (3R)
STOP LOSS: ${fmt(x.stop)} (${stopPct.toFixed(1)}% away)

Why: daily close crossed ${x.side === 'LONG' ? 'above' : 'below'} SMA20 with SMA50 trend, volume and BTC filters; stop is 2x ATR14; completed candles only.

Risk: size so a stop-out loses about ${risk}% of your account. Stop is ${stopPct.toFixed(1)}% away, so leverage above ~${Math.min(maxLev, 10)}x leaves little room. Not financial advice; no strategy wins every trade.`;
}

module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(500).json({ error: 'Set CRON_SECRET in Vercel env vars' });
  const q = req.query || {};
  if (!(req.headers.authorization === `Bearer ${secret}` || q.key === secret))
    return res.status(401).json({ error: 'unauthorized' });

  if (q.test === '1') return res.status(200).json({ test: await send('✅ Daily signal bot connected.') });

  const windowMin = +(q.window || process.env.DAILY_WINDOW_MIN || 120); // run the pinger ~00:05 UTC daily
  const risk = +(q.risk || process.env.RISK_PCT || 1);                 // % of account risked per trade
  const dry = q.dry === '1';
  const minStopPct = q.minstop !== undefined ? +q.minstop : 0.5;       // same default as scan.js
  const minVol = +(q.minvol || process.env.MIN_VOL_USDT || 2000000);   // same default as scan.js: 24h USDT volume floor
  const maxStopPct = q.maxstop !== undefined ? +q.maxstop : 12;        // daily 2x ATR stops are wide; a stop wider than this is skipped
  const volX = q.volx !== undefined ? +q.volx : 1.5;                   // signal-day volume must beat the 20-day average by this factor (0 = off)
  const useTrend = q.trend !== '0', useBtc = q.btc !== '0';
  const pairs = (process.env.PAIRS || DEFAULT_PAIRS).split(',').map(s => s.trim().toUpperCase()).filter(Boolean).slice(0, 25);

  // Bitcoin daily trend (last closed daily candle vs its SMA50): blocks longs in a falling market
  let btcBelow = false;
  if (useBtc) {
    try {
      const rb = await mdFetch(`${BASE}/fapi/v1/klines?symbol=BTCUSDT&interval=1d&limit=100`);
      if (rb.ok) { const kb = (await rb.json()).slice(0, -1).map(x => +x[4]); if (kb.length >= 51) btcBelow = kb[kb.length - 1] < sma(kb, 50, kb.length - 1); }
    } catch (e) { /* no BTC data: do not block */ }
  }
  const results = await Promise.all(pairs.map(async (sym) => {
    try {
      const r = await mdFetch(`${BASE}/fapi/v1/klines?symbol=${sym}&interval=1d&limit=100`);
      if (!r.ok) return { sym, error: 'HTTP ' + r.status };
      return analyse(sym, await r.json(), { minStopPct, maxStopPct, volX, trend: useTrend, btcBelow }) || { sym, error: 'not enough data (needs 55 daily candles)' };
    } catch (e) { return { sym, error: String(e.message || e) }; }
  }));

  const now = Date.now();
  let fresh = results.filter(x => x.side && (q.all === '1' || now - x.closeTime < windowMin * 60000));
  const skipped = results.filter(x => x.filtered && (q.all === '1' || now - x.closeTime < windowMin * 60000)).map(x => `${x.sym}: ${x.filtered}`);

  // 24h volume + last price for the signals only (one request): used for the volume floor and the card footer
  if (fresh.length) {
    try {
      const r = await mdFetch(`${BASE}/fapi/v1/ticker/24hr`);   // futures has no symbols= filter: one call, keep only the signals
      if (r.ok) {
        const tk = {};
        const want = new Set(fresh.map(x => x.sym));
        (await r.json()).forEach(t => { if (want.has(t.symbol)) tk[t.symbol] = { price: +t.lastPrice, vol: +t.quoteVolume }; });
        fresh.forEach(x => { if (tk[x.sym]) { x.vol = tk[x.sym].vol; x.live = tk[x.sym].price; } });
        if (minVol) {
          fresh.filter(x => x.vol !== undefined && x.vol < minVol).forEach(x => skipped.push(`${x.sym}: 24h volume $${Math.round(x.vol)} below floor $${minVol}`));
          fresh = fresh.filter(x => x.vol === undefined || x.vol >= minVol);
        }
      }
    } catch (e) { /* no ticker: send without the volume line rather than lose the signal */ }
  }

  // scan.js's card engine (same artwork, chart and layout as the 15m entry alerts)
  let engine = null, engineErr = null;
  if (q.card !== '0') { try { engine = require('./scan.js').__test; } catch (e) { engineErr = String(e.message || e); } }

  const sent = [];
  if (!dry) {
    for (const x of fresh) {
      const key = `d:${x.sym}:${x.closeTime}`;
      if (HAS_REDIS) {
        let got;
        try { got = (await redis([['SET', key, '1', 'NX', 'EX', 14 * 24 * 3600]]))[0]; } catch (e) { continue; }
        if (got !== 'OK') continue; // already sent
      }
      let via, ok, card = false;
      if (engine) {
        try {
          const { tree, caption } = engine.entryCard(x, x.ohlc, x.idx, '1d', useTrend, { htf: false, stopNote: `2x ATR14 (min ${minStopPct}%${maxStopPct > 0 ? ', max ' + maxStopPct + '%' : ''}) · daily signal: results are not tracked, manage the stop yourself` });
          const png = await engine.renderPng(tree);
          const r = await engine.deliver(caption, png);
          via = r.via; ok = r.ok; card = !!png;
        } catch (e) { engineErr = String(e.message || e); via = null; }
      }
      if (!via) { via = await send(textAlert(x, risk)); ok = via.length > 0 && via.every(v => /:2\d\d$/.test(v)); }
      if (HAS_REDIS && !ok) { try { await redis([['DEL', key]]); } catch (e) {} }
      sent.push({ sym: x.sym, via, card });
      await sleep(1100);
    }
  }
  res.status(200).json({
    dedupe: HAS_REDIS ? 'redis (d: keys)' : 'none (window only)', filters: { trend: useTrend, volX, btc: useBtc ? (btcBelow ? 'BTC below SMA50: longs blocked' : 'BTC ok') : 'off', maxStopPct }, scanned: pairs.length, signals: fresh.map(x => `${x.sym} ${x.side}`), skipped, sent,
    cards: engine ? 'scan.js engine' : (q.card === '0' ? 'off (card=0)' : 'unavailable, sent plain text'), engineErr,
    errors: results.filter(x => x.error),
  });
};
