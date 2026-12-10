// Accounts for the chart page: sign up, log in, log out, who am I, and a per-user saved-data blob (journal, notes, settings).
// Storage: the same Upstash Redis as the bot.
//   acct:<email>      hash  { salt, hash, created }   password = scrypt(password, salt), never stored in plain text
//   sess:<token>      string email, expires after 30 days
//   udata:<email>     string JSON blob the page saves (max 256 KB)
//   rl:<kind>:<who>   counters that slow down password guessing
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
  if (!r.ok) throw new Error('redis HTTP ' + r.status);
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

async function sessionEmail(req) {
  const t = String(req.headers['x-session'] || '');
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
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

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
        if (await limited('rl:signup:' + ip, 5, 3600)) return res.status(429).json({ error: 'Too many new accounts from this network. Try again in an hour.' });
        const salt = crypto.randomBytes(16).toString('hex');
        const hash = (await scrypt(pw, salt)).toString('hex');
        const [created] = await redis([['HSETNX', 'acct:' + email, 'hash', hash]]);
        if (!created) return res.status(409).json({ error: 'An account with this email already exists. Log in instead.' });
        await redis([['HSET', 'acct:' + email, 'salt', salt, 'created', String(Date.now())]]);
        return res.status(200).json({ ok: true, email, token: await newSession(email) });
      }

      if (await limited('rl:login:' + email, 10, 900)) return res.status(429).json({ error: 'Too many wrong passwords for this account. Wait 15 minutes.' });
      const [acct] = await redis([['HGETALL', 'acct:' + email]]);
      const a = {};
      if (Array.isArray(acct)) for (let i = 0; i < acct.length; i += 2) a[acct[i]] = acct[i + 1];
      // same work and same message whether or not the account exists
      const got = await scrypt(pw, a.salt || 'no-account-salt');
      const want = a.hash && a.salt ? Buffer.from(a.hash, 'hex') : null;
      if (!want || want.length !== got.length || !crypto.timingSafeEqual(want, got)) return res.status(401).json({ error: 'Wrong email or password.' });
      await redis([['DEL', 'rl:login:' + email]]);
      return res.status(200).json({ ok: true, email, token: await newSession(email) });
    }

    const email = await sessionEmail(req);
    if (!email) return res.status(401).json({ error: 'Not logged in.' });

    if (action === 'me') return res.status(200).json({ ok: true, email });
    if (action === 'logout') {
      await redis([['DEL', 'sess:' + String(req.headers['x-session'])]]);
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
