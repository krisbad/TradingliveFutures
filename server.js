// Render server: runs the Vercel-style api/*.js handlers on one always-on Node server.
// Netlify serves index.html and forwards /api/* here (see _redirects), so login cookies keep working.
const http = require('http');
const fs = require('fs');
const path = require('path');

// Keep the server alive if something throws outside a handler
process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));
process.on('uncaughtException', (e) => console.error('uncaughtException', e));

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

// One-time password reset: set RESET_ACCT=<email> in Render, the server deletes that login on start
// (only the password record acct:<email>; plans, journal and other data stay). Remove the variable afterwards.
if (process.env.RESET_ACCT) {
  const email = String(process.env.RESET_ACCT).trim().toLowerCase();
  handlers.auth.redis([['DEL', 'acct:' + email]])
    .then((r) => console.log('RESET_ACCT: deleted login for ' + email + ' ->', JSON.stringify(r)))
    .catch((e) => console.error('RESET_ACCT failed', e));
}
