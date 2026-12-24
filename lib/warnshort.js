// BINANCE WARNING SHORT, PAPER TEST (Dec 24). Places NO orders.
// Binance puts a "Monitoring Tag" on a coin, or says that it leaves spot trading: short its future 60 minutes after the announcement. Stop 10% above, a third out at 1R, 2R and 3R (10, 20 and 30% lower), stop to entry after TP1, to TP1 after TP2, the rest closes after 24 hours.
// Backtest (scripts/vps/newstest.js, Oct 2023 - Dec 2026): warning 93 trades from 26 announcements +24.5R, 65% won; leaves spot 66 trades +33.9R (seen afterwards). The two are counted apart. A lead, not proven.
// Score = R after 0.30% costs, stops filled 0.3% worse and real funding, on 1 minute candles, entry at the open of the first full minute 60 minutes after the news; `late` = how much worse the price was when the bot really looked.
// One picture for each announcement with all its coins, one result when the last coin is out. Redis: wn:open, wn:log, wn:done, wn:read, wn:lock. Off: env WARN_SHORT=0.
'use strict';
const { get, klines, sgn, nm, px, nbo, el, parse } = require('./bigcandle.js').h;
const MIN = 6e4, H = 36e5, DAY = 24 * H, COST = 0.003, SLIP = 0.003, R = 0.1, WAIT = 60 * MIN, LATE = 31 * MIN, GOAL = 40, SITE = 'https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=50&catalogId=';
const NAME = { tag: 'warning', spot: 'leaves spot' }, WHY = { tag: 'Binance put its Monitoring Tag (a warning) on', spot: 'Binance will stop spot trading of' };

// kind of announcement and its coins, the same reading of the titles as the backtest
function kind(title) {
  let m = title.match(/Monitoring Tag to (?:Include )?(.+)/), l = null, k = null; if (m && /Extend/.test(title)) { k = 'tag'; l = m[1].split(/ on 20\d\d|,? (?:and )?Remove/)[0].split(/,| & | and /); }
  else if (/^Binance Will Delist /.test(title)) { const a = title.slice(20).split(/ on 20\d\d| and Support/); if (a.length > 1) { k = 'spot'; l = a[0].split(/,| & | and /); } }
  if (!l) return null; l = [...new Set(l.map(x => x.trim()).filter(Boolean))]; return l.length && l.every(x => /^[A-Z0-9]{1,15}$/.test(x)) ? { k, l } : null;
}
async function news() {   // the 50 newest of both pages: [code, release time, title]
  const o = []; for (const c of [161, 49]) { const r = await fetch(SITE + c, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw Error('news page ' + r.status); const a = (await r.json())?.data?.catalogs?.[0]?.articles; if (!Array.isArray(a) || !a.length) throw Error('news page empty'); for (const x of a) o.push([String(x.code), +x.releaseDate, String(x.title)]); }
  return o;
}
const plan = (sym, t, entry) => ({ sym, t, entry, stop: entry * (1 + R), tp1: entry * (1 - R), tp2: entry * (1 - 2 * R), tp3: entry * (1 - 3 * R) });
// follows the short on closed 1 minute candles from the entry on. gross = R before costs, slip = share that left through a stop
function follow(p, bars, over) {
  let tp = 0, got = 0, left = 1; const at = x => (p.entry - x) / (p.entry * R), fin = (b, g, how, x, slip) => ({ open: false, tp, gross: g, how, px: x, end: b[0] + MIN, slip });
  for (let j = 0; j < bars.length; j++) { const b = bars[j]; if (b[0] >= p.t + DAY) { const q = bars[j - 1]; return q ? fin(q, got + left * at(q[4]), 'time', q[4], 0) : { open: true, tp }; }
    const st = tp ? (tp === 1 ? p.entry : p.tp1) : p.stop; if (b[2] >= st * (1 - 1e-12)) { const x = Math.max(st, b[1]); return fin(b, got + left * at(x), ['stop', 'entry', 'tp1'][tp], x, left); }
    while (tp < 3 && b[3] <= p['tp' + (tp + 1)] * (1 + 1e-12)) { tp++; got += tp / 3; left -= 1 / 3; } if (tp === 3) return fin(b, got, 'tp3', p.tp3, 0);
    if (b[0] + MIN >= p.t + DAY || (over && j === bars.length - 1)) return fin(b, got + left * at(b[4]), 'time', b[4], 0); }
  return { open: true, tp };
}
const HOW = { stop: 'stopped', entry: 'TP1, rest at entry', tp1: 'TP2, rest at TP1', tp3: 'all three targets', time: '24 hours up' };
const tally = (log, k) => { const l = log.filter(x => x.k === k); return l.length ? `${l.length} coins, ${l.filter(x => x.r > 0).length} won, ${sgn(l.reduce((a, x) => a + x.r, 0), 1)}R` : 'none finished yet'; };

const G = { bg: 'linear-gradient(150deg,#4a1410 0%,#120605 65%)', hot: '#ff8a5c', up: '#8be36b', dn: '#ff5d6c', mute: '#c2a49c', white: '#fff8f5', panel: 'rgba(255,138,92,0.10)' };
function card(g, res, log) {
  const rows = g.coins.slice(0, 12), sum = res ? g.coins.reduce((a, p) => a + p.res.r, 0) : 0, col = res ? (sum > 0 ? G.up : G.dn) : G.hot, W = res ? [230, 180, 250, 152] : [212, 150, 150, 150, 150], cell = (t, i, o = {}) => el({ width: W[i], fontSize: 25, justifyContent: i ? 'flex-end' : 'flex-start', ...o }, t);
  const head = (res ? ['Coin', 'Entry', 'How it ended', 'Result'] : ['Coin', 'Entry', 'Stop', 'TP1', 'TP3']).map((t, i) => cell(t, i, { fontSize: 19, color: G.mute })), H0 = 385 + rows.length * 48;
  return el({ width: 900, height: H0, background: G.bg, color: G.white, fontFamily: 'Inter', position: 'relative' }, [
    el({ position: 'absolute', left: 0, bottom: 0, width: 900, height: 12, background: col }, ''), el({ position: 'absolute', left: 44, top: 0, width: 812, height: H0, flexDirection: 'column' }, [
      el({ marginTop: 32, justifyContent: 'space-between', alignItems: 'center' }, [el({ fontSize: 29, fontWeight: 800, letterSpacing: 3, color: G.hot }, res ? 'BINANCE WARNING RESULT' : 'BINANCE WARNING SHORT'), el({ fontSize: 20, fontWeight: 700, color: G.hot, border: `2px dashed ${G.hot}`, borderRadius: 6, padding: '6px 16px' }, 'PAPER · NOT TRADED')]),
      el({ marginTop: 18, justifyContent: 'space-between', alignItems: 'flex-end' }, [el({ fontSize: 50, fontWeight: 800 }, `${g.coins.length} coin${g.coins.length > 1 ? 's' : ''}`), el({ fontSize: res ? 54 : 38, fontWeight: 800, color: col }, res ? sgn(sum) + 'R' : 'SELL · 24H')]),
      el({ marginTop: 18, padding: '16px 18px', fontSize: 23, fontWeight: 700, background: G.panel, border: '1px solid rgba(255,138,92,0.3)', borderRadius: 8 }, `${g.k === 'tag' ? 'Binance gave these coins a warning' : 'These coins leave Binance spot trading'} · ${nbo(g.rel)}`),
      el({ marginTop: 20, padding: '0 0 8px' }, head), ...rows.map(p => el({ height: 48, alignItems: 'center', borderTop: '1px solid rgba(255,255,255,0.10)' }, (res ? [[nm(p.sym), { fontWeight: 800 }], [px(p.entry)], [HOW[p.res.how], { fontSize: 21, color: G.mute }], [sgn(p.res.r) + 'R', { fontWeight: 800, color: p.res.r > 0 ? G.up : G.dn }]] : [[nm(p.sym), { fontWeight: 800 }], [px(p.entry)], [px(p.stop), { color: G.dn }], [px(p.tp1), { color: G.up }], [px(p.tp3), { color: G.up }]]).map(([t, o], i) => cell(t, i, o)))),
      el({ marginTop: 22, justifyContent: 'space-between', fontSize: 19, color: G.mute }, [el({}, `Paper test, ${NAME[g.k]}: ${tally(log, g.k)}`), el({}, `Judge at ${GOAL} coins`)])])]);
}
const some = (g, f) => [...g.coins.slice(0, 9).map(f), ...(g.coins.length > 9 ? [`and ${g.coins.length - 9} more`] : [])];
const entryText = (g, log) => [`🚨 <b>BINANCE WARNING SHORT · SELL ${g.coins.length} COIN${g.coins.length > 1 ? 'S' : ''}</b>`, '📝 <b>Paper test: the bot does not trade this</b>', '', ...some(g, p => `<b>${nm(p.sym)}</b>  <code>${px(p.entry)}</code> · stop <code>${px(p.stop)}</code> · TP1 <code>${px(p.tp1)}</code>`), '', 'Stop 10% above. A third out at 10%, 20% and 30% lower.', `⏰ Anything left closes ${nbo(g.t + DAY)} Nairobi`, '', `<b>Why:</b> ${WHY[g.k]} ${g.coins.length > 1 ? 'these coins' : 'this coin'} at ${nbo(g.rel)}.`, '⚠️ They win or lose together, and it fades fast: not later than an hour or two after the news.', '', `📊 So far (${NAME[g.k]}): ${tally(log, g.k)}.`].join('\n');
const resultText = (g, log) => { const s = g.coins.reduce((a, p) => a + p.res.r, 0); return [`${s > 0 ? '✅' : '❌'} <b>BINANCE WARNING SHORT · ${sgn(s)}R from ${g.coins.length} coin${g.coins.length > 1 ? 's' : ''}</b>`, '📝 <b>Paper test, not traded</b>', '', ...some(g, p => `${p.res.r > 0 ? '🟢' : '🔴'} <b>${nm(p.sym)}</b> ${sgn(p.res.r)}R · ${HOW[p.res.how]}`), '', `📊 So far (${NAME[g.k]}): ${tally(log, g.k)}, after fees and funding.`].join('\n'); };

const loadLog = async redis => ((await redis([['LRANGE', 'wn:log', '0', '-1']]))[0] || []).map(parse).filter(Boolean);
async function post(io, tree, text, reply) { let png = null; try { png = await io.renderPng(tree); } catch (e) {} if (!png) console.error('[warnshort] no picture'); const r = await io.deliver(text, png, reply); if (!r.ok) console.error('[warnshort] not sent'); return r.msgId || null; }
async function results(redis, io, now) {
  const open = parse((await redis([['GET', 'wn:open']]))[0]) || [], fin = []; if (!open.length) return fin; let dirty = false;
  for (const g of open) { for (const p of g.coins) if (!p.res) try {
      const bars = await klines(p.sym, '1m', MIN, p.t, Math.min(now, p.t + DAY + 5 * MIN), 1450), over = now > p.t + 26 * H; let s = follow(p, bars, over); if (s.open && over) s = { tp: 0, gross: 0, how: 'time', px: p.entry, end: p.t + DAY, slip: 0 }; if (s.open) continue;
      let f = 0; try { f = (await get(`/fapi/v1/fundingRate?symbol=${encodeURIComponent(p.sym)}&startTime=${p.t + MIN / 2 + 1}&endTime=${s.end}&limit=100`)).reduce((a, x) => a + +x.fundingRate, 0); } catch (e) { if (e.status !== 400) throw e; }
      p.res = { r: +(s.gross - (COST - f + SLIP * s.slip) / R).toFixed(3), tp: s.tp, how: s.how, px: s.px, end: s.end }; dirty = true;
    } catch (e) { console.error('[warnshort]', p.sym, e.message || e); } if (g.coins.every(p => p.res)) fin.push(g); }
  if (dirty) await redis([['SET', 'wn:open', JSON.stringify(open.filter(g => !fin.includes(g)))], ...fin.flatMap(g => g.coins.map(p => ['RPUSH', 'wn:log', JSON.stringify({ sym: p.sym, k: g.k, g: g.id, t: p.t, r: p.res.r, tp: p.res.tp, how: p.res.how, end: p.res.end, late: p.late })]))]);
  if (fin.length) { const log = await loadLog(redis); for (const g of fin) await post(io, card(g, true, log), resultText(g, log), g.msg); } return fin;
}
let busy = false;
async function run(redis, io, now = Date.now()) {
  if (process.env.WARN_SHORT === '0' || busy) return null; busy = true;
  try {
    if ((await redis([['SET', 'wn:lock', '1', 'NX', 'EX', '240']]))[0] !== 'OK') return null;
    try {
      const out = { fin: await results(redis, io, now), sent: [] }, [r0, d0] = await redis([['GET', 'wn:read'], ['GET', 'wn:done']]), read = parse(r0); let N;
      try { N = await news(); } catch (e) { console.error('[warnshort]', e.message || e); if (read && !read.told && now - read.t > DAY) { await redis([['SET', 'wn:read', JSON.stringify({ ...read, told: 1 })]]); await io.deliver("⚠️ <b>BINANCE WARNING SHORT</b>\n\nThe bot has not been able to read Binance's news page for a day, so this paper test may miss a warning. Nothing else is affected.", null); } return out; }
      await redis([['SET', 'wn:read', JSON.stringify({ t: now })]]);
      if (!read) await io.deliver('🚨 <b>BINANCE WARNING SHORT paper test has started</b>\n\nThe bot can read Binance\'s news page. When Binance puts a warning on coins, or says they leave spot trading, it shorts their futures one hour later, on paper. You get one picture with all the coins, and one result within about a day.\n\nIt is rare: about 1 or 2 announcements a month.\n\nThe bot does not trade these.', null);
      const done = parse(d0) || [], due = []; for (const [id, rel, title] of N) { if (done.includes(id) || due.some(x => x.id === id)) continue; const t = Math.ceil((rel + WAIT) / MIN) * MIN; if (now < t || now > t + DAY) continue; const q = kind(title); if (!q) { if (/Monitoring Tag/.test(title) && /Extend/.test(title)) console.error('[warnshort] title not understood:', title); continue; } due.push({ id, rel, t, ...q }); }
      if (!due.length) return out; const info = await get('/fapi/v1/exchangeInfo'), fut = new Map(info.symbols.filter(s => s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && s.status === 'TRADING').map(s => [s.symbol, +s.onboardDate])), open = parse((await redis([['GET', 'wn:open']]))[0]) || [], add = [];
      for (const x of due) { if (now > x.t + LATE) { console.error('[warnshort] too late for', x.l.join()); done.push(x.id); continue; } const coins = []; let bad = false;
        for (const c of x.l) for (const s of ['', '1000', '1000000', '1M'].map(a => a + c + 'USDT')) if (fut.has(s) && fut.get(s) <= x.t - DAY && ![...open, ...add].some(g => g.coins.some(p => p.sym === s))) try {
          const [a, b] = await Promise.all([get(`/fapi/v1/klines?symbol=${encodeURIComponent(s)}&interval=1m&startTime=${x.t}&limit=1`), get(`/fapi/v1/ticker/price?symbol=${encodeURIComponent(s)}`)]); if (!a[0] || +a[0][0] !== x.t) throw Error('no candle of the entry minute'); const e = +a[0][1]; coins.push({ ...plan(s, x.t, e), late: +((e - +b.price) / e * 100).toFixed(3) });
        } catch (e) { bad = true; console.error('[warnshort]', s, e.message || e); }
        if (bad && now < x.t + LATE - 15 * MIN) continue;                                     // tried again at the next scan, all coins together
        done.push(x.id); if (coins.length) add.push({ id: x.id, k: x.k, rel: x.rel, t: x.t, coins }); }
      const save = () => ['SET', 'wn:open', JSON.stringify([...open, ...add])]; await redis([['SET', 'wn:done', JSON.stringify(done.slice(-60))], ...(add.length ? [save()] : [])]);   // saved before sending: never twice
      if (!add.length) return out; const log = await loadLog(redis); for (const g of add) { g.msg = await post(io, card(g, false, log), entryText(g, log)); out.sent.push(...g.coins.map(p => p.sym)); } await redis([save()]); return out;
    } finally { await redis([['DEL', 'wn:lock']]).catch(() => {}); }
  } finally { busy = false; }
}
async function report(redis) { const [o, r] = await redis([['GET', 'wn:open'], ['GET', 'wn:read']]), l = await loadLog(redis), sum = k => { const a = l.filter(x => x.k === k), s = a.reduce((q, x) => q + x.r, 0); return { coins: a.length, news: new Set(a.map(x => x.g)).size, won: a.filter(x => x.r > 0).length, totalR: +s.toFixed(1), avgR: a.length ? +(s / a.length).toFixed(3) : null }; }; return { warning: sum('tag'), leavesSpot: sum('spot'), open: (parse(o) || []).flatMap(g => g.coins.filter(p => !p.res).map(p => p.sym)), newsReadAt: parse(r) ? nbo(parse(r).t) + ' Nairobi' : 'never', goal: GOAL, note: 'paper only, no orders. Short 60 minutes after the news, stop 10%, 24 hours at most. R after 0.30% costs, worse stop fills and funding' }; }
module.exports = { run, kind, plan, follow, card, entryText, resultText, report };
