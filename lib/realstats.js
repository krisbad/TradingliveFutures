// REAL RESULTS for the app's Signals page (Dec 23). Reads the bot's journal (Redis 'jr'/'jrz': every alert that was really posted to Telegram, with the result
// posted later), so nothing here is a replay. R after costs. Until Dec 23 the card showed "0 trades, 0.0R, losing" for ever: it read a count as if it were results.
'use strict';
const FEE = 0.14, DAY = 864e5, WINDOW = 14 * DAY;
const net = t => { const sd = Math.abs(t.entry - t.stop) / t.entry * 100; return t.closed && Number.isFinite(t.r) && sd > 0 ? t.r - FEE / sd : null; };
const pack = l => { const v = l.map(net), n = v.length, s = v.reduce((a, b) => a + b, 0); return { closed: n, wins: v.filter(x => x > 0).length, winRate: n ? Math.round(v.filter(x => x > 0).length / n * 100) : null, totalR: +s.toFixed(1), avgR: n ? +(s / n).toFixed(2) : null }; };
const alertOnly = t => !!(t.fl && Array.isArray(t.fl.on) && t.fl.on.some(f => /not auto-traded/.test(f)));
function real(trades, now = Date.now()) {
  const T = trades.filter(t => t && t.sym && t.entry > 0 && t.stop > 0).map(t => ({ ...t, at: t.posted || t.t })).sort((a, b) => a.at - b.at), out = { byTf: {}, recent: [] };
  for (const iv of ['15m', '30m', '1h']) { const all = T.filter(t => t.iv === iv && t.at >= now - WINDOW); if (!all.length) continue; const done = all.filter(t => net(t) !== null).sort((a, b) => a.closed - b.closed); let s = 0;
    out.byTf[iv] = { since: all[0].at, days: Math.max(1, Math.round((now - all[0].at) / DAY)), ...pack(done), LONG: pack(done.filter(t => t.side === 'LONG')), SHORT: pack(done.filter(t => t.side === 'SHORT')), today: pack(done.filter(t => Math.floor(t.closed / DAY) === Math.floor(now / DAY))),
      open: all.filter(t => !t.closed && t.at >= now - 5 * DAY).length, curve: done.map(t => +(s += net(t)).toFixed(2)) }; }
  out.recent = T.slice(-12).reverse().map(t => ({ sym: t.sym, side: t.side, iv: t.iv, at: t.at, t: t.t, entry: t.entry, stop: t.stop, tp1: t.tp1, tp2: t.tp2, tp3: t.tp3, status: t.status, r: t.closed ? +net(t).toFixed(2) : null, tp: t.tp || 0, only: alertOnly(t) }));
  return out;
}
let memo = null, at = 0;
async function load(redis) { // kept 1 min, so open pages don't use up the Redis quota
  if (memo && Date.now() - at < 6e4) return memo;
  const ks = (await redis([['ZREVRANGE', 'jrz', '0', '399']]))[0] || [], v = ks.length ? (await redis([['HMGET', 'jr', ...ks]]))[0] || [] : [];
  memo = real(v.map(x => { try { return JSON.parse(x); } catch (e) { return null; } })); at = Date.now(); return memo;
}
module.exports = { real, load, net };
