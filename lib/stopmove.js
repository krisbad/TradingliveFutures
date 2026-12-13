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
//   amv:lock          one run at a time (40 s)

const crypto = require('crypto');

const sign = (sec, qs) => crypto.createHmac('sha256', sec).update(qs).digest('hex');
function client(k) {
  const base = 'https://fapi.binance.com'; // live Binance only (Testnet removed Dec 11)
  let off = 0;
  async function req(method, path, params = {}, signed = true) {
    const p = Object.assign({}, params);
    if (signed) { p.timestamp = Date.now() + off; p.recvWindow = 5000; }
    let qs = Object.keys(p).map(x => `${x}=${encodeURIComponent(p[x])}`).join('&');
    if (signed) qs += '&signature=' + sign(k.secret, qs);
    const r = await fetch(base + path + '?' + qs, { method, headers: signed ? { 'X-MBX-APIKEY': k.key } : {} });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.msg || r.status) + (j.code ? ` (${j.code})` : ''));
    return j;
  }
  return { req, async sync() { const t = await req('GET', '/fapi/v1/time', {}, false); off = t.serverTime - Date.now(); } };
}

const TRAIL_AT = 0, TRAIL_KEEP = 0.5; // near-TP trail: OFF since Dec 14 (owner's request: plain stop moves only). Was 0.8 = start at 80% of the way to the next TP
const BE_BUFFER_PCT = 0.1; // breakeven stop sits this % past the real fill (covers ~0.1% round-trip taker fees); 0 = plain entry

const dec = s => { const t = String(s).replace(/0+$/, ''); return t.includes('.') ? t.split('.')[1].length : 0; };
const roundTick = (v, tick, long) => { // long stop rounds DOWN (a hair looser, never above the target), short stop rounds UP
  const n = long ? Math.floor(v / tick + 1e-9) : Math.ceil(v / tick - 1e-9);
  return (n * tick).toFixed(dec(tick));
};

// One user's open plans. Returns a list of what happened, for the scan JSON.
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
    if (hits > (pl.stage || 0)) { target = hits >= 2 ? +pl.tp1 : beTarget; why = hits >= 2 ? 'TP1' : 'entry + fee buffer'; fromTp = true; }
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

// all users who switched it on. loadKey(email) -> { key, secret, net } or null
async function runStopMover(redis, loadKey) {
  const [lock] = await redis([['SET', 'amv:lock', '1', 'NX', 'EX', '40']]);
  if (lock !== 'OK') return { skipped: 'another run is busy' };
  const res = { users: 0, actions: [] };
  try {
    const emails = (await redis([['SUNION', 'amv:on', 'aut:on']]))[0] || []; // auto-trade users always get their stops moved
    for (const email of emails.slice(0, 50)) {
      res.users++;
      let k; try { k = await loadKey(email); } catch (e) { k = null; }
      if (!k) { res.actions.push({ user: res.users, error: 'no saved Binance key' }); continue; }
      try { (await moveForUser(email, k, redis)).forEach(a => res.actions.push(Object.assign({ user: res.users }, a))); }
      catch (e) { res.actions.push({ user: res.users, error: String(e.message || e) }); }
      try { // leftover stop/TP orders of closed trades: cancel, and note it in the user's auto-trade log
        const B = client(k); await B.sync(); const sw = await sweepOrphans(B);
        if (sw.length) { const at = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
          await redis([...sw.map(a => ['LPUSH', 'aut:log:' + email, JSON.stringify(Object.assign({ at }, a))]), ['LTRIM', 'aut:log:' + email, '0', '49']]);
          sw.forEach(a => res.actions.push(Object.assign({ user: res.users }, a))); }
      } catch (e) { res.actions.push({ user: res.users, error: 'order cleanup: ' + String(e.message || e) }); }
    }
  } finally { await redis([['DEL', 'amv:lock']]); }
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
        await note({ placed: `⚠️ BTC warning exit: BTC ${w.btcRet > 0 ? '+' : ''}${w.btcRet}% against the ${w.side}, closed ${Math.abs(+P.positionAmt)} at market (uPnL was ${(+P.unRealizedProfit).toFixed(2)} USDT)` });
      }
    }
  } finally { await redis([['DEL', 'bwc:lock']]); }
  return res;
}

module.exports = { runStopMover, moveForUser, sweepOrphans, roundTick, client, closeOnBtcWarn, TRAIL_AT, TRAIL_KEEP };
