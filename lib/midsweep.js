// MIDDAY SWEEP SHORT (Dec 22, owner: "set it up and send its triggers"). Telegram messages only: no orders, no auto-trade, not in the 15m alerts' stats.
// Range = high/low of 08:00-16:00 UTC (11am-7pm Nairobi). In the 8 hours after it (7pm-3am Nairobi): price pokes above the range high and a 15m
// candle closes back inside within 2 hours -> SHORT at that close, stop past the wick + 0.15 ATR (min 0.9%, max 3%), target = the range low (1R+ away).
// Same rule as scripts/sessions.js "CONTROL ... SHORT target other side". 80 days, 40 coins: 90.9R | 123.9R | -65.9R (last month LOST), 33% win.
// Every trigger is followed on paper to target / stop / 48h, result sent, kept in Redis: mid:open, mid:log. OFF since Dec 23 (owner; 13 paper trades, 0 wins, -14.65R, and 320 days lost too). On: &midsweep=1 or env MID_SWEEP=1.
'use strict';
const H = 3600e3, DAY = 24 * H, BAR = 900e3, COST = 0.14, HOLD = 192, TOP = 40;
const bar = (r) => ({ t: +r[0], h: +r[2], l: +r[3], c: +r[4] });

// bars: closed 15m candles, oldest first. Returns the trigger if the LAST candle is one.
function triggerAt(bars) {
  const n = bars.length - 1; if (n < 100) return null;
  const last = bars[n], day = Math.floor(last.t / DAY) * DAY, from = day + 8 * H, mid = day + 16 * H; if (last.t < mid) return null;
  let hi = -Infinity, lo = Infinity, k = 0, first = -1, ext = -Infinity;
  let i = n; while (i > 0 && bars[i - 1].t >= from) i--;
  for (; i <= n; i++) {
    const b = bars[i]; if (b.t < mid) { hi = Math.max(hi, b.h); lo = Math.min(lo, b.l); k++; continue; }
    if (k !== 32 || !(hi > lo)) return null;
    if (first < 0 && b.h <= hi) continue;
    if (first < 0) first = i;
    ext = Math.max(ext, b.h); if (i - first >= 8) return null;   // stayed out 2 hours: a real breakout, no trade today
    if (b.c > lo && b.c < hi) { if (i !== n) return null; break; } // an earlier candle already was today's trigger
    if (i === n) return null;
  }
  if (first < 0) return null;
  let a = null; for (let j = 1; j <= n; j++) { const p = bars[j - 1].c, tr = Math.max(bars[j].h - bars[j].l, Math.abs(bars[j].h - p), Math.abs(bars[j].l - p)); a = a === null ? tr : a + (tr - a) / 14; }
  const e = last.c, risk = Math.max(ext - e + 0.15 * a, e * 0.009); if (risk / e > 0.03 || e - lo < risk) return null;
  return { day, t: last.t + BAR - 1, entry: e, stop: e + risk, target: lo, hi, risk, rr: (e - lo) / risk };
}
// Dec 22 (owner): targets stay INSIDE the range: TP1 = the middle of the 11am-7pm range, last TP = its low. Middle too close to the entry (under 0.5R) -> halfway.
function tp1Of(g) { const m = (g.hi + g.target) / 2; return g.hi > g.target && g.entry - m >= 0.5 * g.risk ? m : (g.entry + g.target) / 2; }
// Dec 22 (owner): a SHORT opened by hand from one of these alerts gets ITS targets, not those of an older 15m/30m alert (STRKUSDT).
// Match = alert still open on paper, trade opened from one candle before it to 4 h after it, entry between its target and stop. Newest match wins.
function matchHand(list, sym, opened, ent) {
  return list.filter(p => p.sym === sym && opened >= p.t - BAR && opened <= p.t + 4 * H && ent < p.stop && ent > p.target).sort((a, b) => b.t - a.t)[0] || null;
}
async function openAlerts(redis) {
  const f = (await redis([['HGETALL', 'mid:open']]))[0] || [], out = [];
  for (let i = 0; i < f.length; i += 2) { try { out.push(JSON.parse(f[i + 1])); } catch (e) {} } return out;
}
// as an alert for lib/stopmove.js. Alerts saved before hi was kept: the range high is read from Binance.
async function asSig(p, getKlines) {
  let hi = +p.hi || 0;
  if (!hi) { const day = Math.floor((p.t - 1) / DAY) * DAY; hi = Math.max(0, ...(await getKlines(day + 8 * H, 32)).filter(r => +r[0] < day + 16 * H).map(r => +r[2])); }
  return { side: 'SHORT', entry: p.entry, stop: p.stop, tp1: tp1Of({ ...p, hi }), tp2: p.target, tp3: p.target, iv: 'midday sweep', t: p.t, mid: 1 };
}
// null = still open
function resolve(bars, p) {
  const cost = COST / (p.risk / p.entry * 100); let n = 0;
  for (const b of bars) { if (b.t <= p.t) continue; n++;
    if (b.h >= p.stop) return { how: 'STOP', r: -1 - cost };
    if (b.l <= p.target) return { how: 'TARGET', r: (p.entry - p.target) / p.risk - cost };
    if (n >= HOLD) return { how: '48h limit', r: (p.entry - b.c) / p.risk - cost }; }
  return null;
}
// o: { redis, send(text), raws: Map(sym -> raw klines, by volume), fetchRaw(sym, startMs), fmt, link(sig), now }
async function run(o) {
  const now = o.now || Date.now(), closed = (raw) => raw.filter(r => +r[6] < now).map(bar), out = { sent: [], closed: [] };
  const flat = (await o.redis([['HGETALL', 'mid:open']]))[0] || [], sg = (x) => (x >= 0 ? '+' : '') + x.toFixed(2);
  for (let i = 0; i < flat.length; i += 2) {
    let p; try { p = JSON.parse(flat[i + 1]); } catch (e) { continue; }
    let raw = o.raws.get(p.sym); if (!raw || +raw[0][0] > p.t + 1) { try { raw = await o.fetchRaw(p.sym, p.t + 1); } catch (e) { continue; } }
    const r = resolve(closed(raw), p); if (!r) continue;
    const got = await o.redis([['HDEL', 'mid:open', flat[i]]]); if (!+got[0]) continue; // another run already closed it
    await o.redis([['HSET', 'mid:log', flat[i], JSON.stringify({ sym: p.sym, t: p.t, r: +r.r.toFixed(3), how: r.how })]]); out.closed.push({ sym: p.sym, how: r.how, r: r.r });
  }
  const hits = []; let k = 0;
  for (const [sym, raw] of o.raws) {
    if (sym === 'BTCUSDT') continue; if (++k > TOP) break;
    const bars = closed(raw), last = bars[bars.length - 1]; if (!last || now - (last.t + BAR) > 10 * 60e3) continue; // late run: the entry price is gone
    const g = triggerAt(bars); if (!g) continue;
    if ((await o.redis([['SET', `mid:seen:${sym}:${g.day}`, '1', 'NX', 'EX', '172800']]))[0] !== 'OK') continue;
    await o.redis([['HSET', 'mid:open', `${sym}:${g.t}`, JSON.stringify({ sym, t: g.t, entry: g.entry, stop: g.stop, target: g.target, risk: g.risk, hi: g.hi })]]); hits.push(Object.assign({ sym }, g));
  }
  if (hits.length) {
    const pc = (x, e) => (Math.abs(x - e) / e * 100).toFixed(2) + '%';
    const block = (g) => `<b>${g.sym}</b> 🔴 SHORT\nEntry ${o.fmt(g.entry)} · Stop ${o.fmt(g.stop)} (${pc(g.stop, g.entry)})\nTP1 ${o.fmt(tp1Of(g))} (middle of the range, ${((g.entry - tp1Of(g)) / g.risk).toFixed(1)}R)\nTP2 ${o.fmt(g.target)} (range low, ${g.rr.toFixed(1)}R)\n<a href="${o.link(g)}">Open chart</a>`;
    for (let i = 0; i < hits.length; i += 8) await o.send('🌙 <b>MIDDAY SWEEP</b> · paper test, NOT auto-traded\nPoked above the 11am-7pm high, closed back inside.\n\n' + hits.slice(i, i + 8).map(block).join('\n\n') + '\n\n<i>Lost money in the last month of the 80-day test.</i>');
    out.sent = hits.map(g => g.sym);
  }
  if (out.closed.length) {
    const lg = (await o.redis([['HVALS', 'mid:log']]))[0] || [], rs = lg.map(x => { try { return JSON.parse(x).r; } catch (e) { return null; } }).filter(Number.isFinite), tot = rs.reduce((a, b) => a + b, 0);
    out.total = { trades: rs.length, wins: rs.filter(r => r > 0).length, totalR: +tot.toFixed(1) };
    await o.send('🌙 <b>MIDDAY SWEEP results</b> · paper\n' + out.closed.slice(0, 30).map(x => `${x.r > 0 ? '✅' : '❌'} ${x.sym} ${x.how} ${sg(x.r)}R`).join('\n') + `\n\nSo far: ${rs.length} trades, ${Math.round(out.total.wins / rs.length * 100)}% win, <b>${sg(tot)}R</b> after costs`);
  }
  return out;
}
module.exports = { tp1Of, matchHand, openAlerts, asSig, triggerAt, resolve, run, bar, TOP };
