// Stop guard: moves the stop of your Binance trades the same way the bot measures its results.
//   TP1 filled -> stop to the entry price (breakeven)      TP2 filled -> stop to TP1 (profit locked)
// It only ever moves the stop (or closes the rest when the new stop would already be hit). It never opens a trade.
// Runs on the server with the key saved (encrypted) in the account, so it also works while the phone is off:
//   - after every scheduled scan (scan.js calls runAll at the end of a keyed run)
//   - GET /api/guard?key=CRON_SECRET (point an extra 1-minute scheduler here for faster reactions)
//   - every ~20 s from the chart page while it is open (POST /api/auth {action:'guardnow'})
// Redis keys:
//   guard:users          set of emails that switched the guard on
//   gtr:<email>          hash  sym -> JSON trade record { sym, side, qty, maxAmt, stop, tps, stage, at }
//   glog:<email>         list  last 30 guard events (newest first), shown in the Positions window
const crypto = require('crypto');
const auth = require('./auth.js');

const R_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const R_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const BASE = 'https://fapi.binance.com'; // live only
async function redis(cmds) {
  const r = await fetch(R_URL + '/pipeline', { method: 'POST', headers: { Authorization: 'Bearer ' + R_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds) });
  if (!r.ok) throw new Error('redis HTTP ' + r.status);
  return (await r.json()).map(x => x.result);
}

function client(k) {
  let off = 0;
  async function req(method, path, params = {}, signed = true) {
    const p = Object.assign({}, params);
    if (signed) { p.timestamp = Date.now() + off; p.recvWindow = 10000; }
    let qs = Object.keys(p).map(x => x + '=' + encodeURIComponent(p[x])).join('&');
    if (signed) qs += '&signature=' + crypto.createHmac('sha256', k.secret).update(qs).digest('hex');
    const r = await fetch(BASE + path + '?' + qs, { method, headers: signed ? { 'X-MBX-APIKEY': k.key } : {} });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error((j.msg || ('HTTP ' + r.status)) + (j.code ? ' (' + j.code + ')' : '')); e.code = j.code; throw e; }
    return j;
  }
  return { req, async sync() { try { const t = await req('GET', '/fapi/v1/time', {}, false); off = t.serverTime - Date.now(); } catch (e) {} } };
}

const tickCache = {};
async function tickOf(c, sym) {
  if (tickCache[sym]) return tickCache[sym];
  const ex = await c.req('GET', '/fapi/v1/exchangeInfo', {}, false);
  ex.symbols.forEach(s => { const f = s.filters.find(x => x.filterType === 'PRICE_FILTER'); if (f) tickCache[s.symbol] = f.tickSize; });
  return tickCache[sym] || '0.0001';
}
const dec = s => { const t = String(s).replace(/0+$/, ''); return t.includes('.') ? t.split('.')[1].length : 0; };
const roundTick = (v, tick) => (Math.round(v / +tick) * +tick).toFixed(dec(tick));
const typeOf = o => String(o.orderType || o.type || '');
const isStop = o => /STOP/.test(typeOf(o)) && !/TAKE/.test(typeOf(o));

async function log(email, text) {
  try { await redis([['LPUSH', 'glog:' + email, JSON.stringify({ t: Date.now(), text })], ['LTRIM', 'glog:' + email, '0', '29']]); } catch (e) {}
}

// move the stop of one position to `price`; when Binance says it would trigger at once, the rest is closed at market
async function moveStop(c, P, rec, price, why, email) {
  const sym = rec.sym, long = rec.side === 'LONG', exit = long ? 'SELL' : 'BUY', tick = await tickOf(c, sym);
  let algos = [];
  try { algos = await c.req('GET', '/fapi/v1/openAlgoOrders', { symbol: sym }); if (!Array.isArray(algos)) algos = algos.orders || []; } catch (e) {}
  const old = algos.filter(o => o.symbol === sym && isStop(o));
  const place = () => c.req('POST', '/fapi/v1/algoOrder', { algoType: 'CONDITIONAL', symbol: sym, side: exit, type: 'STOP_MARKET', workingType: 'MARK_PRICE', triggerPrice: roundTick(price, tick), closePosition: 'true' });
  const cancelOld = async () => { for (const o of old) { try { await c.req('DELETE', '/fapi/v1/algoOrder', { symbol: sym, algoId: o.algoId }); } catch (e) {} } };
  const closeRest = async () => {
    await c.req('POST', '/fapi/v1/order', { symbol: sym, side: exit, type: 'MARKET', quantity: Math.abs(+P.positionAmt), reduceOnly: 'true' });
    try { await c.req('DELETE', '/fapi/v1/algoOpenOrders', { symbol: sym }); } catch (e) {}
  };
  try { await place(); await cancelOld(); }
  catch (e) {
    if (e.code === -2021) { await closeRest(); await log(email, `${sym}: ${why}, but price was already past ${roundTick(price, tick)}, so the rest was closed at market.`); return 'closed'; }
    // maybe Binance allows only one close-position stop: swap them, and put the old one back if the new one still fails
    await cancelOld();
    try { await place(); }
    catch (e2) {
      if (e2.code === -2021) { await closeRest(); await log(email, `${sym}: ${why}, price already past the new stop, rest closed at market.`); return 'closed'; }
      try { if (old[0]) await c.req('POST', '/fapi/v1/algoOrder', { algoType: 'CONDITIONAL', symbol: sym, side: exit, type: 'STOP_MARKET', workingType: 'MARK_PRICE', triggerPrice: old[0].triggerPrice, closePosition: 'true' }); } catch (e3) {}
      await log(email, `${sym}: could not move the stop (${e2.message}). The old stop is kept.`);
      return 'error';
    }
  }
  await log(email, `🛡 ${sym}: ${why}, stop moved to ${roundTick(price, tick)}.`);
  return 'moved';
}

// one user: check each tracked trade
async function runUser(email) {
  const [blob, recs] = await redis([['GET', 'bkey:' + email], ['HGETALL', 'gtr:' + email]]);
  if (!blob || !Array.isArray(recs) || !recs.length) return { email, trades: 0 };
  let k; try { k = auth.openKey(email, blob); } catch (e) { return { email, error: 'key' }; }
  const c = client(k); await c.sync();
  const out = { trades: recs.length / 2, moved: 0, errors: [] };
  let all;
  try { all = await c.req('GET', '/fapi/v2/positionRisk'); } catch (e) { await log(email, 'Stop guard could not reach Binance: ' + e.message); out.errors.push(e.message); return out; }
  for (let i = 0; i < recs.length; i += 2) {
    const sym = recs[i]; let rec; try { rec = JSON.parse(recs[i + 1]); } catch (e) { continue; }
    try {
      const P = all.find(p => p.symbol === sym && +p.positionAmt !== 0);
      let entries = [];
      try { entries = (await c.req('GET', '/fapi/v1/openOrders', { symbol: sym })).filter(o => !o.reduceOnly && !o.closePosition && o.type === 'LIMIT'); } catch (e) {}
      if (!P) {
        if (entries.length && Date.now() - rec.at < 3 * 864e5) continue; // limit entry still waiting
        try { await c.req('DELETE', '/fapi/v1/algoOpenOrders', { symbol: sym }); } catch (e) {} // left-over TP/stop orders of a finished trade
        await redis([['HDEL', 'gtr:' + email, sym]]);
        await log(email, `${sym}: trade finished, no longer watched.`);
        continue;
      }
      const amt = Math.abs(+P.positionAmt);
      if (entries.length) { rec.maxAmt = Math.max(rec.maxAmt || 0, amt); await redis([['HSET', 'gtr:' + email, sym, JSON.stringify(rec)]]); continue; } // still filling
      const full = Math.max(rec.maxAmt || 0, amt, rec.qty || 0), left = amt / full;
      if (amt > (rec.maxAmt || 0)) rec.maxAmt = amt;
      const stage = rec.tps.length >= 3 ? (left <= 0.4 ? 2 : left <= 0.75 ? 1 : 0) : (rec.tps.length === 2 && left <= 0.75 ? 1 : 0);
      if (stage > (rec.stage || 0)) {
        const target = stage === 1 ? +P.entryPrice : rec.tps[0];
        const r = await moveStop(c, P, rec, target, stage === 1 ? 'TP1 filled' : 'TP2 filled', email);
        if (r === 'moved' || r === 'closed') { rec.stage = stage; out.moved++; } else out.errors.push(sym);
      }
      await redis([['HSET', 'gtr:' + email, sym, JSON.stringify(rec)]]);
    } catch (e) { out.errors.push(sym + ': ' + e.message); }
  }
  return out;
}

async function runAll(maxMs = 20000) {
  if (!R_URL || !R_TOKEN) return { users: 0 };
  const t0 = Date.now(), [users] = await redis([['SMEMBERS', 'guard:users']]), res = [];
  for (const u of users || []) { if (Date.now() - t0 > maxMs) break; try { res.push(await runUser(u)); } catch (e) { res.push({ error: e.message }); } }
  return { users: (users || []).length, ran: res.length, moved: res.reduce((a, r) => a + (r.moved || 0), 0) };
}

module.exports = { runAll, runUser, redis };
