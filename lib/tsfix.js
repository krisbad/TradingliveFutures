// ONE-TIME REPAIR (Dec 23, owner: "yes"). At 11:28 UTC the old Vercel copy ran a real scan with a 3-hour time stop, so four open 15m shorts were saved as finished after
// 3 hours (ICP, ETHFI, UNI, 1000PEPE). This removes those four results from the trade log and reopens them in the journal; the scan then saves the real result when each
// trade hits its target or stop. Touches no orders or positions. Runs once (Redis once:tsfix-2026-12-23), before the 15m scan saves its finished trades.
'use strict';
const FLAG = 'once:tsfix-2026-12-23', SYMS = ['ICPUSDT', 'ETHFIUSDT', 'UNIUSDT', '1000PEPEUSDT'], FROM = Date.UTC(2026, 11, 23, 7), TO = Date.UTC(2026, 11, 23, 8, 30), H3 = 3 * 36e5, SLOP = 16 * 6e4;
const parse = v => { try { return v ? JSON.parse(v) : null; } catch (e) { return null; } };
const wrong = (r, k) => !!r && r.iv === '15m' && r.side === 'SHORT' && SYMS.includes(r.sym) && r.t >= FROM && r.t <= TO && k === `${r.sym}:15m:${r.t}`;
let done = false;
async function run(redis) {
  if (done) return null; if ((await redis([['GET', FLAG]]))[0]) { done = true; return null; }
  const [tk, jk] = await redis([['ZRANGEBYSCORE', 'tlz', FROM, TO], ['ZRANGEBYSCORE', 'jrz', FROM, TO]]), pick = l => (l || []).filter(k => SYMS.some(s => k.startsWith(s + ':15m:'))), T = pick(tk), J = pick(jk), cmds = [], out = { log: [], journal: [] };
  const [tv, jv] = [T.length ? (await redis([['HMGET', 'tlh', ...T]]))[0] : [], J.length ? (await redis([['HMGET', 'jr', ...J]]))[0] : []];
  T.forEach((k, i) => { const r = parse(tv[i]); if (wrong(r, k) && Math.abs(r.held - H3) <= SLOP) { cmds.push(['HDEL', 'tlh', k], ['ZREM', 'tlz', k]); out.log.push(r.sym); } });
  J.forEach((k, i) => { const r = parse(jv[i]); if (!wrong(r, k) || r.status !== 'time stop') return; const ev = (r.events || []).filter(e => e.type !== 'TS'), { exit, closed, ...rest } = r; cmds.push(['HSET', 'jr', k, JSON.stringify({ ...rest, events: ev, status: r.tp ? 'tp' + r.tp + ' (running)' : 'open', r: ev.length ? ev[ev.length - 1].r : null })]); out.journal.push(r.sym); });
  cmds.push(['SET', FLAG, JSON.stringify(out)]); await redis(cmds); done = true; console.log('[tsfix] ' + JSON.stringify(out)); return out;
}
module.exports = { run, _reset: () => { done = false; } };
