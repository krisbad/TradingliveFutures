// WAVE PAPER TEST (Dec 24, owner). Changes nothing live. A wave = 18% or more of the coins over $30M a day gave a 15m short setup within 2 hours, the setup's own candle
// included. The same 15m shorts go through two paper accounts: LIVE limits (BTC weight 4.8, 6 trades) and WAVE (the same, but in a wave 1.5x stake and room for weight 7.2 / 9
// trades). Both: coins over $30M, -2R day stop, one trade per coin per UTC day, R after costs, no funding. Backtest (scripts/crowd/realbot/shorts/wave2.py, 18 x 80 days):
// +390R against +287R, +338R at equal weekly ups and downs, better in 12 of 18; found with hindsight, so it has to prove itself here.
// Trades still open take their slot in both accounts, but count only once they are finished.
'use strict';
const H = 36e5, DAY = 864e5, SINCE = Date.UTC(2026, 11, 24, 9), WIN = 2 * H, SHARE = 0.18, VOL = 3e7, GOAL = 100, WAVG = 1.2, MIN_COINS = 20;
const on = () => process.env.WAVE_PAPER !== '0';
// results of one scan: { trades, dvn } per coin, dvn = $ a day now. Puts wv (share of coins, 0-1) on every short since the start.
function tag(coins) {
  if (!on()) return null; const n = coins.filter(x => x.dvn >= VOL).length; if (n < MIN_COINS) return null; // too few coins read: no answer
  const S = coins.flatMap(x => (x.trades || []).filter(t => t.side === 'SHORT' && t.dv >= VOL && t.closeTime > SINCE - WIN));
  for (const t of S) if (t.closeTime >= SINCE) t.wv = +(new Set(S.filter(o => o.closeTime > t.closeTime - WIN && o.closeTime <= t.closeTime).map(o => o.sym)).size / n).toFixed(3);
  return n;
}
function now(coins, at) { const n = coins.filter(x => x.dvn >= VOL).length, s = new Set(coins.flatMap(x => (x.trades || []).filter(t => t.side === 'SHORT' && t.dv >= VOL && t.closeTime > at - WIN && t.closeTime <= at).map(t => t.sym))).size;
  return { coins: n, withShort: s, share: n ? Math.round(s / n * 100) + '%' : null, wave: n >= MIN_COINS && s / n >= SHARE }; }
// l: [{ t, e, sym, w, r, b }] sorted by time; r null = still open
function take(l, wave) {
  const took = [], seen = new Set(); let open = [];
  for (const x of l) { open = open.filter(o => o.e > x.t); const d = Math.floor(x.t / DAY), id = x.sym + d, W = wave && x.b, cap = W ? 7.2 : 4.8, max = W ? 9 : 6;
    if (took.reduce((s, o) => o.r !== null && o.e <= x.t && Math.floor(o.e / DAY) === d ? s + o.r : s, 0) <= -2) continue;
    if (open.length >= max || (open.length && open.reduce((s, o) => s + o.w, 0) + x.w > cap + 1e-9) || open.some(o => o.sym === x.sym) || seen.has(id)) continue;
    seen.add(id); open.push(x); took.push({ ...x, m: W ? 1.5 : 1 }); }
  return took;
}
const sum = l => +l.reduce((s, x) => s + x.r * x.m, 0).toFixed(1);
function stats(took) { const l = took.filter(x => x.r !== null).sort((a, b) => a.e - b.e), w = l.filter(x => x.b); let s = 0, top = 0, fall = 0; for (const x of l) { s += x.r * x.m; top = Math.max(top, s); fall = Math.max(fall, top - s); }
  return { trades: l.length, R: sum(l), fall: +fall.toFixed(1), open: took.length - l.length, inWave: { trades: w.length, R: sum(w) } }; }
function report(recs, netR, coins, at = Date.now()) { // recs = trade log of 15m (finished), coins = this scan
  if (!on()) return null; const w = x => Number.isFinite(x.bwt) ? Math.max(0.2, x.bwt) : WAVG, ok = x => x.side === 'SHORT' && x.dv >= VOL;
  const done = recs.filter(r => ok(r) && r.t >= SINCE && Number.isFinite(netR(r))), have = new Set(done.map(r => r.sym + r.t));
  const live = coins.flatMap(x => x.trades || []).filter(t => ok(t) && t.closeTime >= SINCE && !['SL', 'TS', 'TP3'].includes(t.status) && !have.has(t.sym + t.closeTime));
  const L = [...done.map(r => ({ t: r.t, e: r.t + (r.held || 0), sym: r.sym, w: w(r), dv: r.dv, r: netR(r), b: r.wv >= SHARE, u: !Number.isFinite(r.wv) })), ...live.map(t => ({ t: t.closeTime, e: Infinity, sym: t.sym, w: w(t), dv: t.dv, r: null, b: t.wv >= SHARE, u: false }))].sort((a, b) => a.t - b.t || b.dv - a.dv);
  const fin = L.filter(x => x.r !== null), av = z => ({ trades: z.length, avgR: z.length ? +(z.reduce((s, x) => s + x.r, 0) / z.length).toFixed(3) : null });
  return { since: new Date(SINCE).toISOString().slice(0, 16) + 'Z', goal: GOAL, now: now(coins, at), live: stats(take(L, false)), wave: stats(take(L, true)), everyShort: { inWave: av(fin.filter(x => x.b)), other: av(fin.filter(x => !x.b && !x.u)), unknown: fin.filter(x => x.u).length },
    note: 'paper only. wave = 18%+ of the coins over $30M gave a short within 2 h: 1.5x stake, up to 9 trades. R after costs, no funding. Judge at ' + GOAL + ' finished trades in a wave (about 6 months)' };
}
const sg = v => (v > 0 ? '+' : '') + v.toFixed(1) + 'R';
const line = r => `Wave test: old limit ${sg(r.live.R)} in ${r.live.trades} · more in a wave ${sg(r.wave.R)} in ${r.wave.trades} (paper, ${r.wave.inWave.trades}/${r.goal} wave trades)`;
const HELLO = '🌊 <b>WAVE paper test has started on 15m</b>\n\nWhen many coins give a short within 2 hours (18% or more), a paper account takes 1.5x stake and up to 9 trades instead of 6. It runs next to your live rules on the same shorts.\n\nNo real orders. Your live trades do not change. The score is in the daily 15m report.';
module.exports = { tag, now, take, stats, report, line, on, HELLO, SINCE, SHARE };
