// Telegram price alerts (Dec 11). Alerts you set with 🔔 in the chart app are kept on the server (when you are logged in) and
// checked by the every-minute result checker (/api/scan?...&only=results). When price reaches one, a short text message goes to
// the bot's Telegram chat and the alert is removed. Works with the app closed. No sound in the app any more.
//
// Redis:
//   pa:users          set of emails that have alerts
//   pa:<email>        hash id -> JSON { sym, price, dir: 'up'|'down', note, created, spot }
//   pa:hist:<email>   list of the last 20 fired alerts (newest first)
//   pa:lock           one run at a time (40 s)

const FAPI = 'https://fapi.binance.com', SAPI = 'https://data-api.binance.vision';
const { mdFetch } = require('./md.js'); // Dec 20: futures market data via our websocket server, Binance as fallback
const getJSON = async (u) => { const r = await mdFetch(u); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
const fmt = (p) => { const a = Math.abs(p); return (a >= 1000 ? p.toFixed(2) : a >= 1 ? p.toFixed(4) : a >= 0.01 ? p.toFixed(5) : p.toPrecision(4)).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''); };
const esc = (t) => String(t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// high/low of the 1-minute candles since the alert was set (so a quick wick between two checks still counts), plus the last price
async function priceState(sym, spot, since) {
  const base = spot ? `${SAPI}/api/v3/klines` : `${FAPI}/fapi/v1/klines`;
  const k = await getJSON(`${base}?symbol=${sym}&interval=1m&limit=5`);
  let hi = -Infinity, lo = Infinity;
  k.forEach(c => { if (+c[6] >= since) { hi = Math.max(hi, +c[2]); lo = Math.min(lo, +c[3]); } });
  const last = k.length ? +k[k.length - 1][4] : NaN;
  if (!isFinite(hi)) { hi = last; lo = last; }
  return { hi, lo, last };
}

async function runPriceAlerts(redis, send) {
  const [lock] = await redis([['SET', 'pa:lock', '1', 'NX', 'EX', '40']]);
  if (lock !== 'OK') return { skipped: 'busy' };
  const out = { checked: 0, fired: [] };
  try {
    const emails = (await redis([['SMEMBERS', 'pa:users']]))[0] || [];
    const all = [];
    for (const email of emails.slice(0, 50)) {
      const raw = (await redis([['HGETALL', 'pa:' + email]]))[0] || [];
      if (!raw.length) { await redis([['SREM', 'pa:users', email]]); continue; }
      for (let i = 0; i < raw.length; i += 2) { try { all.push(Object.assign({ id: raw[i], email }, JSON.parse(raw[i + 1]))); } catch (e) {} }
    }
    out.checked = all.length;
    const syms = [...new Set(all.map(a => a.sym + '|' + (a.spot ? 1 : 0)))].slice(0, 60), st = {};
    await Promise.all(syms.map(async (k) => {
      const [sym, sp] = k.split('|'), since = Math.min(...all.filter(a => a.sym === sym).map(a => a.created || 0)) - 60000;
      try { st[k] = await priceState(sym, sp === '1', since); } catch (e) {}
    }));
    for (const a of all) {
      const s = st[a.sym + '|' + (a.spot ? 1 : 0)]; if (!s) continue;
      const hit = a.dir === 'up' ? (s.hi >= a.price || s.last >= a.price) : (s.lo <= a.price || s.last <= a.price);
      if (!hit) continue;
      const [del] = await redis([['HDEL', 'pa:' + a.email, a.id]]);
      if (!del) continue; // another run already sent it
      const text = `🔔 <b>${esc(a.sym)}</b> ${a.dir === 'up' ? 'rose to' : 'fell to'} <b>${fmt(a.price)}</b> · now ${fmt(s.last)}${a.note ? '\n' + esc(a.note) : ''}`;
      let ok = false; try { ok = !!(await send(text)).ok; } catch (e) {}
      await redis([['LPUSH', 'pa:hist:' + a.email, JSON.stringify(Object.assign({}, a, { email: undefined, hit: Date.now(), hitPx: s.last, sent: ok }))], ['LTRIM', 'pa:hist:' + a.email, '0', '19']]);
      out.fired.push(`${a.sym} ${a.dir} ${a.price}${ok ? '' : ' (telegram failed)'}`);
    }
  } finally { await redis([['DEL', 'pa:lock']]); }
  return out;
}

module.exports = { runPriceAlerts };
