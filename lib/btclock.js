// BTC-warning PROFIT LOCK + AUTO RE-ENTRY (Dec 16, owner's request). Runs from the every-minute result checker (/api/scan?...&only=results),
// right after the stop-mover, for 15m AND 30m trades (plan.iv, or the coin's last alert in Redis 'lastsig'; unknown = 15m).
//
// 1) PROFIT LOCK. While the BTC warning that the 15m Market mood alert shows is ON ("BTC is rising: shorts are dangerous" /
//    "BTC is dropping: longs are dangerous"), every managed position on the dangerous side that was opened BEFORE the warning
//    started and shows more than LOCK_USD (0.3 USDT) unrealized profit is closed at market (reduce-only), its stop/TP orders are
//    cancelled, and the coin goes on the re-entry list. Trades below 0.3 USDT or in loss are NOT touched (owner, Dec 16: keep
//    holding shorts through BTC spikes). The warning state comes from the 15m scan (Redis bw:state, written by marketMood()).
//
// 2) AUTO RE-ENTRY, only for coins on that list and only for users with Auto-trade on. Checked every minute, re-entered at market when ALL hold:
//    - the BTC warning for that side has cleared on a scan AFTER the exit (short: BTC calm or falling; long: BTC calm or rising)
//    - price never touched the plan's stop since the exit, and never reached TP2 (the move would already have played out)
//    - on the alert's own timeframe (15m/30m) the last CLOSED candle is still on the trade's side of SMA20 AND SMA50
//      (short: close below both; long: close above both), the same trend rule as "SMA50 trend ✓" on the alert card
//    - price is 0.5%..3% from the stop (owner's 3% max stop rule; further away = wait for a pullback), and on the right side of it
//    - less than WINDOW_H (4 h) since the exit; after that the coin is dropped
//    Stop = the plan's original stop. Targets = the plan's TP1/TP2/TP3 that are still ahead of price.
//    Size = never more than the quantity that was closed, and never more than the user's normal $ risk (x1.5 for model-KEEP alerts).
//    Re-entries skip the one-trade-per-coin-per-day rule (owner's choice), but each coin gets at most MAX_PER_DAY re-entries a day.
//    The daily loss limit still applies. The re-entered trade is a normal managed trade (stop moves, TP repair, profit lock again).
//
// Switches: env BW_LOCK=0 (all off), BW_REENTRY=0 (lock only, no re-entry), BW_LOCK_USD (0.3), BW_REENTRY_H (4), BW_REENTRY_MAX (2),
// BW_LOCK_IV ("15m,30m"). Checker URL: &bwlock=0 skips this job for that run.
//
// Redis:
//   bw:state             JSON { warn: NONE|SHORTS_DANGEROUS|LONGS_DANGEROUS, ret, since, at } from the 15m scan (expires after 30 min)
//   bwr:<email>          hash sym -> JSON re-entry candidate { side, iv, stop, tp1, tp2, tp3, plan, qty, exitPx, exitAt, pnl, btcRet }
//   bwr:n:<email>:<day>:<sym>   re-entries done today on that coin
//   bwl:lock             one run at a time (50 s)

const { client } = require('./stopmove.js');
const FAPI = 'https://fapi.binance.com';
const { mdFetch } = require('./md.js'); // Dec 20: market data via our websocket server, Binance as fallback

const CFG = () => ({
  on: process.env.BW_LOCK === '1', // Dec 20 (owner): OFF by default, hold through BTC warnings (btcWarnShadow: hold beat close/protect on 15m, 186 trades). BW_LOCK=1 turns it on
  reentry: process.env.BW_REENTRY !== '0',
  lockUsd: isFinite(+process.env.BW_LOCK_USD) && process.env.BW_LOCK_USD ? +process.env.BW_LOCK_USD : 0.3,
  windowH: +process.env.BW_REENTRY_H > 0 ? +process.env.BW_REENTRY_H : 4,
  maxPerDay: process.env.BW_REENTRY_MAX !== undefined && +process.env.BW_REENTRY_MAX >= 0 ? Math.round(+process.env.BW_REENTRY_MAX) : 2,
  ivs: String(process.env.BW_LOCK_IV || '15m,30m').split(',').map(s => s.trim()).filter(Boolean),
  minRoomPct: 0.5,
  maxStopPct: +process.env.BW_REENTRY_MAXSTOP > 0 ? +process.env.BW_REENTRY_MAXSTOP : 3, // owner's rule: a stop is never wider than 3%
});
const DANGER = { SHORT: 'SHORTS_DANGEROUS', LONG: 'LONGS_DANGEROUS' };
const stamp = () => new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const fmt = (p) => { const a = Math.abs(p); return (a >= 1000 ? p.toFixed(2) : a >= 1 ? p.toFixed(4) : a >= 0.01 ? p.toFixed(5) : p.toPrecision(4)).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''); };
const money = v => (v >= 0 ? '+' : '-') + '$' + Math.abs(v).toFixed(2);
const sma = (c, n, i) => { if (i < n - 1) return null; let s = 0; for (let j = i - n + 1; j <= i; j++) s += c[j]; return s / n; };

async function readPlans(redis, key) {
  const raw = (await redis([['HGETALL', key]]))[0] || [], out = {};
  for (let i = 0; i < raw.length; i += 2) { try { out[raw[i]] = JSON.parse(raw[i + 1]); } catch (e) {} }
  return out;
}
async function logFor(redis, email, a) {
  try { await redis([['LPUSH', 'aut:log:' + email, JSON.stringify(Object.assign({ at: stamp() }, a))], ['LTRIM', 'aut:log:' + email, '0', '49']]); } catch (e) {}
}
// timeframe of a plan: its own iv, else the coin's last alert (same side, last 24 h), else 15m
async function ivOf(redis, sym, pl, sigCache) {
  if (pl.iv) return pl.iv;
  if (!(sym in sigCache)) { try { sigCache[sym] = JSON.parse((await redis([['HGET', 'lastsig', sym]]))[0] || 'null'); } catch (e) { sigCache[sym] = null; } }
  const s = sigCache[sym];
  return s && s.side === pl.side && Date.now() - (s.t || 0) < 24 * 3600000 && s.iv ? s.iv : '15m';
}

// Saves a re-entry candidate for a position the bot just closed in profit on a BTC warning (also used by closeOnBtcWarn in lib/stopmove.js)
async function addCandidate(redis, email, sym, pl, P, iv, btcRet) {
  const o = pl.orig || { tp1: pl.tp1, tp2: pl.tp2, tp3: pl.tp3 };
  const c = { side: pl.side, iv, stop: +pl.sl, tp1: +o.tp1 || 0, tp2: +o.tp2 || 0, tp3: +o.tp3 || 0, plan: pl.plan || '', qty: Math.abs(+P.positionAmt),
    exitPx: +P.markPrice, exitAt: Date.now(), pnl: +(+P.unRealizedProfit).toFixed(2), btcRet: btcRet === undefined ? null : btcRet };
  await redis([['HSET', 'bwr:' + email, sym, JSON.stringify(c)], ['EXPIRE', 'bwr:' + email, String(2 * 86400)]]);
  return c;
}

// close at market (reduce-only) first, then cancel its stop/TP orders; if the close fails, the stops stay
async function closeAll(B, sym, long, qty) {
  await B.req('POST', '/fapi/v1/order', { symbol: sym, side: long ? 'SELL' : 'BUY', type: 'MARKET', quantity: String(qty), reduceOnly: 'true' });
  let algos = []; try { algos = await B.req('GET', '/fapi/v1/openAlgoOrders', { symbol: sym }); if (!Array.isArray(algos)) algos = algos.orders || []; } catch (e) {}
  for (const o of algos.filter(o => o.symbol === sym)) { try { await B.req('DELETE', '/fapi/v1/algoOrder', { algoId: o.algoId }); } catch (e) {} }
  try { const oo = await B.req('GET', '/fapi/v1/openOrders', { symbol: sym }); for (const o of oo.filter(o => o.reduceOnly || o.closePosition)) { try { await B.req('DELETE', '/fapi/v1/order', { symbol: sym, orderId: o.orderId }); } catch (e) {} } } catch (e) {}
}

// Is the setup still valid? Returns { ok: true, mk, ahead } or { wait: reason } (check again next minute) or { drop: reason } (give up)
async function checkSetup(c, sym, state, cfg) {
  const long = c.side === 'LONG', better = (a, b) => long ? a > b : a < b;
  if (Date.now() - c.exitAt > cfg.windowH * 3600000) return { drop: `no re-entry within ${cfg.windowH} h of the exit` };
  const r = await mdFetch(`${FAPI}/fapi/v1/klines?symbol=${sym}&interval=${c.iv}&limit=80`);
  if (!r.ok) return { wait: `candles not loaded (HTTP ${r.status})` };
  const k = await r.json(); if (!Array.isArray(k) || k.length < 55) return { wait: 'not enough candles' };
  // stop / TP2 touch test on 1-minute candles since the exit (wicks count), so price action from before the exit is not counted
  const mins = Math.min(1500, Math.ceil((Date.now() - c.exitAt) / 60000) + 1);
  const r1 = await mdFetch(`${FAPI}/fapi/v1/klines?symbol=${sym}&interval=1m&limit=${Math.max(2, mins)}`);
  if (!r1.ok) return { wait: `1m candles not loaded (HTTP ${r1.status})` };
  const since = (await r1.json()).filter(x => +x[0] >= c.exitAt - 60000 && +x[6] >= c.exitAt);
  const touched = (lvl) => lvl > 0 && since.some(x => long ? +x[3] <= lvl : +x[2] >= lvl);    // stop side: long low <= stop, short high >= stop
  const reached = (lvl) => lvl > 0 && since.some(x => long ? +x[2] >= lvl : +x[3] <= lvl);    // target side: long high >= TP, short low <= TP
  if (touched(c.stop)) return { drop: `price reached the stop ${fmt(c.stop)} after the exit, setup broken` };
  const tps = [c.tp1, c.tp2, c.tp3].filter(t => t > 0), tpLate = tps[1] || tps[tps.length - 1];
  if (tpLate && reached(tpLate)) return { drop: `price already reached ${tps[1] ? 'TP2' : 'the last target'} ${fmt(tpLate)} without us, move played out` };
  if (!state) return { wait: 'no BTC reading from the 15m scan yet' };
  if (state.warn === DANGER[c.side]) return { wait: `BTC warning still on (BTC ${state.ret > 0 ? '+' : ''}${state.ret}%)` };
  if ((state.at || 0) <= c.exitAt) return { wait: 'waiting for a fresh BTC reading after the exit' };
  const closed = k.filter(x => +x[6] < Date.now()), cl = closed.map(x => +x[4]), i = cl.length - 1;
  const s20 = sma(cl, 20, i), s50 = sma(cl, 50, i);
  if (s20 === null || s50 === null) return { wait: 'not enough closed candles for SMA20/SMA50' };
  const trendOk = long ? cl[i] > s20 && cl[i] > s50 : cl[i] < s20 && cl[i] < s50;
  if (!trendOk) return { wait: `${c.iv} close ${fmt(cl[i])} not ${long ? 'above' : 'below'} SMA20 ${fmt(s20)} and SMA50 ${fmt(s50)}` };
  const mk = +(await (await mdFetch(`${FAPI}/fapi/v1/premiumIndex?symbol=${sym}`)).json()).markPrice;
  if (!(mk > 0)) return { wait: 'no mark price' };
  if (!better(mk, c.stop)) return { drop: `price ${fmt(mk)} is through the stop ${fmt(c.stop)}` };
  const room = Math.abs(mk - c.stop) / mk * 100;
  if (room < cfg.minRoomPct) return { wait: `price only ${room.toFixed(2)}% from the stop (need ${cfg.minRoomPct}%)` };
  if (room > cfg.maxStopPct) return { wait: `price ${room.toFixed(2)}% from the stop (max ${cfg.maxStopPct}%), waiting for a pullback` };
  const ahead = tps.filter(t => better(t, mk));
  if (!ahead.length) return { drop: 'no target left ahead of price' };
  return { ok: true, mk, ahead, why: `BTC ${state.warn === 'NONE' ? 'calm' : long ? 'rising' : 'falling'} (${state.ret > 0 ? '+' : ''}${state.ret}%), ${c.iv} close still ${long ? 'above' : 'below'} SMA20 and SMA50` };
}

async function reenter(B, email, sym, c, chk, cfg, redis) {
  const { sizeFor, protect, LIM, baseRisk, sideOff } = require('./autotrade.js');
  if (sideOff(c.side)) return { drop: 'auto-trade takes shorts only' }; // Dec 24
  const long = c.side === 'LONG';
  const pos = (await B.req('GET', '/fapi/v2/positionRisk', { symbol: sym })).filter(p => +p.positionAmt !== 0);
  if (pos.length) return { drop: 'a position on this coin is already open' };
  const waiting = await B.req('GET', '/fapi/v1/openOrders', { symbol: sym });
  if (waiting.some(o => !o.reduceOnly && !o.closePosition)) return { wait: 'an entry order is already waiting on this coin' };
  const day = new Date().toISOString().slice(0, 10), nKey = `bwr:n:${email}:${day}:${sym}`;
  const done = +((await redis([['GET', nKey]]))[0] || 0);
  if (done >= cfg.maxPerDay) return { drop: `already re-entered ${done}x today (max ${cfg.maxPerDay})` };
  const bal = (await B.req('GET', '/fapi/v2/balance')).find(b => b.asset === 'USDT');
  const wallet = bal ? +bal.balance : 0, avail = bal ? +bal.availableBalance : 0;
  const now = new Date(), day0 = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const A = require('./autotrade.js'), rows = await A.dayRows(B, day0), pnl = rows ? A.sumPnl(rows) : null; if (pnl === null) return { wait: "today's PnL could not be read, daily loss limit not checked" };
  const start = wallet - pnl;
  if (start > 0 && pnl <= -start * LIM.dayLossPct / 100) return { drop: `daily loss limit reached (${pnl.toFixed(2)} USDT today)` };
  const [cfgRaw] = await redis([['GET', 'aut:cfg:' + email]]);
  let ucfg = {}; try { ucfg = JSON.parse(cfgRaw || '{}') || {}; } catch (e) {}
  const keep = c.plan === 'keep';
  const riskUsd = Math.min(baseRisk(ucfg, wallet) * (keep ? LIM.keepRiskMult : 1), wallet * (keep ? LIM.keepMaxRiskPct : LIM.maxRiskPct) / 100);
  if (!(riskUsd > 0)) return { drop: 'balance too small' };
  const held = new Set((await B.req('GET', '/fapi/v2/positionRisk')).filter(p => +p.positionAmt !== 0).map(p => p.symbol)), ds = await A.dayStop(redis, email, rows, held, baseRisk(ucfg, start > 0 ? start : wallet)); if (ds) return { drop: ds };
  const ex = await B.req('GET', '/fapi/v1/exchangeInfo', {}, false), s0 = ex.symbols.find(z => z.symbol === sym);
  if (!s0) return { drop: 'coin not found on Binance futures' };
  const f = n => s0.filters.find(z => z.filterType === n) || {};
  const inf = { tick: String(f('PRICE_FILTER').tickSize), step: String(f('LOT_SIZE').stepSize), minQty: +f('LOT_SIZE').minQty, minNot: +(f('MIN_NOTIONAL').notional || 5) };
  const dec = s => { const t = String(s).replace(/0+$/, ''); return t.includes('.') ? t.split('.')[1].length : 0; };
  const rnd = (v, step) => (Math.floor(v / step + 1e-9) * step).toFixed(dec(step));
  const mk = chk.mk, sd = Math.abs(mk - c.stop);
  let lev = LIM.maxLev;
  try { let br = await B.req('GET', '/fapi/v1/leverageBracket', { symbol: sym }); if (Array.isArray(br)) br = br.find(z => z.symbol === sym) || br[0]; const b0 = br && br.brackets && br.brackets[0]; if (b0 && +b0.initialLeverage > 0) lev = Math.min(lev, +b0.initialLeverage); } catch (e) {}
  while (lev > 1 && sd >= mk * (1 / lev - 0.005)) lev--; // stop must hit before liquidation
  const sz = sizeFor(riskUsd, mk, sd, sd, lev, wallet);
  const qty = parseFloat(rnd(Math.min(sz.qty, c.qty), inf.step)); // never bigger than what was closed, never more than the normal $ risk
  if (qty < inf.minQty || qty * mk < inf.minNot) return { drop: `size below Binance minimum (${inf.minNot} USDT)` };
  if (qty * mk / lev > avail) return { wait: `needs ${(qty * mk / lev).toFixed(2)} USDT margin, ${avail.toFixed(2)} available` };
  let marginNote = '';
  try { await B.req('POST', '/fapi/v1/marginType', { symbol: sym, marginType: 'ISOLATED' }); } catch (e) { if (!/4046/.test(e.message)) marginNote = ' ⚠️ cross margin'; }
  await B.req('POST', '/fapi/v1/leverage', { symbol: sym, leverage: lev });
  await redis([['INCR', nKey], ['EXPIRE', nKey, String(26 * 3600)]]); // counted BEFORE the order, so a slow response can never re-enter twice
  try { await B.req('POST', '/fapi/v1/order', { symbol: sym, side: long ? 'BUY' : 'SELL', type: 'MARKET', quantity: qty }); }
  catch (e) { try { await redis([['DECR', nKey]]); } catch (e2) {} throw e; } // order refused: it does not count as a re-entry
  const x = { stop: c.stop, tp1: chk.ahead[0], tp2: chk.ahead[1] || 0, tp3: chk.ahead[2] || 0, plan: c.plan };
  let pr; try { pr = await protect(B, sym, long, qty, x, inf, mk); } catch (e) { return { drop: 're-entered but ' + e.message, error: true }; }
  const P = (await B.req('GET', '/fapi/v2/positionRisk', { symbol: sym })).find(p => +p.positionAmt !== 0);
  const fill = P ? +P.entryPrice : mk;
  await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify({ side: c.side, entry: fill, sl: c.stop, tp1: x.tp1, tp2: x.tp2, tp3: x.tp3, plan: c.plan, tpv: 2, tpIds: pr.tpIds, stopId: pr.stopId,
    stage: 0, at: Date.now(), auto: 1, reentry: 1, iv: c.iv, orig: { tp1: c.tp1, tp2: c.tp2, tp3: c.tp3 }, note: 're-entered after a BTC-warning profit lock' })], ['EXPIRE', 'amv:p:' + email, String(30 * 24 * 3600)]]);
  await A.saveRisk(redis, email, sym, qty * Math.abs(fill - c.stop));
  const real = qty * (sd + mk * LIM.feePct / 100); // $ lost at the stop, fees included
  return { placed: true, qty, fill, lev, risk: real, tps: chk.ahead, marginNote };
}

async function runBtcLock(redis, loadKey, send) {
  const cfg = CFG();
  if (!cfg.on) return { off: 'BW_LOCK not 1 (hold through BTC warnings)' };
  const [lock] = await redis([['SET', 'bwl:lock', '1', 'NX', 'EX', '50']]);
  if (lock !== 'OK') return { skipped: 'another run is busy' };
  const res = { state: null, users: 0, locked: [], reentries: [], waiting: [], dropped: [] };
  const tell = async (text) => { if (send) { try { await send(text); } catch (e) {} } };
  try {
    let state = null; try { state = JSON.parse((await redis([['GET', 'bw:state']]))[0] || 'null'); } catch (e) {}
    res.state = state ? { warn: state.warn, btcRetPct: state.ret, since: state.since ? new Date(state.since).toISOString().slice(11, 16) + ' UTC' : null } : 'no BTC reading (15m scan not run in the last 30 min)';
    const [lockUsers, autoUsers] = await redis([['SUNION', 'amv:on', 'aut:on'], ['SMEMBERS', 'aut:on']]);
    const autoSet = new Set(autoUsers || []), sigCache = {};
    for (const email of (lockUsers || []).slice(0, 50)) {
      res.users++;
      const plans = await readPlans(redis, 'amv:p:' + email);
      const cands = cfg.reentry && autoSet.has(email) ? await readPlans(redis, 'bwr:' + email) : {};
      // ---- 1) profit lock: only while the warning is on, only plans on the dangerous side from before the warning started
      const side = state ? (state.warn === DANGER.SHORT ? 'SHORT' : state.warn === DANGER.LONG ? 'LONG' : null) : null;
      const hit = side ? Object.keys(plans).filter(s => !plans[s].pending && plans[s].side === side && (plans[s].at || 0) < (state.since || 0)) : [];
      if (!hit.length && !Object.keys(cands).length) continue;
      let k; try { k = await loadKey(email); } catch (e) { k = null; }
      if (!k) continue;
      const B = client(k); await B.sync();
      if (hit.length) {
        const pos = (await B.req('GET', '/fapi/v2/positionRisk')).filter(p => +p.positionAmt !== 0);
        for (const sym of hit) {
          const pl = plans[sym], P = pos.find(p => p.symbol === sym), long = side === 'LONG';
          if (!P || (+P.positionAmt > 0) !== long) continue;
          const iv = await ivOf(redis, sym, pl, sigCache);
          if (!cfg.ivs.includes(iv)) continue;
          const u = +P.unRealizedProfit;
          if (!(u > cfg.lockUsd)) continue; // below the lock amount or losing: keep holding
          try { await closeAll(B, sym, long, Math.abs(+P.positionAmt)); }
          catch (e) { await logFor(redis, email, { sym, error: `BTC profit lock failed (${e.message}); stop and TPs left in place` }); res.locked.push({ sym, error: e.message }); continue; }
          await redis([['HDEL', 'amv:p:' + email, sym]]);
          const willRe = cfg.reentry && autoSet.has(email);
          if (willRe) await addCandidate(redis, email, sym, pl, P, iv, state.ret);
          const msg = `🔒 BTC warning profit lock: closed ${pl.side} ${sym} (${iv}) at ${money(u)} · BTC ${state.ret > 0 ? '+' : ''}${state.ret}%`;
          await logFor(redis, email, { sym, placed: msg + (willRe ? ' · watching for a re-entry' : '') });
          res.locked.push({ sym, side: pl.side, iv, pnl: +u.toFixed(2) });
          await tell(`🔒 <b>Profit locked: ${pl.side} ${sym}</b> (${iv})\nClosed at ${money(u)} because BTC turned against it (${state.ret > 0 ? '+' : ''}${state.ret}%).` +
            (willRe ? `\n🔁 Will re-enter if BTC calms and the setup still holds (stop ${fmt(+pl.sl)}, ${cfg.windowH}h window).` : ''));
        }
      }
      // ---- 2) re-entry of coins the lock closed
      const cAll = cfg.reentry && autoSet.has(email) ? await readPlans(redis, 'bwr:' + email) : {};
      for (const sym of Object.keys(cAll)) {
        const c = cAll[sym];
        let chk; try { chk = await checkSetup(c, sym, state, cfg); } catch (e) { chk = { wait: 'check failed: ' + (e.message || e) }; }
        if (chk.ok) { try { chk = Object.assign(chk, await reenter(B, email, sym, c, chk, cfg, redis)); } catch (e) { chk = { wait: 're-entry order failed: ' + (e.message || e) }; } }
        if (chk.placed) {
          await redis([['HDEL', 'bwr:' + email, sym]]);
          const msg = `🔁 re-entered ${c.side} ${sym} (${c.iv}) ${chk.qty} @ ~${fmt(chk.fill)}, ${chk.lev}x, stop ${fmt(c.stop)}, TP ${chk.tps.map(fmt).join(' / ')}, risk ~$${chk.risk.toFixed(2)}${chk.marginNote}`;
          await logFor(redis, email, { sym, placed: msg });
          res.reentries.push({ sym, side: c.side, iv: c.iv, qty: chk.qty, fill: chk.fill });
          await tell(`🔁 <b>Re-entered ${c.side} ${sym}</b> (${c.iv}) @ ${fmt(chk.fill)}\n${chk.why}.\nStop ${fmt(c.stop)} · TP ${chk.tps.map(fmt).join(' / ')} · risk ~$${chk.risk.toFixed(2)}`);
        } else if (chk.drop) {
          await redis([['HDEL', 'bwr:' + email, sym]]);
          await logFor(redis, email, { sym, skip: `re-entry cancelled: ${chk.drop}` });
          res.dropped.push({ sym, why: chk.drop });
          await tell(`⏹️ <b>No re-entry on ${sym}</b> (${c.side}, ${c.iv}): ${chk.drop}.`);
        } else res.waiting.push({ sym, why: chk.wait });
      }
    }
  } finally { await redis([['DEL', 'bwl:lock']]); }
  return res;
}

module.exports = { runBtcLock, addCandidate, checkSetup, CFG, DANGER };
