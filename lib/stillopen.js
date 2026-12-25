// REAL TRADE STILL OPEN (Dec 25, owner: "build that line"). ENA long: the alert said STOP LOSS HIT on one wick of the last price, while the real stop on Binance, a hair lower
// and on the mark price, was never reached. When an alert is finished but the same trade is still open on the account, its Telegram message says so, with the stop on Binance.
// ONLY READS (GET). Any doubt or error, or no answer within 8 seconds: no line, and the message goes out as before. Coins of Wild Coin Short / Spot Listing Short are not seen here
// (guard in lib/stopmove.js client). Off: env STILL_OPEN=0. Checks: node scripts/stillopen-test.js
'use strict';
const FINAL = new Set(['SL', 'TS', 'TP3']), MIN = 6e4, parse = v => { try { return v ? JSON.parse(v) : null; } catch (e) { return null; } };
async function look(redis, loadKey, t, make) {
  const [aut, amv] = await redis([['SMEMBERS', 'aut:on'], ['SMEMBERS', 'amv:on']]), all = [...new Set([...(aut || []), ...(amv || [])])], email = aut && aut.length === 1 ? aut[0] : all.length === 1 ? all[0] : '';
  if (!email) return ''; const key = await loadKey(email); if (!key) return ''; const B = make(key); await B.sync();
  const P = (await B.req('GET', '/fapi/v2/positionRisk', { symbol: t.sym })).find(p => p.symbol === t.sym && +p.positionAmt !== 0), long = t.side === 'LONG'; if (!P || (+P.positionAmt > 0) !== long) return '';
  const pl = parse((await redis([['HGET', 'amv:p:' + email, t.sym]]))[0]), R = +t.risk || Math.abs(t.entry - t.stop), e = +P.entryPrice; // the same trade: opened after this alert, near its entry
  if (pl && +pl.at > 0 && +pl.at < t.closeTime - MIN || !(Math.abs(e - t.entry) <= R)) return '';
  const r = await B.req('GET', '/fapi/v1/openAlgoOrders', { symbol: t.sym }), l = (Array.isArray(r) ? r : r.orders || []).filter(o => { const k = String(o.orderType || o.type || ''); return o.symbol === t.sym && /STOP/.test(k) && !/TAKE/.test(k) && o.side === (long ? 'SELL' : 'BUY'); }).map(o => +(o.triggerPrice || o.stopPrice)).filter(x => x > 0).sort((a, b) => long ? b - a : a - b);
  const u = +P.unRealizedProfit, now = Number.isFinite(u) ? `, now ${u < 0 ? '-' : '+'}$${Math.abs(u).toFixed(2)}` : '';
  return `💼 <b>Only the alert is closed. Your real trade is still open</b>${now}\n${l.length ? `Stop on Binance: <code>${l[0]}</code>` : '⚠️ No stop seen on Binance, please check it'}`;
}
async function line(redis, loadKey, t, e, interval, make = k => require('./stopmove.js').client(k), wait = 8000) {
  if (process.env.STILL_OPEN === '0' || interval !== '15m' || !FINAL.has(e.type)) return ''; let h;
  try { return await Promise.race([look(redis, loadKey, t, make), new Promise(r => { h = setTimeout(r, wait, ''); })]); } catch (x) { console.error('[stillopen]', x.message || x); return ''; } finally { clearTimeout(h); }
}
const put = (caption, s) => { if (!s) return caption; const i = caption.indexOf('\n'), out = i < 0 ? caption + '\n' + s : caption.slice(0, i) + '\n' + s + '\n' + caption.slice(i); return out.replace(/<[^>]+>/g, '').length <= 1020 ? out : caption; }; // under the first line; Telegram allows 1,024 under a picture
module.exports = { line, put };
