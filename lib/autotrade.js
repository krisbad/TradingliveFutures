// Automatic entries (Dec 11), LIVE Binance (real money) since Dec 11 at the owner's request (Testnet was removed from the app). When the 15m scan really posts an entry alert to Telegram, every user who
// switched "Auto-trade" on in the Positions window gets the same trade placed on their Binance account with the saved key:
// market entry, the alert's stop, and TP1/TP2/TP3 in thirds. The server stop-mover then moves the stop after TP1/TP2.
//
// Hard limits (change them here only):
//   - risk per trade = the user's setting, default $1 (fees included), never more than 10% of the wallet
//   - sized from the alert's planned stop (min 0.5%), margin capped at 20% of the wallet, skipped if price is 0.3R+ toward the stop
//   - at most 2 open positions, never two on the same coin, no trade while an entry order is waiting
//   - no new trades for the rest of the UTC day once the day's loss reaches 9% of the day's starting balance
//   - skipped when price already moved past TP1, through the stop, or more than 0.5R away from the alert entry
//   - isolated margin, 25x or the coin's max, lowered when the stop would sit too close to liquidation
//   - the stop goes in first; if Binance refuses it, the position is closed again at once
//
// Redis:
//   aut:on              set of emails with auto-trade on
//   aut:cfg:<email>     JSON { riskUsd }
//   aut:log:<email>     list of the last 50 actions (newest first), shown in the Positions window
//   amv:p:<email>       the stop-mover plan for each trade placed (see lib/stopmove.js)

const { client } = require('./stopmove.js');

const LIM = { maxRiskPct: 10, maxLev: 25, maxOpen: 2, dayLossPct: 9, maxDriftR: 0.5, maxAdverseR: 0.3, defRiskUsd: 1,
  minStopPct: 0.5,     // size as if the stop were at least 0.5% away (a tighter stop no longer inflates the position)
  feePct: 0.1,         // round-trip taker fee (0.05% in + 0.05% out) counted inside the $ risk
  maxMarginPct: 20 };  // one trade never ties up more than 20% of the wallet as margin; the size is cut to fit
// Dec 11 fix: FILUSDT short opened at market after price had run 0.55% toward the stop, so the stop sat only 0.35% away and
// risk/stop-distance gave a $288 position (~$11.5 margin at 25x). Sizing now uses the alert's planned stop distance (or 0.5%),
// counts fees, caps margin at maxMarginPct of the wallet, and skips entries that moved more than 0.3R toward the stop.
function sizeFor(riskUsd, px, sd, planR, lev, wallet) {
  const sdUse = Math.max(sd, planR || 0, px * LIM.minStopPct / 100);
  let notional = riskUsd / (sdUse / px + LIM.feePct / 100), capped = false;
  const maxNot = wallet * LIM.maxMarginPct / 100 * lev;
  if (notional > maxNot) { notional = maxNot; capped = true; }
  return { qty: notional / px, notional, margin: notional / lev, capped, riskReal: notional * (sd / px + LIM.feePct / 100) };
}
const dec = s => { const t = String(s).replace(/0+$/, ''); return t.includes('.') ? t.split('.')[1].length : 0; };
const rnd = (v, step) => (Math.floor(v / step + 1e-9) * step).toFixed(dec(step));

async function placeFor(email, key, cfg, x, info, redis) {
  const sym = x.sym, long = x.side === 'LONG', side = long ? 'BUY' : 'SELL', exit = long ? 'SELL' : 'BUY';
  const B = client(key); await B.sync();
  const all = await B.req('GET', '/fapi/v2/positionRisk'), open = all.filter(p => +p.positionAmt !== 0);
  if (open.some(p => p.symbol === sym)) return { sym, skip: 'already in this coin' };
  if (open.length >= LIM.maxOpen) return { sym, skip: `${open.length} positions open (max ${LIM.maxOpen})` };
  const waiting = await B.req('GET', '/fapi/v1/openOrders', { symbol: sym });
  if (waiting.some(o => !o.reduceOnly && !o.closePosition)) return { sym, skip: 'an entry order is already waiting' };
  const bal = (await B.req('GET', '/fapi/v2/balance')).find(b => b.asset === 'USDT');
  const wallet = bal ? +bal.balance : 0, avail = bal ? +bal.availableBalance : 0;
  const now = new Date(), day0 = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let pnl = 0; try { (await B.req('GET', '/fapi/v1/income', { startTime: day0, limit: 1000 })).forEach(r => { if (['REALIZED_PNL', 'COMMISSION', 'FUNDING_FEE'].includes(r.incomeType)) pnl += +r.income; }); } catch (e) {}
  const start = wallet - pnl;
  if (start > 0 && pnl <= -start * LIM.dayLossPct / 100) return { sym, skip: `daily loss limit (${pnl.toFixed(2)} USDT today)` };
  const riskUsd = Math.min(+cfg.riskUsd || LIM.defRiskUsd, wallet * LIM.maxRiskPct / 100);
  if (!(riskUsd > 0)) return { sym, skip: 'balance too small' };
  const mk = +(await B.req('GET', '/fapi/v1/premiumIndex', { symbol: sym }, false)).markPrice;
  const R = Math.abs(x.entry - x.stop);
  if (long ? mk <= x.stop : mk >= x.stop) return { sym, skip: 'price already through the stop' };
  if (long ? mk >= x.tp1 : mk <= x.tp1) return { sym, skip: 'price already past TP1' };
  if (Math.abs(mk - x.entry) > LIM.maxDriftR * R) return { sym, skip: `price moved ${(Math.abs(mk - x.entry) / R).toFixed(2)}R from the alert entry` };
  const adverse = (long ? x.entry - mk : mk - x.entry) / R;
  if (adverse > LIM.maxAdverseR) return { sym, skip: `price already ${adverse.toFixed(2)}R toward the stop (max ${LIM.maxAdverseR}R)` };
  const inf = info[sym]; if (!inf) return { sym, skip: 'not on this network' };
  const sd = Math.abs(mk - x.stop);
  let lev = LIM.maxLev;
  try { let br = await B.req('GET', '/fapi/v1/leverageBracket', { symbol: sym }); if (Array.isArray(br)) br = br.find(z => z.symbol === sym) || br[0]; const b0 = br && br.brackets && br.brackets[0]; if (b0 && +b0.initialLeverage > 0) lev = Math.min(lev, +b0.initialLeverage); } catch (e) {}
  while (lev > 1 && sd >= mk * (1 / lev - 0.005)) lev--; // stop must hit before liquidation
  const sz = sizeFor(riskUsd, mk, sd, R, lev, wallet), qty = parseFloat(rnd(sz.qty, inf.step));
  if (qty < inf.minQty || qty * mk < inf.minNot) return { sym, skip: `size below Binance minimum (${inf.minNot} USDT) for a $${riskUsd.toFixed(2)} risk${sz.capped ? ' after the ' + LIM.maxMarginPct + '% margin cap' : ''}` };
  if (qty * mk / lev > avail) return { sym, skip: `needs ${(qty * mk / lev).toFixed(2)} USDT margin, ${avail.toFixed(2)} available` };
  let marginNote = '';
  try { await B.req('POST', '/fapi/v1/marginType', { symbol: sym, marginType: 'ISOLATED' }); } catch (e) { if (!/4046/.test(e.message)) marginNote = /4168|Multi-Assets/i.test(e.message) ? ' ⚠️ cross margin (account in Multi-Assets mode)' : ' ⚠️ cross margin (' + e.message + ')'; }
  await B.req('POST', '/fapi/v1/leverage', { symbol: sym, leverage: lev });
  await B.req('POST', '/fapi/v1/order', { symbol: sym, side, type: 'MARKET', quantity: qty });
  const algo = (p) => ({ algoType: 'CONDITIONAL', symbol: sym, side: exit, workingType: 'MARK_PRICE', triggerPrice: rnd(p, inf.tick) });
  let stopId;
  try { stopId = String((await B.req('POST', '/fapi/v1/algoOrder', Object.assign(algo(x.stop), { type: 'STOP_MARKET', closePosition: 'true' }))).algoId || ''); }
  catch (e) {
    try { await B.req('POST', '/fapi/v1/order', { symbol: sym, side: exit, type: 'MARKET', quantity: qty, reduceOnly: 'true' }); } catch (e2) {}
    return { sym, error: 'stop refused (' + e.message + '), position closed again' };
  }
  const tps = [x.tp1, x.tp2, x.tp3].filter(Boolean), third = parseFloat(rnd(qty / tps.length, inf.step));
  const parts = tps.length > 1 && third >= inf.minQty && third * mk >= inf.minNot ? tps.map((t, i) => [t, i === tps.length - 1 ? null : third]) : [[tps[0], null]];
  const tpIds = [];
  for (const [t, q] of parts) {
    try { tpIds.push(String((await B.req('POST', '/fapi/v1/algoOrder', Object.assign(algo(t), { type: 'TAKE_PROFIT_MARKET' }, q ? { quantity: q, reduceOnly: 'true' } : { closePosition: 'true' }))).algoId || '')); }
    catch (e) { tpIds.push(''); }
  }
  const P = (await B.req('GET', '/fapi/v2/positionRisk', { symbol: sym })).find(p => +p.positionAmt !== 0);
  await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify({ side: x.side, entry: P ? +P.entryPrice : mk, sl: x.stop, tp1: parts[0] ? parts[0][0] : 0, tp2: parts[1] ? parts[1][0] : 0, tp3: parts[2] ? parts[2][0] : 0, tpIds, stopId, stage: 0, at: Date.now(), auto: 1 })],
    ['EXPIRE', 'amv:p:' + email, String(30 * 24 * 3600)]]);
  return { sym, placed: `${x.side} ${qty} @ ~${P ? P.entryPrice : mk}, ${lev}x, margin $${(qty * mk / lev).toFixed(2)}${sz.capped ? ' (capped)' : ''}, risk ~$${sz.riskReal.toFixed(2)} incl. fees, stop ${x.stop}, ${parts.length} TP${parts.length > 1 ? 's' : ''}${marginNote}` };
}

// alerts = the entry alerts the scan just posted: [{ sym, side, entry, stop, tp1, tp2, tp3, interval }]
async function runAutoTrade(redis, loadKey, alerts) {
  if (!alerts.length) return null;
  const emails = (await redis([['SMEMBERS', 'aut:on']]))[0] || [];
  if (!emails.length) return { users: 0 };
  const res = { users: 0, actions: [] };
  let info = null;
  for (const email of emails.slice(0, 50)) {
    res.users++;
    let key; try { key = await loadKey(email); } catch (e) { key = null; }
    const [cfgRaw] = await redis([['GET', 'aut:cfg:' + email]]);
    let cfg = {}; try { cfg = JSON.parse(cfgRaw || '{}') || {}; } catch (e) {}
    const log = [];
    if (!key) log.push({ skip: 'no saved Binance key' });
    else {
      if (!info) {
        try { const ex = await client(key).req('GET', '/fapi/v1/exchangeInfo', {}, false); info = {}; ex.symbols.forEach(s => { const f = n => s.filters.find(z => z.filterType === n) || {}; info[s.symbol] = { tick: String(f('PRICE_FILTER').tickSize), step: String(f('LOT_SIZE').stepSize), minQty: +f('LOT_SIZE').minQty, minNot: +(f('MIN_NOTIONAL').notional || 5) }; }); }
        catch (e) { log.push({ error: 'exchangeInfo: ' + e.message }); }
      }
      for (const x of alerts) {
        try { log.push(await placeFor(email, key, cfg, x, info || {}, redis)); } catch (e) { log.push({ sym: x.sym, error: String(e.message || e) }); }
      }
    }
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    if (log.length) await redis([...log.map(a => ['LPUSH', 'aut:log:' + email, JSON.stringify(Object.assign({ at: stamp }, a))]), ['LTRIM', 'aut:log:' + email, '0', '49']]);
    log.forEach(a => res.actions.push(Object.assign({ user: res.users }, a)));
  }
  return res;
}

module.exports = { runAutoTrade, LIM, sizeFor };
