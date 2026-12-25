// See REAL-PLAN.md. Reads the real Wild Coin Short trades and puts the backtest next to them. No orders, nothing is saved.
'use strict';
const fs = require('fs'), path = require('path'), BOT = process.env.BOT || '/opt/bot', M = 6e4, Q = 9e5, H = 36e5, H4 = 4 * H, DAY = 864e5, COST = 0.0014, START = Date.UTC(2026, 11, 24, 16), NEED = 20;
try { fs.readFileSync(path.join(BOT, '.env'), 'utf8').split('\n').forEach(l => { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) {}
const CS = require(path.join(BOT, 'lib/crowdshort.js')), { get, klines, atr } = require(path.join(BOT, 'lib/bigcandle.js')).h, A = require(path.join(BOT, 'api/auth.js')), { client } = require(path.join(BOT, 'lib/stopmove.js'));
const nap = ms => new Promise(r => setTimeout(r, ms)), sum = (l, f) => l.reduce((a, x) => a + f(x), 0), avg = (l, f) => l.length ? sum(l, f) / l.length : 0, sg = (v, d = 2) => (v >= 0 ? '+' : '') + v.toFixed(d), nm = s => s.replace(/USDT$/, ''), day = t => new Date(t + 3 * H).toISOString().slice(5, 16).replace('T', ' '), parse = x => { try { return JSON.parse(x); } catch (e) { return null; } };
const READ = new Set(['GET', 'LRANGE', 'SMEMBERS']), redis = c => { if (!c.every(x => READ.has(x[0]))) throw new Error('read only'); return A.redis(c); };
const HOW = { stop: 'stop', entry: 'TP1, rest at entry', tp1: 'TP2, rest at TP1', tp3: 'all targets', tp: 'all targets', time: '24 h up', close: 'closed on order', nostop: 'stop refused', hand: 'by hand or Binance' };

// too small to split: everything at TP2, the stop stays (same order inside a candle as follow(): stop first)
function followOne(p, bars, over) { const at = x => (1 - x / p.entry) / p.R; for (let j = 0; j < bars.length && j < 96; j++) { const b = bars[j], end = (g, how) => ({ gross: g, how, end: b[0] + Q, open: false }); if (at(b[2]) <= -1) return end(Math.min(-1, at(b[1])), 'stop'); if (at(b[3]) >= 2) return end(2, 'tp3'); if (j === 95 || (over && j === bars.length - 1)) return end(at(b[4]), 'time'); } return { open: true }; }
// the trade as the backtest makes it
async function test(s, t, one, now) {
  const [k, bars] = await Promise.all([klines(s, '1h', H, 0, t, 300), klines(s, '15m', Q, t, Math.min(now, t + DAY), 97)]); if (k.length < 49 || k[k.length - 1][0] + H !== t || !bars.length || bars[0][0] !== t) return null;
  const a = atr(k, 24), p = CS.plan(s, t, bars[0][1], a[a.length - 1]); if (!p) return null; const r = (one ? followOne : CS.follow)(p, bars, now > t + DAY + 2 * H); if (r.open) return { ...p, open: true };
  const f = sum(await get(`/fapi/v1/fundingRate?symbol=${encodeURIComponent(s)}&startTime=${t + M}&endTime=${r.end}&limit=100`), x => +x.fundingRate); return { ...p, how: r.how, end: r.end, r: r.gross - (COST - f) / p.R };
}
// what Binance really did, from the account's own fills. bnb = price of BNB, for fees paid in it
function real(o, fills, inc, bnb) {
  const a = o.at - 5000, b = o.end + 5000, l = fills.filter(x => +x.time >= a && +x.time <= b), S = l.filter(x => x.side === 'SELL'), B = l.filter(x => x.side === 'BUY'), n = x => x.price * x.qty, qs = sum(S, x => +x.qty), qb = sum(B, x => +x.qty); if (!qs || !qb) return null;
  const fee = sum(l, x => x.commission * (x.commissionAsset === 'BNB' ? bnb : 1)), fund = sum(inc.filter(x => x.symbol === o.s && x.incomeType === 'FUNDING_FEE' && +x.time >= a && +x.time <= b), x => x.income * (x.asset === 'BNB' ? bnb : 1)), e = sum(S, n) / qs, usd = sum(S, n) - sum(B, n) - fee + fund;
  return { e, usd, r: usd / (qs * e * o.R), fee: fee / sum(S, n), whole: Math.abs(qs - qb) < 1e-6 * qs, bnb: l.some(x => x.commissionAsset === 'BNB') };
}
function marks(T) {
  const st = T.filter(x => x.o.slip !== null && x.o.slip !== undefined), same = x => (x.o.how === 'tp' ? 'tp3' : x.o.how) === x.x.how;
  return [['entry worse than the test price', avg(T, x => (1 - x.y.e / x.x.entry) * 100), 0.10, '%', 1], ['stops filled worse than their price', avg(st, x => x.o.slip), 0.30, '%', 1, st.length ? '' : 'no stop hit yet'], ['fees, in and out', avg(T, x => x.y.fee) * 100, 0.14, '%', 1], ['ended the same way as the test', 100 * T.filter(same).length / Math.max(1, T.length), 80, '%', -1], ['result against the test, each trade', avg(T, x => x.y.r - x.x.r), -0.05, 'R', -1]].map(([n, v, lim, u, d, no]) => ({ n, v, lim, u, no, ok: !!no || (d > 0 ? v <= lim + 1e-9 : v >= lim - 1e-9), d }));
}
async function main(now = Date.now(), say = console.log, slow = 1200) {
  const [log, raw, amv, aut, pl, po] = await redis([['LRANGE', 'wl:log', '0', '-1'], ['GET', 'wl:state'], ['SMEMBERS', 'amv:on'], ['SMEMBERS', 'aut:on'], ['LRANGE', 'ws:log', '0', '-1'], ['GET', 'ws:open']]);
  const L = (log || []).map(parse).filter(Boolean), st = parse(raw) || {}, md = String(process.env.WILD_LIVE || '').trim().toLowerCase(), all = [...new Set([...(amv || []), ...(aut || [])])], who = (st.open && st.open.length && st.email) || process.env.WILD_LIVE_EMAIL || st.email || (all.length === 1 ? all[0] : '');
  say('REAL WILD COIN SHORT TRADES NEXT TO THE BACKTEST   ' + day(now) + ' Nairobi (reads only)\n');
  say(`Switch in .env: ${md === '1' ? 'ON, real orders' : md === 'plan' ? 'plan only, NO orders' : md === 'close' ? 'closing everything' : 'OFF, no orders'}${st.off ? '. PAUSED: ' + st.off : ''}`);
  const stp = +String(st.step || '').replace('p', ''); say(stp ? `Last look for coins: ${day(stp)}${now - stp > H4 + 40 * M && md === '1' ? '   !! that is too long ago, tell Claude' : ''}` : 'It has not looked for coins yet (it does so at 3, 7 and 11, day and night).');
  const key = who ? await A.loadKey(who) : null; let B = null; if (key) { const c = client(key, true); await c.sync(); B = { req: (p, q) => c.req('GET', p, q) }; } else say('!! The Binance account could not be found, only the bot\'s own log is used.');
  for (const o of st.open || []) { if (!B) { say(`Open now: ${nm(o.s)}`); continue; } const P = (await B.req('/fapi/v2/positionRisk', { symbol: o.s })).find(p => +p.positionAmt !== 0), r = await B.req('/fapi/v1/openAlgoOrders', { symbol: o.s }), S = (Array.isArray(r) ? r : r.orders || []).filter(x => x.symbol === o.s && /STOP/.test(String(x.orderType || x.type || '')) && !/TAKE_PROFIT/.test(String(x.orderType || x.type || '')));
    say(P ? `Open now: ${nm(o.s)}, entry ${o.e}, ${sg(+P.unRealizedProfit)} USDT, ${S.length ? 'stop is on Binance at ' + +(S[0].triggerPrice || S[0].stopPrice) : '!! NO STOP ON BINANCE, look at it now'}` : `Just closed, being counted: ${nm(o.s)}`);
    if (P) { const have = Math.abs(+P.positionAmt), cov = S.some(x => String(x.closePosition) === 'true') ? have : sum(S, x => +(x.quantity || x.origQty || 0)), m = +P.markPrice || +P.entryPrice, d = v => `${+v.toPrecision(6)} coins ($${(v * m).toFixed(2)})`;
      say(`  on Binance ${+P.positionAmt < 0 ? 'short' : 'LONG'} ${d(have)} from ${+(+P.entryPrice).toPrecision(6)}, price now ${+m.toPrecision(6)}\n  the bot sold ${d(o.q)}, the stop covers ${d(cov)}`);
      if (have > o.q * 1.0001) say(`  !! ${d(have - o.q)} MORE than the bot sold (by hand or another bot)`); if (cov < have * 0.999) say(`  !! ${d(have - cov)} HAVE NO STOP`); } }
  const T = [], odd = [];
  if (L.length && B) {
    const t0 = Math.min(...L.map(o => o.at)) - 6e4, inc = []; for (let a = t0; a < now; a += 7 * DAY) { let s = a; const e = Math.min(now, a + 7 * DAY - 1); for (;;) { const r = await B.req('/fapi/v1/income', { incomeType: 'FUNDING_FEE', startTime: s, endTime: e, limit: 1000 }); inc.push(...r); if (r.length < 1000) break; s = +r[r.length - 1].time + 1; } }
    let bnb = 0; for (const o of L) try { const f = await B.req('/fapi/v1/userTrades', { symbol: o.s, startTime: o.at - 5000, endTime: o.end + 5000, limit: 1000 }); if (!bnb && f.some(x => x.commissionAsset === 'BNB')) bnb = +(await get('/fapi/v1/ticker/price?symbol=BNBUSDT')).price;
      const y = real(o, f, inc, bnb), x = await test(o.s, o.t, o.of === 1, now); if (o.big) odd.push(`${nm(o.s)} ${day(o.t)}: coins were added by hand, left out`); else if (!y) odd.push(`${nm(o.s)} ${day(o.t)}: no fills found on Binance`); else if (!x) odd.push(`${nm(o.s)} ${day(o.t)}: candles missing`); else if (x.open) odd.push(`${nm(o.s)} ${day(o.t)}: real ${sg(y.r)}R, the test trade is still open`); else T.push({ o, x, y });
      if (o.big) { await nap(slow); continue; }
      if (y && !y.whole) odd.push(`${nm(o.s)} ${day(o.t)}: sold and bought back amounts differ, a hand trade on this coin?`); if (y && Math.abs(y.usd - o.usd) > Math.max(0.01, Math.abs(o.usd) * 0.02)) odd.push(`${nm(o.s)} ${day(o.t)}: counted here ${sg(y.usd)} USDT, by the bot ${sg(o.usd)} USDT`); if (x && !x.open && Math.abs(x.R / o.R - 1) > 0.02) odd.push(`${nm(o.s)} ${day(o.t)}: stop distance real ${(o.R * 100).toFixed(2)}%, test ${(x.R * 100).toFixed(2)}%`); await nap(slow); }
    catch (e) { odd.push(`${nm(o.s)} ${day(o.t)}: could not be read (${e.message})`); }
  }
  say(`\nFinished real trades: ${L.length}${L.length ? `, ${L.filter(o => o.usd > 0).length} won, ${sg(sum(L, o => o.usd))} USDT, ${sg(sum(L, o => o.r))}R after all fees` : ''}`);
  for (const { o, x, y } of T) say(`\n${nm(o.s)}  ${day(o.t)}   real ${sg(y.r)}R (${sg(y.usd)} USDT)  |  test ${sg(x.r)}R\n  entry ${+y.e.toPrecision(6)} | ${x.entry}  (${sg((y.e / x.entry - 1) * 100)}%)\n  end   ${HOW[o.how] || o.how} | ${HOW[x.how]}${o.slip === null || o.slip === undefined ? '' : `  (stop slip ${sg(o.slip)}%)`}`);
  if (odd.length) say('\nLook at these:\n' + odd.map(x => '  ' + x).join('\n'));
  const mine = new Set(L.concat(st.open || []).map(o => o.s + o.t)), first = Math.min(START, ...L.map(o => o.t)), paper = (pl || []).map(parse).filter(Boolean).filter(x => x.t >= first), miss = paper.filter(x => !mine.has(x.sym + x.t)), mo = (parse(po) || []).filter(x => x.t >= first && !mine.has(x.sym + x.t));
  say(`\nOnly in the paper test since the start: ${miss.length} finished (${sg(sum(miss, x => x.r))}R), ${mo.length} open${miss.length + mo.length ? ': ' + [...miss, ...mo].slice(-8).map(x => nm(x.sym) + ' ' + day(x.t).slice(0, 8)).join(', ') : ''}`); if (miss.length + mo.length) say('  (normal reasons: 15m bot or you were on that coin, position too small, no free place)');
  if (T.length) { const K = marks(T), n = T.length, enough = n >= NEED; say(`\nTRADES AS PLANNED? ${n} of ${NEED} trades needed`); for (const k of K) say(`  ${k.ok ? 'ok ' : 'NO '} ${k.n}: ${k.no || (k.u === 'R' ? sg(k.v, 3) : k.v.toFixed(k.lim === 80 ? 0 : 3)) + k.u}  (${k.d > 0 ? 'at most' : 'at least'} ${k.lim}${k.u})`);
    say(enough ? (K.every(k => k.ok) ? '=> PASS: real trading works as tested.' : '=> NOT PASSED: talk it over with Claude before anything is made bigger.') : '=> Too early to judge.');
    const m = avg(T, x => x.y.r), sd = Math.sqrt(sum(T, x => (x.y.r - m) ** 2) / Math.max(1, n - 1)); if (n > 4) say(`\nAverage real trade ${sg(m, 3)}R; with this few trades the true value can be anywhere from ${sg(m - 2 * sd / Math.sqrt(n))} to ${sg(m + 2 * sd / Math.sqrt(n))}R.\nExpected +0.03 to +0.04R. Whether the edge is real takes several hundred trades.`); return { T, K, odd, miss }; }
  say('\nNothing to compare yet. Run this again after the first trade has closed.'); return { T, odd, miss };
}
module.exports = { main, real, test, followOne, marks };
if (require.main === module) main().then(() => process.exit(0)).catch(e => { console.log('stopped: ' + (e.message || e)); process.exit(1); });
