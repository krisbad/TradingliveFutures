// TAKE-PROFITS AS LIMIT ORDERS (Dec 22, owner: "yes, also for the live trades"). FEE CHECK backtest, 80 coins, live limits: Oct-Dec +28.4 -> +36.4R,
// Jul-Oct -24.9 -> -14.1R, because a resting limit pays 0.02% instead of 0.05% and has no slippage.
// Trades still open exactly as before (market take-profits go in at once, so a trade is never without them). Every minute limitTps() swaps each take-profit of a
// managed trade for a reduce-only LIMIT order one tick nearer to the entry, so a touch of the target fills it. Anything Binance refuses stays a market take-profit.
// The rest of the code only knows algo orders. wrap() shows our limit orders to it as such: id "L:<symbol>:<orderId>", in openAlgoOrders and algoOrder.
// Stops are not touched: closePosition or full-size reduce-only stops have priority over resting reduce-only orders on Binance.
// Env TP_LIMIT=0 = no new swaps (limit orders already in place keep working).
'use strict';
const PRE = 'tltp', isL = id => /^L:/.test(String(id)), split = id => { const m = /^L:(.+):(\d+)$/.exec(String(id)); return m ? { symbol: m[1], orderId: m[2] } : null; };
const asAlgo = o => ({ algoId: `L:${o.symbol}:${o.orderId}`, symbol: o.symbol, side: o.side, orderType: 'TAKE_PROFIT_MARKET', triggerPrice: o.price, quantity: String(+(+o.origQty - +(o.executedQty || 0)).toPrecision(12)), reduceOnly: true, closePosition: false, workingType: process.env.TP_TRIGGER || 'CONTRACT_PRICE', createTime: +o.time || +o.updateTime || 0, tpLimit: 1 });
const ours = o => String(o.clientOrderId || '').startsWith(PRE) && o.type === 'LIMIT' && (o.reduceOnly === true || o.reduceOnly === 'true');
function wrap(req, ttl = 4000) {
  let memo = null, at = 0; // openOrders without a symbol costs 40 weight: kept 4 s, dropped after every write
  return async (method, path, params = {}, signed = true) => {
    if (path === '/fapi/v1/openAlgoOrders' && method === 'GET') {
      const a = await req(method, path, params, signed), list = Array.isArray(a) ? a : a.orders || [];
      if (!memo || Date.now() - at > ttl) { memo = await req('GET', '/fapi/v1/openOrders', {}); at = Date.now(); } // an error goes up: better no run than "this trade has no take-profit"
      return list.concat(memo.filter(o => ours(o) && (!params.symbol || o.symbol === params.symbol)).map(asAlgo));
    }
    if (path === '/fapi/v1/algoOrder' && isL(params.algoId)) {
      const s = split(params.algoId); if (!s) throw new Error('bad order id'); if (method === 'DELETE') memo = null;
      const o = await req(method, '/fapi/v1/order', s, signed); if (method !== 'GET') return o;
      return { algoId: params.algoId, algoStatus: o.status === 'FILLED' ? 'FINISHED' : /NEW|PARTIALLY_FILLED/.test(o.status) ? '' : 'CANCELED' }; // '' = still open: callers look again next minute
    }
    if (method !== 'GET') memo = null;
    if (path === '/fapi/v1/income' && method === 'GET') return require('./bnb.js').toUsdt(await req(method, path, params, signed)); // fees paid in BNB, shown in USDT
    return req(method, path, params, signed);
  };
}
const decs = s => { const t = String(s).replace(/0+$/, ''); return t.includes('.') ? t.split('.')[1].length : 0; };
async function limitTps(B, email, redis) {
  if (process.env.TP_LIMIT === '0') return [];
  const out = [], now = Date.now(), raw = (await redis([['HGETALL', 'amv:p:' + email]]))[0] || [], plans = {};
  for (let i = 0; i < raw.length; i += 2) { try { plans[raw[i]] = JSON.parse(raw[i + 1]); } catch (e) {} }
  const syms = Object.keys(plans).filter(k => !plans[k].pending && (plans[k].tpIds || []).some(id => id && !isL(id) && !/^passed/.test(id)) && now - (plans[k].tlTry || 0) > 30 * 60000); if (!syms.length) return out;
  const algos = await B.req('GET', '/fapi/v1/openAlgoOrders'), pos = (await B.req('GET', '/fapi/v2/positionRisk')).filter(p => +p.positionAmt !== 0); let info = null;
  for (const sym of syms) {
    const pl = plans[sym], P = pos.find(p => p.symbol === sym); if (!P) continue; const long = +P.positionAmt > 0, qty = Math.abs(+P.positionAmt); if ((pl.side === 'LONG') !== long) continue;
    const tps = algos.filter(o => o.symbol === sym && /TAKE_PROFIT/.test(String(o.orderType || o.type || ''))), todo = pl.tpIds.map((id, m) => ({ m, o: tps.find(o => String(o.algoId) === String(id)) })).filter(x => x.o && !x.o.tpLimit); if (!todo.length) continue;
    const save = () => redis([['HSET', 'amv:p:' + email, sym, JSON.stringify(pl)]]), done = []; let bad = '';
    try {
      if (!info) { info = {}; (await B.req('GET', '/fapi/v1/exchangeInfo', {}, false)).symbols.forEach(s0 => { const f = n => s0.filters.find(z => z.filterType === n) || {}; info[s0.symbol] = { tick: +f('PRICE_FILTER').tickSize, dp: decs(f('PRICE_FILTER').tickSize), step: +f('LOT_SIZE').stepSize, dq: decs(f('LOT_SIZE').stepSize), minQty: +f('LOT_SIZE').minQty }; }); }
      const inf = info[sym]; if (!inf || !(inf.tick > 0) || !(inf.step > 0)) continue;
      const all = o => o.closePosition === true || o.closePosition === 'true', sizes = tps.filter(o => !all(o)).reduce((s, o) => s + +(o.quantity || o.origQty || 0), 0), closers = tps.filter(all).length;
      if (closers > 1 || sizes > qty * 1.0001 || (closers && sizes >= qty * 0.9999)) { pl.tlTry = now; await save(); continue; } // sizes don't add up: more than the position would make Binance cancel some. Left as they are
      const last = +(await B.req('GET', '/fapi/v1/ticker/price', { symbol: sym }, false)).price;
      for (const { m, o } of todo) {
        const t = +o.triggerPrice; if (!(t > 0) || !(last > 0) || (long ? t - last : last - t) / last < 0.001) continue; // less than 0.1% away: too close to swap safely, the market order takes it
        const q = Math.floor((all(o) ? qty - sizes : +(o.quantity || o.origQty)) / inf.step + 1e-6) * inf.step; if (!(q >= inf.minQty)) continue;
        const near = inf.tick / t < 0.0005 ? (long ? t - inf.tick : t + inf.tick) : t, price = (Math.round(near / inf.tick) * inf.tick).toFixed(inf.dp), cid = `${PRE}${now.toString(36)}${m}`, side = long ? 'SELL' : 'BUY';
        try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); } catch (e) { bad = 'old order could not be cancelled (' + e.message + ')'; break; } // maybe it has just triggered
        let r = null; try { r = await B.req('POST', '/fapi/v1/order', { symbol: sym, side, type: 'LIMIT', timeInForce: 'GTC', price, quantity: q.toFixed(inf.dq), reduceOnly: 'true', newClientOrderId: cid }); }
        catch (e) { bad = e.message; if (e.unknown) { await new Promise(z => setTimeout(z, 1500)); try { r = await B.req('GET', '/fapi/v1/order', { symbol: sym, origClientOrderId: cid }); } catch (e2) {} } } // no clear answer: look whether it went in
        if (r && r.orderId) { bad = ''; pl.tpIds[m] = `L:${sym}:${r.orderId}`; await save(); done.push(price); continue; }
        try { const b = await B.req('POST', '/fapi/v1/algoOrder', Object.assign({ algoType: 'CONDITIONAL', symbol: sym, side, type: 'TAKE_PROFIT_MARKET', workingType: o.workingType || 'CONTRACT_PRICE', triggerPrice: String(o.triggerPrice) }, all(o) ? { closePosition: 'true' } : { quantity: String(o.quantity || o.origQty), reduceOnly: 'true' })); pl.tpIds[m] = String(b.algoId || ''); bad = 'limit refused (' + bad + '), market take-profit put back'; }
        catch (e) { pl.tpIds[m] = ''; bad = `⚠️ limit refused (${bad}) and the market take-profit at ${o.triggerPrice} could not be put back (${e.message}): check this trade's take-profits in Binance`; }
        await save(); break;
      }
    } catch (e) { bad = bad || String(e.message || e); }
    if (bad) { pl.tlTry = now; try { await save(); } catch (e) {} out.push({ sym, error: `take-profit as limit order on ${sym}: ${bad}` }); }
    if (done.length) out.push({ sym, placed: `🎯 ${sym}: take-profit${done.length > 1 ? 's' : ''} ${done.join(' / ')} now limit order${done.length > 1 ? 's' : ''} (lower fee)` });
  }
  return out;
}
module.exports = { wrap, limitTps, isL };
