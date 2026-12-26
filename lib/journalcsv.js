// TRADE JOURNAL AS A FILE (Dec 26, owner: "if I press CSV, I'm able to download each and every logged trade"). One CSV with every trade in the bot's journal (Redis keeps
// the last 400) and the trades logged by hand in the app. Made on the server because a Telegram window on a phone ignores downloads made inside the page.
// The app asks for it logged in (action jcsv) and gets a link with a random name that works for 10 minutes (Redis dl:<id>); GET /api/auth?action=file&id=... sends the file.
'use strict';
const crypto = require('crypto'), { net } = require('./realr.js'), TTL = 600, MAX = 400, MINE = 300;
const HEAD = ['posted (Nairobi)', 'coin', 'timeframe', 'side', 'entry', 'stop', 'tp1', 'tp2', 'tp3', 'result', 'targets hit', 'R before fees', 'R after fees', 'exit price', 'closed (Nairobi)', 'stake', 'filters passed', 'logged by'];
const when = t => Number.isFinite(+t) && +t > 0 ? new Date(+t + 3 * 36e5).toISOString().slice(0, 16).replace('T', ' ') : '', num = v => v === null || v === undefined || v === '' || !Number.isFinite(+v) ? '' : String(+v);
const text = v => String(v === null || v === undefined ? '' : v).replace(/[\r\n\t]+/g, ' ').slice(0, 300).replace(/^\s*[=+\-@]+/, ''), q = v => /[",;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; // a cell never starts like a formula
const HOW = { SL: 'stop', TS: 'time stop' };
function bot(t) { const n = net(t), f = t.fl || {}; return [when(t.posted || t.t), text(t.sym), text(t.iv), text(t.side), num(t.entry), num(t.stop), num(t.tp1), num(t.tp2), num(t.tp3), text(t.closed ? t.status : t.tp ? t.status : 'open'), text((t.events || []).map(e => HOW[e.type] || e.type).join(' > ')), num(t.r), n === null ? '' : n.toFixed(2), num(t.exit), when(t.closed), num(f.stake), text((f.on || []).join(' / ')), 'bot']; }
const SAY = { planned: 'planned', open: 'open', tp1: 'won at TP1', tp2: 'won at TP2', stopped: 'stopped', be: 'breakeven', skipped: 'skipped' };
function mine(j) { const e = +j.entry, k = Math.abs(e - j.sl), r = !(k > 0) ? null : j.status === 'tp1' ? Math.abs(j.tp1 - e) / k : j.status === 'tp2' ? Math.abs(j.tp2 - e) / k : j.status === 'stopped' ? -1 : j.status === 'be' ? 0 : null; return [when(j.time), text(j.symbol), text(j.tf), text(j.side), num(j.entry), num(j.sl), num(j.tp1), num(j.tp2), '', SAY[j.status] || text(j.status), '', r === null || !Number.isFinite(r) ? '' : r.toFixed(2), '', '', '', '', '', 'you']; }
function csv(B, M) { return '\ufeff' + [HEAD, ...B.map(bot), ...M.map(mine)].map(r => r.map(q).join(',')).join('\r\n') + '\r\n'; }
const parse = v => { try { return JSON.parse(v); } catch (e) { return null; } };
async function make(redis, own) {
  const ks = (await redis([['ZREVRANGE', 'jrz', '0', String(MAX - 1)]]))[0] || [], v = ks.length ? (await redis([['HMGET', 'jr', ...ks]]))[0] || [] : [], B = v.map(parse).filter(t => t && t.sym), M = (Array.isArray(own) ? own : []).filter(j => j && typeof j === 'object' && j.symbol).slice(-MINE).reverse();
  if (!B.length && !M.length) return { ok: true, bot: 0, mine: 0 };
  const id = crypto.randomBytes(16).toString('hex'), name = `trade-journal-${when(Date.now()).slice(0, 10)}.csv`; await redis([['SET', 'dl:' + id, JSON.stringify({ name, csv: csv(B, M) }), 'EX', String(TTL)]]);
  return { ok: true, bot: B.length, mine: M.length, name, path: '/api/auth?action=file&id=' + id };
}
async function send(redis, id, res, head) { const f = /^[a-f0-9]{32}$/.test(String(id || '')) ? parse((await redis([['GET', 'dl:' + id]]))[0]) : null; if (!f) return res.status(404).json({ error: 'This download link has expired. Press CSV again.' });
  const b = Buffer.from(f.csv, 'utf8'); res.statusCode = 200; res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`); res.setHeader('Content-Length', String(b.length)); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Access-Control-Allow-Origin', 'https://web.telegram.org'); return res.end(head ? undefined : b); }
module.exports = { make, send, csv };
