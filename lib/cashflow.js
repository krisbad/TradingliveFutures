// MONEY IN AND OUT (Dec 26, owner): deposits and withdrawals for the Account page, read with the saved Binance key.
// READ ONLY: every call here is a GET to one of the paths below. Nothing in this file can move money, and the key needs no withdrawal permission.
//   crypto deposits and withdrawals (90 days a call, a year back), P2P orders (30 days a call, Binance keeps 6 months), card purchases, bank deposits and withdrawals.
// What was read stays in Redis (cash:<email>), so P2P orders older than 6 months are kept from now on. Moves between your own wallets are not money in or out, so they are not read.
//   check: deposits minus withdrawals against what is in all wallets now, with the futures result of the year (from the History tab's store, hinc:<email>) in between.
'use strict';
const crypto = require('crypto');
const B = 'https://api.binance.com', DAY = 864e5, YEAR = 356 * DAY, FRESH = 10 * 6e4;
const STABLE = new Set(['USDT', 'USDC', 'FDUSD', 'BUSD', 'TUSD', 'DAI', 'USD1', 'USD']);
const P = { d: '/sapi/v1/capital/deposit/hisrec', w: '/sapi/v1/capital/withdraw/history', p: '/sapi/v1/c2c/orderMatch/listUserOrderHistory', c: '/sapi/v1/fiat/payments', b: '/sapi/v1/fiat/orders', y: '/sapi/v1/pay/transactions' }, WALLETS = '/sapi/v1/asset/wallet/balance';
const NAME = { d: 'crypto deposits', w: 'crypto withdrawals', p: 'P2P', c: 'card purchases', b: 'bank transfers', y: 'Binance Pay' };

function client(k, F = fetch) {
  let off = null;
  return async (path, q) => {
    if (!Object.values(P).includes(path) && path !== WALLETS) throw new Error('not allowed');
    if (off === null) { try { const t = await (await F(B + '/api/v3/time', { signal: AbortSignal.timeout(8000) })).json(); off = t.serverTime > 0 ? t.serverTime - Date.now() : 0; } catch (e) { off = 0; } }
    let qs = Object.entries({ ...q, recvWindow: 10000, timestamp: Date.now() + off }).map(([a, b]) => `${a}=${encodeURIComponent(b)}`).join('&');
    qs += '&signature=' + crypto.createHmac('sha256', k.secret).update(qs).digest('hex');
    const r = await F(B + path + '?' + qs, { method: 'GET', headers: { 'X-MBX-APIKEY': k.key }, signal: AbortSignal.timeout(12000) }), j = await r.json().catch(() => null);
    if (r.status !== 200 || !j || (j.code && !['000000', '0'].includes(String(j.code)))) throw new Error((j && (j.msg || j.message)) || 'Binance ' + r.status);
    return j;
  };
}
const wins = (now, size, n) => Array.from({ length: n }, (_, i) => [now - (i + 1) * size + 1, now - i * size]); // newest first
const utc = s => Date.parse(String(s).replace(' ', 'T') + 'Z');

// one record: dir in/out, kind, amt + coin, usdt (null = no price), fiat (what was really paid, if any), ok = finished
const read = {
  async d(req, now, full) {
    const out = []; for (const [a, b] of wins(now, 89 * DAY, full ? 1 : 4)) for (let o = 0; ; o += 1000) { const l = await req(P.d, { startTime: a, endTime: b, limit: 1000, offset: o });
      for (const x of l) if ([0, 1, 6].includes(+x.status)) out.push({ id: 'd' + (x.id || x.txId), t: +x.insertTime, dir: 'in', kind: 'crypto', amt: +x.amount, coin: x.coin, net: x.network, ok: +x.status > 0 }); if (l.length < 1000) break; }
    return out;
  },
  async w(req, now, full) {
    const out = []; for (const [a, b] of wins(now, 89 * DAY, full ? 1 : 4)) for (const x of await req(P.w, { startTime: a, endTime: b, limit: 1000 }))
      if ([0, 2, 4, 6].includes(+x.status)) out.push({ id: 'w' + x.id, t: utc(x.applyTime), dir: 'out', kind: 'crypto', amt: +x.amount, coin: x.coin, net: x.network, fee: +x.transactionFee || 0, ok: +x.status === 6 });
      else out.push({ id: 'w' + x.id, gone: 1 });
    return out;
  },
  async p(req, now, full) {
    const out = []; for (const tradeType of ['BUY', 'SELL']) for (const [a, b] of wins(now, 29 * DAY, full ? 1 : 6)) for (let page = 1; page < 30; page++) {
      const l = (await req(P.p, { tradeType, startTimestamp: a, endTimestamp: b, page, rows: 100 })).data || [];
      for (const x of l) if (x.orderStatus === 'COMPLETED') out.push({ id: 'p' + x.orderNumber, t: +x.createTime, dir: tradeType === 'BUY' ? 'in' : 'out', kind: 'P2P', amt: +x.amount, coin: x.asset, fiat: [+x.totalPrice, x.fiat], ok: true });
      if (l.length < 100) break; }
    return out;
  },
  async c(req, now, full) { // purchases paid from the fiat balance are left out: that money was already counted when it came in by bank
    const l = (await req(P.c, { transactionType: 0, beginTime: now - (full ? 89 * DAY : YEAR), endTime: now, rows: 500 })).data || [];
    return l.filter(x => x.status === 'Completed' && !/cash balance/i.test(x.paymentMethod || '')).map(x => ({ id: 'c' + x.orderNo, t: +x.createTime, dir: 'in', kind: 'card', amt: +x.obtainAmount, coin: x.cryptoCurrency, fiat: [+x.sourceAmount, x.fiatCurrency], ok: true }));
  },
  async b(req, now, full) {
    const out = []; for (const tt of [0, 1]) for (const x of (await req(P.b, { transactionType: tt, beginTime: now - (full ? 89 * DAY : YEAR), endTime: now, rows: 500 })).data || [])
      if (/^(successful|finished)$/i.test(x.status)) out.push({ id: 'b' + x.orderNo, t: +x.createTime, dir: tt ? 'out' : 'in', kind: 'bank', amt: +x.amount, coin: x.fiatCurrency, fiat: [+x.amount, x.fiatCurrency], ok: true });
    return out;
  },
  async y(req, now, full) { // sent to or received from other people and shops; paid by card (wallet 4, 6) is not from the balance
    const out = []; for (const [a, b] of wins(now, 89 * DAY, full ? 1 : 4)) for (let end = b, n = 0; end > a && n < 20; n++) { const l = (await req(P.y, { startTime: a, endTime: end, limit: 100 })).data || [];
      for (const x of l) if (+x.amount && ![4, 6].includes(+x.walletType)) out.push({ id: 'y' + x.transactionId + (+x.amount > 0 ? '+' : '-'), t: +x.transactionTime, dir: +x.amount > 0 ? 'in' : 'out', kind: 'Pay', amt: Math.abs(+x.amount), coin: x.currency, ok: true });
      if (l.length < 100) break; end = Math.min(end - 1, ...l.map(x => +x.transactionTime)); }
    return out;
  },
};
// the same money seen twice: a bank deposit and, within 2 hours, a purchase of the same amount paid with it
const twice = (rows) => { const bank = rows.filter(r => r.kind === 'bank' && r.dir === 'in'), used = new Set(); return new Set(rows.filter(r => r.kind === 'card' && r.fiat).filter(r => { const m = bank.find(b => !used.has(b.id) && b.fiat[1] === r.fiat[1] && Math.abs(b.fiat[0] - r.fiat[0]) <= 0.01 * r.fiat[0] && Math.abs(b.t - r.t) < 72e5); if (m) used.add(m.id); return m; }).map(r => r.id)); };
async function wallets(k, F) { // everything in Binance now, in USDT (Binance answers in BTC)
  try { const l = await client(k, F)(WALLETS, {}), px = +(await (await F(B + '/api/v3/ticker/price?symbol=BTCUSDT', { signal: AbortSignal.timeout(8000) })).json()).price; if (!Array.isArray(l) || !(px > 0)) return null;
    const w = l.map(x => [String(x.walletName), +x.balance * px]).filter(x => x[1] >= 0.01).map(x => [x[0], +x[1].toFixed(2)]); return { total: +w.reduce((a, x) => a + x[1], 0).toFixed(2), list: w }; } catch (e) { return null; }
}
async function price(row, kesRate, memo, F) { // USDT value on the day itself
  if (STABLE.has(row.coin)) return row.amt; if (row.coin === 'KES') return kesRate > 0 ? row.amt / kesRate : null;
  const day = Math.floor(row.t / DAY) * DAY, id = row.coin + day;
  if (!(id in memo)) { try { const j = await (await F(`${B}/api/v3/klines?symbol=${encodeURIComponent(row.coin)}USDT&interval=1d&startTime=${day}&limit=1`, { signal: AbortSignal.timeout(8000) })).json(); memo[id] = Array.isArray(j) && j[0] && +j[0][0] === day ? +j[0][4] : null; } catch (e) { memo[id] = null; } }
  return memo[id] ? row.amt * memo[id] : null;
}
async function cashflow(redis, email, k, { now = Date.now(), F = fetch, kes = 0 } = {}) {
  if (k.net === 'test') throw new Error('Only for a live Binance key.');
  const key = 'cash:' + email, hint = crypto.createHash('sha256').update(k.key).digest('hex').slice(0, 12); let c = null, inc = null; try { const g = await redis([['GET', key], ['GET', 'hinc:' + email]]); c = JSON.parse(g[0] || 'null'); inc = JSON.parse(g[1] || 'null'); } catch (e) {}
  if (!c || c.hint !== hint) c = { rows: {}, full: {}, bad: {}, at: 0, hint }; if (c.v !== 2) { c.v = 2; c.at = 0; } // 2 = with Binance Pay
  if (now - c.at >= (Object.keys(c.bad).length ? 9e4 : FRESH)) {
    const req = client(k, F), memo = {}, bad = {};
    await Promise.all(Object.keys(read).map(async s => { // each source on its own: one that fails does not hide the others
      try { for (const r of await read[s](req, now, c.full[s] && now - c.full[s] < 25 * DAY)) { if (r.gone) delete c.rows[r.id]; else c.rows[r.id] = { ...r, usdt: c.rows[r.id] ? c.rows[r.id].usdt : null }; } c.full[s] = now; }
      catch (e) { bad[s] = String(e.message || e).slice(0, 120); }
    }));
    for (const r of Object.values(c.rows)) if (r.usdt == null) { const v = await price(r, kes, memo, F); r.usdt = v == null ? null : +v.toFixed(4); }
    c.bad = bad; c.at = now; await redis([['SET', key, JSON.stringify(c)]]);
  }
  const all = Object.values(c.rows), dup = twice(all), rows = all.filter(r => !dup.has(r.id)).sort((a, b) => b.t - a.t), sum = d => +rows.filter(r => r.ok && r.dir === d).reduce((a, r) => a + (r.usdt || 0), 0).toFixed(2), dep = sum('in'), out = sum('out');
  if (Object.keys(c.bad).length === Object.keys(P).length && !rows.length) throw new Error(Object.values(c.bad)[0]);
  const kinds = {}; for (const r of rows) if (r.ok) { const x = kinds[r.kind] || (kinds[r.kind] = { in: 0, out: 0 }); x[r.dir] += r.usdt || 0; } for (const x of Object.values(kinds)) { x.in = +x.in.toFixed(2); x.out = +x.out.toFixed(2); }
  const w = await wallets(k, F), fut = inc && Array.isArray(inc.rows) && inc.rows.length ? +inc.rows.filter(r => r[0] >= now - YEAR).reduce((a, r) => a + (+r[3] || 0), 0).toFixed(2) : null;
  return { kinds, wallets: w, futures: fut, futFrom: inc && inc.from || null, in: dep, out, net: +(dep - out).toFixed(2), rows: rows.slice(0, 200), count: rows.length, unpriced: rows.filter(r => r.ok && r.usdt == null).length, missing: Object.keys(c.bad).map(s => NAME[s]), at: c.at };
}
module.exports = { cashflow, client, P, twice };
