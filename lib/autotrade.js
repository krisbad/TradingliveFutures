// Automatic entries (Dec 11), LIVE Binance (real money) since Dec 11 at the owner's request (Testnet was removed from the app). When the 15m scan really posts an entry alert to Telegram, every user who
// switched "Auto-trade" on in the Positions window gets the same trade placed on their Binance account with the saved key:
// market entry, the alert's stop, then TPs split by the model's verdict (skip: thirds since Dec 16, env SKIP_ONE_TP=1 = old all-at-TP1; keep: 1/4, 1/4, 1/2; no score: thirds), stop moved to entry after TP1 and to TP1 after TP2
// (Dec 14: the Dec 12 "longs take all at TP1" rule was removed at the owner's request).
//
// Hard limits (change them here only):
//   - risk per trade = the user's setting, default $1 (fees included), never more than 10% of the wallet
//   - sized from the alert's planned stop (min 0.5%), margin capped at 20% of the wallet, skipped if price is 0.3R+ toward the stop
//   - no limit on the number of open positions (Dec 12, owner's request), never two on the same coin, no trade while an entry order is waiting
//   - ONE TRADE PER COIN PER DAY (Dec 12): a coin already traded today (UTC day, market or pullback entry) is skipped until tomorrow (LIM.onePerCoinDay)
//   - no new trades for the rest of the UTC day once the day's loss reaches 20% of the day (Dec 12: raised from 9% at the owner's request)'s starting balance
//   - skipped when price is through the stop or 0.3R+ toward it
//   - PULLBACK ENTRY (Dec 12): when price already ran past TP1 (or 0.5R+ in the trade's favour) before the order could go in,
//     a LIMIT order is placed back at the alert's entry instead of skipping, but only if the alert passed the higher-timeframe
//     trend filter. It is cancelled after 60 min unfilled, or if price reaches TP2 first. Once it fills, the every-minute
//     checker (lib/stopmove.js) places the stop and the TP1 take-all at once.
//     LIM.pullback = false turns it off (old behaviour: skip).
//   - SLIPPAGE RULE (Dec 14, after XMRUSDT alerted at 344.16 and filled at ~345.16): if price has already moved more than
//     LIM.slipPct (0.15%) past the alert entry in the trade's favour, no market order: a LIMIT order sits at the alert entry
//     and is cancelled after LIM.slipMin (30 min = two 15m candles) or if price reaches TP2 first. Within 0.15% -> market as before.
//     Price that moved TOWARD the stop (cheaper for a long) still gets the market order (up to 0.3R, see above).
//   - isolated margin, 25x or the coin's max, lowered when the stop would sit too close to liquidation
//   - the stop goes in first; if Binance refuses it, the position is closed again at once
//
// Redis:
//   aut:on              set of emails with auto-trade on
//   aut:cfg:<email>     JSON { riskUsd } or { riskPct } (% of the wallet, worked out again for every trade)
//   aut:log:<email>     list of the last 50 actions (newest first), shown in the Positions window
//   amv:p:<email>       the stop-mover plan for each trade placed (see lib/stopmove.js)

const { client } = require('./stopmove.js');
const { tgRetry } = require('./tg.js'); // try again when Telegram can't be reached

const LIM = { maxRiskPct: 10, keepRiskMult: 1.5, keepMaxRiskPct: 15, maxLev: 25, maxOpen: Infinity, dayLossPct: 20, maxDriftR: 0.5, maxAdverseR: 0.3, defRiskUsd: 1,
  minStopPct: 0.5,     // size as if the stop were at least 0.5% away (a tighter stop no longer inflates the position)
  feePct: 0.1,         // round-trip taker fee (0.05% in + 0.05% out) counted inside the $ risk
  maxMarginPct: 20,    // one trade never ties up more than 20% of the wallet as margin; the size is cut to fit
  pullback: true,      // late alert -> limit order back at the alert entry instead of skipping
  pullbackMin: 60,     // minutes a pullback limit may wait before it is cancelled
  onePerCoinDay: true,  // Dec 12: each coin at most once per UTC day
  slipPct: 0.15,        // Dec 14: price within 0.15% of the alert entry (in the trade's favour) -> market order; further -> LIMIT at the alert entry
  slipMin: 30 };        // Dec 14: minutes that slippage limit may wait (two 15m candles) before it is cancelled
// Dec 11 fix: FILUSDT short opened at market after price had run 0.55% toward the stop, so the stop sat only 0.35% away and
// risk/stop-distance gave a $288 position (~$11.5 margin at 25x). Sizing now uses the alert's planned stop distance (or 0.5%),
// counts fees, caps margin at maxMarginPct of the wallet, and skips entries that moved more than 0.3R toward the stop.
// Dec 22 (owner): risk per trade can be a % of the balance, so it shrinks after losses and grows after wins. Without riskPct: the fixed $ as before.
function baseRisk(cfg, wallet) { return +cfg.riskPct > 0 ? wallet * Math.min(+cfg.riskPct, LIM.maxRiskPct) / 100 : (+cfg.riskUsd || LIM.defRiskUsd); }
function sizeFor(riskUsd, px, sd, planR, lev, wallet) {
  const sdUse = Math.max(sd, planR || 0, px * LIM.minStopPct / 100);
  let notional = riskUsd / (sdUse / px + LIM.feePct / 100), capped = false;
  const maxNot = wallet * LIM.maxMarginPct / 100 * lev;
  if (notional > maxNot) { notional = maxNot; capped = true; }
  return { qty: notional / px, notional, margin: notional / lev, capped, riskReal: notional * (sd / px + LIM.feePct / 100) };
}
const dec = s => { const t = String(s).replace(/0+$/, ''); return t.includes('.') ? t.split('.')[1].length : 0; };
const rnd = (v, step) => (Math.floor(v / step + 1e-9) * step).toFixed(dec(step));
const TP_TRIGGER = process.env.TP_TRIGGER || 'CONTRACT_PRICE'; // Dec 16: TPs on last price (env TP_TRIGGER=MARK_PRICE = old behaviour)

const nap = ms => new Promise(r => setTimeout(r, ms));
// DAY STOP (Dec 22, owner: on). No new auto-trades for the UTC day while the auto-trades CLOSED today add up to -2R or worse (1R = what that trade loses at its
// stop). Same rule as the backtests: a trade that closes in profit later can lift the day above -2R again. SAFER MIX: +46.6R against +24.4R in four data sets,
// smaller falls in all four; FRESH DAYS (Apr-Jul, unseen): 26R better. Open trades, hand trades and Telegram alerts are not touched. Env DAY_STOP_R=0 = off.
// Redis: aut:risk:<email> hash symbol -> { r: $ lost at the stop, t }, written when a trade opens. aut:dstop:<email> = the day it was last hit.
const DAY_STOP_R = process.env.DAY_STOP_R !== undefined ? Math.max(0, +process.env.DAY_STOP_R || 0) : 2;
const saveRisk = async (redis, email, sym, r) => { if (r > 0) try { await redis([['HSET', 'aut:risk:' + email, sym, JSON.stringify({ r: +r.toFixed(4), t: Date.now() })]]); } catch (e) {} };
// Dec 23 (owner: "you could change it by yourself"): risk 2.5% of the balance, written once. After that the app's setting counts again. Only when exactly one
// account auto-trades, so nobody else's risk is ever touched.
let onceDone = false;
async function riskOnce(redis, pct = 2.5) {
  if (onceDone) return null; const flag = 'aut:once:risk-2026-12-23';
  const [seen, emails] = await redis([['GET', flag], ['SMEMBERS', 'aut:on']]); if (seen) { onceDone = true; return null; }
  if (!Array.isArray(emails) || emails.length !== 1) return null;
  if ((await redis([['SET', flag, '1', 'NX']]))[0] !== 'OK') { onceDone = true; return null; }
  try { await redis([['SET', 'aut:cfg:' + emails[0], JSON.stringify({ riskPct: pct })]]); const c = JSON.parse((await redis([['GET', 'aut:cfg:' + emails[0]]]))[0] || '{}'); if (+c.riskPct !== pct) throw new Error('not saved'); } catch (e) { await redis([['DEL', flag]]); throw e; }
  onceDone = true; try { await warnTg(`⚙️ Auto-trade risk is now ${pct}% of the balance per trade (longs at half of that). You can change it in the app under Positions > Bot.`); } catch (e) {} return pct;
}
const lhOf = x => +x.lh > 0 && +x.lh < 1 ? +x.lh : 1; // LONG_STAKE in api/scan.js. The day stop counts a half-stake loss as half an R, as in the backtest: the saved risk is that of a full stake.
const today = () => new Date().toISOString().slice(0, 10);
async function dayR(redis, email, rows, openSyms, baseUsd) { // R of today's closed auto-trades
  const by = {}; for (const r of rows) if (r.symbol && ['REALIZED_PNL', 'COMMISSION', 'FUNDING_FEE'].includes(r.incomeType)) { const o = by[r.symbol] = by[r.symbol] || { u: 0, closed: 0 }; o.u += +r.income; if (r.incomeType === 'REALIZED_PNL') o.closed = 1; }
  const syms = Object.keys(by).filter(s => by[s].closed && !openSyms.has(s)); if (!syms.length) return { R: 0, n: 0 };
  const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10), [risks, ...marks] = await redis([['HMGET', 'aut:risk:' + email, ...syms], ...syms.map(s => ['EXISTS', `aut:day:${email}:${today()}:${s}`, `aut:day:${email}:${y}:${s}`])]);
  let R = 0, n = 0; syms.forEach((s, i) => { let k = null; try { k = JSON.parse((risks || [])[i] || 'null'); } catch (e) {}
    const usd = k && k.r > 0 && Date.now() - k.t < 7 * 864e5 ? k.r : +marks[i] ? baseUsd * 1.3 : 0; if (usd > 0) { R += by[s].u / usd; n++; } }); // no record: bot trades from before this rule get the usual size, hand trades are left out
  return { R, n };
}
async function dayStop(redis, email, rows, openSyms, baseUsd) { // text = stop, null = go on
  if (!(DAY_STOP_R > 0)) return null; const d = await dayR(redis, email, rows, openSyms, baseUsd); if (d.R > -DAY_STOP_R) return null;
  const txt = `day stop: ${d.R.toFixed(1)}R from ${d.n} closed trade${d.n > 1 ? 's' : ''} today (limit -${DAY_STOP_R}R)`;
  try { const [old] = await redis([['GET', 'aut:dstop:' + email]]); if (old !== today()) { await redis([['SET', 'aut:dstop:' + email, today(), 'EX', '90000']]); await warnTg(`🛑 Auto-trade paused: ${txt}. No new auto-trades until 3:00 am Nairobi time, unless an open trade closes in profit and lifts the day above -${DAY_STOP_R}R. Open trades keep their stops and targets, alerts keep coming.`); } } catch (e) {}
  return txt;
}
// Dec 22: today's realized PnL + fees + funding. Two tries, then null = unknown (callers must NOT trade; it used to count as $0).
const sumPnl = rows => rows.reduce((s, r) => ['REALIZED_PNL', 'COMMISSION', 'FUNDING_FEE'].includes(r.incomeType) ? s + +r.income : s, 0);
async function dayPnl(B, day0) { const rows = await dayRows(B, day0); return rows ? sumPnl(rows) : null; }
async function dayRows(B, day0) {
  for (let n = 0; n < 2; n++) {
    try { const rows = await B.req('GET', '/fapi/v1/income', { startTime: day0, limit: 1000 }); if (Array.isArray(rows)) return rows; } catch (e) {}
    if (!n) await nap(1000);
  }
  return null;
}
const openOn = async (B, sym) => (await B.req('GET', '/fapi/v2/positionRisk', { symbol: sym })).find(p => +p.positionAmt !== 0) || null;
// Dec 22: emergency close after a refused stop. Up to 3 tries, and "closed" is only reported when Binance shows no position left.
async function closeNow(B, sym, exit, qty) {
  let left = qty;
  for (let n = 0; n < 3; n++) {
    try { await B.req('POST', '/fapi/v1/order', { symbol: sym, side: exit, type: 'MARKET', quantity: left, reduceOnly: 'true' }); } catch (e) {}
    await nap(700);
    try { const P = await openOn(B, sym); if (!P) return true; left = Math.abs(+P.positionAmt); } catch (e) {}
  }
  return false;
}
async function warnTg(text) {
  const { TG_TOKEN, TG_CHAT_ID } = process.env; if (!TG_TOKEN || !TG_CHAT_ID) return;
  try { await tgRetry(() => fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: TG_CHAT_ID, text }), signal: AbortSignal.timeout(15000) })); } catch (e) {}
}

// Stop first, then the TPs (TP1-3 in thirds, both sides), for a position that is already open. The stop-mover moves the stop after TP1/TP2. If Binance refuses the stop, the position is closed again.
async function protect(B, sym, long, qty, x, inf, px) {
  const exit = long ? 'SELL' : 'BUY';
  const algo = (p) => ({ algoType: 'CONDITIONAL', symbol: sym, side: exit, workingType: 'MARK_PRICE', triggerPrice: rnd(p, inf.tick) });
  // Dec 16 (ETH short: last price wicked through TP1 but the TP never filled): take-profits trigger on LAST price (CONTRACT_PRICE), the
  // same price the chart candles and the alert cards use. Stops stay on MARK_PRICE so a single wick can't stop the trade out.
  const tpAlgo = (p) => Object.assign(algo(p), { workingType: TP_TRIGGER });
  let stopId;
  try { stopId = String((await B.req('POST', '/fapi/v1/algoOrder', Object.assign(algo(x.stop), { type: 'STOP_MARKET', closePosition: 'true' }))).algoId || ''); }
  catch (e) {
    if (await closeNow(B, sym, exit, qty)) throw new Error('stop refused (' + e.message + '), position closed again');
    await warnTg(`🚨 ${sym} ${long ? 'LONG' : 'SHORT'}: Binance refused the stop and the emergency close was NOT confirmed. The position may be OPEN WITHOUT A STOP. Check it in Binance now (the stop guard also tries again in about 2 minutes).`);
    throw new Error('stop refused (' + e.message + ') and the emergency close was NOT confirmed: the position may be OPEN WITHOUT A STOP, check Binance now');
  }
  // Dec 14 (owner's request): longs AND shorts take TP1/TP2/TP3 in thirds; the stop-mover puts the stop at entry after TP1, at TP1 after TP2.
  // (Too small to split into thirds -> one TP at TP1 for the whole position.)
  // Dec 14 (owner's request, live, no paper test): the split follows the model's verdict on the alert.
  //   model says SKIP (EV below the gate)  -> whole position at TP1  [REVERSED Dec 16 at the owner's request: SKIP trades get
  //                                            TP1/TP2/TP3 in thirds too. Env SKIP_ONE_TP=1 brings the old all-at-TP1 rule back.]
  //   model says KEEP (EV at/above the gate) -> 1/4 at TP1, 1/4 at TP2, 1/2 at TP3 (the measured-move target on new long rules)
  //   no model score                        -> thirds, as before
  // A split too small for Binance's minimum falls back to thirds, then to one TP at TP1.
  const tps = [...new Set([x.tp1, x.tp2, x.tp3].filter(Boolean))]; // Dec 22: shorts all out at TP1 (TP1 = TP2 = TP3) -> one TP for the whole position
  // Dec 16: reduce-only orders are exempt from Binance's minimum notional (ETHUSDT: 20 USDT), so a $39 position CAN be split in
  // thirds. The old check (part x price >= minNotional) put small positions on ONE TP at TP1 and dropped TP2/TP3 from the plan.
  const ok = q => q >= inf.minQty;
  const third = parseFloat(rnd(qty / tps.length, inf.step)), quarter = parseFloat(rnd(qty / 4, inf.step));
  const thirds = tps.length > 1 && ok(third) ? tps.map((t, i) => [t, i === tps.length - 1 ? null : third]) : null;
  let parts;
  if (x.plan === 'skip' && process.env.SKIP_ONE_TP === '1') parts = [[tps[0], null]];
  else if (x.plan === 'keep' && tps.length === 3 && ok(quarter) && ok(qty - 2 * quarter)) parts = [[tps[0], quarter], [tps[1], quarter], [tps[2], null]];
  else if (x.w1 > 0 && x.w1 < 1 && tps.length >= 2 && ok(parseFloat(rnd(qty * x.w1, inf.step))) && ok(qty - parseFloat(rnd(qty * x.w1, inf.step)))) parts = [[tps[0], parseFloat(rnd(qty * x.w1, inf.step))], [tps[tps.length - 1], null]]; // Dec 22 shorts: w1 at TP1, the rest at TP3
  else parts = thirds || [[tps[0], null]];
  let tpIds = [];
  for (const [t, q] of parts) {
    try { tpIds.push(String((await B.req('POST', '/fapi/v1/algoOrder', Object.assign(tpAlgo(t), { type: 'TAKE_PROFIT_MARKET' }, q ? { quantity: q, reduceOnly: 'true' } : { closePosition: 'true' }))).algoId || '')); }
    catch (e) { tpIds.push(''); }
  }
  if (parts.length > 1 && tpIds.some(id => !id)) { // a part was refused: cancel the parts that went in, one TP at TP1 for everything
    for (const id of tpIds.filter(Boolean)) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: id }); } catch (e) {} }
    parts = [[tps[0], null]]; tpIds = [];
    try { tpIds.push(String((await B.req('POST', '/fapi/v1/algoOrder', Object.assign(tpAlgo(tps[0]), { type: 'TAKE_PROFIT_MARKET', closePosition: 'true' }))).algoId || '')); } catch (e) { tpIds.push(''); }
  }
  return { stopId, tpIds, parts };
}

// Dec 22: this trade's own exit rules, fixed when it opens: sm 0 = stop never moves; tsb = candles without TP1 before the time stop.
// e0/r0/sigC = the alert's entry, risk and candle close, so the account measures the time stop exactly like the backtest.
function exitRules(x) {
  const o = {};
  if (x.sm === 0 || x.sm === 2) o.sm = x.sm;
  if (+x.tsb > 0 && +x.sigC > 0) Object.assign(o, { tsb: +x.tsb, sigC: +x.sigC, e0: +x.entry, r0: Math.abs(+x.entry - +x.stop) });
  return o;
}
async function plansOf(email, redis) {
  const raw = (await redis([['HGETALL', 'amv:p:' + email]]))[0] || [], out = {};
  for (let i = 0; i < raw.length; i += 2) { try { out[raw[i]] = JSON.parse(raw[i + 1]); } catch (e) {} }
  return out;
}

// Dec 24 (owner, live): auto-trade takes SHORTS only. Longs stay alerts: real bot code on Mar 2023 - Nov 2026, 6,695 15m longs lost 355R (-0.05R each),
// shorts made +485R. Longs already open keep running with their stop and targets. Env AUTO_SIDES=BOTH = longs too, again at half stake.
const sideOff = (side) => side === 'LONG' && String(process.env.AUTO_SIDES || 'SHORT').trim().toUpperCase() === 'SHORT';
async function placeFor(email, key, cfg, x, info, redis) {
  const sym = x.sym, long = x.side === 'LONG', side = long ? 'BUY' : 'SELL';
  if (sideOff(x.side)) return { sym, skip: 'auto-trade takes shorts only (long = alert only)' };
  if (x.fw) return { sym, skip: x.fw }; // Dec 26: longs only after the first 2 longs of the day won, lib/firstwin.js
  if (x.low !== undefined) return { sym, skip: `coin trades about $${(x.low / 1e6).toFixed(0)}M a day, under $30M (alert only)` }; // Dec 22, VOL30_LIVE in api/scan.js
  const B = client(key); await B.sync();
  const all = await B.req('GET', '/fapi/v2/positionRisk'), open = all.filter(p => +p.positionAmt !== 0);
  if (open.some(p => p.symbol === sym)) return { sym, skip: 'already in this coin' };
  const dayKey = `aut:day:${email}:${new Date().toISOString().slice(0, 10)}:${sym}`;
  if (LIM.onePerCoinDay && (await redis([['EXISTS', dayKey]]))[0]) return { sym, skip: 'already traded this coin today (one trade per coin per day)' };
  if (LIM.onePerCoinDay) { // also catches trades placed by hand or before this rule: any fill on this coin since 00:00 UTC
    const n0 = new Date(), d0 = Date.UTC(n0.getUTCFullYear(), n0.getUTCMonth(), n0.getUTCDate());
    try { const ut = await B.req('GET', '/fapi/v1/userTrades', { symbol: sym, startTime: d0, limit: 1 }); if (Array.isArray(ut) && ut.length) return { sym, skip: 'already traded this coin today (one trade per coin per day)' }; } catch (e) {}
  }
  const markDay = () => LIM.onePerCoinDay ? redis([['SET', dayKey, '1', 'EX', String(26 * 3600)]]) : null;
  const plans = await plansOf(email, redis);
  const pend = Object.keys(plans).filter(k => plans[k].pending && k !== sym && !open.some(p => p.symbol === k)).length;
  if (open.length + pend >= LIM.maxOpen) return { sym, skip: `${open.length} positions open${pend ? ` + ${pend} pullback limit waiting` : ''} (max ${LIM.maxOpen})` };
  const waiting = await B.req('GET', '/fapi/v1/openOrders', { symbol: sym });
  if (waiting.some(o => !o.reduceOnly && !o.closePosition)) return { sym, skip: 'an entry order is already waiting' };
  const bal = (await B.req('GET', '/fapi/v2/balance')).find(b => b.asset === 'USDT');
  const wallet = bal ? +bal.balance : 0, avail = bal ? +bal.availableBalance : 0;
  const now = new Date(), day0 = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const rows = await dayRows(B, day0), pnl = rows ? sumPnl(rows) : null; if (pnl === null) return { sym, skip: "today's PnL could not be read from Binance, so the daily loss limit can't be checked: no trade" };
  const start = wallet - pnl;
  if (start > 0 && pnl <= -start * LIM.dayLossPct / 100) return { sym, skip: `daily loss limit (${pnl.toFixed(2)} USDT today)` };
  const ds = await dayStop(redis, email, rows, new Set(open.map(p => p.symbol)), baseRisk(cfg, start > 0 ? start : wallet)); if (ds) return { sym, skip: ds };
  // Dec 14 (owner's request): model-KEEP trades risk 1.5x the normal amount ($1 -> $1.50), capped at keepMaxRiskPct of the wallet
  // Dec 19: Reinforced model (bandit) stake from the alert (0.5x-1.5x) replaces the keep 1.5x when present; above 1x it uses the keep cap.
  const keep = x.plan === 'keep', st = +x.stake > 0 ? Math.max(0.5, Math.min(1.5, +x.stake)) : 0, lh = lhOf(x), mult = (st || (keep ? LIM.keepRiskMult : 1)) * lh; // lh: 15m longs at half stake (Dec 22, owner)
  const riskUsd = Math.min(baseRisk(cfg, wallet) * mult, wallet * (mult > 1 ? LIM.keepMaxRiskPct : LIM.maxRiskPct) / 100);
  if (!(riskUsd > 0)) return { sym, skip: 'balance too small' };
  const mk = +(await B.req('GET', '/fapi/v1/premiumIndex', { symbol: sym }, false)).markPrice;
  const R = Math.abs(x.entry - x.stop);
  // Dec 14 swing stop: the position is sized on the old ATR stop distance (sizeR), not the wider swing stop, so it is NOT smaller (owner's choice).
  // Loss at the stop is then riskUsd x R / sizeR. SC scales the distances fed to sizeFor; leverage still uses the real stop distance.
  const SC = +x.sizeR > 0 && +x.sizeR < R ? +x.sizeR / R : 1;
  if (long ? mk <= x.stop : mk >= x.stop) return { sym, skip: 'price already through the stop' };
  const adverse = (long ? x.entry - mk : mk - x.entry) / R;
  if (adverse > LIM.maxAdverseR) return { sym, skip: `price already ${adverse.toFixed(2)}R toward the stop (max ${LIM.maxAdverseR}R)` };
  const inf = info[sym]; if (!inf) return { sym, skip: 'not on this network' };
  const pastTp1 = long ? mk >= x.tp1 : mk <= x.tp1, ranR = -adverse;
  const slipPct = (long ? mk - x.entry : x.entry - mk) / x.entry * 100; // how far price already ran past the alert entry, in %
  const late = pastTp1 || ranR > LIM.maxDriftR, slipped = !late && LIM.slipPct > 0 && slipPct > LIM.slipPct;
  if (late || slipped) { // late alert: the move already started without us -> limit back at the alert entry
    const why = pastTp1 ? 'price already past TP1' : late ? `price already ${ranR.toFixed(2)}R in profit direction` : `price already ${slipPct.toFixed(2)}% past the alert entry (max ${LIM.slipPct}% for a market order)`;
    const waitMin = late ? LIM.pullbackMin : LIM.slipMin;
    if (late && !LIM.pullback) return { sym, skip: why };
    if (late && !x.htf) return { sym, skip: why + ' (no pullback limit: higher-timeframe filter was off)' };
    if (x.tp2 && (long ? mk >= x.tp2 : mk <= x.tp2)) return { sym, skip: 'price already past TP2, too late even for a pullback' };
    let lv = LIM.maxLev;
    try { let br = await B.req('GET', '/fapi/v1/leverageBracket', { symbol: sym }); if (Array.isArray(br)) br = br.find(z => z.symbol === sym) || br[0]; const b0 = br && br.brackets && br.brackets[0]; if (b0 && +b0.initialLeverage > 0) lv = Math.min(lv, +b0.initialLeverage); } catch (e) {}
    while (lv > 1 && R >= x.entry * (1 / lv - 0.005)) lv--; // stop must hit before liquidation
    const zz = sizeFor(riskUsd, x.entry, R * SC, R * SC, lv, wallet); zz.riskReal /= SC; const q2 = parseFloat(rnd(zz.qty, inf.step));
    if (q2 < inf.minQty || q2 * x.entry < inf.minNot) return { sym, skip: why + `; pullback size below Binance minimum (${inf.minNot} USDT)` };
    if (q2 * x.entry / lv > avail) return { sym, skip: why + `; pullback needs ${(q2 * x.entry / lv).toFixed(2)} USDT margin, ${avail.toFixed(2)} available` };
    let mn = '';
    try { await B.req('POST', '/fapi/v1/marginType', { symbol: sym, marginType: 'ISOLATED' }); } catch (e) { if (!/4046/.test(e.message)) mn = /4168|Multi-Assets/i.test(e.message) ? ' ⚠️ cross margin (account in Multi-Assets mode)' : ' ⚠️ cross margin (' + e.message + ')'; }
    await B.req('POST', '/fapi/v1/leverage', { symbol: sym, leverage: lv });
    const px = rnd(x.entry, inf.tick);
    const cid = 'tlpb' + Date.now(); let o;
    try { o = await B.req('POST', '/fapi/v1/order', { symbol: sym, side, type: 'LIMIT', timeInForce: 'GTC', price: px, quantity: q2, newClientOrderId: cid }); }
    catch (e) { if (!e.unknown) throw e; await nap(1500); o = await B.req('GET', '/fapi/v1/order', { symbol: sym, origClientOrderId: cid }); } // no clear answer: look whether it went in
    await markDay();
    await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify({ side: x.side, entry: x.entry, sl: x.stop, tp1: x.tp1, tp2: x.tp2 || 0, tp3: x.tp3 || 0, plan: x.plan || '', w1: x.w1 || 0, tpIds: [], stopId: '', stage: 0,
      at: Date.now(), auto: 1, iv: x.iv || '', ...exitRules(x), ...(lh < 1 ? { lh } : {}), pending: 1, orderId: String(o.orderId), qty: q2, waitMin, expires: Date.now() + waitMin * 60000 })], ['EXPIRE', 'amv:p:' + email, String(30 * 24 * 3600)]]);
    return { sym, placed: `⏳ ${why}, so a pullback LIMIT ${x.side} ${q2} @ ${px} was placed (${lv}x, margin $${(q2 * x.entry / lv).toFixed(2)}${zz.capped ? ' capped' : ''}, risk ~$${zz.riskReal.toFixed(2)}); cancelled if not filled in ${waitMin} min or if price reaches TP2 first${mn}` };
  }
  const sd = Math.abs(mk - x.stop);
  let lev = LIM.maxLev;
  try { let br = await B.req('GET', '/fapi/v1/leverageBracket', { symbol: sym }); if (Array.isArray(br)) br = br.find(z => z.symbol === sym) || br[0]; const b0 = br && br.brackets && br.brackets[0]; if (b0 && +b0.initialLeverage > 0) lev = Math.min(lev, +b0.initialLeverage); } catch (e) {}
  while (lev > 1 && sd >= mk * (1 / lev - 0.005)) lev--; // stop must hit before liquidation
  const sz = sizeFor(riskUsd, mk, sd * SC, R * SC, lev, wallet); sz.riskReal /= SC; const qty = parseFloat(rnd(sz.qty, inf.step));
  if (qty < inf.minQty || qty * mk < inf.minNot) return { sym, skip: `size below Binance minimum (${inf.minNot} USDT) for a $${riskUsd.toFixed(2)} risk${sz.capped ? ' after the ' + LIM.maxMarginPct + '% margin cap' : ''}` };
  if (qty * mk / lev > avail) return { sym, skip: `needs ${(qty * mk / lev).toFixed(2)} USDT margin, ${avail.toFixed(2)} available` };
  let marginNote = '';
  try { await B.req('POST', '/fapi/v1/marginType', { symbol: sym, marginType: 'ISOLATED' }); } catch (e) { if (!/4046/.test(e.message)) marginNote = /4168|Multi-Assets/i.test(e.message) ? ' ⚠️ cross margin (account in Multi-Assets mode)' : ' ⚠️ cross margin (' + e.message + ')'; }
  await B.req('POST', '/fapi/v1/leverage', { symbol: sym, leverage: lev });
  const WE = require('./waitentry.js'); // Dec 26 (owner): limit order one price step better for up to 5 minutes, then market; both sides. Env WAIT_ENTRY=0 = market at once, SHORT = only shorts
  if (WE.on(x.side)) {
    const w = await WE.place(B, email, x, inf, { qty, base: { side: x.side, entry: mk, sl: x.stop, tp1: x.tp1 || 0, tp2: x.tp2 || 0, tp3: x.tp3 || 0, plan: x.plan || '', w1: x.w1 || 0, auto: 1, iv: x.iv || '', ...exitRules(x), ...(lh < 1 ? { lh } : {}) } }, redis);
    if (w) { WE.follow(B, email, sym, redis); await markDay(); return { sym, placed: `⏳ ${x.side} ${qty} @ ${w.px} waiting as a limit order, market after 5 minutes, ${lev}x, risk ~$${sz.riskReal.toFixed(2)} incl. fees, stop ${x.stop}${marginNote}` }; }
  }
  try { await B.req('POST', '/fapi/v1/order', { symbol: sym, side, type: 'MARKET', quantity: qty }); }
  catch (e) { if (!e.unknown) throw e; await nap(1500); if (!(await openOn(B, sym))) throw e; } // Dec 22: no clear answer but the position is open: carry on and protect it
  await markDay();
  let pr; try { pr = await protect(B, sym, long, qty, x, inf, mk); } catch (e) { return { sym, error: e.message }; }
  const { stopId, tpIds, parts } = pr;
  const P = (await B.req('GET', '/fapi/v2/positionRisk', { symbol: sym })).find(p => +p.positionAmt !== 0);
  await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify({ side: x.side, entry: P ? +P.entryPrice : mk, sl: x.stop, tp1: x.tp1 || 0, tp2: x.tp2 || 0, tp3: x.tp3 || 0, plan: x.plan || '', w1: x.w1 || 0, tpv: 2, tpIds, stopId, stage: 0, at: Date.now(), auto: 1, iv: x.iv || '', ...exitRules(x) })],
    ['EXPIRE', 'amv:p:' + email, String(30 * 24 * 3600)]]);
  await saveRisk(redis, email, sym, qty * Math.abs((P ? +P.entryPrice : mk) - x.stop) / lh);
  return { sym, placed: `${x.side} ${qty} @ ~${P ? P.entryPrice : mk}, ${lev}x, margin $${(qty * mk / lev).toFixed(2)}${sz.capped ? ' (capped)' : ''}, risk ~$${sz.riskReal.toFixed(2)} incl. fees, stop ${x.stop}, ${parts.length} TP${parts.length > 1 ? 's' : ''}${marginNote}` };
}

// Every minute (from lib/stopmove.js): a waiting pullback limit. P = the open position on this coin or undefined.
async function handlePending(B, email, sym, pl, P, redis) {
  if (pl.we) { const WE = require('./waitentry.js'), r = await WE.tick(B, email, sym, redis); if (r.wait) WE.follow(B, email, sym, redis); return r; } // Dec 26: waiting entry, backup of its own quick look
  const long = pl.side === 'LONG', drop = () => redis([['HDEL', 'amv:p:' + email, sym]]);
  const note = async (a) => { const at = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    try { await redis([['LPUSH', 'aut:log:' + email, JSON.stringify(Object.assign({ at, sym }, a))], ['LTRIM', 'aut:log:' + email, '0', '49']]); } catch (e) {} return Object.assign({ sym }, a); };
  if (P) { // filled (fully or partly): stop the rest of the entry, then protect what we hold
    try { await B.req('DELETE', '/fapi/v1/order', { symbol: sym, orderId: pl.orderId }); } catch (e) {}
    const P2 = (await B.req('GET', '/fapi/v2/positionRisk', { symbol: sym })).find(p => +p.positionAmt !== 0) || P;
    if ((+P2.positionAmt > 0) !== long) { await drop(); return note({ skip: 'pullback: open position is the other side, plan removed' }); }
    const ex = await B.req('GET', '/fapi/v1/exchangeInfo', {}, false), s0 = ex.symbols.find(z => z.symbol === sym);
    const f = n => (s0 && s0.filters.find(z => z.filterType === n)) || {};
    const inf = { tick: String(f('PRICE_FILTER').tickSize), step: String(f('LOT_SIZE').stepSize), minQty: +f('LOT_SIZE').minQty, minNot: +(f('MIN_NOTIONAL').notional || 5) };
    const qty = Math.abs(+P2.positionAmt), ep = +P2.entryPrice;
    let pr; try { pr = await protect(B, sym, long, qty, { stop: pl.sl, tp1: pl.tp1, tp2: pl.tp2, tp3: pl.tp3, plan: pl.plan, w1: pl.w1 || 0 }, inf, ep); } catch (e) { await drop(); return note({ error: 'pullback filled but ' + e.message }); }
    Object.assign(pl, { pending: 0, entry: ep, stopId: pr.stopId, tpIds: pr.tpIds, tpv: 2, stage: 0, at: Date.now() }); // Dec 16: tp1-3 stay the alert's levels (were cut to the placed parts)
    await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify(pl)]]); await saveRisk(redis, email, sym, qty * Math.abs(ep - pl.sl) / lhOf(pl));
    return note({ placed: `✅ pullback limit FILLED: ${pl.side} ${qty} @ ${ep}, stop ${pl.sl} and ${pr.parts.length} TP${pr.parts.length > 1 ? 's' : ''} set` });
  }
  let st = ''; try { st = (await B.req('GET', '/fapi/v1/order', { symbol: sym, orderId: pl.orderId })).status || ''; } catch (e) { st = ''; }
  if (/CANCELED|EXPIRED|REJECTED/.test(st) || st === 'FILLED') {
    // Dec 23: the positions were read before the order, so it may have filled (or partly filled) in between. Look again before the plan is dropped, or the
    // trade stays open without a stop until the take-over finds it 2 minutes later. A failed read throws: the plan stays and the next minute tries again.
    const now2 = (await B.req('GET', '/fapi/v2/positionRisk', { symbol: sym })).find(p => +p.positionAmt !== 0);
    if (now2) return handlePending(B, email, sym, pl, now2, redis);
    await drop(); return note({ skip: `pullback limit ${st.toLowerCase()}${st === 'FILLED' ? ' and already closed' : ''}, plan removed` }); }
  if (!st) return { sym, wait: 'pullback limit: order status not readable, retry next minute' };
  const mk = +(await B.req('GET', '/fapi/v1/premiumIndex', { symbol: sym }, false)).markPrice;
  const ranAway = pl.tp2 && (long ? mk >= pl.tp2 : mk <= pl.tp2);
  let ds = false; if (DAY_STOP_R > 0) try { ds = (await redis([['GET', 'aut:dstop:' + email]]))[0] === today(); } catch (e) {} // a waiting entry is a new trade too
  if (ranAway || ds || Date.now() > (pl.expires || 0)) {
    try { await B.req('DELETE', '/fapi/v1/order', { symbol: sym, orderId: pl.orderId }); } catch (e) {
      const again = (await B.req('GET', '/fapi/v2/positionRisk', { symbol: sym })).find(p => +p.positionAmt !== 0);
      if (again) return handlePending(B, email, sym, pl, again, redis); // it filled in the meantime
    }
    await drop();
    return note({ skip: ranAway ? `⏭️ pullback limit cancelled: price reached TP2 (${pl.tp2}) without coming back to ${pl.entry}` : ds ? '🛑 waiting limit cancelled: the day stop was hit today' : `⌛ pullback limit cancelled: not filled in ${pl.waitMin || LIM.pullbackMin} min` });
  }
  return { sym, wait: `pullback limit @ ${pl.entry} waiting (mark ${mk}, ${Math.max(0, Math.round((pl.expires - Date.now()) / 60000))} min left)` };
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
        let free = null; // Dec 24: Wild Coin Short, Big Candle (lib/livetrade.js) and this bot never trade the same coin at once
        try { free = await require('./spotown.js').holdAll(x.sym); log.push(free ? await placeFor(email, key, cfg, x, info || {}, redis) : { sym: x.sym, skip: 'Another bot of yours has a trade on this coin' }); } catch (e) { log.push({ sym: x.sym, error: String(e.message || e) }); } finally { if (free) free(); }
      }
    }
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    if (log.length) await redis([...log.map(a => ['LPUSH', 'aut:log:' + email, JSON.stringify(Object.assign({ at: stamp }, a))]), ['LTRIM', 'aut:log:' + email, '0', '49']]);
    log.forEach(a => res.actions.push(Object.assign({ user: res.users }, a)));
  }
  return res;
}

module.exports = { sideOff, warnTg, riskOnce, baseRisk, exitRules, dayPnl, dayRows, sumPnl, dayStop, dayR, saveRisk, DAY_STOP_R, runAutoTrade, handlePending, LIM, sizeFor, protect, TP_TRIGGER };
