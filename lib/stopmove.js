// Server stop-mover (Dec 11). Runs from the every-minute result checker (/api/scan?...&only=results).
// For users who switched it on in the Positions window, and ONLY for trades placed with the app's "Take this trade" button
// (they leave a plan in Redis), it moves the Binance stop exactly like the bot scores trades:
//   TP1 filled -> stop to the position's REAL fill price + 0.1% fee buffer (true breakeven; BE_BUFFER_PCT)
//   TP2 filled -> stop to TP1 (profit locked)
//   NEAR-TP TRAIL (Dec 12, switched OFF Dec 14): price got 80% of the way to the next TP -> stop trails, keeping half of the move (TRAIL_AT/TRAIL_KEEP)
// It never opens, adds to or closes a position by itself. The new stop is placed FIRST, the old one is cancelled after,
// so the position is never without a stop. A stop only ever moves in the trade's favour.
//
// Redis:
//   amv:on            set of emails that switched it on
//   amv:p:<email>     hash  symbol -> JSON plan { side, entry, sl, tp1, tp2, tp3, tpIds:[algoId TP1, TP2, TP3], stopId, stage, at, note }
//   amv:lock          one run at a time (90 s)

const crypto = require('crypto');
const { mdFetch } = require('./md.js');
const { tgRetry } = require('./tg.js'); // try again when Telegram can't be reached
const { wrap, limitTps } = require('./tplimit.js'); // Dec 22: take-profits as limit orders

const sign = (sec, qs) => crypto.createHmac('sha256', sec).update(qs).digest('hex');
function client(k, basket) { // basket: only for lib/swlive.js and lib/livetrade.js, everything else can't see or touch their coins (lib/swown.js, lib/wildown.js)
  const base = 'https://fapi.binance.com'; // live Binance only (Testnet removed Dec 11)
  let off = 0;
  async function req(method, path, params = {}, signed = true) {
    const p = Object.assign({}, params);
    if (signed) { p.timestamp = Date.now() + off; p.recvWindow = 5000; }
    let qs = Object.keys(p).map(x => `${x}=${encodeURIComponent(p[x])}`).join('&');
    if (signed) qs += '&signature=' + sign(k.secret, qs);
    // Dec 22: every call gives up after 15 s (a hanging call used to block the stop-mover). e.unknown = no clear answer from Binance:
    // an order MAY have gone through, so the caller has to look before it assumes anything.
    const unknown = (m) => Object.assign(new Error(m), { unknown: true }), signal = AbortSignal.timeout(15000);
    let r, j;
    try { r = signed ? await fetch(base + path + '?' + qs, { method, headers: { 'X-MBX-APIKEY': k.key }, signal }) : await mdFetch(base + path + '?' + qs, { method, signal }); } // Dec 20: public market data via our websocket server (lib/md.js)
    catch (e) { throw unknown('no answer from Binance: ' + (e.message || e)); }
    try { j = await r.json(); } catch (e) { if (r.ok) throw unknown('unreadable answer from Binance'); j = {}; }
    if (!r.ok) throw Object.assign(new Error((j.msg || r.status) + (j.code ? ` (${j.code})` : '')), r.status >= 500 || j.code === -1006 || j.code === -1007 ? { unknown: true } : {});
    return j;
  }
  const W = wrap(req); return { req: basket ? W : require('./wildown.js').guard(require('./spotown.js').guard(require('./swown.js').guard(W))), async sync() { const t = await req('GET', '/fapi/v1/time', {}, false); off = t.serverTime - Date.now(); } };
}

const TRAIL_AT = 0, TRAIL_KEEP = 0.5; // near-TP trail: OFF since Dec 14 (owner's request: plain stop moves only). Was 0.8 = start at 80% of the way to the next TP
// Dec 16 (ETH short Dec 16: last price wicked to 1350.91 through TP1 1352.21, the chart said "TP1 reached", but the TP order sat on
// MARK price, which never got there, so nothing filled): take-profits now trigger on LAST price, like the chart and the alert cards.
// Stops stay on MARK price (a lone wick can't stop you out). Env TP_TRIGGER=MARK_PRICE goes back to the old behaviour.
const TP_TRIGGER = process.env.TP_TRIGGER || 'CONTRACT_PRICE';
const BE_BUFFER_PCT = 0.1; // breakeven stop sits this % past the real fill (covers ~0.1% round-trip taker fees); 0 = plain entry

const dec = s => { const t = (typeof s === 'number' ? s.toFixed(12) : String(s)).replace(/0+$/, ''); return t.includes('.') ? t.split('.')[1].length : 0; }; // Dec 15: numbers like 1e-7 (tiny ticks) printed as '1e-7' gave 0 decimals
const roundTick = (v, tick, long) => { // long stop rounds DOWN (a hair looser, never above the target), short stop rounds UP
  const n = long ? Math.floor(v / tick + 1e-9) : Math.ceil(v / tick - 1e-9);
  return (n * tick).toFixed(dec(tick));
};

// One user's open plans. Returns a list of what happened, for the scan JSON.
// Dec 21 CRT GUARD for OPEN trades (owner, ASTERUSDT short: stop just below the 4h CRT high). Before TP1 only, checked every 5 min:
// if the high (SHORT) / low (LONG) of one of the last two finished 1h or 4h candles sits beyond the entry and the stop is inside it or
// within half the stop distance short of it, the stop is moved 0.15 x 15m ATR past that level. This is the ONE case where a stop moves
// AWAY from price. Never wider than 3% from entry, never through the liquidation price. New stop first, old one cancelled after.
// Size and take-profits untouched. Env CRT_GUARD=0 turns it off.
const CRT_NEAR = 0.5, CRT_BUF = 0.15, CRT_MAX_PCT = 3;
async function crtLevelsBuf(B, sym, long) { // highs (SHORT) / lows (LONG) of the last two finished 1h and 4h candles + 0.15 x 15m ATR buffer
  const now = Date.now(), lv = [];
  for (const iv of ['1h', '4h']) {
    const k = await B.req('GET', '/fapi/v1/klines', { symbol: sym, interval: iv, limit: 3 }, false);
    k.filter(x => +x[6] < now).slice(-2).forEach(x => lv.push(long ? +x[3] : +x[2]));
  }
  const k15 = (await B.req('GET', '/fapi/v1/klines', { symbol: sym, interval: '15m', limit: 16 }, false)).map(x => [+x[2], +x[3], +x[4]]);
  let tr = 0; for (let i = 1; i < k15.length; i++) tr += Math.max(k15[i][0] - k15[i][1], Math.abs(k15[i][0] - k15[i - 1][2]), Math.abs(k15[i][1] - k15[i - 1][2]));
  return { lv, buf: CRT_BUF * tr / Math.max(1, k15.length - 1) };
}
// Dec 21 (owner, ATUSDT short: profit-locked stop 0.04499 sat just under the 4h CRT high 0.04506, a wick reached 0.04497):
// AFTER TP1 the guard also looks at the moved stop. If a CRT level sits between price and the stop, or just past the stop
// (within 0.3 x the entry-to-TP1 distance), the stop goes 0.15 x 15m ATR past that level, but ONLY if the new stop still locks
// at least entry + fee buffer (lockFloor). It never gives back more than that. Env CRT_GUARD_LOCKED=0 turns this part off.
const CRT_LOCK_NEAR = 0.3;
async function crtLockLevel(B, sym, long, cur, mk, lockFloor, r1) {
  if (!(r1 > 0)) return null;
  const { lv, buf } = await crtLevelsBuf(B, sym, long);
  const near = CRT_LOCK_NEAR * r1;
  const hit = lv.filter(x => long ? x < mk && x - buf < cur && x >= cur - near : x > mk && x + buf > cur && x <= cur + near);
  if (!hit.length) return null;
  const lvl = long ? Math.min(...hit) : Math.max(...hit), stop = long ? lvl - buf : lvl + buf;
  if (long ? stop < lockFloor : stop > lockFloor) return { skip: `CRT level ${lvl}: a stop past it would no longer lock a profit, stop kept at ${cur}` };
  return { lvl, stop };
}
// Dec 22 FIX: the room is measured from the ORIGINAL stop (sl0). It used the current stop, so every new 1h/4h high could push the stop a
// little further, again and again, up to 3% from entry with the size unchanged (a 1% stop could become a 3R loss).
async function crtGuardLevel(B, sym, long, ent, cur, liq, sl0) {
  const base = +sl0 > 0 && (long ? +sl0 < ent : +sl0 > ent) ? +sl0 : cur;
  const R = Math.abs(ent - base); if (!(R > 0)) return null;
  const lv = [];
  const got = await crtLevelsBuf(B, sym, long); lv.push(...got.lv); const buf = got.buf;
  const hit = lv.filter(x => long ? x < ent && cur > x - buf && cur - (x - buf) <= CRT_NEAR * R + buf
                                  : x > ent && cur < x + buf && (x + buf) - cur <= CRT_NEAR * R + buf);
  if (!hit.length) return null;
  const lvl = long ? Math.min(...hit) : Math.max(...hit), stop = long ? lvl - buf : lvl + buf;
  if (Math.abs(stop - ent) > (1 + CRT_NEAR) * R + 2 * buf) return { skip: `CRT level ${lvl}: the stop was already moved, it would now be over ${1 + CRT_NEAR}x the original stop distance` };
  if (Math.abs(stop - ent) / ent * 100 > CRT_MAX_PCT) return { skip: `CRT level ${lvl} is too far (stop would be over ${CRT_MAX_PCT}% from entry)` };
  if (liq > 0 && (long ? stop <= liq : stop >= liq)) return { skip: `CRT level ${lvl}: stop past it would be beyond liquidation ${liq}` };
  return { lvl, stop };
}

// Dec 22 TIME STOP on the real account, same rule as api/scan.js: from tsb closed candles after the alert's candle, with TP1 not hit,
// each closed candle is judged once: below +0.5R -> close at market; +0.5R or better -> stop to +0.3R and keep running, at most 2 x tsb candles.
// Never acts when it is unsure: TP1's order must still be open, and the candle must be readable.
async function timeStop(B, sym, pl, long, isOpen, now) {
  const bar = { '5m': 300000, '15m': 900000, '30m': 1800000, '1h': 3600000 }[pl.iv || '15m'], c0 = Math.ceil(pl.sigC / bar) * bar; // alert candle close (…:59.999 -> :00)
  const bars = Math.floor((now - c0) / bar), lastClose = c0 + bars * bar;
  if (bars < pl.tsb || pl.tsChk === lastClose) return null;
  const id = (pl.tpIds || [])[0]; if (!id || !isOpen(id)) return null;
  let k; try { k = await B.req('GET', '/fapi/v1/klines', { symbol: sym, interval: pl.iv || '15m', limit: 3 }, false); } catch (e) { return null; }
  const x = (Array.isArray(k) ? k : []).find(z => +z[0] + bar === lastClose); if (!x || !(+x[4] > 0)) return null;
  const rr = (long ? +x[4] - pl.e0 : pl.e0 - +x[4]) / pl.r0;
  return rr >= 0.5 && bars < pl.tsb * 2 ? { t: lastClose, bars, rr, lock: true } : { t: lastClose, bars, rr, close: true };
}

async function moveForUser(email, key, redis) {
  const out = [];
  const plansRaw = (await redis([['HGETALL', 'amv:p:' + email]]))[0] || [];
  const plans = {};
  for (let i = 0; i < plansRaw.length; i += 2) { try { plans[plansRaw[i]] = JSON.parse(plansRaw[i + 1]); } catch (e) {} }
  const syms = Object.keys(plans);
  if (!syms.length) return out;
  const B = client(key); await B.sync();
  const pos = (await B.req('GET', '/fapi/v2/positionRisk')).filter(p => +p.positionAmt !== 0);
  let algos = await B.req('GET', '/fapi/v1/openAlgoOrders'); if (!Array.isArray(algos)) algos = algos.orders || [];
  let info = null;
  for (const sym of syms) {
    const pl = plans[sym], P = pos.find(p => p.symbol === sym), save = () => redis([['HSET', 'amv:p:' + email, sym, JSON.stringify(pl)]]);
    if (pl.pending) { // pullback limit from auto-trade (lib/autotrade.js): fill -> stop + TPs, or cancel when stale
      try { out.push(await require('./autotrade.js').handlePending(B, email, sym, pl, P, redis)); } catch (e) { out.push({ sym, error: 'pullback: ' + (e.message || e) }); }
      continue;
    }
    if (!P) { // nothing open: still waiting for the limit entry, or finished
      let waiting = false;
      try { waiting = (await B.req('GET', '/fapi/v1/openOrders', { symbol: sym })).some(o => !o.reduceOnly && !o.closePosition); } catch (e) { waiting = true; }
      if (!waiting && Date.now() - (pl.at || 0) > 120000) { await redis([['HDEL', 'amv:p:' + email, sym]]); out.push({ sym, done: 'position closed, plan removed' }); }
      continue;
    }
    const long = +P.positionAmt > 0;
    if ((pl.side === 'LONG') !== long) { await redis([['HDEL', 'amv:p:' + email, sym]]); out.push({ sym, skip: 'position side differs from the plan, plan removed' }); continue; }
    // Dec 22: the REAL fill, noted the first time the position is seen. App trades save the planned price; a better fill (over 0.3% off) made
    // reentered() drop the plan at TP1 and put the full stop back.
    if (!pl.fill) { pl.fill = pl.auto || pl.adopted ? +pl.entry || +P.entryPrice : +P.entryPrice; await save(); }
    if (reentered(pl, P)) { // Dec 20: you closed and re-entered (or added) by hand: the old plan no longer fits, the take-over re-analyses it
      await redis([['HDEL', 'amv:p:' + email, sym]]); out.push({ sym, skip: `re-entered by hand (entry ${pl.fill || pl.entry} -> ${+P.entryPrice}): old plan removed, the bot re-sets stop + TPs` }); continue; }
    const mine = algos.filter(o => o.symbol === sym);
    const isOpen = id => mine.some(o => String(o.algoId) === String(id));
    // which TPs really filled: an id no longer open is checked once on Binance (TRIGGERED/FINISHED = hit; CANCELED = you removed it)
    let hits = 0;
    for (let m = 0; m < 2; m++) {
      const id = (pl.tpIds || [])[m];
      if (!id || isOpen(id)) break;
      let st = (pl.tpSt || {})[id];
      if (!st) {
        try { st = (await B.req('GET', '/fapi/v1/algoOrder', { algoId: id })).algoStatus || ''; } catch (e) { st = ''; }
        if (st) { pl.tpSt = Object.assign({}, pl.tpSt, { [id]: st }); }
      }
      if (st === 'TRIGGERED' || st === 'FINISHED') hits = m + 1; else break;
    }
    // Dec 12: breakeven = the REAL fill (P.entryPrice) plus a small buffer so fees and the stop's market-order slippage are covered
    // (BERA Dec 12: stop exactly at entry closed the last 2/3 a hair below entry, and fees left only +$0.02 for the trade).
    // The buffer is BE_BUFFER_PCT of the entry, but never more than a quarter of the way to TP1.
    const ent = +P.entryPrice, beBuf = Math.min(ent * BE_BUFFER_PCT / 100, Math.abs(+pl.tp1 - ent) * 0.25 || Infinity);
    const beTarget = long ? ent + beBuf : ent - beBuf;
    const better = (a, b) => long ? a > b : a < b; // stop a is tighter (more profit locked) than stop b
    const stops = mine.filter(o => /STOP/.test(o.orderType || o.type || '') && !/TAKE/.test(o.orderType || o.type || ''));
    const trig = o => +(o.triggerPrice || o.stopPrice);
    let target = null, why = '', fromTp = false;
    // Dec 22 per-trade exits (plan.sm / plan.tsb, written by auto-trade). sm 0: the stop stays where it was placed; TPs still fill.
    if (pl.sm === 0) { if (hits > (pl.stage || 0)) { pl.stage = hits; pl.note = `TP${hits} hit, stop stays at the original level (this trade's exit rule)`; await save(); out.push({ sym, moved: pl.note }); } else if (pl.tpSt) await save(); }
    if (pl.tsb > 0 && pl.r0 > 0 && hits === 0 && !(pl.stage > 0)) {
      const ts = await timeStop(B, sym, pl, long, isOpen, Date.now());
      if (ts && ts.close) {
        try { await B.req('POST', '/fapi/v1/order', { symbol: sym, side: long ? 'SELL' : 'BUY', type: 'MARKET', quantity: String(Math.abs(+P.positionAmt)), reduceOnly: 'true' }); }
        catch (e) { out.push({ sym, error: `time stop close failed (${e.message}); stop and TPs left in place, retry next minute` }); continue; }
        for (const o of mine) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); } catch (e) {} }
        out.push({ sym, placed: `⏱️ time stop: closed ${sym} ${pl.side} at market after ${ts.bars} candles without TP1 (${ts.rr >= 0 ? '+' : ''}${ts.rr.toFixed(2)}R)`, log: 1 }); continue; // the plan goes when the position is seen closed
      }
      if (ts) { pl.tsChk = ts.t; if (ts.lock) { const lk = long ? pl.e0 + 0.3 * pl.r0 : pl.e0 - 0.3 * pl.r0; if (stops.every(o => better(lk, trig(o)))) { target = lk; why = 'the +0.3R time-stop lock'; pl.tsLock = lk; } } await save(); }
    }
    if (pl.sm === 0 && target == null) continue; // no stop moves and no CRT guard on this trade
    if (pl.sm !== 0 && hits > (pl.stage || 0)) { target = hits >= 2 && pl.sm !== 2 ? +pl.tp1 : beTarget; why = hits >= 2 && pl.sm !== 2 ? 'TP1' : 'entry + fee buffer'; fromTp = true; }
    // Dec 12 NEAR-TP TRAIL (owner's request: "price floats around the take profit but never hits"): once price has come
    // TRAIL_AT (80%) of the way from the last level (entry, or the TP that filled) to the next TP, the stop follows the best
    // price, keeping TRAIL_KEEP (half) of that move. Best price = 1m candle highs/lows since the trade opened, checked every minute.
    const lv = [+pl.tp1 || 0, +pl.tp2 || 0, +pl.tp3 || 0], nextT = lv[hits] || 0, base = hits === 0 ? ent : lv[hits - 1];
    const mk = +(await B.req('GET', '/fapi/v1/premiumIndex', { symbol: sym }, false)).markPrice;
    const best0 = pl.best;
    if (TRAIL_AT > 0 && nextT && base && better(nextT, base)) {
      try { (await B.req('GET', '/fapi/v1/klines', { symbol: sym, interval: '1m', limit: 3 }, false)).filter(c => +c[6] >= (pl.at || 0)).forEach(c => { const v = long ? +c[2] : +c[3]; if (!pl.best || better(v, pl.best)) pl.best = v; }); } catch (e) {}
      if (!pl.best || better(mk, pl.best)) pl.best = mk;
      const prog = (pl.best - base) / (nextT - base);
      if (prog >= TRAIL_AT) {
        let tr = base + TRAIL_KEEP * (pl.best - base);
        if (hits === 0 && better(beTarget, tr)) tr = beTarget;
        if (target == null || better(tr, target)) { target = tr; why = `trail (price got ${Math.round(prog * 100)}% of the way to TP${hits + 1})`; fromTp = false; }
      }
    }
    if (target == null && (hits > 0 || pl.stage > 0) && process.env.CRT_GUARD !== '0' && process.env.CRT_GUARD_LOCKED !== '0' && stops.length === 1 && Date.now() - (pl.crtChk || 0) > 300000) {
      pl.crtChk = Date.now();
      try {
        const cur = trig(stops[0]);
        const g = better(cur, beTarget) || cur === beTarget ? await crtLockLevel(B, sym, long, cur, mk, beTarget, Math.abs(+pl.tp1 - ent)) : null; // only a stop that already locks profit
        if (g && g.skip) { if (pl.crtNote !== g.skip) { pl.crtNote = g.skip; out.push({ sym, skip: 'CRT guard: ' + g.skip }); } }
        else if (g && better(mk, g.stop)) {
          if (!info) { const ex = await B.req('GET', '/fapi/v1/exchangeInfo', {}, false); info = {}; ex.symbols.forEach(s0 => { const f = n => s0.filters.find(x => x.filterType === n); info[s0.symbol] = { tick: +f('PRICE_FILTER').tickSize, step: f('LOT_SIZE').stepSize }; }); }
          const inf = info[sym];
          if (inf) {
            const trigS = roundTick(g.stop, inf.tick, long); // rounds away from price, so still past the level
            if (+trigS !== cur && !(long ? +trigS < beTarget : +trigS > beTarget)) {
              const placed = await B.req('POST', '/fapi/v1/algoOrder', { algoType: 'CONDITIONAL', symbol: sym, side: long ? 'SELL' : 'BUY', type: 'STOP_MARKET', workingType: 'MARK_PRICE',
                triggerPrice: trigS, quantity: String(Math.abs(+P.positionAmt)), reduceOnly: 'true' });
              try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: stops[0].algoId }); } catch (e) {}
              pl.sl0 = pl.sl0 || pl.sl; /* original stop: the profit lock measures R from it */ pl.stopId = placed.algoId; pl.sl = +trigS;
              pl.note = `profit-locked stop moved from ${cur} to ${trigS}, past the 1h/4h CRT ${long ? 'low' : 'high'} ${g.lvl} (still locks entry + fees) at ${new Date().toISOString().slice(11, 16)} UTC`;
              await save(); out.push({ sym, moved: pl.note }); continue;
            }
          }
        }
      } catch (e) { out.push({ sym, error: 'CRT guard: ' + (e.message || e) + ' (old stop kept)' }); }
      await save(); continue;
    }
    if (target == null && hits === 0 && !(pl.stage > 0) && !pl.tsLock && process.env.CRT_GUARD !== '0' && stops.length && Date.now() - (pl.crtChk || 0) > 300000) {
      pl.crtChk = Date.now();
      try {
        const cur = long ? Math.min(...stops.map(trig)) : Math.max(...stops.map(trig));
        const g = await crtGuardLevel(B, sym, long, ent, cur, +P.liquidationPrice || 0, pl.sl0 || pl.sl);
        if (g && g.skip) { if (pl.crtNote !== g.skip) { pl.crtNote = g.skip; out.push({ sym, skip: 'CRT guard: ' + g.skip }); } }
        else if (g && better(mk, g.stop)) { // price must still be on the right side of the new stop
          if (!info) { const ex = await B.req('GET', '/fapi/v1/exchangeInfo', {}, false); info = {}; ex.symbols.forEach(s0 => { const f = n => s0.filters.find(x => x.filterType === n); info[s0.symbol] = { tick: +f('PRICE_FILTER').tickSize, step: f('LOT_SIZE').stepSize }; }); }
          const inf = info[sym];
          if (inf) {
            const trigS = roundTick(g.stop, inf.tick, long);
            const placed = await B.req('POST', '/fapi/v1/algoOrder', { algoType: 'CONDITIONAL', symbol: sym, side: long ? 'SELL' : 'BUY', type: 'STOP_MARKET', workingType: 'MARK_PRICE',
              triggerPrice: trigS, quantity: String(Math.abs(+P.positionAmt)), reduceOnly: 'true' });
            for (const o of stops) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); } catch (e) {} }
            pl.sl0 = pl.sl0 || pl.sl; /* original stop: the profit lock measures R from it */ pl.stopId = placed.algoId; pl.sl = +trigS;
            pl.note = `stop moved from ${cur} to ${trigS}, past the 1h/4h CRT ${long ? 'low' : 'high'} ${g.lvl} (was sitting just inside it) at ${new Date().toISOString().slice(11, 16)} UTC`;
            await save(); out.push({ sym, moved: pl.note }); continue;
          }
        }
      } catch (e) { out.push({ sym, error: 'CRT guard: ' + (e.message || e) + ' (old stop kept)' }); }
      await save(); continue;
    }
    if (target == null) { if (pl.tpSt || pl.best !== best0) await save(); continue; }
    if (stops.some(o => !better(target, trig(o)))) { if (fromTp) pl.stage = hits; pl.note = pl.note || ('stop already at or past ' + target); await save(); continue; } // already there (or you moved it yourself)
    if (fromTp && hits < 2 && !better(mk, target) && better(mk, ent)) target = ent; // price sits inside the buffer: plain entry now, better than waiting
    if (!fromTp && !better(mk, target)) { // price already fell back through the trail level within the minute: lock half of what is left, if still in profit
      const t2 = base + TRAIL_KEEP * (mk - base);
      if (better(mk, base) && stops.every(o => better(t2, trig(o)))) target = t2;
    }
    if (!better(mk, target)) { pl.note = `price ${mk} already back through ${target}; stop left where it is, retry next minute`; await save(); out.push({ sym, wait: pl.note }); continue; }
    if (!info) { const ex = await B.req('GET', '/fapi/v1/exchangeInfo', {}, false); info = {}; ex.symbols.forEach(s => { const f = n => s.filters.find(x => x.filterType === n); info[s.symbol] = { tick: +f('PRICE_FILTER').tickSize, step: f('LOT_SIZE').stepSize }; }); }
    const inf = info[sym]; if (!inf) continue;
    const trigS = roundTick(target, inf.tick, long);
    if (stops.some(o => !better(+trigS, trig(o)))) { if (pl.best !== best0) await save(); continue; } // rounding: no real improvement
    let placed;
    try {
      placed = await B.req('POST', '/fapi/v1/algoOrder', { algoType: 'CONDITIONAL', symbol: sym, side: long ? 'SELL' : 'BUY', type: 'STOP_MARKET', workingType: 'MARK_PRICE',
        triggerPrice: trigS, quantity: String(Math.abs(+P.positionAmt)), reduceOnly: 'true' });
    } catch (e) { pl.note = 'new stop refused: ' + e.message + ' (old stop kept)'; await save(); out.push({ sym, error: pl.note }); continue; }
    for (const o of stops) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); } catch (e) {} } // the looser old stop(s)
    if (fromTp) pl.stage = hits;
    pl.stopId = placed.algoId; pl.note = `stop moved to ${target === ent ? 'entry' : why} ${trigS} at ${new Date().toISOString().slice(11, 16)} UTC`; pl.movedAt = Date.now();
    await save();
    out.push({ sym, moved: pl.note });
  }
  return out;
}

// Dec 12 (owner: "close open orders after the trade closed, they are filling up"): every minute, for each coin that has
// stop / take-profit orders left but NO open position and NO waiting entry order, those leftovers are cancelled.
// Covers every trade on the account (app, auto-trade or placed by hand in Binance). Safety: orders are read BEFORE positions
// (a stop placed for a brand-new trade can only be in the list if its position already shows), and only orders older than 2 min go.
const ORPHAN_AGE_MS = 120000;
async function sweepOrphans(B) {
  const out = [], now = Date.now();
  let algos = await B.req('GET', '/fapi/v1/openAlgoOrders'); if (!Array.isArray(algos)) algos = algos.orders || [];
  const orders = await B.req('GET', '/fapi/v1/openOrders');
  const pos = (await B.req('GET', '/fapi/v2/positionRisk')).filter(p => +p.positionAmt !== 0);
  const held = new Set(pos.map(p => p.symbol));
  const entryWaiting = new Set(orders.filter(o => !(o.reduceOnly === true || o.reduceOnly === 'true') && !(o.closePosition === true || o.closePosition === 'true')).map(o => o.symbol));
  const old = o => now - +(o.createTime || o.updateTime || o.time || 0) > ORPHAN_AGE_MS;
  const bySym = {};
  for (const o of algos) if (!held.has(o.symbol) && !entryWaiting.has(o.symbol) && old(o)) (bySym[o.symbol] = bySym[o.symbol] || { a: [], o: [] }).a.push(o);
  for (const o of orders) if (!held.has(o.symbol) && !entryWaiting.has(o.symbol) && old(o)) (bySym[o.symbol] = bySym[o.symbol] || { a: [], o: [] }).o.push(o);
  for (const sym of Object.keys(bySym)) {
    let n = 0;
    for (const o of bySym[sym].a) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); n++; } catch (e) {} }
    for (const o of bySym[sym].o) { try { await B.req('DELETE', '/fapi/v1/order', { symbol: sym, orderId: o.orderId }); n++; } catch (e) {} }
    if (n) out.push({ sym, placed: `🧹 trade closed: cancelled ${n} leftover stop/TP order${n > 1 ? 's' : ''}` });
  }
  return out;
}


// Dec 14 (owner's request): TAKE OVER TRADES OPENED BY HAND. Every minute, for users with the stop-mover or auto-trade on, any open
// position that has NO plan (not placed by the app or auto-trade) and was opened over 2 minutes ago is adopted:
// Position size and leverage are NEVER changed. Levels, in this order:
//   - the bot's own alert on that coin (same side, last 24h, Redis 'lastsig'): its ORIGINAL stop and TP1/TP2/TP3, exactly as sent;
//   - stop: YOUR stop order if the position already has one (kept unless the alert/rule stop is tighter); with no alert, the bot's rule from your real entry on 15m candles:
//           past the highest high (short) / lowest low (long) of the last 8 candles + 0.3 ATR, at least 2.5x ATR14, 0.9%..3% away,
//           and always inside the liquidation price. If price is already past that stop, nothing is placed and the log says so.
//   - targets: the alert's TP1/TP2/TP3, or with no alert 1R/2R/3R from your entry; in thirds of your position (shorts since Dec 23: 60% at TP1, 40% at TP3). The bot's targets replace any take-profits you set yourself (placed first, yours cancelled after).
//     Targets price already passed count as hit: past TP1 -> stop goes to breakeven at once.
//   - from then on the normal stop moves apply (entry + fee buffer after TP1, TP1 after TP2) and the BTC-warning exit for longs.
// It never opens, adds to or closes a position by itself. Env ADOPT_MANUAL=0 turns it off for everyone.
// Dec 20 (owner: "after I re-enter a trade by hand, even if I set my own stop and TP, the bot should re-analyse and set them to its
// setup"): YOUR stop is no longer kept: the bot's stop (alert stop, else the rule) replaces it, wider or tighter, always capped at 3% from
// your entry and inside liquidation. A hand RE-ENTRY or an add on a coin that still had a plan (entry moved over 0.3% after the plan was
// written, or the size grew) drops the old plan, so the position is taken over again from its new entry. ADOPT_KEEP_OWN_STOP=1 = old way.
function reentered(pl, P) {
  if (process.env.ADOPT_MANUAL === '0' || pl.pending) return false;
  const ent = +P.entryPrice, qty = Math.abs(+P.positionAmt), upd = +(P.updateTime || 0);
  const ref = +pl.fill || +pl.entry; // Dec 22: real fill, not the planned entry
  if (!(ent > 0) || !(ref > 0)) return false;
  if (pl.qty > 0 && qty > pl.qty * 1.02 && upd > (pl.at || 0) + 60000) return true;
  return Math.abs(ent - ref) / ent > 0.003 && upd > (pl.at || 0) + ADOPT_AFTER_MS;
}
const ADOPT_AFTER_MS = 120000, AD_BARS = 8, AD_BUF_ATR = 0.3, AD_ATR = 2.5, AD_MIN_PCT = 0.9, AD_MAX_PCT = 3;
const MID = require('./midsweep.js');
const midSig = (B, p) => MID.asSig(p, (startTime, limit) => B.req('GET', '/fapi/v1/klines', { symbol: p.sym, interval: '15m', startTime, limit }, false));
// the 15m/30m alert only wins over a matching midday sweep when it is newer AND was already out when the trade was opened
const midWins = (m, sig, opened) => !!m && !(sig && sig.t > m.t && opened >= sig.t - 900000);
// Dec 23 (owner): SHORTS opened by hand are split like the bot's own shorts: 60% at TP1, 40% rides to TP3 (they were 1/3 and 2/3). The share comes from
// the alert (lastsig.w1), else env SHORT_TP1_PCT (100 = all out at TP1, 0 = thirds). Longs and midday sweep targets are not changed.
const handPct = () => { const v = process.env.SHORT_TP1_PCT; return v !== undefined && v !== '' && +v >= 0 && +v <= 100 ? +v / 100 : 0.6; };
function handSplit(tps, sig, long, mid) { // tps = targets past the entry, nearest first. w1 = share at the first of two targets, 0 = equal parts
  if (long || mid || !tps.length) return { tps, w1: 0 };
  const near = (a, b) => Math.abs(a - b) / b < 1e-6, w = !sig ? handPct() : near(sig.tp1, sig.tp3 || sig.tp1) ? 1 : +sig.w1 > 0 ? +sig.w1 : near(sig.tp2 || 0, sig.tp3) ? handPct() : 0;
  if (!(w > 0)) return { tps, w1: 0 };
  if (w >= 1) return { tps: tps.slice(0, 1), w1: 0 };
  const u = tps.filter((t, i) => !i || !near(t, tps[i - 1])); // the alert's TP2 = TP3
  return u.length < 2 ? { tps: u, w1: 0 } : { tps: [u[0], u[u.length - 1]], w1: w };
}
const threeTps = (tps, mid, long) => { const z = tps[tps.length - 1] || 0; return { tp1: tps[0] || 0, tp2: tps[1] || (!long && !mid ? z : 0), tp3: tps[2] || (mid || !long ? z : 0) }; }; // plan levels: two targets are saved as TP1, TP3, TP3
async function adoptManual(B, email, redis) {
  if (process.env.ADOPT_MANUAL === '0') return [];
  const out = [], now = Date.now();
  const raw = (await redis([['HGETALL', 'amv:p:' + email]]))[0] || [], plans = {};
  for (let i = 0; i < raw.length; i += 2) plans[raw[i]] = 1;
  const pos = (await B.req('GET', '/fapi/v2/positionRisk')).filter(p => +p.positionAmt !== 0 && !plans[p.symbol] && now - +(p.updateTime || 0) > ADOPT_AFTER_MS);
  if (!pos.length) return out;
  let algos = await B.req('GET', '/fapi/v1/openAlgoOrders'); if (!Array.isArray(algos)) algos = algos.orders || [];
  let info = null;
  const at = require('./autotrade.js');
  for (const P of pos) {
    const sym = P.symbol, long = +P.positionAmt > 0, ent = +P.entryPrice, qty = Math.abs(+P.positionAmt), liq = +P.liquidationPrice || 0;
    const better = (a, b) => long ? a > b : a < b;
    try {
      const mine = algos.filter(o => o.symbol === sym), typ = o => String(o.orderType || o.type || '');
      const ownStop = mine.filter(o => /STOP/.test(typ(o)) && !/TAKE/.test(typ(o))).map(o => +(o.triggerPrice || o.stopPrice)).sort((a, b) => long ? b - a : a - b)[0];
      const ownTp = mine.some(o => /TAKE_PROFIT/.test(typ(o)));
      const mk = +(await B.req('GET', '/fapi/v1/premiumIndex', { symbol: sym }, false)).markPrice;
      // the bot's own alert on this coin (same side, last 24h): its ORIGINAL stop and TP1/TP2/TP3 are used as they were sent
      let sig = null; try { sig = JSON.parse((await redis([['HGET', 'lastsig', sym]]))[0] || 'null'); } catch (e) {}
      if (sig && !(sig.side === (long ? 'LONG' : 'SHORT') && now - sig.t < 24 * 3600000 && sig.stop > 0 && sig.tp1 > 0 && better(mk, sig.stop) && better(sig.tp1, sig.stop) && better(ent, sig.stop))) sig = null; // Dec 22: entry past the alert's stop = that alert was already dead
      let mid = null;
      if (!long) { const opened = +P.updateTime || now, m = MID.matchHand(await MID.openAlerts(redis), sym, opened, ent); if (midWins(m, sig, opened) && mk < m.stop) { try { sig = await midSig(B, m); mid = m.t; } catch (e) {} } }
      const keepOwn = process.env.ADOPT_KEEP_OWN_STOP === '1' && ownStop; // Dec 20: by default your own stop is replaced by the bot's
      let stop = keepOwn ? ownStop : (sig ? sig.stop : 0), src = keepOwn ? 'your stop' : sig ? `the bot's ${sig.iv} alert` : '';
      if (!stop) { // no alert: the bot's rule, measured from your real entry
        const k = await B.req('GET', '/fapi/v1/klines', { symbol: sym, interval: '15m', limit: 40 }, false);
        const h = k.map(x => +x[2]), l = k.map(x => +x[3]), c = k.map(x => +x[4]);
        let tr = 0; for (let i = k.length - 14; i < k.length; i++) tr += Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])); const a = tr / 14;
        const ext = long ? Math.min(...l.slice(-AD_BARS)) : Math.max(...h.slice(-AD_BARS));
        let risk = Math.max(AD_ATR * a, long ? ent - (ext - AD_BUF_ATR * a) : (ext + AD_BUF_ATR * a) - ent);
        risk = Math.min(Math.max(risk, ent * AD_MIN_PCT / 100), ent * AD_MAX_PCT / 100);
        stop = long ? ent - risk : ent + risk; src = 'bot rule (swing/ATR, ' + (risk / ent * 100).toFixed(1) + '% from your entry)';
      }
      if (!keepOwn) { // safety for any stop we set: never more than 3% from your entry (owner's rule) and always before liquidation
        const cap = long ? ent * (1 - AD_MAX_PCT / 100) : ent * (1 + AD_MAX_PCT / 100);
        if (better(cap, stop)) { stop = cap; src += `, capped at ${AD_MAX_PCT}% from your entry`; }
        if (liq > 0 && !better(stop, long ? liq * 1.005 : liq * 0.995)) { stop = long ? liq * 1.005 : liq * 0.995; src += ', pulled inside liquidation'; }
      }
      const R = Math.abs(ent - stop);
      // alert's original TPs (only those still on the profit side of YOUR entry: a TP you entered past is not a target), else 1R/2R/3R from your entry
      let tps = (sig ? [sig.tp1, sig.tp2, sig.tp3] : [1, 2, 3].map(m => long ? ent + m * R : ent - m * R)).filter(t => t > 0 && better(t, ent));
      if (mid && tps[tps.length - 1] === tps[tps.length - 2]) tps.pop(); // two orders: TP1 and the range low
      const sp = handSplit(tps, sig, long, mid), w1 = sp.w1; tps = sp.tps;
      const passed = tps.filter(t => !better(t, mk)).length; // targets price already reached
      if (!better(mk, stop)) { // price already through where the stop belongs
        await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify({ side: long ? 'LONG' : 'SHORT', entry: ent, sl: stop, ...threeTps(tps, mid, long), ...(w1 ? { w1 } : {}), tpIds: [], stopId: '', stage: 0, at: now, adopted: 1, note: 'taken over: price already past the stop level, nothing placed' })]]);
        out.push({ sym, error: `⚠️ hand trade ${sym}: price ${mk} is already past the stop it would get (${stop.toPrecision(5)}). The stop guard sets an emergency stop from the current price within 2 min.` });
        continue;
      }
      if (!info) { const ex = await B.req('GET', '/fapi/v1/exchangeInfo', {}, false); info = {}; ex.symbols.forEach(s0 => { const f = n => s0.filters.find(z => z.filterType === n) || {}; info[s0.symbol] = { tick: String(f('PRICE_FILTER').tickSize), step: String(f('LOT_SIZE').stepSize), minQty: +f('LOT_SIZE').minQty, minNot: +(f('MIN_NOTIONAL').notional || 5) }; }); }
      const inf = info[sym]; if (!inf) continue;
      const fake = (m) => 'passed' + m;
      let stopId = '', tpIds = [], placedStop = false;
      const stage = Math.min(passed, 2);
      let stopNow = stop;
      if (stage >= 1 && tps[0]) { const beBuf = Math.min(ent * BE_BUFFER_PCT / 100, Math.abs(tps[0] - ent) * 0.25), be = long ? ent + beBuf : ent - beBuf; const tgt = stage >= 2 ? tps[0] : be; if (better(mk, tgt)) stopNow = tgt; }
      const ahead = tps.slice(passed);
      if (!keepOwn || better(stopNow, ownStop)) { // place the bot's stop first, then remove your own stop order(s)
        const r = await B.req('POST', '/fapi/v1/algoOrder', { algoType: 'CONDITIONAL', symbol: sym, side: long ? 'SELL' : 'BUY', type: 'STOP_MARKET', workingType: 'MARK_PRICE', triggerPrice: roundTick(stopNow, +inf.tick, long), closePosition: 'true' });
        stopId = String(r.algoId || ''); placedStop = true;
        for (const o of mine.filter(o => /STOP/.test(typ(o)) && !/TAKE/.test(typ(o)))) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); } catch (e) {} }
      }
      let parts = [];
      let replacedTp = 0;
      if (ahead.length) { // the bot sets its own targets (owner, Dec 14): new TPs first, then your old take-profits are cancelled
        const prot = await placeTps(B, sym, long, qty, ahead, inf, mk, passed ? 0 : w1); tpIds = prot.ids; parts = prot.parts;
        if (tpIds.some(Boolean)) for (const o of mine.filter(o => /TAKE_PROFIT/.test(typ(o)))) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); replacedTp++; } catch (e) {} } }
      const ids = [...Array(passed).keys()].map(m => fake(m)).concat(tpIds);
      const tpSt = {}; for (let m = 0; m < passed; m++) tpSt[fake(m)] = 'FINISHED';
      await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify({ side: long ? 'LONG' : 'SHORT', entry: ent, sl: stop, ...threeTps(tps, mid, long), ...(w1 ? { w1 } : {}), ...(mid ? { mid } : {}), tpIds: ids, tpSt, stopId, stage, at: now, adopted: 1, qty, sigT: sig ? sig.t : 0,
        note: `taken over (opened by hand): stop ${src}${placedStop ? (ownStop ? ' (replaced your stop ' + ownStop + ')' : '') : ' kept'}${replacedTp ? ', your own TPs replaced by the bot targets' : ''}` })]]);
      out.push({ sym, placed: `🤝 took over your hand ${long ? 'LONG' : 'SHORT'} ${sym} (${qty} @ ${ent}): stop ${placedStop ? roundTick(stopNow, +inf.tick, long) : ownStop} (${src}${placedStop && ownStop ? `, replaced your stop ${ownStop}` : ''})` +
        (ahead.length ? `, TPs ${ahead.map(t => roundTick(t, +inf.tick, !long)).join(' / ')}${w1 && parts.length === 2 ? ` (${Math.round(w1 * 100)}% / ${Math.round(100 - w1 * 100)}%)` : ''}` : '') + (replacedTp ? ` (replaced your ${replacedTp} take-profit order${replacedTp > 1 ? 's' : ''})` : '') + (passed ? `, ${passed} target${passed > 1 ? 's' : ''} already reached` : '') });
    } catch (e) { out.push({ sym, error: `take-over of ${sym} failed: ${e.message || e}` }); }
  }
  return out;
}

// Dec 15 (owner: "real orders should move onto the alert's targets, for all trades"): a hand trade that was taken over WITHOUT the
// alert's levels (e.g. BABY: its alert was sent before alert levels were kept) is re-aligned once the alert is known: the take-profit
// orders still open are replaced by the alert's ORIGINAL TP1/TP2/TP3 (only targets past your entry and not yet reached; new orders
// first, old ones cancelled after). Size, leverage and your stop are not touched. Targets price already passed count as reached, so the
// normal stop move (breakeven after TP1, TP1 after TP2) follows on the next minute. Runs once per alert (plan.sigT).
async function alignToAlert(B, email, redis) {
  if (process.env.ADOPT_MANUAL === '0') return [];
  const out = [], now = Date.now();
  const raw = (await redis([['HGETALL', 'amv:p:' + email]]))[0] || [], plans = {};
  for (let i = 0; i < raw.length; i += 2) { try { plans[raw[i]] = JSON.parse(raw[i + 1]); } catch (e) {} }
  const syms = Object.keys(plans).filter(k => !plans[k].auto && !plans[k].pending && !plans[k].mid && (plans[k].stage || 0) === 0); // .mid: already on its midday sweep targets, stays there
  if (!syms.length) return out;
  const mids = syms.some(k => plans[k].side === 'SHORT') ? await MID.openAlerts(redis) : [];
  if (!syms.some(k => plans[k].adopted) && !mids.length) return out;
  const sigs = (await redis([['HMGET', 'lastsig', ...syms]]))[0] || [];
  let pos = null, algos = null, info = null;
  for (let n = 0; n < syms.length; n++) {
    const sym = syms[n], pl = plans[sym];
    let sig = null; try { sig = JSON.parse(sigs[n] || 'null'); } catch (e) {}
    const cand = pl.side === 'SHORT' ? mids.filter(p => p.sym === sym) : [];
    if (!cand.length && (!pl.adopted || !sig || sig.side !== pl.side || now - sig.t > 24 * 3600000 || pl.sigT === sig.t)) continue;
    const long = pl.side === 'LONG', better = (a, b) => long ? a > b : a < b;
    try {
      if (!pos) { pos = (await B.req('GET', '/fapi/v2/positionRisk')).filter(p => +p.positionAmt !== 0); algos = await B.req('GET', '/fapi/v1/openAlgoOrders'); if (!Array.isArray(algos)) algos = algos.orders || []; }
      const P = pos.find(p => p.symbol === sym); if (!P || (+P.positionAmt > 0) !== long) continue;
      const ent = +P.entryPrice, qty = Math.abs(+P.positionAmt);
      const m = MID.matchHand(cand, sym, pl.at || 0, ent), ownMid = m && (pl.adopted || Math.abs(+pl.tp1 - m.target) / m.target < 0.001); // app trade from the alert's chart link: one TP at the range low
      const useMid = ownMid && midWins(m, sig, pl.at || 0);
      if (useMid) sig = await midSig(B, m);
      else if (!pl.adopted || !sig || sig.side !== pl.side || now - sig.t > 24 * 3600000 || pl.sigT === sig.t) continue;
      if (!better(ent, sig.stop)) { pl.sigT = sig.t; await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify(pl)]]); continue; } // Dec 22 FIX (STRKUSDT): the alert was already stopped out at your entry, its targets don't fit this trade
      let tps = [sig.tp1, sig.tp2, sig.tp3].filter(t => t > 0 && better(t, ent)); if (useMid && tps.length > 1 && tps[tps.length - 1] === tps[tps.length - 2]) tps.pop();
      const sp = handSplit(tps, sig, long, useMid), w1 = sp.w1; tps = sp.tps;
      const want = !tps.length ? [] : long || useMid ? tps : Object.values(threeTps(tps, 0, long)), have = [pl.tp1, pl.tp2, pl.tp3];
      const same = tps.length && have.filter(Boolean).length === want.length && want.every((t, i) => Math.abs(t - have[i]) / t < 0.001);
      if (!tps.length || same) { pl.sigT = sig.t; if (useMid) pl.mid = sig.t; await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify(pl)]]); continue; }
      const mk = +(await B.req('GET', '/fapi/v1/premiumIndex', { symbol: sym }, false)).markPrice;
      const passed = tps.filter(t => !better(t, mk)).length, ahead = tps.slice(passed);
      if (!info) { const ex = await B.req('GET', '/fapi/v1/exchangeInfo', {}, false); info = {}; ex.symbols.forEach(s0 => { const f = k => s0.filters.find(z => z.filterType === k) || {}; info[s0.symbol] = { tick: String(f('PRICE_FILTER').tickSize), step: String(f('LOT_SIZE').stepSize), minQty: +f('LOT_SIZE').minQty, minNot: +(f('MIN_NOTIONAL').notional || 5) }; }); }
      const inf = info[sym]; if (!inf) continue;
      const old = algos.filter(o => o.symbol === sym && /TAKE_PROFIT/.test(String(o.orderType || o.type || '')));
      let ids = [];
      if (ahead.length) { const r = await placeTps(B, sym, long, qty, ahead, inf, mk, passed ? 0 : w1); ids = r.ids; if (!ids.some(Boolean)) { out.push({ sym, error: `could not place the alert targets on ${sym}; your current take-profits kept` }); continue; } }
      for (const o of old) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); } catch (e) {} }
      const tpSt = {}; const fake = [...Array(passed).keys()].map(m => { tpSt['passed' + m] = 'FINISHED'; return 'passed' + m; });
      Object.assign(pl, { ...threeTps(tps, useMid, long), w1, ...(useMid ? { mid: sig.t } : {}), tpIds: fake.concat(ids), tpSt, sigT: sig.t, stage: 0,
        note: `targets moved onto the bot's ${sig.iv} alert (TP ${tps.map(t => roundTick(t, +inf.tick, !long)).join(' / ')})` });
      await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify(pl)]]);
      out.push({ sym, placed: `🎯 ${sym}: take-profits moved onto the ${sig.iv} alert's targets ${tps.map(t => roundTick(t, +inf.tick, !long)).join(' / ')}${passed ? ` (${passed} already reached)` : ''}` });
    } catch (e) { out.push({ sym, error: `aligning ${sym} to its alert failed: ${e.message || e}` }); }
  }
  return out;
}

// Dec 15 (BABY: "TP none" while TP3 was still the plan): every minute, a managed position that has targets left but NO take-profit
// order open gets them back. Targets still ahead of price -> reduce-only TP orders for the remaining size; if every remaining target
// has already been passed (it would have filled had its order existed) -> the remaining size is closed at market, as the plan says.
// Waits 3 minutes after the plan was written (orders being placed) and retries at most every 10 minutes per coin.
async function repairTps(B, email, redis) {
  if (process.env.TP_REPAIR === '0') return [];
  const out = [], now = Date.now();
  const raw = (await redis([['HGETALL', 'amv:p:' + email]]))[0] || [], plans = {};
  for (let i = 0; i < raw.length; i += 2) { try { plans[raw[i]] = JSON.parse(raw[i + 1]); } catch (e) {} }
  const syms = Object.keys(plans).filter(k => !plans[k].pending && now - (plans[k].at || 0) > 180000 && now - (plans[k].repAt || 0) > 600000);
  if (!syms.length) return out;
  const pos = (await B.req('GET', '/fapi/v2/positionRisk')).filter(p => +p.positionAmt !== 0);
  let algos = await B.req('GET', '/fapi/v1/openAlgoOrders'); if (!Array.isArray(algos)) algos = algos.orders || [];
  let info = null;
  for (const sym of syms) {
    const pl = plans[sym], P = pos.find(p => p.symbol === sym); if (!P) continue;
    const long = +P.positionAmt > 0; if ((pl.side === 'LONG') !== long) continue;
    const better = (a, b) => long ? a > b : a < b;
    if (algos.some(o => o.symbol === sym && /TAKE_PROFIT/.test(String(o.orderType || o.type || '')))) continue; // has a TP: fine
    const left = [...new Set([+pl.tp1 || 0, +pl.tp2 || 0, +pl.tp3 || 0].filter(Boolean))].slice(pl.stage || 0); // Dec 22: TP2 = TP3 on split shorts
    if (!left.length) continue;
    try {
      const mk = +(await B.req('GET', '/fapi/v1/premiumIndex', { symbol: sym }, false)).markPrice, qty = Math.abs(+P.positionAmt);
      const ahead = left.filter(t => better(t, mk));
      pl.repAt = now;
      if (!ahead.length) { // the last target is already behind price: take what the plan says, close the rest
        await B.req('POST', '/fapi/v1/order', { symbol: sym, side: long ? 'SELL' : 'BUY', type: 'MARKET', quantity: String(qty), reduceOnly: 'true' });
        pl.note = `TP${[+pl.tp1, +pl.tp2, +pl.tp3].indexOf(left[left.length - 1]) + 1} ${left[left.length - 1]} was passed while its order was missing: closed the remaining ${qty} at market (${mk})`;
        await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify(pl)]]);
        out.push({ sym, placed: `🎯 ${sym}: ${pl.note}` }); continue;
      }
      if (!info) { const ex = await B.req('GET', '/fapi/v1/exchangeInfo', {}, false); info = {}; ex.symbols.forEach(s0 => { const f = k => s0.filters.find(z => z.filterType === k) || {}; info[s0.symbol] = { tick: String(f('PRICE_FILTER').tickSize), step: String(f('LOT_SIZE').stepSize), minQty: +f('LOT_SIZE').minQty, minNot: +(f('MIN_NOTIONAL').notional || 5) }; }); }
      const inf = info[sym]; if (!inf) continue;
      const r = await placeTps(B, sym, long, qty, ahead, inf, mk, pl.stage || ahead.length < left.length ? 0 : pl.w1);
      const done = (pl.tpIds || []).slice(0, Math.min(pl.stage || 0, (pl.tpIds || []).length));
      const skipped = left.length - ahead.length; // passed targets without an order: count as reached so the stop moves follow
      const tpSt = Object.assign({}, pl.tpSt); const fake = [...Array(skipped).keys()].map(m => { const id = 'passedR' + (done.length + m); tpSt[id] = 'FINISHED'; return id; });
      Object.assign(pl, { tpIds: done.concat(fake, r.ids), tpSt, note: `missing take-profit${ahead.length > 1 ? 's' : ''} put back: ${ahead.map(t => roundTick(t, inf.tick, !long)).join(' / ')}` });
      await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify(pl)]]);
      out.push({ sym, placed: `🎯 ${sym}: ${pl.note}` });
    } catch (e) { out.push({ sym, error: `restoring take-profits on ${sym} failed: ${e.message || e}` }); }
  }
  return out;
}
// Dec 15 (owner: "my placed trade's stop is no longer there; set stops for already placed trades"): STOP GUARD. Every minute, every
// open position on the account that has NO stop order (no STOP/STOP_MARKET/TRAILING_STOP algo order and no regular stop order) gets one:
//   - with a plan: the stop the plan is at now (stage 0 = the plan stop, after TP1 = real fill + fee buffer, after TP2 = TP1);
//   - without a plan (opened by hand and not taken over yet): the bot rule from your entry (swing/ATR, 0.9%..3%);
//   - if price is already past that level (the stop would have filled had it existed): an EMERGENCY stop at the bot rule distance
//     from the CURRENT price (max 3%), so the trade is protected again. The guard never closes, adds to or resizes a position.
// Stops are closePosition (they cover whatever is left after TPs). Waits 2 min after a position/plan appears, retries at most every 2 min.
// Env STOP_GUARD=0 turns it off.
async function ruleStop(B, sym, long, ref, liq) {
  const k = await B.req('GET', '/fapi/v1/klines', { symbol: sym, interval: '15m', limit: 40 }, false);
  const h = k.map(x => +x[2]), l = k.map(x => +x[3]), c = k.map(x => +x[4]);
  let tr = 0; for (let i = k.length - 14; i < k.length; i++) tr += Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])); const a = tr / 14;
  const ext = long ? Math.min(...l.slice(-AD_BARS)) : Math.max(...h.slice(-AD_BARS));
  let risk = Math.max(AD_ATR * a, long ? ref - (ext - AD_BUF_ATR * a) : (ext + AD_BUF_ATR * a) - ref);
  risk = Math.min(Math.max(risk, ref * AD_MIN_PCT / 100), ref * AD_MAX_PCT / 100);
  let stop = long ? ref - risk : ref + risk;
  if (liq > 0 && (long ? stop <= liq * 1.005 : stop >= liq * 0.995)) stop = long ? liq * 1.005 : liq * 0.995;
  return stop;
}
// Dec 15: RESCUE LEVEL (suggestion only, lib/rescue.js). Every minute: an open position whose price is already past its planned stop
// (plan stop before TP1; with no plan, 3% from your entry) gets a Telegram note + auto-trade log line, at most once an hour per coin:
// the next key level for a stop (+ what it costs), the pullback exit, and whether liquidation comes first. No order is touched.
async function rescueFor(B, sym, long, ent, mk, liq, qty) {
  const k = (await B.req('GET', '/fapi/v1/klines', { symbol: sym, interval: '30m', limit: 100 }, false)).map(x => ({ h: +x[2], l: +x[3], c: +x[4] }));
  return require('./rescue.js').computeRescue(k, long, ent, mk, liq, qty);
}
const RESCUE_EVERY_MS = 3600000;
async function rescueAlerts(B, email, redis) {
  if (process.env.RESCUE === '0') return [];
  const out = [], now = Date.now(), { VERDICT_TXT } = require('./rescue.js');
  const raw = (await redis([['HGETALL', 'amv:p:' + email]]))[0] || [], plans = {};
  for (let i = 0; i < raw.length; i += 2) { try { plans[raw[i]] = JSON.parse(raw[i + 1]); } catch (e) {} }
  const pos = (await B.req('GET', '/fapi/v2/positionRisk')).filter(p => +p.positionAmt !== 0);
  for (const P of pos) {
    const sym = P.symbol, long = +P.positionAmt > 0, pl = plans[sym], ent = +P.entryPrice, liq = +P.liquidationPrice || 0, qty = Math.abs(+P.positionAmt);
    if (pl && (pl.pending || ((pl.stage || 0) > 0 && pl.sm !== 0))) continue; // after TP1 the stop is at breakeven or better: nothing to rescue
    const planned = pl && +pl.sl > 0 ? +pl.sl : (long ? ent * (1 - AD_MAX_PCT / 100) : ent * (1 + AD_MAX_PCT / 100));
    const [last] = await redis([['GET', `rsc:${email}:${sym}`]]);
    if (last && now - +last < RESCUE_EVERY_MS) continue;
    try {
      const mk = +(await B.req('GET', '/fapi/v1/premiumIndex', { symbol: sym }, false)).markPrice;
      if (long ? mk > planned : mk < planned) continue; // not past its planned stop
      const rs = await rescueFor(B, sym, long, ent, mk, liq, qty); if (!rs) continue;
      const f = v => +v.toPrecision(5), u = v => (v >= 0 ? '+' : '−') + '$' + Math.abs(v).toFixed(2);
      const txt = `🛟 RESCUE ${sym} ${long ? 'LONG' : 'SHORT'} (suggestion only, no order changed)\n` +
        `Price ${f(mk)} is past the planned stop ${f(planned)}. Now ${u(rs.lossNow)}.\n` +
        `Next key level: ${f(rs.level)} (${rs.src}) → stop ${f(rs.stop)} = ${u(rs.lossStop)} (${rs.pctFromEntry.toFixed(1)}% from entry)\n` +
        `Pullback exit: ${f(rs.exit)} = ${u(rs.lossExit)}` + (liq > 0 ? `\nLiquidation: ${f(liq)}` : '') + `\n➡️ ${VERDICT_TXT[rs.verdict]}`;
      await redis([['SET', `rsc:${email}:${sym}`, String(now), 'EX', '7200']]);
      const { TG_TOKEN, TG_CHAT_ID } = process.env;
      if (TG_TOKEN && TG_CHAT_ID) { try { await tgRetry(() => fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: TG_CHAT_ID, text: txt }) })); } catch (e) {} }
      out.push({ sym, error: txt.replace(/\n/g, ' · ') });
    } catch (e) { out.push({ sym, error: `rescue level for ${sym} failed: ${e.message || e}` }); }
  }
  return out;
}
const GUARD_WAIT_MS = 120000;
async function guardStops(B, email, redis) {
  if (process.env.STOP_GUARD === '0') return [];
  const out = [], now = Date.now();
  const raw = (await redis([['HGETALL', 'amv:p:' + email]]))[0] || [], plans = {};
  for (let i = 0; i < raw.length; i += 2) { try { plans[raw[i]] = JSON.parse(raw[i + 1]); } catch (e) {} }
  const pos = (await B.req('GET', '/fapi/v2/positionRisk')).filter(p => +p.positionAmt !== 0);
  if (!pos.length) return out;
  let algos = await B.req('GET', '/fapi/v1/openAlgoOrders'); if (!Array.isArray(algos)) algos = algos.orders || [];
  let reg = []; try { reg = await B.req('GET', '/fapi/v1/openOrders'); } catch (e) { return out; } // can't see regular orders: do nothing this minute
  const isStop = t => /STOP/.test(String(t || '')) && !/TAKE/.test(String(t || ''));
  let info = null;
  for (const P of pos) {
    const sym = P.symbol, long = +P.positionAmt > 0, pl = plans[sym];
    if (algos.some(o => o.symbol === sym && isStop(o.orderType || o.type)) || reg.some(o => o.symbol === sym && isStop(o.type || o.origType))) continue; // has a stop
    if (pl && pl.pending) continue;
    if (now - +(P.updateTime || 0) < GUARD_WAIT_MS || (pl && now - (pl.at || 0) < GUARD_WAIT_MS) || (pl && now - (pl.sgAt || 0) < GUARD_WAIT_MS)) continue;
    if (pl && (pl.side === 'LONG') !== long) continue;
    const better = (a, b) => long ? a > b : a < b;
    try {
      const ent = +P.entryPrice, liq = +P.liquidationPrice || 0;
      const mk = +(await B.req('GET', '/fapi/v1/premiumIndex', { symbol: sym }, false)).markPrice;
      let lvl, why;
      if (pl && +pl.sl > 0) {
        const st = pl.sm === 0 ? 0 : pl.sm === 2 ? Math.min(1, pl.stage || 0) : pl.stage || 0, beBuf = Math.min(ent * BE_BUFFER_PCT / 100, Math.abs(+pl.tp1 - ent) * 0.25 || Infinity);
        lvl = st >= 2 && +pl.tp1 ? +pl.tp1 : st >= 1 ? (long ? ent + beBuf : ent - beBuf) : +pl.tsLock || +pl.sl;
        why = st >= 2 ? 'TP1 (after TP2)' : st >= 1 ? 'breakeven (after TP1)' : 'the plan stop';
      } else { lvl = await ruleStop(B, sym, long, ent, liq); why = 'bot rule from your entry'; }
      let emergency = false;
      if (!better(mk, lvl)) { // EMERGENCY: the rescue level (next swing + 0.5 ATR) if it is inside liquidation and within 3% of price, else the bot rule from price
        const rs = await rescueFor(B, sym, long, ent, mk, liq, Math.abs(+P.positionAmt));
        const useRs = rs && !rs.liqFirst && Math.abs(rs.stop - mk) / mk * 100 <= AD_MAX_PCT;
        lvl = useRs ? rs.stop : await ruleStop(B, sym, long, mk, liq);
        why = `EMERGENCY: price ${mk} is already past ${why}, so the stop is set ${(Math.abs(mk - lvl) / mk * 100).toFixed(1)}% from the current price${useRs ? ' at the rescue level (' + rs.src + ' + 0.5 ATR)' : ''}`; emergency = true; }
      if (!info) { const ex = await B.req('GET', '/fapi/v1/exchangeInfo', {}, false); info = {}; ex.symbols.forEach(s0 => { const f = n => s0.filters.find(z => z.filterType === n) || {}; info[s0.symbol] = { tick: String(f('PRICE_FILTER').tickSize) }; }); }
      const inf = info[sym]; if (!inf) continue;
      const trig = roundTick(lvl, +inf.tick, long);
      let r;
      try { r = await B.req('POST', '/fapi/v1/algoOrder', { algoType: 'CONDITIONAL', symbol: sym, side: long ? 'SELL' : 'BUY', type: 'STOP_MARKET', workingType: 'MARK_PRICE', triggerPrice: trig, closePosition: 'true' }); }
      catch (e) { r = await B.req('POST', '/fapi/v1/algoOrder', { algoType: 'CONDITIONAL', symbol: sym, side: long ? 'SELL' : 'BUY', type: 'STOP_MARKET', workingType: 'MARK_PRICE', triggerPrice: trig, quantity: String(Math.abs(+P.positionAmt)), reduceOnly: 'true' }); }
      const msg = `🛡️ ${sym} ${long ? 'LONG' : 'SHORT'} had NO stop: stop put back at ${trig} (${why})`;
      if (pl) { Object.assign(pl, { stopId: String(r.algoId || ''), sgAt: now, note: msg.slice(3) }); await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify(pl)]]); }
      out.push(emergency ? { sym, error: msg } : { sym, placed: msg });
    } catch (e) {
      if (pl) { pl.sgAt = now; try { await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify(pl)]]); } catch (e2) {} }
      out.push({ sym, error: `⚠️ ${sym} has NO stop and putting one back failed: ${e.message || e}. Set a stop in Binance now.` });
    }
  }
  return out;
}
// Dec 16, OPEN TRADES: every minute, once per managed position (plan.tpv < 2), the take-profits are rebuilt so that
//   1. they trigger on LAST price (old ones sat on mark price and missed wick touches), and
//   2. a trade that got ONE take-profit for everything (small size failed the old min-notional check, ETH 0.028) gets its TP2/TP3 back,
//      from the plan, or the bot's alert on that coin (Redis lastsig), or by repeating the TP1 spacing; split in equal parts of what is left.
// Model-SKIP trades: Dec 14 rule (whole position at TP1) REVERSED Dec 16 at the owner's request (UNI 15m short had one TP).
// Open SKIP trades are upgraded once (flag tpAll) to TP1/TP2/TP3 like the rest. Env SKIP_ONE_TP=1 = old rule (single TP kept).
// New orders go in first, old ones are cancelled after. Targets the price is already past are taken at market for their share.
// Size, leverage and the stop are not touched. Env TP_UPGRADE=0 turns it off.
async function upgradeTps(B, email, redis) {
  if (process.env.TP_UPGRADE === '0') return [];
  const out = [], now = Date.now();
  const raw = (await redis([['HGETALL', 'amv:p:' + email]]))[0] || [], plans = {};
  for (let i = 0; i < raw.length; i += 2) { try { plans[raw[i]] = JSON.parse(raw[i + 1]); } catch (e) {} }
  const skipOne = process.env.SKIP_ONE_TP === '1';
  const syms = Object.keys(plans).filter(k => !plans[k].pending && ((plans[k].tpv || 0) < 2 || (!skipOne && plans[k].plan === 'skip' && !plans[k].tpAll)) && now - (plans[k].at || 0) > 120000);
  if (!syms.length) return out;
  const pos = (await B.req('GET', '/fapi/v2/positionRisk')).filter(p => +p.positionAmt !== 0);
  let algos = await B.req('GET', '/fapi/v1/openAlgoOrders'); if (!Array.isArray(algos)) algos = algos.orders || [];
  const sigs = (await redis([['HMGET', 'lastsig', ...syms]]))[0] || [];
  let info = null;
  for (let n = 0; n < syms.length; n++) {
    const sym = syms[n], pl = plans[sym], P = pos.find(p => p.symbol === sym);
    const save = () => { if (!skipOne) pl.tpAll = 1; return redis([['HSET', 'amv:p:' + email, sym, JSON.stringify(pl)]]); };
    if (!P) continue; // closed: the stop-mover removes the plan
    const long = +P.positionAmt > 0; if ((pl.side === 'LONG') !== long) continue;
    const better = (a, b) => long ? a > b : a < b, ent = +P.entryPrice, qty = Math.abs(+P.positionAmt), stage = pl.stage || 0;
    try {
      const old = algos.filter(o => o.symbol === sym && /TAKE_PROFIT/.test(String(o.orderType || o.type || '')));
      if (!old.length) { pl.tpv = 2; await save(); continue; } // no TP open: repairTps puts them back (now on last price)
      // the plan's targets; TP2/TP3 missing -> the alert's, else the TP1 spacing repeated
      let lv = [+pl.tp1 || 0, +pl.tp2 || 0, +pl.tp3 || 0];
      let sig = null; try { sig = JSON.parse(sigs[n] || 'null'); } catch (e) {}
      if (lv[0] && (!lv[1] || !lv[2])) {
        if (sig && sig.side === pl.side && sig.tp1 > 0 && Math.abs(sig.tp1 - lv[0]) / lv[0] < 0.002 && sig.tp2 > 0) lv = [lv[0], +sig.tp2, +sig.tp3 || 0];
        else { const st = lv[0] - ent; if (better(lv[0], ent)) lv = [lv[0], lv[0] + st, lv[0] + 2 * st]; }
      }
      lv = [...new Set(lv.filter(t => t > 0 && better(t, ent)))]; // Dec 22: all-out-at-TP1 shorts (TP1 = TP2 = TP3) keep one TP
      const single = skipOne && pl.plan === 'skip';
      const left = single ? lv.slice(0, 1) : lv.slice(stage);
      if (!left.length) { pl.tpv = 2; await save(); continue; }
      const allLast = old.every(o => String(o.workingType || '').toUpperCase() === TP_TRIGGER);
      if (allLast && old.length >= left.length) { pl.tpv = 2; await save(); continue; } // already fine
      if (old.length >= left.length) { // TPs all there (e.g. the 1/4-1/4-1/2 split of a model-KEEP trade): same prices and sizes, only the trigger switches
        const ids = [];
        for (const o of old) {
          const q = o.closePosition === true || o.closePosition === 'true' ? { closePosition: 'true' } : { quantity: String(o.quantity || o.origQty), reduceOnly: 'true' };
          try { ids.push(String((await B.req('POST', '/fapi/v1/algoOrder', Object.assign({ algoType: 'CONDITIONAL', symbol: sym, side: long ? 'SELL' : 'BUY', workingType: TP_TRIGGER, triggerPrice: String(o.triggerPrice), type: 'TAKE_PROFIT_MARKET' }, q))).algoId || ''));
                try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); } catch (e) {} } // new one in, then the old one out
          catch (e) { ids.push(String(o.algoId)); } // refused (e.g. price already past it on last price): the old order stays
        }
        pl.tpIds = (pl.tpIds || []).map(id => { const k = old.findIndex(o => String(o.algoId) === String(id)); return k >= 0 ? ids[k] : id; });
        pl.tpv = 2; pl.note = `take-profits switched to last price (${old.map(o => o.triggerPrice).join(' / ')})`; await save();
        out.push({ sym, placed: `🎯 ${sym}: ${pl.note}` }); continue;
      }
      const last = +(await B.req('GET', '/fapi/v1/ticker/price', { symbol: sym }, false)).price;
      const ahead = left.filter(t => better(t, last)), passed = left.length - ahead.length;
      if (!info) { const ex = await B.req('GET', '/fapi/v1/exchangeInfo', {}, false); info = {}; ex.symbols.forEach(s0 => { const f = k => s0.filters.find(z => z.filterType === k) || {}; info[s0.symbol] = { tick: String(f('PRICE_FILTER').tickSize), step: String(f('LOT_SIZE').stepSize), minQty: +f('LOT_SIZE').minQty, minNot: +(f('MIN_NOTIONAL').notional || 5) }; }); }
      const inf = info[sym]; if (!inf) continue;
      const stepDec = (String(inf.step).replace(/0+$/, '').split('.')[1] || '').length;
      const fl = v => +(Math.floor(v / +inf.step + 1e-9) * +inf.step).toFixed(stepDec);
      let sell = 0, msg = [];
      if (passed && ahead.length) { // price is already past some targets: take their share now
        sell = fl(qty * passed / left.length);
        if (sell >= inf.minQty) { await B.req('POST', '/fapi/v1/order', { symbol: sym, side: long ? 'SELL' : 'BUY', type: 'MARKET', quantity: String(sell), reduceOnly: 'true' }); msg.push(`took ${sell} at market (price ${last} already past ${passed} target${passed > 1 ? 's' : ''})`); }
        else sell = 0;
      }
      if (!ahead.length) { // every remaining target already behind price: close the rest, as the plan says
        await B.req('POST', '/fapi/v1/order', { symbol: sym, side: long ? 'SELL' : 'BUY', type: 'MARKET', quantity: String(qty), reduceOnly: 'true' });
        for (const o of old) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); } catch (e) {} }
        pl.tpv = 2; pl.note = `last target already passed (price ${last}): closed the remaining ${qty} at market`; await save();
        out.push({ sym, placed: `🎯 ${sym}: ${pl.note}` }); continue;
      }
      const r = await placeTps(B, sym, long, fl(qty - sell), ahead, inf, last, stage || passed ? 0 : pl.w1);
      if (!r.ids.some(Boolean)) { pl.tpv = 2; pl.note = 'could not switch the take-profits to last price; old ones kept'; await save(); out.push({ sym, error: `${sym}: ${pl.note}` }); continue; }
      for (const o of old) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); } catch (e) {} }
      // tpIds index = TP number - 1 (the stop-mover reads TP1/TP2 fills from it); reached targets are marked as filled
      const done = (pl.tpIds || []).slice(0, single ? 0 : stage), tpSt = Object.assign({}, pl.tpSt);
      const fake = [...Array(passed).keys()].map(m => { const id = 'passedU' + (done.length + m); tpSt[id] = 'FINISHED'; return id; });
      Object.assign(pl, { tp1: lv[0] || 0, tp2: lv[1] || 0, tp3: lv[2] || 0, tpIds: done.concat(fake, r.ids), tpSt, tpv: 2,
        note: `take-profits now on last price: ${r.parts.map(x => roundTick(x[0], +inf.tick, !long) + ' (' + x[1] + ')').join(' / ')}` + (msg.length ? '; ' + msg.join('; ') : '') });
      await save();
      out.push({ sym, placed: `🎯 ${sym}: ${pl.note}` });
    } catch (e) { out.push({ sym, error: `updating take-profits on ${sym} failed: ${e.message || e}` }); }
  }
  return out;
}
async function placeTps(B, sym, long, qty, tps, inf, px, w1) { // TPs in equal parts (two targets and w1: that share at the first), the last closes the rest; too small to split -> one TP for everything
  const dec2 = s => { const t = String(s).replace(/0+$/, ''); return t.includes('.') ? t.split('.')[1].length : 0; };
  const rnd = (v, step) => (Math.floor(v / +step + 1e-9) * +step).toFixed(dec2(step));
  const ok = q => q >= inf.minQty; // Dec 16: reduce-only orders are exempt from the minimum notional, so small positions still split
  // Dec 15 fix: every part is a reduce-only QUANTITY (the last one = whatever is left). A closePosition TP was rejected while the old
  // closePosition TP still existed (new orders go in before old ones are cancelled), which left BABY with no TP3 at all.
  let part = parseFloat(rnd(qty / tps.length, inf.step));
  if (tps.length === 2 && w1 > 0 && w1 < 1) { const p = parseFloat(rnd(qty * w1, inf.step)); if (ok(p) && ok(parseFloat(rnd(qty - p, inf.step)))) part = p; }
  const split = tps.length > 1 && ok(part);
  const last = split ? parseFloat(rnd(qty - part * (tps.length - 1), inf.step)) : parseFloat(rnd(qty, inf.step));
  const parts = split ? tps.map((t, i) => [t, i === tps.length - 1 ? last : part]) : [[tps[0], last]];
  const place = (t, q) => B.req('POST', '/fapi/v1/algoOrder', Object.assign({ algoType: 'CONDITIONAL', symbol: sym, side: long ? 'SELL' : 'BUY', workingType: TP_TRIGGER, triggerPrice: rnd(t, inf.tick), type: 'TAKE_PROFIT_MARKET' }, q ? { quantity: q, reduceOnly: 'true' } : { closePosition: 'true' }));
  let ids = [];
  for (const [t, q] of parts) { try { ids.push(String((await place(t, q)).algoId || '')); } catch (e) { ids.push(''); } }
  if (parts.length > 1 && ids.some(id => !id)) { // a part was refused: take the parts back out, one TP for everything at the first target
    for (const id of ids.filter(Boolean)) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: id }); } catch (e) {} }
    const all = parseFloat(rnd(qty, inf.step));
    try { ids = [String((await place(tps[0], all)).algoId || '')]; } catch (e) { ids = ['']; }
    return { ids, parts: [[tps[0], all]] };
  }
  return { ids, parts };
}

// all users who switched it on. loadKey(email) -> { key, secret, net } or null
async function runStopMover(redis, loadKey) {
  const tok = crypto.randomBytes(8).toString('hex'); // Dec 22: 90 s and own token, so a slow run is not overlapped and never frees another run's lock
  const [lock] = await redis([['SET', 'amv:lock', tok, 'NX', 'EX', '90']]);
  if (lock !== 'OK') return { skipped: 'another run is busy' };
  const res = { users: 0, actions: [] };
  try { await require('./autotrade.js').riskOnce(redis); } catch (e) { console.error('[riskOnce]', e.message || e); } // Dec 23: risk 2.5%, written once
  try {
    const emails = (await redis([['SUNION', 'amv:on', 'aut:on']]))[0] || []; // auto-trade users always get their stops moved
    for (const email of emails.slice(0, 50)) {
      res.users++;
      let k; try { k = await loadKey(email); } catch (e) { k = null; }
      if (!k) { res.actions.push({ user: res.users, error: 'no saved Binance key' }); continue; }
      try { const mv = await moveForUser(email, k, redis); mv.forEach(a => res.actions.push(Object.assign({ user: res.users }, a)));
        for (const a of mv.filter(a => a.log)) { const at = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
          await redis([['LPUSH', 'aut:log:' + email, JSON.stringify({ at, sym: a.sym, placed: a.placed })], ['LTRIM', 'aut:log:' + email, '0', '49']]);
          const { TG_TOKEN, TG_CHAT_ID } = process.env;
          if (TG_TOKEN && TG_CHAT_ID) { try { await tgRetry(() => fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: TG_CHAT_ID, text: a.placed }), signal: AbortSignal.timeout(15000) })); } catch (e) {} } } }
      catch (e) { res.actions.push({ user: res.users, error: String(e.message || e) }); }
      try { // positions opened by hand: adopt them (stop + TPs + stop moves), and note it in the user's auto-trade log
        const B0 = client(k); await B0.sync(); const ad = [...await adoptManual(B0, email, redis), ...await alignToAlert(B0, email, redis), ...await upgradeTps(B0, email, redis), ...await repairTps(B0, email, redis), ...await guardStops(B0, email, redis), ...await rescueAlerts(B0, email, redis)];
        try { ad.push(...await limitTps(B0, email, redis)); } catch (e) { ad.push({ error: 'take-profits as limit orders: ' + (e.message || e) }); }
        if (ad.length) { const at = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
          await redis([...ad.map(a => ['LPUSH', 'aut:log:' + email, JSON.stringify(Object.assign({ at }, a))]), ['LTRIM', 'aut:log:' + email, '0', '49']]);
          ad.forEach(a => res.actions.push(Object.assign({ user: res.users }, a))); }
      } catch (e) { res.actions.push({ user: res.users, error: 'take-over: ' + String(e.message || e) }); }
      try { // leftover stop/TP orders of closed trades: cancel, and note it in the user's auto-trade log
        const B = client(k); await B.sync(); const sw = await sweepOrphans(B);
        if (sw.length) { const at = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
          await redis([...sw.map(a => ['LPUSH', 'aut:log:' + email, JSON.stringify(Object.assign({ at }, a))]), ['LTRIM', 'aut:log:' + email, '0', '49']]);
          sw.forEach(a => res.actions.push(Object.assign({ user: res.users }, a))); }
      } catch (e) { res.actions.push({ user: res.users, error: 'order cleanup: ' + String(e.message || e) }); }
    }
  } finally { if ((await redis([['GET', 'amv:lock']]))[0] === tok) await redis([['DEL', 'amv:lock']]); }
  return res;
}

// Dec 12: BTC warning exit for REAL positions. warn = [{ sym, side, time, btcRet, entryTime }] from the tracker (api/scan.js) for the candle
// that just closed. Every user with the stop-mover or auto-trade on who holds that coin on that side WITH a plan from before the warning
// gets the position closed at market (reduce-only) and its stop/TP orders cancelled. Close first, cancel after: if the close fails, stops stay.
async function closeOnBtcWarn(redis, loadKey, warn) {
  const [lock] = await redis([['SET', 'bwc:lock', '1', 'NX', 'EX', '40']]);
  if (lock !== 'OK') return { skipped: 'another run is busy' };
  const res = { users: 0, actions: [] };
  try {
    const emails = (await redis([['SUNION', 'amv:on', 'aut:on']]))[0] || [];
    for (const email of emails.slice(0, 50)) {
      res.users++;
      const raw = (await redis([['HGETALL', 'amv:p:' + email]]))[0] || [], plans = {};
      for (let i = 0; i < raw.length; i += 2) { try { plans[raw[i]] = JSON.parse(raw[i + 1]); } catch (e) {} }
      const hits = warn.filter(w => plans[w.sym] && !plans[w.sym].pending && plans[w.sym].side === w.side && (plans[w.sym].at || 0) < w.time);
      if (!hits.length) continue;
      let k; try { k = await loadKey(email); } catch (e) { k = null; }
      if (!k) continue;
      const B = client(k); await B.sync();
      const pos = (await B.req('GET', '/fapi/v2/positionRisk')).filter(p => +p.positionAmt !== 0);
      for (const w of hits) {
        const P = pos.find(p => p.symbol === w.sym), long = w.side === 'LONG';
        if (!P || (+P.positionAmt > 0) !== long) continue;
        const note = async (a) => { const at = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'; const o = Object.assign({ at, sym: w.sym }, a);
          try { await redis([['LPUSH', 'aut:log:' + email, JSON.stringify(o)], ['LTRIM', 'aut:log:' + email, '0', '49']]); } catch (e) {} res.actions.push(Object.assign({ user: res.users }, o)); };
        try {
          await B.req('POST', '/fapi/v1/order', { symbol: w.sym, side: long ? 'SELL' : 'BUY', type: 'MARKET', quantity: String(Math.abs(+P.positionAmt)), reduceOnly: 'true' });
        } catch (e) { await note({ error: `BTC warning exit failed (${e.message}); stop and TPs left in place` }); continue; }
        let algos = []; try { algos = await B.req('GET', '/fapi/v1/openAlgoOrders', { symbol: w.sym }); if (!Array.isArray(algos)) algos = algos.orders || []; } catch (e) {}
        for (const o of algos.filter(o => o.symbol === w.sym)) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); } catch (e) {} }
        try { const oo = await B.req('GET', '/fapi/v1/openOrders', { symbol: w.sym }); for (const o of oo.filter(o => o.reduceOnly || o.closePosition)) { try { await B.req('DELETE', '/fapi/v1/order', { symbol: w.sym, orderId: o.orderId }); } catch (e) {} } } catch (e) {}
        await redis([['HDEL', 'amv:p:' + email, w.sym]]);
        // Dec 16: closed IN PROFIT above the lock amount -> same re-entry watch as the BTC profit lock (lib/btclock.js), auto-trade users only
        try { const bl = require('./btclock.js'), cf = bl.CFG();
          if (cf.on && cf.reentry && +P.unRealizedProfit > cf.lockUsd && cf.ivs.includes(w.iv || '15m') && ((await redis([['SISMEMBER', 'aut:on', email]]))[0] === 1))
            await bl.addCandidate(redis, email, w.sym, plans[w.sym], P, w.iv || '15m', w.btcRet);
        } catch (e) {}
        await note({ placed: `⚠️ BTC warning exit: BTC ${w.btcRet > 0 ? '+' : ''}${w.btcRet}% against the ${w.side}, closed ${Math.abs(+P.positionAmt)} at market (uPnL was ${(+P.unRealizedProfit).toFixed(2)} USDT)` });
      }
    }
  } finally { await redis([['DEL', 'bwc:lock']]); }
  return res;
}

module.exports = { handSplit, timeStop, crtGuardLevel, crtLockLevel, upgradeTps, placeTps, TP_TRIGGER, guardStops, rescueAlerts, runStopMover, moveForUser, adoptManual, alignToAlert, repairTps, sweepOrphans, roundTick, client, closeOnBtcWarn, TRAIL_AT, TRAIL_KEEP };
