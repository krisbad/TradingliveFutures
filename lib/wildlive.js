// WILD COIN SHORT WITH REAL ORDERS (Dec 24, owner). OFF unless WILD_LIVE is set in the VPS .env (plan / 1 / close, see lib/livetrade.js, which does the trading).
// Same rule as the paper test (lib/wildshort.js gather + pick): every 4 hours, 40 biggest coins, short the top fifth by accounts long in the top quarter by hourly
// movement, most longs first. Stop 3 hourly ATR. Risk WILD_LIVE_RISK 1% (at most 2).
// Small balance (Dec 24): positions under Binance's $5 minimum are raised to it when the stop costs at most WILD_LIVE_SMALL 5% of the balance (0 = off). Account: WILD_LIVE_EMAIL or the only one with the bot on.
// Backtest 2022 | 23 | 24 | 25 | Nov 26: +52 | +16 | +7 | +38 | +29R, 1,901 trades, worst fall 19R, the same on the owner's VPS. The rule was made on those years.
'use strict';
const WS = require('./wildshort.js');
async function find(l, t, redis, deps = {}) {
  const g = await (deps.gather || WS.gather)(l, t), fit = g.fit || WS.pick(g.x, g.w); if (!fit) return null;
  return fit.map(({ sym: s }) => ({ sym: s, R: Math.max(3 * g.a1[s] / g.k1[s][g.k1[s].length - 1][4], 0.006), why: `${Math.round(100 * g.x[s] / (1 + g.x[s]))}% of accounts are long and it moves ${(g.w[s] * 100).toFixed(1)}% an hour` }));
}
module.exports = require('./livetrade.js').make({ who: 'w', name: 'WILD COIN SHORT', icon: '⚡', env: 'WILD_LIVE', key: 'wl', d: -1, risk: 1, maxRisk: 2, small: 5, margin: 2, lev: 25, falls: '19 to 39R', email: () => process.env.WILD_LIVE_EMAIL, find, note: 'The test had +0.075R a trade and 0.02% slip' });
