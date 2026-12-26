// Checks of lib/cashflow.js against a fake Binance and Redis, no network: node scripts/cashflow-test.js
'use strict';
const { cashflow, client } = require('../lib/cashflow.js'), DAY = 864e5, now = Date.UTC(2026, 11, 26, 12); let bad = 0;
const T = (n, c, x) => { if (!c) bad++; console.log((c ? 'ok   ' : 'FAIL ') + n + (c ? '' : ' ' + JSON.stringify(x))); };
const iso = t => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
const D = [{ id: '1', amount: '50', coin: 'USDT', status: 1, insertTime: now - 200 * DAY }, { id: '2', amount: '0.01', coin: 'BNB', status: 1, insertTime: now - 5 * DAY }, { id: '3', amount: '9', coin: 'USDT', status: 0, insertTime: now - 1000 }, { id: '4', amount: '7', coin: 'ZZZ', status: 1, insertTime: now - DAY }];
const W = [{ id: 'a', amount: '20', transactionFee: '1', coin: 'USDT', status: 6, applyTime: iso(now - 100 * DAY) }, { id: 'b', amount: '99', coin: 'USDT', status: 3, applyTime: iso(now - 3 * DAY) }, { id: 'e', amount: '4', coin: 'USDT', status: 4, applyTime: iso(now - DAY) }];
const C = [{ orderNumber: '1', tradeType: 'BUY', asset: 'USDT', fiat: 'KES', amount: '10', totalPrice: '1310', orderStatus: 'COMPLETED', createTime: now - 40 * DAY }, { orderNumber: '2', tradeType: 'SELL', asset: 'USDT', fiat: 'KES', amount: '15', totalPrice: '1950', orderStatus: 'COMPLETED', createTime: now - 2 * DAY }, { orderNumber: '3', tradeType: 'BUY', asset: 'USDT', fiat: 'KES', amount: '500', totalPrice: '9', orderStatus: 'CANCELLED', createTime: now - 2 * DAY }];
const pay = [{ orderNo: '1', obtainAmount: '30', cryptoCurrency: 'USDT', sourceAmount: '31', fiatCurrency: 'USD', status: 'Completed', paymentMethod: 'Credit Card', createTime: now - 9 * DAY }, { orderNo: '2', obtainAmount: '70', cryptoCurrency: 'USDT', status: 'Completed', paymentMethod: 'Cash Balance', createTime: now - 9 * DAY }];
const calls = [], fail = new Set(); let store = {};
const F = async (u, o = {}) => {
  const x = new URL(u), q = Object.fromEntries(x.searchParams), J = (b, s = 200) => ({ status: s, json: async () => b }), rg = (t, a, b) => t >= +a && t <= +b; calls.push([o.method || 'GET', x.pathname, q]);
  for (const f of fail) if (x.pathname.includes(f)) return J({ code: -1003, msg: 'Too many requests' }, 429);
  if (x.pathname.endsWith('/time')) return J({ serverTime: now });
  if (x.pathname.endsWith('klines')) return J(q.symbol === 'BNBUSDT' ? [[+q.startTime, 0, 0, 0, '600']] : { code: -1121 });
  if (q.endTime && x.pathname.includes('capital') && q.endTime - q.startTime >= 90 * DAY || q.endTimestamp - q.startTimestamp > 30 * DAY) return J({ code: -1127, msg: 'range' }, 400);
  if (x.pathname.includes('hisrec')) return J(D.filter(r => rg(r.insertTime, q.startTime, q.endTime)));
  if (x.pathname.includes('withdraw')) return J(W.filter(r => rg(Date.parse(r.applyTime.replace(' ', 'T') + 'Z'), q.startTime, q.endTime)));
  if (x.pathname.includes('c2c')) return J({ code: '000000', data: C.filter(r => r.tradeType === q.tradeType && rg(r.createTime, q.startTimestamp, q.endTimestamp)) });
  if (x.pathname.includes('payments')) return J({ code: '000000', data: pay });
  return J({ code: '000000', data: q.transactionType === '1' ? [{ orderNo: 'z', fiatCurrency: 'KES', amount: '1300', status: 'Successful', createTime: now - 8 * DAY }] : [] });
};
const redis = async cs => cs.map(([c, k, v]) => c === 'GET' ? store[k] || null : (store[k] = v, 'OK')), k = { key: 'K', secret: 'S', net: 'live' }, go = (t = now) => cashflow(redis, 'a@b', k, { now: t, F, kes: 130 });
(async () => {
  let r = await go(); T('in: 50 + 0.01 BNB at 600 + P2P 10 + card 30', r.in === 96, r.in); T('out: 20 + P2P 15 + bank 1300 KES', r.out === 45, r.out); T('net', r.net === 51, r.net);
  T('waiting ones are listed, not counted', r.rows.filter(x => !x.ok).length === 2); T('rejected, cancelled and cash balance left out', !r.rows.some(x => ['wb', 'p3', 'c2'].includes(x.id))); T('coin without a price is reported', r.unpriced === 1, r.unpriced); T('newest first', r.rows.every((x, i, a) => !i || a[i - 1].t >= x.t));
  T('only GET', calls.every(c => c[0] === 'GET')); let n = calls.length; await go(now + 6e4); T('10 minutes from the store', calls.length === n);
  W[2].status = 6; r = await go(now + 11 * 6e4); T('a waiting one that finished is counted once', r.out === 49, r.out); T('later reads only ask for the newest part', calls.slice(n).filter(c => c[1].includes('withdraw')).length === 1);
  store = {}; fail.add('c2c'); r = await go(); T('P2P down: the rest is shown and it says so', r.in === 86 && r.missing.join() === 'P2P', r); fail.clear(); r = await go(now + 2 * 6e4); T('and it is read again soon', r.in === 96 && !r.missing.length, r.in);
  store = {}; ['c2c', 'capital', 'fiat'].forEach(x => fail.add(x)); let e = ''; try { await go(); } catch (x) { e = x.message; } T('all down: an error, not zeros', e === 'Too many requests', e);
  e = ''; try { await client(k, F)('/sapi/v1/capital/withdraw/apply', {}); } catch (x) { e = x.message; } T('a withdrawal cannot be sent', e === 'not allowed');
  console.log(bad ? bad + ' FAILED' : 'all ok'); process.exit(bad ? 1 : 0);
})();
