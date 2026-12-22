// Several years of daily and 4h candles and funding for the slow tests (Dec 23). Backtest only: no keys, no orders. Run on the VPS: node scripts/slowdata.js
// Saved one file per coin in bt-cache/slow/, so a stopped download carries on. Coins that are gone from Binance today come from Binance's public archive
// (data.binance.vision), because a test on today's survivors only looks better than it was. If the archive can't be reached the tests say so.
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), DIR = path.join(__dirname, '..', 'bt-cache', 'slow'), DAY = 864e5, H4 = 144e5;
const FROM = Date.UTC(2021, 6, 1), TEST = Date.UTC(2022, 0, 1), sleep = ms => new Promise(r => setTimeout(r, ms));
const NOT = /^(USDC|FDUSD|TUSD|BUSD|USDP|DAI|USD1|USDE|EUR|BTCDOM|DEFI|BLUEBIRD|FOOTBALL|BTCST)USDT$/;
let last = 0;
async function api(p) { for (let k = 0; k < 6; k++) { let r; const w = last + 700 - Date.now(); if (w > 0) await sleep(w); last = Date.now();
  try { r = await fetch('https://fapi.binance.com' + p, { signal: AbortSignal.timeout(30e3) }); } catch (e) { await sleep(3000); continue; }
  if (r.status === 429 || r.status === 418) { const s = +(r.headers.get('retry-after') || 60); console.log('Binance busy, waiting ' + s + 's'); await sleep(s * 1000); continue; }
  if (!r.ok) throw new Error('HTTP ' + r.status); if (+(r.headers.get('x-mbx-used-weight-1m') || 0) > 1200) await sleep(30e3); return r.json(); } throw new Error('Binance kept refusing'); } // leaves room for the live bot
async function arch(u) { for (let k = 0; k < 3; k++) { try { const r = await fetch(u, { signal: AbortSignal.timeout(30e3) }); if (r.ok) return Buffer.from(await r.arrayBuffer()); if (r.status === 404 || r.status === 403) return null; } catch (e) {} await sleep(1000 * (k + 1)); } return null; }
const S3 = 'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?';
async function list(prefix) { const out = []; let m = ''; for (let k = 0; k < 20; k++) { const b = await arch(`${S3}delimiter=/&prefix=${encodeURIComponent(prefix)}${m ? '&marker=' + encodeURIComponent(m) : ''}`); if (!b) return k ? out : null; const x = b.toString(), p = [...x.matchAll(/<CommonPrefixes><Prefix>([^<]+)</g)].map(a => a[1]), f = [...x.matchAll(/<Key>([^<]+)</g)].map(a => a[1]); out.push(...p, ...f); if (!/<IsTruncated>true/.test(x)) break; m = (x.match(/<NextMarker>([^<]+)</) || [])[1] || out[out.length - 1]; } return out; }
function unzip(b) { let i = b.length - 22; while (i >= 0 && b.readUInt32LE(i) !== 0x06054b50) i--; const c = b.readUInt32LE(i + 16), m = b.readUInt16LE(c + 10), n = b.readUInt32LE(c + 20), o = b.readUInt32LE(c + 42), s = o + 30 + b.readUInt16LE(o + 26) + b.readUInt16LE(o + 28), d = b.subarray(s, s + n); return (m === 8 ? zlib.inflateRawSync(d) : d).toString(); }
const ms = t => +t > 1e14 ? Math.floor(+t / 1000) : +t; // the archive uses microseconds in newer files
async function old(kind, sym, iv) { // a delisted coin, month files from the archive
  const pre = `data/futures/um/monthly/${kind}/${sym}/${iv ? iv + '/' : ''}`, keys = ((await list(pre)) || []).filter(k => k.endsWith('.zip') && k.slice(-11, -4) >= '2021-07'), out = [];
  for (let i = 0; i < keys.length; i += 8) for (const b of await Promise.all(keys.slice(i, i + 8).map(k => arch('https://data.binance.vision/' + k)))) if (b) try { for (const l of unzip(b).split('\n')) { const a = l.split(','); if (/^\d/.test(a[0])) out.push(iv ? [ms(a[0]), +a[1], +a[2], +a[3], +a[4], +a[7]] : [ms(a[0]), +a[2]]); } } catch (e) {}
  return out.sort((a, b) => a[0] - b[0]);
}
async function live(sym, iv) { const step = iv === '1d' ? DAY : H4, end = Math.floor(Date.now() / step) * step, out = []; for (let t = FROM; t < end;) { const r = await api(`/fapi/v1/klines?symbol=${encodeURIComponent(sym)}&interval=${iv}&startTime=${t}&endTime=${end - 1}&limit=1500`); out.push(...r.map(a => [a[0], +a[1], +a[2], +a[3], +a[4], +a[7]])); if (r.length < 1500) break; t = r[r.length - 1][0] + step; } return out; }
async function funding(sym) { const out = []; for (let t = FROM; ;) { const r = await api(`/fapi/v1/fundingRate?symbol=${encodeURIComponent(sym)}&startTime=${t}&limit=1000`); out.push(...r.map(a => [+a.fundingTime, +a.fundingRate])); if (r.length < 1000) break; t = +r[r.length - 1].fundingTime + 1; } return out; }
const file = (s, k) => path.join(DIR, `${s}-${k}.json`), read = (s, k) => { try { return JSON.parse(fs.readFileSync(file(s, k), 'utf8')); } catch (e) { return null; } };
async function get(s, k, f) { if (fs.existsSync(file(s, k))) return; let r; try { r = await f(); } catch (e) { console.log(`\n${s} ${k}: ${e.message}`); if (!/HTTP 400/.test(e.message)) return; r = []; } fs.writeFileSync(file(s, k) + '.tmp', JSON.stringify(r)); fs.renameSync(file(s, k) + '.tmp', file(s, k)); }

// ---- aligned daily table: every coin on the same days
function daily(syms) { const n = Math.floor((Date.now() - FROM) / DAY), D = {}; for (const s of syms) { const r = read(s, '1d'); if (!r || r.length < 30) continue; const o = {}; for (const k of 'ohlcv') o[k] = new Float32Array(n).fill(NaN); let hit = 0; for (const a of r) { const i = Math.round((a[0] - FROM) / DAY); if (i < 0 || i >= n || !(a[4] > 0)) continue; o.o[i] = a[1]; o.h[i] = a[2]; o.l[i] = a[3]; o.c[i] = a[4]; o.v[i] = a[5]; hit++; } if (hit >= 30) D[s] = o; } return { n, D }; }
// the biggest coins of day i, by average $ volume over the 30 days BEFORE it; 60 days of history needed
function ranks(T, top = 40) { const S = Object.keys(T.D), R = Array.from({ length: T.n }, () => []); for (const s of S) { const { v, c } = T.D[s]; let sum = 0, k = 0, age = 0; for (let i = 0; i < T.n; i++) { if (i >= 30 && age >= 60 && k >= 25 && c[i] > 0) R[i].push([sum / k, s]); if (v[i] === v[i]) { sum += v[i]; k++; age++; } if (i >= 30 && v[i - 30] === v[i - 30]) { sum -= v[i - 30]; k--; } } } return R.map(l => l.sort((a, b) => b[0] - a[0]).slice(0, top).map(x => x[1])); }
async function main() {
  fs.mkdirSync(DIR, { recursive: true }); const all = (await api('/fapi/v1/exchangeInfo')).symbols, now = all.filter(s => s.contractType === 'PERPETUAL' && s.status === 'TRADING' && s.quoteAsset === 'USDT' && (!s.underlyingType || s.underlyingType === 'COIN') && !NOT.test(s.symbol)).map(s => s.symbol), known = new Set(all.map(s => s.symbol)), meta = { live: now, gone: [] };
  const a = await list('data/futures/um/monthly/klines/'); if (a) meta.gone = a.map(p => p.split('/').slice(-2)[0]).filter(s => /^[A-Z0-9]+USDT$/.test(s) && !NOT.test(s) && (!known.has(s) || all.find(x => x.symbol === s && x.contractType === 'PERPETUAL' && x.status !== 'TRADING'))); else console.log('archive of delisted coins not reachable, carrying on without them');
  const gone = new Set(meta.gone); for (const [n, s] of [...now, ...meta.gone].entries()) { if ((n + 1) % 25 === 0) console.log(`daily candles ${n + 1}/${now.length + gone.size}`); await get(s, '1d', () => gone.has(s) ? old('klines', s, '1d') : live(s, '1d')); }
  fs.writeFileSync(path.join(DIR, 'meta.json'), JSON.stringify(meta));
  const T = daily([...now, ...meta.gone]), R = ranks(T), big = n => { const o = new Set(['BTCUSDT', 'ETHUSDT']); for (let i = 0; i < T.n; i += 7) R[i].slice(0, n).forEach(s => o.add(s)); return [...o]; }, F = big(40), Q = big(20);
  for (const [n, s] of F.entries()) { if ((n + 1) % 25 === 0) console.log(`funding ${n + 1}/${F.length}`); await get(s, 'fund', () => gone.has(s) ? old('fundingRate', s, '') : funding(s)); }
  for (const [n, s] of Q.entries()) { if ((n + 1) % 25 === 0) console.log(`4-hour candles ${n + 1}/${Q.length}`); await get(s, '4h', () => gone.has(s) ? old('klines', s, '4h') : live(s, '4h')); }
  console.log(`prices ready: ${Object.keys(T.D).length} coins (${meta.gone.filter(s => T.D[s]).length} of them delisted by now)`);
}
module.exports = { daily, ranks, read, DIR, FROM, TEST, DAY, H4, unzip };
if (require.main === module) main().catch(e => { console.log('download stopped: ' + e.message + '. Paste the line again to carry on.'); process.exit(1); });
