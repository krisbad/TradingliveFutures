// WILD COIN SHORT WITH REAL ORDERS (Dec 24, owner: "Yes build the Wild Coin Short live version, switched off"). OFF unless WILD_LIVE is set in the VPS .env.
//   WILD_LIVE unset  no new trades. Trades still open are looked after until they end
//   WILD_LIVE=plan   real account read, coins and sizes sent to Telegram, NOTHING is ordered
//   WILD_LIVE=1      trades, next to the 15m auto-trade (owner: "side by side"). lib/wildown.js keeps the two apart; they share only the balance
//   WILD_LIVE=close  closes everything this file opened
// Same rule as the paper test (lib/wildshort.js gather + pick): every 4 hours, 40 biggest coins, short the top fifth by accounts long in the top quarter by hourly
// movement, most longs first, at most 3 open, one trade per coin in 24 h. Stop 3 hourly ATR, thirds at 1/2/3R, stop to entry after TP1 and to TP1 after TP2 (from
// the next 15m candle, as tested), all closed after 24 h. Too small for thirds: everything at TP2 and the stop stays (tested in scripts/crowd/wild, RESULT12.txt).
// Backtest 2022 | 23 | 24 | 25 | Nov 26: +52 | +16 | +7 | +38 | +29R, 1,901 trades, worst fall 19R, the same on the owner's VPS. The rule was made on those years.
// SIZE since Dec 24 (owner): WILD_LIVE_MARGIN 2 USDT at WILD_LIVE_LEV 25x = $50 a trade, on cross margin. WILD_LIVE_MARGIN=0 = the sizes of the next line again.
// Risk = WILD_LIVE_RISK % of the futures balance (1, at most 2). 25R under its best total = no new trades until WILD_LIVE_RESET is changed. Stops trigger on the LAST price, as in the test.
// Nothing is ordered twice: a trade is saved before its order, and after a crash or a lost answer the real position decides.
// Redis: wl:state, wl:own (lib/wildown.js), wl:log (every finished trade with its real fills and the slip of the stop), wl:lock. Account: WILD_LIVE_EMAIL or the only one with the bot on.
'use strict';
const crypto = require('crypto'), OWN = require('./wildown.js'), WS = require('./wildshort.js');
const MIN = 6e4, H = 36e5, Q = 15 * MIN, H4 = 4 * H, DAY = 24 * H, LATE = 30 * MIN, CAP = 3, TOTAL_STOP = 25;
const num = (v, d, a, b) => { const x = v === undefined || v === '' ? d : +v; return Number.isFinite(x) ? Math.max(a, Math.min(b, x)) : d; };
const mode = () => String(process.env.WILD_LIVE || '').trim().toLowerCase(), cfg = () => ({ mode: mode(), risk: num(process.env.WILD_LIVE_RISK, 1, 0.1, 2), reset: String(process.env.WILD_LIVE_RESET || ''), small: num(process.env.WILD_LIVE_SMALL, 5, 0, 5), margin: num(process.env.WILD_LIVE_MARGIN, 2, 0, 20), lev: Math.round(num(process.env.WILD_LIVE_LEV, 25, 1, 25)) });
const nm = s => s.replace(/USDT$/, ''), sg = (v, n = 2) => (v > 0 ? '+' : '') + v.toFixed(n), usd = v => (v < 0 ? '-$' : '+$') + Math.abs(v).toFixed(2), nap = ms => new Promise(r => setTimeout(r, ms)), when = t => new Date(t + 3 * H).toISOString().slice(11, 16);
const decs = s => { const t = String(s).replace(/0+$/, ''); return t.includes('.') ? t.split('.')[1].length : 0; };
const isShort = P => !!P && +P.positionAmt < 0, id = (k, o, i = '') => `wl${k}${Math.floor(o.t / H).toString(36)}${i}${crypto.createHash('md5').update(o.s).digest('hex').slice(0, 8)}`;

let info = null, infoAt = 0;
async function filters(B) {
  if (info && Date.now() - infoAt < 6 * H) return info; const out = {};
  for (const s of (await B.req('GET', '/fapi/v1/exchangeInfo', {}, false)).symbols) { const f = n => s.filters.find(z => z.filterType === n) || {}, l = f('LOT_SIZE'), m = f('MARKET_LOT_SIZE'), big = +m.stepSize > +l.stepSize ? m.stepSize : l.stepSize;
    out[s.symbol] = { ok: s.status === 'TRADING' && s.contractType === 'PERPETUAL' && (!s.underlyingType || s.underlyingType === 'COIN'), tick: +f('PRICE_FILTER').tickSize, dp: decs(f('PRICE_FILTER').tickSize), step: +big, dq: decs(big), minQty: Math.max(+l.minQty || 0, +m.minQty || 0), max: Math.min(+l.maxQty || Infinity, +m.maxQty || Infinity), min: +f('MIN_NOTIONAL').notional || 5 }; }
  info = out; infoAt = Date.now(); return out;
}
const floorQ = (q, i) => (Math.floor(q / i.step + 1e-6) * i.step).toFixed(i.dq), upP = (p, i) => (Math.ceil(p / i.tick - 1e-6) * i.tick).toFixed(i.dp), nearP = (p, i) => (Math.round(p / i.tick) * i.tick).toFixed(i.dp);
// size so that the stop costs risk % of the balance; position never over 1x the balance. lev keeps the stop well before liquidation
// small = 5: when that is under Binance's minimum, the smallest position Binance takes, but only if its stop costs at most 5% of the balance (tested, scripts/crowd/wild/PLAN19.md)
// fixed margin and leverage (Dec 24, owner's choice after his VPS test said NOT PASSED: 2 USDT at 25x = $50 a trade; margin 0 = back to the sizes below). Cross margin, because isolated at 25x
// is liquidated at about 4%, before the stop. room = what may still be lost at stops: all open stops together at most 80% of the balance, or Binance would liquidate before they work
function fixed(margin, lev, R, px, i, room) { const q = Math.min(+floorQ(margin * lev / px, i), i.max), fits = q >= i.minQty && q * px >= i.min; return { q, lev, ok: fits && q * px * R <= room + 1e-9, why: fits ? `its stop would cost $${(q * px * R).toFixed(2)} and with the other open trades only $${Math.max(0, room).toFixed(2)} may be lost` : `$${margin} at ${lev}x is under Binance's minimum for it` }; }
const LEVS = [25, 20, 15, 10, 5];
function size(eq, risk, R, px, i, small = 0) { const n = Math.min(eq * risk / 100 / R, eq), lev = Math.max(1, Math.min(5, Math.floor(1 / (1.4 * R + 0.05)))), fits = q => q >= i.minQty && q * px >= i.min; let q = Math.min(+floorQ(n / px, i), i.max), need = Math.max(i.min * 1.02, i.minQty * px) * R / (risk / 100);
  if (small && !fits(q)) { const m = +(Math.ceil(Math.max(i.min * 1.02 / px, i.minQty) / i.step - 1e-6) * i.step).toFixed(i.dq); need = Math.min(need, Math.max(m * px * R / (small / 100), m * px)); if (m <= i.max && m * px * R <= eq * small / 100 && m * px <= eq) return { q: m, need, ok: fits(m), lev, small: true }; }
  return { q, need, ok: fits(q), lev }; }
function levels(o, i) { // from the real entry price: same stop distance in % as the rule gave
  o.stop0 = +upP(o.e * (1 + o.R), i); const third = +floorQ(o.q / 3, i);
  o.tp = third >= i.minQty ? [[1, third], [2, third], [3, +(o.q - 2 * third).toFixed(i.dq)]].map(([k, q]) => ({ k, q, px: nearP(o.e * (1 - k * o.R), i) })) : [{ k: 2, q: o.q, px: nearP(o.e * (1 - 2 * o.R), i) }];
  o.lv = 0; o.stop = o.stop0;
}
const allPos = async B => { const o = {}; for (const p of await B.req('GET', '/fapi/v2/positionRisk')) if (+p.positionAmt !== 0) o[p.symbol] = p; return o; };
const posOf = async (B, s) => (await B.req('GET', '/fapi/v2/positionRisk', { symbol: s })).find(p => +p.positionAmt !== 0) || null;
const algos = async (B, s) => { const a = await B.req('GET', '/fapi/v1/openAlgoOrders', { symbol: s }); return (Array.isArray(a) ? a : a.orders || []).filter(x => x.symbol === s); };
const isStop = a => /STOP/.test(String(a.orderType || a.type || '')) && !/TAKE_PROFIT/.test(String(a.orderType || a.type || ''));
async function cancelAll(B, s) { // every order left on this coin. Throws if something can't be read, so the caller tries again next minute
  for (const a of await algos(B, s)) try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: a.algoId }); } catch (e) {}
  for (const x of (await B.req('GET', '/fapi/v1/openOrders', { symbol: s })).filter(x => x.symbol === s)) try { await B.req('DELETE', '/fapi/v1/order', { symbol: s, orderId: x.orderId }); } catch (e) {}
  if ((await algos(B, s)).length || (await B.req('GET', '/fapi/v1/openOrders', { symbol: s })).some(x => x.symbol === s)) throw new Error(nm(s) + ': old orders are still there');
}
async function closePos(B, o, i, wait = 700) { // true only when Binance shows no short left
  for (let n = 0; n < 3; n++) { const P = await posOf(B, o.s); if (!isShort(P)) return true;
    try { await B.req('POST', '/fapi/v1/order', { symbol: o.s, side: 'BUY', type: 'MARKET', quantity: Math.min(-P.positionAmt, i.max).toFixed(i.dq), reduceOnly: 'true' }); } catch (e) { console.error('[wildlive] close ' + o.s + ': ' + e.message); }
    await nap(wait); }
  return !isShort(await posOf(B, o.s));
}
async function putStop(B, o, px, q, i) { // returns the order id
  const p = { algoType: 'CONDITIONAL', symbol: o.s, side: 'BUY', type: 'STOP_MARKET', workingType: 'CONTRACT_PRICE', triggerPrice: upP(px, i) };
  const r = await B.req('POST', '/fapi/v1/algoOrder', { ...p, quantity: q.toFixed(i.dq), reduceOnly: 'true' }); if (!r.algoId) throw new Error('no order id for the stop'); return String(r.algoId);
}
async function putTps(B, o, i, say) {
  const miss = o.tp.filter(x => !x.id && !x.hit); if (!miss.length) return; const there = await B.req('GET', '/fapi/v1/openOrders', { symbol: o.s });
  for (const x of miss) { const cid = id('t', o, x.k), old = there.find(z => z.clientOrderId === cid); if (old) { x.id = String(old.orderId); continue; }
    try { x.id = String((await B.req('POST', '/fapi/v1/order', { symbol: o.s, side: 'BUY', type: 'LIMIT', timeInForce: 'GTC', price: x.px, quantity: x.q.toFixed(i.dq), reduceOnly: 'true', newClientOrderId: cid })).orderId || ''); }
    catch (e) { if (!o.tpErr) { o.tpErr = 1; await say(`⚠️ WILD COIN SHORT · ${o.s}: target ${x.k} was refused (${e.message}). The stop is in place, the bot tries again every minute.`); } } }
}
// Looks after one open trade. Returns true when the position is gone (the result is worked out a minute later, when Binance has booked it)
async function tend(B, o, P, i, now, c, say, save, wait) {
  if (o.new) { // ordered, not yet confirmed
    if (!isShort(P)) { if (P || now - o.at > 2 * MIN) { o.dead = P ? 'the position is on the other side' : 'Binance did not open it'; return false; } return false; }
    delete o.new; o.e = +P.entryPrice; o.q = -P.positionAmt; levels(o, i); await save();
  }
  if (!isShort(P)) { o.gone = now; return true; }
  const have = -P.positionAmt; if (have > o.q * 1.0001 && !o.big) { o.big = 1; await say(`⚠️ WILD COIN SHORT · ${o.s}: the position is bigger than the bot opened. Its stop will cover the whole position.`); } if (have > o.q * 1.0001) o.mx = Math.max(o.mx || 0, have);
  // the stop first, always
  const out = async (why, t) => { if (!o.how) { o.how = why; await save(); if (t) await say(t); } const ok = await closePos(B, o, i, wait); if (ok) { o.gone = now; return true; } await say(`🚨 WILD COIN SHORT · ${o.s}: closing is NOT confirmed, the bot tries again every minute. Look at it in Binance.`); return false; };
  if (o.how) return out(o.how); if (c.mode === 'close') return out('close'); if (now >= o.t + DAY) return out('time');
  let st = (await algos(B, o.s)).filter(isStop); const last = async () => +(await B.req('GET', '/fapi/v1/ticker/price', { symbol: o.s }, false)).price;
  if (!st.length) { const P2 = await posOf(B, o.s); if (!isShort(P2)) { o.gone = now; return true; }
    try { o.stopId = await putStop(B, o, o.stop, -P2.positionAmt, i); await save(); }
    catch (e) { return out('nostop', `🚨 WILD COIN SHORT · ${o.s}: Binance refused the stop (${e.message}). The bot closes the trade now.`); } }
  // coins added by hand (Dec 25, RIVER: 38 of 42 had no stop): the stop grows to the whole position. New one first, then the old one goes
  const mine = st.find(a => String(a.algoId) === o.stopId), size = mine ? +(mine.quantity || mine.origQty) : NaN, all = Math.min(have, i.max);
  if (size > 0 && size < all * 0.9999) {
    try { const nw = await putStop(B, o, o.stop, all, i); o.stopId = nw; await save(); for (const a of st) try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: a.algoId }); } catch (e) {} st = [{ algoId: nw }]; delete o.covErr;
      await say(`🛡️ WILD COIN SHORT · ${o.s}: the position is ${+have.toPrecision(6)} coins, the bot opened ${+o.q.toPrecision(6)}. The stop at ${o.stop} now covers ${+all.toPrecision(6)}. If it is hit you lose about $${Math.max(0, all * (o.stop - P.entryPrice)).toFixed(2)}.`); }
    catch (e) { console.error('[wildlive] bigger stop ' + o.s + ': ' + e.message); if (!o.covErr) { o.covErr = 1; await save(); await say(`🚨 WILD COIN SHORT · ${o.s}: the stop covers only ${+size.toPrecision(6)} of ${+have.toPrecision(6)} coins, Binance refused a bigger one (${e.message}). The bot tries again every minute. Close the extra coins in Binance.`); } }
  }
  await putTps(B, o, i, say);
  if (have < o.q * 0.9999 || o.big) for (const x of o.tp) if (x.id && !x.hit) { const r = await B.req('GET', '/fapi/v1/order', { symbol: o.s, orderId: x.id }); if (r.status === 'FILLED') { x.hit = +r.updateTime || now; x.got = +r.avgPrice || +x.px; await say(`🎯 WILD COIN SHORT · ${o.s}: TP${x.k} hit at ${x.got}.${x.k < 3 ? ` The stop goes to ${x.k === 1 ? 'your entry' : 'TP1'} when this 15-minute candle closes.` : ''}`); } else if (/CANCELED|EXPIRED|REJECTED/.test(r.status)) x.id = ''; }
  const n = o.tp.length === 3 ? o.tp.filter(x => x.hit && now >= Math.floor(x.hit / Q) * Q + Q).length : 0;                                  // the test moves the stop from the next 15m candle on
  if (n > o.lv && n < 3) { const want = n === 1 ? o.e : +o.tp[0].px, l = await last();
    if (l >= want) return out(n === 1 ? 'entry' : 'tp1');                                                                                     // already back over the new stop: out now, as the stop would do
    try { const nw = await putStop(B, o, want, have, i); o.lv = n; o.stop = want; o.stopId = nw; await save(); for (const a of st) try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: a.algoId }); } catch (e) {} }
    catch (e) { console.error('[wildlive] stop move ' + o.s + ': ' + e.message); } }                                                          // the old stop stays, next minute again
  else if (st.length > 1) for (const a of st) if (String(a.algoId) !== o.stopId && st.some(z => String(z.algoId) === o.stopId)) try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: a.algoId }); } catch (e) {} // an older stop that could not be cancelled
  await save(); return false;
}
async function opened(o, say) { if (o.told || o.new || !o.e) return; o.told = 1;
  await say([`⚡ WILD COIN SHORT · SOLD ${o.s}`, '💵 Real trade, placed by the bot', '', `Entry ${o.e}`, `Stop ${o.stop} (${(o.R * 100).toFixed(1)}% above, about -$${(o.q * o.e * o.R).toFixed(2)})`, ...o.tp.map(x => `TP${x.k} ${x.px}${o.tp.length === 3 ? ' · a third' : ' · everything, too small to split'}`), `Closes at ${when(o.t + DAY)} Nairobi tomorrow at the latest`, '', `Why: ${o.why}.`, `$${(o.q * o.e).toFixed(2)} position, ${o.lev}x. The bot looks after it. Please don't trade this coin by hand meanwhile.`].join('\n'));
}
const HOW = { stop: 'the stop was hit', entry: 'TP1 was hit, then the rest closed at the entry', tp1: 'TP2 was hit, then the rest closed at TP1', tp: 'all targets were hit', time: 'the 24 hours were up', close: 'closed on your order', nostop: 'closed because Binance refused the stop', hand: 'closed by hand or by Binance' };
async function finish(B, redis, o, i, st, say, now) {
  await cancelAll(B, o.s); const inc = (await B.req('GET', '/fapi/v1/income', { symbol: o.s, startTime: o.at - 5000, limit: 1000 })).filter(x => x.symbol === o.s), of = t => inc.filter(x => x.incomeType === t).reduce((a, x) => a + +x.income, 0);
  const fills = (await B.req('GET', '/fapi/v1/userTrades', { symbol: o.s, startTime: o.at - 5000, limit: 1000 })).filter(x => x.side === 'BUY'), tpIds = new Set(o.tp.map(x => x.id)), rest = fills.filter(x => !tpIds.has(String(x.orderId)));
  if (!fills.length && now - o.gone < 10 * MIN) return false;                                                                          // not booked yet
  const w = l => { const q = l.reduce((a, x) => a + +x.qty, 0); return q ? l.reduce((a, x) => a + x.price * x.qty, 0) / q : 0; }, px = w(rest); let how = o.how || '';
  if (!how) { if (!rest.length && fills.length) how = 'tp'; else { let s = ''; try { s = (await B.req('GET', '/fapi/v1/algoOrder', { algoId: o.stopId })).algoStatus || ''; } catch (e) {} how = /FINISHED|TRIGGERED/.test(s) || (!s && px >= o.stop * 0.998) ? ['stop', 'entry', 'tp1'][o.lv] : 'hand'; } }
  const net = of('REALIZED_PNL') + of('COMMISSION') + of('FUNDING_FEE'), r = net / (Math.max(o.q, o.mx || 0) * o.e * o.R), slip = ['stop', 'entry', 'tp1'].includes(how) && px ? +((px / o.stop - 1) * 100).toFixed(3) : null;
  const rec = { s: o.s, t: o.t, at: o.at, end: o.gone, aim: o.aim, e: o.e, q: o.q, R: +o.R.toFixed(5), tps: o.tp.filter(x => x.hit || tpIds.has(x.id) && fills.some(f => String(f.orderId) === x.id)).length, of: o.tp.length, how, stop: o.stop, out: +px.toPrecision(8), slip, fee: +of('COMMISSION').toFixed(4), fund: +of('FUNDING_FEE').toFixed(4), usd: +net.toFixed(4), r: +r.toFixed(3), ...(o.big ? { big: 1 } : {}) };
  st.open = st.open.filter(x => x !== o); st.cum = +((st.cum || 0) + rec.r).toFixed(3); st.top = Math.max(st.top || 0, st.cum); st.n = (st.n || 0) + 1; st.won = (st.won || 0) + (net > 0 ? 1 : 0); st.usd = +((st.usd || 0) + net).toFixed(4);
  await redis([['SET', 'wl:state', JSON.stringify(st)], ['RPUSH', 'wl:log', JSON.stringify(rec)]]); await OWN.drop(redis, o.s, o.gone);
  await say([`${net > 0 ? '✅' : '❌'} WILD COIN SHORT · ${o.s} · ${usd(net)} (${sg(r)}R)`, '💵 Real trade', '', `Result: ${HOW[how]}. Open for ${((o.gone - o.at) / H).toFixed(1)} hours.`, `Entry ${o.e}${px ? `, last exit ${rec.out}` : ''}. Fees ${usd(rec.fee)}, funding ${usd(rec.fund)}, all counted.`, ...(slip === null ? [] : [Math.abs(slip) < 0.005 ? 'The stop filled at its price.' : `The stop filled ${Math.abs(slip).toFixed(2)}% ${slip > 0 ? 'worse' : 'better'} than its price.`]), '', `So far: ${st.n} trades, ${st.won} won, ${usd(st.usd)} (${sg(st.cum, 1)}R).`].join('\n')); return true;
}
let busy = false, quiet = {};
async function run(redis, loadKey, send, now = Date.now(), deps = {}) {
  if (busy) return { skipped: 'busy' }; const c = cfg(), on = c.mode === '1', plan = c.mode === 'plan', own = await OWN.load(); if (!on && !plan && !own.size) return null;
  const t = Math.floor(now / H4) * H4, inTime = now - t >= MIN / 2 && now - t <= LATE; if (!own.size && !inTime) return null;                         // nothing open and not the time to look: no calls
  busy = true; const tok = crypto.randomBytes(8).toString('hex'), wait = deps.nap === undefined ? 700 : deps.nap; let lock = false; const say = async x => { try { await send(x); } catch (e) {} }, once = async (k, x, every = DAY) => { if (now - (quiet[k] || 0) < every) return; quiet[k] = now; await say(x); };
  try {
    const [l, raw, amv, aut, rawBig] = await redis([['SET', 'wl:lock', tok, 'NX', 'EX', '240'], ['GET', 'wl:state'], ['SMEMBERS', 'amv:on'], ['SMEMBERS', 'aut:on'], ['GET', 'crowd:big']]); if (l !== 'OK') return { skipped: 'another run is busy' }; lock = true;
    const st = Object.assign({ open: [], rest: {} }, raw ? JSON.parse(raw) : {}), save = () => redis([['SET', 'wl:state', JSON.stringify(st)]]), out = { opened: [], done: [], errors: [] };
    const look = (on || plan) && inTime && st.step !== (plan ? 'p' : '') + t; if (!st.open.length && !look) { for (const s of [...own.keys()]) await OWN.drop(redis, s); return null; }
    const all = [...new Set([...(amv || []), ...(aut || [])])], email = (st.open.length && st.email) || process.env.WILD_LIVE_EMAIL || st.email || (all.length === 1 ? all[0] : ''); if (!email) { await once('acc', '⚠️ WILD COIN SHORT: it is not clear which account to use, nothing is traded. Set WILD_LIVE_EMAIL in the .env.'); return { error: 'which account?' }; }
    const key = await loadKey(email); if (!key) throw new Error('no saved Binance key');
    const B = deps.client ? deps.client(key) : require('./stopmove.js').client(key, true); await B.sync(); const F = await filters(B); let pos = await allPos(B);

    // 1. trades that are open
    for (const o of [...st.open]) try {
      const i = F[o.s]; if (!i) throw new Error('not on Binance any more');
      if (o.gone) { if (now - o.gone >= 45e3 && await finish(B, redis, o, i, st, say, now)) out.done.push(o.s); continue; }
      if (await tend(B, o, pos[o.s], i, now, c, say, save, wait)) await save(); else if (!o.told && !o.new) { await opened(o, say); await save(); }
      if (o.dead) { st.open = st.open.filter(x => x !== o); await save(); if (!pos[o.s]) try { await cancelAll(B, o.s); } catch (e) {} await OWN.drop(redis, o.s); await say(`⚠️ WILD COIN SHORT · ${o.s}: not opened, ${o.dead}.`); }
    } catch (e) { out.errors.push(o.s + ': ' + (e.message || e)); await once('err' + o.s, `⚠️ WILD COIN SHORT · ${o.s}: ${e.message || e}. The bot tries again every minute.`, H); }
    for (const s of [...own.keys()]) if (!st.open.some(o => o.s === s)) await OWN.drop(redis, s);                                               // taken, but nothing was ordered (a restart in between)
    if (!look) return out;

    // 2. new trades, once every 4 hours
    if (st.open.some(o => o.gone)) return { ...out, wait: 'a trade is being counted' };                                                        // its place and its coin are free a minute later
    const big = rawBig ? JSON.parse(rawBig) : null; if (!big || t - big.day > 2 * DAY) { await once('big', '⚠️ WILD COIN SHORT: the list of the 40 biggest coins is missing, no new trades.'); return { ...out, error: 'no list' }; }
    if (big.day < Math.floor(t / DAY) * DAY && now - t < 25 * MIN) return { ...out, wait: 'list of the day' };                                  // 3am Nairobi: the new list comes a few minutes later
    const stepDone = async () => { st.step = (plan ? 'p' : '') + t; st.email = email; await save(); };
    if (st.off && st.reset !== c.reset) { st.off = ''; st.top = st.cum; } st.reset = c.reset;
    if (!st.off && (st.top || 0) - (st.cum || 0) >= TOTAL_STOP) { st.off = 'loss limit'; await say(`🛑 WILD COIN SHORT is ${((st.top || 0) - st.cum).toFixed(1)}R under its best. No new trades. In testing its worst fall was 19 to 39R, so this can be bad luck or a rule that stopped working. Talk it over with Claude first.`); }
    if (st.off) { await stepDone(); return { ...out, off: st.off }; }
    if (String((await B.req('GET', '/fapi/v1/positionSide/dual')).dualSidePosition) === 'true') { await stepDone(); await once('dual', '⚠️ WILD COIN SHORT: Binance is in hedge mode, it needs one-way mode. No new trades.'); return { ...out, error: 'hedge mode' }; }
    const rest = new Set([...st.open.map(o => o.s), ...Object.keys(st.rest).filter(s => st.rest[s] > t)]); let free = CAP - st.open.length; if (free <= 0) { await stepDone(); return out; }
    const g = await (deps.gather || WS.gather)(big.l, t), fit = g.fit || WS.pick(g.x, g.w); if (!fit) { out.wait = 'too few coins could be read'; return out; }
    const acc = await B.req('GET', '/fapi/v2/account'), eq = Math.min(+acc.totalWalletBalance, +acc.totalMarginBalance); let avail = +acc.availableBalance; if (!(eq > 0)) throw new Error('balance not readable');
    const [pl] = await redis([['HGETALL', 'amv:p:' + email]]), pend = new Set(); for (let k = 0; k < (pl || []).length; k += 2) try { if (JSON.parse(pl[k + 1]).pending) pend.add(pl[k]); } catch (e) {}
    st.rest = Object.fromEntries(Object.entries(st.rest).filter(([, v]) => v > t)); await stepDone();                                         // saved before the first order: a crash can skip a trade, never double one
    pos = await allPos(B); const skipped = [], lines = []; let used = 0;
    for (const f of fit) { if (free <= 0) break; const s = f.sym, i = F[s]; if (rest.has(s)) continue; if (!i || !i.ok) continue; if (pos[s] || pend.has(s)) { skipped.push(`${nm(s)}: you already have a trade on it`); continue; }
      const px = +(await B.req('GET', '/fapi/v1/ticker/price', { symbol: s }, false)).price, R = Math.max(3 * g.a1[s] / g.k1[s][g.k1[s].length - 1][4], 0.006); if (!(px > 0) || !(R < 0.25)) continue;
      const room = 0.8 * eq - st.open.reduce((a, x) => a + (x.lv ? 0 : Math.max(x.q, x.big && x.mx || 0) * (x.e || x.aim) * x.R), 0) - used; let z = c.margin ? fixed(c.margin, c.lev, R, px, i, room) : size(eq, c.risk, R, px, i, c.small); if (!z.ok && c.margin) { skipped.push(`${nm(s)}: ${z.why}`); continue; } if (!z.ok) { skipped.push(`${nm(s)}: needs about $${Math.ceil(z.need)} in the account`); continue; } if (z.q * px / z.lev > avail * 0.95) { skipped.push(`${nm(s)}: not enough free margin`); continue; }
      const why = `${Math.round(100 * g.x[s] / (1 + g.x[s]))}% of accounts are long and it moves ${(g.w[s] * 100).toFixed(1)}% an hour`;
      if (plan) { lines.push(`🔴 Short ${nm(s)} at about ${px}: $${(z.q * px).toFixed(2)}, stop ${(R * 100).toFixed(1)}% above, risk $${(z.q * px * R).toFixed(2)}`); free--; used += z.q * px * R; continue; }
      const o = { s, t, at: now, R, aim: px, q: z.q, new: 1, tp: [], lv: 0, stop: px * (1 + R), why, lev: z.lev };
      let ours = false; try {
        if (!(await OWN.claim(redis, s, now))) { skipped.push(`${nm(s)}: the 15m bot is on it`); continue; } ours = true;                        // from here on the rest of the bot can't touch this coin
        if ((await posOf(B, s)) || (await B.req('GET', '/fapi/v1/openOrders', { symbol: s })).some(x => x.symbol === s && String(x.reduceOnly) !== 'true' && String(x.closePosition) !== 'true')) { await OWN.drop(redis, s); skipped.push(`${nm(s)}: there is already a trade on it`); continue; }
        await cancelAll(B, s); try { await B.req('POST', '/fapi/v1/marginType', { symbol: s, marginType: c.margin ? 'CROSSED' : 'ISOLATED' }); } catch (e) { if (!/4046|4168|Multi-Assets/i.test(e.message)) throw e; } if (!c.margin) await B.req('POST', '/fapi/v1/leverage', { symbol: s, leverage: z.lev });
        else { let set = 0, last = null; for (const v of [c.lev, ...LEVS.filter(x => x < c.lev)]) try { await B.req('POST', '/fapi/v1/leverage', { symbol: s, leverage: v }); set = v; break; } catch (e) { if (e.unknown) throw e; last = e; } // some coins allow less than 25x: the highest they take, same margin
          if (!set) throw last; if (set !== z.lev) { z = fixed(c.margin, set, R, px, i, room); if (!z.ok) throw new Error(z.why); o.q = z.q; o.lev = set; } }
        st.open.push(o); st.rest[s] = t + DAY; await save();
        try { await B.req('POST', '/fapi/v1/order', { symbol: s, side: 'SELL', type: 'MARKET', quantity: z.q.toFixed(i.dq), newClientOrderId: id('e', o) }); } catch (e) { if (!e.unknown) { st.open = st.open.filter(x => x !== o); delete st.rest[s]; await save(); throw e; } }
        free--; let P = null; for (let n = 0; n < 4 && !isShort(P); n++) { if (n) await nap(wait); try { P = await posOf(B, s); } catch (e) {} } if (!isShort(P)) continue; // no clear answer: looked at again next minute
        avail -= z.q * px / z.lev; await tend(B, o, P, i, now, c, say, save, wait); if (o.gone) { await save(); continue; } out.opened.push(s);
        await opened(o, say); await save();
      } catch (e) { if (ours && !st.open.includes(o)) await OWN.drop(redis, s).catch(() => {}); out.errors.push(s + ': ' + e.message); await say(`⚠️ WILD COIN SHORT · ${s}: ${e.message}`); }
    }
    if (plan) await say(['📋 WILD COIN SHORT, plan only, NOTHING ordered', '', ...(lines.length ? lines : ['No coin fits right now.']), ...skipped.map(x => '⏭️ ' + x), '', `Balance $${eq.toFixed(2)}, risk ${c.risk}% a trade.`].join('\n'));
    else if (skipped.length) await once('skip' + skipped.join(), '⏭️ WILD COIN SHORT skipped ' + skipped.join('; ') + '.');
    out.skipped = skipped; if (plan) out.plan = lines; return out;
  } finally { busy = false; if (lock) try { if ((await redis([['GET', 'wl:lock']]))[0] === tok) await redis([['DEL', 'wl:lock']]); } catch (e) {} }
}
async function report(redis) { // for the 15m scan JSON
  const [raw, l] = await redis([['GET', 'wl:state'], ['LRANGE', 'wl:log', '0', '-1']]), st = raw ? JSON.parse(raw) : {}, log = (l || []).map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean), sl = log.filter(x => x.slip !== null).map(x => x.slip);
  return { mode: mode() || 'off', risk: cfg().risk, open: (st.open || []).map(o => o.s), closed: log.length, won: log.filter(x => x.usd > 0).length, totalR: +log.reduce((a, x) => a + x.r, 0).toFixed(2), usd: +log.reduce((a, x) => a + x.usd, 0).toFixed(2), stopSlipPct: sl.length ? +(sl.reduce((a, x) => a + x, 0) / sl.length).toFixed(3) : null, worstSlipPct: sl.length ? Math.max(...sl) : null, off: st.off || '', last: log.slice(-5), note: 'real orders. R and $ after fees and funding. The test had +0.075R a trade and 0.02% slip' };
}
module.exports = { run, report, size, fixed, levels, cfg, mode, _reset: () => { busy = false; quiet = {}; info = null; } };
