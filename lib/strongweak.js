// STRONG-WEAK PAPER TEST (Dec 23, owner: "yes"). Places NO orders. Every Monday 00:00 UTC (3am Nairobi): of the 30 biggest coins buy the 5 strongest and short the
// 5 weakest on paper, equal money, one week. Three versions: ranked by the last 1, 2 and 4 weeks. Same rules as scripts/slow.js "STRONG-WEAK" (backtest 2022-26:
// +203% | +219% | +319% at 1x, falls 66-70%, not beyond luck). Result = % on the money at 1x, after 0.14% per changed coin and real funding.
// Redis: sw:cur = the open week, sw:log = finished weeks. One Telegram message a week. Off: env STRONG_WEAK=0.
'use strict';
const DAY = 864e5, WEEK = 7 * DAY, COST = 0.0014, LOOKS = [7, 14, 28], N = 5, F = 'https://fapi.binance.com', NAME = { 7: '1 week', 14: '2 weeks', 28: '4 weeks', mix: 'all three, 10 coins a side' };
const NOT = /^(USDC|FDUSD|TUSD|BUSD|USDP|DAI|USD1|USDE|EUR|BTCDOM|DEFI|BLUEBIRD|FOOTBALL|BTCST)USDT$/;
const monday = (now) => { const d = Math.floor(now / DAY) * DAY; return d - ((new Date(d).getUTCDay() + 6) % 7) * DAY; };
async function get(p) { const r = await fetch(F + p, { signal: AbortSignal.timeout(20000) }); if (!r.ok) { const e = new Error('Binance HTTP ' + r.status + ' ' + p.split('?')[0]); e.status = r.status; throw e; } return r.json(); }
const klines = (s, from, to) => get(`/fapi/v1/klines?symbol=${encodeURIComponent(s)}&interval=1d&startTime=${from}&endTime=${to}&limit=99`).then(r => r.map(a => ({ t: +a[0], o: +a[1], c: +a[4], v: +a[7] })));
async function each(list, f, n = 4) { const out = []; for (let i = 0; i < list.length; i += n) out.push(...await Promise.all(list.slice(i, i + n).map(f))); return out; }

// rows: { sym: daily candles }, w = Monday 00:00. Only days before w decide; the entry is Monday's open.
function biggest(rows, w) { // coins with enough history, biggest 30-day volume first
  const big = []; for (const [s, k] of Object.entries(rows)) { const p = k.filter(x => x.t < w), m = k.find(x => x.t === w), l = p.filter(x => x.t >= w - 30 * DAY); if (p.length < 60 || l.length < 25 || !m || !(m.o > 0)) continue; big.push({ s, v: l.reduce((a, x) => a + x.v, 0) / l.length, o: m.o, at: d => (p.find(x => x.t === w - d * DAY) || {}).c }); }
  return big.sort((a, b) => b.v - a.v);
}
function places(top) { // strongest first: places by 1, 2 and 4 weeks added up (scripts/calm.js)
  const c = top.filter(x => [1, 8, 15, 29].every(d => x.at(d) > 0)), pt = new Map(c.map(x => [x.s, 0]));
  for (const g of LOOKS) c.map(x => [x.at(1) / x.at(1 + g), x.s]).sort((a, b) => b[0] - a[0]).forEach((z, k) => pt.set(z[1], pt.get(z[1]) + k));
  return c.slice().sort((a, b) => pt.get(a.s) - pt.get(b.s));
}
function pick(rows, w) {
  const top = biggest(rows, w).slice(0, 30), sets = {}, px = {}, put = (g, L, S) => { sets[g] = { L: L.map(x => x.s), S: S.map(x => x.s) }; [...L, ...S].forEach(x => { px[x.s] = x.o; }); };
  for (const g of LOOKS) { const r = top.filter(x => x.at(1 + g) > 0 && x.at(1) > 0).map(x => ({ ...x, g: x.at(1) / x.at(1 + g) - 1 })).sort((a, b) => b.g - a.g); if (r.length < 4 * N) continue; put(g, r.slice(0, N), r.slice(-N)); }
  const c = places(top); if (c.length >= 25) put('mix', c.slice(0, 10), c.slice(-10)); // Dec 23: 10 coins a side, the version lib/swlive.js would trade
  return { week: w, sets, px };
}
// end: { sym: price at the end of the week }, fund: { sym: sum of the funding rates of the week }, prev: the sets of the week before (only changed coins pay costs)
function settle(cur, end, fund, prev) {
  const out = {}; for (const [g, b] of Object.entries(cur.sets)) { const side = (l, d, k) => l.reduce((a, s) => a + d * (end[s] / cur.px[s] - 1) - d * (fund[s] || 0) - (prev && prev[g] && prev[g][k].includes(s) ? 0 : COST), 0) / l.length, L = side(b.L, 1, 'L'), S = side(b.S, -1, 'S'); out[g] = { r: +((L + S) / 2 * 100).toFixed(2), L: +(L * 100).toFixed(2), S: +(S * 100).toFixed(2) }; } return out;
}
async function rowsOf(w) { // daily candles of the 90 coins with the most volume today
  const info = (await get('/fapi/v1/exchangeInfo')).symbols.filter(s => s.contractType === 'PERPETUAL' && s.status === 'TRADING' && s.quoteAsset === 'USDT' && (!s.underlyingType || s.underlyingType === 'COIN') && !NOT.test(s.symbol)).map(s => s.symbol), ok = new Set(info);
  const cand = (await get('/fapi/v1/ticker/24hr')).filter(t => ok.has(t.symbol)).sort((a, b) => b.quoteVolume - a.quoteVolume).slice(0, 90).map(t => t.symbol), rows = {};
  await each(cand, async s => { rows[s] = await klines(s, w - 62 * DAY, w + DAY - 1); });
  return rows;
}
let doneWeek = 0, busy = false, nextTry = 0;
async function run(redis, send, now = Date.now()) {
  const w = monday(now); if (process.env.STRONG_WEAK === '0' || doneWeek === w || busy || now < nextTry || now < w + 5 * 60000) return null; busy = true;
  try {
    const cur = JSON.parse((await redis([['GET', 'sw:cur']]))[0] || 'null'); if (cur && cur.week === w) { doneWeek = w; return null; }
    if (!cur && now > w + DAY) { doneWeek = w; return null; }               // first start: wait for a Monday, so that every week is a full one
    if ((await redis([['SET', 'sw:lock:' + w, '1', 'NX', 'EX', '900']]))[0] !== 'OK') { nextTry = now + 10 * 60000; return null; }
    let res = null;
    if (cur) { const e = cur.week + WEEK, syms = Object.keys(cur.px), end = {}, fund = {};
      await each(syms, async s => { let k = []; try { k = (await klines(s, cur.week, e - 1)).filter(x => x.t >= cur.week && x.t < e); } catch (x) { if (x.status !== 400) throw x; } end[s] = k.length ? k[k.length - 1].c : cur.px[s]; // removed by Binance during the week: last price
        try { fund[s] = (await get(`/fapi/v1/fundingRate?symbol=${encodeURIComponent(s)}&startTime=${cur.week}&endTime=${e - 1}&limit=200`)).reduce((a, x) => a + +x.fundingRate, 0); } catch (x) { if (x.status !== 400) throw x; } });
      res = settle(cur, end, fund, cur.prev); }
    const next = pick(await rowsOf(w), w); if (!next.sets[7]) throw new Error('too few coins to pick from'); next.prev = cur && cur.week === w - WEEK ? cur.sets : null;
    const cmds = [['SET', 'sw:cur', JSON.stringify(next)]]; if (res) cmds.push(['RPUSH', 'sw:log', JSON.stringify({ week: cur.week, res, sets: cur.sets })]); await redis(cmds); doneWeek = w;
    const log = ((await redis([['LRANGE', 'sw:log', '0', '-1']]))[0] || []).map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean); await send(message(next, res, log)); return { week: w, res };
  } catch (e) { nextTry = now + 15 * 60000; throw e; } finally { busy = false; }
}
const pc = v => (v > 0 ? '+' : '') + v.toFixed(1) + '%', nm = s => s.replace(/USDT$/, '');
function message(next, res, log) {
  const L = ['📊 STRONG-WEAK · weekly paper test, NOT traded', ''];
  if (res) { L.push('Last week, on the money in it:'); for (const g of Object.keys(res)) { const a = log.map(x => x.res[g]).filter(Boolean); L.push(`${res[g].r > 0 ? '✅' : '❌'} by ${NAME[g]}: ${pc(res[g].r)} (longs ${pc(res[g].L)}, shorts ${pc(res[g].S)}) · so far ${pc(a.reduce((x, y) => x + y.r, 0))} in ${a.length} week${a.length > 1 ? 's' : ''}`); } L.push(''); }
  L.push('This week:'); for (const [g, b] of Object.entries(next.sets)) L.push(`By ${NAME[g]}`, `🟢 ${b.L.map(nm).join(', ')}`, `🔴 ${b.S.map(nm).join(', ')}`); L.push('', 'Next result Monday 3am. Judge it after about 20 weeks.'); return L.join('\n');
}
module.exports = { run, rows: rowsOf, biggest, places, pick, settle, monday, message, _reset: () => { doneWeek = 0; nextTry = 0; } };
