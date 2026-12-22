// TWO TESTS (Dec 22, backtest only). SHORTS BREAKDOWN: scripts/shorts.sh. TRADE LIMITS: scripts/limits.sh. Each data set writes a JSON, then this file prints the test over all three.
//   TEST 1: where the 15m shorts lose (entry groups, endings, other exits). Oct-Dec they earned, Jul-Oct they lost, so a leak must show on every set.
//   TEST 2: limits on open trades and a daily stop, to make the worst fall smaller (it was 36.7R in Jul-Oct).
// R is after costs. Only what was known at entry is used in the groups and limits.
'use strict';
const { build } = require('./factor.js'), { risk } = require('./portfolio.js'), { boot, thirds, sessOf } = require('./sessions.js'), { curve } = require('./report.js');
const DAY = 864e5, COST = 0.14, sum = l => l.reduce((s, t) => s + t.r, 0), f1 = v => (v >= 0 ? '+' : '') + v.toFixed(1), f0 = v => (v >= 0 ? '+' : '') + v.toFixed(0), f2 = v => (v >= 0 ? '+' : '') + v.toFixed(2);
const LIVE = { cap: 6, beta: 4.8 };
const RUNS = [{ name: 'live', q: {} }, { name: 'time stop 12 candles', q: { stimestop: '12' } }, { name: 'stop never moves', q: { sstopmove: '0' } }, { name: 'stop to entry after TP1', q: { sstopmove: '1' } }, { name: 'TP1/2/3 in thirds', q: { stp1pct: '0' } }];
const PLANS = [{ name: 'live now', ...LIVE }, { name: '2 per side', cap: 2 }, { name: 'half the BTC weight', cap: 6, beta: 2.4 }, { name: 'max 4 open in total', ...LIVE, total: 4 }, { name: 'stop the day at -3R', ...LIVE, day: 3 }, { name: 'stop the day at -5R', ...LIVE, day: 5 }];
const ENTRY = [
  ['Trigger', t => t.kind], ['Volume', t => t.f[3] < 0.8 ? '0.5-0.8x' : t.f[3] < 1.5 ? '0.8-1.5x' : 'over 1.5x'], ['ADX', t => t.f[11] < 25 ? 'under 25' : t.f[11] < 35 ? '25-35' : 'over 35'],
  ['BTC at entry', t => t.f[13] > 0 ? 'falling' : 'not falling'], ['Below SMA50', t => t.f[5] < 1.5 ? 'under 1.5 ATR' : t.f[5] < 3 ? '1.5-3 ATR' : 'over 3 ATR'],
  ['Fall over 12 candles', t => t.f[7] < 1.5 ? 'under 1.5 ATR' : t.f[7] < 3 ? '1.5-3 ATR' : 'over 3 ATR'], ['Stop', t => t.f[1] < 1.2 ? 'under 1.2%' : t.f[1] < 2 ? '1.2-2%' : 'over 2%'],
  ['Time', t => sessOf(t.t)], ['1h CRT sweep', t => t.crt ? 'yes' : 'no'],
];
function sim(T, P, w) { // as portfolio.js sim, plus a limit on all open trades (total) and no new trades once today's closed trades are down P.day R (UTC day)
  const open = [], took = [], day = new Set();
  for (const t of T) {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].e <= t.t) open.splice(i, 1);
    const same = open.filter(o => o.side === t.side), d = Math.floor(t.t / DAY);
    if (P.total !== undefined && open.length >= P.total) continue;
    if (P.day && took.reduce((s, o) => o.e <= t.t && Math.floor(o.e / DAY) === d ? s + o.r : s, 0) <= -P.day) continue;
    if (P.cap !== undefined && same.length >= P.cap) continue; if (P.beta && same.length && same.reduce((s, o) => s + w(o), 0) + w(t) > P.beta + 1e-9) continue;
    open.push(t); const k = t.sym + d; if (day.has(k)) continue; day.add(k); took.push(t);
  }
  return took;
}
const ending = t => t.st === 'TS' ? 'time stop' : t.st === 'TP3' ? 'full win' : t.tp >= 1 ? 'TP1, then stop' : 'stop, no TP';
function one(sets, pn, syms, start, end, title) { // one data set -> JSON
  const F = build(pn), place = Object.fromEntries(syms.map((s, i) => [s, i])), w = t => { const v = F.look(t); return v ? Math.max(0.2, v.beta) : 1.2; }, T = {};
  for (const g of Object.keys(sets)) T[g] = sets[g].filter(t => t.t >= start && Number.isFinite(t.r) && t.e >= t.t).sort((a, b) => a.t - b.t || place[a.sym] - place[b.sym]);
  const P = l => thirds(l, start, end).map(sum), sh = l => l.filter(t => t.side === 'SHORT'), base = sim(T.live, LIVE, w), out = { title, start, end, exits: {}, plans: {} };
  out.shorts = sh(T.live).filter(t => t.f).map(t => ({ t: t.t, r: t.r, f: t.f, kind: t.kind, tp: t.tp, st: t.st, crt: (t.pat || []).includes('crt1h') ? 1 : 0 })); out.lim = { n: base.length, r: sum(base), shorts: sum(sh(base)), longs: sum(base) - sum(sh(base)) };
  const allTp1 = T.live.map(t => t.side === 'SHORT' && t.tp > 0 && t.f ? { ...t, r: 1 - COST / t.f[1] } : t), X = { ...T, 'all out at TP1': allTp1 };
  for (const g of Object.keys(X)) { const k = sim(X[g], LIVE, w), A = P(k), B = P(base); out.exits[g] = { all: sum(sh(X[g])), r: sum(k), fall: risk(k).drop, better: A.filter((v, i) => v > B[i]).length }; }
  for (const p of PLANS) { const k = sim(T.live, p, w), A = P(k), B = P(base); out.plans[p.name] = { n: k.length, r: sum(k), fall: risk(k).drop, better: A.filter((v, i) => v > B[i]).length, pct: curve(k.slice().sort((a, b) => a.e - b.e).map(t => t.r), 5).drop }; }
  return out;
}
function print(S) { // all data sets
  const N = S.length, L1 = [], L2 = [], leaks = [], cols = f => S.map(f).join(' | '), all = S.flatMap(s => s.shorts);
  L1.push('Sets: ' + S.map(s => s.title).join(' | '), `all shorts: ${cols(s => `${s.shorts.length} tr ${f1(sum(s.shorts))}R`)}`, `live limits, shorts: ${cols(s => f1(s.lim.shorts) + 'R')}`, `live limits, longs: ${cols(s => f1(s.lim.longs) + 'R')}`, '', 'BY ENTRY: trades, R per trade');
  const G = ENTRY.map(([n, f]) => [n, [...new Set(all.map(f))].sort()]), K = G.reduce((s, g) => s + g[1].length, 0);
  ENTRY.forEach(([n, f], i) => { L1.push(n); for (const g of G[i][1]) { const l = S.map(s => s.shorts.filter(t => f(t) === g)), p = l.flat(), few = l.some(x => x.length < 25), bad = l.every(x => sum(x) < 0), b = p.length >= 60 ? boot(p, () => true, o => o[1] ? o[0] / o[1] : null, K) : null;
    const v = few ? 'few' : bad && N === 3 ? (b && b[1] < 0 ? 'LEAK, beyond luck' : 'loses on all 3, maybe luck') : l.every(x => sum(x) > 0) && N === 3 ? 'earns on all 3' : ''; if (/LEAK|loses/.test(v)) leaks.push(`${n}: ${g}`);
    L1.push(`  ${g}: ${l.map(x => `${x.length} ${x.length ? f2(sum(x) / x.length) : ''}`).join(' | ')}${v ? ' <- ' + v : ''}`); } });
  L1.push('', 'HOW THEY ENDED: share, R'); for (const g of ['stop, no TP', 'TP1, then stop', 'full win', 'time stop']) { const l = S.map(s => s.shorts.filter(t => ending(t) === g)); if (l.some(x => x.length)) L1.push(`  ${g}: ${l.map((x, i) => `${Math.round(x.length / Math.max(1, S[i].shorts.length) * 100)}% ${f0(sum(x))}R`).join(' | ')}`); }
  L1.push('', 'OTHER SHORT EXITS, live limits, longs + shorts'); const E = Object.keys(S[0].exits);
  const judge = (get) => { const d = S.map(s => get(s).r - s.lim.r), b = S.reduce((s, x) => s + get(x).better, 0); return { d, b, v: N < 3 ? 'sets missing' : d.every(x => Math.abs(x) < 0.05) ? 'same as live' : d.every(x => x > 0) && b >= 7 ? 'PROMISING on every set' : d.every(x => x > 0) ? 'more R on every set, not steady' : d.every(x => x <= 0) ? 'NO' : 'NOT STEADY' }; };
  for (const g of E) { const j = judge(s => s.exits[g]); L1.push(`  ${g}: ${cols(s => f1(s.exits[g].r) + 'R')}${g === 'live' ? '' : ` -> ${j.v}`}`); }
  L1.push('LEAKS: ' + (leaks.join('; ') || 'none loses on all 3 sets'));
  L2.push('R, worst fall, and that fall in % at 5% risk'); const good = [];
  for (const p of PLANS) { const j = judge(s => s.plans[p.name]), safer = S.every(s => s.plans[p.name].fall < s.plans['live now'].fall), tot = S.reduce((s, x) => s + x.plans[p.name].r, 0), totL = S.reduce((s, x) => s + x.plans['live now'].r, 0);
    const v = N < 3 ? 'sets missing' : safer && tot >= totL ? 'SAFER, and no less R in total' : safer ? 'SAFER, but gives up R' : j.v; if (/no less R|PROM/.test(v)) good.push(p.name);
    L2.push(` ${p.name}${p.name === 'live now' ? '' : ' -> ' + v}`, `   ${cols(s => { const x = s.plans[p.name]; return `${f1(x.r)}R, ${x.fall.toFixed(1)}R, ${Math.round(x.pct * 100)}%`; })}`); }
  L2.push('WORTH A CLOSER LOOK: ' + (good.join('; ') || 'none')); return { test1: L1, test2: L2, leaks, good };
}
module.exports = { one, print, sim, RUNS, PLANS };
if (require.main === module) { const fs = require('fs'), S = process.argv.slice(3).filter(f => fs.existsSync(f)).map(f => JSON.parse(fs.readFileSync(f, 'utf8'))); if (!S.length) { console.log('no data set finished'); process.exit(1); }
  const r = print(S); console.log(process.argv[2] === 'limits' ? '======== TRADE LIMITS (send this) ========\nSets: ' + S.map(s => s.title).join(' | ') + '\n' + r.test2.join('\n') : '======== SHORTS BREAKDOWN (send this) ========\n' + r.test1.join('\n')); }
