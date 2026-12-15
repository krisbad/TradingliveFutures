// Dec 15 (owner: "if I hold a trade past its stop, can the bot show the next key level to set the stop?"): RESCUE LEVEL.
// SUGGESTION ONLY: nothing here places, moves or cancels an order. Used by lib/stopmove.js (Telegram + auto-trade log)
// and mirrored in index.html (chart box). Keep the two copies in step.
//
// For a trade whose price is already past its planned stop:
//   stop    = the next real level beyond price (short: nearest swing high above price; long: nearest swing low below)
//             plus a 0.5 ATR buffer, so a wick does not take it; no swing level within reach -> price +/- 2.5 ATR
//   exit    = the pullback target: the nearest broken level between your entry and price (the retest), else your entry
//   liqFirst= liquidation comes before that stop -> no wider stop can work
//   verdict = 'liq' (liquidation first: cut or reduce), 'cut' (stop > 5% from entry: setup has failed), 'last' (last-chance stop)
// k = candles [{ h, l, c }] oldest first (30m recommended, ~100 bars). qty = absolute position size.
function computeRescue(k, long, ent, mk, liq, qty) {
  if (!k || k.length < 20 || !(mk > 0) || !(ent > 0)) return null;
  const n = k.length;
  let tr = 0; for (let i = n - 14; i < n; i++) tr += Math.max(k[i].h - k[i].l, Math.abs(k[i].h - k[i - 1].c), Math.abs(k[i].l - k[i - 1].c));
  const atr = tr / 14, W = 3;
  const piv = []; // swing highs (short) / swing lows (long), 3 bars each side
  for (let i = W; i < n - W; i++) {
    let ok = true;
    for (let j = i - W; j <= i + W && ok; j++) if (j !== i && (long ? k[j].l < k[i].l : k[j].h > k[i].h)) ok = false;
    if (ok) piv.push(long ? k[i].l : k[i].h);
  }
  const recent = k.slice(-20), ext = long ? Math.min(...recent.map(x => x.l)) : Math.max(...recent.map(x => x.h));
  const beyond = v => long ? v < mk * 0.998 : v > mk * 1.002; // past price, on the losing side
  const cands = [...piv, ext].filter(beyond).sort((a, b) => long ? b - a : a - b);
  let level = cands[0], src = 'next swing ' + (long ? 'low' : 'high');
  if (level == null || Math.abs(level - mk) > 4 * atr) { level = long ? mk - 2.5 * atr : mk + 2.5 * atr; src = '2.5 ATR from price (no swing level within reach)'; }
  const stop = long ? level - 0.5 * atr : level + 0.5 * atr;
  // pullback exit: the broken level between entry and price that price is most likely to retest
  const opp = []; // levels price broke through on the way against you (short: old swing highs below price; long: old swing lows above)
  for (let i = W; i < n - W; i++) {
    let ok = true;
    for (let j = i - W; j <= i + W && ok; j++) if (j !== i && (long ? k[j].l < k[i].l : k[j].h > k[i].h)) ok = false;
    const v = long ? k[i].l : k[i].h;
    if (ok && (long ? v > mk && v < ent : v < mk && v > ent)) opp.push(v);
  }
  const exit = opp.length ? (long ? Math.min(...opp) : Math.max(...opp)) : ent;
  const liqFirst = liq > 0 && (long ? stop <= liq * 1.005 : stop >= liq * 0.995);
  const pctFromEntry = Math.abs(stop - ent) / ent * 100;
  const lossAt = v => qty * (long ? v - ent : ent - v); // negative = loss, whole position closed at v, before fees
  const verdict = liqFirst ? 'liq' : pctFromEntry > 5 ? 'cut' : 'last';
  return { stop, level, src, atr, exit, liqFirst, pctFromEntry, lossStop: lossAt(stop), lossNow: lossAt(mk), lossExit: lossAt(exit), verdict };
}

const VERDICT_TXT = {
  liq: 'LIQUIDATION comes before any wider stop: cut or reduce size',
  cut: 'stop would be over 5% from entry: the setup has failed, cutting is the rule',
  last: 'last-chance stop: if this breaks, the trade is over'
};

module.exports = { computeRescue, VERDICT_TXT };
