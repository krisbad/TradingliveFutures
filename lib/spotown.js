// KEEPS THE LIVE SPOT LISTING SHORT (Dec 24, lib/spotlive.js) APART FROM EVERYTHING ELSE. Owner: "each and every new feature that we install should not interfere with
// previously installed features such as Wild Coin Short". Same way of working as lib/wildown.js, but with its OWN list, so that Wild Coin Short and its list are not touched:
// - guard(): the 15m bot, stop-mover, take-over, order cleanup and BTC lock can't see, order on or count its coins.
// - holdAll(): the 15m bot takes a coin only if neither Wild Coin Short nor this one has it.
// - busy(): this one never takes a coin of Wild Coin Short, and after its trade never cancels orders on a coin Wild Coin Short has taken since.
// Wild Coin Short leaves its coins alone by itself: it sees the position on Binance and skips a coin that already has a trade.
// Redis: spl:own, spl:win.
'use strict';
const NAME = { s: 'Spot Listing Short' }, KEY = 'spl:own', WIN = 'spl:win', held = new Map(), fresh = new Map(), gone = new Map(); let own = null, win = [], at = 0;
async function load(force) {
  if (own && !force && Date.now() - at < 20000) return own;
  const { UPSTASH_REDIS_REST_URL: a, KV_REST_API_URL: b, UPSTASH_REDIS_REST_TOKEN: c, KV_REST_API_TOKEN: d } = process.env, url = a || b, tok = c || d;
  if (!url || !tok) return own || (own = new Map());
  try {
    const r = await fetch(url + '/pipeline', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify([['HGETALL', KEY], ['LRANGE', WIN, '0', '59']]), signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('redis HTTP ' + r.status); const [l, w] = await r.json(); if (!l || l.error || !Array.isArray(l.result) || !w || w.error || !Array.isArray(w.result)) throw new Error('unreadable');
    const m = new Map(); for (let i = 0; i < l.result.length; i += 2) { const [a, w] = String(l.result[i + 1]).split(':'); m.set(l.result[i], { a: +a || 0, w: w || 's' }); }; const old = Date.now() - 60000;
    for (const [s, t] of fresh) if (t.n < old) fresh.delete(s); else m.set(s, { a: t.a, w: t.w }); for (const [s, t] of gone) if (t < old) gone.delete(s); else if (!fresh.has(s)) m.delete(s); // changed here while this read was on its way
    own = m; win = w.result.map(x => JSON.parse(x)); at = Date.now();
  } catch (e) { if (!own) throw new Error('the coins of Spot Listing Short could not be read (' + e.message + ')'); }
  return own;
}
// takes a coin before its first order. false = the 15m bot is placing a trade on it right now
async function claim(redis, sym, a, w = 's') { await load(); if (held.get(sym) || (own.has(sym) && own.get(sym).w !== w)) return false; fresh.set(sym, { n: Date.now(), a, w }); gone.delete(sym); own.set(sym, { a, w }); try { await redis([['HSET', KEY, sym, a + (w === 's' ? '' : ':' + w)]]); } catch (e) { fresh.delete(sym); own.delete(sym); throw e; } return true; }
// only when the trade is over and its orders are gone. b = end of the trade, left out if nothing was traded
async function drop(redis, sym, b) { await load(); const a = (own.get(sym) || {}).a, w = b ? { s: sym, a, b } : null; await redis([...(w ? [['LPUSH', WIN, JSON.stringify(w)], ['LTRIM', WIN, '0', '59']] : []), ['HDEL', KEY, sym]]); if (w) win = [w, ...win]; fresh.delete(sym); gone.set(sym, Date.now()); own.delete(sym); }
// the 15m bot while it places a trade. null = it has the coin, else a function that lets go
async function hold(sym) { const o = await load(); if (o.has(sym)) return null; held.set(sym, (held.get(sym) || 0) + 1); let on = true; return () => { if (!on) return; on = false; const n = held.get(sym) - 1; if (n > 0) held.set(sym, n); else held.delete(sym); }; }
const HIDE = new Set(['/fapi/v2/positionRisk', '/fapi/v1/openAlgoOrders', '/fapi/v1/openOrders']), PAST = new Set(['/fapi/v1/income', '/fapi/v1/userTrades']);
const mine = x => { const t = +x.time, a = (own.get(x.symbol) || {}).a; return (a !== undefined && t >= a - 5000) || win.some(w => w.s === x.symbol && t >= w.a - 5000 && t <= w.b + 30000); };
const guard = req => async (method, path, params = {}, signed = true) => {
  if (signed && method !== 'GET' && params.symbol && (await load()).has(params.symbol)) throw new Error(`${params.symbol} belongs to ${NAME[own.get(params.symbol).w]}, left alone`);
  if (method === 'GET' && PAST.has(path)) { await load(); if (!own.size && !win.length) return req(method, path, params, signed);
    const some = path === '/fapi/v1/userTrades' && params.limit < 500 && (own.has(params.symbol) || win.some(w => w.s === params.symbol)), r = await req(method, path, some ? { ...params, limit: 1000 } : params, signed); return Array.isArray(r) ? (some ? r.filter(x => !mine(x)).slice(0, params.limit) : r.filter(x => !mine(x))) : r; }
  const r = await req(method, path, params, signed); if (method !== 'GET' || !HIDE.has(path)) return r;
  const o = await load(); if (!o.size) return r; const f = l => l.filter(x => !o.has(x.symbol));
  return Array.isArray(r) ? f(r) : r && Array.isArray(r.orders) ? Object.assign({}, r, { orders: f(r.orders) }) : r;
};
const of = w => [...(own || [])].filter(x => x[1].w === w).map(x => x[0]);
const busy = async s => (await require('./wildown.js').load()).has(s);
const holdAll = async s => { const a = await require('./wildown.js').hold(s); if (!a) return null; let b = null; try { b = await hold(s); } finally { if (!b) a(); } return b && (() => { a(); b(); }); };
module.exports = { busy, holdAll, guard, load, of, claim, drop, hold, KEY, _reset: () => { own = null; at = 0; win = []; held.clear(); fresh.clear(); gone.clear(); } };
