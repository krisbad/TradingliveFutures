// Short-timeframe signal scanner (Vercel Function) - closed candles only.
// LONG: candle close crosses ABOVE SMA20. SHORT: crosses BELOW. Stop = 2x ATR14.
// Env vars: TG_TOKEN, TG_CHAT_ID, CRON_SECRET, PAIRS, DISCORD_WEBHOOK (optional)
// Query params: interval=15m|30m|1h|2h|4h (default 1h), window=<minutes>, risk=<%>, dry=1, all=1, test=1

const BASE = 'https://api.binance.com';
const DEFAULT_PAIRS = 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,DOGEUSDT,ADAUSDT,AVAXUSDT,LINKUSDT,TONUSDT';
const INTERVAL_MIN = { '5m': 5, '15m': 15, '30m': 30, '1h': 60, '2h': 120, '4h': 240 };

const sma = (a, p, end) => a.slice(end - p + 1, end + 1).reduce((x, y) => x + y, 0) / p;
function atr(h, l, c, p = 14) {
  const tr = [];
  for (let i = 1; i < c.length; i++) tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
  let a = tr.slice(0, p).reduce((x, y) => x + y, 0) / p;
  for (let i = p; i < tr.length; i++) a = (a * (p - 1) + tr[i]) / p;
  return a;
}
const fmt = (x) => x >= 100 ? x.toFixed(2) : x >= 1 ? x.toFixed(4) : x.toPrecision(5);

function analyse(sym, raw) {
  const k = raw.slice(0, -1); // drop the still-forming candle
  if (k.length < 40) return null;
  const h = k.map(x => +x[2]), l = k.map(x => +x[3]), c = k.map(x => +x[4]);
  const n = c.length - 1;
  const smaNow = sma(c, 20, n), smaPrev = sma(c, 20, n - 1);
  let side = null;
  if (c[n - 1] <= smaPrev && c[n] > smaNow) side = 'LONG';
  if (c[n - 1] >= smaPrev && c[n] < smaNow) side = 'SHORT';
  if (!side) return { sym, side: null };
  const a = atr(h, l, c), dir = side === 'LONG' ? 1 : -1;
  const entry = c[n], risk = 2 * a;
  return {
    sym, side, closeTime: k[n][6], entry, risk, atr: a,
    zoneLo: entry * 0.998, zoneHi: entry * 1.002, // tighter zone for short timeframes
    stop: entry - dir * risk,
    tp1: entry + dir * risk, tp2: entry + dir * risk * 2, tp3: entry + dir * risk * 3,
  };
}

async function send(text) {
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

module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(500).json({ error: 'Set CRON_SECRET in Vercel env vars' });
  const q = req.query || {};
  if (!(req.headers.authorization === `Bearer ${secret}` || q.key === secret))
    return res.status(401).json({ error: 'unauthorized' });

  if (q.test === '1') return res.status(200).json({ test: await send('✅ Signal scanner connected.') });

  const interval = q.interval || process.env.SCAN_INTERVAL || '1h';
  const barMin = INTERVAL_MIN[interval];
  if (!barMin) return res.status(400).json({ error: 'interval must be one of ' + Object.keys(INTERVAL_MIN).join(', ') });

  // Only alert on candles that closed recently. Default = 1.5 bars, so run your pinger
  // at least once per candle (e.g. every 15 min for 1h) and you won't miss or double-send.
  const windowMin = +(q.window || process.env.SCAN_WINDOW_MIN || Math.ceil(barMin * 1.5));
  const risk = +(q.risk || process.env.RISK_PCT || 1);
  const dry = q.dry === '1';
  const pairs = (process.env.PAIRS || DEFAULT_PAIRS).split(',').map(s => s.trim().toUpperCase()).filter(Boolean).slice(0, 25);

  const results = await Promise.all(pairs.map(async (sym) => {
    try {
      const r = await fetch(`${BASE}/api/v3/klines?symbol=${sym}&interval=${interval}&limit=100`);
      if (!r.ok) return { sym, error: 'HTTP ' + r.status };
      return analyse(sym, await r.json()) || { sym, error: 'not enough data' };
    } catch (e) { return { sym, error: String(e.message || e) }; }
  }));

  const now = Date.now();
  const fresh = results.filter(x => x.side && (q.all === '1' || now - x.closeTime < windowMin * 60000));
  const sent = [];
  if (!dry) {
    for (const x of fresh) {
      const stopPct = (x.risk / x.entry * 100);
      const maxLev = Math.max(1, Math.floor(50 / stopPct));
      const msg =
`🚨 ${interval.toUpperCase()} Signal
COIN: ${x.sym}
TYPE: ${x.side}
EXCHANGE: Binance
ENTRY ZONE: ${fmt(x.zoneLo)} - ${fmt(x.zoneHi)}
TP1: ${fmt(x.tp1)} (1R)
TP2: ${fmt(x.tp2)} (2R)
TP3: ${fmt(x.tp3)} (3R)
STOP LOSS: ${fmt(x.stop)} (${stopPct.toFixed(1)}% away)

Why: ${interval} close crossed ${x.side === 'LONG' ? 'above' : 'below'} SMA20; stop is 2x ATR14; completed candles only.

Risk: size so a stop-out loses about ${risk}% of your account. Stop is ${stopPct.toFixed(1)}% away, so leverage above ~${Math.min(maxLev, 10)}x leaves little room. Shorter timeframes give more signals and more noise/fees. Not financial advice; no strategy wins every trade.`;
      sent.push({ sym: x.sym, via: await send(msg) });
    }
  }
  res.status(200).json({
    interval, windowMin, scanned: pairs.length, signals: fresh.map(x => `${x.sym} ${x.side}`), sent,
    errors: results.filter(x => x.error),
  });
};
