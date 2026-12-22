// Dec 19: SMALL-PROFIT LOCK, LIVE for bot LONGS on 15m (owner's choice after smallProfitShadow: 15m longs ~+0.32R/trade with a $0.50 lock
// vs ~+0.10R for the TP1/TP2/TP3 plan over 180 trades; shorts keep the TP plan, they did better without it).
// It copies the paper test exactly:
//   ARM   : once price has moved LOCK_R in the trade's favour (0.5R = $0.50 at the normal $1 risk), counted on 15m candle highs since the trade opened.
//   EXIT  : after arming, the first CLOSED 15m candle that closes back below the previous candle's low, or gives back half of the best close
//           (best close above entry), closes the WHOLE remaining position at market.
//   Until then the normal stop and TP orders stay in charge (a TP or stop that fills first simply ends it).
// Only trades the bot placed (auto-trade or the app's "Take this trade" button). Hand-opened positions the bot adopted are never closed by it.
// State lives in its own Redis hash (spl:<email>), so it never rewrites the stop-mover plan. Close first, cancel orders after:
// if the close fails, the stop and TPs stay. It runs after the stop-mover and the BTC lock in the every-minute checker.
// OFF by default since Dec 22; env SMALL_LOCK=1 on, SMALL_LOCK_R=<R> (default 0.8), SMALL_LOCK_SIDES=LONG (or LONG,SHORT), SMALL_LOCK_IVS=15m
const { client } = require('./stopmove.js');

const CFG = () => ({
  on: process.env.SMALL_LOCK === '1', // Dec 22 (owner): OFF by default, longs run the full TP1/TP2/TP3 plan (the 80-day backtest never included this lock). SMALL_LOCK=1 turns it back on
  lockR: +process.env.SMALL_LOCK_R > 0 ? +process.env.SMALL_LOCK_R : 0.8, // Dec 19 (later): raised from 0.5 to 0.8 (smallProfitShadow longs: $0.80 ~+0.32R vs $0.50 ~+0.20R vs plan ~+0.16R)
  sides: String(process.env.SMALL_LOCK_SIDES || 'LONG').toUpperCase().split(',').map(x => x.trim()).filter(Boolean),
  ivs: String(process.env.SMALL_LOCK_IVS || '15m').split(',').map(x => x.trim()).filter(Boolean),
});
const BAR_MS = { '5m': 300000, '15m': 900000, '30m': 1800000, '1h': 3600000 };

async function runSmallLock(redis, loadKey, send) {
  const cfg = CFG();
  if (!cfg.on) return { off: true };
  const tok = String(Date.now()) + Math.random();
  const [lock] = await redis([['SET', 'spl:lock', tok, 'NX', 'EX', '90']]);
  if (lock !== 'OK') return { skipped: 'another run is busy' };
  const res = { users: 0, actions: [] };
  try {
    const emails = (await redis([['SUNION', 'amv:on', 'aut:on']]))[0] || [];
    for (const email of emails.slice(0, 50)) {
      res.users++;
      const [raw, sraw] = await redis([['HGETALL', 'amv:p:' + email], ['HGETALL', 'spl:' + email]]);
      const plans = {}, st = {};
      for (let i = 0; i < (raw || []).length; i += 2) { try { plans[raw[i]] = JSON.parse(raw[i + 1]); } catch (e) {} }
      for (let i = 0; i < (sraw || []).length; i += 2) { try { st[sraw[i]] = JSON.parse(sraw[i + 1]); } catch (e) {} }
      for (const sym of Object.keys(st)) if (!plans[sym]) await redis([['HDEL', 'spl:' + email, sym]]); // trade gone: forget its state
      const syms = Object.keys(plans).filter(sym => { const p = plans[sym];
        return !p.pending && !p.adopted && cfg.sides.includes(p.side) && cfg.ivs.includes(p.iv || '15m') && +p.sl > 0; });
      if (!syms.length) continue;
      let k; try { k = await loadKey(email); } catch (e) { k = null; }
      if (!k) continue;
      const B = client(k); await B.sync();
      const pos = (await B.req('GET', '/fapi/v2/positionRisk')).filter(p => +p.positionAmt !== 0);
      const note = async (sym, a) => { const at = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC', o = Object.assign({ at, sym }, a);
        try { await redis([['LPUSH', 'aut:log:' + email, JSON.stringify(o)], ['LTRIM', 'aut:log:' + email, '0', '49']]); } catch (e) {}
        res.actions.push(Object.assign({ user: res.users }, o)); };
      for (const sym of syms) {
        const pl = plans[sym], long = pl.side === 'LONG', P = pos.find(p => p.symbol === sym);
        if (!P || (+P.positionAmt > 0) !== long) continue;
        const ent = +P.entryPrice, e0 = +pl.entry, sl0 = +pl.sl0 || +pl.sl;
        // Dec 22: R = the ORIGINAL stop distance. The CRT guard rewrites pl.sl after TP1, which shrank R and made the lock miss its exit.
        // Older plans without sl0 whose stop already sits on the profit side: use the entry-to-TP1 distance.
        const R = (long ? sl0 >= e0 : sl0 <= e0) && +pl.tp1 > 0 ? Math.abs(+pl.tp1 - e0) : Math.abs(e0 - sl0);
        if (!(ent > 0) || !(R > 0)) continue;
        let s = st[sym];
        if (!s || s.at !== pl.at || s.lockR !== cfg.lockR) s = { at: pl.at, armed: false, best: null, last: 0, lockR: cfg.lockR }; // a changed lock level re-checks arming from scratch
        const iv = pl.iv || '15m', bar = BAR_MS[iv] || 900000;
        let kl; try { kl = await B.req('GET', '/fapi/v1/klines', { symbol: sym, interval: iv, limit: 60 }, false); } catch (e) { continue; }
        const now = Date.now(), c = kl.map(x => ({ t: +x[0], h: +x[2], l: +x[3], c: +x[4], done: +x[0] + bar <= now }));
        const rOf = px => long ? (px - ent) / R : (ent - px) / R;
        const openBar = Math.floor((pl.at || 0) / bar) * bar; // candle the trade opened in
        let closeIt = null;
        for (let j = 1; j < c.length; j++) {
          const b = c[j];
          if (b.t < openBar) continue;
          if (!s.armed) { // arm on any candle high (the forming one too) since the trade opened
            if (rOf(long ? b.h : b.l) >= cfg.lockR) { s.armed = true; s.armedBar = b.t; await note(sym, { placed: `🔒 Small-profit lock armed: ${sym} ${pl.side} reached +${cfg.lockR}R; it now closes the whole trade when the move fades` }); }
            else continue;
          }
          if (!b.done || b.t <= s.last || b.t <= openBar || b.t < s.armedBar) continue; // judge closed candles only, each once, from the arming candle on, never the entry candle
          s.last = b.t;
          const cR = rOf(b.c);
          s.best = s.best === null ? cR : Math.max(s.best, cR);
          const back = long ? b.c < c[j - 1].l : b.c > c[j - 1].h;
          if (back || (s.best > 0 && cR <= s.best / 2)) { closeIt = { cR, why: back ? `close back ${long ? 'below the previous low' : 'above the previous high'}` : `gave back half of the best close (+${s.best.toFixed(2)}R)` }; break; }
        }
        if (!closeIt) { await redis([['HSET', 'spl:' + email, sym, JSON.stringify(s)]]); continue; }
        const qty = Math.abs(+P.positionAmt), upnl = +(+P.unRealizedProfit).toFixed(2);
        try { await B.req('POST', '/fapi/v1/order', { symbol: sym, side: long ? 'SELL' : 'BUY', type: 'MARKET', quantity: String(qty), reduceOnly: 'true' }); }
        catch (e) { await note(sym, { error: `small-profit lock close failed (${e.message}); stop and TPs left in place` }); await redis([['HSET', 'spl:' + email, sym, JSON.stringify(s)]]); continue; }
        let algos = []; try { algos = await B.req('GET', '/fapi/v1/openAlgoOrders', { symbol: sym }); if (!Array.isArray(algos)) algos = algos.orders || []; } catch (e) {}
        for (const o of algos.filter(o => o.symbol === sym)) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); } catch (e) {} }
        try { const oo = await B.req('GET', '/fapi/v1/openOrders', { symbol: sym }); for (const o of oo.filter(o => o.reduceOnly || o.closePosition)) { try { await B.req('DELETE', '/fapi/v1/order', { symbol: sym, orderId: o.orderId }); } catch (e) {} } } catch (e) {}
        await redis([['HDEL', 'amv:p:' + email, sym], ['HDEL', 'spl:' + email, sym]]);
        const msg = `🔒 Small-profit lock: closed ${sym} ${pl.side} (${qty}) at market, ${closeIt.why}; uPnL was ${upnl >= 0 ? '+' : ''}${upnl} USDT`;
        await note(sym, { placed: msg });
        try { if (send) await send(msg); } catch (e) {}
      }
    }
  } finally { if ((await redis([['GET', 'spl:lock']]))[0] === tok) await redis([['DEL', 'spl:lock']]); }
  return res;
}

module.exports = { runSmallLock, CFG };
