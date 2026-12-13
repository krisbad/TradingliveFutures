// MISSED-TRADE TRACKER (Dec 13) — SHADOW ONLY: nothing here filters, sends or trades.
// Every setup the bot did NOT take is saved with the reason it was skipped, then followed on later scans
// with the same levels (entry, stop, TP1-3) to see whether it would have hit a TP or the stop.
// Sent alerts are saved too (reason "SENT"), so each skip reason can be compared against the trades the bot did take.
//
// Layers:
//   filter : the signal formed but a rule blocked it before it became an alert (rally rule, HTF trend, BTC guards, ADX, cooldown, ...)
//            (rules that reject a candle before any levels exist, e.g. weak volume or stop too wide, can't be followed and are not saved)
//   alert  : the alert was ready but not posted (price moved from entry, side/coin paused by learning, model skip, exposure cap, too many alerts)
//   auto   : the alert was posted but auto-trade did not take it (one trade per coin per day, daily loss limit, late alert, ...)
//
// Redis:  ms:p:<iv>  hash   sym:closeTime:side -> pending setup (first reason wins)
//         ms:log:<iv> list  finished results, newest first, max 2000
// Scoring: same as the bot's tracker (1/3 at each TP, stop to entry after TP1 and to TP1 after TP2, time stop with no TP1,
// conservative: stop counts first when one candle touches both), net of fees in R. Also "tp1All" = close everything at TP1
// (what auto-trade does on 15m longs). Not modelled: time-stop grace and the BTC-warning close.

const PEND = (iv) => 'ms:p:' + iv;
const LOG = (iv) => 'ms:log:' + iv, LOG_MAX = 2000, MAX_AGE_MS = 5 * 86400000;

// one text per kind of reason: numbers and details in brackets removed, so the same rule always lands in the same group
function reasonKey(text) {
  return String(text || 'unknown').replace(/^[⏳⏭️⌛✅\s]+/u, '').split(' (')[0].split('; ')[0]
    .replace(/(?<![A-Za-z\d.])[-+]?\d+(\.\d+)?(?![\d.]|[hmdHMD]\b)/g, '#').replace(/\s+/g, ' ').trim().slice(0, 90);
}

function rec(layer, reason, x, iv) {
  if (!x || !x.side || !Number.isFinite(+x.entry) || !Number.isFinite(+x.stop) || !Number.isFinite(+x.tp1) || !x.closeTime) return null;
  return { l: layer, k: reasonKey(reason), s: x.sym, d: x.side, ct: x.closeTime, iv,
    e: +x.entry, st: +x.stop, t1: +x.tp1, t2: +x.tp2, t3: +x.tp3, m: x.tp3R || 3, at: Date.now() };
}
const field = (r) => `${r.s}:${r.ct}:${r.d}`;

// recs -> commands. filter/alert skips: first reason wins (HSETNX), so they never overwrite a SENT alert of the same candle.
// sent and auto overwrite (HSET): SENT is written first, then auto-trade's skip of that alert replaces it.
function saveCmds(recs, iv) {
  return recs.filter(Boolean).map(r => [r.l === 'sent' || r.l === 'auto' ? 'HSET' : 'HSETNX', PEND(iv), field(r), JSON.stringify(r)]);
}

// follow one setup on the loaded candles. ohlc rows: [open, high, low, close, closeTime], closed candles only.
// returns a trade-like object (status, events) the bot's own tradeRs() can score, or null while still running.
function follow(r, ohlc, o) {
  const i = ohlc.findIndex(k => k[4] === r.ct);
  if (i < 0) return { gone: true };
  const long = r.d === 'LONG', risk = Math.abs(r.e - r.st), tps = [r.t1, r.t2, r.t3];
  const t = { sym: r.s, side: r.d, entry: r.e, stop: r.st, risk, tp3R: r.m, events: [], status: 'OPEN', closeTime: r.ct };
  if (!(risk > 0)) return { gone: true };
  let tp = 0, cur = r.st, firstTp1 = null;
  for (let j = i + 1; j < ohlc.length; j++) {
    const [, hi, lo, cl, ct] = ohlc[j];
    if (o.timeStopBars > 0 && tp === 0 && j - i > o.timeStopBars) {
      const cj = ohlc[j - 1][3], rr = (long ? cj - r.e : r.e - cj) / risk;
      t.events.push({ type: 'TS', time: ohlc[j - 1][4], r: +Math.max(-1, Math.min(1, rr)).toFixed(2) }); t.status = 'TS'; break;
    }
    if (long ? lo <= cur : hi >= cur) {
      t.events.push({ type: 'SL', time: ct, r: +((long ? cur - r.e : r.e - cur) / risk).toFixed(2) }); t.status = 'SL'; break;
    }
    let reached = tp;
    tps.forEach((lv, m) => { if (Number.isFinite(lv) && (long ? hi >= lv : lo <= lv)) reached = Math.max(reached, m + 1); });
    if (reached > tp) {
      tp = reached; if (firstTp1 === null) firstTp1 = j;
      t.events.push({ type: 'TP' + tp, time: ct, r: tp === 3 ? r.m : tp });
      if (tp === 3) { t.status = 'TP3'; break; }
      if (o.stopMove > 0) { const ns = o.stopMove === 1 && tp >= 2 ? r.t1 : r.e; if (long ? ns > cur : ns < cur) cur = ns; }
    }
  }
  if (t.status === 'OPEN') return null;
  t.tp1Hit = firstTp1 !== null;
  return t;
}

// o: { stopMove, timeStopBars, tradeRs, cost }  — cost(t) = fees in R for that trade
async function resolve(redis, iv, byRes, o) {
  const raw = (await redis([['HGETALL', PEND(iv)]]))[0] || [];
  const done = [], del = [], now = Date.now();
  let pending = 0;
  for (let k = 0; k < raw.length; k += 2) {
    let r; try { r = JSON.parse(raw[k + 1]); } catch (e) { del.push(raw[k]); continue; }
    const res = byRes.get(r.s);
    if (!res || !res.ohlc) { if (now - r.at > MAX_AGE_MS) del.push(raw[k]); else pending++; continue; } // coin not scanned this run
    const t = follow(r, res.ohlc, o);
    if (t && t.gone) { del.push(raw[k]); continue; }
    if (!t) { if (now - r.at > MAX_AGE_MS) del.push(raw[k]); else pending++; continue; }
    const g = o.tradeRs(t), c = o.cost(t);
    const tsE = t.events.find(e => e.type === 'TS'), slE = t.status === 'SL' && !t.tp1Hit ? t.events[t.events.length - 1] : null;
    const all1 = t.tp1Hit ? 1 : tsE ? tsE.r : slE ? slE.r : -1; // close everything at TP1
    done.push({ ...r, x: t.status, b: t.events.filter(e => /^TP/.test(e.type)).length ? Math.max(...t.events.filter(e => /^TP/.test(e.type)).map(e => +e.type.slice(2))) : 0,
      net: +(g.rs - c).toFixed(3), n1: +(all1 - c).toFixed(3), end: t.events[t.events.length - 1].time });
    del.push(raw[k]);
  }
  const cmds = [];
  if (done.length) cmds.push(['LPUSH', LOG(iv), ...done.map(d => JSON.stringify(d))], ['LTRIM', LOG(iv), '0', String(LOG_MAX - 1)]);
  if (del.length) cmds.push(['HDEL', PEND(iv), ...del]);
  if (cmds.length) await redis(cmds);
  return { finishedNow: done.length, stillRunning: pending };
}

function group(list) {
  const n = list.length, w = list.filter(x => x.net > 0).length, tot = list.reduce((a, x) => a + x.net, 0), tot1 = list.reduce((a, x) => a + x.n1, 0);
  return { trades: n, wins: w, losses: n - w, winRate: n ? +(w / n * 100).toFixed(1) + '%' : 'n/a', tp1Hit: n ? +(list.filter(x => x.b >= 1).length / n * 100).toFixed(1) + '%' : 'n/a',
    tp3: list.filter(x => x.x === 'TP3').length, totalR: +tot.toFixed(1), avgR: n ? +(tot / n).toFixed(2) : null, tp1AllAvgR: n ? +(tot1 / n).toFixed(2) : null };
}

async function report(redis, iv, extra) {
  const raw = (await redis([['LRANGE', LOG(iv), '0', String(LOG_MAX - 1)]]))[0] || [];
  const list = []; raw.forEach(s => { try { const o = JSON.parse(s); if (o.iv === iv) list.push(o); } catch (e) {} });
  const sent = list.filter(x => x.l === 'sent'), base = { LONG: group(sent.filter(x => x.d === 'LONG')), SHORT: group(sent.filter(x => x.d === 'SHORT')) };
  const by = {};
  list.filter(x => x.l !== 'sent').forEach(x => { const key = `${x.l} | ${x.d} | ${x.k}`; (by[key] = by[key] || []).push(x); });
  const rows = Object.entries(by).map(([key, l]) => {
    const [layer, side, reason] = key.split(' | '), g = group(l), b = base[side];
    // verdict only once there is enough data on both sides of the comparison
    const verdict = g.trades < 20 || !b || b.trades < 20 ? 'collecting (need 20+ skipped and 20+ sent trades)'
      : g.avgR > b.avgR + 0.1 ? 'blocks BETTER trades than the ones sent — loosen or switch off'
      : g.avgR < b.avgR - 0.1 ? 'blocks worse trades — keep it' : 'about the same as sent trades — no clear edge';
    return { layer, side, reason, ...g, vsSentAvgR: b && b.avgR !== null && g.avgR !== null ? +(g.avgR - b.avgR).toFixed(2) : null, verdict };
  }).sort((a, b) => b.totalR - a.totalR);
  const recent = list.filter(x => x.l !== 'sent').slice(0, 10).map(x => `${x.s} ${x.d} ${x.l}: ${x.k} -> ${x.x}${x.b ? ' (TP' + x.b + ' hit)' : ''} ${x.net > 0 ? '+' : ''}${x.net.toFixed(2)}R`);
  return Object.assign({ note: 'shadow only: every skipped setup followed with its own levels. avgR is net of fees, 1/3 at each TP with stop moves; tp1AllAvgR = close all at TP1. vsSentAvgR > 0 means the skipped trades did better than the alerts the bot sent. Trust a row only past ~30 trades.',
    finishedTotal: list.length, sentBaseline: base, byReason: rows, recentMissed: recent }, extra || {});
}

module.exports = { rec, saveCmds, resolve, report, reasonKey, follow };
