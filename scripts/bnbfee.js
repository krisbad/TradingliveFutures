#!/usr/bin/env node
// PAY FUTURES FEES IN BNB (10% off).  On the VPS:  cd /opt/bot && node scripts/bnbfee.js        shows the status, changes nothing
//                                                                   node scripts/bnbfee.js on     switches it on (off = back to USDT)
// Binance only gives the discount while there is BNB in the USD-M FUTURES wallet; without it fees are simply taken in USDT again. Places no orders, moves no money.
'use strict';
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '..');
async function run(B, want) {
  const L = [], get = async () => String((await B.req('GET', '/fapi/v1/feeBurn')).feeBurn) === 'true', bal = (await B.req('GET', '/fapi/v2/balance')).find(b => b.asset === 'BNB'), n = bal ? +bal.balance : 0;
  const p = +(await B.req('GET', '/fapi/v1/ticker/price', { symbol: 'BNBUSDT' }, false)).price; let on = await get();
  if (want !== null && want !== on) { await B.req('POST', '/fapi/v1/feeBurn', { feeBurn: String(want) }); on = await get(); if (on !== want) throw new Error('Binance did not change the setting'); L.push('changed just now'); }
  L.push(`pay fees in BNB: ${on ? 'ON' : 'OFF'}`, `BNB in the futures wallet: ${n} (about $${(n * p).toFixed(2)})`);
  L.push(on && n > 0 ? 'READY: fees are taken from this BNB, 10% cheaper' : on ? 'NOT ACTIVE YET: move some BNB from Spot to USD-M Futures' : 'to switch it on: node scripts/bnbfee.js on'); return L;
}
module.exports = { run };
if (require.main === module) (async () => {
  const a = String(process.argv[2] || '').toLowerCase(), want = a === 'on' ? true : a === 'off' ? false : null;
  try { fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n').forEach(l => { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) {}
  const { redis, loadKey } = require('../api/auth.js'), { client } = require('../lib/stopmove.js'), users = (await redis([['SMEMBERS', 'aut:on']]))[0] || [];
  if (!users.length) throw new Error('nobody has auto-trade switched on'); if (users.length > 1 && want !== null) throw new Error(users.length + ' accounts have auto-trade on: nothing changed, tell Claude');
  for (const e of users) { const key = await loadKey(e); if (!key) throw new Error('no saved Binance key'); const B = client(key); await B.sync(); console.log('======== BNB FEES ========\n' + (await run(B, want)).join('\n')); }
  process.exit(0);
})().catch(e => { console.error('stopped: ' + (e.message || e)); process.exit(1); });
