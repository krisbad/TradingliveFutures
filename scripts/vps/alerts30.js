// Finished 30m shorts of the trade log next to the alerts that were really posted (journal). Read only: no orders, no messages, nothing saved.
'use strict';
const fs = require('fs'), path = require('path'), BOT = process.env.BOT || '/opt/bot';
try { fs.readFileSync(path.join(BOT, '.env'), 'utf8').split('\n').forEach(l => { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) {}
const READ = new Set(['GET', 'ZRANGE', 'HMGET']), parse = v => { try { return JSON.parse(v || 'null'); } catch (e) { return null; } }, at = t => new Date(+t + 3 * 36e5).toISOString().slice(5, 16).replace('T', ' ');
async function main(redis, say = console.log) {
  const R = c => { if (!c.every(x => READ.has(x[0]))) throw new Error('read only'); return redis(c); }, all = async (h, ks) => { const o = []; for (let i = 0; i < ks.length; i += 500) o.push(...((await R([['HMGET', h, ...ks.slice(i, i + 500)]]))[0] || [])); return o.map(parse); };
  const [tk, jk, done, lq] = await R([['ZRANGE', 'tlz', '0', '-1'], ['ZRANGE', 'jrz', '0', '-1'], ['GET', 'lastdone:30m'], ['GET', 'liveq:30m']]);
  const J = (await all('jr', jk || [])).map((r, i) => r && { ...r, key: jk[i] }).filter(r => r && /:30m:/.test(r.key)), sent = new Set(J.map(r => r.key));
  const T = (await all('tlh', tk || [])).filter(r => r && r.iv === '30m' && r.side === 'SHORT').sort((a, b) => a.t - b.t), first = (jk || []).reduce((a, k) => Math.min(a, +k.split(':').pop() || a), Infinity);
  const js = J.filter(r => r.side === 'SHORT'), S = T.filter(r => r.t >= first), n = S.filter(r => sent.has(`${r.sym}:30m:${r.t}`));
  say('30m SHORTS, times in Nairobi'); say(`Last finished 30m scan: ${done ? at(done) : 'none seen'}   settings: ${lq || '?'}`);
  say(`Switches in .env: SIDES_30M=${process.env.SIDES_30M || '(not set)'}  PAPER_IVS=${process.env.PAPER_IVS === undefined ? '(default 30m:LONG)' : process.env.PAPER_IVS || '(empty)'}`);
  const sw = Object.keys(process.env).filter(k => /^(SIDES|PAPER|SCAN|NO_CRT|STRUCT|BADPAT|EV_GATE|MAX_|RALLY|BTC_|CRT|FOL|HTF|SHORT_|WEIGHT|TG_WEBAPP|PULL|SWEEP|COOL|DEFAULT_RULES|RULES)/.test(k) && !/KEY|SECRET|TOKEN|PASS|URL/.test(k)); say('Rule switches in .env: ' + (sw.map(k => k + '=' + process.env[k]).join(' ') || 'none'));
  say(`Finished in the trade log: ${T.length}. The journal of sent alerts starts ${isFinite(first) ? at(first) : '-'}; since then ${S.length} finished, ${n.length} of them were sent.`);
  say(`30m short alerts sent in total: ${js.length}${js.length ? ', last one ' + js[js.length - 1].key.split(':')[0] + ' ' + at(js[js.length - 1].key.split(':').pop()) : ''}`); say('\nfound              coin            sent?');
  const W = S.slice(-30), ek = W.length ? await R(W.map(r => ['GET', `e:${r.sym}:30m:${r.t}`])) : [];
  W.forEach((r, i) => say(at(r.t).padEnd(19) + r.sym.padEnd(16) + (sent.has(`${r.sym}:30m:${r.t}`) ? 'SENT' : ek[i] ? 'not sent, but CLAIMED (' + ek[i] + ')' : 'not sent')));
  return { found: S.length, sent: n.length };
}
module.exports = { main };
if (require.main === module) main(require(path.join(BOT, 'api/auth.js')).redis).then(() => process.exit(0), e => { console.error('ERROR ' + (e.message || e)); process.exit(1); });
