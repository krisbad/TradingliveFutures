// WEEKLY STRONG-WEAK BASKET WITH REAL ORDERS (Dec 23, owner: "start building the live version, switched off"). OFF unless SW_LIVE is set in the VPS .env.
//   SW_LIVE=plan   real account read, orders worked out and sent to Telegram, NOTHING is ordered
//   SW_LIVE=1      trades. Only with 15m auto-trade off, one-way mode, and exactly one account with the stop-mover on (or SW_LIVE_EMAIL)
//   SW_LIVE=close  closes everything this file opened and stops
//   unset          nothing runs. Positions still open then stay open: one Telegram warning a day says so. To get out use close first
// Rules (scripts/calm.js "10 coins each side"): Monday 00:00 UTC, the 30 biggest coins by 30-day volume, places by the last 1, 2 and 4 weeks added up, buy the 10
// strongest, short the 10 weakest, equal money, one week. Backtest 2020-Nov 26, 1x: +46 | +38 | -1 | -2 | +6 | +120 | +49% a year, worst fall 26%.
// NO take-profits (they turned it into a loss) and no stop per coin. Loss limits: the week at -20% of the money in it = all closed until next Monday; 35% under
// the best total = all closed and off. Coins whose minimum order is too big for the account (BTC, ETH), or that the owner already holds, are left out before ranking.
// Money in it = futures balance x SW_LIVE_SIZE (0.5; at most 1). SW_LIVE_N = coins a side (10). lib/swown.js keeps the rest of the bot away from these coins.
// It works by comparing: saved target amount against what Binance shows, once a minute, difference ordered. So a lost answer or a restart never doubles an order.
// Redis: swl:state (week, targets, results), swl:own (coins), swl:fills (last 200 fills against the price aimed at), swl:lock.
'use strict';
const crypto = require('crypto'), SW = require('./strongweak.js'), OWN = require('./swown.js');
const DAY = 864e5, WEEK = 7 * DAY, OPEN_FOR = 6 * 3600e3, WEEK_STOP = 20, TOTAL_STOP = 35, TRIES = 5, MIN = 60e3;
const num = (v, d, a, b) => { const x = v === undefined || v === '' ? d : +v; return Number.isFinite(x) ? Math.max(a, Math.min(b, x)) : d; };
const cfg = () => ({ mode: String(process.env.SW_LIVE || '').trim().toLowerCase(), size: num(process.env.SW_LIVE_SIZE, 0.5, 0.05, 1), n: Math.round(num(process.env.SW_LIVE_N, 10, 5, 10)) });
const nm = s => s.replace(/USDT$/, ''), pc = v => (v > 0 ? '+' : '') + v.toFixed(1) + '%';
const decs = s => { const t = String(s).replace(/0+$/, ''); return t.includes('.') ? t.split('.')[1].length : 0; };

// big = SW.biggest(): [{ s, o, at }] by volume. Signed money per coin.
function choose(big, n, bad) {
  const c = SW.places(big.filter(x => !bad(x)).slice(0, 30)); if (c.length < 2 * n + 5) return null;
  return { L: c.slice(0, n).map(x => x.s), S: c.slice(-n).map(x => x.s) };
}
let info = null, infoAt = 0;
async function filters(B) {
  if (info && Date.now() - infoAt < 6 * 3600e3) return info; const out = {}; for (const s of (await B.req('GET', '/fapi/v1/exchangeInfo', {}, false)).symbols) { const f = n => s.filters.find(z => z.filterType === n) || {}, m = f('MARKET_LOT_SIZE'), l = f('LOT_SIZE');
    out[s.symbol] = { step: Math.max(+l.stepSize || 0, +m.stepSize || 0), dq: decs(+m.stepSize > +l.stepSize ? m.stepSize : l.stepSize), minQty: Math.max(+l.minQty || 0, +m.minQty || 0), max: Math.min(+l.maxQty || Infinity, +m.maxQty || Infinity), min: +(f('MIN_NOTIONAL').notional) || 5 }; }
  info = out; infoAt = Date.now(); return out;
}
const least = (i, px) => Math.ceil(Math.max(i.min * 1.03 / px, i.minQty) / i.step - 1e-9) * i.step * px; // smallest order in $ in whole steps, with a little room for a price move
const positions = async B => { const o = {}; for (const p of await B.req('GET', '/fapi/v2/positionRisk')) if (+p.positionAmt !== 0) o[p.symbol] = p; return o; };

// Orders still needed to get from the real positions to the target. A coin on the other side is closed first and opened the minute after.
function todo(target, pos, own, F, price) {
  const out = []; for (const s of new Set([...Object.keys(target), ...own])) {
    const want = target[s] || 0, have = pos[s] ? +pos[s].positionAmt : 0, i = F[s]; if (!i || !(price[s] > 0)) continue;
    if (have && (!want || Math.sign(want) !== Math.sign(have))) { out.push({ s, q: -have, reduce: true }); continue; }
    const d = want - have; if (!want || (have && Math.abs(d) < 0.2 * Math.abs(want))) continue;     // kept coins are only resized when 20% off
    const reduce = Math.abs(want) < Math.abs(have), q = Math.floor(Math.abs(d) / i.step + 1e-6) * i.step; if (q < i.minQty || (!reduce && q * price[s] < i.min)) continue;
    out.push({ s, q: Math.sign(d) * q, reduce }); }
  return out.sort((a, b) => (b.reduce ? 1 : 0) - (a.reduce ? 1 : 0));                                   // closing first: frees margin
}
async function order(B, redis, o, F, aim) {
  const i = F[o.s], p = { symbol: o.s, side: o.q > 0 ? 'BUY' : 'SELL', type: 'MARKET', quantity: Math.min(Math.abs(o.q), i.max).toFixed(i.dq), newOrderRespType: 'RESULT' }; if (o.reduce) p.reduceOnly = 'true';
  const r = await B.req('POST', '/fapi/v1/order', p), got = +r.avgPrice || 0;
  if (got && aim > 0) { try { await redis([['LPUSH', 'swl:fills', JSON.stringify({ t: Date.now(), s: o.s, side: p.side, q: p.quantity, aim, got, slip: +((o.q > 0 ? got / aim - 1 : 1 - got / aim) * 100).toFixed(3) })], ['LTRIM', 'swl:fills', '0', '199']]); } catch (e) {} }
}
// profit of the week in $ so far: open coins at today's price, closed ones with what was saved when they were closed
const weekPnl = (st, pos) => Object.values(st.gone || {}).reduce((a, v) => a + v, 0) + Object.entries(st.px0 || {}).reduce((a, [s, p0]) => { const P = pos[s]; return P && !(st.gone && s in st.gone) ? a + +P.positionAmt * (+P.markPrice - p0) : a; }, 0);

async function closeAll(B, redis, pos, own, F) { // returns the coins still open
  const left = []; for (const s of own) { if (!pos[s]) { await OWN.drop(redis, s); continue; } try { await order(B, redis, { s, q: -+pos[s].positionAmt, reduce: true }, F, +pos[s].markPrice); left.push(s); } catch (e) { left.push(s); console.error('[swlive] close ' + s + ': ' + e.message); } } return left;
}
let warned = 0, busy = false, quiet = {};
async function run(redis, loadKey, send, now = Date.now(), deps = {}) {
  const c = cfg(); if (busy) return { skipped: 'busy' };
  if (!['1', 'plan', 'close'].includes(c.mode)) { if (now - warned < DAY) return null; warned = now; const own = await OWN.load(true); if (own.size) await send(`⚠️ WEEKLY BASKET is switched off but still holds ${own.size} coins (${[...own].map(nm).join(', ')}). The bot leaves them alone. Set SW_LIVE=close to close them.`); return null; }
  if (c.mode === 'plan' && (await OWN.load(true)).size) c.mode = '1x'; // plan only means no new week; coins from an earlier week are still watched
  busy = true; const tok = crypto.randomBytes(8).toString('hex'); let lock = false;
  const say = async (k, t, every = DAY) => { if (now - (quiet[k] || 0) < every) return; quiet[k] = now; await send(t); };
  try {
    const [l, raw, amv, aut] = await redis([['SET', 'swl:lock', tok, 'NX', 'EX', '240'], ['GET', 'swl:state'], ['SMEMBERS', 'amv:on'], ['SMEMBERS', 'aut:on']]); if (l !== 'OK') return { skipped: 'another run is busy' }; lock = true;
    let st = raw ? JSON.parse(raw) : {}; const save = () => redis([['SET', 'swl:state', JSON.stringify(st)]]), w = SW.monday(now), own = await OWN.load(true);
    const email = st.email || process.env.SW_LIVE_EMAIL || (new Set([...(amv || []), ...(aut || [])]).size === 1 ? [...(amv || []), ...(aut || [])][0] : ''); if (!email) { await say('acc', '⚠️ WEEKLY BASKET: it is not clear which account to use, nothing is traded.'); return { error: 'which account?' }; }
    const active = own.size > 0, inWindow = now >= w + 2 * MIN && now < w + OPEN_FOR, due = c.mode === '1' && st.week !== w && inWindow && !st.off, planDue = c.mode === 'plan' && st.planWeek !== w && inWindow;
    if (c.mode === 'plan' ? !planDue : c.mode === 'close' ? !active && !st.off : !active && !due && !st.open) return null; // nothing to do: no call to Binance
    const key = await loadKey(email); if (!key) throw new Error('no saved Binance key');
    const B = deps.client ? deps.client(key) : require('./stopmove.js').client(key, true); await B.sync(); const F = await filters(B); let pos = await positions(B);

    if (c.mode === 'close') { const left = await closeAll(B, redis, pos, OWN_LIST(own), F); if (!left.length) { st = { email, off: '', cum: st.cum, top: st.cum, log: st.log }; await save(); await send('✅ WEEKLY BASKET: everything is closed.'); } return { closing: left }; }

    if (c.mode !== 'plan' && active && !due) { // watch the week
      if (!st.open && !st.flat) { const g = OWN_LIST(own).filter(s => !pos[s]); if (g.length) { const m = Object.fromEntries((await B.req('GET', '/fapi/v1/premiumIndex', {}, false)).map(x => [x.symbol, +x.markPrice])); for (const s of g) { st.gone[s] = (st.target[s] || 0) * ((m[s] || st.px0[s] || 0) - (st.px0[s] || 0)); await OWN.drop(redis, s); } await save(); } } // closed by hand in Binance: counted, not opened again
      const p = weekPnl(st, pos), pct = st.money > 0 ? p / st.money * 100 : 0, tot = (st.cum || 0) + pct, top = Math.max(st.top || 0, st.cum || 0);
      const why = st.flat ? '' : pct <= -WEEK_STOP ? 'week' : top - tot >= TOTAL_STOP ? 'total' : '';
      if (why) { st.flat = why; st.open = 0; st.target = {}; st.end = pct; if (why === 'total') st.off = 'loss limit'; await save(); await send(why === 'total' ? `🛑 WEEKLY BASKET: ${pc(tot - top)} under its best. Closing everything and switching off. To start again, tell Claude.` : `🛑 WEEKLY BASKET: ${pc(pct)} this week, the limit is -${WEEK_STOP}%. Closing everything until next Monday.`); }
      if (st.flat) { const left = await closeAll(B, redis, pos, OWN_LIST(await OWN.load()), F); return { flat: st.flat, left: left.length }; }
      st.last = pct;
    }
    if (due || planDue) { // new week: pick, size, save. Orders come below, from the difference
      const dual = await B.req('GET', '/fapi/v1/positionSide/dual'), stop = String(dual.dualSidePosition) === 'true' ? 'Binance is in hedge mode, it needs one-way mode' : (aut || []).includes(email) ? '15m auto-trade is on, switch it off first' : '';
      if (stop && c.mode === '1') { await say('stop' + w, `⚠️ WEEKLY BASKET did not start: ${stop}. It tries again until 9am today.${active ? ' Last week’s coins stay open until then.' : ''}`); return { error: stop }; }
      const acc = await B.req('GET', '/fapi/v2/account'), eq = +acc.totalMarginBalance, money = eq * c.size, slot = money / (2 * c.n);
      const big = SW.biggest(await (deps.rows ? deps.rows(w) : SW.rows(w)), w), foreign = s => pos[s] && !own.has(s), small = x => !F[x.s] || least(F[x.s], x.o) > slot, set = choose(big, c.n, x => small(x) || foreign(x.s));
      const out30 = big.slice(0, 30).filter(small).map(x => nm(x.s));
      if (!set || out30.length > 6) { const need = Math.ceil(big.slice(0, 30).filter(x => F[x.s]).map(x => least(F[x.s], x.o)).sort((a, b) => a - b)[23] * 2 * c.n / c.size); await say('small' + w, `⚠️ WEEKLY BASKET: $${eq.toFixed(0)} in the futures wallet is not enough. ${c.n} coins a side at ${c.size}x need about $${need}.${active ? ' Last week’s coins stay open.' : ''}`); if (planDue) { st.planWeek = w; await save(); } return { error: 'balance', need }; }
      const px = Object.fromEntries((await B.req('GET', '/fapi/v1/premiumIndex', {}, false)).map(x => [x.symbol, +x.markPrice])), target = {};
      for (const [d, list] of [[1, set.L], [-1, set.S]]) for (const s of list) { const i = F[s]; target[s] = +(d * Math.floor(slot / px[s] / i.step + 1e-6) * i.step).toFixed(i.dq); }
      const txt = [`🟢 Buy: ${set.L.map(nm).join(', ')}`, `🔴 Short: ${set.S.map(nm).join(', ')}`, `$${slot.toFixed(2)} each, $${money.toFixed(0)} in total (${c.size}x of $${eq.toFixed(0)})${out30.length ? `. Left out, minimum too big: ${out30.join(', ')}` : ''}`];
      if (planDue) { st.email = email; st.planWeek = w; await save(); await send(['📋 WEEKLY BASKET, plan only, NOTHING ordered', '', ...txt].join('\n')); return { plan: target }; }
      let res = null; if (st.week && st.money > 0) { res = st.flat ? st.end : weekPnl(st, pos) / st.money * 100; st.cum = +((st.cum || 0) + res).toFixed(3); st.top = Math.max(st.top || 0, st.cum); st.log = [...(st.log || []), { week: st.week, r: +res.toFixed(2) }].slice(-60); }
      st = { email, week: w, money, target, px0: Object.fromEntries(Object.keys(target).map(s => [s, px[s]])), open: now, tries: {}, gone: {}, cum: st.cum || 0, top: st.top || 0, log: st.log || [], planWeek: st.planWeek }; await save();
      await send(['📊 WEEKLY BASKET, real orders', ...(res === null ? [] : ['', `Last week: ${pc(res)} on the money in it, before fees and funding. So far ${pc(st.cum)} in ${st.log.length} weeks.`]), '', ...txt].join('\n'));
    }
    if (!st.open) return { week: st.week, pct: st.last };
    // ordering: at most 30 minutes, then what is missing stays missing for the week
    const mine = await OWN.load(), price = Object.fromEntries(Object.keys(F).map(s => [s, 0])); for (const x of await B.req('GET', '/fapi/v1/premiumIndex', {}, false)) price[x.symbol] = +x.markPrice;
    const list = todo(st.target, pos, OWN_LIST(mine), F, price).filter(o => (st.tries[o.s] || 0) < TRIES || o.reduce), bad = [];
    for (const s of mine) if (!pos[s] && !st.target[s]) await OWN.drop(redis, s);
    if (!list.length || now - st.open > 30 * MIN) { const miss = Object.keys(st.target).filter(s => !pos[s]), over = OWN_LIST(mine).filter(s => pos[s] && !st.target[s]); if (over.length && now - st.open < 6 * 3600e3) { for (const s of over) try { await order(B, redis, { s, q: -+pos[s].positionAmt, reduce: true }, F, price[s]); } catch (e) {} return { over }; }
      st.open = 0; for (const s of miss) if (mine.has(s)) await OWN.drop(redis, s); await save(); await send(`✅ WEEKLY BASKET: ${Object.keys(st.target).length - miss.length} of ${Object.keys(st.target).length} coins are open.${miss.length ? ' Not opened: ' + miss.map(s => nm(s) + (st.err && st.err[s] ? ` (${st.err[s]})` : '')).join(', ') : ''}`); return { done: true, miss }; }
    for (const o of list) { st.tries[o.s] = (st.tries[o.s] || 0) + 1; }
    await save();
    for (const o of list) { try {
      if (!o.reduce) { if (!mine.has(o.s)) { if (pos[o.s]) throw new Error('you already hold it'); await OWN.add(redis, o.s); } if (!pos[o.s]) try { await B.req('POST', '/fapi/v1/leverage', { symbol: o.s, leverage: 3 }); } catch (e) {} }
      await order(B, redis, o, F, price[o.s]); } catch (e) { bad.push(o.s); (st.err = st.err || {})[o.s] = String(e.message || e).slice(0, 60); } }
    if (bad.length) await save(); return { ordered: list.length - bad.length, bad };
  } finally { busy = false; if (lock) { try { if ((await redis([['GET', 'swl:lock']]))[0] === tok) await redis([['DEL', 'swl:lock']]); } catch (e) {} } }
}
const OWN_LIST = o => [...o];
module.exports = { run, choose, todo, weekPnl, cfg, _reset: () => { info = null; warned = 0; quiet = {}; busy = false; } };
