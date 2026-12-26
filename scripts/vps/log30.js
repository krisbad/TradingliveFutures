// See log30.sh. The log has no times: a 30m scan runs every half hour, so scans are counted from the ATOM alert (candle closed Dec 21, 13:30 Nairobi).
'use strict';
const L = require('fs').readFileSync(0, 'utf8').split('\n'), S = [], H = 18e5, A = Date.UTC(2026, 11, 21, 10, 30), now = +process.env.NOW || Date.now();
let ver = '?', starts = 0;
L.forEach((l, i) => { const u = l.match(/\[update\] (\w{7}) -> (\w{7})/); if (u) ver = u[2]; if (/JOB RUNNER/.test(l)) starts++;
  const m = l.match(/\[scan\] (\{.*)$/); if (!m || !/"iv":"30m"/.test(m[1]) || /"only":/.test(m[1])) return; let o = {}; try { o = JSON.parse(m[1]); } catch (e) { o = { bad: 1 }; }
  let job = ''; for (let k = i + 1; k < Math.min(L.length, i + 6); k++) if (/\[job\] 30m/.test(L[k])) { job = L[k].replace(/^.*\[job\] /, ''); break; }
  S.push({ o, job, ver, starts }); });
const a = S.findIndex(s => JSON.stringify(s.o.sentTo || '').includes('ATOMUSDT:entry')); if (a < 0) { console.log('ATOM alert not in the log, moments can not be found'); process.exit(); }
const have = S.length - a, want = Math.floor((now - A) / H) + 1;
console.log(`30m scans since the ATOM alert: ${have} in the log, ${want} expected (${want - have} missing)`);
const c = {}; S.slice(a).forEach(s => { const k = `${s.o.scanned === undefined ? 'no' : s.o.scanned >= 145 ? '145-150' : s.o.scanned} coins read` + (s.o.error ? ', error: ' + String(s.o.error).slice(0, 70) : ''); c[k] = (c[k] || 0) + 1; });
Object.entries(c).sort((x, y) => y[1] - x[1]).slice(0, 8).forEach(([k, n]) => console.log(`   ${n} x ${k}`));
console.log(`\nAt the missed moments (between the scan counted from the front and from the back):`);
for (const [t, w] of [['21 20:30', 'CHIP'], ['22 02:30', 'SUI'], ['22 07:30', 'C POL PYTH TIA WIF'], ['22 08:00', 'GRAM STX'], ['22 13:00', 'AVAX NEAR XRP'], ['22 13:30', 'CHZ'], ['24 11:00', 'ESPORTS']]) {
  const T = Date.UTC(2026, 11, +t.slice(0, 2), +t.slice(3, 5) - 3, +t.slice(6, 8)), f = a + Math.round((T - A) / H), b = S.length - 1 - Math.round((Math.floor(now / H) * H - T) / H), lo = Math.max(a, Math.min(f, b)), hi = Math.min(S.length - 1, Math.max(f, b));
  console.log(`Dec ${t} ${w}`); for (let k = lo; k <= Math.min(hi, lo + 3); k++) { const s = S[k]; console.log(`   ${s.o.scanned} coins, signals ${s.o.signals}, ${Math.round((s.o.ms || 0) / 1000)} s, code ${s.ver}, start ${s.starts}${s.o.error ? ', ERROR ' + String(s.o.error).slice(0, 80) : ''}${s.job ? ' | ' + s.job.slice(0, 90) : ''}`); } if (hi > lo + 3) console.log(`   (${hi - lo - 3} more possible)`); }
