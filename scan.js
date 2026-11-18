// SMC Pro Terminal - serverless scanner (Vercel Function)
// Scans Binance spot pairs on closed candles and sends setups to Telegram (+ Discord).
// Runs without your browser/page open. No dependencies (Node 18+ global fetch).

const BASE = 'https://api.binance.com';

const DEFAULT_PAIRS = 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,DOGEUSDT,ADAUSDT,AVAXUSDT,LINKUSDT,TONUSDT';
const TF_MIN = { '15m': 15, '1h': 60, '4h': 240 };

// ---------- indicators ----------
function ema(v, p) {
  const k = 2 / (p + 1); const out = []; let e = v[0];
  for (let i = 0; i < v.length; i++) { e = i === 0 ? v[0] : v[i] * k + e * (1 - k); out.push(e); }
  return out;
}
function rsi(c, p = 14) {
  let g = 0, l = 0;
  for (let i = 1; i <= p; i++) { const d = c[i] - c[i - 1]; d >= 0 ? g += d : l -= d; }
  g /= p; l /= p;
  for (let i = p + 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    g = (g * (p - 1) + Math.max(d, 0)) / p;
    l = (l * (p - 1) + Math.max(-d, 0)) / p;
  }
  return l === 0 ? 100 : 100 - 100 / (1 + g / l);
}
function atr(h, l, c, p = 14) {
  const tr = [];
  for (let i = 1; i < c.length; i++) tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
  let a = tr.slice(0, p).reduce((x, y) => x + y, 0) / p;
  for (let i = p; i < tr.length; i++) a = (a * (p - 1) + tr[i]) / p;
  return a;
}
function macdHist(c) {
  const e12 = ema(c, 12), e26 = ema(c, 26);
  const line = c.map((_, i) => e12[i] - e26[i]);
  const sig = ema(line, 9);
  return line.map((x, i) => x - sig[i]);
}

// ---------- scoring ----------
function analyse(sym, tf, raw) {
  const closed = raw.slice(0, -1); // drop the still-forming candle
  if (closed.length < 120) return null;
  const o = closed.map(k => +k[1]), h = closed.map(k => +k[2]), l = closed.map(k => +k[3]),
        c = closed.map(k => +k[4]), v = closed.map(k => +k[5]);
  const n = c.length - 1;
  const closeTime = closed[n][6];

  const e25 = ema(c, 25)[n], e99 = ema(c, 99)[n];
  const hist = macdHist(c);
  const r = rsi(c);
  const a = atr(h, l, c);
  const prevH = Math.max(...h.slice(n - 20, n)), prevL = Math.min(...l.slice(n - 20, n));
  const avgV = v.slice(n - 20, n).reduce((x, y) => x + y, 0) / 20;
  const volSpike = v[n] > avgV * 1.5;

  const score = (side) => {
    const long = side === 'LONG';
    let s = 0; const why = [];
    if (long ? e25 > e99 : e25 < e99) { s += 30; why.push('trend'); }
    if (long ? hist[n] > 0 : hist[n] < 0) {
      const rising = long ? hist[n] > hist[n - 1] : hist[n] < hist[n - 1];
      s += rising ? 20 : 10; why.push('MACD');
    }
    if (long ? (r >= 45 && r <= 70) : (r >= 30 && r <= 55)) { s += 15; why.push('RSI ' + r.toFixed(0)); }
    const sweep = long ? (l[n] < prevL && c[n] > prevL) : (h[n] > prevH && c[n] < prevH);
    if (sweep) { s += 20; why.push('liquidity sweep'); }
    if (volSpike && (long ? c[n] > o[n] : c[n] < o[n])) { s += 15; why.push('volume spike'); }
    return { s, why };
  };
  const L = score('LONG'), S = score('SHORT');
  const side = L.s >= S.s ? 'LONG' : 'SHORT';
  const best = side === 'LONG' ? L : S;
  const entry = c[n], risk = 1.5 * a;
  const dir = side === 'LONG' ? 1 : -1;
  return {
    sym, tf, side, score: best.s, why: best.why, closeTime,
    entry, stop: entry - dir * risk, tp1: entry + dir * risk * 1.5, tp2: entry + dir * risk * 3,
  };
}

// ---------- helpers ----------
const fmt = (x) => x >= 100 ? x.toFixed(2) : x >= 1 ? x.toFixed(4) : x.toPrecision(4);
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

// ---------- handler ----------
module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(500).json({ error: 'Set CRON_SECRET in Vercel env vars' });
  const q = req.query || {};
  const ok = req.headers.authorization === `Bearer ${secret}` || q.key === secret;
  if (!ok) return res.status(401).json({ error: 'unauthorized' });

  const tf = TF_MIN[q.tf || process.env.TF] ? (q.tf || process.env.TF) : '1h';
  const minScore = +(q.min || process.env.MIN_SCORE || 70);
  const windowMin = +(q.window || process.env.WINDOW_MIN || 15); // must match your cron interval
  const dry = q.dry === '1';
  const pairs = (process.env.PAIRS || DEFAULT_PAIRS).split(',').map(s => s.trim().toUpperCase()).filter(Boolean).slice(0, 25);

  const results = await Promise.all(pairs.map(async (sym) => {
    try {
      const r = await fetch(`${BASE}/api/v3/klines?symbol=${sym}&interval=${tf}&limit=200`);
      if (!r.ok) return { sym, error: 'HTTP ' + r.status };
      return analyse(sym, tf, await r.json()) || { sym, error: 'not enough data' };
    } catch (e) { return { sym, error: String(e.message || e) }; }
  }));

  const now = Date.now();
  // Stateless de-dupe: only alert on a candle that closed within the last cron window,
  // so each setup is sent once per candle.
  const fresh = results.filter(x => x.score >= minScore && now - x.closeTime < windowMin * 60000)
                       .sort((a, b) => b.score - a.score);

  let sent = [];
  if (!dry) {
    for (const x of fresh) {
      const msg = `${x.side === 'LONG' ? '🟢' : '🔴'} ${x.sym} ${x.side} (${x.tf}) score ${x.score}/100\n` +
        `Entry ${fmt(x.entry)}\nStop ${fmt(x.stop)}\nTP1 ${fmt(x.tp1)} (1.5R)\nTP2 ${fmt(x.tp2)} (3R)\n` +
        `Why: ${x.why.join(', ')}\nScreener only - confirm on the chart before trading.`;
      sent.push({ sym: x.sym, via: await send(msg) });
    }
  }
  res.status(200).json({
    tf, minScore, scanned: pairs.length, alerts: fresh.length, sent,
    top: results.filter(x => x.score != null).sort((a, b) => b.score - a.score).slice(0, 5)
      .map(x => ({ sym: x.sym, side: x.side, score: x.score })),
    errors: results.filter(x => x.error),
  });
};
