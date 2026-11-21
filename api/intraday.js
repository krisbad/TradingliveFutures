// Short-timeframe signal scanner + result tracker (Vercel Function) - closed candles only.
// LONG: candle close crosses ABOVE SMA20. SHORT: crosses BELOW. Stop = 2x ATR14. TP1/2/3 = 1R/2R/3R.
// Sends entry alerts AND outcome alerts (TP1/TP2/TP3/Stop hit) by replaying recent candles - no database needed.
// Scans EVERY Binance USDT-M perpetual futures pair (fetched live from exchangeInfo).
// Env vars: TG_TOKEN, TG_CHAT_ID, CRON_SECRET, DISCORD_WEBHOOK (optional), LEVERAGE (optional),
//           PAIRS (optional: leave unset or ALL to scan everything, or a comma list to restrict), MIN_VOL_USDT (optional)
// Query params: interval=15m|30m|1h|2h|4h (default 1h), window=<min>, risk=<%>, lev=<x> (ROI display, default 5),
//               trend=0, live=0, drift=<%>, minvol=<24h USDT volume>, pairs=A,B,C, maxalerts=<n>, maxout=<n>,
//               dry=1, all=1, test=1

const BASE = 'https://fapi.binance.com';

// ---- Optional Upstash Redis (REST) for exact "never repeat" + "outcomes only for setups I sent" ----
// Add the Upstash Redis integration in Vercel (Storage / Marketplace). It sets these env vars automatically.
const R_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const R_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const HAS_REDIS = !!(R_URL && R_TOKEN);
const TTL = 14 * 24 * 3600;
async function redis(cmds) {
  const r = await fetch(R_URL + '/pipeline', {
    method: 'POST', headers: { Authorization: 'Bearer ' + R_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error('redis HTTP ' + r.status);
  return (await r.json()).map(x => x.result);
}
const INTERVAL_MIN = { '5m': 5, '15m': 15, '30m': 30, '1h': 60, '2h': 120, '4h': 240 };
const CONCURRENCY = 10;          // parallel kline requests
const TIME_BUDGET_MS = 45000;    // stop fetching new pairs after this, so the function never times out
const SEND_GAP_MS = 1000;        // Telegram allows ~1 msg/sec to one chat
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function getJSON(url, tries = 4) {
  let lastStatus = 0;
  for (let a = 0; a < tries; a++) {
    const r = await fetch(url);
    if (r.ok) return r.json();
    lastStatus = r.status;
    if (r.status === 418 || (r.status !== 429 && r.status < 500)) break; // 418 = IP banned, 4xx = our fault: don't hammer
    const ra = +(r.headers && r.headers.get ? r.headers.get('retry-after') : 0) || 0;
    await sleep(Math.min(8, ra || 2 * (a + 1)) * 1000); // rate limited: wait, then retry
  }
  throw new Error('HTTP ' + lastStatus);
}
const fmtVol = (v) => v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(0) + 'K' : String(Math.round(v));

const sma = (a, p, end) => a.slice(end - p + 1, end + 1).reduce((x, y) => x + y, 0) / p;
function atr(h, l, c, p = 14) {
  const tr = [];
  for (let i = 1; i < c.length; i++) tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
  let a = tr.slice(0, p).reduce((x, y) => x + y, 0) / p;
  for (let i = p; i < tr.length; i++) a = (a * (p - 1) + tr[i]) / p;
  return a;
}
const fmt = (x) => x >= 100 ? x.toFixed(2) : x >= 1 ? x.toFixed(4) : x.toPrecision(5);
const sgn = (x, d = 2) => (x >= 0 ? '+' : '') + x.toFixed(d);
function dur(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return [d ? d + 'd' : '', h ? h + 'h' : '', mm ? mm + 'm' : ''].filter(Boolean).join(' ') || '0m';
}

// Signal on candle index i (or null). Returns { side:null, filtered } when the trend filter blocks it.
function signalAt(h, l, c, i, useTrend) {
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
  const a = atr(h.slice(0, i + 1), l.slice(0, i + 1), c.slice(0, i + 1));
  const dir = side === 'LONG' ? 1 : -1, entry = c[i], risk = 2 * a;
  return {
    side, entry, risk, atr: a,
    zoneLo: entry * 0.998, zoneHi: entry * 1.002,
    stop: entry - dir * risk,
    tp1: entry + dir * risk, tp2: entry + dir * risk * 2, tp3: entry + dir * risk * 3,
  };
}

// Replays all candles: finds every signal, then walks forward to see which target / stop was hit first.
function analyse(sym, raw, useTrend) {
  const k = raw.slice(0, -1); // drop the still-forming candle
  if (k.length < 60) return null;
  const h = k.map(x => +x[2]), l = k.map(x => +x[3]), c = k.map(x => +x[4]), ct = k.map(x => x[6]);
  const n = c.length - 1;
  const trades = [];
  let entry = null, filtered = null, blockedOpen = null;
  let blockedUntil = -1; // one trade per pair at a time: no new signal until the previous one hit its stop or TP3

  for (let i = 50; i <= n; i++) {
    if (i <= blockedUntil) {
      if (i === n) { const b = signalAt(h, l, c, i, useTrend); if (b && b.side) blockedOpen = b.side; }
      continue;
    }
    const s = signalAt(h, l, c, i, useTrend);
    if (!s) continue;
    if (!s.side) { if (i === n) filtered = s.filtered; continue; }
    const t = { sym, ...s, closeTime: ct[i], events: [], status: 'OPEN' };
    const long = t.side === 'LONG', tps = [t.tp1, t.tp2, t.tp3];
    let tp = 0;
    t.endIdx = n;
    for (let j = i + 1; j <= n; j++) {
      // conservative: if one candle touches both the stop and a target, the stop counts first
      if (long ? l[j] <= t.stop : h[j] >= t.stop) {
        t.events.push({ type: 'SL', time: ct[j], price: t.stop, r: -1 });
        t.status = 'SL'; t.endIdx = j;
        break;
      }
      let reached = tp;
      tps.forEach((lv, m) => { if (long ? h[j] >= lv : l[j] <= lv) reached = Math.max(reached, m + 1); });
      if (reached > tp) {
        tp = reached;
        t.events.push({ type: 'TP' + tp, time: ct[j], price: tps[tp - 1], r: tp });
        if (tp === 3) { t.status = 'TP3'; t.endIdx = j; break; }
      }
    }
    trades.push(t);
    blockedUntil = t.endIdx;
    if (i === n) entry = t;
  }
  return { sym, trades, entry, filtered, blockedOpen };
}

function outcomeMsg(t, e, interval, lev, useTrend) {
  const dir = t.side === 'LONG' ? 1 : -1;
  const move = dir * (e.price - t.entry) / t.entry * 100;
  const head = e.type === 'SL' ? '🛑 STOP LOSS HIT' : e.type === 'TP3' ? '🎯 TP3 FINAL TARGET HIT' : `✅ ${e.type} HIT`;
  const stopPct = t.risk / t.entry * 100;
  let m =
`${head} — ${t.sym} ${t.side}

Entry: ${fmt(t.entry)}
${e.type === 'SL' ? 'Stop' : e.type}: ${fmt(e.price)}
Price Move: ${sgn(move)}%
${lev}x ROI: ${sgn(move * lev)}%
R Multiple: ${sgn(e.r)}R
Time Held: ${dur(e.time - t.closeTime)}
SETUP: ${interval.toUpperCase()} SMA20 cross${useTrend ? ' + SMA50 trend' : ''}`;
  if (e.type !== 'SL' && e.type !== 'TP3') m += '\n\nTrade still open, stop unchanged.';
  if (stopPct * lev >= 100) m += `\n\n⚠️ At ${lev}x the ${stopPct.toFixed(1)}% stop is beyond liquidation: a real trade would have been liquidated before the stop.`;
  m += '\n\nTheoretical result: entry at candle close, no fees or slippage; if a candle touches both stop and target, the stop is counted first.';
  return m;
}

async function send(text, replyTo) {
  const out = [];
  let msgId = null;
  const { TG_TOKEN, TG_CHAT_ID, DISCORD_WEBHOOK } = process.env;
  if (TG_TOKEN && TG_CHAT_ID) {
    const body = { chat_id: TG_CHAT_ID, text };
    if (replyTo) { body.reply_to_message_id = +replyTo; body.allow_sending_without_reply = true; } // thread result under its setup
    const tg = () => fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    let r = await tg();
    if (r.status === 429) { // rate limited: wait the time Telegram asks for, retry once
      let wait = 3;
      try { wait = Math.min(15, (await r.clone().json()).parameters.retry_after || 3); } catch (e) {}
      await sleep(wait * 1000);
      r = await tg();
    }
    try { msgId = (await r.json()).result.message_id; } catch (e) {}
    out.push('telegram:' + r.status);
  }
  if (DISCORD_WEBHOOK) {
    const r = await fetch(DISCORD_WEBHOOK, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: text }),
    });
    out.push('discord:' + r.status);
  }
  return { via: out, msgId, ok: out.length > 0 && out.every(x => /:2\d\d$/.test(x)) };
}

module.exports = async (req, res) => {
  const t0 = Date.now(); // Vercel limit is 60s (maxDuration): stop sending before that
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(500).json({ error: 'Set CRON_SECRET in Vercel env vars' });
  const q = req.query || {};
  if (!(req.headers.authorization === `Bearer ${secret}` || q.key === secret))
    return res.status(401).json({ error: 'unauthorized' });

  if (q.test === '1') return res.status(200).json({ test: (await send('✅ Signal scanner connected.')).via });

  const interval = q.interval || process.env.SCAN_INTERVAL || '15m';
  const barMin = INTERVAL_MIN[interval];
  if (!barMin) return res.status(400).json({ error: 'interval must be one of ' + Object.keys(INTERVAL_MIN).join(', ') });

  // Ping ONCE per candle, 1-2 min after it closes (1h: minute 2 of every hour), so every
  // entry and every outcome is sent exactly once. Never ping more often than the candle length.
  const windowMin = +(q.window || process.env.SCAN_WINDOW_MIN || (HAS_REDIS ? barMin - 1 : Math.min(10, barMin - 1)));
  const risk = +(q.risk || process.env.RISK_PCT || 1);
  const lev = +(q.lev || process.env.LEVERAGE || 5);
  const dry = q.dry === '1';
  const useTrend = q.trend !== '0';
  const useLive = q.live !== '0';
  const maxDrift = +(q.drift || 0.5);
  // ---------- pair list: all USDT-M perpetuals unless restricted ----------
  const envPairs = (q.pairs || process.env.PAIRS || '').trim().toUpperCase();
  // one ticker call gives 24h volume, last price AND the symbol list (saves the exchangeInfo call)
  const tick = {};
  let tickErr = null;
  try { (await getJSON(`${BASE}/fapi/v1/ticker/24hr`)).forEach(t => { tick[t.symbol] = { price: +t.lastPrice, vol: +t.quoteVolume }; }); } catch (e) { tickErr = e.message; }
  let pairs;
  try {
    if (envPairs && envPairs !== 'ALL') pairs = envPairs.split(',').map(x => x.trim()).filter(Boolean);
    else if (Object.keys(tick).length) pairs = Object.keys(tick).filter(x => x.endsWith('USDT') && !x.includes('_')); // USDT perps (delivery contracts contain "_")
    else {
      const info = await getJSON(`${BASE}/fapi/v1/exchangeInfo`);
      pairs = info.symbols.filter(x => x.contractType === 'PERPETUAL' && x.status === 'TRADING' && x.quoteAsset === 'USDT').map(x => x.symbol);
    }
  } catch (e) {
    return res.status(502).json({ error: 'Could not load Binance futures symbols: ' + e.message + (tickErr ? ' (ticker: ' + tickErr + ')' : '') + (/451|403/.test(e.message) ? ' (Binance blocks some regions, set a non-US Vercel function region)' : /429|418/.test(e.message) ? ' (Binance rate limit on this IP: wait a few minutes, do not refresh repeatedly)' : '') });
  }
  const minVol = +(q.minvol || process.env.MIN_VOL_USDT || 0);
  if (minVol && Object.keys(tick).length) pairs = pairs.filter(x => (tick[x] ? tick[x].vol : 0) >= minVol);

  // ---------- fetch + analyse every pair with limited concurrency ----------
  const deadline = Date.now() + TIME_BUDGET_MS;
  const results = [];
  let next = 0, banned = false;
  const worker = async () => {
    while (next < pairs.length) {
      const sym = pairs[next++];
      if (Date.now() > deadline || banned) { results.push({ sym, timedOut: true }); continue; }
      try {
        let r = await fetch(`${BASE}/fapi/v1/klines?symbol=${sym}&interval=${interval}&limit=499`); // 499 = lowest request weight
        if (r.status === 429) { await sleep(2000); r = await fetch(`${BASE}/fapi/v1/klines?symbol=${sym}&interval=${interval}&limit=499`); }
        if (r.status === 418) { banned = true; results.push({ sym, error: 'HTTP 418' }); continue; }
        if (!r.ok) { results.push({ sym, error: 'HTTP ' + r.status }); continue; }
        results.push(analyse(sym, await r.json(), useTrend) || { sym, short: true }); // short = newly listed, <60 candles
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

  // ---------- new entries ----------
  const skipped = ok.filter(x => x.filtered).map(x => `${x.sym}: ${x.filtered}`);
  ok.filter(x => x.blockedOpen).forEach(x => skipped.push(`${x.sym}: already has an open trade, no repeat ${x.blockedOpen}`));
  const fresh = ok.map(x => x.entry).filter(e => e && (all || now - e.closeTime < windowMin * 60000));
  for (const x of fresh) {
    const t = tick[x.sym];
    x.vol = t ? t.vol : 0;
    x.live = t ? t.price : null;
    x.drift = useLive && x.live ? Math.abs(x.live - x.entry) / x.entry * 100 : 0;
  }
  let alerts = fresh.filter(x => !useLive || x.drift <= maxDrift);
  fresh.filter(x => !alerts.includes(x)).forEach(x => skipped.push(`${x.sym}: price moved ${x.drift.toFixed(2)}% from entry`));
  alerts.sort((a, b) => b.vol - a.vol); // most liquid first, so the cap drops the thinnest coins
  const maxAlerts = +(q.maxalerts || 15);
  const notSent = alerts.slice(maxAlerts).map(x => `${x.sym} ${x.side}`);
  alerts = alerts.slice(0, maxAlerts);

  // ---------- outcomes of earlier signals ----------
  // Only setups that were actually sent get results. With Redis this is exact; without it we only look at
  // trades opened in the last TRACK_HOURS (best effort).
  const catchupMin = +(q.catchup || 360);
  const trackMs = +(q.trackhours || process.env.TRACK_HOURS || 24) * 3600000;
  const trades = ok.flatMap(x => x.trades);
  let outcomes = [];
  let redisErr = null;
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
    outcomes.sort((a, b) => a.e.time - b.e.time); // TP1 before TP2 before TP3, oldest first
  } else {
    for (const t of trades) {
      if (now - t.closeTime > trackMs) continue;
      const evs = all ? t.events : t.events.filter(e => now - e.time < windowMin * 60000);
      if (evs.length) outcomes.push({ t, e: evs[evs.length - 1], replyTo: null });
    }
    outcomes.sort((a, b) => a.e.time - b.e.time);
  }
  const outAlerts = outcomes; // capped while sending, after already-sent events are skipped
  const maxOut = +(q.maxout || 20);

  // ---------- backtest stats over the candles we loaded ----------
  const closed = ok.flatMap(x => x.trades).filter(t => t.status !== 'OPEN');
  const wins = closed.filter(t => t.status === 'TP3').length, losses = closed.length - wins;
  const stats = {
    candlesPerPair: 499, closed: closed.length, wins, losses,
    winRate: closed.length ? +(wins / closed.length * 100).toFixed(1) + '%' : 'n/a',
    totalR: wins * 3 - losses, // TP3 = +3R, stop = -1R, before fees
    open: ok.flatMap(x => x.trades).filter(t => t.status === 'OPEN').length,
  };

  const sent = [];
  if (!dry) {
    for (const x of alerts) {
      if (Date.now() - t0 > 50000) break;
      const stopPct = (x.risk / x.entry * 100);
      const maxLev = Math.max(1, Math.floor(50 / stopPct));
      const msg =
`🚨 ${interval.toUpperCase()} Signal
COIN: ${x.sym}
NOW: ${x.live ? fmt(x.live) : 'n/a'}
TYPE: ${x.side}
EXCHANGE: Binance Futures (USDT-M perp)
24H VOL: $${fmtVol(x.vol)}
ENTRY ZONE: ${fmt(x.zoneLo)} - ${fmt(x.zoneHi)}
TP1: ${fmt(x.tp1)} (1R)
TP2: ${fmt(x.tp2)} (2R)
TP3: ${fmt(x.tp3)} (3R)
STOP LOSS: ${fmt(x.stop)} (${stopPct.toFixed(1)}% away)

Candle closed: ${new Date(x.closeTime).toISOString().slice(11, 16)} UTC

Why: ${interval} close crossed ${x.side === 'LONG' ? 'above' : 'below'} SMA20${useTrend ? ', trend confirmed by SMA50' : ''}; stop is 2x ATR14; completed candles only.

Risk: size so a stop-out loses about ${risk}% of your account. Stop is ${stopPct.toFixed(1)}% away, so leverage above ~${Math.min(maxLev, 10)}x leaves little room. Shorter timeframes give more signals and more noise/fees. Not financial advice; no strategy wins every trade.`;
      if (HAS_REDIS) { // claim first: if another run already sent this setup, skip it
        const key = `e:${x.sym}:${x.closeTime}`;
        let got;
        try { got = (await redis([['SET', key, 'pending', 'NX', 'EX', TTL]]))[0]; } catch (e) { redisErr = String(e.message || e); continue; }
        if (got !== 'OK') { skipped.push(`${x.sym}: setup already sent`); continue; }
        const r = await send(msg);
        try { await redis([r.ok ? ['SET', key, String(r.msgId || '1'), 'EX', TTL] : ['DEL', key]]); } catch (e) {}
        sent.push({ sym: x.sym, type: 'entry', via: r.via });
      } else {
        sent.push({ sym: x.sym, type: 'entry', via: (await send(msg)).via });
      }
      await sleep(SEND_GAP_MS);
    }
    let nOut = 0;
    for (const { t, e, replyTo } of outAlerts) {
      if (nOut >= maxOut || Date.now() - t0 > 52000) break;
      if (HAS_REDIS) { // each TP/stop event is sent once
        const key = `o:${t.sym}:${t.closeTime}:${e.type}`;
        let got;
        try { got = (await redis([['SET', key, '1', 'NX', 'EX', TTL]]))[0]; } catch (er) { redisErr = String(er.message || er); continue; }
        if (got !== 'OK') continue;
        nOut++;
        const r = await send(outcomeMsg(t, e, interval, lev, useTrend), replyTo);
        if (!r.ok) { try { await redis([['DEL', key]]); } catch (er) {} }
        sent.push({ sym: t.sym, type: e.type, via: r.via });
      } else {
        nOut++;
        sent.push({ sym: t.sym, type: e.type, via: (await send(outcomeMsg(t, e, interval, lev, useTrend))).via });
      }
      await sleep(SEND_GAP_MS);
    }
  }

  res.status(200).json({
    interval, windowMin, scanned: ok.length, listed: pairs.length, tooNew, timedOut,
    signals: alerts.map(x => `${x.sym} ${x.side}`),
    outcomes: sent.filter(x => x.type !== 'entry').map(x => `${x.sym} ${x.type}`),
    dedupe: HAS_REDIS ? 'redis' : 'none (window only)', belowFive: alerts.length < 5, redisErr,
    skipped, notSent, stats, sent,
    errors: errors.slice(0, 20), errorCount: errors.length,
  });
};
