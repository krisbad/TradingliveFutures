// Accounts for the chart page: sign up, log in, log out, who am I, and a per-user saved-data blob (journal, notes, settings).
// Storage: the same Upstash Redis as the bot.
//   acct:<email>      hash  { salt, hash, created }   password = scrypt(password, salt), never stored in plain text
//   sess:<token>      string email, expires after 30 days
//   udata:<email>     string JSON blob the page saves (max 256 KB)
//   rl:<kind>:<who>   counters that slow down password guessing
//   bkey:<email>      the user's Binance API key + secret, encrypted (AES-256-GCM, key derived per user from a server secret)
// Login is kept in an HttpOnly cookie (tl_s), so page scripts cannot read it and it survives the page's storage being cleared.
// POST /api/auth  body { action: 'signup'|'login'|'logout'|'me'|'load'|'save', email, password, data }
// The session token goes in the X-Session header (logout/me/load/save).
// GET /api/auth?action=support -> { telegram: '<bot username>' } for the Customer care page (no login needed).
const crypto = require('crypto');

const R_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const R_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const SESSION_TTL = 30 * 24 * 3600;
const MAX_DATA = 256 * 1024;

async function redis(cmds) {
  const r = await fetch(R_URL + '/pipeline', {
    method: 'POST', headers: { Authorization: 'Bearer ' + R_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) { let why = ''; try { why = String((await r.json()).error || ''); } catch (e) {} throw new Error('redis HTTP ' + r.status + (why ? ': ' + why.replace(/[A-Za-z0-9_-]{30,}/g, '…').slice(0, 160) : '')); }
  return (await r.json()).map(x => x.result);
}

const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => e ? no(e) : ok(k)));
const cleanEmail = e => String(e || '').trim().toLowerCase();
const validEmail = e => e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

// counts attempts per key inside a window; true = over the limit
async function limited(key, max, windowSec) {
  const [n] = await redis([['INCR', key], ['EXPIRE', key, String(windowSec), 'NX']]);
  return n > max;
}

function cookieToken(req) { const m = /(?:^|;\s*)tl_s=([a-f0-9]{64})/.exec(String(req.headers.cookie || '')); return m ? m[1] : ''; }
const COOKIE = (t, age) => `tl_s=${t}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
function reqToken(req) { return cookieToken(req) || String(req.headers['x-session'] || ''); }

// ---- Binance key encryption: AES-256-GCM, key = HKDF(server secret, per-user info). The secret never leaves the server.
// Dec 12: keys are sealed ONLY with TRADE_KEY_SECRET (its own Vercel env var). Keys saved before it was set were sealed with
// CRON_SECRET or the Redis token; they are still opened with that old secret and re-sealed with TRADE_KEY_SECRET the first
// time they are used, so nothing has to be reconnected.
const DED_IKM = process.env.TRADE_KEY_SECRET || '';
const OLD_IKMS = [process.env.CRON_SECRET, R_TOKEN].filter(Boolean);
const ENC_IKM = DED_IKM || OLD_IKMS[0] || '';
const encKey = (email, ikm) => Buffer.from(crypto.hkdfSync('sha256', ikm, 'tlf-bkey-v1', 'user:' + email, 32));
function seal(email, obj) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', encKey(email, ENC_IKM), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return JSON.stringify({ v: DED_IKM ? 2 : 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') });
}
function openWith(email, b, ikm) {
  const d = crypto.createDecipheriv('aes-256-gcm', encKey(email, ikm), Buffer.from(b.iv, 'base64'));
  d.setAuthTag(Buffer.from(b.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(b.ct, 'base64')), d.final()]).toString('utf8'));
}
// returns { k, legacy } ; legacy = opened with an old secret (re-seal it)
function openBlob(email, blob) {
  const b = JSON.parse(blob);
  const tries = b.v === 2 ? [DED_IKM] : [DED_IKM, ...OLD_IKMS];
  let last;
  for (const ikm of tries.filter(Boolean)) { try { return { k: openWith(email, b, ikm), legacy: !!DED_IKM && ikm !== DED_IKM }; } catch (e) { last = e; } }
  throw last || new Error('no key secret');
}
async function getKey(email) {
  const [blob] = await redis([['GET', 'bkey:' + email]]);
  if (!blob) return null;
  const { k, legacy } = openBlob(email, blob);
  if (legacy) { try { await redis([['SET', 'bkey:' + email, seal(email, k)]]); } catch (e) {} } // move it to TRADE_KEY_SECRET
  return k;
}

// ---- Dec 12: Binance calls from the app are signed HERE, so the secret never goes to the browser.
// Only these USD-M futures endpoints are allowed (no wallet, transfer or withdraw endpoints exist on this list).
const BX_PATHS = new Set(['/fapi/v1/algoOpenOrders', '/fapi/v1/algoOrder', '/fapi/v1/allOpenOrders', '/fapi/v1/openAlgoOrders', '/fapi/v1/openOrders',
  '/fapi/v1/order', '/fapi/v1/income', '/fapi/v1/leverage', '/fapi/v1/leverageBracket', '/fapi/v1/marginType', '/fapi/v1/userTrades',
  '/fapi/v2/balance', '/fapi/v2/positionRisk', '/fapi/v3/positionRisk', '/fapi/v2/account']);
const bxOff = {}; // server-time offset per network, kept on a warm instance
async function bxCall(k, method, path, params) {
  const base = k.net === 'test' ? 'https://testnet.binancefuture.com' : 'https://fapi.binance.com';
  if (bxOff[base] === undefined) { try { const t = await (await fetch(base + '/fapi/v1/time')).json(); bxOff[base] = Number.isFinite(t.serverTime) ? t.serverTime - Date.now() : 0; } catch (e) { bxOff[base] = 0; } }
  const p = {};
  Object.keys(params || {}).forEach(x => { if (/^[A-Za-z]{1,40}$/.test(x) && x !== 'timestamp' && x !== 'signature' && x !== 'recvWindow') p[x] = String(params[x]).slice(0, 200); });
  p.timestamp = Date.now() + bxOff[base]; p.recvWindow = 5000;
  let qs = Object.keys(p).map(x => `${x}=${encodeURIComponent(p[x])}`).join('&');
  qs += '&signature=' + crypto.createHmac('sha256', k.secret).update(qs).digest('hex');
  const r = await fetch(base + path + '?' + qs, { method, headers: { 'X-MBX-APIKEY': k.key } });
  const j = await r.json().catch(() => ({}));
  if (j && j.code === -1021) delete bxOff[base]; // clock drift: resync next call
  return { status: r.status, body: j };
}

// Dec 22: the bot's take-profits are limit orders (lib/tplimit.js). The app reads and cancels them through openAlgoOrders / algoOrder like before.
// The list of plain orders costs 40 weight, so it is kept 15 s per account and dropped after every order the app sends.
const bxOrd = {};
async function bxApp(email, k, method, path, params) {
  const { wrap } = require('../lib/tplimit.js');
  const raw = async (m, p, q) => {
    if (m === 'GET' && p === '/fapi/v1/openOrders' && !Object.keys(q || {}).length && bxOrd[email] && Date.now() - bxOrd[email].at < 15000) return bxOrd[email].body;
    const r = await bxCall(k, m, p, q); if (r.status < 200 || r.status >= 300) throw Object.assign(new Error('bx'), { r });
    if (m !== 'GET') delete bxOrd[email]; else if (p === '/fapi/v1/openOrders' && !Object.keys(q || {}).length) bxOrd[email] = { at: Date.now(), body: r.body };
    return r.body;
  };
  try { return { status: 200, body: await wrap(raw)(method, path, params) }; } catch (e) { if (e.r) return e.r; throw e; }
}

// Dec 12: new accounts only for emails in ALLOWED_EMAILS (comma list in Vercel env), or for anyone if OPEN_SIGNUP=1.
// Existing accounts keep working. If ALLOWED_EMAILS is set, ONLY those emails can log in at all.
const ALLOWED = String(process.env.ALLOWED_EMAILS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
const signupAllowed = email => ALLOWED.length ? ALLOWED.includes(email) : process.env.OPEN_SIGNUP === '1';
const loginAllowed = email => !ALLOWED.length || ALLOWED.includes(email);

async function sessionEmail(req) {
  const t = reqToken(req);
  if (!/^[a-f0-9]{64}$/.test(t)) return null;
  const [email] = await redis([['GET', 'sess:' + t]]);
  return email || null;
}

async function newSession(email) {
  const token = crypto.randomBytes(32).toString('hex');
  await redis([['SET', 'sess:' + token, email, 'EX', String(SESSION_TTL)]]);
  return token;
}

let botName = null; // cached between requests on a warm instance
async function supportInfo() {
  if (botName === null && process.env.TG_TOKEN) {
    try {
      const j = await (await fetch(`https://api.telegram.org/bot${process.env.TG_TOKEN}/getMe`)).json();
      botName = (j && j.ok && j.result && j.result.username) || '';
    } catch (e) { return { telegram: '' }; }
  }
  return { telegram: botName || '' };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!R_URL || !R_TOKEN) return res.status(503).json({ error: 'Accounts need the Redis database (KV_REST_API_URL / KV_REST_API_TOKEN).' });
  const q = req.query || {};
  if (req.method === 'GET' && q.action === 'support') return res.status(200).json(await supportInfo());
  if ((req.method === 'GET' || req.method === 'HEAD') && q.action === 'file') { try { return await require('../lib/journalcsv.js').send(redis, q.id, res, req.method === 'HEAD'); } catch (e) { return res.status(502).json({ error: 'The file could not be read. Press CSV again.' }); } } // Dec 26: the journal as a file, link from action jcsv
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!/application\/json/i.test(String(req.headers['content-type'] || ''))) return res.status(415).json({ error: 'JSON only' }); // other sites cannot post here without CORS

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const action = String(body.action || '');
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';

  try {
    if (action === 'signup' || action === 'login') {
      const email = cleanEmail(body.email), pw = String(body.password || '');
      if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
      if (pw.length < 8 || pw.length > 200) return res.status(400).json({ error: 'The password needs at least 8 characters.' });
      if (await limited('rl:ip:' + ip, 30, 900)) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes and try again.' });

      if (action === 'signup') {
        if (!signupAllowed(email)) return res.status(403).json({ error: 'New accounts are closed. Ask the owner to add your email.' });
        if (await limited('rl:signup:' + ip, 5, 3600)) return res.status(429).json({ error: 'Too many new accounts from this network. Try again in an hour.' });
        const salt = crypto.randomBytes(16).toString('hex');
        const hash = (await scrypt(pw, salt)).toString('hex');
        const [created] = await redis([['HSETNX', 'acct:' + email, 'hash', hash]]);
        if (!created) return res.status(409).json({ error: 'An account with this email already exists. Log in instead.' });
        await redis([['HSET', 'acct:' + email, 'salt', salt, 'created', String(Date.now())]]);
        res.setHeader('Set-Cookie', COOKIE(await newSession(email), SESSION_TTL));
        return res.status(200).json({ ok: true, email });
      }

      if (!loginAllowed(email)) return res.status(401).json({ error: 'Wrong email or password.' });
      if (await limited('rl:login:' + email, 10, 900)) return res.status(429).json({ error: 'Too many wrong passwords for this account. Wait 15 minutes.' });
      const [acct] = await redis([['HGETALL', 'acct:' + email]]);
      const a = {};
      if (Array.isArray(acct)) for (let i = 0; i < acct.length; i += 2) a[acct[i]] = acct[i + 1];
      // same work and same message whether or not the account exists
      const got = await scrypt(pw, a.salt || 'no-account-salt');
      const want = a.hash && a.salt ? Buffer.from(a.hash, 'hex') : null;
      if (!want || want.length !== got.length || !crypto.timingSafeEqual(want, got)) return res.status(401).json({ error: 'Wrong email or password.' });
      await redis([['DEL', 'rl:login:' + email]]);
      res.setHeader('Set-Cookie', COOKIE(await newSession(email), SESSION_TTL));
      return res.status(200).json({ ok: true, email });
    }

    const email0 = await sessionEmail(req), email = email0 && loginAllowed(email0) ? email0 : null;
    if (!email) { if (cookieToken(req)) res.setHeader('Set-Cookie', COOKIE('', 0)); return res.status(401).json({ error: 'Not logged in.' }); }
    const tok = reqToken(req);

    if (action === 'me') { // sliding login: every visit extends it 30 days; an old header-only login moves to the cookie
      await redis([['EXPIRE', 'sess:' + tok, String(SESSION_TTL)]]);
      res.setHeader('Set-Cookie', COOKIE(tok, SESSION_TTL));
      const [hasKey] = await redis([['EXISTS', 'bkey:' + email]]);
      return res.status(200).json({ ok: true, email, hasKey: !!hasKey });
    }
    if (action === 'logout') {
      await redis([['DEL', 'sess:' + tok]]);
      res.setHeader('Set-Cookie', COOKIE('', 0));
      return res.status(200).json({ ok: true });
    }
    if (action === 'keysave') {
      const key = String(body.key || ''), secret = String(body.secret || ''), net = body.net === 'live' ? 'live' : 'test';
      if (!/^[A-Za-z0-9]{16,128}$/.test(key) || !/^[A-Za-z0-9]{16,128}$/.test(secret)) return res.status(400).json({ error: 'That does not look like a Binance API key and secret.' });
      if (!ENC_IKM) return res.status(503).json({ error: 'Key saving is not set up on the server.' });
      await redis([['SET', 'bkey:' + email, seal(email, { key, secret, net, at: Date.now() })]]);
      return res.status(200).json({ ok: true, hint: key.slice(-4), net });
    }
    if (action === 'keyget') {
      if (await limited('rl:keyget:' + email, 120, 3600)) return res.status(429).json({ error: 'Too many key requests. Try again later.' });
      let k; try { k = await getKey(email); } catch (e) { return res.status(200).json({ ok: true, saved: false, error: 'Saved key could not be unlocked. Connect it again.' }); }
      if (!k) return res.status(200).json({ ok: true, saved: false });
      return res.status(200).json({ ok: true, saved: true, net: k.net, hint: k.key.slice(-4) }); // Dec 12: key and secret stay on the server
    }
    if (action === 'bx') { // signed Binance call made by the server for the app (see BX_PATHS)
      const method = String(body.method || 'GET').toUpperCase(), path = String(body.path || '');
      if (!['GET', 'POST', 'DELETE'].includes(method) || !BX_PATHS.has(path)) return res.status(400).json({ error: 'Binance call not allowed: ' + method + ' ' + path.slice(0, 60) });
      if (await limited('rl:bx:' + email, 1500, 300)) return res.status(429).json({ error: 'Too many Binance calls. Slow down.' });
      let k; try { k = await getKey(email); } catch (e) { k = null; }
      if (!k) return res.status(400).json({ error: 'No Binance key saved. Connect it in Account & Binance login.' });
      const r = await bxApp(email, k, method, path, body.params && typeof body.params === 'object' ? body.params : {});
      return res.status(200).json({ ok: true, status: r.status, body: r.body });
    }
    // Dec 18: futures history for the History tab (PnL calendar, chart, volume, margin). One call does the Binance work server-side and
    // keeps a cache in Redis (hinc:<email> = income rows, hvol:<email> = per-trade fills summary), so the tab opens fast and only new
    // data is fetched. Each call does a bounded amount of work; more: true = call again to fill older data / volumes.
    if (action === 'hist') {
      if (await limited('rl:hist:' + email, 120, 300)) return res.status(429).json({ error: 'Too many history refreshes. Wait a minute.' });
      let k; try { k = await getKey(email); } catch (e) { k = null; }
      if (!k) return res.status(400).json({ error: 'No Binance key saved. Connect it in Account & Binance login.' });
      const T0 = Date.now(), now = Date.now(), DAY = 86400000, WEEK = 7 * DAY - 1, BACK = 365 * DAY;
      const pool = async (items, n, fn) => { const out = []; let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const j = i++; try { out[j] = await fn(items[j]); } catch (e) { out[j] = null; } } })); return out; };
      let [cRaw, vRaw] = await redis([['GET', 'hinc:' + email], ['HGETALL', 'hvol:' + email]]);
      let c = null; try { c = JSON.parse(cRaw || 'null'); } catch (e) {}
      if (!c || body.reset) c = { rows: [], upto: 0, from: now };
      // 1) income: new rows since the last fetch, then older weeks back to a year (a few weeks per call)
      const T = { REALIZED_PNL: 'p', COMMISSION: 'c', FUNDING_FEE: 'f' }, seen = new Set(c.rows.map(r => r[4]));
      const wins = [];
      for (let f = Math.max(c.upto - 3600000, now - BACK); f < now && c.upto; f += WEEK + 1) wins.push([f, Math.min(f + WEEK, now)]);
      if (!c.upto) wins.push([now - WEEK, now]);
      let older = []; for (let e = (c.upto ? c.from : now - WEEK) - 1; e > now - BACK && older.length < 12; e -= WEEK + 1) older.push([Math.max(e - WEEK, now - BACK), e]);
      const fetched = await pool([...wins, ...older], 6, async ([a, b]) => { const r = await bxCall(k, 'GET', '/fapi/v1/income', { startTime: a, endTime: b, limit: 1000 }); if (r.status !== 200 || !Array.isArray(r.body)) throw new Error('income ' + r.status); return require('../lib/bnb.js').toUsdt(r.body); });
      if (fetched.slice(0, wins.length).some(x => x === null)) return res.status(502).json({ error: 'Binance did not answer, try again.' });
      fetched.forEach(list => (list || []).forEach(x => { const t = T[x.incomeType]; const id = String(x.tranId) + t + x.symbol; if (!t || !x.symbol || seen.has(id)) return; seen.add(id); c.rows.push([+x.time, x.symbol, t, +(+x.income).toFixed(6), id]); }));
      c.rows.sort((a, b) => a[0] - b[0]); c.upto = now;
      let okOlder = 0; for (const x of fetched.slice(wins.length)) { if (x === null) break; okOlder++; } // only move back past weeks that all loaded
      if (okOlder) c.from = Math.max(now - BACK, older[okOlder - 1][0]);
      const histDone = c.from <= now - BACK + DAY;
      await redis([['SET', 'hinc:' + email, JSON.stringify(c)]]);
      // 2) trades: a coin with no activity for 4 h starts a new trade
      const trades = [], last = {};
      for (const [t, sym, ty, v] of c.rows) {
        let x = last[sym]; if (!x || t - x.end > 4 * 3600000) { x = { sym, start: t, end: t, pnl: 0, fee: 0, fund: 0, closes: 0 }; trades.push(x); last[sym] = x; }
        x.end = t; if (ty === 'p') { x.pnl += v; x.closes++; } else if (ty === 'c') x.fee += v; else x.fund += v;
      }
      const done = trades.filter(x => x.closes > 0);
      // 3) volume, margin, side, entry/exit from the fills (cached per trade; userTrades only goes back 6 months)
      const vol = {}; for (let i = 0; i < (vRaw || []).length; i += 2) { try { vol[vRaw[i]] = JSON.parse(vRaw[i + 1]); } catch (e) {} }
      // Dec 22 FIX: fills were cached the first time a trade showed any PnL and never read again, so a trade still running (or whose last fill
      // came a moment later) kept a missing exit and too little volume. Re-read when the trade has newer activity, and once after 10 min.
      const stale = x => { const o = vol[x.sym + '|' + x.start]; if (!o) return true; if (x.end < now - 7 * DAY) return false; return o.end !== x.end || (o.at || 0) < x.end + 600000 && now > x.end + 600000; };
      const need = done.filter(x => stale(x) && now - x.start < 180 * DAY).sort((a, b) => b.start - a.start).slice(0, 40);
      let lev = {};
      if (need.length) { try { const r = await bxCall(k, 'GET', '/fapi/v2/positionRisk', {}); (Array.isArray(r.body) ? r.body : []).forEach(p => { lev[p.symbol] = +p.leverage || 1; }); } catch (e) {} }
      const newVol = [];
      if (need.length && Date.now() - T0 < 6000) await pool(need, 6, async (x) => {
        if (Date.now() - T0 > 8000) return;
        const r = await bxCall(k, 'GET', '/fapi/v1/userTrades', { symbol: x.sym, startTime: x.start - 120000, endTime: Math.min(x.end + 120000, x.start - 120000 + WEEK), limit: 1000 });
        if (r.status !== 200 || !Array.isArray(r.body)) return;
        const f = r.body; if (!f.length) { const o = { n: 0, end: x.end, at: now }; vol[x.sym + '|' + x.start] = o; newVol.push([x.sym + '|' + x.start, JSON.stringify(o)]); return; }
        const openSide = f[0].side, L = openSide === 'BUY';
        let notional = 0, oq = 0, on = 0, cq = 0, cn = 0;
        f.forEach(t => { const q = +t.qty, n = +t.quoteQty || q * +t.price; notional += n; if (t.side === openSide) { oq += q; on += n; } else { cq += q; cn += n; } });
        const lv = lev[x.sym] || 10;
        const o = { side: L ? 'LONG' : 'SHORT', vol: +notional.toFixed(2), margin: +(on / lv).toFixed(2), lev: lv, entry: oq ? +(on / oq).toPrecision(6) : 0, exit: cq ? +(cn / cq).toPrecision(6) : 0, qty: +oq.toPrecision(6), n: f.length, end: x.end, at: now };
        vol[x.sym + '|' + x.start] = o; newVol.push([x.sym + '|' + x.start, JSON.stringify(o)]);
      });
      if (newVol.length) await redis([['HSET', 'hvol:' + email, ...newVol.flat()]]);
      const out = done.map(x => Object.assign({}, vol[x.sym + '|' + x.start] || {}, { sym: x.sym, start: x.start, end: x.end, pnl: +x.pnl.toFixed(4), fee: +x.fee.toFixed(4), fund: +x.fund.toFixed(4), net: +(x.pnl + x.fee + x.fund).toFixed(4) }));
      const daily = {}; c.rows.forEach(([t, , ty, v]) => { const d = (daily[Math.floor(t / 3600000)] = daily[Math.floor(t / 3600000)] || [0, 0, 0]); d[ty === 'p' ? 0 : ty === 'c' ? 1 : 2] += v; }); // per hour: the app adds them into its own local days
      const hours = Object.keys(daily).map(h => [+h, ...daily[h].map(v => +v.toFixed(4))]);
      const pending = done.filter(x => !vol[x.sym + '|' + x.start] && now - x.start < 180 * DAY).length;
      return res.status(200).json({ ok: true, trades: out, hours, since: c.from, upto: c.upto, more: !histDone || pending > 0, pending, histDone });
    }
    if (action === 'keydel') {
      await redis([['DEL', 'bkey:' + email]]);
      return res.status(200).json({ ok: true });
    }
    // Server stop-mover (lib/stopmove.js): on/off switch and the plans the app leaves for trades it placed
    if (action === 'amvset') {
      await redis([[body.on ? 'SADD' : 'SREM', 'amv:on', email]]);
      return res.status(200).json({ ok: true, on: !!body.on });
    }
    if (action === 'amvget') {
      const [on, raw] = await redis([['SISMEMBER', 'amv:on', email], ['HGETALL', 'amv:p:' + email]]);
      const plans = {}; for (let i = 0; i < (raw || []).length; i += 2) { try { const p = JSON.parse(raw[i + 1]); plans[raw[i]] = { stage: p.stage || 0, note: p.note || '' }; } catch (e) {} }
      return res.status(200).json({ ok: true, on: !!on, plans });
    }
    if (action === 'cash') { // Dec 26: deposits and withdrawals, read only (lib/cashflow.js)
      if (await limited('rl:cash:' + email, 30, 300)) return res.status(429).json({ error: 'Too many refreshes. Wait a minute.' });
      let k; try { k = await getKey(email); } catch (e) { k = null; }
      if (!k) return res.status(400).json({ error: 'No Binance key saved. Connect it in Account.' });
      try { return res.status(200).json({ ok: true, ...(await require('../lib/cashflow.js').cashflow(redis, email, k, { kes: (await require('../lib/kes.js').kes()).rate })) }); }
      catch (e) { return res.status(502).json({ error: String(e.message || e).slice(0, 160) }); }
    }
    if (action === 'kes') return res.status(200).json({ ok: true, ...(await require('../lib/kes.js').kes()) }); // Dec 26: shillings for 1 dollar
    if (action === 'botstats') { // summaries written by the real scans (api/scan.js), for the Bot performance card
      const ivs = ['15m', '30m', '1h'];
      const r = await redis(ivs.map(iv => ['GET', 'bs:' + iv])); let real = null; try { real = await require('../lib/realstats.js').load(redis); } catch (e) {} // Dec 23: real = posted alerts and their results
      const out = {};
      ivs.forEach((iv, i) => { let s = null; try { s = JSON.parse(r[i] || 'null'); } catch (e) {} if (s) out[iv] = s; });
      return res.status(200).json({ ok: true, stats: out, real });
    }
    if (action === 'journal') { // Dec 16: every posted bot trade with its result, written by api/scan.js (hash 'jr', order in 'jrz')
      const ks = (await redis([['ZREVRANGE', 'jrz', '0', '199']]))[0] || [];
      const vals = ks.length ? (await redis([['HMGET', 'jr', ...ks]]))[0] || [] : [];
      let riskTest = null; try { riskTest = await require('../lib/riskpaper.js').load(redis); } catch (e) {} // 2.5% live against 1% paper
      return res.status(200).json({ ok: true, riskTest, trades: vals.map(v => { try { return JSON.parse(v); } catch (e) { return null; } }).filter(Boolean) });
    }
    if (action === 'jcsv') { // Dec 26: every trade of the journal as one CSV file (lib/journalcsv.js)
      if (await limited('rl:jcsv:' + email, 20, 300)) return res.status(429).json({ error: 'Too many downloads. Wait a few minutes.' });
      return res.status(200).json(await require('../lib/journalcsv.js').make(redis, body.mine));
    }
    // Telegram price alerts (lib/pricealerts.js): kept on the server, checked every minute
    if (action === 'palist') {
      const [raw, hist] = await redis([['HGETALL', 'pa:' + email], ['LRANGE', 'pa:hist:' + email, '0', '19']]);
      const active = []; for (let i = 0; i < (raw || []).length; i += 2) { try { active.push(Object.assign({ id: raw[i] }, JSON.parse(raw[i + 1]))); } catch (e) {} }
      return res.status(200).json({ ok: true, active, hist: (hist || []).map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean) });
    }
    if (action === 'paadd') {
      const a = body.alert || {}, sym = String(a.sym || '').toUpperCase(), price = +a.price;
      if (!/^[A-Z0-9]{2,30}$/.test(sym) || !(price > 0) || !['up', 'down'].includes(a.dir)) return res.status(400).json({ error: 'Bad alert.' });
      const [n] = await redis([['HLEN', 'pa:' + email]]);
      if (n >= 50) return res.status(400).json({ error: 'Alert limit reached (50). Delete some first.' });
      const id = String(a.id || crypto.randomBytes(6).toString('hex')).replace(/[^a-z0-9]/gi, '').slice(0, 20) || crypto.randomBytes(6).toString('hex');
      await redis([['HSET', 'pa:' + email, id, JSON.stringify({ sym, price, dir: a.dir, note: String(a.note || '').slice(0, 40), created: Date.now(), spot: a.spot ? 1 : 0 })], ['SADD', 'pa:users', email]]);
      return res.status(200).json({ ok: true, id });
    }
    if (action === 'padel') {
      await redis([['HDEL', 'pa:' + email, String(body.id || '')]]);
      return res.status(200).json({ ok: true });
    }
    if (action === 'pahistclear') { await redis([['DEL', 'pa:hist:' + email]]); return res.status(200).json({ ok: true }); }
    // automatic entries (lib/autotrade.js), live Binance
    if (action === 'autset') {
      const cmds = [[body.on ? 'SADD' : 'SREM', 'aut:on', email]];
      if (body.riskPct !== undefined) { const p = Math.max(0.5, Math.min(10, +body.riskPct || 0)); if (!(+body.riskPct > 0)) return res.status(400).json({ error: 'Risk % must be above 0.' }); cmds.push(['SET', 'aut:cfg:' + email, JSON.stringify({ riskPct: p })]); } // % of the balance
      else if (body.riskUsd !== undefined) { const r = Math.max(0.1, Math.min(100, +body.riskUsd || 1)); cmds.push(['SET', 'aut:cfg:' + email, JSON.stringify({ riskUsd: r })]); }
      await redis(cmds);
      return res.status(200).json({ ok: true, on: !!body.on });
    }
    if (action === 'autget') {
      const [on, cfg, log] = await redis([['SISMEMBER', 'aut:on', email], ['GET', 'aut:cfg:' + email], ['LRANGE', 'aut:log:' + email, '0', '9']]);
      let c = {}; try { c = JSON.parse(cfg || '{}') || {}; } catch (e) {}
      return res.status(200).json({ ok: true, on: !!on, riskUsd: c.riskUsd || 1, riskPct: +c.riskPct || 0, log: (log || []).map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean) });
    }
    if (action === 'plansave') {
      const p = body.plan || {}, sym = String(p.sym || '').toUpperCase();
      if (!/^[A-Z0-9]{2,30}$/.test(sym) || !['LONG', 'SHORT'].includes(p.side)) return res.status(400).json({ error: 'Bad plan.' });
      const nums = ['entry', 'sl', 'tp1', 'tp2', 'tp3'].reduce((o, k) => { o[k] = +p[k] || 0; return o; }, {});
      const plan = Object.assign({ side: p.side, tpIds: (p.tpIds || []).slice(0, 3).map(String), stopId: String(p.stopId || ''), stage: 0, at: Date.now() }, nums);
      await redis([['HSET', 'amv:p:' + email, sym, JSON.stringify(plan)], ['EXPIRE', 'amv:p:' + email, String(30 * 24 * 3600)]]);
      return res.status(200).json({ ok: true });
    }
    if (action === 'load') {
      const [d] = await redis([['GET', 'udata:' + email]]);
      let data = null; try { data = d ? JSON.parse(d) : null; } catch (e) {}
      return res.status(200).json({ ok: true, data });
    }
    if (action === 'save') {
      const s = JSON.stringify(body.data || {});
      if (s.length > MAX_DATA) return res.status(413).json({ error: 'Saved data is too large (max 256 KB).' });
      await redis([['SET', 'udata:' + email, s]]);
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'Unknown action.' });
  } catch (e) {
    return res.status(500).json({ error: 'Server error: ' + e.message });
  }
};

// exported for the scanner: is this request from a logged-in user?
module.exports.sessionEmail = async (req) => { try { return await sessionEmail(req); } catch (e) { return null; } };

// exported for the server stop-mover: the user's saved Binance key, unlocked on the server only
module.exports.loadKey = async (email) => loginAllowed(email) ? getKey(email) : null; // also moves old keys to TRADE_KEY_SECRET
module.exports.redis = redis;
