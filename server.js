// Always-on server: runs the Vercel-style api/*.js handlers on one Node server (Render before, the HostKey VPS from Dec 21).
// .env next to this file is loaded on start. jobs.txt (if present) replaces cron-job.org: see the JOB RUNNER below.
// Netlify serves index.html and forwards /api/* here (see _redirects), so login cookies keep working.
const http = require('http');
const fs = require('fs');
const path = require('path');

// Dec 21: read .env (KEY=value per line, # comments) so the VPS needs no other setup. Values already in the environment win.
try {
  fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/).forEach((l) => {
    const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/); if (!m || l.trim().startsWith('#')) return;
    let v = m[2]; if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  });
} catch (e) {}

// Keep the server alive if something throws outside a handler
process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));
process.on('uncaughtException', (e) => console.error('uncaughtException', e));

// Dec 22: any outside call without its own time limit gives up after 45 s, so one stuck request can't block the scan queue.
const rawFetch = global.fetch;
global.fetch = (u, o) => (o && o.signal) || /^http:\/\/localhost/.test(String(u && u.url || u)) ? rawFetch(u, o) : rawFetch(u, Object.assign({}, o, { signal: AbortSignal.timeout(45000) }));

const handlers = {
  auth: require('./api/auth.js'),
  daily: require('./api/daily.js'),
  intraday: require('./api/intraday.js'),
  scan: require('./api/scan.js'),
};
const INDEX = path.join(__dirname, 'index.html');

function wrapRes(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    if (!res.headersSent && !res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
    return res;
  };
  res.send = (body) => {
    if (body && typeof body === 'object' && !Buffer.isBuffer(body)) return res.json(body);
    res.end(body);
    return res;
  };
  return res;
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size < 2e6) chunks.push(c); });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve(undefined);
      if (/application\/json/i.test(String(req.headers['content-type'] || ''))) {
        try { return resolve(JSON.parse(raw)); } catch (e) { return resolve({}); }
      }
      resolve(raw);
    });
    req.on('error', () => resolve(undefined));
  });
}

let scanRunning = false;
const JOB_TOKEN = { on: false, v: require('crypto').randomBytes(24).toString('hex') }; // only the job runner knows it; new at every start

// Dec 22: TRADE WORK (stop-mover, BTC lock, small-profit lock) for the every-minute checker runs HERE, outside the scan queue. Scans run one
// at a time, so stop moves used to wait until a running scan was done. Same order and same URL switches as in api/scan.js.
let tradeBusy = false;
async function tradeWork(q) {
  if (tradeBusy) return console.log('[trade] still running, skipped');
  tradeBusy = true; const t0 = Date.now(), out = {};
  try {
    const { redis, loadKey } = handlers.auth, send = (t) => handlers.scan.__test.deliver(t), main = (q.interval || process.env.SCAN_INTERVAL || '1h') === (process.env.AUTO_TRADE_IV || '15m');
    const run = async (name, fn) => { try { out[name] = await fn(); } catch (e) { out[name] = { error: String(e.message || e) }; } };
    if (q.stopmover !== '0') await run('stopMover', () => require('./lib/stopmove.js').runStopMover(redis, loadKey));
    if (main && q.bwlock !== '0') await run('btcLock', () => require('./lib/btclock.js').runBtcLock(redis, loadKey, send));
    if (main && q.smalllock !== '0') await run('smallLock', () => require('./lib/smalllock.js').runSmallLock(redis, loadKey, send));
    if (main) await run('wild', () => require('./lib/wildlive.js').run(redis, loadKey, require('./lib/autotrade.js').warnTg)); // Dec 24: Wild Coin Short with real orders, OFF unless WILD_LIVE is set in .env
    if (main) await run('spot', () => Promise.race([require('./lib/spotlive.js').run(redis, loadKey, require('./lib/autotrade.js').warnTg), new Promise((r) => setTimeout(r, 15000))])); // last in line and at most 15 s, so it never holds up the others // Dec 24: Spot Listing Short with real orders, OFF unless SPOT_LIVE is set in .env
  } finally {
    tradeBusy = false;
    const acts = Object.values(out).flatMap((v) => (v && v.actions) || []), err = Object.entries(out).filter(([, v]) => v && (v.error || v.skipped)).map(([k, v]) => k + ': ' + (v.error || v.skipped));
    console.log('[trade] ' + ((Date.now() - t0) / 1000).toFixed(1) + 's actions=' + acts.length + (acts.length ? ' ' + JSON.stringify(acts).slice(0, 400) : '') + (err.length ? ' | ' + err.join('; ') : ''));
  }
}
const isChecker = (q) => q.only === 'results' && q.dry !== '1' && !!process.env.CRON_SECRET;

const server = http.createServer(async (req, res) => {
  wrapRes(res);
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/healthz') return res.status(200).json({ ok: true });
  const m = url.pathname.match(/^\/api\/([a-z]+)\/?$/);
  if (!m) {
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return fs.createReadStream(INDEX).pipe(res);
    }
    return res.status(404).json({ error: 'Not found' });
  }
  const handler = handlers[m[1]];
  if (!handler) return res.status(404).json({ error: 'Unknown API' });
  req.query = Object.fromEntries(url.searchParams);
  if (req.method !== 'GET' && req.method !== 'HEAD') req.body = await readBody(req);

  if (JOB_TOKEN.on && req.headers['x-bot-job'] !== JOB_TOKEN.v) req.outside = true; // not from the job runner below: a scan is then a view
  if (m[1] === 'scan') require('./lib/viewonly.js').viewOnly(req); // Dec 23: a link opened in a browser never alerts or trades
  if (m[1] === 'scan' && isChecker(req.query) && (req.query.key === process.env.CRON_SECRET || req.headers.authorization === 'Bearer ' + process.env.CRON_SECRET)) {
    tradeWork(Object.assign({}, req.query)).catch((e) => console.error('[trade]', e));
    Object.assign(req.query, { stopmover: '0', bwlock: '0', smalllock: '0' }); // done above, not again inside the queued scan
  }

  // Background mode for cron: add &bg=1 to the scan URL.
  // Replies at once, runs the scan afterwards, and skips if one is still running.
  if (m[1] === 'scan' && req.query.bg === '1') {
    if (scanRunning) return res.status(200).json({ status: 'busy' });
    scanRunning = true;
    res.status(200).json({ status: 'started' });
    const quiet = wrapRes({
      statusCode: 200, headersSent: false, writableEnded: false,
      setHeader() {}, getHeader() {}, writeHead() {}, write() {}, end() {},
    });
    try { await handler(req, quiet); }
    catch (e) { console.error('[scan bg]', e); }
    finally { scanRunning = false; }
    return;
  }

  try {
    await handler(req, res);
  } catch (e) {
    console.error('[' + m[1] + ']', e);
    if (!res.headersSent) res.status(500).json({ error: String(e && e.message || e) });
  }
  if (!res.writableEnded) res.end();
});
server.requestTimeout = 120000;
server.headersTimeout = 125000;

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('TradingLive server on port ' + PORT));

// Daily job (was the Vercel cron "5 0 * * *" UTC): run once a day from inside the server.
let lastDaily = '';
setInterval(() => {
  const d = new Date();
  const day = d.toISOString().slice(0, 10);
  if (d.getUTCHours() === 0 && d.getUTCMinutes() >= 5 && lastDaily !== day) {
    lastDaily = day;
    const key = process.env.CRON_SECRET ? '?key=' + encodeURIComponent(process.env.CRON_SECRET) : '';
    fetch('http://localhost:' + PORT + '/api/daily' + key, { headers: { authorization: 'Bearer ' + (process.env.CRON_SECRET || '') } })
      .then((r) => console.log('daily run', r.status)).catch((e) => console.error('daily run failed', e));
  }
}, 30000);

// Dec 25 (owner): MY DAY, one picture with a short text about the day just after midnight Nairobi (lib/dayreport.js). Only reads, own timer, apart from all trading. DAY_REPORT=0 = off
setInterval(() => {
  if (!JOB_TOKEN.on) return; // only on the server that runs the jobs (the VPS)
  require('./lib/dayreport.js').run(handlers.auth.redis, handlers.auth.loadKey, (t, png) => handlers.scan.__test.deliver(t, png), Date.now(), { renderPng: handlers.scan.__test.renderPng }).then((r) => { if (r) console.log('[day] ' + JSON.stringify(r)); }).catch((e) => console.error('[day]', e));
}, 60000);

// Dec 26 (owner): VPS REPORT for Claude, every 10 minutes, as its own low-priority program (lib/vpscheck.js). Only reads; writes one Redis key, vs:last. VPS_REPORT=0 = off
let reportBusy = false;
setInterval(() => {
  if (!JOB_TOKEN.on || process.env.VPS_REPORT === '0' || reportBusy || new Date().getUTCMinutes() % 10 !== 5) return; // at :05, :15 ... between the scans
  reportBusy = true;
  try { require('child_process').execFile('nice', ['-n', '19', process.execPath, '--no-warnings', '--max-old-space-size=120', path.join(__dirname, 'lib', 'vpscheck.js')], { cwd: __dirname, timeout: 90000 }, (e, out) => { reportBusy = false; if (e) console.log('[report] ' + String(out || e.message).trim().slice(0, 200)); }); }
  catch (e) { reportBusy = false; }
}, 60000);

// Dec 26 (owner): BACKTESTS START BY THEMSELVES from scripts/vps/queue.json (lib/testrun.js): fenced in, no keys, lowest priority, one at a time. TEST_RUN=0 = off
let testBusy = false;
setInterval(() => {
  if (!JOB_TOKEN.on || process.env.TEST_RUN === '0' || testBusy || new Date().getUTCMinutes() % 5 !== 2) return;
  testBusy = true;
  Promise.resolve().then(() => require('./lib/testrun.js').tick()).then((r) => { if (r) console.log('[test] ' + r); }).catch((e) => console.log('[test] ' + String(e.message || e).slice(0, 200))).finally(() => { testBusy = false; });
}, 60000);

// One-time password reset: set RESET_ACCT=<email> in Render, the server deletes that login on start
// (only the password record acct:<email>; plans, journal and other data stay). Remove the variable afterwards.
if (process.env.RESET_ACCT) {
  const email = String(process.env.RESET_ACCT).trim().toLowerCase();
  handlers.auth.redis([['DEL', 'acct:' + email]])
    .then((r) => console.log('RESET_ACCT: deleted login for ' + email + ' ->', JSON.stringify(r)))
    .catch((e) => console.error('RESET_ACCT failed', e));
}

// ---- JOB RUNNER (Dec 21, VPS): replaces cron-job.org. jobs.txt, one job per line:  <when> <url>
//   <when> = every            -> every minute
//            0,15,30,45       -> at those minutes of every hour (UTC and local are the same minutes)
//   <url>  = the same link cron-job.org used (https://empiremainafx.co.ke/api/scan?...); only the /api/... part is used,
//            it is called on this server. key= is added from CRON_SECRET if the link has none.
// A job that is still running is skipped, not started twice. Results are logged (pm2 logs bot). # starts a comment.
const JOBS_FILE = path.join(__dirname, 'jobs.txt');
if (fs.existsSync(JOBS_FILE)) {
  const jobs = [];
  fs.readFileSync(JOBS_FILE, 'utf8').split(/\r?\n/).forEach((l, n) => {
    l = l.replace(/#.*$/, '').trim(); if (!l) return;
    const [when, url] = l.split(/\s+/);
    let u; try { u = new URL(url, 'http://localhost'); } catch (e) { return console.error('jobs.txt line ' + (n + 1) + ': bad link'); }
    if (!u.searchParams.get('key') && process.env.CRON_SECRET) u.searchParams.set('key', process.env.CRON_SECRET);
    const mins = when === 'every' ? null : when.split(',').map(Number).filter((x) => x >= 0 && x < 60);
    jobs.push({ name: (u.searchParams.get('interval') || '') + (u.searchParams.get('only') ? ' ' + u.searchParams.get('only') : '') + ' ' + u.pathname, mins, path: u.pathname + u.search, busy: false });
  });
  JOB_TOKEN.on = jobs.some((j) => /\/api\/scan/.test(j.path)); // without scan jobs here, scans still come from outside
  global.__jobsBusy = () => jobs.some((j) => j.busy);
  console.log('JOB RUNNER: ' + jobs.length + ' jobs from jobs.txt: ' + jobs.map((j) => j.name + ' @' + (j.mins ? j.mins.join(',') : 'every min')).join(' | '));
  let lastMin = -1;
  setInterval(() => {
    const d = new Date(), m = d.getUTCMinutes(), stamp = Math.floor(d.getTime() / 60000);
    if (stamp === lastMin || d.getUTCSeconds() < 2) return; lastMin = stamp; // ~2s after the minute starts, so the candle has closed
    jobs.forEach((j) => {
      if (j.mins && !j.mins.includes(m)) return;
      if (j.busy) {
        const q = Object.fromEntries(new URL(j.path, 'http://localhost').searchParams);
        if (isChecker(q) && q.key === process.env.CRON_SECRET) tradeWork(q).catch((e) => console.error('[trade]', e)); // the checker still waits behind a scan: stops are looked after anyway
        return console.log('[job] ' + j.name + ' still running, skipped');
      }
      j.busy = true; const t0 = Date.now(), ac = new AbortController(), to = setTimeout(() => ac.abort(), 170000);
      fetch('http://localhost:' + PORT + j.path, { signal: ac.signal, headers: { 'x-bot-job': JOB_TOKEN.v } })
        .then(async (r) => { const txt = await r.text(); let sum = ''; try { const o = JSON.parse(txt); sum = ['signals', 'scanned', 'errors', 'error'].filter((k) => o[k] !== undefined).map((k) => k + '=' + (Array.isArray(o[k]) ? o[k].length : typeof o[k] === 'object' ? JSON.stringify(o[k]).slice(0, 80) : o[k])).join(' '); } catch (e) { sum = txt.slice(0, 80); }
          console.log('[job] ' + j.name + ' ' + r.status + ' ' + ((Date.now() - t0) / 1000).toFixed(1) + 's ' + sum); })
        .catch((e) => console.error('[job] ' + j.name + ' failed: ' + (e.message || e)))
        .finally(() => { clearTimeout(to); j.busy = false; });
    });
  }, 1000);
}

// ---- Dec 21: keep the Render market-data server (tradinglive-md, free plan) awake. Free Render services sleep after 15 min
// without traffic; a sleeping server makes the Vercel app wait ~8 s and then fall back to Binance from Vercel's shared IPs.
// Pings /health every 10 min. env MD_PING_URL changes the address, MD_PING=0 turns it off.
if (process.env.MD_PING !== '0') {
  const pingUrl = process.env.MD_PING_URL || 'https://tradinglive-md.onrender.com/health';
  const ping = () => fetch(pingUrl, { signal: AbortSignal.timeout(60000) }).then(r => { if (!r.ok) console.log('md ping HTTP ' + r.status); }).catch(e => console.log('md ping failed: ' + e.message));
  setTimeout(ping, 30000); setInterval(ping, 10 * 60000);
}

// ---- AUTO-UPDATE (Dec 21, VPS): every 5 min checks GitHub main. If there is new code, and nothing on this server was edited
// by hand, it pulls (fast-forward only), runs npm install if package.json changed, and exits so pm2 restarts the bot on the
// new code. It waits until no scan/job is running. Log lines start with [update]. AUTO_UPDATE=0 in .env turns it off.
if (process.env.AUTO_UPDATE !== '0' && fs.existsSync(path.join(__dirname, '.git'))) {
  const { execFile } = require('child_process');
  const git = (...a) => new Promise((ok, no) => execFile('git', a, { cwd: __dirname, timeout: 120000 }, (e, out, err) => e ? no(new Error((err || e.message).trim())) : ok(out.trim())));
  let updating = false;
  const check = async () => {
    if (updating) return; updating = true;
    try {
      await git('fetch', '-q', 'origin', 'main');
      const [here, there] = [await git('rev-parse', 'HEAD'), await git('rev-parse', 'origin/main')];
      if (here === there) return;
      if (await git('status', '--porcelain', '--untracked-files=no')) return console.log('[update] new code on GitHub, but files here were edited by hand: not updating (run git stash, then git pull)');
      while ((global.__jobsBusy && global.__jobsBusy()) || scanRunning || tradeBusy) await new Promise((r) => setTimeout(r, 5000));
      const changed = await git('diff', '--name-only', here, there);
      await git('merge', '--ff-only', '-q', 'origin/main');
      if (/(^|\n)package\.json$/.test(changed)) await new Promise((r) => execFile('npm', ['install', '--omit=dev'], { cwd: __dirname, timeout: 300000 }, () => r()));
      console.log('[update] ' + here.slice(0, 7) + ' -> ' + there.slice(0, 7) + ', restarting on the new code');
      setTimeout(() => process.exit(0), 500); // pm2 starts it again
    } catch (e) { console.log('[update] check failed: ' + e.message); }
    finally { updating = false; }
  };
  setTimeout(check, 60000); setInterval(check, 5 * 60000);
}
