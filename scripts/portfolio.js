// PORTFOLIO TEST (Dec 22, backtest only: nothing here is used by the live bot).
//   node scripts/backtest.js --interval 15m --days 80 --top 40 --ml portfolio
// The other tests add up EVERY trade. The live bot can't take them all: MAX_SAME_SIDE = 2 alerts open per side (15m), and auto-trade takes a coin once per
// UTC day. This replays the live-rule trades in time order with those limits (most traded coin first, like scan.js), then with other limits.
// Every trade risks 1R. Not modelled: bandit stake, 20% daily loss limit, missed fills, losses on trades still open.
'use strict';
const { barOf } = require('./alphas.js'), { build } = require('./factor.js'), { range } = require('./vol.js');
const DAY = 864e5, sum = a => a.reduce((s, v) => s + v, 0), f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), AVG_BETA = 1.2;
const LIVE = { name: '2 per side (live until Dec 22)', cap: 2 };
const PLANS = [
  { name: '1 per side', cap: 1 }, { name: '3 per side', cap: 3 }, { name: '4 per side', cap: 4 }, { name: '6 per side', cap: 6 }, { name: 'no limit', cap: Infinity },
  { name: 'BTC weight of 2 average coins per side', beta: 2 * AVG_BETA }, { name: 'BTC weight of 4 average coins per side (LIVE since Dec 22)', beta: 4 * AVG_BETA },
  { name: '2 per side + pause that side 4 h after 2 losses in a row', cap: 2, pause: 2 }, { name: '4 per side + pause that side 4 h after 2 losses in a row', cap: 4, pause: 2 },
];
function sim(T, P, w) { // T sorted by entry time, then volume; uses only what was known at each entry
  const open = [], took = [], day = new Set(), streak = { LONG: 0, SHORT: 0 }, until = { LONG: 0, SHORT: 0 }; let most = 0;
  for (const t of T) {
    const done = open.filter(o => o.e <= t.t).sort((a, b) => a.e - b.e); for (const o of done) { open.splice(open.indexOf(o), 1); if (P.pause) { if (o.r < 0) { if (++streak[o.side] >= P.pause) { until[o.side] = o.e + 4 * 3600e3; streak[o.side] = 0; } } else streak[o.side] = 0; } }
    if (P.pause && t.t < until[t.side]) continue; const same = open.filter(o => o.side === t.side);
    if (P.cap !== undefined && same.length >= P.cap) continue; if (P.beta && same.length && sum(same.map(w)) + w(t) > P.beta + 1e-9) continue;
    open.push(t); const k = t.sym + Math.floor(t.t / DAY); if (day.has(k)) { t.dup = 1; continue; } day.add(k); took.push(t); most = Math.max(most, open.filter(o => took.includes(o)).length); // the alert keeps its slot, the account skips the second trade on the coin
  }
  return { took, most };
}
function risk(took) { // closed-trade curve in exit order
  let q = 0, top = 0, drop = 0; const D = {}; for (const t of took.slice().sort((a, b) => a.e - b.e)) { q += t.r; top = Math.max(top, q); drop = Math.max(drop, top - q); const d = Math.floor(t.e / DAY); D[d] = (D[d] || 0) + t.r; } const v = Object.values(D); return { tot: q, drop, worst: v.length ? Math.min(...v) : 0 };
}
function report(own, pn, syms, start, end) {
  const F = build(pn), place = Object.fromEntries(syms.map((s, i) => [s, i])), w = t => { const v = F.look(t); return v ? Math.max(0.2, v.beta) : AVG_BETA; }, T = own.filter(t => t.t >= start && Number.isFinite(t.r) && t.e >= t.t).sort((a, b) => a.t - b.t || place[a.sym] - place[b.sym]), th = (end - start) / 3, per = l => [0, 1, 2].map(n => sum(l.filter(t => t.t >= start + n * th && (n === 2 || t.t < start + (n + 1) * th)).map(t => t.r))), L = [];
  L.push(`${T.length} live-rule trades, each risking 1R`, '', 'PART 1: DO TRADES LOSE TOGETHER?');
  // Losing trades close faster, so two losers overlap less often even when unrelated. "unrelated" = what chance alone gives with these trade lengths.
  for (const sd of ['LONG', 'SHORT']) { const S = T.filter(t => t.side === sd); let ll = 0, all = 0, el = 0, ea = 0; S.forEach((a, i) => { for (let j = i + 1; j < S.length; j++) { const b = S[j]; if (a.sym === b.sym) continue; const both = a.r < 0 && b.r < 0, len = (a.e - a.t) + (b.e - b.t); ea += len; if (both) el += len; if (b.t < a.e) { all++; if (both) ll++; } } });
    const p = all ? ll / all : 0, q = ea ? el / ea : 0; L.push(`  ${sd}S open at the same time (${all} pairs): both lose ${Math.round(p * 100)}% of the time, ${Math.round(q * 100)}% if they were unrelated -> ${all < 100 ? 'too few pairs' : p > q * 1.25 ? 'they DO lose together' : 'no clear sign that they lose together'}`); }
  const D = {}; T.forEach(t => { const d = Math.floor(t.e / DAY); (D[d] = D[d] || []).push(t); }); const btc = pn.P[pn.at.BTCUSDT], px = t => btc.c[Math.max(0, Math.min(pn.n - 1, barOf(pn, t)))];
  L.push('  worst 5 days if every trade was taken:'); Object.entries(D).map(([d, l]) => ({ d: +d, l, r: sum(l.map(t => t.r)) })).sort((a, b) => a.r - b.r).slice(0, 5).forEach(x => { const c = sd => { const q = x.l.filter(t => t.side === sd); return `${q.length} ${sd.toLowerCase()}s ${f1(sum(q.map(t => t.r)))}R`; }; L.push(`    ${new Date(x.d * DAY).toISOString().slice(5, 10)}: ${f1(x.r)}R (${c('LONG')}, ${c('SHORT')}), BTC ${f1((px((x.d + 1) * DAY - 1) / px(x.d * DAY - 1) - 1) * 100)}%`); });
  const run = P => { const s = sim(T, P, w), k = risk(s.took); return { P, ...s, ...k, p: per(s.took) }; }, live = run(LIVE), R = PLANS.map(run), day = l => { const o = {}; l.forEach(t => { const d = Math.floor(t.t / DAY); o[d] = (o[d] || 0) + t.r; }); return o; }, base = day(live.took), good = [];
  L.push('', 'PART 2: HOW MANY TRADES AT ONCE?', '3 periods | total. drop = worst fall from a high. R per drop = how much it earned for each R of pain (higher = better).');
  const show = (x, v) => L.push(`  ${x.P.name}`, `    ${x.p.map(f1).join(' ')} | ${x.took.length} tr ${f1(x.tot)}R | drop ${x.drop.toFixed(1)}R, worst day ${f1(x.worst)}R, most open ${x.most} | R per drop ${x.drop > 0 ? (x.tot / x.drop).toFixed(1) : 'n/a'}${v}`);
  show(live, '');
  for (const x of R) { const o = day(x.took), rows = []; for (let d = Math.floor(start / DAY); d <= Math.floor(end / DAY); d++) rows.push([d * DAY, (o[d] || 0) - (base[d] || 0), true]); const g = range(rows, s => s[0] / s[1], PLANS.length), more = x.p.every((v, i) => v > live.p[i]), rd = q => q.drop > 0 ? q.tot / q.drop : 0, eff = rd(x) >= rd(live);
    const v = more && g && g.lo > 0 ? (eff ? 'PASS: more R, and worth its risk' : 'MORE R, but the drops grow faster than the profit') : more ? 'more R in all 3 periods, but could be luck' : x.tot >= 0.9 * live.tot && x.drop <= 0.8 * live.drop && live.tot > 0 ? 'SAFER: about the same R, smaller drops (not checked for luck)' : x.p.every((q, i) => q < live.p[i]) ? 'FAIL, less R in every period' : 'NO CLEAR GAIN'; if (/^(PASS|SAFER)/.test(v)) good.push(`${x.P.name} (${v.split(':')[0]})`); show(x, ` -> ${v}`); }
  L.push('', `WORTH A CLOSER LOOK: ${good.join('; ') || 'none'}`, `What the 2 per side limit leaves out: ${f1(sum(T.map(t => t.r)) - live.tot)}R of the ${f1(sum(T.map(t => t.r)))}R that every trade together made.`, `At $1 a trade its worst fall was about $${live.drop.toFixed(0)}. PASS = more R in all 3 periods, beyond luck (${PLANS.length} tries), and at least as much R per drop.`); return { lines: L, live, R, good };
}
module.exports = { report, sim, risk, PLANS, LIVE };
