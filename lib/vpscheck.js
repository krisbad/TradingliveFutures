// VPS REPORT (Dec 26, owner: "let's build that"): Claude can't log in to the VPS, so the VPS writes a short report to the shared Redis and api/vps.js on Vercel shows it.
// Runs as its OWN low-priority program every 10 minutes (timer in server.js), apart from the bot. ONLY READS: the pm2 log, git version, Redis. One Redis key of its own: vs:last (kept 2 days).
// Never in it: keys, tokens, links, e-mail addresses, IP addresses (clean()), and only the switches of the list below. Takes no commands. Off: env VPS_REPORT=0. By hand: node lib/vpscheck.js show
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), H = 18e5, KEY = 'vs:last';
const SWITCH = /^(AUTO_SIDES|AUTO_TRADE_IV|AUTO_UPDATE|BTC_WARN_CLOSE|CM_LIVE|DAY_REPORT|DAY_STOP_R|EV_GATE|LONG_STAKE|NO_CRT4H_SHORT|OPEN_LIMIT|PAPER_IVS|PAPER_RULES|RALLY_SHORT|RETEST_SHORT|RETEST_WIDE|WIDE_SHORT|SHORT_RULES_15M|SHORT_TP1_PCT|SIDES_(15M|30M|1H)|SMALL_LOCK|STRUCT_SHORT|TEST_RUN|TP_LIMIT|VOL30_LIVE|VOL_MAX|WAIT_ENTRY|WEIGHT_CAP|(WILD|BIG|SPOT|SW)_LIVE(_(RISK|MARGIN|LEV|SMALL|RESET))?|(WARN|SPOT|WILD|CROWD)_SHORT|BIG_CANDLE)$/;
const clean = (s, n = 400) => String(s).replace(/https?:\/\/\S+/g, '<link>').replace(/[^\s"@]+@[^\s"@]+/g, '<mail>').replace(/([?&]?(key|token|secret|signature|pass\w*)["']?\s*[=:]\s*)["']?[^\s"'&,}]+/gi, '$1<x>').replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '<ip>').replace(/[A-Za-z0-9_-]{32,}/g, '<x>').slice(0, n);
const parse = v => { try { return JSON.parse(v || 'null'); } catch (e) { return null; } }, pick = (o, k) => Object.fromEntries(k.filter(x => o[x] !== undefined).map(x => [x, o[x]]));

function logFiles() {
  const f = process.env.pm_out_log_path, dir = f ? path.dirname(f) : path.join(process.env.PM2_HOME || path.join(os.homedir(), '.pm2'), 'logs');
  try { return fs.readdirSync(dir).filter(x => /^bot-(out|error)/.test(x) && /\.log$/.test(x) || (f && path.join(dir, x) === f)).map(x => path.join(dir, x)).sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs); } catch (e) { return []; }
}
const lines = async (file, fn) => { const rl = require('readline').createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity }); for await (const l of rl) fn(l.length > 20000 ? l.slice(0, 20000) : l); };

// the 30m scans of the log, in order. The [scan] lines have no time, so the missed moments are counted from the ATOM alert (Dec 21, 13:30 Nairobi) and from the end
async function readLog(files, now) {
  const L = { scans: [], shorts30: [], notes: [], starts: 0, version: '?', files: [] }; let last = null;
  for (const f of files) { const err = /error/.test(path.basename(f)); L.files.push(`${path.basename(f)} ${(fs.statSync(f).size / 1048576).toFixed(1)} MB`);
    await lines(f, l => {
      if (err) { if (l.trim() && !/^\s+at /.test(l)) { (L.err = L.err || []).push(clean(l, 220)); if (L.err.length > 25) L.err.shift(); } return; }
      const i = l.indexOf('['); if (i < 0 && !/JOB RUNNER/.test(l)) return;
      if (/JOB RUNNER/.test(l)) L.starts++; const u = l.match(/\[update\] (\w{7}) -> (\w{7})/); if (u) L.version = u[2];
      if (/\[shorts30\]/.test(l)) { L.shorts30.push(clean(l.slice(l.indexOf('[shorts30]') + 11), 1500)); if (L.shorts30.length > 48) L.shorts30.shift(); return; }
      if (/\[update\]/.test(l) || (/\[job\]/.test(l) && /skipped|failed|error=| 5\d\d /.test(l))) { L.notes.push(clean(l, 200)); if (L.notes.length > 40) L.notes.shift(); }
      if (last && /\[job\] 30m/.test(l)) { last.job = clean(l.replace(/^.*\[job\] /, ''), 110); last = null; }
      const m = l.match(/\[scan\] (\{.*)$/); if (!m || !/"iv":"30m"/.test(m[1]) || /"only":/.test(m[1])) return; const o = parse(m[1]) || { error: 'log line cut' };
      L.scans.push(last = { coins: o.scanned, signals: o.signals, sent: Array.isArray(o.sentTo) ? o.sentTo.length : o.sent, sec: Math.round((o.ms || 0) / 1000), error: o.error ? clean(o.error, 100) : undefined, v: L.version, start: L.starts, atom: /ATOMUSDT:entry/.test(JSON.stringify(o.sentTo || '')) || undefined });
    }); }
  const S = L.scans, a = S.findIndex(s => s.atom), T0 = Date.UTC(2026, 11, 21, 10, 30), out = { files: L.files, starts: L.starts, version: L.version, scans30: S.length, lastScans: S.slice(-6), shorts30: L.shorts30, notes: L.notes, errors: L.err || [] };
  const kinds = {}; S.forEach(s => { const k = `${s.coins === undefined ? 'no' : s.coins >= 90 ? '90+' : s.coins} coins${s.error ? ', ' + s.error : ''}`; kinds[k] = (kinds[k] || 0) + 1; }); out.kinds = Object.fromEntries(Object.entries(kinds).sort((x, y) => y[1] - x[1]).slice(0, 12));
  if (a < 0) out.missed = 'ATOM alert not in the log'; else {
    out.sinceAtom = { inLog: S.length - a, expected: Math.floor((now - T0) / H) + 1 };
    out.missed = [['21 20:30', 'CHIP'], ['22 02:30', 'SUI'], ['22 07:30', 'C POL PYTH TIA WIF'], ['22 08:00', 'GRAM STX'], ['22 13:00', 'AVAX NEAR XRP'], ['22 13:30', 'CHZ'], ['24 11:00', 'ESPORTS']].map(([t, w]) => {
      const T = Date.UTC(2026, 11, +t.slice(0, 2), +t.slice(3, 5) - 3, +t.slice(6, 8)), f = a + Math.round((T - T0) / H), b = S.length - 1 - Math.round((Math.floor(now / H) * H - T) / H), lo = Math.max(a, Math.min(f, b)), hi = Math.min(S.length - 1, Math.max(f, b));
      return { when: 'Dec ' + t, coins: w, scans: S.slice(lo, Math.min(hi, lo + 5) + 1), more: Math.max(0, hi - lo - 5) || undefined }; }); }
  return out;
}

async function build(redis, now = Date.now(), files = logFiles()) {
  const R = c => { if (!c.every(x => ['GET', 'LRANGE', 'ZRANGE', 'HMGET'].includes(x[0]))) throw new Error('read only'); return redis(c); }, tryIt = async f => { try { return await f(); } catch (e) { return { error: clean(e.message || e, 160) }; } };
  const o = { at: new Date(now).toISOString(), node: process.version, freeMB: Math.round(os.freemem() / 1048576), upHours: +(os.uptime() / 3600).toFixed(1), switches: Object.fromEntries(Object.keys(process.env).filter(k => SWITCH.test(k)).sort().map(k => [k, clean(process.env[k], 40)])) };
  o.code = await tryIt(() => require('child_process').execFileSync('git', ['log', '-1', '--format=%h %cI'], { cwd: path.join(__dirname, '..'), timeout: 5000 }).toString().trim());
  o.tests = await tryIt(() => require('./testrun.js').status().map(t => ({ ...t, last: t.last && clean(t.last, 400), result: t.result && clean(t.result, 5000) })));
  o.log = await tryIt(() => readLog(files, now));
  o.scan = await tryIt(async () => { const [a, b, d15, d30, l15, l30] = await R([['GET', 'scanlast:15m'], ['GET', 'scanlast:30m'], ['GET', 'lastdone:15m'], ['GET', 'lastdone:30m'], ['GET', 'liveq:15m'], ['GET', 'liveq:30m']]), one = (v, d, q) => { const x = parse(v); return { finished: d ? new Date(+d).toISOString() : null, settings: clean(q || '', 300), at: x && new Date(x.at).toISOString(), coins: x && x.scanned, signals: x && x.signals, paused: x && x.learning && { sides: x.learning.pausedSides, coins: x.learning.pausedCoins }, shorts: x && (x.skipped || []).filter(m => !/: LONG /.test(m)).slice(0, 40).map(m => clean(m, 110)) }; }; return { '15m': one(a, d15, l15), '30m': one(b, d30, l30) }; });
  o.wild = await tryIt(async () => { const [s, l] = await R([['GET', 'wl:state'], ['LRANGE', 'wl:log', '-40', '-1']]), st = parse(s) || {}; return { lastLook: st.step ? String(st.step) : null, pausedFor: st.off ? clean(st.off, 80) : null, open: (st.open || []).map(x => pick(x, ['s', 't', 'e', 'stop', 'R', 'q', 'one', 'of'])), done: (l || []).map(parse).filter(Boolean).map(x => pick(x, ['s', 't', 'end', 'how', 'usd', 'r', 'slip', 'big'])) }; });
  o.alerts = await tryIt(async () => { const [z] = await R([['ZRANGE', 'jrz', '-40', '-1']]), v = z && z.length ? (await R([['HMGET', 'jr', ...z]]))[0] : []; return (z || []).map((k, i) => { const r = parse(v[i]) || {}; return clean([k, r.side, r.k].filter(Boolean).join(' '), 80); }); });
  return o;
}
module.exports = { build, clean, readLog, SWITCH, KEY };
if (require.main === module) { const { redis } = require('../api/auth.js');
  build(redis).then(async o => { if (process.argv[2] === 'show') console.log(JSON.stringify(o, null, 1)); else await redis([['SET', KEY, JSON.stringify(o), 'EX', '172800']]); process.exit(0); }).catch(e => { console.log('[vps report] ' + clean(e.message || e, 160)); process.exit(1); }); }
