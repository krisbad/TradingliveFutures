// BIG CANDLE WITH REAL ORDERS (Dec 24, owner: "Yes build the Big Candle live version, switched off"). OFF unless BIG_LIVE is set in the VPS .env
// (plan / 1 / close, see lib/livetrade.js, which does the trading). It BUYS, to steady Wild Coin Short: they lose in different weeks (link -0.28).
// Same rule as the paper test (lib/bigcandle.js): every 4 hours, 40 biggest coins, buy a 4h candle with a green body over 2 ATR on a coin in the lowest quarter by accounts
// long, fewest longs first. Stop 3 hourly ATR. Risk BIG_LIVE_RISK 0.5% (at most 1): half of Wild Coin Short, as tested. Account: BIG_LIVE_EMAIL, WILD_LIVE_EMAIL or the only one with the bot on.
// Backtest (scripts/crowd/wild/RESULT16.txt): a weak lead by itself, best of 1,108 versions, about 0 in 2022 and 2026.
'use strict';
const BC = require('./bigcandle.js'), H4 = 144e5, H = 36e5, LOW = 0.25;
async function find(l, t, redis, deps = {}) {
  if (deps.find) return deps.find(l, t); const pl = await BC.crowdAt(redis, t); if (!pl || Object.keys(pl).length < 20) return null;
  const low = Object.keys(pl).filter(s => pl[s] <= LOW).sort((a, b) => pl[a] - pl[b]), out = [];
  for (let i = 0; i < low.length; i += 4) out.push(...await Promise.all(low.slice(i, i + 4).map(async s => {
    const [k4, k1] = await Promise.all([BC.h.klines(s, '4h', H4, 0, t, 300), BC.h.klines(s, '1h', H, 0, t, 300)]), g = BC.signal(k4, k1, t); if (!g) return null;
    return { sym: s, R: Math.max(3 * g.atr / k1[k1.length - 1][4], 0.006), why: `the last 4h candle was green and ${g.body.toFixed(1)} times its normal size, and few accounts are long (place ${low.indexOf(s) + 1} of ${Object.keys(pl).length}, fewest first)` }; })));
  return out.filter(Boolean);
}
module.exports = require('./livetrade.js').make({ who: 'b', name: 'BIG CANDLE', icon: '🕯', env: 'BIG_LIVE', key: 'bl', d: 1, risk: 0.5, maxRisk: 1, falls: 'about 20R', email: () => process.env.BIG_LIVE_EMAIL || process.env.WILD_LIVE_EMAIL, find, note: 'The test had +0.08R a trade' });
