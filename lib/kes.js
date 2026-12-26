// KENYA SHILLINGS NEXT TO THE BALANCE (Dec 26, owner). Shillings for 1 dollar, from Binance's own currency list; read at most every 6 hours, display only.
// 0 = not known: the app then shows dollars only. A value outside 50 to 500 is not believed.
'use strict';
let rate = 0, at = 0, tried = 0;
async function kes() {
  const now = Date.now(); if (now - at < 6 * 3600000 || now - tried < 60000) return { rate, at }; tried = now;
  try {
    const j = await (await fetch('https://www.binance.com/bapi/asset/v1/public/asset-service/product/currency', { signal: AbortSignal.timeout(8000) })).json();
    const r = +((j.data || []).find(x => x.pair === 'KES_USD') || {}).rate; if (r > 50 && r < 500) { rate = r; at = now; }
  } catch (e) {}
  if (now - at > 7 * 86400000) rate = 0; return { rate, at };
}
module.exports = { kes };
