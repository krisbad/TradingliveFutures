// TWO TESTS (Dec 22, backtest only). SAFER MIX: scripts/safer.sh. COIN PICK: scripts/coins.sh. Both read one JSON per data set (backtest.js --ml pool):
// 40 biggest coins and coins 41-80, each for Oct-Dec and Jul-Oct. The last set (coins 41-80, Jul-Oct) was not used in any earlier test.
// R is after costs. Volume ranks use only the days BEFORE the trade; the 80 coins themselves were picked by today's volume, like the earlier tests.
'use strict';
const { build } = require('./factor.js'), { risk } = require('./portfolio.js'), { sim } = require('./shorts.js'), { curve } = require('./report.js'), { boot, thirds } = require('./sessions.js');
const DAY = 864e5, LIVE = { cap: 6, beta: 4.8 }, sum = l => l.reduce((s, t) => s + t.r, 0), f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), f2 = v => (v >= 0 ? '+' : '') + v.toFixed(2), wOf = t => t.w;
function pool(list, pn, syms, start, end, title) { // one data set -> JSON: trades with their BTC weight, and each coin's $ volume per UTC day
  const F = build(pn), T = list.filter(t => t.t >= start && Number.isFinite(t.r) && t.e >= t.t).map(t => { const v = F.look(t); return { t: t.t, e: t.e, side: t.side, sym: t.sym, r: t.r, w: v ? Math.max(0.2, v.beta) : 1.2, atr: t.f ? t.f[2] : null, ...require('./fees.js').extra(t, pn) }; }), dv = {};
  for (const s of syms) { const p = pn.P[pn.at[s]]; if (!p) continue; const d = dv[s] = {}; for (let i = 0; i < pn.n; i++) if (p.c[i] > 0) { const k = Math.floor((pn.t0 + i * pn.ivMs) / DAY); d[k] = (d[k] || 0) + p.c[i] * p.v[i]; } for (const k in d) d[k] = Math.round(d[k]); }
  return { title, start, end, syms, trades: T, dv };
}
const vol7 = (d, day) => { let s = 0, n = 0; for (let k = 1; k <= 7; k++) if (d[day - k] !== undefined) { s += d[day - k]; n++; } return n ? s / n : 0; }; // average $ per day over the 7 days before
function rankAll(sets) { // merged sets of the same days: every trade gets its coin's volume and rank, trades sorted by time, then volume
  const dv = Object.assign({}, ...sets.map(s => s.dv)), memo = {}, at = day => memo[day] = memo[day] || (() => { const l = Object.keys(dv).map(s => [s, vol7(dv[s], day)]).sort((a, b) => b[1] - a[1]); return new Map(l.map(([s, v], i) => [s, { v, rank: i + 1 }])); })();
  return sets.flatMap(s => s.trades).map(t => ({ ...t, ...at(Math.floor(t.t / DAY)).get(t.sym) })).sort((a, b) => a.t - b.t || a.rank - b.rank);
}
const hurt = (l, p) => Math.round(100 * curve(l.slice().sort((a, b) => a.e - b.e).map(t => t.r), p).drop) + '%'; // worst fall of the account at p% risk per trade
function safer(S) {
  const L = ['Sets: ' + S.map(s => s.title).join(' | '), 'R (worst fall in R), then the worst fall of the account in %'], sets = S.map(s => rankAll([s])), plans = [];
  for (const [bn, beta] of [['weight as live', 4.8], ['3/4 weight', 3.6], ['half weight', 2.4]]) for (const day of [0, 3, 2]) plans.push({ name: bn + (day ? `, day stop -${day}R` : ''), cap: 6, beta, ...(day ? { day } : {}) });
  const worst = x => Math.max(...x.fall), R = plans.map(p => { const k = sets.map(T => sim(T, p, wOf)); return { p, k, r: k.map(sum), fall: k.map(x => risk(x).drop) }; }), base = R[0], tot = x => x.r.reduce((a, b) => a + b, 0), good = [];
  for (const x of R) { const safe = x.fall.every((v, i) => v <= base.fall[i] + 0.05) && worst(x) < 0.9 * worst(base), plus = x.r.filter(v => v > 0).length, v = x === base ? '' : S.length < 4 ? 'sets missing' : safe && tot(x) >= tot(base) ? 'SAFER, no less R' : safe ? `SAFER, ${f1(tot(x) - tot(base))}R` : worst(x) < 0.8 * worst(base) && tot(x) >= tot(base) ? 'smaller worst fall, no less R' : 'no clear gain';
    if (/no less R/.test(v)) good.push(x.p.name); L.push(`${x.p.name}${v ? ' -> ' + v : ' (LIVE)'}`, `  ${x.r.map((r, i) => `${f1(r)} (${x.fall[i].toFixed(0)})`).join(' | ')} = ${f1(tot(x))}R, up on ${plus} of ${S.length}`, `  at 5% risk: ${x.k.map(l => hurt(l, 5)).join(' ')} · at 2%: ${x.k.map(l => hurt(l, 2)).join(' ')}`); }
  L.push('WORTH A CLOSER LOOK: ' + (good.join('; ') || 'none')); return { lines: L, R, good };
}
function record(T, n) { // the coin's last n closed trades before this one: false = they lost money together
  const by = {}; for (const t of T) (by[t.sym] = by[t.sym] || []).push(t); return t => { const l = by[t.sym].filter(o => o.e <= t.t).sort((a, b) => a.e - b.e).slice(-n); return l.length < n || sum(l) >= 0; };
}
function coins(S) {
  const era = {}; for (const s of S) { const k = s.title.split(' ')[0]; (era[k] = era[k] || []).push(s); } const E = Object.keys(era), T = E.map(k => rankAll(era[k])), L = [`Markets: ${E.map((k, i) => `${k} (${era[k].reduce((n, s) => n + s.syms.length, 0)} coins)`).join(' | ')}`, 'trades, R per trade'], full = S.length === 4, K = 11, leaks = [];
  const P = (l, i) => thirds(l, era[E[i]][0].start, era[E[i]][0].end).map(sum);
  const G = [['Volume rank that day', t => t.rank <= 20 ? '1-20' : t.rank <= 40 ? '21-40' : t.rank <= 60 ? '41-60' : '61-80'], ['$ volume a day', t => t.v >= 1e8 ? 'a. over 100M' : t.v >= 3e7 ? 'b. 30-100M' : t.v >= 1e7 ? 'c. 10-30M' : 'd. under 10M'], ['Coin speed (ATR of a 15m candle)', t => t.atr < 0.5 ? 'a. under 0.5%' : t.atr < 0.9 ? 'b. 0.5-0.9%' : 'c. over 0.9%']];
  for (const [n, f] of G) { L.push(n); for (const g of [...new Set(T.flat().map(f))].sort()) { const l = T.map(x => x.filter(t => f(t) === g)), p = l.flat(), b = p.length >= 60 ? boot(p, () => true, o => o[1] ? o[0] / o[1] : null, K) : null, few = l.some(x => x.length < 25), bad = l.every(x => sum(x) < 0);
    const v = few ? 'few' : !full ? '' : bad ? (b && b[1] < 0 ? 'LEAK, beyond luck' : 'loses in both, maybe luck') : l.every(x => sum(x) > 0) ? 'earns in both' : ''; if (/LEAK/.test(v)) leaks.push(`${n}: ${g}`);
    L.push(`  ${g}: ${l.map(x => `${x.length} ${x.length ? f2(sum(x) / x.length) : ''}`).join(' | ')}${v ? ' <- ' + v : ''}`); } }
  L.push('', 'WHICH COINS TO TRADE (live limits)'); const rec = T.map(x => record(x, 5));
  const rules = [['all 80 coins', () => true], ['only rank 1-20', t => t.rank <= 20], ['only rank 1-40', t => t.rank <= 40], ['only over $30M a day', t => t.v >= 3e7], ['only over $100M a day', t => t.v >= 1e8], ['skip coins whose last 5 trades lost', (t, i) => rec[i](t)]], base = T.map(x => sim(x, LIVE, wOf)), good = [];
  for (const [n, f] of rules) { const k = T.map((x, i) => sim(x.filter(t => f(t, i)), LIVE, wOf)), d = k.map((x, i) => sum(x) - sum(base[i])), better = k.reduce((s, x, i) => { const a = P(x, i), b = P(base[i], i); return s + a.filter((v, j) => v > b[j]).length; }, 0);
    const v = n === 'all 80 coins' ? '' : !full ? 'sets missing' : d.every(x => x > 0) && better >= 5 ? 'PROMISING in both markets' : d.every(x => x > 0) ? 'more R in both, not steady' : d.every(x => x <= 0) ? 'NO' : 'NOT STEADY'; if (/PROM/.test(v)) good.push(n);
    L.push(`  ${n}: ${k.map(x => `${x.length} tr ${f1(sum(x))}R, fall ${risk(x).drop.toFixed(0)}`).join(' | ')}${v ? ' -> ' + v : ''}`); }
  L.push('LEAKS: ' + (leaks.join('; ') || 'none beyond luck'), 'WORTH A CLOSER LOOK: ' + (good.join('; ') || 'none')); return { lines: L, leaks, good };
}
module.exports = { pool, rankAll, safer, coins, vol7, record };
if (require.main === module) { const fs = require('fs'), S = process.argv.slice(3).filter(f => fs.existsSync(f)).map(f => JSON.parse(fs.readFileSync(f, 'utf8'))); if (!S.length) { console.log('no data set finished'); process.exit(1); }
  console.log(process.argv[2] === 'coins' ? '======== COIN PICK (send this) ========\n' + coins(S).lines.join('\n') : '======== SAFER MIX (send this) ========\n' + safer(S).lines.join('\n')); }
