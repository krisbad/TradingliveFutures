// migrate.js - one-time copy of the bot's HISTORY from the old Upstash Redis into the current one.
//
// Env vars (Vercel): OLD_REDIS_URL, OLD_REDIS_TOKEN (the old database, read-only token is enough), CRON_SECRET or a temporary MIGRATE_KEY.
//   /api/migrate?key=SECRET            -> info only: key counts by prefix in both databases + oldest trade / journal entry
//   /api/migrate?key=SECRET&go=1       -> copies one batch; repeat with &cursor=<next> until done=true
//
// Only learning/history keys are copied (trade log tlh/tlz/tlsh, journal jr/jrz, histories). Never copied: sessions, accounts,
// Binance keys (encrypted with the old secret), locks, open-position state, alert dedupe keys - those would confuse the live bot.
// Merge never overwrites: hash fields HSETNX, sorted sets ZADD NX, sets SADD, strings SET NX, lists only append items not already there.
// When the copy is finished, delete OLD_REDIS_URL / OLD_REDIS_TOKEN and this file.

const NEW_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const NEW_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const OLD_URL = process.env.OLD_REDIS_URL;
const OLD_TOKEN = process.env.OLD_REDIS_TOKEN;

const EXACT = new Set(['tlh', 'tlz', 'tlsh', 'jr', 'jrz', 'lastsig']);
const PREFIX = ['tl:', 'lm:hist:', 'sweep:log:', 'bsh:', 'hvol:'];
const NEVER = ['bsh:tick', 'lm:tick'];
const wanted = k => !NEVER.some(p => k.startsWith(p)) && !k.endsWith(':lock') && (EXACT.has(k) || PREFIX.some(p => k.startsWith(p)));

async function pipe(url, token, cmds) {
  const r = await fetch(url + '/pipeline', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds),
  });
  if (!r.ok) { let why = ''; try { why = (await r.text()).replace(/[A-Za-z0-9_-]{30,}/g, '…').slice(0, 200); } catch (e) {} throw new Error('redis HTTP ' + r.status + ' (' + (url === OLD_URL ? 'old' : 'new') + ' db) ' + why); }
  return (await r.json()).map(x => { if (x.error) throw new Error(x.error); return x.result; });
}
const oldR = c => pipe(OLD_URL, OLD_TOKEN, c);
const newR = c => pipe(NEW_URL, NEW_TOKEN, c);
const pairs = a => { const o = []; for (let i = 0; i < (a || []).length; i += 2) o.push([a[i], a[i + 1]]); return o; };
const iso = ms => (ms && isFinite(ms)) ? new Date(Number(ms)).toISOString() : null;

async function prefixCounts(r) {
  const counts = {}; let cur = '0', n = 0;
  do {
    const [res] = await r([['SCAN', cur, 'COUNT', 1000]]);
    cur = String(res[0]);
    for (const k of res[1]) { const p = k.includes(':') ? k.split(':')[0] + ':' : k; counts[p] = (counts[p] || 0) + 1; n++; }
  } while (cur !== '0' && n < 200000);
  return { total: n, byPrefix: counts };
}
async function oldest(r) {
  const [tl, tlN, jr, jrN] = await r([['ZRANGE', 'tlz', 0, 0, 'WITHSCORES'], ['ZCARD', 'tlz'], ['ZRANGE', 'jrz', 0, 0, 'WITHSCORES'], ['ZCARD', 'jrz']]);
  return { tradeLog: tlN, firstTrade: iso(tl && tl[1]), firstTradeKey: tl && tl[0], journal: jrN, firstJournal: iso(jr && jr[1]) };
}

async function copyKey(k) {
  const [type, pttl] = await oldR([['TYPE', k], ['PTTL', k]]);
  const [existed] = await newR([['EXISTS', k]]);
  let added = 0;
  if (type === 'hash') {
    const f = pairs((await oldR([['HGETALL', k]]))[0]);
    for (let i = 0; i < f.length; i += 200) { const r = await newR(f.slice(i, i + 200).map(([a, b]) => ['HSETNX', k, a, b])); added += r.reduce((s, x) => s + (x || 0), 0); }
  } else if (type === 'zset') {
    const m = pairs((await oldR([['ZRANGE', k, 0, -1, 'WITHSCORES']]))[0]);
    for (let i = 0; i < m.length; i += 500) { const c = ['ZADD', k, 'NX']; m.slice(i, i + 500).forEach(([mem, sc]) => c.push(sc, mem)); added += (await newR([c]))[0] || 0; }
  } else if (type === 'set') {
    const m = (await oldR([['SMEMBERS', k]]))[0] || [];
    for (let i = 0; i < m.length; i += 500) added += (await newR([['SADD', k, ...m.slice(i, i + 500)]]))[0] || 0;
  } else if (type === 'list') {
    const oldL = (await oldR([['LRANGE', k, 0, -1]]))[0] || [];
    const have = new Set(existed ? ((await newR([['LRANGE', k, 0, -1]]))[0] || []) : []);
    const add = oldL.filter(x => !have.has(x));           // old items are older -> they go at the tail (lists are LPUSH newest-first)
    for (let i = 0; i < add.length; i += 500) await newR([['RPUSH', k, ...add.slice(i, i + 500)]]);
    added = add.length;
  } else if (type === 'string') {
    const v = (await oldR([['GET', k]]))[0];
    if (v != null) added = (await newR([['SET', k, v, 'NX']]))[0] === 'OK' ? 1 : 0;
  } else return { k, type, skipped: true };
  if (!existed && pttl > 0 && added) await newR([['PEXPIRE', k, pttl]]);
  return { k, type, added };
}

module.exports = async (req, res) => {
  const q = req.query || {}, secret = process.env.CRON_SECRET, mk = process.env.MIGRATE_KEY;
  const ok = (secret && (req.headers.authorization === `Bearer ${secret}` || q.key === secret)) || (mk && q.key === mk);
  if (!ok) return res.status(401).json({ error: 'unauthorized' });
  if (!OLD_URL || !OLD_TOKEN) return res.status(400).json({ error: 'Set OLD_REDIS_URL and OLD_REDIS_TOKEN in Vercel env vars, then redeploy' });
  if (!NEW_URL || !NEW_TOKEN) return res.status(400).json({ error: 'current Redis is not configured' });
  try {
    if (!q.go) {
      const [oldInfo, newInfo, oldFirst, newFirst] = await Promise.all([prefixCounts(oldR), prefixCounts(newR), oldest(oldR), oldest(newR)]);
      return res.json({ mode: 'info', old: { ...oldFirst, keys: oldInfo }, current: { ...newFirst, keys: newInfo }, next: 'add &go=1 to copy' });
    }
    const t0 = Date.now(); let cur = String(q.cursor || '0'); const done = [], errors = []; let scanned = 0;
    do {
      const [res2] = await oldR([['SCAN', cur, 'COUNT', 200]]);
      cur = String(res2[0]);
      for (const k of res2[1]) {
        scanned++;
        if (!wanted(k)) continue;
        try { done.push(await copyKey(k)); } catch (e) { errors.push({ k, error: String(e.message || e).slice(0, 120) }); }
      }
    } while (cur !== '0' && Date.now() - t0 < 40000);
    const after = await oldest(newR);
    return res.json({ mode: 'copy', done: cur === '0', cursor: cur, scanned, copiedKeys: done.length,
      itemsAdded: done.reduce((s, x) => s + (x.added || 0), 0), copied: done, errors, currentNow: after,
      next: cur === '0' ? 'finished - remove OLD_REDIS_URL / OLD_REDIS_TOKEN' : `run again with &go=1&cursor=${cur}` });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e).slice(0, 200) });
  }
};
