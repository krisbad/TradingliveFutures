// 15m LONGS: REAL MONEY ONLY AFTER THE FIRST LONGS OF THE DAY WON (Dec 26, owner's idea). The first 2 long setups of the day (from 03:00 Nairobi = 00:00 UTC, coins over $30M a day)
// are only watched. Both won (touched TP1, or closed in profit) = the longs after that are auto-traded until the day ends. One of them lost, or still open = alerts only.
// Uses the scan's own trades of today, so nothing is saved and nothing gets lost at a restart. Shorts and the other bots are not touched.
// Test (scripts/crowd/realbot/RESULT127.txt, RESULT128.txt): last 560 days every long -139R, with this rule +65R; Nov 2020 - Mar 2022 -87R and -70R, so it cuts losses, it is not proven to earn.
// Env LONG_FIRST_WINS: unset = 2, 3 = the first three, 0 = off (every long, as before).
'use strict';
const DAY = 864e5, VOL = 3e7, MIN_COINS = 20;
const need = () => { const v = process.env.LONG_FIRST_WINS; if (v === undefined || v.trim() === '') return 2; const n = Math.floor(+v); return n >= 0 && n <= 5 ? n : 2; };
const day = (t) => Math.floor((t + 1) / DAY); // a candle that closes at 23:59:59.999 belongs to the new day
// coins = results of this scan ({ trades, dvn }), at = close of the signal candle, tradeR = the bot's own result of a finished trade (null = open)
function status(coins, at, tradeR) {
  const n = need(); if (!n) return { need: 0, ok: true, seen: [] };
  if (coins.filter(x => x.dvn >= VOL).length < MIN_COINS) return { need: n, ok: false, seen: [], error: 'too few coins read' };
  const l = coins.flatMap(x => x.trades || []).filter(t => t.side === 'LONG' && t.dv >= VOL && t.closeTime < at && day(t.closeTime) === day(at)).sort((a, b) => a.closeTime - b.closeTime || b.dv - a.dv || (a.sym < b.sym ? -1 : 1)).slice(0, n);
  const seen = l.map(t => { const r = tradeR(t), won = t.events.some(e => /^TP/.test(e.type)) || (r !== null && r > 0); return { sym: t.sym, at: new Date(t.closeTime + 1).toISOString().slice(11, 16) + ' UTC', state: won ? 'won' : r === null ? 'open' : 'lost' }; });
  return { need: n, ok: seen.length === n && seen.every(x => x.state === 'won'), seen };
}
const text = (s) => { const c = k => s.seen.filter(x => x.state === k).length; return s.error || `${c('won')} won, ${c('lost')} lost, ${c('open')} open, ${s.need - s.seen.length} still to come`; };
module.exports = { status, text, need };
