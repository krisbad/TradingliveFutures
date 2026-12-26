// WAITING ENTRY for 15m auto-trades (Dec 26, owner): instead of a market order a limit order one price step better than the last price, for at most 5 minutes, then market for what
// is missing. Test on the owner's VPS (scripts/vps/cheaptest.sh): 88% filled, saves 0.026% of the position, account of 560 days -28R -> -12R. It makes trades cheaper, not winners.
// Looked at every 1.5 s, so stop and targets go in within about 2 seconds of the fill. The every-minute checker (handlePending in lib/autotrade.js) is the backup after a restart and
// starts the quick look again. The first part filled = the rest is bought or sold at market at once and everything gets its stop.
// Nothing is ordered twice: the plan (Redis amv:p:<email>, pending 1, we 1) is saved before each order, and each order has its own id. Binance itself cancels the order after 11 minutes.
// Longs too since Dec 26 (owner; longwait.sh on his VPS: PASS, 89% filled, saves 0.025%). Env WAIT_ENTRY: unset = both sides, SHORT = only shorts, 0 = off (market orders as before). Wild Coin Short, pullback limits and hand trades are not touched.
'use strict';
const T = { wait: 5 * 60000, look: 1500, nap: 600, late: 3 * 60000 }, busy = new Set(), watch = new Set(), nap = (ms) => new Promise(r => setTimeout(r, ms)), dec = (s) => (String(s).split('.')[1] || '').replace(/0+$/, '').length;
const on = (side) => { const v = String(process.env.WAIT_ENTRY || 'BOTH').trim().toUpperCase(); return v === 'BOTH' || v === side; };
const near = (p, tick) => (Math.round(p / +tick) * +tick).toFixed(dec(tick)), down = (q, step) => +(Math.floor(q / +step + 1e-6) * +step).toFixed(dec(step));
const posOf = async (B, sym) => (await B.req('GET', '/fapi/v2/positionRisk', { symbol: sym })).find(p => +p.positionAmt !== 0) || null;
const plan = async (redis, email, sym) => { try { return JSON.parse((await redis([['HGET', 'amv:p:' + email, sym]]))[0] || 'null'); } catch (e) { if (e instanceof SyntaxError) return null; throw e; } };
const save = (redis, email, sym, pl) => redis([['HSET', 'amv:p:' + email, sym, JSON.stringify(pl)], ['EXPIRE', 'amv:p:' + email, String(30 * 24 * 3600)]]);
const drop = (redis, email, sym) => redis([['HDEL', 'amv:p:' + email, sym]]);
async function note(redis, email, sym, a) { const at = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'; try { await redis([['LPUSH', 'aut:log:' + email, JSON.stringify({ at, sym, ...a })], ['LTRIM', 'aut:log:' + email, '0', '49']]); } catch (e) {} return { sym, ...a }; }
// the order at Binance: null = it is not known there
async function order(B, sym, cid) { try { return await B.req('GET', '/fapi/v1/order', { symbol: sym, origClientOrderId: cid }); } catch (e) { if (/-2013|does not exist/i.test(e.message)) return null; throw e; } }

// From placeFor, in place of the market order. o = { qty, base: the plan's own fields }. null = refused, nothing is waiting, use the market order
async function place(B, email, x, inf, o, redis) {
  const sym = x.sym, long = x.side === 'LONG', id = email + '|' + sym; if (busy.has(id)) return null; busy.add(id);
  try {
    const last = +(await B.req('GET', '/fapi/v1/ticker/price', { symbol: sym }, false)).price; if (!(last > 0)) return null;
    const px = near(last + (long ? -1 : 1) * +inf.tick, inf.tick), now = Date.now(), cid = 'tlwe' + now + Math.random().toString(36).slice(2, 8); if (!(+px > 0)) return null;
    const pl = { ...o.base, pending: 1, we: 1, cid, qty: o.qty, tpIds: [], stopId: '', stage: 0, at: now, expires: now + T.wait, tick: inf.tick, step: inf.step, minQty: inf.minQty, minNot: inf.minNot };
    await save(redis, email, sym, pl);
    try { await B.req('POST', '/fapi/v1/order', { symbol: sym, side: long ? 'BUY' : 'SELL', type: 'LIMIT', timeInForce: 'GTD', goodTillDate: Math.ceil((now + 660000) / 1000) * 1000, price: px, quantity: o.qty, newClientOrderId: cid }); }
    catch (e) { if (!e.unknown) { await drop(redis, email, sym); return null; } } // no clear answer: the first looks find out whether it went in
    return { px };
  } finally { busy.delete(id); }
}

// One look. Returns { wait } while it goes on, else the end of it
async function tick(B, email, sym, redis) {
  const id = email + '|' + sym; if (busy.has(id)) return { sym, wait: 'waiting entry: being looked at' }; busy.add(id);
  try {
    const pl = await plan(redis, email, sym); if (!pl || !pl.pending || !pl.we) return { sym, over: 1 };
    const A = require('./autotrade.js'), long = pl.side === 'LONG', inf = { tick: pl.tick, step: pl.step, minQty: pl.minQty, minNot: pl.minNot }, end = async (a) => { await drop(redis, email, sym); return note(redis, email, sym, a); };
    let how = 'limit order';
    if (!pl.mk) {
      let o = await order(B, sym, pl.cid);
      if (!o) { if (Date.now() - pl.at < 15000) return { sym, wait: 'waiting entry: order not seen yet' }; const P = await posOf(B, sym); if (!P) return end({ skip: 'waiting entry never reached Binance, no trade' }); }
      else {
        const open = () => /^(NEW|PARTIALLY_FILLED)$/.test(o.status || ''); let ds = false;
        if (open() && !(+o.executedQty > 0)) { try { ds = A.DAY_STOP_R > 0 && (await redis([['GET', 'aut:dstop:' + email]]))[0] === new Date(Date.now()).toISOString().slice(0, 10); } catch (e) {}
          if (!ds && Date.now() < pl.expires) return { sym, wait: `waiting entry @ ${o.price} (${Math.max(0, Math.round((pl.expires - Date.now()) / 1000))} s left, then market)` }; }
        const was = open();
        if (was) { try { await B.req('DELETE', '/fapi/v1/order', { symbol: sym, origClientOrderId: pl.cid }); } catch (e) {} o = await order(B, sym, pl.cid) || o; if (open()) return { sym, wait: 'waiting entry: cancel not confirmed yet' }; }
        const got = +o.executedQty || 0;
        if (!was && !got) { if (!(await posOf(B, sym))) return end({ skip: 'waiting entry was cancelled, no trade' }); }
        else if (o.status !== 'FILLED' && was) { // the time is over, or only a part was filled: the rest at market
          let mk = 0; try { mk = +(await B.req('GET', '/fapi/v1/premiumIndex', { symbol: sym }, false)).markPrice; } catch (e) {} const rest = down(pl.qty - got, pl.step);
          const no = ds ? 'the day stop was hit' : !(mk > 0) ? 'the price could not be read' : Date.now() > pl.expires + T.late ? 'too late for a market order' : (long ? mk <= pl.sl : mk >= pl.sl) ? 'price already through the stop' : (long ? mk >= pl.tp1 : mk <= pl.tp1) ? 'price already past TP1' : '';
          if (no && !got) return end({ skip: `waiting entry not filled, ${no}: no trade` });
          if (!no && rest >= pl.minQty && rest * mk >= (got ? pl.minNot : 0)) {
            pl.mk = Date.now(); await save(redis, email, sym, pl); how = got ? 'limit order, rest at market' : 'market after 5 minutes';
            try { await B.req('POST', '/fapi/v1/order', { symbol: sym, side: long ? 'BUY' : 'SELL', type: 'MARKET', quantity: rest, newClientOrderId: pl.cid + 'm' }); }
            catch (e) { if (!e.unknown && !got) return end({ error: 'waiting entry not filled and the market order was refused: ' + e.message }); }
          }
        }
      }
    } else how = 'market';
    let P = null; for (let n = 0; n < 5 && !P; n++) { if (n) await nap(T.nap); P = await posOf(B, sym); }
    if (!P) { if (!pl.seen) { pl.seen = Date.now(); await save(redis, email, sym, pl); } // filled, but no position shown: give Binance a minute, then it is already closed
      return Date.now() - pl.seen < 60000 ? { sym, wait: 'waiting entry: position not shown yet' } : end({ skip: 'waiting entry: no position on Binance, plan removed' }); }
    if ((+P.positionAmt > 0) !== long) return end({ skip: 'waiting entry: open position is the other side, plan removed' });
    if (pl.prot) { let l = await B.req('GET', '/fapi/v1/openAlgoOrders', { symbol: sym }); if (!Array.isArray(l)) l = l.orders || []; for (const a of l) if (a.symbol === sym) await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: a.algoId }); } // stopped half way last time: start clean
    else { pl.prot = 1; try { await save(redis, email, sym, pl); } catch (e) {} } // the stop comes before a perfect record
    const qty = Math.abs(+P.positionAmt), ep = +P.entryPrice; let pr;
    try { pr = await A.protect(B, sym, long, qty, { stop: pl.sl, tp1: pl.tp1, tp2: pl.tp2, tp3: pl.tp3, plan: pl.plan, w1: pl.w1 || 0 }, inf, ep); } catch (e) { return end({ error: 'waiting entry filled but ' + e.message }); }
    const p2 = { ...pl, entry: ep, stopId: pr.stopId, tpIds: pr.tpIds, tpv: 2, stage: 0, at: Date.now() }; for (const k of ['pending', 'we', 'cid', 'qty', 'expires', 'tick', 'step', 'minQty', 'minNot', 'mk', 'seen', 'prot']) delete p2[k];
    await save(redis, email, sym, p2); await A.saveRisk(redis, email, sym, qty * Math.abs(ep - pl.sl) / (+pl.lh > 0 && +pl.lh < 1 ? +pl.lh : 1));
    return note(redis, email, sym, { placed: `✅ entry filled (${how}): ${pl.side} ${qty} @ ${ep}, stop ${pl.sl} and ${pr.parts.length} TP${pr.parts.length > 1 ? 's' : ''} set` });
  } finally { busy.delete(id); }
}
// the quick look, once per trade, in the background
function follow(B, email, sym, redis) {
  const id = email + '|' + sym; if (watch.has(id)) return; watch.add(id); const stop = Date.now() + T.wait + T.late;
  (async () => { try { while (Date.now() < stop) { let r = null; try { r = await tick(B, email, sym, redis); } catch (e) { console.log('[wait entry] ' + sym + ': ' + (e.message || e)); } if (r && !r.wait) { if (!r.over) console.log('[wait entry] ' + JSON.stringify(r)); break; } await nap(T.look); } } finally { watch.delete(id); } })();
}
module.exports = { on, place, tick, follow, T, _busy: busy, _watch: watch };
