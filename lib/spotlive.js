// SPOT LISTING SHORT WITH REAL ORDERS (Dec 24, owner: "Should be auto trade on that one, so that when it happens I don't miss it"). OFF unless SPOT_LIVE is set in the
// VPS .env (plan / 1 / close, see lib/livetrade.js, which does the trading). It follows the paper test (lib/spotshort.js, must be on): a paper trade of this quarter hour in
// sp:open = short the same future now, same stop distance, thirds at 1/2/3R, closed after 24 h. Looks every minute, 30 s to 14 min after the quarter hour.
// Risk SPOT_LIVE_RISK 1% (at most 1). Small balance: the smallest position Binance takes, if its stop costs at most SPOT_LIVE_SMALL 5% of the balance. The stop is usually 17% away, so
// $12 fits 13 of 72 listings, $20 40, $40 69. Pause: 8R under its best (worst fall in the test 5R). Account: SPOT_LIVE_EMAIL, WILD_LIVE_EMAIL or the only one with the bot on.
// NEVER in the way of the bots that were there before (owner): own files, own list of coins (lib/spotown.js), runs after them, leaves half of the balance free for them.
// Backtest 2023 - Dec 2026: 72 trades +18.3R, t 2.4, best of 6 versions seen afterwards; the owner's VPS test said NOT DECIDED (2 fresh listings). Not proven.
'use strict';
const Q = 9e5, open = async (redis, t) => { try { return (JSON.parse((await redis([['GET', 'sp:open']]))[0] || '[]') || []).filter(p => p.t === t); } catch (e) { return []; } };
const find = async (l, t, redis) => { const o = await open(redis, t); return o.length ? o.map(p => ({ sym: p.sym, R: p.R, why: 'Binance just opened this coin for spot trading, and coins often fall after that' })) : null; };
module.exports = require('./livetrade.js').make({ who: 's', name: 'SPOT LISTING SHORT', icon: '🟣', env: 'SPOT_LIVE', key: 'sl', d: -1, risk: 1, maxRisk: 1, small: 5, step: Q, late: 14 * 6e4, noList: true, own: require('./spotown.js'), leave: 0.5, maxR: 0.601, totalStop: 8, falls: '5R', email: () => process.env.SPOT_LIVE_EMAIL || process.env.WILD_LIVE_EMAIL, due: async (redis, t) => (await open(redis, t)).length > 0, find, note: 'The test had +0.25R a trade, 72 trades' });
