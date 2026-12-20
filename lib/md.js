// Dec 20: market data goes through our own always-on server on Render (md/server.js), which keeps Binance data live over websockets.
// That keeps the bot's Binance REST calls (from Vercel's shared IP addresses) close to zero, so a ban on a shared IP cannot blind it.
// Same URLs and JSON as Binance; if the server is not set up (env CANDLES_URL / CANDLES_KEY), slow or failing, the call goes to Binance as before.
// Only public GET market data is routed (klines, 24h tickers, prices, mark prices, exchange info). Signed account/order calls never are.
const MD_URL = String(process.env.CANDLES_URL || '').replace(/\/+$/, '');
const MD_KEY = process.env.CANDLES_KEY || '';
const ROUTED = /^\/fapi\/v1\/(klines|ticker\/24hr|ticker\/price|premiumIndex|exchangeInfo)$/;
const stats = { md: 0, fallback: 0 };
async function mdFetch(url, opts) {
  if (MD_URL && MD_KEY && (!opts || !opts.method || opts.method === 'GET')) {
    let u = null; try { u = new URL(url); } catch (e) {}
    if (u && u.hostname === 'fapi.binance.com' && ROUTED.test(u.pathname)) {
      try {
        const r = await fetch(MD_URL + u.pathname + u.search, { headers: { 'x-md-key': MD_KEY }, signal: AbortSignal.timeout(8000) });
        if (r.ok) { stats.md++; return r; }
      } catch (e) {}
      stats.fallback++;
    }
  }
  return fetch(url, opts);
}
module.exports = { mdFetch, mdStats: stats, mdOn: !!(MD_URL && MD_KEY) };
