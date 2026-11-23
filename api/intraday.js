// intraday.js - entry point that runs the SAME engine as scan.js (put it next to scan.js in /api).
//
// Why: scan.js and intraday.js share one Upstash Redis (entry keys e:SYM:closeTime, result keys o:SYM:closeTime:TYPE,
// trade log tl:*) and one Telegram chat. With two separate copies of the logic the rules and card styles drifted apart
// (no stop floor / stop cap / volume floor here, old chart cards, different alert windows).
// Now both endpoints execute identical code, so rules, cards and dedupe keys can never disagree again.
// Collisions: none. A setup or a TP/stop result is claimed in Redis (SET NX) by whichever endpoint reaches it first;
// the other one skips it, so every alert is still sent exactly once.
//
// Everything in scan.js applies here (&minstop=, &maxstop=, &minvol=, &bgimg=0, &perCoin=1, &report=1, ...).
// Keeps the old intraday defaults: interval 15m, and the alert window = candle length - 1 minute when Redis is on.

const scan = require('./scan.js');

const INTERVAL_MIN = { '5m': 5, '15m': 15, '30m': 30, '1h': 60, '2h': 120, '4h': 240 };

module.exports = async (req, res) => {
  const q = req.query || (req.query = {});
  const interval = q.interval || process.env.SCAN_INTERVAL || '15m';
  if (q.interval === undefined) q.interval = interval;
  const barMin = INTERVAL_MIN[interval];
  const hasRedis = !!((process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL) &&
                      (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN));
  if (barMin && q.window === undefined && !process.env.SCAN_WINDOW_MIN)
    q.window = String(hasRedis ? barMin - 1 : Math.min(10, barMin - 1));
  return scan(req, res);
};
