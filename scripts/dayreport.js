// The daily message by hand: node scripts/dayreport.js [today|yesterday] [send]. Without "send" it only prints. Only reads from Binance and Redis.
'use strict';
const fs = require('fs'), path = require('path'), BOT = process.env.BOT = process.env.BOT || path.join(__dirname, '..');
try { fs.readFileSync(path.join(BOT, '.env'), 'utf8').split('\n').forEach(l => { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) {}
const D = require('../lib/dayreport.js'), A = require(path.join(BOT, 'api/auth.js')), a = process.argv.slice(2), from = D.dayOf(Date.now()) - (a.includes('today') ? 0 : D.DAY), READ = new Set(['GET', 'LRANGE', 'SMEMBERS', 'ZREVRANGE', 'HMGET']);
const redis = c => { if (!c.every(x => READ.has(x[0]))) throw new Error('read only'); return A.redis(c); };
D.build(redis, A.loadKey, from).then(async r => { console.log(r.text.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')); if (a.includes('send')) console.log('\nTelegram:', (await require(path.join(BOT, 'api/scan.js')).__test.deliver(r.text)).ok ? 'sent' : 'NOT sent'); process.exit(0); }).catch(e => { console.error('stopped: ' + (e.message || e)); process.exit(1); });
