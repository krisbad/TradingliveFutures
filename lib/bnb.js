// Dec 22: with "pay fees in BNB" on, Binance books commissions in BNB (income row asset BNB, e.g. -0.00003). Added up as USDT they would look like nothing,
// so the daily loss limit and the PnL history would miss the fees. toUsdt() turns such rows into USDT at the current BNB price.
'use strict';
const { mdFetch } = require('./md.js');
let px = 0, at = 0;
async function bnbPrice() {
  if (px && Date.now() - at < 300000) return px;
  try { const r = await mdFetch('https://fapi.binance.com/fapi/v1/ticker/price?symbol=BNBUSDT', { signal: AbortSignal.timeout(8000) }), v = +(await r.json()).price; if (v > 0) { px = v; at = Date.now(); } } catch (e) {}
  if (!px) throw new Error('BNB price not readable'); return px; // an older price is close enough for fees
}
async function toUsdt(rows) {
  if (!Array.isArray(rows) || !rows.some(r => r && r.asset === 'BNB' && r.incomeType !== 'TRANSFER')) return rows;
  const p = await bnbPrice(); return rows.map(r => r && r.asset === 'BNB' && r.incomeType !== 'TRANSFER' ? Object.assign({}, r, { income: String(+r.income * p), asset: 'USDT' }) : r);
}
module.exports = { toUsdt, bnbPrice };
