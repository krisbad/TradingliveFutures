// RISK PAPER TEST (Dec 22, owner): the live account risks 2.5% of the balance per trade (5% until Dec 22 night); the same trades are followed on paper at 1%.
// PAPER ONLY: reads the bot's journal (Redis 'jr'/'jrz'), places and changes nothing. Both sides start at 100% on START and take the same posted 15m
// alerts: one trade per coin per UTC day, the reinforced stake, no new trade after a 20% loss in a day, fees from FEE_PCT.
// Not the real account: missed or late fills, the wider swing stop and hand trades are not in here.
'use strict';
const START = Date.parse(process.env.RISK_PAPER_FROM || '2026-12-22T14:00:00Z'), PCTS = [2.5, 1], DAY = 864e5, FEE = 0.14, DAY_LOSS = 20, DS_R = require('./autotrade.js').DAY_STOP_R, DS_FROM = Date.UTC(2026, 11, 22, 20, 15); // the live -2R day stop, from when it went live
function simulate(trades, pct, iv = '15m', from = START) {
  const T = trades.filter(t => t && t.iv === iv && !t.late && !(t.fl && Array.isArray(t.fl.on) && t.fl.on.some(f => /not auto-traded/.test(f))) && (t.posted || t.t) >= from).map(t => ({ ...t, at: t.posted || t.t })).sort((a, b) => a.at - b.at), day = d => Math.floor(d / DAY);
  let bal = 100, top = 100, drop = 0, closed = 0, open = 0, sumR = 0, d0 = null, dBal = 100, dR = 0; const run = [], coins = new Set();
  const settle = until => { run.sort((a, b) => a.closed - b.closed); while (run.length && run[0].closed <= until) { const t = run.shift(), k = day(t.closed); if (k !== d0) { d0 = k; dBal = bal; dR = 0; } dR += t.net; bal += t.risk * t.net; closed++; sumR += t.net; top = Math.max(top, bal); drop = Math.max(drop, (1 - bal / top) * 100); } };
  for (const t of T) {
    settle(t.at); const k = day(t.at), c = t.sym + k; if (k !== d0) { d0 = k; dBal = bal; dR = 0; }
    if (coins.has(c) || (DS_R > 0 && t.at >= DS_FROM && dR <= -DS_R) || bal <= dBal * (1 - DAY_LOSS / 100)) continue; coins.add(c);
    const sd = Math.abs(t.entry - t.stop) / t.entry * 100, st = t.fl && +t.fl.stake > 0 ? Math.max(0.5, Math.min(1.5, +t.fl.stake)) : 1, lh = t.fl && +t.fl.lh > 0 && +t.fl.lh < 1 ? +t.fl.lh : 1; // 15m longs at half stake
    if (!(t.closed && Number.isFinite(t.r) && sd > 0)) { open++; continue; }
    run.push({ closed: Math.max(t.closed, t.at), risk: bal * pct * st / 100, net: require('./realr.js').net(t, FEE) * lh });
  }
  settle(Infinity); return { pct, growth: +(bal - 100).toFixed(1), drop: +drop.toFixed(1), closed, open, sumR: +sumR.toFixed(1) };
}
function compare(trades, iv, from) { const [live, paper] = PCTS.map(p => simulate(trades, p, iv, from)); return { from: new Date(from || START).toISOString().slice(0, 10), live, paper }; }
const sg = v => (v >= 0 ? '+' : '') + v + '%';
function line(c) { return c.live.closed ? `Risk test since ${c.from}, ${c.live.closed} closed 15m alerts: 2.5% ${sg(c.live.growth)} (worst fall ${c.live.drop}%) · 1% paper ${sg(c.paper.growth)} (worst fall ${c.paper.drop}%)` : `Risk test 2.5% against 1% paper: no closed 15m alert yet since ${c.from}`; }
let memo = null, memoAt = 0;
async function load(redis) { // kept 5 min, so an open journal page doesn't use up the Redis quota
  if (memo && Date.now() - memoAt < 3e5) return memo;
  const ks = (await redis([['ZREVRANGE', 'jrz', '0', '399']]))[0] || [], v = ks.length ? (await redis([['HMGET', 'jr', ...ks]]))[0] || [] : [];
  const T = v.map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean), c = compare(T); c.text = line(c) + (T.length >= 400 && Math.min(...T.map(t => t.posted || t.t)) > START ? ' (last 400 alerts only)' : '');
  memo = c; memoAt = Date.now(); return c;
}
module.exports = { simulate, compare, line, load, START };
