// See report.sh. Read only: the report's own build() refuses every write, and nothing here saves to Redis.
'use strict';
const fs = require('fs'), path = require('path'), BOT = process.env.BOT;
try { fs.readFileSync(path.join(BOT, '.env'), 'utf8').split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2'); }); } catch (e) {}
const V = require('../../lib/vpscheck.js'), { redis } = require(path.join(BOT, 'api/auth.js'));
V.build(redis).then(o => {
  const raw = JSON.stringify(o, null, 1), L = o.log || {}; fs.writeFileSync('bt-out/report.txt', raw);
  const secret = Object.keys(process.env).filter(k => /KEY|SECRET|TOKEN|PASS|EMAIL|CHAT|REDIS|UPSTASH|_URL/.test(k) && String(process.env[k]).length > 4), leak = secret.filter(k => raw.includes(process.env[k]));
  console.log(`VPS REPORT, TEST (nothing saved, nothing sent)\nSecrets in it: ${leak.length ? '!! ' + leak.join(', ') + '  => NOT PASSED' : `none of ${secret.length} checked  => PASS`}`);
  console.log(`Log: ${(L.files || []).join(', ') || 'NOT FOUND'}; 30m scans ${L.scans30}; bot starts ${L.starts}`); if (L.sinceAtom) console.log(`30m scans since Dec 21, 13:30: ${L.sinceAtom.inLog} in the log, ${L.sinceAtom.expected} expected`);
  console.log('Coins read: ' + Object.entries(L.kinds || {}).map(([k, n]) => `${n} x ${k}`).join(' | '));
  if (Array.isArray(L.missed)) for (const m of L.missed) console.log(`${m.when} ${m.coins}: ` + (m.scans.slice(0, 3).map(s => `${s.coins} coins, signals ${s.signals}, sent ${s.sent}, ${s.sec}s${s.error ? ', ERROR ' + s.error : ''}`).join(' / ') || 'no scan') + (m.scans.length > 3 ? ` (+${m.scans.length - 3 + (m.more || 0)})` : '')); else console.log(L.missed || L.error);
  (L.shorts30 || []).slice(-3).forEach(x => console.log('[shorts30] ' + x.slice(0, 220))); (L.notes || []).slice(-4).forEach(x => console.log(x.slice(0, 140)));
  console.log('Whole report: /opt/tm/bt-out/report.txt'); process.exit(0);
}).catch(e => { console.log('stopped: ' + V.clean(e.message || e, 160)); process.exit(1); });
