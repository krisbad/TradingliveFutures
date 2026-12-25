// MY DAY (Dec 25, owner: "a daily analysis sent to my bot of how my day was, on all performance, even taken trades and all trades sent by bot").
// One picture with a short text under it (owner, Dec 25: "shorter, cleaner, more advanced"; the long version is only printed by scripts/dayreport.js), just after midnight Nairobi about the day that ended: the real money on Binance (bot, Wild Coin Short, by hand), every alert the bot sent and how the
// finished ones ended, the paper tests, what is open now. Started by its own timer in server.js, after and apart from everything that trades.
// ONLY READS: GET requests to Binance, and one Redis key of its own, dr:sent:<day>, so a day is never sent twice. Off: env DAY_REPORT=0. By hand: node scripts/dayreport.js
'use strict';
const path = require('path'), ROOT = process.env.BOT || path.join(__dirname, '..'), lib = p => require(path.join(ROOT, p));
const M = 6e4, H = 36e5, DAY = 864e5, NB = 3 * H, START = 5 * M, KINDS = new Set(['REALIZED_PNL', 'COMMISSION', 'FUNDING_FEE']);
const sum = (l, f) => l.reduce((a, x) => a + f(x), 0), parse = v => { try { return v ? JSON.parse(v) : null; } catch (e) { return null; } }, esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const nm = s => esc(String(s).replace(/USDT$/, '')), usd = v => { const x = Math.abs(v) < 0.005 ? 0 : v; return (x < 0 ? '-' : x > 0 ? '+' : '') + '$' + Math.abs(x).toFixed(2); }, sg = (v, d = 1) => { const x = +v.toFixed(d); return (x < 0 ? '-' : '+') + Math.abs(x).toFixed(d) + 'R'; };
const wl = (l, f) => `${l.filter(x => f(x) > 0).length} won, ${l.filter(x => f(x) <= 0).length} lost`, n1 = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, held = ms => ms >= H ? (ms / H).toFixed(ms < 10 * H ? 1 : 0) + ' h' : Math.max(1, Math.round(ms / M)) + ' min';
const dayOf = t => Math.floor((t + NB) / DAY) * DAY - NB, label = t => new Date(t + NB).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }), PRICE = v => String(+(+v).toPrecision(6));

// ---------------------------------------------------------------- the account
async function account(B, from, to, logs, now, nap) {
  const get = async (p, q, s) => { const r = await B.req('GET', p, q, s); await nap(); return r; }, inc = [], seen = new Set();
  for (let s = from - 6 * DAY; s < to;) { // seven days, for the comparison
    const r = await get('/fapi/v1/income', { startTime: s, endTime: to - 1, limit: 1000 }); for (const x of r) { const k = [x.tranId, x.incomeType, x.symbol, x.time, x.income].join(); if (!seen.has(k)) { seen.add(k); inc.push(x); } }
    if (r.length < 1000) break; const last = Math.max(...r.map(x => +x.time)); s = last > s ? last : s + 1;
  }
  const money = inc.filter(x => KINDS.has(x.incomeType)), D = money.filter(x => +x.time >= from), of = (l, t) => sum(l.filter(x => x.incomeType === t), x => +x.income);
  const days = [...Array(7)].map((_, i) => { const a = from - (6 - i) * DAY, l = money.filter(x => +x.time >= a && +x.time < a + DAY); return { t: a, n: l.length, usd: sum(l, x => +x.income) }; });
  const moved = sum(inc.filter(x => +x.time >= from && x.incomeType === 'TRANSFER' && (!x.asset || x.asset === 'USDT')), x => +x.income), { positions, label: who } = lib('scripts/real.js'); let bnb = 0; const pos = [];
  for (const sym of [...new Set(D.map(x => x.symbol).filter(Boolean))]) {
    const f = [], ids = new Set(); for (let s = from - 3 * DAY; ;) { const r = await get('/fapi/v1/userTrades', { symbol: sym, startTime: s, endTime: to - 1, limit: 1000 }); for (const x of r) if (!ids.has(x.id)) { ids.add(x.id); f.push(x); } if (r.length < 1000) break; const last = Math.max(...r.map(x => +x.time)); s = last > s ? last : s + 1; }
    for (const x of f) { x.fee = +x.commission; if (x.commissionAsset === 'BNB') { bnb = bnb || await lib('lib/bnb.js').bnbPrice(); x.fee *= bnb; } }
    for (const p of positions(f)) { if (p.closed && p.t1 < from) continue; p.fund = sum(money.filter(x => x.symbol === sym && x.incomeType === 'FUNDING_FEE' && +x.time >= p.t0 && +x.time <= (p.closed ? p.t1 : to) + 1000), x => +x.income); p.net = p.pnl - p.fee + p.fund;
      const own = logs.find(l => l.r.s === sym && l.r.at - 5000 <= (p.t1 || to) && (l.r.end || to) + 5000 >= p.t0); if (own) { p.by = own.name; p.mixed = !!own.r.big; }
      else { let w = '?'; try { w = who((await get('/fapi/v1/order', { symbol: sym, orderId: p.oid })).clientOrderId); } catch (e) {} p.by = w === 'api' ? '15m bot' : w === 'app' ? 'By hand' : 'Not clear who'; }
      pos.push(p); }
  }
  const acc = await get('/fapi/v2/account', {}), P = (await get('/fapi/v2/positionRisk', {})).filter(p => +p.positionAmt !== 0), al = await get('/fapi/v1/openAlgoOrders', {}), algos = Array.isArray(al) ? al : al.orders || [];
  const open = P.map(p => { const q = Math.abs(+p.positionAmt), long = +p.positionAmt > 0, e = +p.entryPrice, st = algos.filter(o => o.symbol === p.symbol && /STOP/.test(String(o.orderType || o.type || '')) && !/TAKE_PROFIT/.test(String(o.orderType || o.type || '')) && o.side === (long ? 'SELL' : 'BUY')).map(o => ({ px: +o.triggerPrice, q: String(o.closePosition) === 'true' ? q : +(o.quantity || o.origQty) || 0 })).sort((a, b) => long ? b.px - a.px : a.px - b.px); // the nearest stop goes first
    let left = q, at = 0; for (const o of st) { const c = Math.min(left, o.q); at += (o.px - e) * (long ? 1 : -1) * c; left -= c; } return { sym: p.symbol, long, now: +p.unRealizedProfit, at, bare: left > q * 0.01, none: left > q * 0.99 }; });
  return { total: sum(D, x => +x.income), fee: of(D, 'COMMISSION'), fund: of(D, 'FUNDING_FEE'), days, moved, pos, wallet: +acc.totalWalletBalance, open };
}

// ---------------------------------------------------------------- the message
function accountText(A) {
  const L = [], done = A.pos.filter(p => p.closed).sort((a, b) => b.net - a.net), net = p => p.net;
  L.push('💵 <b>YOUR REAL MONEY</b>', `<b>${usd(A.total)}</b> for the day, fees and funding counted`); if (Math.abs(A.moved) >= 0.005) L.push(`Moved ${A.moved > 0 ? 'in' : 'out'}: $${Math.abs(A.moved).toFixed(2)} (not a result)`);
  L.push(done.length ? `${n1(done.length, 'closed trade')}: ${wl(done, net)}` : 'No trade closed.', `Fees ${usd(A.fee)}, funding ${usd(A.fund)}`, `Balance now $${A.wallet.toFixed(2)}`);
  if (done.length) {
    L.push(''); for (const b of [...new Set(done.map(p => p.by))]) { const l = done.filter(p => p.by === b); L.push(`${esc(b)}: ${wl(l, net)}, <b>${usd(sum(l, net))}</b>`); if (b === '15m bot') for (const s of ['LONG', 'SHORT']) { const k = l.filter(p => p.side === s); if (k.length && k.length < l.length) L.push(`   ${s === 'LONG' ? 'longs' : 'shorts'}: ${wl(k, net)}, ${usd(sum(k, net))}`); } }
    L.push(''); const show = done.length > 16 ? [...done.slice(0, 8), null, ...done.slice(-8)] : done; for (const p of show) L.push(p ? `${p.net > 0 ? '✅' : '❌'} ${nm(p.sym)} ${p.side.toLowerCase()} ${usd(p.net)} · ${held(p.t1 - p.t0)}${p.mixed ? ' · with coins added by hand' : ''}` : `… ${done.length - 16} more`);
    const gap = A.total - sum(done, net); if (Math.abs(gap) >= 0.05) L.push(`<i>The other ${usd(gap)} belongs to trades still open or was booked on another day.</i>`);
  }
  return L;
}
function alertsText(J, from, to, pos) { // J = the journal: only alerts that were really sent
  const net = t => lib('lib/realr.js').net(t), L = ['', '📣 <b>ALL ALERTS FROM THE BOT</b>'], at = t => t.posted || t.t, sent = J.filter(t => at(t) >= from && at(t) < to && !t.late), done = J.filter(t => t.closed >= from && t.closed < to && net(t) !== null).sort((a, b) => net(b) - net(a));
  const took = t => !!pos && pos.some(p => p.sym === t.sym && p.side === t.side && p.t0 >= t.t - 5000 && p.t0 - t.t <= 70 * M), side = (l, s) => l.filter(t => t.side === s);
  L.push(sent.length ? `Sent: ${sent.length} (${n1(side(sent, 'LONG').length, 'long')}, ${n1(side(sent, 'SHORT').length, 'short')})${pos ? `, ${sent.filter(took).length} of them traded on your account` : ''}` : 'Sent: none');
  if (!done.length) return { L: [...L, 'Finished: none'], sent, done, took, net };
  const one = l => `${wl(l, net)}, <b>${sg(sum(l, net))}</b>`; L.push(`Finished: ${one(done)}`); for (const s of ['LONG', 'SHORT']) { const l = side(done, s); if (l.length && l.length < done.length) L.push(`   ${s === 'LONG' ? 'longs' : 'shorts'}: ${one(l)}`); }
  const a = done.filter(took), b = done.filter(t => !took(t)); if (pos && a.length && b.length) L.push(`   you traded: ${one(a)}`, `   you did not trade: ${one(b)}`);
  L.push(''); const show = done.length > 24 ? [...done.slice(0, 12), null, ...done.slice(-12)] : done; for (const t of show) L.push(t ? `${net(t) > 0 ? '✅' : '❌'} ${nm(t.sym)} ${t.side.toLowerCase()} ${sg(net(t), 2)}${t.iv === '15m' ? '' : ' · ' + t.iv}${took(t) ? ' · 💵 traded' : ''}` : `… ${done.length - 24} more`);
  return { L, sent, done, took, net };
}
function paperText(logs, from, to) { const L = []; for (const { name, l } of logs) { const d = l.filter(x => x.end >= from && x.end < to && Number.isFinite(x.r)); if (d.length) L.push(`${name}: ${wl(d, x => x.r)}, ${sg(sum(d, x => x.r))}`); } return L.length ? ['', '🧪 <b>PAPER TESTS, finished (no money)</b>', ...L] : []; }
function openText(A) {
  if (!A.open.length) return ['', '📂 <b>OPEN NOW</b>', 'Nothing']; const L = ['', '📂 <b>OPEN NOW</b>']; for (const o of A.open) L.push(`${nm(o.sym)} ${o.long ? 'long' : 'short'} ${usd(o.now)}${o.none ? ' · ⚠️ NO STOP' : ` · ${usd(o.at)} at its stop${o.bare ? ' · ⚠️ the stop covers only part' : ''}`}`);
  const at = sum(A.open, o => o.at); if (A.open.length > 1 && A.wallet > 0) L.push(`All stops together: <b>${usd(at)}</b>${at < 0 ? `, ${Math.round(-at / A.wallet * 100)}% of your balance` : ''}`); return L;
}
function lessons(A, R) { // plain facts of the day, never a promise
  const L = [], done = A ? A.pos.filter(p => p.closed).sort((a, b) => b.net - a.net) : [];
  if (done.length > 1) { const w = done[0], x = done[done.length - 1]; if (w.net > 0) L.push(`Best: ${nm(w.sym)} ${usd(w.net)}`); if (x.net < 0) { const lost = -sum(done.filter(p => p.net < 0), p => p.net); L.push(`Worst: ${nm(x.sym)} ${usd(x.net)}${x.net < -0.5 * lost && done.filter(p => p.net < 0).length > 1 ? ', more than half of everything lost' : ''}`); } }
  if (A && done.length && A.fee < 0) { const g = A.total - A.fee; if (g > 0 && A.total <= 0) L.push('Before fees the day was plus: fees made it a loss'); }
  const by = [...new Set(done.map(p => p.by))].map(b => [b, sum(done.filter(p => p.by === b), p => p.net)]).sort((a, b) => a[1] - b[1]); if (by.length > 1 && by[0][1] < 0) L.push(`Cost the most: ${esc(by[0][0])} (${usd(by[0][1])})`);
  if (A) { const d = A.days.filter(x => x.n); if (d.length > 1) L.push(`Last 7 days: ${usd(sum(d, x => x.usd))}, ${d.filter(x => x.usd > 0).length} of ${n1(d.length, 'trading day')} plus`, '   ' + d.map(x => `${new Date(x.t + NB).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })} ${usd(x.usd)}`).join(' · ')); }
  return L.length ? ['', '🔎 <b>WHAT STOOD OUT</b>', ...L] : [];
}
// ---------------------------------------------------------------- the picture and the short text
const el = (style, children) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children } }), K = { bg: 'linear-gradient(160deg,#141b2b 0%,#0a0d14 70%)', ink: '#f4f6fb', mute: '#93a0b8', line: 'rgba(255,255,255,0.10)', up: '#3ecf8e', dn: '#ff6b6b', warn: '#ffc14d', none: '#5b667c' }, tone = v => v > 0.004 ? K.up : v < -0.004 ? K.dn : K.none;
const raw = s => String(s).replace(/USDT$/, ''), day3 = t => new Date(t + NB).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }), risk = A => { const x = sum(A.open, o => o.at); return usd(x) + (x < 0 && A.wallet > 0 ? ` · ${Math.round(-x / A.wallet * 100)}% of balance` : ''); };
function groups(done) { // who made the money; the 15m bot apart by side
  const g = {}; for (const p of done) { const k = p.by === '15m bot' ? `15m ${p.side === 'LONG' ? 'longs' : 'shorts'}` : p.by; (g[k] = g[k] || []).push(p); }
  return Object.entries(g).map(([name, l]) => ({ name, w: l.filter(p => p.net > 0).length, n: l.length, usd: sum(l, p => p.net) })).sort((a, b) => b.usd - a.usd);
}
function card(A, R, sent, from) {
  const done = A.pos.filter(p => p.closed), won = done.filter(p => p.net > 0), lost = done.filter(p => p.net <= 0), G = groups(done), avg = l => l.length ? usd(sum(l, p => p.net) / l.length) : '-', before = A.wallet - A.total - A.moved, pct = before > 1 && A.wallet > 0 ? A.total / before * 100 : null;
  const head = t => el({ marginTop: 34, fontSize: 21, fontWeight: 700, letterSpacing: 2, color: K.mute }, t), tile = (t, v, c) => el({ flexDirection: 'column', width: 190 }, [el({ fontSize: 20, color: K.mute }, t), el({ fontSize: 34, fontWeight: 800, marginTop: 4, color: c || K.ink }, String(v))]), tiles = l => el({ marginTop: 14, justifyContent: 'space-between' }, l);
  const top = Math.max(0.01, ...G.map(x => Math.abs(x.usd))), rows = G.map(x => { const w = Math.max(3, Math.round(Math.abs(x.usd) / top * 125)), bar = el({ width: w, height: 16, background: tone(x.usd), borderRadius: x.usd < 0 ? '4px 0 0 4px' : '0 4px 4px 0' }, '');
    return el({ height: 50, alignItems: 'center', fontSize: 25 }, [el({ width: 260, fontWeight: 700 }, x.name), el({ width: 140, color: K.mute, fontSize: 22 }, `${x.w} of ${x.n} won`), el({ width: 126, justifyContent: 'flex-end' }, x.usd < 0 ? [bar] : ''), el({ width: 2, height: 34, background: K.none }, ''), el({ width: 126 }, x.usd < 0 ? '' : [bar]), el({ width: 158, justifyContent: 'flex-end', fontWeight: 800 }, usd(x.usd))]); });
  const mx = Math.max(0.01, ...A.days.map(d => Math.abs(d.usd))), HU = Math.round(Math.max(0, ...A.days.map(d => d.usd)) / mx * 110), HD = Math.round(Math.max(0, ...A.days.map(d => -d.usd)) / mx * 110), week = el({ marginTop: 10, justifyContent: 'space-between' }, A.days.map((d, i) => { const h = d.n ? Math.max(3, Math.round(Math.abs(d.usd) / mx * 110)) : 0, txt = el({ fontSize: 19, height: 26, fontWeight: i === 6 ? 800 : 400, justifyContent: 'center' }, d.n ? usd(d.usd) : '-');
    return el({ flexDirection: 'column', alignItems: 'center', width: 112 }, [el({ height: HU + 28, flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' }, d.usd >= 0 || !d.n ? [txt, el({ width: 46, height: d.n ? h : 0, background: K.up, borderRadius: '4px 4px 0 0' }, '')] : ''), el({ width: 112, height: 2, background: K.none }, ''), el({ height: HD + 28, flexDirection: 'column', alignItems: 'center' }, d.n && d.usd < 0 ? [el({ width: 46, height: h, background: K.dn, borderRadius: '0 0 4px 4px' }, ''), txt] : ''), el({ fontSize: 20, color: i === 6 ? K.ink : K.mute, fontWeight: i === 6 ? 800 : 400 }, day3(d.t))]); }));
  const an = R.done.length, aw = R.done.filter(t => R.net(t) > 0).length, ar = sum(R.done, R.net), bare = A.open.filter(o => o.none), part = A.open.filter(o => o.bare && !o.none), warn = [bare.length ? `NO STOP: ${bare.map(o => raw(o.sym)).slice(0, 5).join(', ')}` : '', part.length ? `Stop covers only part: ${part.map(o => raw(o.sym)).slice(0, 4).join(', ')}` : ''].filter(Boolean);
  const height = 44 + 40 + 118 + 40 + 110 + (G.length ? 80 + 50 * G.length : 0) + 83 + HU + HD + 82 + 134 + 134 + 44 * warn.length + 10;
  return el({ width: 900, height, background: K.bg, color: K.ink, fontFamily: 'Inter' }, [el({ width: 812, marginLeft: 44, marginTop: 40, flexDirection: 'column' }, [
    el({ justifyContent: 'space-between', alignItems: 'center' }, [el({ fontSize: 28, fontWeight: 800, letterSpacing: 4 }, 'MY DAY'), el({ fontSize: 23, color: K.mute }, label(from))]),
    el({ marginTop: 18, justifyContent: 'space-between', alignItems: 'flex-end' }, [el({ fontSize: 88, fontWeight: 800, lineHeight: 1.1, color: tone(A.total) === K.none ? K.ink : tone(A.total) }, usd(A.total)), el({ flexDirection: 'column', alignItems: 'flex-end', paddingBottom: 12 }, [el({ fontSize: 21, color: K.mute }, 'Balance now'), el({ fontSize: 38, fontWeight: 800 }, '$' + A.wallet.toFixed(2))])]),
    el({ fontSize: 22, color: K.mute, height: 30 }, `${pct === null ? '' : `${pct < 0 ? '-' : '+'}${Math.abs(pct).toFixed(1)}% of the balance · `}after $${Math.abs(A.fee).toFixed(2)} fees, funding ${usd(A.fund)}`),
    el({ marginTop: 26, padding: '18px 0', borderTop: `1px solid ${K.line}`, borderBottom: `1px solid ${K.line}`, justifyContent: 'space-between' }, [tile('Closed trades', done.length), tile('Won', done.length ? `${won.length} · ${Math.round(won.length / done.length * 100)}%` : '-'), tile('Average win', avg(won)), tile('Average loss', avg(lost))]),
    ...(G.length ? [head('WHO MADE IT'), el({ marginTop: 10, flexDirection: 'column' }, rows)] : []),
    head('LAST 7 DAYS  ' + usd(sum(A.days, d => d.usd))), week,
    head('ALL BOT ALERTS'), tiles([tile('Sent', sent.length), tile('Finished', an), tile('Won', an ? `${aw} · ${Math.round(aw / an * 100)}%` : '-'), tile('Result', an ? sg(ar) : '-', an ? tone(ar) : null)]),
    head('OPEN NOW'), el({ marginTop: 14, justifyContent: 'space-between' }, A.open.length ? [tile('Trades', A.open.length), tile('Result now', usd(sum(A.open, o => o.now))), el({ flexDirection: 'column', width: 400 }, [el({ fontSize: 20, color: K.mute }, 'If every stop is hit'), el({ fontSize: 34, fontWeight: 800, marginTop: 4 }, risk(A))])] : [el({ fontSize: 28, fontWeight: 700 }, 'Nothing open')]),
    ...warn.map(t => el({ marginTop: 12, fontSize: 23, fontWeight: 700, color: K.warn }, '! ' + t))])]);
}
function short(A, R, sent, paper, from, to, why) { // the text under the picture, at most 1,024 characters
  const L = [`📊 <b>MY DAY · ${label(from)}</b>`], an = R.done.length, aw = R.done.filter(t => R.net(t) > 0).length;
  if (A) { const done = A.pos.filter(p => p.closed).sort((a, b) => b.net - a.net), w = done.filter(p => p.net > 0).length, all = done.length <= 8 ? done : [...done.slice(0, 4), null, ...done.slice(-4)];
    L.push(`<b>${usd(A.total)}</b> · ${done.length ? `${w} won, ${done.length - w} lost` : 'no trade closed'} · balance $${A.wallet.toFixed(2)}`); if (Math.abs(A.moved) >= 0.005) L.push(`$${Math.abs(A.moved).toFixed(2)} moved ${A.moved > 0 ? 'in' : 'out'}, not counted as a result`);
    if (done.length) L.push('', ...all.map(p => p ? `${p.net > 0 ? '✅' : '❌'} ${nm(p.sym)} ${p.side.toLowerCase()} <b>${usd(p.net)}</b>` : `… ${done.length - 8} more`));
    const bad = A.open.filter(o => o.none).map(o => nm(o.sym)), half = A.open.filter(o => o.bare && !o.none).map(o => nm(o.sym)); if (bad.length || half.length) L.push(''); if (bad.length) L.push(`⚠️ <b>NO STOP: ${bad.slice(0, 5).join(', ')}</b>`); if (half.length) L.push(`⚠️ Stop covers only part: ${half.slice(0, 5).join(', ')}`);
  } else L.push(`⚠️ Your money could not be read: ${esc(why)}`);
  L.push('', `📣 Alerts: ${sent.length} sent${an ? `, ${aw} won, ${an - aw} lost, <b>${sg(sum(R.done, R.net))}</b>` : ', none finished'}`); const P = paper.map(({ l }) => l.filter(x => x.end >= from && x.end < to && Number.isFinite(x.r))).flat(); if (P.length) L.push(`🧪 Paper tests: ${wl(P, x => x.r)}, ${sg(sum(P, x => x.r))}`);
  return L.join('\n');
}
const PAPER = [['Wild Coin Short', 'ws:log'], ['Big Candle', 'big:log'], ['Crowd Short', 'cs:log'], ['Spot Listing Short', 'sp:log'], ['Binance Warning Short', 'wn:log']], REAL = [['Wild Coin Short', 'wl'], ['Spot Listing Short', 'sl'], ['Big Candle', 'bl']];
async function build(redis, loadKey, from, now = Date.now(), deps = {}) {
  const to = from + DAY, nap = deps.nap || (() => new Promise(r => setTimeout(r, 400))), list = v => (v || []).map(parse).filter(Boolean);
  const [ks, amv, aut, ...rest] = await redis([['ZREVRANGE', 'jrz', '0', '399'], ['SMEMBERS', 'amv:on'], ['SMEMBERS', 'aut:on'], ...REAL.flatMap(([, k]) => [['LRANGE', k + ':log', '-300', '-1'], ['GET', k + ':state']]), ...PAPER.map(([, k]) => ['LRANGE', k, '-300', '-1'])]);
  const logs = REAL.flatMap(([name], i) => [...list(rest[2 * i]), ...((parse(rest[2 * i + 1]) || {}).open || []).filter(o => !o.new)].map(r => ({ name, r }))), paper = PAPER.map(([name], i) => ({ name, l: list(rest[2 * REAL.length + i]) })), J = list(ks && ks.length ? (await redis([['HMGET', 'jr', ...ks]]))[0] : []).filter(t => t.sym && t.entry > 0 && t.stop > 0);
  const all = [...new Set([...(aut || []), ...(amv || [])])], email = process.env.WILD_LIVE_EMAIL || (aut && aut.length === 1 ? aut[0] : all.length === 1 ? all[0] : ''); let A = null, why = '';
  if (!email) why = 'it is not clear which account to read'; else try { const key = await loadKey(email); if (!key) throw new Error('no saved Binance key'); const B = (deps.client || lib('lib/stopmove.js').client)(key, true); await B.sync(); A = await account(B, from, to, logs, now, nap); } catch (e) { why = String(e.message || e).slice(0, 150); }
  const R = alertsText(J, from, to, A && A.pos), head = [`📊 <b>YOUR DAY · ${label(from)}</b>`, '<i>Midnight to midnight, Nairobi</i>', ''];
  const L = [...head, ...(A ? accountText(A) : ['💵 <b>YOUR REAL MONEY</b>', `⚠️ Could not be read: ${esc(why)}`]), ...R.L, ...paperText(paper, from, to), ...(A ? openText(A) : []), ...lessons(A, R), '', '<i>One day says little. 1R = what one normal stop costs. Alerts after 0.14% costs.</i>'];
  while (L.join('\n').length > 3900) { let i = -1; for (let j = L.length - 1; j >= 0; j--) if (/^(✅|❌)/.test(L[j])) { i = j; break; } if (i < 0) break; L.splice(i, 1); } // Telegram takes at most 4,096 characters
  return { text: short(A, R, R.sent, paper, from, to, why), card: A ? card(A, R, R.sent, from) : null, full: L.join('\n'), account: !!A, why };
}
let busy = false, sent = 0, tries = 0, next = 0;
async function run(redis, loadKey, deliver, now = Date.now(), deps = {}) { // every minute from server.js; does nothing until 5 minutes past midnight Nairobi
  if (process.env.DAY_REPORT === '0' || busy) return null; const from = dayOf(now) - DAY; if (now - dayOf(now) < START || sent === from || now < next) return null; busy = true; const key = 'dr:sent:' + new Date(from + NB).toISOString().slice(0, 10); let mine = false;
  try {
    if ((await redis([['SET', key, '1', 'NX', 'EX', '259200']]))[0] !== 'OK') { sent = from; return null; } mine = true;
    const r = await build(redis, loadKey, from, now, deps); if (!r.account && tries < 3) throw new Error('account not readable: ' + r.why); // tried again, after that sent without it
    let png = null; if (r.card && deps.renderPng) try { png = await deps.renderPng(r.card); } catch (e) {} if (r.card && !png) console.error('[day] no picture');
    let d; try { d = await deliver(r.text, png); } catch (e) { mine = false; throw e; }                                                                     // no clear answer from Telegram: it may have arrived, so not sent again
    if (!d || !d.ok) throw new Error('Telegram did not take it'); sent = from; tries = 0; return { sent: key };
  } catch (e) { tries++; next = now + 10 * M; if (tries > 12) sent = from; else if (mine) try { await redis([['DEL', key]]); } catch (e2) {} return { error: String(e.message || e) }; }
  finally { busy = false; }
}
module.exports = { run, build, account, dayOf, DAY, _reset: () => { sent = 0; tries = 0; next = 0; } };
