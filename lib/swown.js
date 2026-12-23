// COINS HELD BY THE WEEKLY STRONG-WEAK BASKET (Dec 23), lib/swlive.js. They have no stop and no take-profits on purpose (take-profits turned the strategy into a
// loss in the test), so the stop-mover, take-over, order cleanup, BTC lock and auto-trade must never touch them. guard() sits in the one Binance client they all
// use (lib/stopmove.js client): those coins are left out of its position and order lists, and any order on them is refused.
// Redis hash swl:own = symbol -> 1. Read at most every 20 s; if it can't be read and was never read, the call fails: better no run than a wrong one.
'use strict';
const KEY = 'swl:own'; let own = null, at = 0;
async function load(force) {
  if (own && !force && Date.now() - at < 20000) return own;
  const { UPSTASH_REDIS_REST_URL: a, KV_REST_API_URL: b, UPSTASH_REDIS_REST_TOKEN: c, KV_REST_API_TOKEN: d } = process.env, url = a || b, tok = c || d;
  if (!url || !tok) return own || (own = new Set());
  try {
    const r = await fetch(url + '/pipeline', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify([['HKEYS', KEY]]), signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('redis HTTP ' + r.status); const l = (await r.json())[0]; if (!l || l.error || !Array.isArray(l.result)) throw new Error('unreadable'); own = new Set(l.result); at = Date.now();
  } catch (e) { if (!own) throw new Error('weekly basket coins could not be read (' + e.message + ')'); }
  return own;
}
async function add(redis, sym) { await load(); await redis([['HSET', KEY, sym, '1']]); own.add(sym); }     // before the first order on a coin
async function drop(redis, sym) { await load(); await redis([['HDEL', KEY, sym]]); own.delete(sym); }       // only when Binance shows no position left
const HIDE = new Set(['/fapi/v2/positionRisk', '/fapi/v1/openAlgoOrders', '/fapi/v1/openOrders']);
const guard = req => async (method, path, params = {}, signed = true) => {
  if (signed && method !== 'GET' && params.symbol && (await load()).has(params.symbol)) throw new Error(`${params.symbol} belongs to the weekly basket, left alone`);
  const r = await req(method, path, params, signed); if (method !== 'GET' || !HIDE.has(path)) return r;
  const o = await load(); if (!o.size) return r; const f = l => l.filter(x => !o.has(x.symbol));
  return Array.isArray(r) ? f(r) : r && Array.isArray(r.orders) ? Object.assign({}, r, { orders: f(r.orders) }) : r;
};
module.exports = { guard, load, add, drop, KEY, _reset: () => { own = null; at = 0; } };
