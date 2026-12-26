// Short-timeframe signal scanner + result tracker for Binance USDT-M perpetual futures (Vercel Function).
// Closed candles only. LONG: close crosses ABOVE SMA20 (and is above SMA50). SHORT: the mirror image.
// Stop = 2x ATR14. TP1/2/3 = 1R/2R/3R. Sends a formatted IMAGE CARD + caption for every entry and every
// outcome (TP1/TP2/TP3/stop hit), found by replaying recent candles - no database needed.
// Env vars: TG_TOKEN, TG_CHAT_ID, CRON_SECRET, DISCORD_WEBHOOK (optional), LEVERAGE (optional, ROI display),
//           TERMINAL_URL (optional: your SMC Pro Terminal address; every entry alert gets a link + button that opens that coin with the alert's entry/stop/TPs drawn),
//           PAIRS (optional: unset/ALL = scan the top pairs by volume, or a comma list), TOP_PAIRS, MIN_VOL_USDT (optional)
// SELF-LEARNING + MODEL: every FINISHED trade is logged to Redis with its entry features and three R scores (scale-out / hold / old optimistic), net of fees.
//   Rules: a side or coin is paused when its ROLLING net R is negative (statistically, cluster-robust). Model: logistic regression P(win) -> expected R;
//   runs in shadow mode (shows P/EV on the card, filters nothing) until it passes a chronological hold-out test, then skips alerts below &minev (default 0.1R).
//   Switches: evgate=0|1 (EV gate: on by default on 15m since Dec 19), learn=0 (rules off), model=0 (model gate off), skipalerts=0 (stop posting model-skipped setups; they are posted labelled by default), maxskip=<n> (max skipped posts per scan, default 5), rmode=scale|hold|best, fee=<round-trip %> (default 0.14), minev=<R>, modelmin=<trades>, candles=<100-1000>.
// Stats: add &perCoin=1 (per-coin worst/best, &mintrades=3) and see 'bySide' / 'log' in the JSON.
// Daily report: call /api/scan?interval=15m&report=daily (cron 00:00 UTC); add &dry=1 to preview, &hours=24 to change the window.
// Stop rule: &stopmove=1 (default) stop -> entry after TP1, -> TP1 after TP2 | 2 = stop -> entry after TP1 only | 0 = stop never moves (old behaviour).
//   Trades logged BEFORE this rule keep their old scores; new trades are scored with the rule in force.
// Query params: interval=15m|30m|1h|2h|4h (default 1h), top=<n> (default 100, 0 = every pair), minvol=<24h USDT vol>,
//               pairs=A,B,C, maxalerts=<n, default 20>, maxout=<n, default 10>, lev=<x>, risk=<%>, window=<min>,
//               trend=0, live=0, drift=<%>, dry=1, all=1, test=1,
//               htf=0 (higher-timeframe filter off), htfint=1h|4h|1d (default 1h for 15m, 4h for 30m and 1h), htfstrict=0 (HTF = close vs SMA50 only, no SMA50 slope check), vol=0 (volume filter off), volx=<x avg, default 0.8>
//               adxmin=<n> (SMA20-cross ADX floor, default 20, 0 = off), adxdir=0 (turn off the +DI/-DI direction check)

const BASE = 'https://fapi.binance.com';
const { mdFetch, mdStats, mdOn } = require('../lib/md.js'); // Dec 20: market data via our websocket server on Render, Binance as fallback
let MIN_STOP_PCT = 0.7;    // Dec 12: 0.5 -> 0.7 so fees eat less of each R (15m keeps its own 0.9 default below)
let _MSP_OLD = 0.5;    // min stop distance in % of entry: tighter stops are widened to this so TP1/TP2/TP3 never bunch together (override: &minstop=<%>, 0 = off)
let STOP_ATR = 2;         // stop distance in ATR multiples (override: &stopatr=<x>; 15m default 2.5)
let MAX_STOP_PCT = 3;      // max stop distance in % of entry (override: &maxstop=<%>, 0 = off)
let TIME_STOP_GRACE_R = 0.5;   // time stop only closes a trade below this R; a trade above it keeps running with a protected stop. &tsgrace=<R>, 0 = off (old behaviour)
let TIME_STOP_EXT = 2;         // grace extension: the protected trade may run up to TIME_STOP_BARS x this many candles. &tsext=<x>
let TIME_STOP_BARS = 12;   // close a trade that has not reached TP1 after this many candles (15m x 12 = 3h). &timestop=<bars>, 0 = off
let ADX_MIN = 20;       // SMA20 cross: skip if ADX is below this, 0 = off (&adxmin=<n>; default 20, 25 = stricter)
// ---- NEW PATTERN RULES (from the chart-pattern pack), one set per side. LIVE default = all OFF: alerts behave exactly as before, and a SHADOW pass replays the new rules
// on the same candles so you can compare. &rules=new turns them ON for live alerts (both sides); env SHORT_RULES_15M / LONG_RULES_30M etc. = per-timeframe defaults (brk,pstop,mm,retest,htf | all | none); single switches: &lbreak= &lstop= &lmm= &lretest= &lhtf= (longs) and &sbreak= &sstop= &smm= &sretest= &shtf= (shorts), 1 = on, 0 = off.
//   brk    break rule: signal candle closes beyond the last N candles' high (LONG, green candle) / low (SHORT, red candle)
//   pstop  stop beyond the last PSTOP_BARS candles' low (LONG) / high (SHORT) instead of a fixed ATR distance
//   mm     TP3 = measured move (range height projected from the broken level); TP1/TP2 stay 1R/2R; skipped if under MM_MIN_R, capped at MM_MAX_R
//   retest extra trigger: break of the N-candle high/low, the break holds, price comes back to the level and bounces (LONG) / fails (SHORT)
//   htf    higher-timeframe SMA50 must be clearly rising (LONG) / falling (SHORT); flat counts as no trend
const RULE_KEYS = ['brk', 'pstop', 'mm', 'retest', 'htf'];
const rulesOf = (on) => ({ brk: on, pstop: on, mm: on, retest: on, htf: on });
let NR = { LONG: rulesOf(false), SHORT: rulesOf(false) };
let PAPER_SET = new Set(['lbreak', 'lmm']); // Dec 20: rules moved to paper (PAPER_RULES), set per scan; blockedShadow paper-tests only these   // rules in force for the pass that is running right now
// PSTOP_MIN_ATR (Dec 19, owner: "my stop is too tight, price pulls past it and goes back up"): pattern stops (break-and-retest
// "just under the broken level", pattern-stop rule) are never tighter than this many ATRs. Backtest of retest LONGs, 120 coins x
// ~21 days of 15m: stop at the level -0.058R/trade (736 of 1495 stopped trades reached TP1 within 12h) vs at least 2.5 ATR
// +0.053R (298 of 1155); retest SHORTs -0.161R vs -0.123R. Position size follows the wider stop, so the $ risk stays the same.
// Default = STOP_ATR of the timeframe (2.5 on 15m, 2 elsewhere). &pstopmin=<x ATR> or env PSTOP_MIN_ATR, 0 = old tight stop.
let PSTOP_MIN_ATR = 2.5;
// Dec 24 (owner, live): WIDER STOP ON 15m SHORTS. New shorts get 3x ATR, 1.08% to 3.6% (was 2.5x ATR, 0.9% to 3%). Same $ risk, so a smaller position;
// 60/40 split, stop moves and time stop unchanged. Real bot code, Mar 2023 - Nov 2026, at most 4 open: +192R -> +229R (40 biggest coins), +131R -> +202R
// (coins 41-80), better in 12 of 15 stretches of 80 days in both, held 13 h instead of 10. Only signals from WIDE_FROM on: open trades keep the stop they
// were sent with. &wshort=0 / env WIDE_SHORT=0 off; &wshort=1 = on for old candles too (backtest).
const WIDE_X = 1.2, WIDE_FROM = Date.UTC(2026, 11, 24, 7, 0);
let WIDE_SHORT = 0, wideNow = false; // WIDE_SHORT = first signal time (ms), 0 = off; wideNow = the candle being worked on is past it
const wideAt = (t) => { wideNow = WIDE_SHORT > 0 && t >= WIDE_SHORT; retestNow = t >= RETEST_S; retest4Now = RETEST4 > 0 && t >= RETEST4; }, wx = (side) => wideNow && side === 'SHORT' ? WIDE_X : 1;
const wideCfg = (iv, q) => { const v = q.wshort !== undefined ? q.wshort : process.env.WIDE_SHORT; return iv !== '15m' || v === '0' ? 0 : v === '1' && q.wshort !== undefined ? 1 : WIDE_FROM; };
// Dec 24 (owner, live): RETEST SHORTS on 15m, alerts and auto-trade: price breaks the 20-candle low, comes back to it within 6 candles and a red candle fails under it.
// All other short filters, the 3x ATR stop, 60/40 and the limits are the same as for SMA20 shorts. Real bot code, 5 groups of coins and years, at most 4 open:
// +635R -> +870R; better in 4 groups, worse in 2022 (+68R -> +11R), just missed the mark on fresh data (12 of 21 stretches, needed 13). Only signals from
// RETEST_FROM on, so no older retest counts as a trade. &sretest=0 / env RETEST_SHORT=0 off; &sretest=1 = on for old candles too (backtest).
const RETEST_FROM = Date.UTC(2026, 11, 24, 8, 0);
// Dec 24 (owner, live): 4x ATR STOP ON RETEST SHORTS (floor 1.44%, cap 4.8%); SMA20 shorts keep 3x. Same $ risk, so a smaller position. In real money, real bot code:
// 2022-26, coins 1-120, one account: -48R -> +86R, better in 13 of 18 stretches; last 560 days, 64 coins: +5R -> +23R, 5 of 7. Better than 3x, not a proven profit.
// Only signals from RETEST4_FROM on; open trades keep the stop they were sent with. &rwide=0 / env RETEST_WIDE=0 = 3x; &rwide=1 = on old candles too (backtest).
const RETEST_X = 1.6, RETEST4_FROM = Date.UTC(2026, 11, 24, 9, 30);
let RETEST4 = 0, retest4Now = false;
const retest4Cfg = (iv, q) => { const v = q.rwide !== undefined ? q.rwide : process.env.RETEST_WIDE; return iv !== '15m' || v === '0' ? 0 : v === '1' && q.rwide !== undefined ? 1 : RETEST4_FROM; };
const wxK = (side, kind) => kind === 'RETEST' && side === 'SHORT' && wideNow && retest4Now ? RETEST_X : wx(side), wstOf = (t) => t.wst > 1 ? t.wst : t.wst ? WIDE_X : 1; // wstOf: how much wider than 2.5x this trade's stop, floor and cap are
let RETEST_S = 0, retestNow = true; // RETEST_S = first signal time (ms) for retest shorts, 0 = no limit
const retestCfg = (iv, q, paper) => iv === '15m' && q.sretest === undefined && process.env.RETEST_SHORT !== '0' && !paper.includes('sretest');
const isRetestS = (x) => x.kind === 'RETEST' && x.side === 'SHORT';
const retestStat = (L, from) => { const st = (l) => { const w = l.filter(v => v > 0).length, t = l.reduce((a, b) => a + b, 0); return { trades: l.length, won: w, totalR: +t.toFixed(1), avgR: l.length ? +(t / l.length).toFixed(2) : null }; };
  const S = L.filter(x => x.iv === '15m' && x.side === 'SHORT' && x.t >= from); return { retest: st(S.filter(x => x.k === 'RETEST').map(netR)), otherShorts: st(S.filter(x => x.k !== 'RETEST').map(netR)) }; };
let PSTOP_BARS = 10, PSTOP_BUF_ATR = 0.1, MM_MIN_R = 2.5, MM_MAX_R = 6, RETEST_WINDOW = 6, RETEST_TOL_ATR = 0.3, HTF_MIN_SLOPE_PCT = 0.05, BREAKOUT_LOOKBACK = 20;
let ADX_DIR = true;     // SMA20 cross: LONG needs +DI above -DI, SHORT needs -DI above +DI, so a strong trend against the trade is not entered (&adxdir=0 = off)
let BTC_SMA_PAPER = true; // Dec 21 (owner): 'LONG while BTC below SMA50' is PAPER ONLY (blockedShadow: longs only it blocked ~24, about +6R). blockedShadow paperFilters keeps scoring it. &btcsma=block / env BTC_SMA_PAPER=0 blocks again
let HTF_FLAT_PAPER = ['LONG']; // Dec 20 (owner): a FLAT/mixed HTF trend no longer blocks these sides (blockedShadow: 18 longs only it blocked, +0.56R avg vs +0.37R passed); blockedShadow paperFilters keeps scoring it. env HTF_FLAT_PAPER=LONG,SHORT / none, &htfflat=block (block again) / paper
let HTF_STRICT = true;  // higher-timeframe trend needs the HTF close on the right side of its SMA50 AND the SMA50 sloping the same way; a flat/mixed HTF blocks the signal (&htfstrict=0 = old rule)
let ADX_RISING = false; // SMA20 cross: also need ADX higher than 3 candles ago (&adxrise=1)
let DI_SIGNAL = false;  // enable the separate +DI/-DI cross signal (&di=1)
let DI_ADX_MIN = 20;    // DI cross only fires when ADX is at least this (&diadx=<n>)
let COOLDOWN_H = 4;     // per coin AND side: no new signal while a trade on that coin/side is still open, nor for this many hours after it closes. &cooldown=<hours>, 0 = off
let STOP_MOVE = 1;      // stop after TP1/TP2: 1 = entry after TP1 and TP1 after TP2 (default), 2 = entry after TP1 and stays there, 0 = stop never moves (&stopmove=<0|1|2>)
let RALLY_SHORT = true;     // rally rule for shorts (&rally=0 / env RALLY_SHORT=0 off)
// Dec 18 switchable filters, all OFF by default (turn on per link or with the env var):
let VOL_MAX_SIDE = 'LONG'; // Dec 21: spike skip applies to this side only (&volside=both|long|short / env VOL_MAX_SIDE)
let VOL_MAX = 0;            // skip entries whose signal candle is >= this x the 20-candle avg volume (&volmax=2 / env VOL_MAX=2). byVolRatio in the learning block is its paper test.
let CRT1H_SHORT = false;    // shorts only with a 1h CRT sweep (&crt1h=1 / env CRT1H_SHORT=1). patternShadow crt1h SHORT is its paper test; turn on past ~100 trades.
// Dec 19 LIVE (owner's choice): 15m longs only when EMA20 > EMA50 > EMA200, price above EMA20 and all three rising over 5 candles
// (structShadow emaStack, 15m log: stacked longs ~-0.06R/trade over 310, not stacked ~-0.25R over 227). &emastack=0 / env EMA_STACK_LONG=0 off; &emastack=1 on any interval.
let EMA_STACK_LONG = false;
// Dec 21 (owner: "drop anything on 30m that skips winners or adds -R"): 30m-only defaults.
// HTF_AGAINST_PAPER: 'against HTF trend' no longer blocks these sides (30m blockedShadow: it blocked 767 longs, +32R, +0.04R avg vs +0.02R passed); still scored in paperFilters. env HTF_AGAINST_PAPER=LONG,SHORT|none, &htfagainst=block|paper
// NO_SMA_LONG: no SMA20-cross longs (30m bandit: SMA LONG 267 trades -62.6R vs RETEST LONG 211 trades +49.4R); break-and-retest longs are switched on instead. env NO_SMA_LONG_IVS (default 30m), &smalong=1 brings them back
// SWING_STOP and CRT_STOP default OFF on 30m (sweepShadow 30m: swing stop -0.14R/trade vs live; CRT stop move saved 0, cost more on 12). env SWING_STOP=1 / CRT_STOP=1 or &swingstop=1 / &crtstop=1 turns them on
let HTF_AGAINST_PAPER = [];
// Dec 21: two long filters from trendShadow, OFF by default (backtest first): LDROP = skip a long when price is lower than 12 candles ago;
// LSMAFLAT = skip a long when SMA20 is not rising. &ldrop=1 / &lsmaflat=1, or env LDROP_IVS / LSMAFLAT_IVS (e.g. "30m").
let LDROP = false, LSMAFLAT = false;
// Dec 22 (owner): a 15m long with a double bottom gets a bigger stake, nothing is filtered (trade log: with it +0.42R over 64 longs, without +0.14R; under
// 100 trades, so still early). DB_STAKE = its stake, 1.5 = the most auto-trade allows. Never lowers a stake. &dbstake=0 / env DB_STAKE=0 = normal stake.
let DB_STAKE = 0;
const dbStake = (x) => { if (!(DB_STAKE > 0 && x.side === 'LONG' && Array.isArray(x.pat) && x.pat.includes('double'))) return x.rl; const r = x.rl || { arm: (x.kind || 'SMA') + ' LONG', stake: 1, trades: 0, recentAvgR: 0 }; return r.stake >= DB_STAKE ? r : { ...r, stake: DB_STAKE, db: 1 }; };
// Dec 21: two SHORT methods, OFF by default (backtest first):
// PULL_SHORT ("sell the rally"): a short that passed every filter is not sent at the cross; it waits up to WT_BARS candles for a GREEN
//   candle whose high reaches SMA20 and that closes below SMA50, then shorts that close; stop above that candle's high + WT_BUF_ATR x ATR,
//   TPs 1/2/3R. Price reaching TP1 first or no rally = no trade. &spull=1 / env PULL_SHORT_IVS.
// SHORT_TP1_ALL: shorts take the WHOLE position at TP1 (TP2 = TP3 = TP1). Paper data: shorts gave back most of the move after TP1.
//   &stp1=1 / env SHORT_TP1_IVS.
let PULL_SHORT = false, SHORT_TP1_ALL = false;
// Dec 22 (owner): shorts take SHORT_TP1_PCT % at TP1, the rest rides to TP3 (TP2 dropped: TP2 = TP3), stop to entry after TP1.
// 100 = all out at TP1, 0 = thirds like longs. &stp1pct= / env SHORT_TP1_PCT (&stp1=1 = 100, &stp1=0 = 0).
let SHORT_TP1_PCT = 60;
let NO_SMA_LONG = false;
const NO_SMA_LONG_IVS = String(process.env.NO_SMA_LONG_IVS ?? '30m').split(',').map(x => x.trim()).filter(Boolean);
let NO_CRT4H_SHORT = false;
// Dec 19 (later) LIVE on 15m by default (owner's choice), shorts only. They are checked in this order and never stack on the same reason:
//   STRUCT_SHORT : skip a short with no lower highs AND lower lows (last 12 candles vs the 12 before). trendShadow noStructure: skipped -0.18R vs kept +0.15R.
//   CRT1H_PASS   : a short WITH a 1h CRT sweep passes the structure rule anyway (patternShadow crt1h SHORT: +0.26R over 66). It is a pass ticket,
//                  not a requirement, so it never stacks with the structure rule (requiring it too would remove ~9 in 10 shorts). &crt1h=1 still makes it a hard requirement.
//   BADPAT_SHORT : skip a short tagged double top, triangle or rectangle (patternShadow: -0.26R / -0.41R / -0.52R per short). The CRT pass does not override this.
// Dec 20: STRUCT_SHORT moved to PAPER ONLY by default (see the switch in the handler).
// &structshort=0 / env STRUCT_SHORT=0, &crtpass=0 / env CRT1H_PASS=0, &badpat=0 / env BADPAT_SHORT=0 turn each off; =1 turns it on for other intervals.
let STRUCT_SHORT = false, CRT1H_PASS = false, BADPAT_SHORT = false;
const BAD_SHORT_PATTERNS = ['double', 'triangle', 'rectangle'];
// Dec 19 DEPTH TEST of the structure rule (paper only, nothing filtered): every trade also gets the structure tag for other look-backs
// (lower highs AND lower lows for a short over the last W candles vs the W before), saved in the trade log as mw. structDepth in the JSON
// scores each W: skipped vs kept. The live rule (12) only blocks the newest STRUCT_LIVE_BARS candles, like the BTC-follower rule, so the
// shorts it blocks still reach the replay and the trade log and keep feeding this test. &structw=8,12,16,20 changes the windows tested.
let STRUCT_WINDOWS = [8, 12, 16, 20];
const STRUCT_LIVE_BARS = 3;
let EV_GATE = false, EV_GATE_MIN = 0; // Dec 19 (later): EV gate bar lowered to 0R (owner: +0.1R was too tight, only SKIPPED cards since 13:45). &evmin= / env EV_GATE_MIN=
// Dec 19 (later) LIVE on 15m by default: skip alerts whose expected R is below &minev (0.1), even while the model is in shadow mode. evGate shadow: pass +0.14R vs skip -0.06R over 131. &evgate=0 / env EV_GATE=0 off // skip shorts that have a 4h CRT sweep (&nocrt4h=1 / env NO_CRT4H_SHORT=1). patternShadow crt4h SHORT is its paper test.
// Paper-only timeframes: trades are still tracked and logged, but no entry alerts are sent and nothing is auto-traded.
// Entries are "<interval>" (both sides) or "<interval>:<SIDE>". Default 30m:LONG (Dec 18: 30m shorts switched back on, 30m longs stay paper).
// env PAPER_IVS="" sends everything again; PAPER_IVS="30m" makes all of 30m paper again.
const PAPER_IVS = String(process.env.PAPER_IVS ?? '30m:LONG').split(',').map(x => x.trim()).filter(Boolean);
const isPaper = (iv, side) => PAPER_IVS.some(e => { const [i, sd] = e.split(':'); return i === iv && (!sd || sd.toUpperCase() === side); });
let BTC_BOUNCE_PCT = 0.6;   // SHORT blocked when BTC rose at least this % over the last BTC_BOUNCE_BARS candles of the scan interval (&btcbounce=<%>, 0 = off)
let BTC_BOUNCE_BARS = 3;
// BTC-FOLLOWER RULE (live Dec 15-19, PAPER ONLY since Dec 19; when on: new SHORT alerts only, open trades untouched): no short on a coin that moves with BTC while BTC is rising.
// follower = correlation of the coin's candle returns with BTC's over the last FOL_BARS candles >= FOL_CORR; rising = BTC up >= FOL_BTC_UP % over FOL_BTC_BARS candles.
// Older candles in the replay are only TAGGED (t.fo) so followShadow in the JSON shows what the rule removes on trades already there.
// &follow=1 or env FOLLOW_SHORT=1 on; &folcorr=, &folbtc=, &folbars=, &folbtcbars=
let FOL_ON = false, FOL_CORR = 0.7, FOL_BTC_UP = 0.3, FOL_BARS = 48, FOL_BTC_BARS = 12;
const FOL_LIVE_BARS = 3;    // the rule blocks the newest 3 closed candles (where live alerts come from); older replay candles are tagged only
let BTC_WARN_CLOSE = 'SHORT'; // Dec 12 LIVE: close an open trade of this side at the close of the first candle where BTC moved BTC_BOUNCE_PCT+ against it
                              // (btcWarnShadow: 15m shorts hold -6.4R vs close -0.3R over 29 trades; 30m -4.9R vs ~0). SHORT | BOTH | 0 (off). &bwclose= or env BTC_WARN_CLOSE    // look-back in candles for the BTC bounce test (&btcbars=<n>)
let BTC_GREEN_ATR = 1.5;    // SHORT also blocked when BTC's last candle was green with a body of at least this many ATRs (&btcgreen=<x>, 0 = off)
let BTC_VOL_X = 1.8;        // ALL entries blocked when BTC's ATR% is above this multiple of its 50-candle average = whipsaw market (&btcvol=<x>, 0 = off)
let BTC_VOL_MODE = 'dir';   // 'dir' = volatility gate only blocks setups against BTC's move, 'all' = blocks everything (&volmode=all)
let CARD_LEV = 25, CARD_RISK = 1, CARD_USD = 1; // CARD_USD: dollars risked per trade on the alert (&riskusd= / env RISK_USD, default $1)
// // entry-card leverage (&lev= / env LEVERAGE, default 25x) and risk per trade in % of balance (&risk= / env RISK_PCT, default 1%)
const MMR_PCT = 0.5;               // maintenance margin used for the approximate liquidation price (Binance USD-M small positions: about 0.4-1%)
let FORMING_TP = true;     // default ON (&formtp=0 turns it off): a TP touched inside the still-forming candle posts its result card at once (card timing only: the trade stays OPEN and is scored when the candle closes, exactly as before)
let TP_SEEN = new Set();  // Dec 12: "<sym>:<closeTime>:<level>" for every TP result card really posted (Redis hash tpf:<interval>). A posted TP card
                          // means that TP came FIRST, so a candle that later also hits the original stop is scored TP -> breakeven, not -1R (TRUST Dec 12)
let FORMING_STOP = true;   // a wick through the stop inside the still-forming candle counts as a stop (matches a real exchange stop). &formstop=0 = old behaviour
let MAX_SAME_SIDE = 2;      // max open + newly sent trades on the SAME side at once; altcoins move together (&maxside=<n>, 0 = off)
// Dec 22: exits per side. null = the common STOP_MOVE / TIME_STOP_BARS above. &sstopmove= &lstopmove= (0|1|2), &stimestop= &ltimestop= (candles, 0 = off).
// A side switch given here also goes to the REAL account: auto-trade writes it into the trade's plan (sm, tsb) when the trade opens and
// lib/stopmove.js follows it. Without a side switch the account keeps its old exits (stop moves, no time stop); open trades never change.
let SM_SIDE = { LONG: null, SHORT: null }, TS_SIDE = { LONG: null, SHORT: null };
const smOf = (side) => SM_SIDE[side] ?? STOP_MOVE, tsOf = (side) => TS_SIDE[side] ?? TIME_STOP_BARS;
const exitText = (side) => [SM_SIDE[side] === 0 ? 'stop stays put after TP1/TP2' : null, TS_SIDE[side] > 0 ? `closed after ${TS_SIDE[side]} candles without TP1` : TS_SIDE[side] === 0 ? 'no time stop' : null].filter(Boolean).join(' · ');
// Dec 22 (owner): on 15m the count of 2 is replaced by a BTC WEIGHT limit per side. Weight of a coin = how much it moves per 1% of BTC (beta, last 5 days
// of 1-hour moves, like scripts/factor.js; min 0.2, 1.2 = average coin when unknown). Open + new weights on one side may reach WEIGHT_CAP (4.8 = 4
// average coins); one trade is always allowed. 80-day test: +71.0R, worst fall 12.1R, max 9 open vs +31.4R / 17.9R / 4 for 2 per side (not beyond luck).
// WEIGHT_MAX_N = safety limit on the count (not in the test). No BTC candles = back to MAX_SAME_SIDE. &weightcap=0 / env WEIGHT_CAP=0 = 2 per side again.
const WEIGHT_AVG = 1.2, WEIGHT_MAX_N = 6; let WEIGHT_CAP = 0;
function capAlerts(alerts, openT, weightOf, cap, maxN) { // cap > 0: weight limit, otherwise maxN per side; alerts come most liquid first
  const n = { LONG: 0, SHORT: 0 }, w = { LONG: 0, SHORT: 0 }, keep = [], skipped = []; const wt = s => { const b = cap > 0 ? weightOf(s) : null; return b === null || !Number.isFinite(b) ? WEIGHT_AVG : Math.max(0.2, b); };
  for (const t of openT) { n[t.side]++; w[t.side] += wt(t.sym); }
  for (const x of alerts) { const b = wt(x.sym), s = x.side;
    if (cap > 0) { if (n[s] > 0 && w[s] + b > cap + 1e-9) { skipped.push(`${x.sym}: ${s} exposure cap (weight ${w[s].toFixed(1)} open + ${b.toFixed(1)} new, max ${cap})`); continue; } if (n[s] >= WEIGHT_MAX_N) { skipped.push(`${x.sym}: ${s} exposure cap (${n[s]} already open/sent on that side, max ${WEIGHT_MAX_N})`); continue; } }
    else if (n[s] >= maxN) { skipped.push(`${x.sym}: ${s} exposure cap (${n[s]} already open/sent on that side, max ${maxN})`); continue; }
    n[s]++; w[s] += b; keep.push(x); }
  return { keep, skipped, n, w };
}
const DEFAULTS = { MIN_STOP_PCT, MAX_STOP_PCT, TIME_STOP_BARS, TIME_STOP_GRACE_R, TIME_STOP_EXT, ADX_MIN, ADX_DIR, ADX_RISING, DI_SIGNAL, DI_ADX_MIN, STOP_MOVE, COOLDOWN_H, BTC_BOUNCE_PCT, BTC_BOUNCE_BARS, BTC_GREEN_ATR, BTC_VOL_X, MAX_SAME_SIDE };   // every request starts from these (a warm instance used to keep the last &minstop= etc.)

// ---- Upstash Redis (REST): remembers which entries were REALLY sent, so results are only posted for those ----
// Vercel > Storage > add Upstash Redis (sets KV_REST_API_URL / KV_REST_API_TOKEN automatically), then redeploy.
const { sessionEmail, loadKey } = require('./auth.js');
const { runStopMover, closeOnBtcWarn } = require('../lib/stopmove.js');
const { runAutoTrade, sideOff } = require('../lib/autotrade.js');
const longOff = (x, iv) => iv === (process.env.AUTO_TRADE_IV || '15m') && sideOff(x.side); // Dec 24: 15m longs are alerts only
const { runBtcLock } = require('../lib/btclock.js');
const { tgRetry, notConnected } = require('../lib/tg.js'); // try again when Telegram can't be reached
const { runPriceAlerts } = require('../lib/pricealerts.js'); // chart-page accounts: logged-in users may run read-only scans
const R_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const R_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const HAS_REDIS = !!(R_URL && R_TOKEN);
const TTL = 14 * 24 * 3600;
// Keys carry the timeframe: a 30m close is also a 15m close, so the old key (symbol + close time only) let the 15m run claim and report a 30m trade
// with its own 15m stop/TP levels and 15M labels. LEGACY_IV: alerts sent before this update (old keys) are treated as belonging to this timeframe.
const LEGACY_IV = process.env.LEGACY_IV || '30m';
const eKey = (sym, iv, ct) => `e:${sym}:${iv}:${ct}`;
const eLegacy = (sym, ct) => `e:${sym}:${ct}`;
const oKey = (sym, iv, ct, type) => `o:${sym}:${iv}:${ct}:${type}`;
async function redis(cmds) {
  const r = await fetch(R_URL + '/pipeline', {
    method: 'POST', headers: { Authorization: 'Bearer ' + R_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) { let why = ''; try { why = String((await r.json()).error || ''); } catch (e) {} throw new Error('redis HTTP ' + r.status + (why ? ': ' + why.replace(/[A-Za-z0-9_-]{30,}/g, '…').slice(0, 160) : '')); }
  return (await r.json()).map(x => x.result);
}

// ---- Self-learning log + model (Redis) ----
// Log v2: hash `tlh` (key -> JSON record) + sorted set `tlz` (key scored by entry time). A trade is logged ONCE, only when it is FINISHED
// (stop, time stop or TP3), so a record never freezes at an early TP. Loading = 1 ZREVRANGE + a few HMGET (not one GET per trade).
// R is scored three ways (stored per trade, chosen with &rmode=scale|hold|best):
//   scale (default, realistic) : 1/3 of the position closed at each TP. With &stopmove=1 (default): TP1 then stop = +0.33R, TP2 then stop = +1.33R, TP3 = +2R. (&stopmove=0: -0.33R / +0.67R / +2R)
//   hold                       : whole position to TP3 or the stop. TP3 = +3R, everything else -1R
//   best                       : the OLD optimistic score (best target reached = win at that TP, even if the stop was hit afterwards)
// Net R = chosen R minus trading costs (FEE_PCT round trip / stop distance %). Costs are applied at read time, so &fee= changes history too.
const TL_TTL = 90 * 24 * 3600;      // records older than this are pruned
const MAX_LOG = 3000;               // newest records loaded per scan
const MIN_SIDE_TRADES = 30, MIN_COIN_TRADES = 8;
const SIDE_WINDOW = 300, COIN_WINDOW = 30;                 // rolling window = newest N trades per side / per coin
const BUCKET_MS = 4 * 3600 * 1000, Z_PAUSE = 1.0;          // trades opened in the same 4h window share one market: they count as ONE cluster
const MIN_SIDE_BUCKETS = 6, MIN_COIN_BUCKETS = 3;       // was 12: a 300-trade side window often spans only ~9 four-hour clusters, so the side never paused
const FEW_BUCKETS = 12;                                  // below this many clusters the pause test is stricter (2 SE instead of 1)
const DEF_PAUSE_SINCE = Date.parse('2026-11-29T00:00:00Z'); // rules version cutoff (ADX/DI gates + BTC filters): side/coin pauses judge only trades opened since then
// BTC-regime split: a paused side may still trade when Bitcoin is moving WITH the trade, but only if that slice has its own proven record.
let BTC_SPLIT = true, BTC_UP_PCT = 0.3;                  // &btcsplit=0 turns it off, &btcup=<%> sets how far BTC must move with the trade (default 0.3%)
const REGIME_MIN_TRADES = 40, REGIME_MIN_AVGR = 0.05;    // the slice needs this many trades and at least this average net R before it is let through
let PAUSE_SINCE = DEF_PAUSE_SINCE;                       // &since=<ISO date or ms>, 0 = use the whole log (old behaviour). Affects pauses only, not model training
const DEF_FEE = 0.14, DEF_MIN_EV = 0.1, DEF_MODEL_MIN = 200;
let FEE_PCT = DEF_FEE;              // round trip cost, % of notional: 2 x 0.05% taker + ~0.04% slippage (&fee=<%>)
let MIN_EV = DEF_MIN_EV;            // model gate: skip an alert whose expected net R is below this (&minev=)
let MODEL_MIN = DEF_MODEL_MIN;      // trades needed before a model is trained at all (&modelmin=); with split models: per side
// Dec 14 model rework (walk-forward AUC slid 0.60 -> 0.48; the long/short feature dropped most, adxSlope/slope flipped):
let MODEL_SPLIT = true;             // separate LONG and SHORT models, each with its own walk-forward test and its own ON/OFF (&modelsplit=0 = one shared model)
let HALF_LIFE = 300;                // recency weighting: a trade 300 trades older counts half as much in training (&halflife=<trades>, 0 = all equal)
const R_MAP = { scale: 'rs', hold: 'rh', best: 'rb' };
let R_KEY = 'rs';

// checker link + last real scan link: the real scan's switches win; only the checker's own job switches are kept
const CHECKER_LIVE = (q, saved) => { const own = new Set(['key', 'only', 'interval', 'dry', 'test', 'bg', 'autofull', 'like', 'stopmover', 'bwlock', 'smalllock', 'pricealerts', 'ltfalerts']);
  Object.keys(saved).forEach(k => { if (!own.has(k)) q[k] = saved[k]; }); return q; };
const isFinal = (t) => t.status === 'SL' || t.status === 'TS' || t.status === 'TP3';
const bestTp = (t) => { const tp = t.events.filter(e => /^TP\d$/.test(e.type)).map(e => +e.type.slice(2)); return tp.length ? Math.max(...tp) : 0; };
function slScale(b, side) { const STOP_MOVE = smOf(side); // scale-out R of a trade that ends at its stop after reaching target b (0-2), for the stop rule in force
  if (b === 0) return -1;
  if (b === 1) return STOP_MOVE > 0 ? 1 / 3 : -1 / 3;
  return STOP_MOVE === 0 ? 2 / 3 : STOP_MOVE === 1 ? 4 / 3 : 1;
}
function slHold(b, side) { const STOP_MOVE = smOf(side); // whole position held to TP3: stopped at entry = 0R, stopped at TP1 = +1R
  if (b === 0) return -1;
  if (b === 1) return STOP_MOVE > 0 ? 0 : -1;
  return STOP_MOVE === 0 ? -1 : STOP_MOVE === 1 ? 1 : 0;
}
// SHADOW ONLY (Dec 11): "close everything at TP1, re-enter if the setup is still valid" against the normal scale-out.
// Nothing in alerts, orders or scoring uses this. For a trade that reached TP1 at candle j1:
//   x1 = close the whole position at TP1 = +1R
//   x2 = +1R, then re-enter at the TP1 candle's close when the setup still holds there (close on the trade side of the
//        20-SMA and the 20-SMA pointing the trade's way vs 3 candles ago), same stop distance, TPs at 1/2/3R, same stop moves,
//        same scale-out scoring; the second leg pays its own fees. null while that second leg is still running.
// Trades that never reached TP1 are the same in every variant (x1 = x2 = their normal result).
const smaAt = (c, j, p) => { if (j < p - 1) return null; let a = 0; for (let k = j - p + 1; k <= j; k++) a += c[k]; return a / p; };
function tp1ExitShadow(t, j1, h, l, c, n) {
  const long = t.side === 'LONG', s0 = smaAt(c, j1, 20), s3 = smaAt(c, j1 - 3, 20);
  const valid = s0 !== null && s3 !== null && (long ? c[j1] > s0 && s0 > s3 : c[j1] < s0 && s0 < s3);
  if (!valid) return { x1: 1, x2: 1, re: false, leg: null };
  const e = c[j1], R = t.risk, tps = [1, 2, 3].map(k => long ? e + k * R : e - k * R);
  let stop = long ? e - R : e + R, b = 0;
  for (let j = j1 + 1; j <= n; j++) {
    if (long ? l[j] <= stop : h[j] >= stop) {
      const sr = (long ? stop - e : e - stop) / R, leg = b * (b + 1) / 6 + (3 - b) / 3 * sr;
      return { x1: 1, x2: 1 + leg - FEE_PCT / (R / e * 100), re: true, leg };
    }
    let reached = b; tps.forEach((lv, m) => { if (long ? h[j] >= lv : l[j] <= lv) reached = Math.max(reached, m + 1); });
    if (reached > b) {
      b = reached;
      if (b === 3) return { x1: 1, x2: 1 + 2 - FEE_PCT / (R / e * 100), re: true, leg: 2 };
      if (smOf(t.side) > 0) { const ns = smOf(t.side) === 1 && b >= 2 ? tps[0] : e; if (long ? ns > stop : ns < stop) stop = ns; }
    }
  }
  return { x1: 1, x2: null, re: true, leg: null }; // second leg still open
}
function logTp1Exit(recs) { // same comparison from the trade log (records saved since Dec 11), so the sample keeps growing
  const rows = recs.filter(r => r.xv && r.x2 !== null).map(r => { const cost = FEE_PCT / r.sp, std = r[R_KEY] - cost; return { std, x1: r.x1 !== undefined ? r.x1 - cost : std, x2: r.x2 !== undefined ? r.x2 - cost : std, re: !!r.xr }; });
  const m = f => rows.length ? +(rows.reduce((s, r) => s + f(r), 0) / rows.length).toFixed(3) : null;
  return { trades: rows.length, normalAvgR: m(r => r.std), closeAllAtTp1AvgR: m(r => r.x1), closeAndReenterAvgR: m(r => r.x2), reentries: rows.filter(r => r.re).length };
}
function tp1ExitStats(list) { // list = finished trades; compares net avg R: normal scale-out vs close-all-at-TP1 vs close-and-re-enter
  const rows = list.map(t => { const r = tradeR(t); if (r === null) return null; const cost = tradeCost(t), x = t.x1;
    return { std: r, x1: x ? x.x1 - cost : r, x2: x ? (x.x2 === null ? null : x.x2 - cost) : r, re: !!(x && x.re), leg: x ? x.leg : null }; }).filter(Boolean);
  const done = rows.filter(r => r.x2 !== null), m = (a, f) => a.length ? +(a.reduce((s, r) => s + f(r), 0) / a.length).toFixed(3) : null;
  const legs = done.filter(r => r.re && r.leg !== null);
  return { trades: done.length, normalAvgR: m(done, r => r.std), closeAllAtTp1AvgR: m(done, r => r.x1), closeAndReenterAvgR: m(done, r => r.x2),
    normalTotalR: +done.reduce((s, r) => s + r.std, 0).toFixed(1), closeAllTotalR: +done.reduce((s, r) => s + r.x1, 0).toFixed(1), reenterTotalR: +done.reduce((s, r) => s + r.x2, 0).toFixed(1),
    reentries: legs.length, reentryLegWinRate: legs.length ? +(legs.filter(r => r.leg > 0).length / legs.length * 100).toFixed(1) + '%' : 'n/a', reentryLegAvgR: m(legs, r => r.leg) };
}
const stopRuleText = () => STOP_MOVE === 0 ? 'stop unchanged: TP1 then stop = -0.33R' : STOP_MOVE === 1 ? 'stop to entry after TP1, to TP1 after TP2: TP1 then stop = +0.33R' : 'stop to entry after TP1: TP1 then stop = +0.33R';
// REAL MONEY R (Dec 24): 1R = the money the size was made for. sizeR = that stop distance; t.risk = distance of the real stop, wider after a swing or CRT stop.
const unitOf = (t) => t.sizeR > 0 && t.sizeR < t.risk ? t.sizeR : t.risk;                 // price distance that is worth 1R
const stopX = (t) => t.risk / unitOf(t);                                                 // a full stop costs this many R
const tpOfRisk = (t) => t.crtStop && t.crtStop.from ? Math.abs(t.entry - t.crtStop.from) / t.risk : 1; // the CRT move leaves the targets at the old stop's 1R/2R/3R
const tpX = (t) => stopX(t) * tpOfRisk(t);                                               // TP1 pays this many R
const evR = (t, e) => e.r * (/^TP/.test(e.type) ? tpX(t) : stopX(t));                     // an event's r (counted from the stop or the target) in real R
function tradeRs(t) { // gross R under each scoring rule; null while the trade is still running
  if (!isFinal(t)) return null;
  if (t.status === 'TS') { const e = t.events.find(x => x.type === 'TS'); const r = e ? evR(t, e) : 0; return { rs: r, rh: r, rb: r }; } // time stop closes the whole position
  const lastE = t.events[t.events.length - 1];
  if (t.status === 'SL' && lastE && lastE.tsp) { const r = evR(t, lastE); return { rs: r, rh: r, rb: r }; } // stop locked by the time-stop grace: counts its real R
  const b = bestTp(t), tp3 = t.status === 'TP3';
  const T = tpX(t), S = stopX(t), m = (t.tp3R || 3) * T; // TP3 distance in R (3 unless the measured-move target replaced it)
  if (t.tp1All) { // whole position out at TP1 = 1R. TP1 = TP2 = TP3 there, so the thirds formula below counted these wins as 2R (fixed Dec 22)
    const r = b > 0 ? T : t.status === 'SL' && lastE && typeof lastE.r === 'number' ? lastE.r * S : -S;
    return { rs: r, rh: r, rb: r };
  }
  if (t.w1 > 0 && t.w1 < 1) { // Dec 22 short split: w1 at TP1, the rest at TP3 or at the stop (entry after TP1)
    const sr0 = t.status === 'SL' && lastE && typeof lastE.r === 'number' ? lastE.r * S : null, w = t.w1;
    const r = tp3 ? w * T + (1 - w) * m : b === 0 ? (sr0 !== null ? sr0 : -S) : w * T + (1 - w) * (sr0 !== null ? sr0 : 0);
    return { rs: r, rh: r, rb: b > 0 ? (tp3 ? m : T) : -S };
  }
  // stopped: 1/3 booked at each TP reached, the rest closed at the stop's real R (same as slScale/slHold for the normal stop levels,
  // but also right when the stop sat at the +0.3R time-stop lock)
  const sr = t.status === 'SL' && lastE && typeof lastE.r === 'number' ? lastE.r * S : null;
  const rs = tp3 ? (3 * T + m) / 3 : sr !== null ? b * (b + 1) / 6 * T + (3 - b) / 3 * sr : slScale(b, t.side) * (b ? T : S);
  const rh = tp3 ? m : sr !== null ? sr : slHold(b, t.side) * (b ? T : S);
  return { rs, rh, rb: b > 0 ? (b === 3 ? m : b * T) : -S };
}
const tradeCost = (t) => FEE_PCT / (unitOf(t) / t.entry * 100);   // costs in R: a 0.5% stop makes 0.14% costs = 0.28R
const tradeR = (t) => { const r = tradeRs(t); return r ? r[R_KEY] - tradeCost(t) : null; }; // net R in the chosen mode, null until finished
const netR = (x) => x[R_KEY] - FEE_PCT / x.sp;                 // same, for a stored record
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const REALR = require('../lib/realr.js');
function scoreList(list) { // closed trades only, net of fees, in the chosen R mode
  const rows = list.map(t => ({ rs: tradeRs(t), net: tradeR(t) })).filter(x => x.net !== null);
  const n = rows.length, mean = (f) => n ? +(rows.reduce((a, x) => a + f(x), 0) / n).toFixed(2) : null;
  const w = rows.filter(x => x.net > 0).length, tot = rows.reduce((a, x) => a + x.net, 0);
  return { closed: n, wins: w, losses: n - w, winRate: n ? +(w / n * 100).toFixed(1) + '%' : 'n/a', totalR: +tot.toFixed(1), avgR: n ? +(tot / n).toFixed(2) : null,
    grossAvgR: mean(x => x.rs[R_KEY]), optimisticAvgR: mean(x => x.rs.rb), tp3: list.filter(t => t.status === 'TP3').length };
}
// Old rules (what the bot really does) against the new pattern rules replayed on the same candles. Trades are matched by coin + side + entry candle.
function compareRules(live, shadow) {
  const key = (t) => `${t.sym}|${t.side}|${t.idx}`, lm = new Map(live.map(t => [key(t), t])), sm = new Map(shadow.map(t => [key(t), t]));
  const netAvg = (list) => list.length ? +(list.reduce((a, t) => a + tradeR(t), 0) / list.length).toFixed(2) : null;
  const shape = (list) => list.length ? { trades: list.length, avgStopPct: +avg(list.map(t => t.risk / t.entry * 100)).toFixed(2), avgTp3R: +avg(list.map(t => t.tp3R || 3)).toFixed(2) } : { trades: 0 };
  const out = {};
  for (const side of ['LONG', 'SHORT', 'ALL']) {
    const pick = (t) => side === 'ALL' || t.side === side, L = live.filter(pick), S = shadow.filter(pick);
    const same = L.filter(t => isFinal(t) && sm.has(key(t)) && isFinal(sm.get(key(t))));
    out[side] = {
      oldRules: scoreList(L), newRules: scoreList(S),
      open: { oldRules: L.filter(t => !isFinal(t)).length, newRules: S.filter(t => !isFinal(t)).length },
      sameEntryCandles: { trades: same.length, oldAvgR: netAvg(same), newAvgR: netAvg(same.map(t => sm.get(key(t)))) },   // same entries, only stop/target differ
      removedByNewRules: scoreList(L.filter(t => !sm.has(key(t)))),                                                       // old trades the new rules refuse: avgR < 0 means they removed losers
      addedByNewRules: scoreList(S.filter(t => !lm.has(key(t)))),                                                         // trades only the new rules take (retests, trades the old cooldown blocked)
      shape: { oldRules: shape(L), newRules: shape(S) },
    };
  }
  const kinds = {}; shadow.forEach(t => { const k = (t.kind || 'SMA') + ' ' + t.side; (kinds[k] = kinds[k] || []).push(t); });
  out.newRulesByTrigger = Object.fromEntries(Object.entries(kinds).map(([k, l]) => [k, scoreList(l)]));
  out.note = 'Replay over the loaded candles, recomputed every scan, not saved. Trades overlap in time, so treat under ~100 closed trades per side as noise. removedByNewRules.avgR < 0 and sameEntryCandles.newAvgR > oldAvgR are the good signs.';
  return out;
}
const volBucket = (v) => v >= 5e8 ? 'huge' : v >= 1e8 ? 'large' : v >= 2e7 ? 'mid' : 'small';

async function logClosedTrades(finals, tick, iv) {
  const recs = finals.map(t => {
    const rs = tradeRs(t); if (!rs || !t.feat) return null;
    const last = t.events[t.events.length - 1];
    return { key: `${t.sym}:${iv}:${t.closeTime}`, legacy: `${t.sym}:${t.closeTime}`, t: t.closeTime, rec: { v: 2, iv, sym: t.sym, side: t.side, t: t.closeTime,
      rs: +rs.rs.toFixed(3), rh: +rs.rh.toFixed(3), rb: +rs.rb.toFixed(3), sp: +(unitOf(t) / t.entry * 100).toFixed(3), u: +(unitOf(t) / t.entry * 100).toFixed(3), stp: +(t.risk / t.entry * 100).toFixed(3), k: t.kind || 'SMA',
      vol: tick[t.sym] ? Math.round(tick[t.sym].vol) : 0, held: last ? last.time - t.closeTime : 0, f: t.feat, c24: t.ch24 ?? null, ...(Number.isFinite(t.dv) ? { dv: t.dv } : {}), ...(Number.isFinite(t.bwt) ? { bwt: t.bwt } : {}), ...(Number.isFinite(t.wv) ? { wv: t.wv } : {}), ...(t.ms === 0 || t.ms === 1 ? { ms: t.ms } : {}), ...(Array.isArray(t.mw) ? { mw: t.mw, mwW: STRUCT_WINDOWS } : {}), p: Array.isArray(t.pat) ? t.pat : [], ...(t.ss ? { ss: t.ss } : {}), ...(t.ep ? { ep: t.ep } : {}), ...(t.sp ? { spx: t.sp } : {}), ...(t.bw ? { bw: t.bw } : {}), ...(t.sx ? { sx: t.sx } : {}), ...(t.fo ? { fo: t.fo } : {}),
      xv: 1, ...(t.x1 ? { x1: t.x1.x1, x2: t.x1.x2 === null ? null : +t.x1.x2.toFixed(3), xr: t.x1.re ? 1 : 0 } : {}) } };
  }).filter(Boolean);
  if (!recs.length) return 0;
  // one command: which are already logged? (new key with the interval, or the old key without it = logged before intervals were tracked)
  const sc = (await redis([['ZMSCORE', 'tlz', ...recs.map(x => x.key), ...recs.map(x => x.legacy)]]))[0];
  const none = (v) => v === null || v === undefined;
  const fresh = recs.filter((x, i) => !Array.isArray(sc) || (none(sc[i]) && none(sc[recs.length + i])));
  let added = 0;
  for (let i = 0; i < fresh.length; i += 200) {
    const cmds = [], part = fresh.slice(i, i + 200);
    try { // shadow log: attach the model score saved when this setup was first scored live (r.m = { p, ev }); trades never scored live simply have none
      const sh = (await redis([['HMGET', 'tlsh', ...part.map(x => x.key)]]))[0] || [];
      part.forEach((x, j) => { if (sh[j]) { try { const m = JSON.parse(sh[j]); if (m && typeof m.ev === 'number') x.rec.m = { p: m.p, ev: m.ev }; } catch (e) {} } });
    } catch (e) {}
    part.forEach(x => { cmds.push(['HSET', 'tlh', x.key, JSON.stringify(x.rec)]); cmds.push(['ZADD', 'tlz', 'NX', x.t, x.key]); });
    added += (await redis(cmds)).filter((v, j) => j % 2 === 1 && v === 1).length;
  }
  return added;
}
async function loadTradeLog() {
  const [total, keys] = await redis([['ZCARD', 'tlz'], ['ZREVRANGE', 'tlz', 0, MAX_LOG - 1]]);
  const out = [];
  for (let i = 0; i < (keys || []).length; i += 500) {
    const vals = (await redis([['HMGET', 'tlh', ...keys.slice(i, i + 500)]]))[0] || [];
    vals.forEach(v => { try { if (v) { const r = JSON.parse(v); if (r.v === 2) out.push(REALR.fixLog(r, r.iv === '15m' ? 2.5 * (r.side === 'SHORT' && r.t >= WIDE_FROM ? WIDE_X : 1) : 2, r.iv === '15m' ? 0.9 * (r.side === 'SHORT' && r.t >= WIDE_FROM ? WIDE_X : 1) : 0.7)); } } catch (e) {} });
  }
  out.sort((a, b) => a.t - b.t);
  out.total = total || 0;
  return out;
}
async function pruneTradeLog() {
  const old = (await redis([['ZRANGEBYSCORE', 'tlz', '-inf', Date.now() - TL_TTL * 1000, 'LIMIT', 0, 500]]))[0] || [];
  if (!old.length) return 0;
  await redis([['HDEL', 'tlh', ...old], ['ZREM', 'tlz', ...old], ['HDEL', 'tlsh', ...old]]);
  return old.length;
}

// Each timeframe learns from its own trades once it has MIN_OWN of them. Until then it also uses the older untagged trades (logged before intervals were tracked).
const MIN_OWN = 60;
function forInterval(log, iv) {
  const own = log.filter(x => x.iv === iv);
  if (own.length >= MIN_OWN) return { list: own, mode: 'own', own: own.length };
  return { list: log.filter(x => !x.iv || x.iv === iv), mode: 'pooled (older untagged trades included)', own: own.length };
}
function breakdowns(log, iv) { // plain data for deciding on filters: result per timeframe, and per signal-volume ratio
  const ivs = [...new Set(log.map(x => x.iv || 'untagged'))].sort(), byInterval = {};
  ivs.forEach(v => { byInterval[v] = summarise(log.filter(x => (x.iv || 'untagged') === v)); });
  const edges = [[0, 1, '<1.0x'], [1, 1.2, '1.0-1.2x'], [1.2, 1.5, '1.2-1.5x'], [1.5, 2, '1.5-2x'], [2, 1e9, '2x+']], byVolRatio = {};
  const mine = iv ? log.filter(x => x.iv === iv) : log; // this timeframe only (15m and 30m never mix)
  edges.forEach(([a, b, n]) => { byVolRatio[n] = summarise(mine.filter(x => x.f && x.f[3] >= a && x.f[3] < b)); });
  return { byInterval, byVolRatio };
}
function summarise(list) {
  const n = list.length, rs = list.map(netR), wins = rs.filter(r => r > 0).length, tot = rs.reduce((a, b) => a + b, 0);
  return { trades: n, wins, winRate: n ? +(wins / n * 100).toFixed(1) : null, totalR: +tot.toFixed(1), avgR: n ? +(tot / n).toFixed(2) : null };
}
function clusterStats(list) { // mean net R with a cluster-robust standard error (trades in the same 4h window are not independent samples)
  const n = list.length;
  if (!n) return { trades: 0, buckets: 0, wins: 0, winRate: null, totalR: 0, avgR: null, se: null, upper: null };
  const rs = list.map(netR), mean = rs.reduce((a, b) => a + b, 0) / n, by = {};
  list.forEach((x, i) => { const b = Math.floor(x.t / BUCKET_MS); by[b] = (by[b] || 0) + rs[i] - mean; });
  const se = Math.sqrt(Object.values(by).reduce((a, v) => a + v * v, 0)) / n, wins = rs.filter(r => r > 0).length;
  return { trades: n, buckets: Object.keys(by).length, wins, winRate: +(wins / n * 100).toFixed(1), totalR: +(mean * n).toFixed(1),
    avgR: +mean.toFixed(2), se: +se.toFixed(2), upper: +(mean + Z_PAUSE * se).toFixed(2) };
}
const lastN = (list, n) => list.slice(Math.max(0, list.length - n)); // list is sorted oldest -> newest
function buildLearning(fullLog) {
  const log = PAUSE_SINCE ? fullLog.filter(x => x.t >= PAUSE_SINCE) : fullLog; // pauses use only trades from the current rules
  const sides = {}, blockSide = {}, blockCoin = {}, regimeOpen = {}, split = {};
  for (const s of ['LONG', 'SHORT']) { // pause only when the ROLLING average is negative AND still negative one standard error up, over enough separate market windows
    const c = sides[s] = clusterStats(lastN(log.filter(x => x.side === s), SIDE_WINDOW));
    if (c.trades >= MIN_SIDE_TRADES && c.buckets >= MIN_SIDE_BUCKETS && c.avgR < 0 && c.upper < 0 && (c.buckets >= FEW_BUCKETS || c.avgR + 2 * c.se < 0)) blockSide[s] = c;
    // same window, split by Bitcoin: feature 13 = BTC move over the look-back, signed so + means Bitcoin moved WITH this trade
    const win = lastN(log.filter(x => x.side === s), SIDE_WINDOW), moved = (x) => x.f && typeof x.f[13] === 'number' && x.f[13] >= BTC_UP_PCT;
    split[s] = { withBtc: clusterStats(win.filter(moved)), other: clusterStats(win.filter(x => !moved(x))) };
    const w = split[s].withBtc;
    if (BTC_SPLIT && blockSide[s] && w.trades >= REGIME_MIN_TRADES && w.buckets >= MIN_SIDE_BUCKETS && w.avgR >= REGIME_MIN_AVGR) regimeOpen[s] = w;
  }
  const bySym = {};
  log.forEach(x => (bySym[x.sym] = bySym[x.sym] || []).push(x));
  const coins = Object.entries(bySym).map(([sym, l]) => ({ sym, ...clusterStats(lastN(l, COIN_WINDOW)) }));
  coins.forEach(c => { if (c.trades >= MIN_COIN_TRADES && c.buckets >= MIN_COIN_BUCKETS && c.avgR < -0.25 && c.upper < 0) blockCoin[c.sym] = c; });
  const bucket = {};
  ['small', 'mid', 'large', 'huge'].forEach(b => { bucket[b] = summarise(log.filter(x => volBucket(x.vol) === b)); });
  return { sides, blockSide, blockCoin, coins, bucket, regimeOpen, split };
}

// ---- Model: L2 logistic regression on entry features -> P(net R > 0); expected R = P*avgWin - (1-P)*avgLoss ----
// Retrained from the log every scan (no stored weights). It starts in SHADOW mode (scores alerts, filters nothing) and only starts
// filtering after it passes a walk-forward test (3 expanding folds, 4h embargo) whose AUC lower bound, from a cluster bootstrap over 4h windows, is above 0.5.
const FEAT_NAMES = ['long', 'stop%', 'atr%', 'logVolRatio', 'cross', 'trend', 'slope', 'momentum', 'body', 'btcAlign', 'hourSin', 'hourCos', 'logVol24h', 'adx', 'adxSlope', 'btcRet', 'btcVol', 'mood'];
// mood (Dec 14) = Crypto Fear & Greed index on the trade's day, (value - 50) / 25. Looked up from the daily history by entry time, so OLD trades get it too.
let FNG_DAY = {}, FNG_AT = 0;
async function loadFng() { // whole daily history, refreshed at most every 6h per server instance
  if (Date.now() - FNG_AT < 6 * 3600000 && Object.keys(FNG_DAY).length) return;
  try { const r = await fetch('https://api.alternative.me/fng/?limit=0'); if (r.ok) { const j = await r.json(), m = {};
    (j.data || []).forEach(d => { m[Math.floor(+d.timestamp / 86400)] = +d.value; }); if (Object.keys(m).length) { FNG_DAY = m; FNG_AT = Date.now(); } } } catch (e) {}
}
function fngAt(t) { if (!t) return 50; const d = Math.floor(t / 86400000); for (let k = 0; k < 3; k++) if (FNG_DAY[d - k] !== undefined) return FNG_DAY[d - k]; return 50; } // today's value may not be out yet: fall back a day or two, then neutral
// btcRet = Bitcoin's move over the last few candles, signed so + means Bitcoin moved WITH the trade (a bounce against a short is negative);
// btcVol = Bitcoin volatility vs its recent average. Both are logged from now on; older trades have neither and count as neutral (0 and 1).
// LEAN model: the 7 features that flipped direction or sat near coin-flip between old and new trades are NOT trained on
// (dropped: atr%, cross, trend, slope, momentum, body, logVol24h). Diagnostics below still score all 15, so you can watch them.
// &feat=all trains on all 15 again, for comparison.
// Dec 14: adxSlope (flipped) and btcVol (dropped most after long/short) removed; mood added. 'long' is only used by the shared model (split models are one side each).
const FEAT_LEAN = ['long', 'stop%', 'logVolRatio', 'btcAlign', 'hourSin', 'hourCos', 'adx', 'btcRet', 'mood'];
let FEAT_USED = FEAT_LEAN;
const clip = (x, a, b) => Math.max(a, Math.min(b, x));
function toXAll(f, vol, t) { // f = raw entry features saved with the trade (see entryFeatures); vol = 24h USDT volume
  const hr = f[10] / 24 * 2 * Math.PI;
  return [f[0], clip(f[1], 0.3, 3), clip(f[2], 0.05, 3), Math.log(clip(f[3], 0.1, 10)), clip(f[4], 0, 5), clip(f[5], -10, 10), clip(f[6], -10, 10),
    clip(f[7], -15, 15), clip(f[8], -5, 5), f[9], Math.sin(hr), Math.cos(hr), Math.log10(clip(vol || 1, 1e5, 1e11)), clip(f[11] || 0, 0, 80) / 40, clip(f[12] || 0, -20, 20) / 10,
    clip(f[13] || 0, -4, 4), Math.log(clip(f[14] || 1, 0.3, 6)), (fngAt(t) - 50) / 25];
}
// Dec 19 CLUSTER MODEL (unsupervised, PAPER ONLY, owner's request; kept apart from the learning model and the reinforced model).
// k-means groups past setups by how they LOOK (all entry features, standardised), with no win/loss labels in the fitting.
// Only afterwards is each group's record read: a group with CM_MIN+ past trades and avg net R > 0 = TAKE, else AVOID (too few = NEW).
// Paper test = walk-forward on the trade log: each block of 100 trades is judged by groups fitted ONLY on the trades before it.
// Live: every alert and SKIPPED card gets a tag with its group and verdict. Nothing is filtered or traded on it. &cm=0 off, &cmk=<groups>.
let CM_ON = true, CM_K = 8; const CM_MIN = 20;
// Dec 19 (later) LIVE on 15m LONGS (owner's choice; walk-forward: TAKE longs +0.05R vs AVOID longs -0.25R over 776). Shorts stay paper (no edge in the fair test).
//   AVOID-group long -> skipped ("unsupervised model: AVOID group"), posted as a SKIPPED card.
//   TAKE-group long that the EV gate would skip -> sent and auto-traded anyway as an UNSUPERVISED entry (its own entries).
// Group numbers (C1..C8) are re-fitted every scan, so the rule follows the verdict, never a fixed number. &cmlive=0 / env CM_LIVE=0 off.
let CM_LIVE = false;
function cmRng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
function cmFit(rows, k) { // rows: { x: [...], r }  -> { mu, sd, C, stats }
  const d = rows[0].x.length, n = rows.length, mu = Array(d).fill(0), sd = Array(d).fill(0);
  rows.forEach(o => o.x.forEach((v, j) => { mu[j] += v / n; }));
  rows.forEach(o => o.x.forEach((v, j) => { sd[j] += (v - mu[j]) ** 2 / n; }));
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) > 1e-6 ? Math.sqrt(sd[j]) : 1; // a flat feature carries no information
  const Z = rows.map(o => o.x.map((v, j) => (v - mu[j]) / sd[j])), dist = (a, b) => { let t = 0; for (let j = 0; j < d; j++) t += (a[j] - b[j]) ** 2; return t; };
  const rnd = cmRng(12345 + n), C = [Z[Math.floor(rnd() * n)].slice()];
  while (C.length < k) { const D = Z.map(z => Math.min(...C.map(c => dist(z, c)))), tot = D.reduce((a, b) => a + b, 0); let u = rnd() * tot, i = 0; while (i < n - 1 && (u -= D[i]) > 0) i++; C.push(Z[i].slice()); } // k-means++
  let A = Array(n).fill(0);
  for (let it = 0; it < 20; it++) {
    let moved = 0;
    for (let i = 0; i < n; i++) { let b = 0, bd = Infinity; for (let c = 0; c < k; c++) { const v = dist(Z[i], C[c]); if (v < bd) { bd = v; b = c; } } if (A[i] !== b) { A[i] = b; moved++; } }
    for (let c = 0; c < k; c++) { const m = Z.filter((_, i) => A[i] === c); if (m.length) for (let j = 0; j < d; j++) C[c][j] = m.reduce((a, z) => a + z[j], 0) / m.length; }
    if (!moved && it) break;
  }
  const stats = C.map(() => ({ n: 0, w: 0, sum: 0 }));
  rows.forEach((o, i) => { const st = stats[A[i]]; st.n++; st.sum += o.r; if (o.r > 0) st.w++; }); // labels used ONLY here, after grouping
  const assign = (x) => { const z = x.map((v, j) => (v - mu[j]) / sd[j]); let b = 0, bd = Infinity; for (let c = 0; c < k; c++) { const v = dist(z, C[c]); if (v < bd) { bd = v; b = c; } } return b; };
  const verdict = (c) => { const st = stats[c]; return st.n < CM_MIN ? 'NEW' : st.sum / st.n > 0 ? 'TAKE' : 'AVOID'; };
  return { C, mu, sd, stats, assign, verdict };
}
function clusterModel(log, iv) { // log = raw trade log rows
  const rows = log.filter(r => r.iv === iv && Array.isArray(r.f) && r.f.length > 12 && typeof r.t === 'number').sort((a, b) => a.t - b.t).slice(-3000)
    .map(r => ({ x: toXAll(r.f, r.vol || 0, r.t), r: netR(r), side: r.side })).filter(o => o.x.every(v => Number.isFinite(v)) && Number.isFinite(o.r));
  if (rows.length < 300) return { pub: { on: true, trades: rows.length, note: 'cluster model: needs 300+ logged trades on this timeframe' }, tag: () => null };
  const pick = (a) => { const n = a.length, w = a.filter(o => o.r > 0).length, t = a.reduce((x, o) => x + o.r, 0); return { closed: n, winRate: n ? +(w / n * 100).toFixed(1) + '%' : 'n/a', avgR: n ? +(t / n).toFixed(3) : null, totalR: +t.toFixed(1) }; };
  const take = [], avoid = [], fresh = [], start = Math.max(300, rows.length - 1000);
  for (let s0 = start; s0 < rows.length; s0 += 100) { // walk-forward: fit on the past only
    const m = cmFit(rows.slice(0, s0), CM_K);
    rows.slice(s0, s0 + 100).forEach(o => { const v = m.verdict(m.assign(o.x)); (v === 'TAKE' ? take : v === 'AVOID' ? avoid : fresh).push(o); });
  }
  const m = cmFit(rows, CM_K), bySide = sd => ({ take: pick(take.filter(o => o.side === sd)), avoid: pick(avoid.filter(o => o.side === sd)) });
  const T = pick(take), A = pick(avoid);
  const groups = m.stats.map((st, c) => ({ group: 'C' + (c + 1), trades: st.n, winRate: st.n ? +(st.w / st.n * 100).toFixed(1) + '%' : 'n/a', avgR: st.n ? +(st.sum / st.n).toFixed(3) : null, verdict: m.verdict(c),
    longPct: +(m.C[c][0] * m.sd[0] + m.mu[0]).toFixed(2) * 100 | 0, traits: FEAT_NAMES.map((nm, j) => [nm, m.C[c][j]]).filter(([nm]) => nm !== 'long').sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3).map(([nm, z]) => `${nm} ${z > 0 ? 'high' : 'low'}`) }));
  const pub = { on: true, k: CM_K, trained: rows.length, paperTest: { source: 'trade log, walk-forward (blocks of 100, fitted on earlier trades only)', take: T, avoid: A, new: pick(fresh), edgeR: T.avgR !== null && A.avgR !== null ? +(T.avgR - A.avgR).toFixed(3) : null, LONG: bySide('LONG'), SHORT: bySide('SHORT') }, groups,
    note: 'unsupervised cluster model, paper only: groups setups by their entry features with no win/loss labels, then reads each group\'s record. TAKE = group with ' + CM_MIN + '+ past trades and avg net R > 0. edgeR = take avgR minus avoid avgR; it is worth using live only if edgeR stays clearly above 0 past ~300 judged trades. Alert cards carry its tag; nothing is filtered or traded on it.' };
  return { pub, tag: (f, vol, t) => { try { if (!Array.isArray(f)) return null; const x = toXAll(f, vol || 0, t); if (!x.every(v => Number.isFinite(v))) return null; const c = m.assign(x), st = m.stats[c]; return { group: 'C' + (c + 1), verdict: m.verdict(c), n: st.n, avgR: st.n ? +(st.sum / st.n).toFixed(2) : 0 }; } catch (e) { return null; } } };
}
function toX(f, vol, t) { const x = toXAll(f, vol, t); return FEAT_USED.map(n => x[FEAT_NAMES.indexOf(n)]); } // only the features the model trains on
function fitLogit(X, y, l2 = 0.05, wt = null) { // wt: optional per-row weights (recency)
  const n = X.length, d = X[0].length, mu = new Array(d).fill(0), sd = new Array(d).fill(0);
  X.forEach(r => r.forEach((v, j) => { mu[j] += v / n; }));
  X.forEach(r => r.forEach((v, j) => { sd[j] += (v - mu[j]) ** 2 / n; }));
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  const S = X.map(r => r.map((v, j) => (v - mu[j]) / sd[j]));
  const p0 = clip(y.reduce((a, b) => a + b, 0) / n, 0.05, 0.95), w = new Array(d).fill(0);
  let b = Math.log(p0 / (1 - p0));
  for (let ep = 0; ep < 400; ep++) {
    const gw = new Array(d).fill(0); let gb = 0, W = 0;
    for (let i = 0; i < n; i++) {
      let z = b; for (let j = 0; j < d; j++) z += w[j] * S[i][j];
      const wi = wt ? wt[i] : 1, e = (1 / (1 + Math.exp(-z)) - y[i]) * wi; W += wi;
      gb += e; for (let j = 0; j < d; j++) gw[j] += e * S[i][j];
    }
    b -= 0.3 * gb / W; for (let j = 0; j < d; j++) w[j] -= 0.3 * (gw[j] / W + l2 * w[j]);
  }
  return { w, b, predict(x) { let z = b; for (let j = 0; j < d; j++) z += w[j] * (x[j] - mu[j]) / sd[j]; return 1 / (1 + Math.exp(-z)); } };
}
function auc(s, y) { // tie-aware Mann-Whitney AUC; also returns the Hanley-McNeil standard error
  const n = s.length, order = [...s.keys()].sort((a, b) => s[a] - s[b]), rank = new Array(n);
  for (let i = 0; i < n;) { let j = i; while (j + 1 < n && s[order[j + 1]] === s[order[i]]) j++; for (let k = i; k <= j; k++) rank[order[k]] = (i + j) / 2 + 1; i = j + 1; }
  let np = 0, sp = 0; y.forEach((v, i) => { if (v) { np++; sp += rank[i]; } });
  const nn = n - np; if (!np || !nn) return null;
  const A = (sp - np * (np + 1) / 2) / (np * nn), q1 = A / (2 - A), q2 = 2 * A * A / (1 + A);
  return { auc: A, se: Math.sqrt((A * (1 - A) + (np - 1) * (q1 - A * A) + (nn - 1) * (q2 - A * A)) / (np * nn)) };
}
// ---- Honest validation: walk-forward folds + cluster-bootstrap CI (trades in one 4h window share a market, so they are ONE sample) ----
function mulberry(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function clusterAuc(s, y, times, B = 300) { // AUC + 90% interval from resampling whole 4h buckets (fixed seed = repeatable)
  const a = auc(s, y); if (!a) return null;
  const groups = {}; times.forEach((t, i) => { const b = Math.floor(t / BUCKET_MS); (groups[b] = groups[b] || []).push(i); });
  const gs = Object.values(groups), rnd = mulberry(12345), vals = [];
  for (let b = 0; b < B; b++) {
    const ss = [], yy = [];
    for (let k = 0; k < gs.length; k++) { const g = gs[Math.floor(rnd() * gs.length)]; g.forEach(i => { ss.push(s[i]); yy.push(y[i]); }); }
    const r = auc(ss, yy); if (r) vals.push(r.auc);
  }
  if (gs.length < 5 || vals.length < B * 0.8) return { auc: a.auc, se: a.se, lo: null, hi: null, buckets: gs.length };
  vals.sort((p, q) => p - q);
  const m = avg(vals), se = Math.sqrt(avg(vals.map(v => (v - m) ** 2)));
  return { auc: a.auc, se, lo: vals[Math.floor(0.05 * vals.length)], hi: vals[Math.min(vals.length - 1, Math.floor(0.95 * vals.length))], buckets: gs.length };
}
const WF_CUTS = [0.5, 0.65, 0.8, 1];   // expanding window: train on everything before a fold, test on that fold (3 folds)
const r3 = (x) => x === null || x === undefined ? null : +x.toFixed(3);
function medianOf(a) { if (!a.length) return null; const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; }
function modelDiagnostics(recs, X, y, nTr) { // which feature / property differs between the older 70% and the newest 30% (spots a flipped pattern or censoring)
  const n = recs.length, tr = [...Array(nTr).keys()], va = Array.from({ length: n - nTr }, (_, i) => nTr + i);
  const features = FEAT_NAMES.map((name, j) => {
    const a = auc(tr.map(i => X[i][j]), tr.map(i => y[i])), b = auc(va.map(i => X[i][j]), va.map(i => y[i]));
    const aT = a ? a.auc : null, aV = b ? b.auc : null;
    return { name, aucOld: r3(aT), aucNew: r3(aV), flipped: aT !== null && aV !== null && (aT - 0.5) * (aV - 0.5) < 0 && Math.abs(aT - 0.5) > 0.03 && Math.abs(aV - 0.5) > 0.03 };
  });
  const part = (idx) => ({ n: idx.length, winRate: +(idx.reduce((p, i) => p + y[i], 0) / (idx.length || 1) * 100).toFixed(1), longPct: +(idx.filter(i => recs[i].f[0] === 1).length / (idx.length || 1) * 100).toFixed(0),
    medHeldH: (() => { const m = medianOf(idx.map(i => recs[i].held).filter(h => h > 0)); return m === null ? null : +(m / 3600000).toFixed(1); })(), avgVolRatio: +avg(idx.map(i => recs[i].f[3])).toFixed(2) });
  return { features, oldest70: part(tr), newest30: part(va), flippedFeatures: features.filter(f => f.flipped).map(f => f.name) };
}
const recW = (idx) => { if (!(HALF_LIFE > 0)) return null; const last = idx.length - 1; return idx.map((_, k) => Math.pow(0.5, (last - k) / HALF_LIFE)); }; // idx in time order: newest = 1
function buildModel(log) {
  const recs = log.filter(x => x.f).sort((p, q) => p.t - q.t), n = recs.length;
  const none = (reason) => ({ pub: { n, active: false, reason, minTrades: MODEL_MIN, minEV: MIN_EV }, predict: () => null });
  if (n < MODEL_MIN) return none(`collecting data: ${n}/${MODEL_MIN} trades`);
  const X = recs.map(x => toX(x.f, x.vol, x.t)), R = recs.map(netR), y = R.map(r => r > 0 ? 1 : 0), T = recs.map(x => x.t);
  if (y.every(v => v === y[0])) return none('every trade has the same outcome');
  const wl = (idx) => { const w = idx.filter(i => R[i] > 0).map(i => R[i]), l = idx.filter(i => R[i] <= 0).map(i => -R[i]); return { W: w.length ? avg(w) : 0, L: l.length ? avg(l) : 1 }; };
  // 1) walk-forward: every test fold is scored by a model trained ONLY on earlier trades, with a 4h embargo so overlapping trades cannot leak
  const folds = [], oos = [], oosEv = [], oosP = []; let prev = Math.floor(n * WF_CUTS[0]);
  for (let k = 1; k < WF_CUTS.length; k++) {
    const stop = Math.floor(n * WF_CUTS[k]), te = Array.from({ length: stop - prev }, (_, i) => prev + i), cut = T[prev] - BUCKET_MS;
    const tr = [...Array(prev).keys()].filter(i => T[i] < cut);
    if (tr.length >= 80 && te.length >= 20 && !tr.every(i => y[i] === y[tr[0]])) {
      const m = fitLogit(tr.map(i => X[i]), tr.map(i => y[i]), 0.05, recW(tr)), c = wl(tr), p = te.map(i => m.predict(X[i])), a = auc(p, te.map(i => y[i]));
      te.forEach((i, j) => { oos.push(i); oosP.push(p[j]); oosEv.push(p[j] * c.W - (1 - p[j]) * c.L); });
      folds.push({ nTrain: tr.length, nTest: te.length, auc: a ? r3(a.auc) : null });
    }
    prev = stop;
  }
  const ca = oos.length >= 20 ? clusterAuc(oosP, oos.map(i => y[i]), oos.map(i => T[i])) : null;
  const gated = oos.filter((i, k) => oosEv[k] >= MIN_EV);
  const valAll = oos.length ? avg(oos.map(i => R[i])) : 0, valGated = gated.length ? avg(gated.map(i => R[i])) : null;
  const lower = ca ? (ca.lo !== null ? ca.lo : ca.auc - 1.65 * ca.se) : null;
  const goodFolds = folds.filter(f => f.auc !== null && f.auc > 0.5).length;
  let reason = null;
  if (oos.length < 60) reason = `walk-forward test set too small (${oos.length} < 60)`;
  else if (lower === null || lower <= 0.5) reason = `walk-forward AUC ${ca ? ca.auc.toFixed(2) : 'n/a'} (90% cluster-bootstrap interval ${ca && ca.lo !== null ? ca.lo.toFixed(2) + '-' + ca.hi.toFixed(2) : 'n/a'}) is not above 0.5`;
  else if (goodFolds < Math.ceil(folds.length * 2 / 3)) reason = `edge not stable: only ${goodFolds}/${folds.length} walk-forward folds have AUC > 0.5`;
  else if (gated.length < 15) reason = `gate keeps only ${gated.length} out-of-sample trades (< 15)`;
  else if (!(valGated > valAll)) reason = 'out-of-sample, the gate did not beat taking every trade';
  // 2) the old single 70/30 split, kept for comparison, plus diagnostics on that same split
  const nTr = Math.floor(n * 0.7), tr1 = [...Array(nTr).keys()], va1 = Array.from({ length: n - nTr }, (_, i) => nTr + i);
  const m1 = fitLogit(tr1.map(i => X[i]), tr1.map(i => y[i]), 0.05, recW(tr1)), a1 = auc(va1.map(i => m1.predict(X[i])), va1.map(i => y[i]));
  const diag = modelDiagnostics(recs, recs.map(x => toXAll(x.f, x.vol, x.t)), y, nTr);
  const all = [...Array(n).keys()], m = fitLogit(X, y, 0.05, recW(all)), c = wl(all);
  const top = m.w.map((w, j) => ({ name: FEAT_USED[j], w: +w.toFixed(2) })).sort((p, q) => Math.abs(q.w) - Math.abs(p.w)).slice(0, 5);
  return {
    pub: { n, nTrain: nTr, nVal: oos.length, active: !reason, reason: reason || 'passed walk-forward test',
      auc: ca ? r3(ca.auc) : null, aucSe: ca ? r3(ca.se) : null, aucLo90: ca ? r3(ca.lo) : null, aucHi90: ca ? r3(ca.hi) : null, buckets: ca ? ca.buckets : 0, folds,
      singleSplit: a1 ? { auc: r3(a1.auc), seIndependentAssumption: r3(a1.se) } : null,
      valAvgAll: +valAll.toFixed(2), valAvgGated: valGated === null ? null : +valGated.toFixed(2), valGatedN: gated.length,
      winRate: +(y.reduce((p, q) => p + q, 0) / n * 100).toFixed(1), avgWin: +c.W.toFixed(2), avgLoss: +c.L.toFixed(2), minTrades: MODEL_MIN, minEV: MIN_EV, featuresUsed: FEAT_USED, halfLife: HALF_LIFE, topFeatures: top, diag },
    predict: (f, vol, t) => { const p = m.predict(toX(f, vol, t || Date.now())); return { p, ev: p * c.W - (1 - p) * c.L, active: !reason }; },
  };
}
function buildModels(log) { // Dec 14: one model per side (each passes or fails its own walk-forward test); &modelsplit=0 = the old shared model
  if (!MODEL_SPLIT) return buildModel(log);
  const keep = FEAT_USED; FEAT_USED = FEAT_USED.filter(n => n !== 'long');
  let L, S; try { L = buildModel(log.filter(x => x.side === 'LONG')); S = buildModel(log.filter(x => x.side === 'SHORT')); } finally { FEAT_USED = keep; }
  const on = [L, S].filter(m => m.pub.active), nn = L.pub.n + S.pub.n;
  const wAuc = [L.pub, S.pub].filter(p => typeof p.auc === 'number'), aucMix = wAuc.length ? r3(wAuc.reduce((a, p) => a + p.auc * p.n, 0) / wAuc.reduce((a, p) => a + p.n, 0)) : null;
  const best = on.length ? on.sort((a, b) => b.pub.auc - a.pub.auc)[0].pub : null;
  return {
    pub: { split: true, n: nn, active: on.length > 0, reason: `LONG: ${L.pub.reason} | SHORT: ${S.pub.reason}`, activeSides: [L, S].filter(m => m.pub.active).map(m => m === L ? 'LONG' : 'SHORT'),
      auc: aucMix, aucLo90: best ? best.aucLo90 : null, aucHi90: best ? best.aucHi90 : null, nTrain: best ? best.nTrain : null,
      valAvgAll: L.pub.valAvgAll !== undefined && S.pub.valAvgAll !== undefined ? +(((L.pub.valAvgAll * (L.pub.nVal || 0)) + (S.pub.valAvgAll * (S.pub.nVal || 0))) / Math.max(1, (L.pub.nVal || 0) + (S.pub.nVal || 0))).toFixed(2) : null,
      valAvgGated: null, minTrades: MODEL_MIN, minEV: MIN_EV, halfLife: HALF_LIFE, LONG: L.pub, SHORT: S.pub,
      note: 'separate LONG and SHORT models (Dec 14). Each side filters only once ITS walk-forward test passes. auc = trade-weighted mix of the two sides. &modelsplit=0 = one shared model, &halflife=0 = no recency weighting.' },
    predict: (f, vol, t) => (f && f[0] === 1 ? L : S).predict(f, vol, t),
  };
}
function shadowStats(log, iv) { // live shadow log: trades whose entry-time model score was saved (r.m), split by what the gate WOULD have done at the current minev
  const rs = log.filter(r => r.iv === iv && r.m && typeof r.m.ev === 'number');
  const grp = (a) => {
    if (!a.length) return { trades: 0 };
    const rr = a.map(netR), w = rr.filter(v => v > 0).length;
    return { trades: a.length, wins: w, winRate: +(w / a.length * 100).toFixed(1), totalR: +rr.reduce((p, v) => p + v, 0).toFixed(1), avgR: +avg(rr).toFixed(2) };
  };
  const pass = rs.filter(r => r.m.ev >= MIN_EV), skip = rs.filter(r => r.m.ev < MIN_EV);
  const out = { scored: rs.length, minEV: MIN_EV, wouldPass: grp(pass), wouldSkip: grp(skip), ready: pass.length >= 30 && skip.length >= 30 };
  if (pass.length >= 10 && skip.length >= 10) out.gateEdgeR = +(avg(pass.map(netR)) - avg(skip.map(netR))).toFixed(2); // avg R of kept minus avg R of skipped
  return out;
}
async function snapshotModel(pub, learning, iv) { // per timeframe (lm:tick:<iv>, lm:hist:<iv>), so 15m and 30m progress never mix // at most one snapshot per 6h, so the history shows whether learning is really improving
  if ((await redis([['SET', 'lm:tick:' + iv, '1', 'NX', 'EX', 6 * 3600]]))[0] !== 'OK') return false;
  const snap = { t: Date.now(), n: pub.n, active: pub.active, auc: pub.auc, valAll: pub.valAvgAll, valGated: pub.valAvgGated,
    longR: learning.sides.LONG.avgR, shortR: learning.sides.SHORT.avgR, paused: Object.keys(learning.blockSide).length + Object.keys(learning.blockCoin).length };
  await redis([['LPUSH', 'lm:hist:' + iv, JSON.stringify(snap)], ['LTRIM', 'lm:hist:' + iv, 0, 199]]);
  return true;
}
async function loadModelHistory(iv) {
  return ((await redis([['LRANGE', 'lm:hist:' + iv, 0, 19]]))[0] || []).map(s => { try { return JSON.parse(s); } catch (e) { return null; } }).filter(Boolean);
}
function learnLine(learning, modelObj) { // short block under the daily report
  if (!learning) return '';
  const p = modelObj && modelObj.pub, s = learning.sides;
  const paused = [...Object.keys(learning.blockSide), ...Object.keys(learning.blockCoin).map(c => c.replace('USDT', ''))];
  const rr = (x) => typeof x === 'number' ? sgn(x) + 'R' : 'n/a'; // avgR is null when a side has no trades yet
  return `\n\n🧠 <b>Model ${p && p.active ? 'ON' : 'shadow'}</b> · ${p ? p.n : 0} trades${p && p.auc ? ' · AUC ' + p.auc : ''}\nLONG ${rr(s.LONG.avgR)} · SHORT ${rr(s.SHORT.avgR)} avg${paused.length ? '\n⏸ Paused: ' + paused.join(', ') : ''}`;
}

// Entry features saved with every trade (raw; toX() transforms them, so the transform can change without invalidating the log).
// [long?, stop %, ATR %, volume vs 20-candle avg, SMA20 cross strength (ATR), distance above SMA50 in trade direction (ATR),
//  SMA20 slope over 5 candles (ATR), 12-candle momentum (ATR), signal candle body (ATR), BTC trend aligned (1/-1/0), UTC hour]
function entryFeatures(s, i, o, c, v, ct, btc, sym, dm, btcMom) {
  const dir = s.side === 'LONG' ? 1 : -1, a = s.atr, s20 = sma(c, 20, i), s50 = sma(c, 50, i), s20b = sma(c, 20, i - 5);
  const av = v.slice(i - 20, i).reduce((x, y) => x + y, 0) / 20;
  const bs = btc && sym !== 'BTCUSDT' ? btc.dirAt(ct[i]) : null;
  const bm = btcMom && sym !== 'BTCUSDT' ? btcMom.stateAt(ct[i]) : null;
  return [dir === 1 ? 1 : 0, s.risk / s.entry * 100, a / s.entry * 100, av > 0 ? v[i] / av : 1, Math.abs(c[i] - s20) / a, dir * (c[i] - s50) / a,
    dir * (s20 - s20b) / a, dir * (c[i] - c[i - 12]) / a, dir * (c[i] - o[i]) / a, bs ? (bs === s.side ? 1 : -1) : 0, new Date(ct[i]).getUTCHours(),
    dm && dm.adx[i] !== null ? dm.adx[i] : 0, dm && dm.adx[i] !== null && dm.adx[i - 3] !== null ? dm.adx[i] - dm.adx[i - 3] : 0,
    bm ? dir * bm.ret : 0, bm && bm.volX !== null ? bm.volX : 1].map(x => +(+x).toFixed(3));
}

const INTERVAL_MIN = { '5m': 5, '15m': 15, '30m': 30, '1h': 60, '2h': 120, '4h': 240 };
const CONCURRENCY = 20;          // parallel kline requests
const TIME_BUDGET_MS = +process.env.SCAN_BUDGET_MS || 40000; // env only for scripts/backtest.js    // stop fetching new pairs after this, so the function never times out
const SEND_GAP_MS = 1000;        // Telegram allows ~1 msg/sec to one chat
const AUTO_FIRST_MS = 15000;      // Dec 14: entry alerts wait at most this long for the auto-trade orders to go in first
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Dec 14 (on-the-close scans): keep only candles whose close time has really passed. The old code always dropped the LAST row as
// "still forming", which is wrong when the scan runs at :00/:15/:30/:45 and Binance has not opened the next candle yet: it would
// drop the candle that just closed and trade one candle late. Rows with closeTime (index 6) in the future are the forming candle.
const closedOnly = (raw) => { const t = Date.now(); return raw.filter(x => +x[6] < t); };
const formingOf = (raw) => { const t = Date.now(), f = raw.length ? raw[raw.length - 1] : null; return f && +f[6] >= t ? f : null; };
const CLOSE_SETTLE_MS = 2500;    // wait at least this long after a candle close before reading it (Binance finishing the last trades)
async function getJSON(url) {
  const r = await mdFetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

const sma = (a, p, end) => a.slice(end - p + 1, end + 1).reduce((x, y) => x + y, 0) / p;
function atr(h, l, c, p = 14) {
  const tr = [];
  for (let i = 1; i < c.length; i++) tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
  let a = tr.slice(0, p).reduce((x, y) => x + y, 0) / p;
  for (let i = p; i < tr.length; i++) a = (a * (p - 1) + tr[i]) / p;
  return a;
}
// ADX + DI (Wilder smoothing, same as ATR). Arrays aligned to candle index; null until warmed up.
function adxSeries(h, l, c, p = 14) {
  const n = c.length;
  const adx = new Array(n).fill(null), pdi = new Array(n).fill(null), mdi = new Array(n).fill(null);
  if (n < p * 2 + 1) return { adx, pdi, mdi };
  const tr = [0], pdm = [0], mdm = [0];
  for (let i = 1; i < n; i++) {
    const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
    pdm.push(up > dn && up > 0 ? up : 0);
    mdm.push(dn > up && dn > 0 ? dn : 0);
    tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
  }
  let sTr = 0, sP = 0, sM = 0;
  for (let i = 1; i <= p; i++) { sTr += tr[i]; sP += pdm[i]; sM += mdm[i]; }
  const dx = [];
  for (let i = p; i < n; i++) {
    if (i > p) { sTr = sTr - sTr / p + tr[i]; sP = sP - sP / p + pdm[i]; sM = sM - sM / p + mdm[i]; }
    const pd = sTr ? 100 * sP / sTr : 0, md = sTr ? 100 * sM / sTr : 0;
    pdi[i] = pd; mdi[i] = md;
    dx[i] = pd + md ? 100 * Math.abs(pd - md) / (pd + md) : 0;
  }
  let a = 0;
  for (let i = p; i < p * 2; i++) a += dx[i];
  a /= p;
  adx[p * 2 - 1] = a;
  for (let i = p * 2; i < n; i++) { a = (a * (p - 1) + dx[i]) / p; adx[i] = a; }
  return { adx, pdi, mdi };
}
const fmt = (x) => x >= 100 ? x.toFixed(2) : x >= 1 ? x.toFixed(4) : x.toPrecision(5);
const sgn = (x, d = 2) => (x >= 0 ? '+' : '') + x.toFixed(d);
const fmtVol = (v) => v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(0) + 'K' : String(Math.round(v));
function dur(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return [d ? d + 'd' : '', h ? h + 'h' : '', mm ? mm + 'm' : ''].filter(Boolean).join(' ') || '0m';
}

// ---------------------------------------------------------------- strategy
// ---- pattern rules, both sides (a short is the mirror image of a long). Used by the SMA20, DI and retest triggers.
function breakGate(side, h, l, c, i) { // null = passes, otherwise the reason it was filtered
  const from = Math.max(0, i - BREAKOUT_LOOKBACK);
  if (side === 'LONG') {
    if (c[i] <= Math.max(...h.slice(from, i))) return { side: null, filtered: `LONG no breakout (close not above the ${BREAKOUT_LOOKBACK}-candle high)` };
    if (!(c[i] > c[i - 1])) return { side: null, filtered: 'LONG breakout candle is not green' };
  } else {
    if (c[i] >= Math.min(...l.slice(from, i))) return { side: null, filtered: `SHORT no breakdown (close not below the ${BREAKOUT_LOOKBACK}-candle low)` };
    if (!(c[i] < c[i - 1])) return { side: null, filtered: 'SHORT breakdown candle is not red' };
  }
  return null;
}
// level = the broken ceiling (LONG) / floor (SHORT), rangeOther = the opposite edge of the range, stopRef = the extreme that proves the break wrong
function buildLevels(side, h, l, c, i, a, kind, level, rangeOther, stopRef) {
  const R = NR[side], dir = side === 'LONG' ? 1 : -1, entry = c[i];
  const X = wxK(side, kind), minPct = MIN_STOP_PCT * X, maxPct = MAX_STOP_PCT * X; let risk = STOP_ATR * X * a, pstop = false;
  if (R.pstop && Number.isFinite(stopRef)) {
    const r = dir * (entry - stopRef) + PSTOP_BUF_ATR * a;  // LONG: entry - (low - buffer); SHORT: (high + buffer) - entry
    if (r > 0) { risk = r; pstop = true; }
  }
  let pwide = false; // Dec 19: a pattern stop is never tighter than PSTOP_MIN_ATR x ATR (see the setting)
  if (pstop && PSTOP_MIN_ATR > 0 && risk < PSTOP_MIN_ATR * X * a) { risk = PSTOP_MIN_ATR * X * a; pwide = true; }
  if (minPct > 0 && risk / entry * 100 < minPct) risk = entry * minPct / 100; // stop floor still applies
  if (maxPct > 0 && risk / entry * 100 > maxPct) // stop cap still applies: a far swing extreme means the trade is skipped
    return { side: null, filtered: `${side} ${pstop ? 'pattern ' : ''}stop too wide (${(risk / entry * 100).toFixed(1)}% away, max ${+maxPct.toFixed(2)}%)`, wide: true, risk };
  let tp3R = 3, mmR = null;
  if (Number.isFinite(level) && Number.isFinite(rangeOther) && dir * (level - rangeOther) > 0) {
    const target = level + dir * Math.abs(level - rangeOther); mmR = dir * (target - entry) / risk; // measured move: range height projected beyond the broken level
    if (R.mm) { // Dec 20: mmR is worked out even with the rule off, so blockedShadow can paper-test it
      if (mmR < MM_MIN_R) return { side: null, filtered: `${side} measured-move target too small (${mmR.toFixed(1)}R, need ${MM_MIN_R}R)`, mmFail: true, risk };
      tp3R = Math.min(mmR, MM_MAX_R);
    }
  }
  return {
    side, entry, risk, atr: a, ...(X > 1 ? { wst: X } : {}), ...(kind ? { kind } : {}), ...(kind === 'RETEST' ? { lvl: level } : {}), ...(pstop ? { pstop: true } : {}), ...(pwide ? { pwide: true } : {}), tp3R, mmR,
    zoneLo: entry * 0.998, zoneHi: entry * 1.002,
    stop: entry - dir * risk,
    tp1: entry + dir * risk, tp2: entry + dir * risk * 2, tp3: entry + dir * risk * tp3R,
  };
}
function levelsFromBreak(side, h, l, c, i, a, kind) { // level and range come from the BREAKOUT_LOOKBACK candles before the signal candle
  const from = Math.max(0, i - BREAKOUT_LOOKBACK), sf = Math.max(0, i - PSTOP_BARS + 1);
  const hi = Math.max(...h.slice(from, i)), lo = Math.min(...l.slice(from, i));
  return side === 'LONG' ? buildLevels(side, h, l, c, i, a, kind, hi, lo, Math.min(...l.slice(sf, i + 1)))
                         : buildLevels(side, h, l, c, i, a, kind, lo, hi, Math.max(...h.slice(sf, i + 1)));
}
// Retest trigger. LONG: a candle closed above the N-candle high (the break), the break held, price dipped back to that level and this green candle bounces above it.
// SHORT: the mirror image (break below the N-candle low, held, price rallied back to the level and this red candle fails under it).
function retestSignalAt(side, h, l, c, o, i, aPre) { // aPre (Dec 20): ATR14 at i if the caller already has it (same Wilder ATR), saves CPU
  const N = BREAKOUT_LOOKBACK, long = side === 'LONG';
  if (!NR[side].retest || (!long && !retestNow) || i < N + RETEST_WINDOW + 2) return null;
  const a = aPre > 0 ? aPre : atr(h.slice(0, i + 1), l.slice(0, i + 1), c.slice(0, i + 1));
  for (let j = i - RETEST_WINDOW; j <= i - 1; j++) {
    const level = long ? Math.max(...h.slice(j - N, j)) : Math.min(...l.slice(j - N, j));
    if (long ? !(c[j] > level) : !(c[j] < level)) continue;          // j is the breakout / breakdown candle
    let held = true;
    for (let k = j + 1; k < i; k++) if (long ? c[k] < level : c[k] > level) { held = false; break; }
    if (!held) continue;                                             // price closed back through the level: the break failed
    const touched = long ? l[i] <= level + RETEST_TOL_ATR * a : h[i] >= level - RETEST_TOL_ATR * a;
    if (touched && (long ? c[i] > level && c[i] > o[i] : c[i] < level && c[i] < o[i])) { // came back to the level, it held, bounce / rejection candle
      const other = long ? Math.min(...l.slice(j - N, j)) : Math.max(...h.slice(j - N, j));
      return buildLevels(side, h, l, c, i, a, 'RETEST', level, other, long ? Math.min(l[i], level) : Math.max(h[i], level));
    }
  }
  return null;
}

// ---- SWING STOP (live from Dec 14, after MEMEUSDT 30m short: right direction, but the 2x ATR stop sat right on the recent highs and got taken).
// The stop goes past the highest high (SHORT) / lowest low (LONG) of the last SW_BARS candles plus SW_BUF_ATR x ATR, never tighter than the ATR stop.
// Position size stays what the old ATR stop gives (owner, Dec 14: no smaller positions), so a wider stop loses more than $1 if hit
// (stop % / ATR stop %, e.g. $1.60). Signals carry sizeR = that ATR stop distance; the card and auto-trade size on it. Auto-trade lowers leverage so liquidation stays past the stop. Still capped by MAX_STOP_PCT (too wide = no trade).
// Same settings as the swing variant in sweepShadow. &swingstop=0 (or env SWING_STOP=0) turns it off.
let SWING_STOP = process.env.SWING_STOP !== '0';
function swingRisk(side, h, l, i, a, entry, risk) {
  if (!SWING_STOP || !(a > 0)) return risk;
  let ext = side === 'LONG' ? Infinity : -Infinity;
  for (let k = Math.max(0, i - SW_BARS + 1); k <= i; k++) ext = side === 'LONG' ? Math.min(ext, l[k]) : Math.max(ext, h[k]);
  const r = side === 'LONG' ? entry - (ext - SW_BUF_ATR * a) : (ext + SW_BUF_ATR * a) - entry;
  return r > risk ? r : risk;
}
function signalAt(h, l, c, i, useTrend, v, volX) {
  if (i < 50) return null;
  const smaNow = sma(c, 20, i), smaPrev = sma(c, 20, i - 1);
  let side = null;
  if (c[i - 1] <= smaPrev && c[i] > smaNow) side = 'LONG';
  if (c[i - 1] >= smaPrev && c[i] < smaNow) side = 'SHORT';
  if (!side) return null;
  if (useTrend) {
    const s50 = sma(c, 50, i);
    if ((side === 'LONG' && c[i] < s50) || (side === 'SHORT' && c[i] > s50))
      return { side: null, filtered: `${side} against SMA50 trend` };
  }
  if (v && volX > 0) { // volume confirmation: signal candle volume must beat the previous 20-candle average
    const avg = v.slice(i - 20, i).reduce((x, y) => x + y, 0) / 20;
    if (avg > 0 && v[i] < avg * volX) return { side: null, filtered: `${side} on weak volume (${(v[i] / avg).toFixed(1)}x avg, need ${volX}x)` };
  }
  if (NR[side].brk && i > BREAKOUT_LOOKBACK) { const g = breakGate(side, h, l, c, i); if (g) return g; } // break rule: a cross in the middle of a range is not a break
  const a = atr(h.slice(0, i + 1), l.slice(0, i + 1), c.slice(0, i + 1));
  if ((NR[side].pstop || NR[side].mm) && i > BREAKOUT_LOOKBACK) return levelsFromBreak(side, h, l, c, i, a, null);
  const dir = side === 'LONG' ? 1 : -1, entry = c[i];
  const X = wx(side), minPct = MIN_STOP_PCT * X, maxPct = MAX_STOP_PCT * X;
  let risk = swingRisk(side, h, l, i, a, entry, STOP_ATR * X * a);
  const sizeR = Math.max(STOP_ATR * X * a, minPct > 0 ? entry * minPct / 100 : 0); // position size comes from the ATR stop (owner, Dec 14: do not shrink the position)
  if (minPct > 0 && risk / entry * 100 < minPct) risk = entry * minPct / 100; // stop floor: keeps stop and TPs a sane distance apart on dead-quiet coins
  if (maxPct > 0 && risk / entry * 100 > maxPct) // stop cap: a stop this far away is too wide for a 15m setup
    return { side: null, filtered: `${side} stop too wide (${(risk / entry * 100).toFixed(1)}% away, max ${+maxPct.toFixed(2)}%)` };
  return {
    side, entry, risk, atr: a, ...(X > 1 ? { wst: X } : {}), ...(sizeR < risk * 0.999 ? { sizeR } : {}),
    zoneLo: entry * 0.998, zoneHi: entry * 1.002,
    stop: entry - dir * risk,
    tp1: entry + dir * risk, tp2: entry + dir * risk * 2, tp3: entry + dir * risk * 3,
  };
}

// Higher-timeframe trend: HTF close vs HTF SMA50, using only HTF candles already CLOSED before the signal (no look-ahead).
// strict (pair filter): LONG = close above SMA50 and SMA50 not falling, SHORT = close below SMA50 and SMA50 not rising, otherwise 'FLAT' (blocks both sides).
// Not strict (Bitcoin long filter): plain close vs SMA50, unchanged.
function buildHtf(raw, label, strict = false) {
  const k = closedOnly(raw);
  if (k.length < 55) return null;
  const c = k.map(x => +x[4]), ct = k.map(x => x[6]);
  const dirs = c.map((_, i) => {
    if (i < 49) return null;
    const s50 = sma(c, 50, i), up = c[i] >= s50;
    if (!strict) return up ? 'LONG' : 'SHORT';
    if (i < 52) return null;
    const slope = s50 - sma(c, 50, i - 3);
    if (up && slope >= 0) return NR.LONG.htf && slope < s50 * HTF_MIN_SLOPE_PCT / 100 ? 'FLAT' : 'LONG';   // flat HTF trend is not a trend for longs (when the rule is on)
    if (!up && slope <= 0) return NR.SHORT.htf && -slope < s50 * HTF_MIN_SLOPE_PCT / 100 ? 'FLAT' : 'SHORT'; // ...nor for shorts
    return 'FLAT';
  });
  return { label: label.toUpperCase(), dirAt(t) {
    let lo = 0, hi = ct.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (ct[m] < t) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans >= 0 ? dirs[ans] : null;
  } };
}

// BTC short-term state on the scan interval: sudden bounce / green candle (hurts shorts) and volatility spike (whipsaw, hurts both sides).
// All lookups use only candles that CLOSED before the given time, so it is safe for the replay inside analyse().
function buildBtcMom(raw) {
  const k = closedOnly(raw);
  if (k.length < 70) return null;
  const o = k.map(x => +x[1]), h = k.map(x => +x[2]), l = k.map(x => +x[3]), c = k.map(x => +x[4]), ct = k.map(x => x[6]);
  const P = 14, a = new Array(c.length).fill(null);                       // rolling Wilder ATR series (the shared atr() helper returns one number only)
  const tr = c.map((_, i) => i === 0 ? h[0] - l[0] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
  let run = tr.slice(1, P + 1).reduce((x, y) => x + y, 0) / P; a[P] = run;
  for (let i = P + 1; i < c.length; i++) { run = (run * (P - 1) + tr[i]) / P; a[i] = run; }
  const atrPct = c.map((_, i) => (a[i] !== null && c[i] > 0) ? a[i] / c[i] * 100 : null);
  const pos = new Map(ct.map((t, j) => [t, j]));
  const idxAt = (t) => { let lo = 0, hi = ct.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (ct[m] <= t) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
  return {
    stateAt(t) {
      const i = idxAt(t);
      if (i < P + BTC_BOUNCE_BARS + 1 || a[i] === null) return null;
      const ret = (c[i] - c[i - BTC_BOUNCE_BARS]) / c[i - BTC_BOUNCE_BARS] * 100;   // % move over the look-back
      const bodyAtr = (c[i] - o[i]) / a[i];                                          // > 0 = green candle, size in ATRs
      let avg = 0, cnt = 0;
      for (let j = Math.max(P, i - 50); j < i; j++) if (atrPct[j] !== null) { avg += atrPct[j]; cnt++; }
      const volX = cnt ? atrPct[i] / (avg / cnt) : null;
      return { ret: +ret.toFixed(3), bodyAtr: +bodyAtr.toFixed(2), volX: volX === null ? null : +volX.toFixed(2) };
    },
    // BTC weight for the open-trades limit: beta of `step`-candle moves (log) over the last `bars` candles up to i. null = not enough candles.
    weight(cct, cc, i, bars, step) {
      let m = 0, sx = 0, sy = 0, sxx = 0, sxy = 0; if (i < bars) return null;
      for (let j = i - bars + 1; j <= i; j++) { const b1 = pos.get(cct[j]), b0 = j >= step ? pos.get(cct[j - step]) : undefined; if (b1 === undefined || b0 === undefined || !(cc[j - step] > 0) || !(c[b0] > 0)) continue; const x = Math.log(c[b1] / c[b0]), y = Math.log(cc[j] / cc[j - step]); m++; sx += x; sy += y; sxx += x * x; sxy += x * y; }
      const v = m ? sxx / m - (sx / m) ** 2 : 0; return m >= bars * 0.9 && v > 0 ? (sxy / m - sx * sy / (m * m)) / v : null;
    },
    // How closely a coin follows BTC at candle i of the coin's own series: correlation + beta of candle returns (matched by close time)
    // over the last `bars` candles, BTC's % move over the last `btcBars` candles and the coin's own move over the same candles.
    follow(cct, cc, i, bars, btcBars) {
      const bi = pos.get(cct[i]);
      if (bi === undefined || i < bars + 1 || bi < btcBars) return null;
      const xs = [], ys = [];
      for (let j = i - bars + 1; j <= i; j++) {
        const b1 = pos.get(cct[j]), b0 = pos.get(cct[j - 1]);
        if (b1 === undefined || b0 === undefined || !(cc[j - 1] > 0) || !(c[b0] > 0)) continue;
        xs.push(c[b1] / c[b0] - 1); ys.push(cc[j] / cc[j - 1] - 1);
      }
      if (xs.length < bars * 0.8) return null;
      const m = xs.length, mx = xs.reduce((a, v) => a + v, 0) / m, my = ys.reduce((a, v) => a + v, 0) / m;
      let sxy = 0, sxx = 0, syy = 0;
      for (let k = 0; k < m; k++) { const dx = xs[k] - mx, dy = ys[k] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
      if (!(sxx > 0) || !(syy > 0)) return null;
      const bu = (c[bi] / c[bi - btcBars] - 1) * 100, cu = i >= btcBars ? (cc[i] / cc[i - btcBars] - 1) * 100 : null;
      return { corr: +(sxy / Math.sqrt(sxx * syy)).toFixed(2), beta: +(sxy / sxx).toFixed(2), bu: +bu.toFixed(2), cu: cu === null ? null : +cu.toFixed(2) };
    }
  };
}

// Data integrity gate: the scanner only ever trades on candles that pass these checks, so a bad API response can never become a signal.
// Rejects non-numeric / non-positive prices, impossible OHLC (high < low, close outside the range), negative volume and out-of-order times.
// A missing candle (gap) would silently distort SMA20/SMA50/ATR, so the series is cut to the LAST gap-free run instead of bridging the gap.
function cleanKlines(k, barMs) {
  if (!Array.isArray(k)) return { rows: [], reason: 'not an array' };
  for (let i = 0; i < k.length; i++) {
    const x = k[i];
    if (!Array.isArray(x) || x.length < 7) return { rows: [], reason: 'malformed candle' };
    const o = +x[1], h = +x[2], l = +x[3], c = +x[4], v = +x[5];
    if (![o, h, l, c, v].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || c <= 0 || v < 0) return { rows: [], reason: 'non-finite or non-positive value' };
    if (h < l || h < Math.max(o, c) || l > Math.min(o, c)) return { rows: [], reason: 'impossible OHLC' };
    if (i > 0 && !(x[6] > k[i - 1][6])) return { rows: [], reason: 'candle times out of order' };
  }
  let start = 0, gaps = 0;
  if (barMs) for (let i = 1; i < k.length; i++) if (Math.abs((k[i][6] - k[i - 1][6]) - barMs) > barMs * 0.01) { start = i; gaps++; }
  return { rows: k.slice(start), gaps, reason: null };
}

// Replays all candles: finds every signal, then walks forward to see which target / stop was hit first.
function diSignalAt(h, l, c, i, dm, useTrend) {
  if (i < 50 || dm.adx[i] === null || dm.pdi[i - 1] === null) return null;
  let side = null;
  if (dm.pdi[i - 1] <= dm.mdi[i - 1] && dm.pdi[i] > dm.mdi[i]) side = 'LONG';
  if (dm.pdi[i - 1] >= dm.mdi[i - 1] && dm.pdi[i] < dm.mdi[i]) side = 'SHORT';
  if (!side) return null;
  if (dm.adx[i] < DI_ADX_MIN) return { side: null, filtered: `${side} DI cross in weak trend (ADX ${dm.adx[i].toFixed(0)})` };
  if (dm.adx[i - 3] !== null && dm.adx[i] <= dm.adx[i - 3]) return { side: null, filtered: `${side} DI cross with falling ADX` };
  if (useTrend) {
    const s50 = sma(c, 50, i);
    if ((side === 'LONG' && c[i] < s50) || (side === 'SHORT' && c[i] > s50)) return { side: null, filtered: `${side} DI cross against SMA50 trend` };
  }
  if (NR[side].brk && i > BREAKOUT_LOOKBACK) { const g = breakGate(side, h, l, c, i); if (g) return g; } // break rule: a cross in the middle of a range is not a break
  const a = atr(h.slice(0, i + 1), l.slice(0, i + 1), c.slice(0, i + 1));
  if ((NR[side].pstop || NR[side].mm) && i > BREAKOUT_LOOKBACK) return levelsFromBreak(side, h, l, c, i, a, 'DI');
  const dir = side === 'LONG' ? 1 : -1, entry = c[i];
  const X = wx(side), minPct = MIN_STOP_PCT * X, maxPct = MAX_STOP_PCT * X;
  let risk = swingRisk(side, h, l, i, a, entry, STOP_ATR * X * a);
  const sizeR = Math.max(STOP_ATR * X * a, minPct > 0 ? entry * minPct / 100 : 0);
  if (minPct > 0 && risk / entry * 100 < minPct) risk = entry * minPct / 100;
  if (maxPct > 0 && risk / entry * 100 > maxPct) return { side: null, filtered: `${side} DI stop too wide (${(risk / entry * 100).toFixed(1)}% away, max ${+maxPct.toFixed(2)}%)` };
  return {
    side, entry, risk, atr: a, ...(X > 1 ? { wst: X } : {}), kind: 'DI', ...(sizeR < risk * 0.999 ? { sizeR } : {}),
    zoneLo: entry * 0.998, zoneHi: entry * 1.002,
    stop: entry - dir * risk,
    tp1: entry + dir * risk, tp2: entry + dir * risk * 2, tp3: entry + dir * risk * 3,
  };
}

// ---- PATTERN SHADOW (from the chart-pattern cheat sheet). Tags each trade with the patterns present at its entry candle; changes nothing.
// The /api/scan JSON then compares trades WITH a pattern against trades WITHOUT it (patternShadow), one pattern at a time.
//   double  : LONG double bottom / SHORT double top. Two swing lows (highs) within 0.6 ATR of each other, 5+ candles apart, inside the last 40
//             candles, and price closed through the neckline (the extreme between them) within the last 5 candles.
//   flag    : LONG bull flag / SHORT bear flag. A pole of 3+ ATR in 8 candles or less, then 3-12 candles of pause that give back at most
//             half the pole, and the entry candle closes beyond the pause.
function patternsAt(side, h, l, c, i, op) {
  if (i < 60) return [];
  const long = side === 'LONG', out = [];
  let a = 0; for (let k = i - 13; k <= i; k++) a += h[k] - l[k]; a /= 14; if (!(a > 0)) return out;
  // double bottom / top
  const piv = [];
  for (let k = i - 3; k >= i - 40 && k >= 3; k--) {
    let isP = true;
    for (let d = 1; d <= 3 && isP; d++) isP = long ? (l[k] <= l[k - d] && l[k] <= l[k + d]) : (h[k] >= h[k - d] && h[k] >= h[k + d]);
    if (isP) piv.push(k);
  }
  dbl: for (let x = 0; x < piv.length; x++) for (let y = x + 1; y < piv.length; y++) {
    const k2 = piv[x], k1 = piv[y]; if (k2 - k1 < 5) continue;
    const p1 = long ? l[k1] : h[k1], p2 = long ? l[k2] : h[k2];
    if (Math.abs(p1 - p2) > 0.6 * a) continue;
    let neck = long ? -Infinity : Infinity; for (let k = k1 + 1; k < k2; k++) neck = long ? Math.max(neck, h[k]) : Math.min(neck, l[k]);
    if (Math.abs(neck - p1) < 1.5 * a) continue; // too shallow to be a real pattern
    for (let k = Math.max(k2 + 1, i - 4); k <= i; k++) if (long ? c[k] > neck && c[k - 1] <= neck : c[k] < neck && c[k - 1] >= neck) { out.push('double'); break dbl; }
  }
  // bull / bear flag
  flag: for (let fl = 3; fl <= 12; fl++) {
    const pe = i - fl; if (pe < 10) break;                 // pole ends at candle pe, pause runs pe+1 .. i-1
    let fHi = -Infinity, fLo = Infinity; for (let k = pe + 1; k < i; k++) { fHi = Math.max(fHi, h[k]); fLo = Math.min(fLo, l[k]); }
    for (let pl = 2; pl <= 8; pl++) {
      const ps = pe - pl, pole = long ? c[pe] - c[ps] : c[ps] - c[pe];
      if (pole < 3 * a) continue;
      const giveBack = long ? c[pe] - fLo : fHi - c[pe];
      if (giveBack > pole * 0.5) continue;
      if (long ? c[i] > fHi : c[i] < fLo) { out.push('flag'); break flag; }
    }
  }
  // ---- more cheat-sheet patterns (Dec 9), shadow only. Swing points are 3-candle pivots that finished at least 3 candles ago.
  const pivH = [], pivL = [];
  for (let k = i - 60; k <= i - 3; k++) {
    if (k < 3) continue;
    let ph = true, pl = true;
    for (let d = 1; d <= 3; d++) { if (!(h[k] >= h[k - d] && h[k] >= h[k + d])) ph = false; if (!(l[k] <= l[k - d] && l[k] <= l[k + d])) pl = false; }
    if (ph) pivH.push(k); if (pl) pivL.push(k);
  }
  const crossedUp = (lvl) => { for (let k = i - 4; k <= i; k++) if (c[k] > lvl && c[k - 1] <= lvl) return true; return false; };
  const crossedDn = (lvl) => { for (let k = i - 4; k <= i; k++) if (c[k] < lvl && c[k - 1] >= lvl) return true; return false; };
  // hs : LONG inverse head and shoulders / SHORT head and shoulders. Three swing lows (highs), the middle one at least 1 ATR beyond
  //      both shoulders, shoulders within 0.8 ATR of each other, and price closed through the neckline (the higher/lower of the two
  //      peaks between them) within the last 5 candles.
  {
    const P = long ? pivL : pivH, v = (k) => long ? l[k] : h[k];
    hs: for (let x = P.length - 1; x >= 2; x--) for (let y = x - 1; y >= 1; y--) for (let z = y - 1; z >= 0; z--) {
      const s1 = P[z], hd = P[y], s2 = P[x];
      if (hd - s1 < 3 || s2 - hd < 3) continue;
      const deeper = long ? Math.min(v(s1) - v(hd), v(s2) - v(hd)) : Math.min(v(hd) - v(s1), v(hd) - v(s2));
      if (!(deeper >= a) || Math.abs(v(s1) - v(s2)) > 0.8 * a) continue;
      let n1 = long ? -Infinity : Infinity, n2 = n1;
      for (let k = s1 + 1; k < hd; k++) n1 = long ? Math.max(n1, h[k]) : Math.min(n1, l[k]);
      for (let k = hd + 1; k < s2; k++) n2 = long ? Math.max(n2, h[k]) : Math.min(n2, l[k]);
      const neck = long ? Math.max(n1, n2) : Math.min(n1, n2);
      if (long ? crossedUp(neck) : crossedDn(neck)) { out.push('hs'); break hs; }
    }
  }
  // triangle / wedge: lines through the first and last swing high (upper) and swing low (lower) of the last 40 candles (2+ of each),
  //      converging, and the entry candle is the first close through the line in the trade's direction.
  //      triangle: upper line flat or falling AND lower line flat or rising (sym / ascending / descending).
  //      wedge   : both lines slope the same way and converge; LONG only from a FALLING wedge broken upward, SHORT only from a RISING wedge broken down.
  {
    const H = pivH.filter(k => k >= i - 40), L = pivL.filter(k => k >= i - 40);
    if (H.length >= 2 && L.length >= 2) {
      const hA = H[0], hB = H[H.length - 1], lA = L[0], lB = L[L.length - 1];
      const su = (h[hB] - h[hA]) / (hB - hA), sl = (l[lB] - l[lA]) / (lB - lA);
      const up = (k) => h[hA] + su * (k - hA), lo = (k) => l[lA] + sl * (k - lA);
      const flat = 0.05 * a; // slope per candle treated as flat
      const conv = su < sl && up(i) > lo(i);
      const brk = long ? (c[i] > up(i) && c[i - 1] <= up(i - 1)) : (c[i] < lo(i) && c[i - 1] >= lo(i - 1));
      if (conv && brk) {
        if (su <= flat && sl >= -flat) out.push('triangle');
        else if (long && su < 0 && sl < 0) out.push('wedge');
        else if (!long && su > 0 && sl > 0) out.push('wedge');
      }
    }
  }
  // pennant: like the flag (pole of 3+ ATR in 8 candles or less, then a 4-12 candle pause giving back at most half the pole), but the
  //      pause narrows: its second half has a lower high AND a higher low than its first half. Entry candle closes beyond the pause.
  pen: for (let fl = 4; fl <= 12; fl++) {
    const pe = i - fl; if (pe < 10) break;
    const mid = pe + 1 + Math.floor((fl - 1) / 2);
    let h1 = -Infinity, l1 = Infinity, h2 = -Infinity, l2 = Infinity;
    for (let k = pe + 1; k < i; k++) { if (k < mid) { h1 = Math.max(h1, h[k]); l1 = Math.min(l1, l[k]); } else { h2 = Math.max(h2, h[k]); l2 = Math.min(l2, l[k]); } }
    if (!(h2 < h1 && l2 > l1)) continue;
    const fHi = Math.max(h1, h2), fLo = Math.min(l1, l2);
    for (let pl = 2; pl <= 8; pl++) {
      const ps = pe - pl, pole = long ? c[pe] - c[ps] : c[ps] - c[pe];
      if (pole < 3 * a) continue;
      if ((long ? c[pe] - fLo : fHi - c[pe]) > pole * 0.5) continue;
      if (long ? c[i] > fHi : c[i] < fLo) { out.push('pennant'); break pen; }
    }
  }
  // cup: LONG cup and handle / SHORT inverted cup. A rim (swing high) 20-60 candles back, a dip of 2+ ATR below it, a second rim within
  //      0.7 ATR of the first, then a 3-12 candle handle that gives back at most 40% of the cup depth, and the entry closes above both rims.
  {
    const R = long ? pivH : pivL, v = (k) => long ? h[k] : l[k];
    cup: for (let x = 0; x < R.length; x++) {
      const r1 = R[x]; if (i - r1 < 20) break;
      for (let y = R.length - 1; y > x; y--) {
        const r2 = R[y]; if (r2 - r1 < 12 || i - r2 < 3 || i - r2 > 12) continue;
        if (Math.abs(v(r1) - v(r2)) > 0.7 * a) continue;
        let bot = long ? Infinity : -Infinity; for (let k = r1 + 1; k < r2; k++) bot = long ? Math.min(bot, l[k]) : Math.max(bot, h[k]);
        const depth = long ? Math.min(v(r1), v(r2)) - bot : bot - Math.max(v(r1), v(r2));
        if (!(depth >= 2 * a)) continue;
        let hx = long ? Infinity : -Infinity; for (let k = r2 + 1; k < i; k++) hx = long ? Math.min(hx, l[k]) : Math.max(hx, h[k]);
        const give = long ? Math.max(v(r1), v(r2)) - hx : hx - Math.min(v(r1), v(r2));
        if (!(give > 0) || give > 0.4 * depth) continue;
        const rim = long ? Math.max(v(r1), v(r2)) : Math.min(v(r1), v(r2));
        if (long ? c[i] > rim : c[i] < rim) { out.push('cup'); break cup; }
      }
    }
  }
  // candlestick signals on the entry candle or the one before it (confirmation only, not triggers):
  //   pin    : LONG hammer (lower wick 2x+ the body, upper wick no bigger than the body) / SHORT shooting star (mirror)
  //   engulf : LONG bullish engulfing (red candle, then a green one whose body covers it) / SHORT bearish engulfing
  //   star   : LONG morning star (big red 0.6+ ATR body, small 2nd body under 30% of it, green 3rd closing past the 1st body's midpoint) / SHORT evening star
  if (op) {
    const body = (k) => Math.abs(c[k] - op[k]), top = (k) => Math.max(c[k], op[k]), btm = (k) => Math.min(c[k], op[k]);
    const green = (k) => c[k] > op[k], red = (k) => c[k] < op[k];
    for (const k of [i, i - 1]) {
      const b = body(k), lw = btm(k) - l[k], uw = h[k] - top(k);
      if (b > 0 && (long ? (lw >= 2 * b && uw <= b) : (uw >= 2 * b && lw <= b))) { out.push('pin'); break; }
    }
    for (const k of [i, i - 1]) {
      if (long ? (red(k - 1) && green(k) && c[k] >= op[k - 1] && op[k] <= c[k - 1]) : (green(k - 1) && red(k) && c[k] <= op[k - 1] && op[k] >= c[k - 1])) { out.push('engulf'); break; }
    }
    for (const k of [i, i - 1]) {
      const k1 = k - 2, k2 = k - 1, b1 = body(k1);
      if (!(b1 >= 0.6 * a) || body(k2) > 0.3 * b1) continue;
      const midp = (op[k1] + c[k1]) / 2;
      if (long ? (red(k1) && green(k) && c[k] > midp) : (green(k1) && red(k) && c[k] < midp)) { out.push('star'); break; }
    }
  }
  // ---- second batch from the cheat-sheet PDF (Dec 9), shadow only.
  // triple : LONG triple bottom / SHORT triple top. Three swing lows (highs) within 0.6 ATR of each other, 4+ candles apart, and a close
  //          through the neckline (the highest high / lowest low between them) within the last 5 candles.
  {
    const P = long ? pivL : pivH, v = (k) => long ? l[k] : h[k];
    tri: for (let x = P.length - 1; x >= 2; x--) for (let y = x - 1; y >= 1; y--) for (let z = y - 1; z >= 0; z--) {
      const k1 = P[z], k2 = P[y], k3 = P[x];
      if (k2 - k1 < 4 || k3 - k2 < 4) continue;
      const vs = [v(k1), v(k2), v(k3)]; if (Math.max(...vs) - Math.min(...vs) > 0.6 * a) continue;
      let neck = long ? -Infinity : Infinity; for (let k = k1 + 1; k < k3; k++) neck = long ? Math.max(neck, h[k]) : Math.min(neck, l[k]);
      if (Math.abs(neck - vs[0]) < 1.5 * a) continue;
      if (long ? crossedUp(neck) : crossedDn(neck)) { out.push('triple'); break tri; }
    }
  }
  // rectangle: the 15-40 candles before the entry stayed inside a flat box (2+ swing highs within 0.5 ATR of the box top, 2+ swing lows
  //          within 0.5 ATR of the bottom, box 1.5-6 ATR tall), and the entry candle is the first close out of it in the trade's direction.
  rect: for (let w = 15; w <= 40; w += 5) {
    let top = -Infinity, bot = Infinity; for (let k = i - w; k < i; k++) { top = Math.max(top, h[k]); bot = Math.min(bot, l[k]); }
    const ht = top - bot; if (ht < 1.5 * a || ht > 6 * a) continue;
    const tops = pivH.filter(k => k >= i - w && top - h[k] <= 0.5 * a).length, bots = pivL.filter(k => k >= i - w && l[k] - bot <= 0.5 * a).length;
    if (tops < 2 || bots < 2) continue;
    if (long ? (c[i] > top && c[i - 1] <= top) : (c[i] < bot && c[i - 1] >= bot)) { out.push('rectangle'); break rect; }
  }
  if (op) {
    const body = (k) => Math.abs(c[k] - op[k]), rng = (k) => h[k] - l[k];
    const green = (k) => c[k] > op[k], red = (k) => c[k] < op[k];
    // tweezer : LONG tweezer bottom (red then green, lows within 0.1 ATR) / SHORT tweezer top (green then red, highs within 0.1 ATR); entry candle or the one before
    for (const k of [i, i - 1]) if (long ? (red(k - 1) && green(k) && Math.abs(l[k] - l[k - 1]) <= 0.1 * a) : (green(k - 1) && red(k) && Math.abs(h[k] - h[k - 1]) <= 0.1 * a)) { out.push('tweezer'); break; }
    // soldiers: LONG three white soldiers / SHORT three black crows. Three same-colour candles ending at the entry candle, each body 0.5+ ATR,
    //          each closing beyond the last and in the outer third of its own range.
    {
      let okS = true;
      for (const k of [i - 2, i - 1, i]) {
        if (!(long ? green(k) : red(k)) || body(k) < 0.5 * a || !(rng(k) > 0)) { okS = false; break; }
        if (long ? (h[k] - c[k]) > rng(k) / 3 : (c[k] - l[k]) > rng(k) / 3) { okS = false; break; }
      }
      if (okS && (long ? c[i] > c[i - 1] && c[i - 1] > c[i - 2] : c[i] < c[i - 1] && c[i - 1] < c[i - 2])) out.push('soldiers');
    }
    // marubozu: entry candle is a full-body candle in the trade's direction (body 1+ ATR and 90%+ of its range)
    if (rng(i) > 0 && body(i) >= a && body(i) >= 0.9 * rng(i) && (long ? green(i) : red(i))) out.push('marubozu');
    // inside3 : LONG three inside up (big red, a green inside its body, then a close above the red's open) / SHORT three inside down
    for (const k of [i, i - 1]) {
      const m = k - 2, n1 = k - 1; if (!(body(m) >= 0.6 * a)) continue;
      const inside = Math.max(c[n1], op[n1]) <= Math.max(c[m], op[m]) && Math.min(c[n1], op[n1]) >= Math.min(c[m], op[m]);
      if (long ? (red(m) && green(n1) && inside && c[k] > op[m]) : (green(m) && red(n1) && inside && c[k] < op[m])) { out.push('inside3'); break; }
    }
    // doji   : LONG dragonfly doji / SHORT gravestone doji on the entry candle or the one before (body under 10% of the range, the long wick
    //          on the side the trade comes from is 70%+ of the range)
    for (const k of [i, i - 1]) {
      const r0 = rng(k); if (!(r0 > 0.5 * a) || body(k) > 0.1 * r0) continue;
      const lw = Math.min(c[k], op[k]) - l[k], uw = h[k] - Math.max(c[k], op[k]);
      if (long ? lw >= 0.7 * r0 : uw >= 0.7 * r0) { out.push('doji'); break; }
    }
  }
  return out;
}
// ---- CRT SHADOW (Candle Range Theory, Dec 11). Tags a trade 'crt1h' / 'crt4h' when a higher-timeframe candle range backs it.
// Higher-timeframe candles are built from this scan's own candles (so replayed trades get the tag too). For a SHORT (LONG mirrored):
//   live : the forming HTF candle has poked above the previous HTF candle's high and price is back below that high (sweep + reclaim)
//   done : the last finished HTF candle swept above the one before it and CLOSED back inside its range
// and in both cases price has not yet reached the far end of that range (the CRT target), so the trade still points at it.
// Shadow only: nothing is filtered, CRT never triggers or blocks an alert. Compared WITH vs WITHOUT in patternShadow like the patterns.
const CRT_TFS = { crt1h: 3600000, crt4h: 14400000 };
function crtAt(side, h, l, c, ct, i, barMs, H) {
  if (!barMs || H <= barMs || !ct) return false;
  const per = Math.round(H / barMs), bucket = (k) => Math.floor((ct[k] + 1 - barMs) / H), cur = bucket(i);
  const box = (b) => { let hi = -Infinity, lo = Infinity, cl = null, n = 0, last = -1;
    for (let k = i; k >= 0 && bucket(k) >= b; k--) if (bucket(k) === b) { hi = Math.max(hi, h[k]); lo = Math.min(lo, l[k]); n++; if (k > last) { last = k; cl = c[k]; } }
    return { hi, lo, cl, n }; };
  const C = box(cur), B = box(cur - 1), A = box(cur - 2);
  if (B.n < per || C.n < 1) return false;
  const long = side === 'LONG';
  const live = long ? (C.lo < B.lo && c[i] > B.lo && c[i] < B.hi) : (C.hi > B.hi && c[i] < B.hi && c[i] > B.lo);
  if (live) return true;
  if (A.n < per) return false;
  return long ? (B.lo < A.lo && B.cl > A.lo && B.cl < A.hi && C.hi < A.hi && c[i] < A.hi)
              : (B.hi > A.hi && B.cl < A.hi && B.cl > A.lo && C.lo > A.lo && c[i] > A.lo);
}
// Dec 22 PAPER (owner: "yeah, track them"): a LONG after a 4h CRT sweep AGAINST it (the 4h high was swept, price back below it) and none in its favour.
// 80-day backtest: 311 such longs -40.3R, minus in all 3 parts, not beyond luck. Tag and log only (crtAgainstLong in the scan JSON), nothing is blocked.
const CRT_AG_SINCE = Date.UTC(2026, 11, 22, 8, 30);
function crtAgainst(side, h, l, c, ct, i, barMs) { try { return side === 'LONG' && crtAt('SHORT', h, l, c, ct, i, barMs, CRT_TFS.crt4h) && !crtAt('LONG', h, l, c, ct, i, barMs, CRT_TFS.crt4h); } catch (e) { return false; } }
function crtAgReport(rows) { // rows: { t, r, a }
  const st = (l) => { const s = l.reduce((x, y) => x + y.r, 0); return { closed: l.length, winRate: l.length ? Math.round(l.filter(x => x.r > 0).length / l.length * 100) + '%' : 'n/a', totalR: +s.toFixed(1), avgR: l.length ? +(s / l.length).toFixed(3) : null }; };
  const two = (l) => ({ against: st(l.filter(x => x.a)), otherLongs: st(l.filter(x => !x.a)) });
  return { note: 'paper only, nothing blocked. against = longs after a 4h CRT sweep against them; judge past ~100', sinceDec22: two(rows.filter(x => x.t >= CRT_AG_SINCE)), daysBefore: two(rows.filter(x => x.t < CRT_AG_SINCE)) };
}
// Dec 22 PAPER (owner: yes): a 15m LONG that closes less than NEAR50 ATR above SMA50. Tag and log only (near50Long in the scan JSON), nothing is blocked.
// 80-day tests: top 40 coins Oct-Dec 112 tr -26.5R, 40 other coins 116 tr -17.2R, but the 80 days before (Jul-Oct) 130 tr +11.9R. So it may only
// hold in a fearful market: the report is also split by the Fear and Greed value of the entry day (25 or less = extreme fear).
const NEAR50 = 1.5, NEAR50_SINCE = Date.UTC(2026, 11, 22, 18, 15);
const isNear50 = (side, f, barMs) => side === 'LONG' && barMs === 900000 && Array.isArray(f) && Number.isFinite(f[5]) && f[5] < NEAR50;
function near50Report(recs, moodAt) { // recs = trade log records of 15m
  const L = recs.filter(r => r.side === 'LONG' && Array.isArray(r.f) && Number.isFinite(r.f[5]) && Number.isFinite(netR(r)));
  const st = (l) => { const s = l.reduce((x, r) => x + netR(r), 0); return { closed: l.length, winRate: l.length ? Math.round(l.filter(r => netR(r) > 0).length / l.length * 100) + '%' : 'n/a', totalR: +s.toFixed(1), avgR: l.length ? +(s / l.length).toFixed(3) : null }; };
  const two = (l) => ({ near: st(l.filter(r => r.f[5] < NEAR50)), otherLongs: st(l.filter(r => r.f[5] >= NEAR50)) }), fear = (r) => moodAt(r.t) <= 25;
  return { note: 'paper only, nothing blocked. near = 15m longs under ' + NEAR50 + ' ATR above SMA50; judge sinceDec22 past ~100 near longs. netR after fees',
    sinceDec22: two(L.filter(r => r.t >= NEAR50_SINCE)), daysBefore: two(L.filter(r => r.t < NEAR50_SINCE)), extremeFear: two(L.filter(fear)), otherMoods: two(L.filter(r => !fear(r))) };
}
// Dec 22 PAPER (owner: yes): only trade coins with over $30M volume a day (15m, both sides). Tag and log only (vol30 in the scan JSON), nothing is blocked.
// COIN PICK backtest, 80 coins, live limits: Oct-Dec +28.4R -> +59.0R (fall 21R -> 15R), Jul-Oct -24.9R -> -21.1R (fall 54R -> 35R), about a third fewer trades.
// Volume = average $ per day over the candles before the entry (up to 5 days, at least 1 day), so it never looks ahead. dv is kept in the trade log.
// LIVE since Dec 22 23:55 Nairobi (owner: yes, after COMBO: 320 days +88.9R against +17.9R, better in all 4 stretches, beats 98% of random picks): 15m AUTO-TRADES
// skip coins under $30M. Alerts, results and the trade log still include them. They get only the slots the big coins leave (capVol), so they never block a
// traded coin. &vol30=0 / env VOL30_LIVE=0 = trade them again.
// 15m LONGS AT HALF STAKE (Dec 22, owner): auto-trade risks half on them. RISK test: same total (+87R against +89R), worst fall at 1% risk 25% instead of 38%.
// Comes on top of the reinforced and double-bottom stake. &lstake=1 / env LONG_STAKE=1 = full stake again.
let LONG_STAKE = 1; const lhFor = (x) => x.side === 'LONG' && LONG_STAKE < 1 ? LONG_STAKE : 1, stakeOf = (x) => (x.rl ? x.rl.stake : 1) * (x.lh || 1);
const SLOTS_FROM = require('../lib/slotspaper.js').SINCE;
const VOL30 = 3e7, VOL30_SINCE = Date.UTC(2026, 11, 22, 19, 0), VOL30_FROM = Date.UTC(2026, 11, 22, 20, 55); let VOL30_LIVE = false;
const noAuto = (t) => VOL30_LIVE && !!t.lowVol && t.closeTime >= VOL30_FROM; // earlier small-coin trades were really traded, so they still count
function capVol(alerts, openT, weightOf, cap, maxN) {
  if (!alerts.some(noAuto) && !openT.some(noAuto)) return capAlerts(alerts, openT, weightOf, cap, maxN);
  const a = capAlerts(alerts.filter(x => !noAuto(x)), openT.filter(t => !noAuto(t)), weightOf, cap, maxN), b = capAlerts(alerts.filter(noAuto), [...openT, ...a.keep], weightOf, cap, maxN), k = new Set([...a.keep, ...b.keep]);
  return { keep: alerts.filter(x => k.has(x)), skipped: [...a.skipped, ...b.skipped] };
}
function dayVolAt(c, v, i, barMs) {
  const day = 86400000 / barMs, n = Math.min(i, 5 * day); if (!(n >= day)) return null;
  let s = 0; for (let k = i - n; k < i; k++) s += c[k] * v[k]; return Number.isFinite(s) ? Math.round(s / n * day) : null;
}
function vol30Report(recs) { // recs = trade log records of 15m
  const L = recs.filter(r => r.t >= VOL30_SINCE && Number.isFinite(r.dv) && Number.isFinite(netR(r))).sort((a, b) => a.t - b.t || b.dv - a.dv), big = L.filter(r => r.dv >= VOL30);
  const st = (l) => { const s = l.reduce((x, r) => x + netR(r), 0); return { closed: l.length, winRate: l.length ? Math.round(l.filter(r => netR(r) > 0).length / l.length * 100) + '%' : 'n/a', totalR: +s.toFixed(1), avgR: l.length ? +(s / l.length).toFixed(3) : null }; };
  const limited = (l) => { let open = []; const day = new Set(), took = []; for (const r of l) { open = open.filter(o => o.t + (o.held || 0) > r.t); if (open.filter(o => o.side === r.side).length >= 4) continue; open.push(r); const k = r.sym + Math.floor(r.t / 86400000); if (day.has(k)) continue; day.add(k); took.push(r); } return st(took); };
  const side = (sd) => ({ over30M: st(big.filter(r => r.side === sd)), under30M: st(L.filter(r => r.side === sd && r.dv < VOL30)) });
  return { note: 'since Dec 22 23:55 Nairobi coins under 30M are alerts only (no auto-trade). 15m trades since Dec 22 by average $ volume a day before the entry; judge past ~100 trades under 30M. withLimits = about 4 open per side, one trade per coin per day. netR after fees',
    over30M: st(big), under30M: st(L.filter(r => r.dv < VOL30)), LONG: side('LONG'), SHORT: side('SHORT'), withLimits: { allCoins: limited(L), only30M: limited(big) } };
}
function crtTags(side, h, l, c, ct, i, barMs) {
  const out = [];
  for (const [name, H] of Object.entries(CRT_TFS)) { try { if (crtAt(side, h, l, c, ct, i, barMs, H)) out.push(name); } catch (e) {} }
  return out;
}
// ---- 24H-CHANGE SHADOW: % move over the 24h before the entry candle (from the coin's own candles, so replayed trades get it too).
// Idea under test: longs on coins already dumping hard on the day (e.g. CRV -13%, QNT -8% on Dec 9) fight the bigger move.
// Shadow only: nothing is filtered. dumpShadow in the /api/scan JSON splits LONG trades at several cutoffs (and SHORTs on pumped coins, for reference).
// SHADOW ONLY (Dec 11): "safe-distance" moved stop vs the bot's exact moved stop, scored on the same trade (scale mode: 1/3 off at each TP, gross R).
//   exact: after TP1 stop -> entry, after TP2 stop -> TP1 (what the bot and the Binance stop-mover use)
//   safe : after TP1 stop -> below the lowest low between entry and the TP1 candle (above the highest high for shorts), minus SAFE_BUF_R x risk;
//          after TP2 the same below the swing between TP1 and TP2. Never tighter than the exact level, never looser than the stop it replaces.
// Trades diverge only after TP1, so only trades that reached TP1 and have finished are scored. Nothing in alerts, stops or scoring uses this.
let SAFE_BUF_R = 0.1; // &sbuf=<R>
function safeStopShadow(t, h, l, i, n) {
  const e1 = t.events.find(e => e.type === 'TP1' && !e.forming); if (!e1) return null;
  const long = t.side === 'LONG', R = t.risk, tps = [t.tp1, t.tp2, t.tp3], tpR = [1, 2, t.tp3R || 3].map(x => x * tpOfRisk(t));
  const run = (safe) => {
    const j1 = e1.idx; let tp = 0;
    tps.forEach((lv, m) => { if (long ? h[j1] >= lv : l[j1] <= lv) tp = Math.max(tp, m + 1); });
    let booked = 0; for (let m = 0; m < tp; m++) booked += tpR[m] / 3;
    if (tp >= 3) return booked;
    let stop = t.stop, last = j1;
    const move = (tpNow, from, to) => {
      const exact = smOf(t.side) === 1 && tpNow >= 2 ? t.tp1 : t.entry;
      let ns = exact;
      if (safe) { let ext = long ? Infinity : -Infinity; for (let k = from; k <= to; k++) ext = long ? Math.min(ext, l[k]) : Math.max(ext, h[k]); ns = long ? Math.min(exact, ext - SAFE_BUF_R * R) : Math.max(exact, ext + SAFE_BUF_R * R); }
      if (smOf(t.side) > 0 && (long ? ns > stop : ns < stop)) stop = ns;
    };
    move(tp, i + 1, j1);
    for (let j = j1 + 1; j <= n; j++) {
      if (long ? l[j] <= stop : h[j] >= stop) return booked + (3 - tp) / 3 * ((long ? stop - t.entry : t.entry - stop) / R);
      let reached = tp; tps.forEach((lv, m) => { if (long ? h[j] >= lv : l[j] <= lv) reached = Math.max(reached, m + 1); });
      if (reached > tp) { for (let m = tp; m < reached; m++) booked += tpR[m] / 3; tp = reached; if (tp >= 3) return booked; move(tp, last, j); last = j; }
    }
    return null; // still open
  };
  const ex = run(false), sf = run(true);
  return ex === null || sf === null ? null : { ex: +ex.toFixed(3), sf: +sf.toFixed(3) };
}
// SHADOW ONLY (Dec 11): "early partial" — close 1/4 at +EP_R (default 0.5R), the other 3/4 in equal parts at TP1/TP2/TP3,
// vs today's plan (1/3 at each TP). Same stop rule for both (entry after TP1, TP1 after TP2), same plain time stop (no TP1 and
// no grace after tsOf(t.side) candles: exit at that close). Gross R, before fees (the early close adds one small exit fee).
let EP_R = 0.5; // &epr=<R>
function earlyPartialShadow(t, h, l, c, i, n) {
  const long = t.side === 'LONG', R = t.risk, tps = [t.tp1, t.tp2, t.tp3], tpR = [1, 2, t.tp3R || 3].map(x => x * tpOfRisk(t));
  const epPx = long ? t.entry + EP_R * R : t.entry - EP_R * R;
  const run = (early) => {
    const tpPart = early ? 0.25 : 1 / 3; let left = 1, got = 0, tp = 0, ep = false, stop = t.stop;
    for (let j = i + 1; j <= n; j++) {
      if (tsOf(t.side) > 0 && tp === 0 && j - i > tsOf(t.side)) { const rr = long ? (c[j - 1] - t.entry) / R : (t.entry - c[j - 1]) / R; return got + left * Math.max(-1, Math.min(1, rr)); }
      if (long ? l[j] <= stop : h[j] >= stop) return got + left * ((long ? stop - t.entry : t.entry - stop) / R);
      if (early && !ep && (long ? h[j] >= epPx : l[j] <= epPx)) { ep = true; got += 0.25 * EP_R; left -= 0.25; }
      let reached = tp; tps.forEach((lv, m) => { if (long ? h[j] >= lv : l[j] <= lv) reached = Math.max(reached, m + 1); });
      if (reached > tp) {
        for (let m = tp; m < reached; m++) { const q = m === 2 ? left : Math.min(left, tpPart); got += q * tpR[m]; left -= q; }
        tp = reached; if (tp >= 3 || left <= 1e-9) return got;
        if (smOf(t.side) > 0) { const ns = smOf(t.side) === 1 && tp >= 2 ? t.tp1 : t.entry; if (long ? ns > stop : ns < stop) stop = ns; }
      }
    }
    return null;
  };
  const base = run(false), ep = run(true);
  return base === null || ep === null ? null : { ex: +base.toFixed(3), sf: +ep.toFixed(3) };
}
// SHADOW ONLY (Dec 11): what to do with an OPEN trade when the BTC warning fires against it (BTC moved >= BTC_BOUNCE_PCT % against
// the trade over BTC_BOUNCE_BARS candles of this timeframe: "shorts are dangerous" for a short, "longs are dangerous" for a long).
//   hold   : today's plan (1/3 at each TP, entry after TP1, TP1 after TP2, plain time stop)
//   close  : close what is left at the close of the first warning candle
//   protect: at that close, if the trade is in profit move the stop to entry (if that is tighter) and carry on; if it is losing, close
// Only trades that got a warning while open are scored. Gross R before fees. Nothing live uses this.
function btcWarnShadow(t, h, l, c, i, n, ct, btcMom) {
  if (!btcMom || !(BTC_BOUNCE_PCT > 0)) return null;
  const long = t.side === 'LONG', dir = long ? 1 : -1, R = t.risk, tps = [t.tp1, t.tp2, t.tp3], tpR = [1, 2, t.tp3R || 3].map(x => x * tpOfRisk(t));
  let warnJ = -1;
  const run = (mode) => {
    let left = 1, got = 0, tp = 0, stop = t.stop, acted = false;
    for (let j = i + 1; j <= n; j++) {
      if (tsOf(t.side) > 0 && tp === 0 && j - i > tsOf(t.side)) { const rr = long ? (c[j - 1] - t.entry) / R : (t.entry - c[j - 1]) / R; return got + left * Math.max(-1, Math.min(1, rr)); }
      if (long ? l[j] <= stop : h[j] >= stop) return got + left * ((long ? stop - t.entry : t.entry - stop) / R);
      let reached = tp; tps.forEach((lv, m) => { if (long ? h[j] >= lv : l[j] <= lv) reached = Math.max(reached, m + 1); });
      if (reached > tp) {
        for (let m = tp; m < reached; m++) { const q = m === 2 ? left : Math.min(left, 1 / 3); got += q * tpR[m]; left -= q; }
        tp = reached; if (tp >= 3 || left <= 1e-9) return got;
        if (smOf(t.side) > 0) { const ns = smOf(t.side) === 1 && tp >= 2 ? t.tp1 : t.entry; if (long ? ns > stop : ns < stop) stop = ns; }
      }
      if (!acted) {
        const m = btcMom.stateAt(ct[j]);
        if (m && dir * m.ret <= -BTC_BOUNCE_PCT) {
          acted = true; if (warnJ < 0) warnJ = j;
          const cR = long ? (c[j] - t.entry) / R : (t.entry - c[j]) / R;
          if (mode === 'close' || (mode === 'protect' && cR <= 0)) return got + left * cR;
          if (mode === 'protect' && (long ? t.entry > stop : t.entry < stop)) stop = t.entry;
        }
      }
    }
    return null;
  };
  const hold = run('hold'); if (warnJ < 0 || hold === null) return null;
  const close = run('close'), protect = run('protect');
  if (close === null || protect === null) return null;
  return { hold: +hold.toFixed(3), close: +close.toFixed(3), protect: +protect.toFixed(3) };
}

// SHADOW ONLY (Dec 12): FAILED-BREAKOUT SHORT (Schwager: a failed breakout is often a better signal the other way).
// Breakout candle b: close above the previous 20-candle high L. If within the next FBS_BARS candles a candle CLOSES back below L,
// the breakout failed -> short at that close. Stop = highest high since the breakout + 0.05% (min MIN_STOP_PCT, max MAX_STOP_PCT),
// TP1/2/3 at 1R/2R/3R, stop to entry after TP1 and to TP1 after TP2, time stop like the live rules, scaled out in thirds.
// rangeLow = bottom of the range it broke out of (tracked: was it reached?). Nothing is sent or traded.
const FBS_BARS = 4, FBS_LOOK = 20;
function fbsShadow(sym, h, l, c, ct, n, btcMom) {
  const out = []; let busyUntil = -1;
  for (let b = FBS_LOOK + 1; b < n; b++) {
    let L = -Infinity, R0 = Infinity; for (let k = b - FBS_LOOK; k < b; k++) { if (h[k] > L) L = h[k]; if (l[k] < R0) R0 = l[k]; }
    if (!(c[b] > L) || c[b - 1] > L) continue; // fresh close above the 20-candle high
    let hi = h[b];
    for (let i = b + 1; i <= Math.min(n, b + FBS_BARS); i++) {
      hi = Math.max(hi, h[i]);
      if (c[i] >= L) continue;
      if (i <= busyUntil) break;                       // one shadow short per coin at a time
      const entry = c[i]; let stop = hi * 1.0005, risk = stop - entry;
      if (MIN_STOP_PCT > 0 && risk / entry * 100 < MIN_STOP_PCT) { risk = entry * MIN_STOP_PCT / 100; stop = entry + risk; }
      if (MAX_STOP_PCT > 0 && risk / entry * 100 > MAX_STOP_PCT) break;
      const tps = [entry - risk, entry - 2 * risk, entry - 3 * risk];
      let tp = 0, cur = stop, r = null, end = -1, rangeHit = false;
      for (let j = i + 1; j <= n; j++) {
        if (tsOf('SHORT') > 0 && tp === 0 && j - i > tsOf('SHORT')) { r = Math.max(-1, Math.min(1, (entry - c[j - 1]) / risk)); end = j - 1; break; }
        if (h[j] >= cur) { r = tp === 0 ? -1 : slScale(tp, 'SHORT'); end = j; break; }
        if (l[j] <= R0) rangeHit = true;
        let reached = tp; tps.forEach((lv, m) => { if (l[j] <= lv) reached = Math.max(reached, m + 1); });
        if (reached > tp) { tp = reached; if (tp === 3) { r = 2; end = j; break; } const ns = smOf('SHORT') === 1 && tp >= 2 ? tps[0] : entry; if (smOf('SHORT') > 0 && ns < cur) cur = ns; }
      }
      if (r !== null) {
        const m = btcMom && sym !== 'BTCUSDT' ? btcMom.stateAt(ct[i]) : null, sp = risk / entry * 100;
        out.push({ sym, time: ct[i], r: +r.toFixed(3), net: +(r - FEE_PCT / sp).toFixed(3), tp, rangeHit, btcDown: m ? m.ret < 0 : null });
        busyUntil = end;
      } else busyUntil = n; // still open
      break;
    }
  }
  return out;
}
// SHADOW ONLY (Dec 13): FLIP A STOPPED LONG INTO A SHORT (user's idea after a QNTUSDT 15m long bought the top of a pump and fell through its stop).
// For every LONG that hits its ORIGINAL stop (no TP reached), two shadow shorts are scored:
//   instant  : short at the long's stop price on the stop candle; stop above the highest high of the last 3 candles (+0.05%)
//   confirmed: wait up to FLIP_BARS candles for a CLOSE below the long's stop AND below the previous candle's low; short at that close,
//              same stop rule (bs = that close was also below SMA20; in a sharp pump SMA20 lags far below, so it is a split, not a rule)
// Stop distance clamped to MIN_STOP_PCT, skipped (counted as "wide") above MAX_STOP_PCT. TP1/2/3 at 1R/2R/3R in thirds, stop to entry
// after TP1 and to TP1 after TP2, same time stop as the live rules. rally = the live rally rule would have blocked this short.
// Nothing is sent or traded. Gross R before fees (net = after fees).
const FLIP_BARS = 4;
function flipShadow(t, h, l, c, ct, n, btcMom) {
  if (t.side !== 'LONG' || t.status !== 'SL') return null;
  const ev = t.events[t.events.length - 1]; if (!ev || ev.r > -0.99 || ev.idx > n) return null;
  const js = ev.idx;
  const sma = (k) => { if (k < 19) return NaN; let a = 0; for (let m = k - 19; m <= k; m++) a += c[m]; return a / 20; };
  const sim = (k, entry) => { // short opened at bar k at price entry; simulated from k+1 (or k itself is the stop candle for instant)
    let stop = Math.max(h[k], h[k - 1] ?? h[k], h[k - 2] ?? h[k]) * 1.0005, risk = stop - entry;
    if (!(risk > 0)) return { skip: 'bad' };
    if (MIN_STOP_PCT > 0 && risk / entry * 100 < MIN_STOP_PCT) { risk = entry * MIN_STOP_PCT / 100; stop = entry + risk; }
    if (MAX_STOP_PCT > 0 && risk / entry * 100 > MAX_STOP_PCT) return { skip: 'wide', sp: +(risk / entry * 100).toFixed(2) };
    const tps = [entry - risk, entry - 2 * risk, entry - 3 * risk];
    let tp = 0, cur = stop, r = null;
    for (let j = k + 1; j <= n; j++) {
      if (tsOf('SHORT') > 0 && tp === 0 && j - k > tsOf('SHORT')) { r = Math.max(-1, Math.min(1, (entry - c[j - 1]) / risk)); break; }
      if (h[j] >= cur) { r = slScale(tp, 'SHORT'); break; }
      let reached = tp; tps.forEach((lv, m) => { if (l[j] <= lv) reached = Math.max(reached, m + 1); });
      if (reached > tp) { tp = reached; if (tp === 3) { r = 2; break; } const ns = smOf('SHORT') === 1 && tp >= 2 ? tps[0] : entry; if (smOf('SHORT') > 0 && ns < cur) cur = ns; }
    }
    if (r === null) return { open: 1 };
    const sp = risk / entry * 100;
    return { r: +r.toFixed(3), net: +(r - FEE_PCT / sp).toFixed(3), tp, rally: k >= 12 && c[k] > c[k - 12] ? 1 : 0 };
  };
  const inst = sim(js, t.stop);
  let conf = { skip: 'noconfirm' };
  for (let k = js; k <= Math.min(n, js + FLIP_BARS - 1); k++) { if (c[k] < t.stop && k > 0 && c[k] < l[k - 1]) { const s = sma(k); conf = Object.assign(sim(k, c[k]), { bs: Number.isFinite(s) && c[k] < s ? 1 : 0 }); break; } }
  const m = btcMom && t.sym !== 'BTCUSDT' ? btcMom.stateAt(ct[js]) : null;
  return { inst, conf, bd: m ? (m.ret < 0 ? 1 : 0) : null };
}
function flipReport(list, source) { // list of { inst, conf, bd }
  const one = (a) => { if (!a.length) return { trades: 0 }; const w = a.filter(x => x.r > 0).length, tot = a.reduce((x, y) => x + y.net, 0);
    return { trades: a.length, winRate: (w / a.length * 100).toFixed(1) + '%', grossAvgR: +(a.reduce((x, y) => x + y.r, 0) / a.length).toFixed(3), avgR: +(tot / a.length).toFixed(3), totalR: +tot.toFixed(1), tp1: a.filter(x => x.tp >= 1).length, tp3: a.filter(x => x.tp >= 3).length }; };
  const side = (k) => { const done = list.map(x => Object.assign({ bd: x.bd }, x[k])).filter(x => typeof x.r === 'number');
    return { all: one(done), rallyRuleWouldBlock: one(done.filter(x => x.rally)), rallyRuleAllows: one(done.filter(x => !x.rally)), belowSma20: one(done.filter(x => x.bs === 1)), aboveSma20: one(done.filter(x => x.bs === 0)), btcDown: one(done.filter(x => x.bd === 1)), btcUp: one(done.filter(x => x.bd === 0)),
      skippedWideStop: list.filter(x => x[k] && x[k].skip === 'wide').length, noConfirm: list.filter(x => x[k] && x[k].skip === 'noconfirm').length, stillOpen: list.filter(x => x[k] && x[k].open).length }; };
  return { source, stoppedLongs: list.length, instant: side('inst'), confirmed: side('conf'),
    note: 'shadow only: every LONG that hit its original stop, flipped into a SHORT. instant = short at the stop price; confirmed = short only when a candle within ' + FLIP_BARS + ' closes below the long stop and below the previous candle low. Stop above the last 3 highs, TP 1/2/3R in thirds. avgR/totalR after fees. Worth going live only if confirmed.avgR stays clearly above 0 past ~50-100 flips.' };
}
// ---- SWEEP SHADOW (Dec 13, after ETCUSDT 15m long: stopped at -1R by a wick under the stop, then ran past TP2).
// SHADOW ONLY: nothing is sent, filtered or traded. Every finished trade (both sides) is replayed under four fixes:
//   swing : stop under the lowest low of the last SW_BARS candles before entry minus SW_BUF_ATR x ATR (mirror for shorts);
//           never tighter than the live stop; TPs at 1/2/3R of the new risk (same $ risk = smaller size). Skipped if wider than MAX_STOP_PCT.
//   buffer: the live stop pushed SW_PAD_ATR x ATR further away, TPs at 1/2/3R of the new risk. Skipped if wider than MAX_STOP_PCT.
//   confirm: no market entry at the alert; enter at the NEXT candle's close only if it closed back inside/above the entry zone
//            (below/inside for shorts), live stop and live TP prices kept. If it closed outside the zone: no trade (0R).
//   reclaim: the live trade, plus: if it hit its full -1R stop and a candle within RC_BARS closes back past the entry,
//            re-enter there with the stop beyond the sweep extreme (- RC_BUF_ATR x ATR), TPs 1/2/3R. Total = -1R + that leg.
//   pump  : tags only (24h change and distance from SMA50 in ATRs), split in the report.
// Same stop moves (entry after TP1, TP1 after TP2), same thirds scale-out and time stop as live. net = after fees.
let SW_BARS = 8, SW_BUF_ATR = 0.3, SW_PAD_ATR = 0.5, RC_BARS = 4, RC_BUF_ATR = 0.2; // &swbars= &swbuf= &swpad= &rcbars= &rcbuf=
// wait (Dec 14, CRT-style "wait for the sweep", after MEMEUSDT 30m): do NOT enter at the alert. Arm it for WT_BARS candles.
//   SHORT: a candle pokes ABOVE the recent high (highest high of the SW_BARS candles up to the alert) and CLOSES back below it = sweep done
//          -> enter at that close, stop above the sweep candle's high + WT_BUF_ATR x ATR, TPs 1/2/3R of the new risk. (LONG mirrored.)
//   If price reaches the alert's TP1 first, or no sweep comes within WT_BARS candles: no trade (0R, counted as missed).
let WT_BARS = 8, WT_BUF_ATR = 0.2; // &wtbars= &wtbuf=
function waitSweepLeg(t, h, l, c, i, n, a) {
  const long = t.side === 'LONG';
  let lvl = long ? Infinity : -Infinity; for (let k = Math.max(0, i - SW_BARS + 1); k <= i; k++) lvl = long ? Math.min(lvl, l[k]) : Math.max(lvl, h[k]);
  let ext = long ? Infinity : -Infinity;
  for (let j = i + 1; j <= Math.min(n, i + WT_BARS); j++) {
    ext = long ? Math.min(ext, l[j]) : Math.max(ext, h[j]);
    const swept = long ? l[j] < lvl && c[j] > lvl : h[j] > lvl && c[j] < lvl;
    if (swept) { const r = simLeg(long, j, c[j], long ? ext - WT_BUF_ATR * a : ext + WT_BUF_ATR * a, h, l, c, n); r.k = j - i; return r; }
    if (long ? h[j] >= t.tp1 : l[j] <= t.tp1) return { r: 0, net: 0, tp: 0, skipped: 'ran' };   // left without us: missed
  }
  return n >= i + WT_BARS ? { r: 0, net: 0, tp: 0, skipped: 'nosweep' } : { open: 1 };
}
// Dec 18 PAPER TESTS, LONGS ONLY (Dr. David Paul's entry rules, MoneyShow interview). Nothing is sent or traded; live trades keep the HTF-up filter,
// so both run only on longs the bot already took in an up-trend. Armed for WT_BARS candles after the alert; if TP1 trades first = missed (0R).
//   hunt (his rule 3, "enter where the crowd puts its stops"): limit buy just under the last SW_BARS-candle low (- HUNT_BUF_ATR), stop HUNT_STOP_ATR below the fill.
//   pull (his rule 2, "fade the short-term move with the bigger trend"): wait for a red candle that dips to the SMA20 and closes above the SMA50,
//        buy its close, stop under that candle's low (- WT_BUF_ATR).
let HUNT_BUF_ATR = 0.1, HUNT_STOP_ATR = 0.7; // &huntbuf= &huntstop=
// Dec 19 LIVE (owner's choice after the paper test: pull 55 fills, 60% win, about +8.7R vs +1.8R for normal longs over the same replay):
// on these timeframes a LONG signal is not sent at the cross. It is armed for WT_BARS candles and sent only when a red candle dips to the SMA20
// and closes above the SMA50 (entry = that close, stop under its low - WT_BUF_ATR, TPs 1/2/3R). TP1 trading first or no dip = no trade.
// Shorts untouched. env PULL_LONG_IVS="" or &pull=0 turns it off (back to entering at the cross); PULL_LONG_IVS="15m,30m" adds 30m.
// Dec 19 (later): switched back OFF by default. On the 15m trade log since Dec 13 (178 longs) the normal entry made about +25R vs about +4R
// for pull (58 fills, 73 runners never dipped). Pull stays tracked on paper (sweepShadow pull leg). PULL_LONG_IVS="15m" or &pull=1 turns it on again.
let PULL_LONG = false;
// Dec 20 LIVE on 30m (owner: "fix 30m, both sides"): NO CHASING SHORTS. Skip a SHORT whose signal candle has a red body bigger than
// SHORT_BODY_ATR x ATR (the coin already dropped hard on that candle; the short sells the low). 83-day backtest, top 50 coins, 30m, live rules:
// 223 shorts +0.06R/trade; body <= 1 ATR kept 126 at +0.18R (+0.07 / +0.24 / +0.26 in the three 4-week thirds), skipped 97 at -0.10R.
// env SHORT_BODY_IVS (default "30m", "" = off), SHORT_BODY_ATR (default 1), or &sbody=<ATR> per run (0 = off).
let SHORT_BODY_MAX = 0;
const SHORT_BODY_IVS = String(process.env.SHORT_BODY_IVS ?? '30m').split(',').map(x => x.trim()).filter(Boolean);
const PULL_LONG_IVS = String(process.env.PULL_LONG_IVS ?? '').split(',').map(x => x.trim()).filter(Boolean);
// Dec 20, OFF by default: SWEEP ENTRY. A signal that passed every filter is not sent at the cross. It is armed for
// WT_BARS candles and sent only when a candle sweeps the last SW_BARS-candle low (LONG) / high (SHORT) and closes back inside it; entry = that
// close, stop past the lowest low / highest high since arming + WT_BUF_ATR x ATR, TPs 1/2/3R. TP1 trading first or no sweep = no trade.
// Same rule as the 'wait' leg in sweepShadow. 30m trade log on Dec 20: longs 203 setups -0.17R/setup live vs -0.01R waiting (44 entries, 57% won);
// shorts 84 setups -0.44R vs +0.02R (22 entries, 64% won). But an 83-day backtest (top 50 coins, 30m, live rules) did not hold that up:
// longs -0.22R/trade either way, shorts +0.06R/trade normal vs -0.04R with the sweep entry. So it stays off. env SWEEP_IVS="30m" or &sweep=1 turns it on.
let SWEEP_ENTRY = false;
const SWEEP_IVS = String(process.env.SWEEP_IVS ?? '').split(',').map(x => x.trim()).filter(Boolean);
function sweepArm(t, h, l, c, i) {
  const long = t.side === 'LONG'; let lvl = long ? Infinity : -Infinity;
  for (let k = Math.max(0, i - SW_BARS + 1); k <= i; k++) lvl = long ? Math.min(lvl, l[k]) : Math.max(lvl, h[k]);
  return { sweep: true, side: t.side, i0: i, until: i + WT_BARS, tp1: t.tp1, lvl, ext: long ? Infinity : -Infinity, a: t.atr || atr(h.slice(0, i + 1), l.slice(0, i + 1), c.slice(0, i + 1)), s: t.src0 };
}
function sweepSignalAt(arm, h, l, c, i) { // call once per candle after arming; updates arm.ext
  const long = arm.side === 'LONG';
  arm.ext = long ? Math.min(arm.ext, l[i]) : Math.max(arm.ext, h[i]);
  if (!(long ? l[i] < arm.lvl && c[i] > arm.lvl : h[i] > arm.lvl && c[i] < arm.lvl)) return null;
  const a = arm.a > 0 ? arm.a : atr(h.slice(0, i + 1), l.slice(0, i + 1), c.slice(0, i + 1)), entry = c[i];
  const stop0 = long ? arm.ext - WT_BUF_ATR * a : arm.ext + WT_BUF_ATR * a;
  let risk = long ? entry - stop0 : stop0 - entry;
  if (!(risk > 0)) return { side: null, filtered: `${arm.side} sweep entry: bad stop` };
  if (MIN_STOP_PCT > 0 && risk / entry * 100 < MIN_STOP_PCT) risk = entry * MIN_STOP_PCT / 100;
  if (MAX_STOP_PCT > 0 && risk / entry * 100 > MAX_STOP_PCT) return { side: null, filtered: `${arm.side} sweep entry stop too wide (${(risk / entry * 100).toFixed(1)}%, max ${MAX_STOP_PCT}%)` };
  const d = long ? 1 : -1, o = Object.assign({}, arm.s);
  delete o.sizeR; delete o.pstop; delete o.pwide; delete o.filtered;
  return Object.assign(o, { side: arm.side, swept: true, armedAt: arm.i0, entry, risk, atr: a, zoneLo: entry * 0.998, zoneHi: entry * 1.002, stop: entry - d * risk, tp1: entry + d * risk, tp2: entry + 2 * d * risk, tp3: entry + 3 * d * risk });
}
function pullSignalAt(arm, h, l, c, i) {
  const s20 = sma(c, 20, i), s50 = sma(c, 50, i);
  if (!(c[i] < c[i - 1] && l[i] <= s20 && c[i] > s50)) return null;
  const a = atr(h.slice(0, i + 1), l.slice(0, i + 1), c.slice(0, i + 1)), entry = c[i];
  let risk = entry - (l[i] - WT_BUF_ATR * a);
  if (!(risk > 0)) return null;
  if (MIN_STOP_PCT > 0 && risk / entry * 100 < MIN_STOP_PCT) risk = entry * MIN_STOP_PCT / 100;
  if (MAX_STOP_PCT > 0 && risk / entry * 100 > MAX_STOP_PCT) return { side: null, filtered: `LONG pullback stop too wide (${(risk / entry * 100).toFixed(1)}%, max ${MAX_STOP_PCT}%)` };
  return { side: 'LONG', kind: 'PULL', pulled: true, armedAt: arm.i0, entry, risk, atr: a, zoneLo: entry * 0.998, zoneHi: entry * 1.002, stop: entry - risk, tp1: entry + risk, tp2: entry + 2 * risk, tp3: entry + 3 * risk };
}
function pullShortAt(arm, h, l, c, i) { // mirror of pullSignalAt: a green rally into SMA20 that closes below SMA50
  const s20 = sma(c, 20, i), s50 = sma(c, 50, i);
  if (!(c[i] > c[i - 1] && h[i] >= s20 && c[i] < s50)) return null;
  const a = atr(h.slice(0, i + 1), l.slice(0, i + 1), c.slice(0, i + 1)), entry = c[i];
  let risk = (h[i] + WT_BUF_ATR * a) - entry;
  if (!(risk > 0)) return null;
  if (MIN_STOP_PCT > 0 && risk / entry * 100 < MIN_STOP_PCT) risk = entry * MIN_STOP_PCT / 100;
  if (MAX_STOP_PCT > 0 && risk / entry * 100 > MAX_STOP_PCT) return { side: null, filtered: `SHORT rally stop too wide (${(risk / entry * 100).toFixed(1)}%, max ${MAX_STOP_PCT}%)` };
  return { side: 'SHORT', kind: 'PULL', pulled: true, armedAt: arm.i0, entry, risk, atr: a, zoneLo: entry * 0.998, zoneHi: entry * 1.002, stop: entry + risk, tp1: entry - risk, tp2: entry - 2 * risk, tp3: entry - 3 * risk };
}
function huntLeg(t, h, l, c, i, n, a) {
  let lvl = Infinity; for (let k = Math.max(0, i - SW_BARS + 1); k <= i; k++) lvl = Math.min(lvl, l[k]);
  const lim = lvl - HUNT_BUF_ATR * a, stop = lim - HUNT_STOP_ATR * a;
  for (let j = i + 1; j <= Math.min(n, i + WT_BARS); j++) {
    if (l[j] <= lim) {
      if (l[j] <= stop) { const sp = (lim - stop) / lim * 100; return { r: -1, net: +(-1 - FEE_PCT / sp).toFixed(3), tp: 0, k: j - i }; } // filled and stopped in the same candle (worst case)
      const r = simLeg(true, j, lim, stop, h, l, c, n); r.k = j - i; return r;
    }
    if (h[j] >= t.tp1) return { r: 0, net: 0, tp: 0, skipped: 'ran' };
  }
  return n >= i + WT_BARS ? { r: 0, net: 0, tp: 0, skipped: 'nofill' } : { open: 1 };
}
function pullLeg(t, h, l, c, i, n, a) {
  const sma = (j, p) => { if (j - p + 1 < 0) return null; let s = 0; for (let k = j - p + 1; k <= j; k++) s += c[k]; return s / p; };
  for (let j = i + 1; j <= Math.min(n, i + WT_BARS); j++) {
    const s20 = sma(j, 20), s50 = sma(j, 50);
    if (s20 !== null && s50 !== null && c[j] < c[j - 1] && l[j] <= s20 && c[j] > s50) { const r = simLeg(true, j, c[j], l[j] - WT_BUF_ATR * a, h, l, c, n); r.k = j - i; return r; }
    if (h[j] >= t.tp1) return { r: 0, net: 0, tp: 0, skipped: 'ran' };
  }
  return n >= i + WT_BARS ? { r: 0, net: 0, tp: 0, skipped: 'nopull' } : { open: 1 };
}
function simLeg(long, k, entry, stop, h, l, c, n) { // position opened at the close of candle k; scored like the live trade (thirds, 1/2/3R)
  let risk = long ? entry - stop : stop - entry;
  if (!(risk > 0)) return { skip: 'bad' };
  if (MIN_STOP_PCT > 0 && risk / entry * 100 < MIN_STOP_PCT) { risk = entry * MIN_STOP_PCT / 100; stop = long ? entry - risk : entry + risk; }
  const sp = risk / entry * 100;
  if (MAX_STOP_PCT > 0 && sp > MAX_STOP_PCT) return { skip: 'wide', sp: +sp.toFixed(2) };
  const tps = [1, 2, 3].map(m => long ? entry + m * risk : entry - m * risk);
  let b = 0, cur = stop;
  const done = (r) => ({ r: +r.toFixed(3), net: +(r - FEE_PCT / sp).toFixed(3), tp: b, sp: +sp.toFixed(2) });
  for (let j = k + 1; j <= n; j++) {
    if (tsOf(long ? 'LONG' : 'SHORT') > 0 && b === 0 && j - k > tsOf(long ? 'LONG' : 'SHORT')) return done(Math.max(-1, Math.min(1, (long ? c[j - 1] - entry : entry - c[j - 1]) / risk)));
    if (long ? l[j] <= cur : h[j] >= cur) { const sr = (long ? cur - entry : entry - cur) / risk; return done(b * (b + 1) / 6 + (3 - b) / 3 * sr); }
    let reached = b; tps.forEach((lv, m) => { if (long ? h[j] >= lv : l[j] <= lv) reached = Math.max(reached, m + 1); });
    if (reached > b) { b = reached; if (b === 3) return done(2); if (smOf(long ? 'LONG' : 'SHORT') > 0) { const ns = smOf(long ? 'LONG' : 'SHORT') === 1 && b >= 2 ? tps[0] : entry; if (long ? ns > cur : ns < cur) cur = ns; } }
  }
  return { open: 1 };
}
// CRT-STOP PAPER TEST (Dec 19, after SKYUSDT 15m long: stop sat just above the 4h CRT low, price swept it, then ran to TP2).
// SHADOW ONLY: nothing in alerts, stops, auto-trade or scoring uses this. For each trade, the CRT levels are the lows (LONG) / highs (SHORT)
// of the last two FINISHED 1h and 4h candles at entry. If one of them sits just beyond the live stop (within CRTS_NEAR_R x risk), the stop
// is moved past it by CRTS_BUF_ATR x ATR. SAME position size and SAME TP prices as the live trade, so a loss there costs more than 1R.
// Skipped (live result kept) if the new stop would be wider than MAX_STOP_PCT. Legs: c4 = 4h levels only, c1 = 1h or 4h levels.
let CRTS_NEAR_R = 0.5, CRTS_BUF_ATR = 0.15; // &crtsnear=<R> &crtsbuf=<ATR>
// CRT STOP LIVE (Dec 21, owner after ASTERUSDT: short stop sat just below the 4h CRT high). ALL coins, both sides, every alert:
// when a 1h/4h CRT high (SHORT) / low (LONG) sits beyond the entry and the stop is inside it or within CRTS_NEAR_R x risk short of it,
// the stop goes CRTS_BUF_ATR x ATR past that level. Same position size (sizeR keeps the old stop distance) and same TP prices.
// Not moved if the new stop would be wider than MAX_STOP_PCT (old stop kept). &crtstop=0 / env CRT_STOP=0 turns it off.
let CRT_STOP = process.env.CRT_STOP !== '0';
function crtStopLive(t, a) {
  if (!CRT_STOP || !t.crtLv || !(a > 0)) return;
  const long = t.side === 'LONG', R = Math.abs(t.entry - t.stop); if (!(R > 0)) return;
  const buf = CRTS_BUF_ATR * a;
  const lv = Object.values(t.crtLv).flat().filter(x => long
    ? x < t.entry && t.stop > x - buf && t.stop - (x - buf) <= CRTS_NEAR_R * R + buf
    : x > t.entry && t.stop < x + buf && (x + buf) - t.stop <= CRTS_NEAR_R * R + buf);
  if (!lv.length) return;
  const lvl = long ? Math.min(...lv) : Math.max(...lv), stop = long ? lvl - buf : lvl + buf;
  if (MAX_STOP_PCT > 0 && Math.abs(t.entry - stop) / t.entry * 100 > MAX_STOP_PCT * wstOf(t)) { t.crtStop = { skip: 'wide', lvl }; return; }
  if (!(t.sizeR > 0)) t.sizeR = Math.min(R, t.risk || R);
  t.crtStop = { from: t.stop, lvl }; t.stop = stop; t.risk = Math.abs(t.entry - stop);
}
function crtLevels(side, h, l, ct, i, barMs) {
  const out = {}; if (!barMs || !ct) return out;
  for (const [name, H] of [['h1', 3600000], ['h4', 14400000]]) {
    if (H <= barMs) continue;
    const per = Math.round(H / barMs), bucket = (k) => Math.floor((ct[k] + 1 - barMs) / H), cur = bucket(i), lv = [];
    for (const b of [cur - 1, cur - 2]) { let hi = -Infinity, lo = Infinity, cnt = 0;
      for (let k = i; k >= 0 && bucket(k) >= b; k--) if (bucket(k) === b) { hi = Math.max(hi, h[k]); lo = Math.min(lo, l[k]); cnt++; }
      if (cnt >= per) lv.push(side === 'LONG' ? lo : hi); }
    if (lv.length) out[name] = lv;
  }
  return out;
}
function crtStopLeg(t, h, l, c, i, n, a, names) {
  const long = t.side === 'LONG', R = t.risk || (long ? t.entry - t.stop : t.stop - t.entry);
  if (!(R > 0) || !t.crtLv) return { none: 1 };
  const lv = names.flatMap(k => t.crtLv[k] || []).filter(x => long ? x < t.stop && t.stop - x <= CRTS_NEAR_R * R : x > t.stop && x - t.stop <= CRTS_NEAR_R * R);
  if (!lv.length) return { none: 1 };                                   // no CRT level just beyond the stop: same as live
  const lvl = long ? Math.min(...lv) : Math.max(...lv), stop = long ? lvl - CRTS_BUF_ATR * a : lvl + CRTS_BUF_ATR * a;
  const sp0 = R / t.entry * 100, spNew = Math.abs(t.entry - stop) / t.entry * 100;
  if (MAX_STOP_PCT > 0 && spNew > MAX_STOP_PCT * wstOf(t)) return { none: 1, skip: 'wide' };
  const tps = [t.tp1, t.tp2, t.tp3], tpR = tps.map(x => (long ? x - t.entry : t.entry - x) / R);
  let b = 0, cur = stop, got = 0, r = null;
  for (let j = i + 1; j <= n; j++) {
    if (tsOf(t.side) > 0 && b === 0 && j - i > tsOf(t.side)) { r = Math.max(-Math.abs(t.entry - stop) / R, Math.min(1, (long ? c[j - 1] - t.entry : t.entry - c[j - 1]) / R)); break; }
    if (long ? l[j] <= cur : h[j] >= cur) { r = got + (3 - b) / 3 * ((long ? cur - t.entry : t.entry - cur) / R); break; }
    let reached = b; tps.forEach((x, m) => { if (long ? h[j] >= x : l[j] <= x) reached = Math.max(reached, m + 1); });
    if (reached > b) { for (let m = b; m < reached; m++) got += tpR[m] / 3; b = reached; if (b === 3) { r = got; break; }
      if (smOf(t.side) > 0) { const ns = smOf(t.side) === 1 && b >= 2 ? t.tp1 : t.entry; if (long ? ns > cur : ns < cur) cur = ns; } }
  }
  if (r === null) return { open: 1 };
  return { r: +r.toFixed(3), net: +(r - FEE_PCT / sp0).toFixed(3), tp: b, lvl, wR: +(Math.abs(t.entry - stop) / R).toFixed(2) };
}
function sweepShadow(t, h, l, c, i, n) {
  const long = t.side === 'LONG', a = t.atr || atr(h.slice(0, i + 1), l.slice(0, i + 1), c.slice(0, i + 1));
  if (!(a > 0)) return null;
  const tighter = (s) => long ? Math.min(s, t.stop) : Math.max(s, t.stop); // never tighter than the live stop
  let ext = long ? Infinity : -Infinity; for (let k = Math.max(0, i - SW_BARS + 1); k <= i; k++) ext = long ? Math.min(ext, l[k]) : Math.max(ext, h[k]);
  const swing = simLeg(long, i, t.entry, tighter(long ? ext - SW_BUF_ATR * a : ext + SW_BUF_ATR * a), h, l, c, n);
  const buf = simLeg(long, i, t.entry, long ? t.stop - SW_PAD_ATR * a : t.stop + SW_PAD_ATR * a, h, l, c, n);
  // confirm: decided at the close of candle i+1
  let conf;
  if (i + 1 > n) conf = { open: 1 };
  else if (long ? c[i + 1] < t.zoneLo : c[i + 1] > t.zoneHi) conf = { r: 0, net: 0, tp: 0, skipped: 1 };
  else if (long ? l[i + 1] <= t.stop : h[i + 1] >= t.stop) conf = { r: 0, net: 0, tp: 0, skipped: 1 }; // stop level traded before the confirm close: setup broken
  else { // live stop and live TP prices, R measured on the new entry
    const e = c[i + 1], risk = long ? e - t.stop : t.stop - e;
    if (!(risk > 0)) conf = { r: 0, net: 0, tp: 0, skipped: 1 };
    else {
      const tps = [t.tp1, t.tp2, t.tp3], sp = risk / e * 100, tpR = tps.map(lv => (long ? lv - e : e - lv) / risk);
      let b = 0, cur = t.stop, got = 0, r = null;
      for (let j = i + 2; j <= n; j++) {
        if (tsOf(t.side) > 0 && b === 0 && j - (i + 1) > tsOf(t.side)) { r = Math.max(-1, Math.min(1, (long ? c[j - 1] - e : e - c[j - 1]) / risk)); break; }
        if (long ? l[j] <= cur : h[j] >= cur) { r = got + (3 - b) / 3 * ((long ? cur - e : e - cur) / risk); break; }
        let reached = b; tps.forEach((lv, m) => { if (long ? h[j] >= lv : l[j] <= lv) reached = Math.max(reached, m + 1); });
        if (reached > b) { for (let m = b; m < reached; m++) got += tpR[m] / 3; b = reached; if (b === 3) { r = got; break; }
          if (smOf(t.side) > 0) { const ns = smOf(t.side) === 1 && b >= 2 ? t.tp1 : e; if (long ? ns > cur : ns < cur) cur = ns; } }
      }
      conf = r === null ? { open: 1 } : { r: +r.toFixed(3), net: +(r - FEE_PCT / sp).toFixed(3), tp: b };
    }
  }
  // reclaim after a full stop
  let rc = { none: 1 };
  const ev = t.events[t.events.length - 1];
  if (t.status === 'SL' && ev && ev.r <= -0.99 && ev.idx <= n) {
    const js = ev.idx; let ex2 = long ? Infinity : -Infinity;
    for (let k = js; k <= Math.min(n, js + RC_BARS); k++) {
      ex2 = long ? Math.min(ex2, l[k]) : Math.max(ex2, h[k]);
      if (long ? c[k] > t.entry : c[k] < t.entry) { rc = simLeg(long, k, c[k], long ? ex2 - RC_BUF_ATR * a : ex2 + RC_BUF_ATR * a, h, l, c, n); rc.k = k - js; break; }
    }
    if (rc.none && n < js + RC_BARS) rc = { open: 1 }; // window not over yet
  }
  let s50 = 0; const p = Math.min(50, i + 1); for (let k = i - p + 1; k <= i; k++) s50 += c[k]; s50 /= p;
  let wait; try { wait = waitSweepLeg(t, h, l, c, i, n, a); } catch (e) { wait = { open: 1 }; }
  let hunt, pull; if (long) { try { hunt = huntLeg(t, h, l, c, i, n, a); } catch (e) { hunt = { open: 1 }; } try { pull = pullLeg(t, h, l, c, i, n, a); } catch (e) { pull = { open: 1 }; } }
  let c4, c1; try { c4 = crtStopLeg(t, h, l, c, i, n, a, ['h4']); c1 = crtStopLeg(t, h, l, c, i, n, a, ['h1', 'h4']); } catch (e) { c4 = c1 = { none: 1 }; }
  return { swing, buf, conf, rc, wait, c4, c1, ...(long ? { hunt, pull } : {}), st: +((long ? c[i] - s50 : s50 - c[i]) / a).toFixed(2), c24: t.ch24 ?? null };
}
function sweepReport(list, source) { // list of { side, base, sw }; base = live trade net R
  const fin = (x) => x && (typeof x.net === 'number' || x.skip || x.none);
  const done = list.filter(x => typeof x.base === 'number' && x.sw && fin(x.sw.swing) && fin(x.sw.buf) && fin(x.sw.conf) && fin(x.sw.rc));
  const val = (x, k) => { const v = x.sw[k]; if (k === 'rc') return x.base + (typeof v.net === 'number' ? v.net : 0); return typeof v.net === 'number' ? v.net : 0; }; // skipped (too wide / no confirm) = no trade = 0R
  const one = (a) => { if (!a.length) return { trades: 0 }; const avg = f => +(a.reduce((s, x) => s + f(x), 0) / a.length).toFixed(3), tot = f => +a.reduce((s, x) => s + f(x), 0).toFixed(1);
    const o = { trades: a.length, liveAvgR: avg(x => x.base), liveTotalR: tot(x => x.base) };
    for (const k of ['swing', 'buf', 'conf', 'rc']) o[k] = { avgR: avg(x => val(x, k)), totalR: tot(x => val(x, k)), diffR: +(avg(x => val(x, k)) - avg(x => x.base)).toFixed(3) };
    o.swing.tooWide = a.filter(x => x.sw.swing.skip === 'wide').length; o.buf.tooWide = a.filter(x => x.sw.buf.skip === 'wide').length;
    o.conf.noConfirm = a.filter(x => x.sw.conf.skipped).length;
    const legs = a.filter(x => typeof x.sw.rc.net === 'number'); o.rc.reentries = legs.length; o.rc.legWinRate = legs.length ? (legs.filter(x => x.sw.rc.net > 0).length / legs.length * 100).toFixed(1) + '%' : 'n/a';
    o.rc.stoppedFull = a.filter(x => x.base < -0.9).length;
    for (const [key, miss] of [['hunt', 'nofill'], ['pull', 'nopull']]) { // Dec 18 Paul tests (longs only); compared only on trades that have them
      const w2 = a.filter(x => fin(x.sw[key])); if (!w2.length) continue;
      const v2 = x => typeof x.sw[key].net === 'number' ? x.sw[key].net : 0, in2 = w2.filter(x => typeof x.sw[key].net === 'number' && !x.sw[key].skipped);
      o[key] = { trades: w2.length, liveAvgR: +(w2.reduce((s, x) => s + x.base, 0) / w2.length).toFixed(3), avgR: +(w2.reduce((s, x) => s + v2(x), 0) / w2.length).toFixed(3), totalR: +w2.reduce((s, x) => s + v2(x), 0).toFixed(1),
        entered: in2.length, winRate: in2.length ? (in2.filter(x => x.sw[key].net > 0).length / in2.length * 100).toFixed(1) + '%' : 'n/a', enteredAvgR: in2.length ? +(in2.reduce((s, x) => s + x.sw[key].net, 0) / in2.length).toFixed(3) : null,
        missedRan: w2.filter(x => x.sw[key].skipped === 'ran').length, [miss]: w2.filter(x => x.sw[key].skipped === miss).length };
      o[key].diffR = +(o[key].avgR - o[key].liveAvgR).toFixed(3);
    }
    const w = a.filter(x => fin(x.sw.wait)); // older log rows have no 'wait': compared only on trades that have it
    if (w.length) { const wv = x => typeof x.sw.wait.net === 'number' ? x.sw.wait.net : 0, wl = w.filter(x => typeof x.sw.wait.net === 'number' && !x.sw.wait.skipped);
      o.wait = { trades: w.length, liveAvgR: +(w.reduce((s, x) => s + x.base, 0) / w.length).toFixed(3), avgR: +(w.reduce((s, x) => s + wv(x), 0) / w.length).toFixed(3), totalR: +w.reduce((s, x) => s + wv(x), 0).toFixed(1),
        entered: wl.length, winRate: wl.length ? (wl.filter(x => x.sw.wait.net > 0).length / wl.length * 100).toFixed(1) + '%' : 'n/a',
        missedRan: w.filter(x => x.sw.wait.skipped === 'ran').length, noSweep: w.filter(x => x.sw.wait.skipped === 'nosweep').length };
      o.wait.diffR = +(o.wait.avgR - o.wait.liveAvgR).toFixed(3); } else o.wait = { trades: 0 };
    for (const key of ['c4', 'c1']) { // CRT-stop paper test (Dec 19); compared only on trades that have it, live result where it did not apply
      const w3 = a.filter(x => fin(x.sw[key])); if (!w3.length) { o[key] = { trades: 0 }; continue; }
      const v3 = x => typeof x.sw[key].net === 'number' ? x.sw[key].net : x.base, mv = w3.filter(x => typeof x.sw[key].net === 'number');
      const liveMv = mv.reduce((s2, x) => s2 + x.base, 0), crtMv = mv.reduce((s2, x) => s2 + x.sw[key].net, 0);
      o[key] = { trades: w3.length, moved: mv.length, tooWide: w3.filter(x => x.sw[key].skip === 'wide').length,
        movedLiveAvgR: mv.length ? +(liveMv / mv.length).toFixed(3) : null, movedCrtAvgR: mv.length ? +(crtMv / mv.length).toFixed(3) : null,
        saved: mv.filter(x => x.base < -0.9 && x.sw[key].net > -0.5).length, costMore: mv.filter(x => x.sw[key].net < x.base - 0.05).length,
        diffTotalR: +(crtMv - liveMv).toFixed(1), diffR: +(w3.reduce((s2, x) => s2 + v3(x) - x.base, 0) / w3.length).toFixed(3) };
    }
    return o; };
  const pump = (a) => { const o = {}; const sub = (f) => { const s = a.filter(f); return s.length ? { trades: s.length, liveAvgR: +(s.reduce((x, y) => x + y.base, 0) / s.length).toFixed(3) } : { trades: 0 }; };
    for (const cut of [5, 8, 12]) o[`moved${cut}pct`] = { skipped: sub(x => x.sw.c24 !== null && (x.side === 'LONG' ? x.sw.c24 >= cut : x.sw.c24 <= -cut)), kept: sub(x => x.sw.c24 !== null && (x.side === 'LONG' ? x.sw.c24 < cut : x.sw.c24 > -cut)) };
    for (const cut of [2, 3, 4]) o[`stretch${cut}atr`] = { skipped: sub(x => x.sw.st >= cut), kept: sub(x => x.sw.st < cut) };
    return o; };
  const L = done.filter(x => x.side === 'LONG'), S = done.filter(x => x.side === 'SHORT');
  return { source, finished: done.length, stillOpen: list.length - done.length, LONG: one(L), SHORT: one(S), pumpLONG: pump(L), pumpSHORT: pump(S),
    settings: { swbars: SW_BARS, swbuf: SW_BUF_ATR, swpad: SW_PAD_ATR, rcbars: RC_BARS, rcbuf: RC_BUF_ATR, wtbars: WT_BARS, wtbuf: WT_BUF_ATR, huntbuf: HUNT_BUF_ATR, huntstop: HUNT_STOP_ATR, swingStopLive: SWING_STOP, crtStopLive: CRT_STOP, crtsnear: CRTS_NEAR_R, crtsbuf: CRTS_BUF_ATR },
    note: 'shadow only. liveAvgR = the real alert result after fees. swing = stop under the last ' + SW_BARS + ' lows - ' + SW_BUF_ATR + ' ATR; buf = live stop + ' + SW_PAD_ATR + ' ATR further; conf = enter only if the next candle closes back in the entry zone (else 0R); rc = live trade + re-entry when a stopped trade reclaims the entry within ' + RC_BARS + ' candles. pump = live trades split by 24h move (with the trade side) and stretch from SMA50 in ATRs; a good filter has skipped liveAvgR clearly below kept. A fix is worth going live when diffR stays clearly above 0 past ~100 trades on that side. LONG hunt/pull (Dec 18, Dr. David Paul rules, paper only): hunt = limit buy just under the last ' + SW_BARS + '-candle low, stop ' + HUNT_STOP_ATR + ' ATR under it; pull = buy a red candle that dips to SMA20 but closes above SMA50, stop under its low. Not filled or TP1 ran first = 0R. enteredAvgR = average of the fills only. c4/c1 (Dec 19, CRT stop): when a 4h (c4) or 1h/4h (c1) CRT low/high sits within ' + CRTS_NEAR_R + 'R beyond the live stop, the stop goes ' + CRTS_BUF_ATR + ' ATR past it, same size and TP prices (a loss costs more than 1R). moved = trades it changed; saved = live full stop that the CRT stop survived; costMore = trades where it lost more. Worth going live when diffTotalR stays clearly above 0 past ~100 moved trades.' };
}
function fbsReport(list, source) {
  const one = (a) => { if (!a.length) return { trades: 0 }; const w = a.filter(x => x.r > 0).length, tot = a.reduce((x, y) => x + y.net, 0);
    return { trades: a.length, winRate: (w / a.length * 100).toFixed(1) + '%', grossAvgR: +(a.reduce((x, y) => x + y.r, 0) / a.length).toFixed(3), avgR: +(tot / a.length).toFixed(3), totalR: +tot.toFixed(1),
      tp1: a.filter(x => x.tp >= 1).length, tp3: a.filter(x => x.tp >= 3).length, rangeLowReached: a.filter(x => x.rangeHit).length }; };
  return { source, all: one(list), btcDown: one(list.filter(x => x.btcDown === true)), btcUp: one(list.filter(x => x.btcDown === false)),
    note: 'shadow only: failed-breakout SHORT (close back below a just-broken 20-candle high within ' + FBS_BARS + ' candles). avgR/totalR are after fees, grossAvgR before. Nothing is sent or traded. Trust it past ~100 trades.' };
}
function btcWarnReport(list, source) { // list of { side, bw: { hold, close, protect } }
  const one = (a) => { if (!a.length) return { trades: 0 }; const av = k => +(a.reduce((x, y) => x + y.bw[k], 0) / a.length).toFixed(3);
    return { trades: a.length, holdAvgR: av('hold'), closeAvgR: av('close'), protectAvgR: av('protect'), holdTotalR: +a.reduce((x, y) => x + y.bw.hold, 0).toFixed(1), closeTotalR: +a.reduce((x, y) => x + y.bw.close, 0).toFixed(1), protectTotalR: +a.reduce((x, y) => x + y.bw.protect, 0).toFixed(1) }; };
  return { source, btcPct: BTC_BOUNCE_PCT, bars: BTC_BOUNCE_BARS, SHORT: one(list.filter(x => x.side === 'SHORT')), LONG: one(list.filter(x => x.side === 'LONG')), ALL: one(list),
    note: 'shadow only: trades that got the BTC warning against them while open. hold = today\'s plan; close = close the rest at the warning candle close; protect = stop to entry if in profit, close if losing. The best action has the highest avgR. Gross R before fees; trust it past ~100 trades.' };
}
// SHADOW ONLY (Dec 11): "small-profit mode" — the user's idea: once a trade is up a small DOLLAR amount, close the WHOLE trade as
// soon as the move fades, instead of the TP1/TP2/TP3 plan. Dollars -> R with SP_RISK_USD risk per trade (default $1, as the
// user trades). Fade = after profit reached the trigger, a candle CLOSES back past the previous candle's low (long) / high (short),
// or gives back half of the best close. Exit at that close. Until then the original stop holds; TP3 still ends it.
// Several triggers are scored at once so the numbers show which amount works. Gross R before fees. Nothing live uses this.
let SP_RISK_USD = 1, SP_TRIGGERS = [0.2, 0.5, 0.8]; // &sprisk=<$> &sptrig=0.2,0.5,0.8
function smallProfitShadow(t, h, l, c, i, n) {
  const long = t.side === 'LONG', R = t.risk, out = {};
  // 'auto' = the coin's own potential: half its ATR (in R), bigger when volume is strong, the trend is strong (ADX) and BTC moves with the trade
  const f = Array.isArray(t.feat) ? t.feat : [], volX = f[3] ?? 1, adx = f[11] ?? 20, btcWith = f[13] ?? 0;
  const autoR = Math.max(0.15, Math.min(1.2, 0.5 * (t.atr || R / 2) / R * (volX >= 1.5 ? 1.25 : volX >= 1 ? 1 : 0.8) * (adx >= 30 ? 1.25 : adx >= 20 ? 1 : 0.8) * (btcWith > 0 ? 1.1 : btcWith < 0 ? 0.9 : 1)));
  for (const usd of [...SP_TRIGGERS, 'auto']) {
    const trigR = usd === 'auto' ? autoR : usd / SP_RISK_USD; let armed = false, best = -Infinity, res = null;
    for (let j = i + 1; j <= n && res === null; j++) {
      if (long ? l[j] <= t.stop : h[j] >= t.stop) { res = -1; break; }
      if (long ? h[j] >= t.tp3 : l[j] <= t.tp3) { res = t.tp3R || 3; break; }
      const hiR = long ? (h[j] - t.entry) / R : (t.entry - l[j]) / R, cR = long ? (c[j] - t.entry) / R : (t.entry - c[j]) / R;
      if (hiR >= trigR) armed = true;
      if (!armed) continue;
      best = Math.max(best, cR);
      const back = long ? c[j] < l[j - 1] : c[j] > h[j - 1];
      if ((back || (best > 0 && cR <= best / 2)) && j > i + 1) res = cR;
    }
    if (res === null) return null; // still open
    out[usd === 'auto' ? 'auto' : '$' + usd] = +res.toFixed(3);
  }
  out.autoUsd = +(autoR * SP_RISK_USD).toFixed(2); // the trigger 'auto' picked for this trade
  return out;
}
function smallProfitReport(list) { // list of { side, plan, sp: { '$0.2': R, ... } }
  const one = (a) => { if (!a.length) return { trades: 0 }; const r = { trades: a.length, planAvgR: +(a.reduce((x, y) => x + y.plan, 0) / a.length).toFixed(3) };
    r.autoTriggerAvgUsd = +(a.reduce((x, y) => x + (y.sp.autoUsd || 0), 0) / a.length).toFixed(2);
    Object.keys(a[0].sp).filter(k => k !== 'autoUsd').forEach(k => { const v = a.map(x => x.sp[k]); r[k] = { avgR: +(v.reduce((x, y) => x + y, 0) / v.length).toFixed(3), winPct: +(v.filter(x => x > 0).length / v.length * 100).toFixed(1), avgUsd: +(v.reduce((x, y) => x + y, 0) / v.length * SP_RISK_USD).toFixed(3) }; });
    return r; };
  return { LONG: one(list.filter(x => x.side === 'LONG')), SHORT: one(list.filter(x => x.side === 'SHORT')), ALL: one(list), riskUsd: SP_RISK_USD,
    note: 'shadow only: small-profit mode. Each $ trigger: once the trade is up that much (at $riskUsd risk), the WHOLE trade closes when a candle closes back past the last candle or gives back half the best close. planAvgR = today\'s TP1/TP2/TP3 plan on the same trades. auto = trigger set per trade from the coin ATR, volume, trend strength (ADX) and BTC direction. A trigger beats the plan when its avgR is higher. Gross R before fees; trust it only past ~100 trades.' };
}
function safeStopReport(list) { // list of { side, ex, sf }
  const one = (a) => { if (!a.length) return { trades: 0 }; const avg = k => +(a.reduce((x, y) => x + y[k], 0) / a.length).toFixed(3);
    return { trades: a.length, exactAvgR: avg('ex'), safeAvgR: avg('sf'), diffR: +(avg('sf') - avg('ex')).toFixed(3), safeBetter: a.filter(x => x.sf > x.ex + 1e-6).length, exactBetter: a.filter(x => x.ex > x.sf + 1e-6).length }; };
  return { LONG: one(list.filter(x => x.side === 'LONG')), SHORT: one(list.filter(x => x.side === 'SHORT')), ALL: one(list), bufferR: SAFE_BUF_R,
    note: 'shadow only: trades that reached TP1, scored with the exact moved stop (entry, then TP1) vs a safe-distance stop below the last swing (minus bufferR). diffR > 0 means the safe stop earned more. Trust it only past ~100 trades.' };
}

function change24At(c, i, barMs) {
  const back = Math.round(86400000 / barMs);
  if (!(back > 0) || i - back < 0 || !(c[i - back] > 0)) return null;
  return +((c[i] / c[i - back] - 1) * 100).toFixed(2);
}
function dumpShadow(trades) {
  const pick = (list) => { const x = scoreList(list); return { closed: x.closed, winRate: x.winRate, avgR: x.avgR, totalR: x.totalR }; };
  const longs = trades.filter(t => t.side === 'LONG' && t.ch24 !== null && t.ch24 !== undefined);
  const shorts = trades.filter(t => t.side === 'SHORT' && t.ch24 !== null && t.ch24 !== undefined);
  const out = { LONG: {}, SHORT: {} };
  for (const cut of [3, 5, 8]) {
    out.LONG[`down${cut}`] = { skipped: pick(longs.filter(t => t.ch24 <= -cut)), kept: pick(longs.filter(t => t.ch24 > -cut)) };
    out.SHORT[`up${cut}`] = { skipped: pick(shorts.filter(t => t.ch24 >= cut)), kept: pick(shorts.filter(t => t.ch24 < cut)) };
  }
  out.noData = trades.filter(t => t.ch24 === null || t.ch24 === undefined).length;
  out.note = 'shadow only: "skipped" = trades the rule WOULD have dropped (LONG on a coin down X%+ in 24h; SHORT up X%+). A good rule has skipped avgR clearly below kept avgR. Trust it only past ~50 skipped trades.';
  return out;
}

function logPick(list) {
  const rs = list.map(netR), n = rs.length, w = rs.filter(r => r > 0).length, tot = rs.reduce((a, b) => a + b, 0);
  return { closed: n, winRate: n ? +(w / n * 100).toFixed(1) + '%' : 'n/a', avgR: n ? +(tot / n).toFixed(2) : null, totalR: +tot.toFixed(1) };
}
function logDumpShadow(recs) { // same as dumpShadow, from the trade log (this timeframe), so the sample keeps growing
  const has = (r) => typeof r.c24 === 'number', out = { source: 'trade log (this timeframe, all finished trades)', LONG: {}, SHORT: {} };
  const L = recs.filter(r => r.side === 'LONG' && has(r)), S = recs.filter(r => r.side === 'SHORT' && has(r));
  for (const cut of [3, 5, 8]) {
    out.LONG[`down${cut}`] = { skipped: logPick(L.filter(r => r.c24 <= -cut)), kept: logPick(L.filter(r => r.c24 > -cut)) };
    out.SHORT[`up${cut}`] = { skipped: logPick(S.filter(r => r.c24 >= cut)), kept: logPick(S.filter(r => r.c24 < cut)) };
  }
  out.noData = recs.filter(r => !has(r)).length;
  out.note = 'shadow only: "skipped" = trades the rule WOULD have dropped (LONG on a coin down X%+ in 24h; SHORT up X%+). A good rule has skipped avgR clearly below kept avgR. Trust it only past ~50 skipped trades.';
  return out;
}
// Dec 19 PAPER ONLY: bandit-style stake allocator. Each "arm" = one kind of trade (trigger + side, e.g. 'SMA SHORT', 'PULL LONG').
// Before every logged trade it sets a stake from that arm's OWN earlier trades only (recent ones count more, half-life BANDIT_HL trades):
// stake = 1 + 2 x decayed avg net R, kept between 0.5x and 1.5x, and plain 1x until the arm has 20 trades. Never 0, so a cold arm keeps being tried.
// flatR = what the log actually made at 1x; banditR = the same trades at the stakes it would have set. Used live from Dec 19 (BANDIT_LIVE, see banditStake).
let BANDIT_HL = 50;
// Dec 19 (later) LIVE, owner's choice, 15m and 30m: the "Reinforced model". Each new alert gets its arm's stakeNow from banditShadow
// (0.5x-1.5x, 1x until the arm has 20 trades). The entry card shows it and the $ risk is scaled by it; auto-trade (15m) risks
// stake x the normal amount (capped by lib/autotrade.js). &bandit=0 (or env BANDIT_LIVE=0) goes back to flat 1x stakes.
let BANDIT_LIVE = true;
function banditStake(rep, x) {
  const name = (x.kind || 'SMA') + ' ' + x.side, a = rep && rep.arms ? rep.arms[name] : null;
  return { arm: name, stake: a ? a.stakeNow : 1, trades: a ? a.trades : 0, recentAvgR: a ? a.recentAvgR : 0 };
}
function banditShadow(recs) {
  const L = recs.filter(r => r.side && typeof r.t === 'number').sort((a, b) => a.t - b.t), arms = {}, dk = Math.pow(0.5, 1 / BANDIT_HL);
  let flat = 0, band = 0, n = 0;
  for (const r of L) {
    const name = (r.k || 'SMA') + ' ' + r.side, a = arms[name] || (arms[name] = { n: 0, sw: 0, sr: 0, flatR: 0, banditR: 0 });
    const avg = a.sw > 0 ? a.sr / a.sw : 0, w = a.n < 20 ? 1 : Math.max(0.5, Math.min(1.5, 1 + 2 * avg)), R = netR(r);
    flat += R; band += w * R; n++; a.flatR += R; a.banditR += w * R;
    a.sr = a.sr * dk + R; a.sw = a.sw * dk + 1; a.n++;
  }
  const out = { trades: n, flatR: +flat.toFixed(1), banditR: +band.toFixed(1), diffR: +(band - flat).toFixed(1), arms: {} };
  for (const [k, a] of Object.entries(arms)) { const avg = a.sw > 0 ? a.sr / a.sw : 0; out.arms[k] = { trades: a.n, recentAvgR: +avg.toFixed(3), stakeNow: a.n < 20 ? 1 : +Math.max(0.5, Math.min(1.5, 1 + 2 * avg)).toFixed(2), flatR: +a.flatR.toFixed(1), banditR: +a.banditR.toFixed(1) }; }
  out.note = (BANDIT_LIVE ? 'LIVE (Reinforced model): new alerts and 15m auto-trade use stakeNow. ' : 'paper only: ') + 'bandit-style stakes per trade kind (0.5x-1.5x, from each kind\'s recent net R, half-life ' + BANDIT_HL + ' trades). diffR > 0 = the stakes would have earned more than flat 1x. stakeNow = what it would use on the next trade. Trust it past a few hundred trades per arm.';
  return out;
}
function logPatternShadow(recs) { // same as patternShadow, from the trade log; only trades logged with pattern tags count
  const tagged = recs.filter(r => Array.isArray(r.p)), out = { source: 'trade log (this timeframe)', taggedTrades: tagged.length };
  for (const name of PATTERN_NAMES) {
    out[name] = {};
    for (const sd of ['LONG', 'SHORT']) {
      const l = tagged.filter(r => r.side === sd);
      out[name][sd] = { with: logPick(l.filter(r => r.p.includes(name))), without: logPick(l.filter(r => !r.p.includes(name))) };
    }
  }
  out.note = 'shadow only: nothing is filtered. Counts start when pattern tags began to be saved. Trust a gap only past ~100 trades WITH the pattern.';
  return out;
}
// SHADOW ONLY (Dec 11): "trend context" filters, after FIL/TIA 30m shorts (skip-labelled) were stopped on coins that had climbed all day
// while SOL/BTC shorts (same skip label) ran to TP3 in a downtrend. Uses entry features already saved with every trade, so the
// whole trade log is scored at once. Rules are written in the trade's direction (for a SHORT "against" = price went UP):
//   against  : price moved against the trade over the last 12 candles (feature 'momentum' < 0)
//   against1 : ...by more than 1 ATR (a strong rally into a short / dump into a long)
//   smaFlat  : SMA20 not yet sloping the trade's way over the last 5 candles (feature 'slope' <= 0)
//   btcAgainst: BTC moved >= TS_BTC% against the trade over the BTC guard look-back (feature 'btcRet')
//   any      : skipped if ANY of against / smaFlat / btcAgainst is true
// "skipped" = trades the rule WOULD drop. A good rule has skipped avgR clearly below kept avgR. Nothing live uses this.
let TS_BTC = 0.5; // &tsbtc=<%>
//   noStructure: no lower highs AND lower lows (short) / higher highs AND higher lows (long): the last 12 candles vs the 12 before.
//                Saved per trade from Dec 11 (field ms), so the trade-log sample starts small; the replay has it at once.
const TREND_RULES = {
  against: x => x.f[7] < 0,
  against1: x => x.f[7] < -1,
  smaFlat: x => x.f[6] <= 0,
  btcAgainst: x => x.f.length > 13 && x.f[13] <= -TS_BTC,
  noStructure: x => x.ms === 0,
  any: x => x.f[7] < 0 || x.f[6] <= 0 || (x.f.length > 13 && x.f[13] <= -TS_BTC),
  anyPlusStructure: x => x.f[7] < 0 || x.f[6] <= 0 || (x.f.length > 13 && x.f[13] <= -TS_BTC) || x.ms === 0,
};
// 1 = trend structure already in the trade's direction (short: lower highs and lower lows; long: higher highs and higher lows), 0 = not, null = too few candles
function structureAt(side, h, l, i, w = 12) {
  if (i - 2 * w + 1 < 0) return null;
  let hA = -Infinity, lA = Infinity, hB = -Infinity, lB = Infinity;
  for (let k = i - 2 * w + 1; k <= i - w; k++) { hA = Math.max(hA, h[k]); lA = Math.min(lA, l[k]); }
  for (let k = i - w + 1; k <= i; k++) { hB = Math.max(hB, h[k]); lB = Math.min(lB, l[k]); }
  return side === 'SHORT' ? (hB < hA && lB < lA ? 1 : 0) : (hB > hA && lB > lA ? 1 : 0);
}
function followShadow(rows, source) { // rows: { side, fo, r } with r = net R. Shorts only.
  const ok = rows.filter(x => x.side === 'SHORT' && x.fo && typeof x.fo.corr === 'number' && typeof x.r === 'number');
  const pick = (a) => { const n = a.length, w = a.filter(x => x.r > 0).length, tot = a.reduce((s, x) => s + x.r, 0);
    return { closed: n, winRate: n ? +(w / n * 100).toFixed(1) + '%' : 'n/a', avgR: n ? +(tot / n).toFixed(2) : null, totalR: +tot.toFixed(1) }; };
  const up = (x) => x.fo.bu >= FOL_BTC_UP, fol = (x) => x.fo.corr >= FOL_CORR, weak = (x) => typeof x.fo.cu === 'number' && x.fo.cu < x.fo.bu - 0.5;
  return { source, rule: { on: FOL_ON, corr: FOL_CORR, btcUpPct: FOL_BTC_UP, corrBars: FOL_BARS, btcBars: FOL_BTC_BARS },
    allShorts: pick(ok), ruleBlocks: pick(ok.filter(x => up(x) && fol(x))), ruleKeeps: pick(ok.filter(x => !(up(x) && fol(x)))),
    btcRising: { followers: pick(ok.filter(x => up(x) && fol(x))), independent: pick(ok.filter(x => up(x) && !fol(x))), independentAndLagging: pick(ok.filter(x => up(x) && !fol(x) && weak(x))) },
    btcNotRising: { followers: pick(ok.filter(x => !up(x) && fol(x))), independent: pick(ok.filter(x => !up(x) && !fol(x))) },
    note: 'BTC-follower rule for shorts. ruleBlocks = shorts the live rule would have skipped (they were only tagged in this history). independentAndLagging = BTC rising but the coin moved at least 0.5% less than BTC: the short candidates to favour. Trust it past ~100 blocked trades.' };
}
function structDepth(rows, source) { // rows: { side, mw, mwW, ms, r }. Shorts and longs, per look-back window
  const pick = (a) => { const n = a.length, w = a.filter(x => x.r > 0).length, tot = a.reduce((s, x) => s + x.r, 0);
    return { closed: n, winRate: n ? +(w / n * 100).toFixed(1) + '%' : 'n/a', avgR: n ? +(tot / n).toFixed(2) : null, totalR: +tot.toFixed(1) }; };
  const out = { source, windows: STRUCT_WINDOWS };
  for (const sd of ['SHORT', 'LONG']) {
    out[sd] = {};
    for (const W of STRUCT_WINDOWS) {
      const tag = x => { if (Array.isArray(x.mw) && Array.isArray(x.mwW)) { const k = x.mwW.indexOf(W); if (k >= 0 && (x.mw[k] === 0 || x.mw[k] === 1)) return x.mw[k]; } return W === 12 && (x.ms === 0 || x.ms === 1) ? x.ms : null; };
      const L = rows.filter(x => x.side === sd && typeof x.r === 'number' && tag(x) !== null);
      const sk = pick(L.filter(x => tag(x) === 0)), kp = pick(L.filter(x => tag(x) === 1));
      out[sd]['w' + W] = { skipped: sk, kept: kp, edgeR: sk.avgR !== null && kp.avgR !== null ? +(kp.avgR - sk.avgR).toFixed(2) : null };
    }
  }
  out.note = 'depth test, paper only: the structure rule (skip when there are no lower highs AND lower lows for a short / higher highs AND higher lows for a long) at different look-backs. edgeR = kept avgR minus skipped avgR: the window with the biggest edge, while still keeping enough trades, is the best. The live rule uses 12. w12 counts all tagged trades; the other windows count trades saved from Dec 19 on. Trust a window past ~100 skipped trades.';
  return out;
}
function trendShadow(rows, source) { // rows: { side, f, r } with r = net R
  const ok = rows.filter(x => Array.isArray(x.f) && x.f.length > 7 && typeof x.r === 'number');
  const pick = (a) => { const n = a.length, w = a.filter(x => x.r > 0).length, tot = a.reduce((s, x) => s + x.r, 0);
    return { closed: n, winRate: n ? +(w / n * 100).toFixed(1) + '%' : 'n/a', avgR: n ? +(tot / n).toFixed(2) : null, totalR: +tot.toFixed(1) }; };
  const out = { source, btcPct: TS_BTC };
  for (const sd of ['SHORT', 'LONG']) {
    const L = ok.filter(x => x.side === sd); out[sd] = { all: pick(L) };
    for (const [name, rule] of Object.entries(TREND_RULES)) {
      const M = name === 'noStructure' || name === 'anyPlusStructure' ? L.filter(x => x.ms === 0 || x.ms === 1) : L; // structure rules: only trades that have the tag
      out[sd][name] = { skipped: pick(M.filter(x => rule(x))), kept: pick(M.filter(x => !rule(x))) };
    }
  }
  out.note = 'shadow only: trend-context filters. against = price moved against the trade over the last 12 candles (a rally into a short); against1 = by more than 1 ATR; smaFlat = SMA20 not sloping the trade\'s way; btcAgainst = BTC moved btcPct% against the trade; any = any of the three; noStructure = no lower highs + lower lows (short) / higher highs + higher lows (long) over the last 12 vs previous 12 candles; anyPlusStructure = any of the four (structure rules count only trades saved with the tag). A good rule has skipped avgR clearly below kept avgR. Trust it past ~100 skipped trades.';
  return out;
}
// SHADOW ONLY (Dec 14): STRUCTURE CONTEXT, saved with every trade (field sx) so the trade log builds stats over weeks. Nothing is filtered.
// From the KITEUSDT 15m short (range breakdown -> bear flag / descending triangle on equal lows; TP2 sat on the equal lows and stalled there).
//   es : EMA20 < EMA50 < EMA200 with the close beyond EMA20, all three sloping the trade's way over 5 candles (long: mirror). 1/0, null < 200 candles
//   pz : where the nearest equal-lows (short) / equal-highs (long) liquidity pool sits on the way to target:
//        0 none, 1 before TP1, 2 TP1-TP2, 3 TP2-TP3, 4 beyond TP3 (within 5R); pr = its distance from entry in R
//   sb : an equal-highs (short) / equal-lows (long) pool sits just beyond the stop (within 0.5R) = stop-hunt risk. 1/0
//   lh : lower highs in a row before entry (short) / higher lows in a row (long), from 2-candle swing points over the last 48 candles
//   pb : what price did when it first reached that pool after entry: 1 = a candle CLOSED through it within 4 candles (continuation),
//        0 = only wicked it and closed back (reversal risk), null = pool never reached / no pool
//   ex/tr: scale-out R as traded vs the same trade with the stop TRAILED after TP1 behind each new lower high (short) / higher low (long)
//        + SX_BUF R (never looser than the normal stop move). Gross R. null while running.
let SX_TOL = 0.15, SX_BUF = 0.1; // &sxtol=<ATR fraction for "equal">, &sxbuf=<R behind the trailed swing>
function emaSeries(c, p) { const k = 2 / (p + 1), out = new Array(c.length).fill(null); let e = null;
  for (let j = 0; j < c.length; j++) { e = e === null ? c[j] : c[j] * k + e * (1 - k); if (j >= p - 1) out[j] = e; } return out; }
const isPivHi = (h, k) => k >= 2 && k + 2 < h.length && h[k] > h[k - 1] && h[k] > h[k - 2] && h[k] >= h[k + 1] && h[k] >= h[k + 2];
const isPivLo = (l, k) => k >= 2 && k + 2 < l.length && l[k] < l[k - 1] && l[k] < l[k - 2] && l[k] <= l[k + 1] && l[k] <= l[k + 2];
function pools(arr, isPiv, i, tol, back = 96) { // groups of 2+ swing points (confirmed by candle i) within tol of each other -> pool level = their average
  const pts = []; for (let k = Math.max(2, i - back); k <= i - 2; k++) if (isPiv(arr, k)) pts.push(arr[k]);
  const out = [];
  pts.forEach((p, a) => { const grp = pts.filter(q => Math.abs(q - p) <= tol); if (grp.length >= 2) out.push(grp.reduce((s, q) => s + q, 0) / grp.length); });
  return out;
}
function structCtx(t, h, l, c, i, n, ema, atrNow) {
  const long = t.side === 'LONG', R = t.risk, e = t.entry, tol = Math.max(atrNow * SX_TOL, e * 0.0005), dir = long ? 1 : -1;
  const sx = {};
  // EMA stack
  const [a, b, d] = ema, okI = i >= 200 + 5 && a[i] !== null && d[i - 5] !== null;
  sx.es = !okI ? null : long ? +(c[i] > a[i] && a[i] > b[i] && b[i] > d[i] && a[i] > a[i - 5] && b[i] > b[i - 5] && d[i] > d[i - 5])
    : +(c[i] < a[i] && a[i] < b[i] && b[i] < d[i] && a[i] < a[i - 5] && b[i] < b[i - 5] && d[i] < d[i - 5]);
  // liquidity pool on the way to target (short: equal lows below entry)
  const ahead = pools(long ? h : l, long ? isPivHi : isPivLo, i, tol).map(p => dir * (p - e) / R).filter(r => r > 0.1 && r <= 5).sort((x, y) => x - y);
  const tp3R = t.tp3R || 3;
  if (!ahead.length) sx.pz = 0; else { const r = ahead[0]; sx.pr = +r.toFixed(2); sx.pz = r < 1 ? 1 : r < 2 ? 2 : r < tp3R ? 3 : 4; }
  // pool just beyond the stop
  const behind = pools(long ? l : h, long ? isPivLo : isPivHi, i, tol).map(p => -dir * (p - e) / R).filter(r => r >= 0.7 && r <= 1.5);
  sx.sb = behind.length ? 1 : 0;
  // lower highs (short) / higher lows (long) in a row
  const sw = []; for (let k = Math.max(2, i - 48); k <= i - 2; k++) if (long ? isPivLo(l, k) : isPivHi(h, k)) sw.push(long ? l[k] : h[k]);
  let lh = 0; for (let m = sw.length - 1; m > 0; m--) { if (long ? sw[m] > sw[m - 1] : sw[m] < sw[m - 1]) lh++; else break; }
  sx.lh = lh;
  // reaction at the pool after entry
  sx.pb = null;
  if (sx.pz > 0) {
    const lvl = e + dir * sx.pr * R, last = t.events.length ? t.events[t.events.length - 1].idx : n;
    for (let j = i + 1; j <= Math.min(n, last); j++) {
      if (long ? h[j] >= lvl : l[j] <= lvl) {
        if (j + 3 > n) break; // not enough candles yet to judge
        let thru = 0; for (let k = j; k <= j + 3; k++) if (long ? c[k] > lvl + tol * 0.5 : c[k] < lvl - tol * 0.5) { thru = 1; break; }
        sx.pb = thru; break;
      }
    }
  }
  // trailed-stop shadow
  const tr = trailShadow(t, h, l, i, n, R);
  if (tr) { sx.ex = tr.ex; sx.tr = tr.tr; }
  return sx;
}
function trailShadow(t, h, l, i, n, R) {
  const e1 = t.events.find(x => x.type === 'TP1' && !x.forming); if (!e1) return null;
  const long = t.side === 'LONG', tps = [t.tp1, t.tp2, t.tp3], tpR = [1, 2, t.tp3R || 3].map(x => x * tpOfRisk(t));
  const run = (trail) => {
    const j1 = e1.idx; let tp = 0;
    tps.forEach((lv, m) => { if (long ? h[j1] >= lv : l[j1] <= lv) tp = Math.max(tp, m + 1); });
    let booked = 0; for (let m = 0; m < tp; m++) booked += tpR[m] / 3;
    if (tp >= 3) return booked;
    let stop = t.stop;
    const tighten = (ns) => { if (long ? ns > stop : ns < stop) stop = ns; };
    const moveTp = () => { if (smOf(t.side) > 0) tighten(smOf(t.side) === 1 && tp >= 2 ? t.tp1 : t.entry); };
    moveTp();
    for (let j = j1 + 1; j <= n; j++) {
      if (trail) { const k = j - 3; if (k > i && (long ? isPivLo(l, k) : isPivHi(h, k))) tighten(long ? l[k] - SX_BUF * R : h[k] + SX_BUF * R); } // swing k is confirmed by closed candles k+1, k+2 -> used from candle k+3 (no look-ahead)
      if (long ? l[j] <= stop : h[j] >= stop) return booked + (3 - tp) / 3 * ((long ? stop - t.entry : t.entry - stop) / R);
      let reached = tp; tps.forEach((lv, m) => { if (long ? h[j] >= lv : l[j] <= lv) reached = Math.max(reached, m + 1); });
      if (reached > tp) { for (let m = tp; m < reached; m++) booked += tpR[m] / 3; tp = reached; if (tp >= 3) return booked; moveTp(); }
    }
    return null;
  };
  const ex = run(false), tr = run(true);
  return ex === null || tr === null ? null : { ex: +ex.toFixed(3), tr: +tr.toFixed(3) };
}
function structReport(rows, source) { // rows: { side, sx, r (net R), cost }
  const ok = rows.filter(x => x.sx && typeof x.r === 'number');
  const pick = (a) => { const n = a.length, w = a.filter(x => x.r > 0).length, tot = a.reduce((s, x) => s + x.r, 0);
    return { closed: n, winRate: n ? +(w / n * 100).toFixed(1) + '%' : 'n/a', avgR: n ? +(tot / n).toFixed(2) : null, totalR: +tot.toFixed(1) }; };
  const out = { source, tagged: ok.length };
  for (const sd of ['LONG', 'SHORT']) {
    const L = ok.filter(x => x.side === sd), o = out[sd] = { all: pick(L) };
    o.emaStack = { yes: pick(L.filter(x => x.sx.es === 1)), no: pick(L.filter(x => x.sx.es === 0)) };
    o.poolAhead = { none: pick(L.filter(x => x.sx.pz === 0)), beforeTp1: pick(L.filter(x => x.sx.pz === 1)), tp1toTp2: pick(L.filter(x => x.sx.pz === 2)), tp2toTp3: pick(L.filter(x => x.sx.pz === 3)), beyondTp3: pick(L.filter(x => x.sx.pz === 4)) };
    o.poolBehindStop = { yes: pick(L.filter(x => x.sx.sb === 1)), no: pick(L.filter(x => x.sx.sb === 0)) };
    o.swingsInRow = { '0': pick(L.filter(x => x.sx.lh === 0)), '1': pick(L.filter(x => x.sx.lh === 1)), '2': pick(L.filter(x => x.sx.lh === 2)), '3plus': pick(L.filter(x => x.sx.lh >= 3)) };
    o.atPool = { closedThrough: pick(L.filter(x => x.sx.pb === 1)), wickedOnly: pick(L.filter(x => x.sx.pb === 0)) };
    const T = L.filter(x => typeof x.sx.tr === 'number' && typeof x.sx.ex === 'number'), m = (f) => T.length ? +(T.reduce((s, x) => s + f(x), 0) / T.length).toFixed(3) : null;
    o.trailAfterTp1 = { trades: T.length, normalAvgR: m(x => x.sx.ex - x.cost), trailedAvgR: m(x => x.sx.tr - x.cost), better: T.filter(x => x.sx.tr > x.sx.ex + 1e-9).length, worse: T.filter(x => x.sx.tr < x.sx.ex - 1e-9).length };
  }
  out.note = 'shadow only, nothing filtered. emaStack = EMA20/50/200 stacked and sloping the trade\'s way; poolAhead = nearest equal lows (short) / equal highs (long) between entry and 5R; poolBehindStop = equal highs (short) / lows (long) 0.7-1.5R beyond entry (stop-hunt risk); swingsInRow = lower highs (short) / higher lows (long) in a row before entry; atPool = first touch of that pool: closed through within 4 candles vs only wicked; trailAfterTp1 = trades that reached TP1: normal stop moves vs stop trailed behind each new swing (net R). Trust a gap past ~100 trades per bucket. CAUTION (Dec 18): atPool closedThrough/wickedOnly is only known AFTER entry (the pool is ahead of the entry), so it is not an entry filter; use it for TP placement only.';
  return out;
}
const PATTERN_NAMES = ['double', 'triple', 'flag', 'pennant', 'hs', 'triangle', 'wedge', 'rectangle', 'cup', 'pin', 'engulf', 'star', 'tweezer', 'soldiers', 'marubozu', 'inside3', 'doji', 'crt1h', 'crt4h'];
function patternShadow(trades) {
  const out = {};
  for (const name of PATTERN_NAMES) {
    out[name] = {};
    for (const sd of ['LONG', 'SHORT']) {
      const list = trades.filter(t => t.side === sd);
      const w = scoreList(list.filter(t => (t.pat || []).includes(name))), wo = scoreList(list.filter(t => !(t.pat || []).includes(name)));
      out[name][sd] = { with: { closed: w.closed, winRate: w.winRate, avgR: w.avgR, totalR: w.totalR }, without: { closed: wo.closed, winRate: wo.winRate, avgR: wo.avgR, totalR: wo.totalR } };
    }
  }
  out.note = 'shadow only: live trades tagged with patterns at entry; nothing is filtered. pin/engulf/star/tweezer/soldiers/marubozu/inside3/doji are candle signals (confirmation, not triggers). crt1h/crt4h = Candle Range Theory: the previous 1h/4h candle high (short) or low (long) was swept and price closed back inside its range, target not yet reached. Trust a gap only past ~100 trades WITH the pattern.';
  return out;
}

// ---- BLOCKED-SETUP SHADOW (Dec 20, paper only, nothing is filtered or sent). Replays the loaded candles and follows every SMA20-cross / DI-cross
// setup that the basic entry filters BLOCKED (falling ADX, weak ADX, weak volume, against SMA50, against the DI direction, stop too wide, no breakout when the break rule is on)
// as if it had been taken, and scores it the same way as the setups that PASSED those filters, so the two can be compared.
// Same entry (signal close), swing stop, TP1/TP2/TP3 in thirds, stop moves and time stop as the live plan; net R after fees.
// Since Dec 20 every live entry filter is a tested reason (nothing is left out), so 'passed' = setups the live scan would really have taken.
// One setup per coin and side at a time. Recomputed on every scan from the loaded candles (~5 days on 15m), so it needs no waiting.
function blockedReplay(sym, h, l, c, v, ct, dm, n, useTrend, volX, htf, btc, op, btcMom, barMs, emaS) {
  const out = [], P = 14, A = new Array(c.length).fill(null);
  let run = 0;
  for (let k = 1; k <= P && k < c.length; k++) run += Math.max(h[k] - l[k], Math.abs(h[k] - c[k - 1]), Math.abs(l[k] - c[k - 1]));
  if (c.length > P) { run /= P; A[P] = run; for (let k = P + 1; k < c.length; k++) { run = (run * (P - 1) + Math.max(h[k] - l[k], Math.abs(h[k] - c[k - 1]), Math.abs(l[k] - c[k - 1]))) / P; A[k] = run; } }
  const busy = { LONG: -1, SHORT: -1 };
  for (let i = 60; i < n; i++) {
    wideAt(ct[i]);
    const smaNow = sma(c, 20, i), smaPrev = sma(c, 20, i - 1);
    let side = null, kind = 'SMA';
    if (c[i - 1] <= smaPrev && c[i] > smaNow) side = 'LONG';
    if (c[i - 1] >= smaPrev && c[i] < smaNow) side = 'SHORT';
    if (!side && DI_SIGNAL && dm.adx[i] !== null && dm.pdi[i - 1] !== null) {
      kind = 'DI';
      if (dm.pdi[i - 1] <= dm.mdi[i - 1] && dm.pdi[i] > dm.mdi[i]) side = 'LONG';
      if (dm.pdi[i - 1] >= dm.mdi[i - 1] && dm.pdi[i] < dm.mdi[i]) side = 'SHORT';
    }
    // Dec 20 (owner: "add retest to blockedShadow"): the break-and-retest trigger, same as the live scan (only on candles with no SMA20/DI
    // signal; a filtered retest is kept as a blocked setup with its reason, scored with the stop it would have had)
    let rt = null;
    if (!side && (NR.LONG.retest || NR.SHORT.retest) && A[i] > 0) for (const sd of ['LONG', 'SHORT']) {
      if (i <= busy[sd]) continue;
      let r0 = null; try { r0 = retestSignalAt(sd, h, l, c, op, i, A[i]); } catch (e) {}
      if (r0 && (r0.side || !rt) && (r0.side || r0.risk > 0)) { rt = Object.assign({ sd }, r0); if (r0.side) break; }
    }
    if (rt) { side = rt.sd; kind = 'RETEST'; }
    if (!side || i <= busy[side] || !(A[i] > 0)) continue;
    const entry = c[i], a = A[i], dir = side === 'LONG' ? 1 : -1;
    let risk = rt ? rt.risk : swingRisk(side, h, l, i, a, entry, STOP_ATR * wx(side) * a);
    if (!rt && MIN_STOP_PCT > 0 && risk / entry * 100 < MIN_STOP_PCT * wx(side)) risk = entry * MIN_STOP_PCT * wx(side) / 100;
    const s50 = sma(c, 50, i), a0 = dm.adx[i], a3 = dm.adx[i - 3];
    // Dec 20: pattern stop / measured-move target (&lstop / &lmm, &sstop / &smm), same as the live levelsFromBreak: a too-small measured move is a filter,
    // and when the setup clears it, it is scored with the live plan's pattern stop and measured TP3
    let tp3R = rt && rt.side ? rt.tp3R || 3 : 3, mmFail = !!(rt && rt.mmFail), pWide = !!(rt && rt.wide), mmR = rt ? rt.mmR : null;
    const useLv = NR[side].pstop || NR[side].mm;
    if (!rt && (useLv || PAPER_SET.has((side === 'LONG' ? 'l' : 's') + 'mm')) && i > BREAKOUT_LOOKBACK) { // with the mm rule off, levels are still worked out for its paper test
      let lv = null; try { lv = levelsFromBreak(side, h, l, c, i, a, null); } catch (e) {}
      if (lv && lv.side) { mmR = lv.mmR; if (useLv) { risk = lv.risk; tp3R = lv.tp3R || 3; } }
      else if (lv && lv.filtered && useLv) { if (lv.mmFail) mmFail = true; else if (lv.wide) pWide = true; }
    }
    const fails = [], pf = []; // pf (Dec 20): PAPER filters = rules switched off on purpose that this setup would fail; scored, never counted as a block // every live filter this setup fails, in the order the live scan checks them (the first one is the reason the scan reports)
    // Dec 20: every live entry filter is tracked (owner: "any filter that is being used is being tracked"). Same switches as the live scan, so a filter that is off is not counted.
    if (btcMom && sym !== 'BTCUSDT') { const m = btcMom.stateAt(ct[i]); if (m) {
      if (BTC_VOL_X > 0 && m.volX !== null && m.volX >= BTC_VOL_X && (BTC_VOL_MODE === 'all' || (side === 'SHORT' && m.ret > 0) || (side === 'LONG' && m.ret < 0) || m.ret === 0)) fails.push('BTC volatility spike');
      if (side === 'SHORT' && BTC_BOUNCE_PCT > 0 && m.ret >= BTC_BOUNCE_PCT) fails.push('BTC bouncing');
      if (side === 'SHORT' && BTC_GREEN_ATR > 0 && m.bodyAtr >= BTC_GREEN_ATR) fails.push('BTC strong green candle');
    } }
    if (side === 'LONG' && btc && sym !== 'BTCUSDT' && btc.dirAt(ct[i]) === 'SHORT') (BTC_SMA_PAPER ? pf : fails).push('BTC below SMA50');
    if (htf) { const hs = htf.dirAt(ct[i]); if (hs === 'FLAT' && HTF_FLAT_PAPER.includes(side)) pf.push('HTF trend flat'); else if (hs && hs !== side) (hs !== 'FLAT' && HTF_AGAINST_PAPER.includes(side) ? pf : fails).push(hs === 'FLAT' ? 'HTF trend flat' : 'against HTF trend'); }
    if (NO_SMA_LONG && side === 'LONG' && kind === 'SMA') fails.push('SMA cross long (off on this timeframe)');
    if (kind === 'SMA') {
      if (useTrend && (side === 'LONG' ? c[i] < s50 : c[i] > s50)) fails.push('against SMA50');
      if (v && volX > 0) { const av = v.slice(i - 20, i).reduce((x, y) => x + y, 0) / 20; if (av > 0 && v[i] < av * volX) fails.push('weak volume'); }
      if (NR[side].brk && i > BREAKOUT_LOOKBACK && breakGate(side, h, l, c, i)) fails.push('no breakout'); // Dec 20: the lbreak/sbreak rule (close not past the N-candle high/low, or wrong-colour candle)
      if (pWide || (MAX_STOP_PCT > 0 && risk / entry * 100 > MAX_STOP_PCT * wx(side))) fails.push('stop too wide');
      if (mmFail) fails.push('measured move too small');
      if (a0 === null) continue;
      if (ADX_DIR && dm.pdi[i] !== null && (side === 'LONG' ? dm.pdi[i] <= dm.mdi[i] : dm.mdi[i] <= dm.pdi[i])) fails.push('against DI direction');
      if (ADX_MIN > 0 && a0 < ADX_MIN) fails.push('SMA weak ADX');
      if (ADX_RISING && a3 !== null && a0 <= a3) fails.push('SMA falling ADX');
    } else if (kind === 'RETEST') { // live: stop cap / measured move from the retest levels, then the same ADX gate as the SMA20 cross
      if (pWide || (MAX_STOP_PCT > 0 && risk / entry * 100 > MAX_STOP_PCT * wx(side))) fails.push('stop too wide');
      if (mmFail) fails.push('measured move too small');
      if (a0 === null) continue;
      if (ADX_DIR && dm.pdi[i] !== null && (side === 'LONG' ? dm.pdi[i] <= dm.mdi[i] : dm.mdi[i] <= dm.pdi[i])) fails.push('against DI direction');
      if (ADX_MIN > 0 && a0 < ADX_MIN) fails.push('SMA weak ADX');
      if (ADX_RISING && a3 !== null && a0 <= a3) fails.push('SMA falling ADX');
    } else {
      if (a0 < DI_ADX_MIN) fails.push('DI weak ADX');
      if (a3 !== null && a0 <= a3) fails.push('DI falling ADX');
      if (useTrend && (side === 'LONG' ? c[i] < s50 : c[i] > s50)) fails.push('against SMA50');
      if (NR[side].brk && i > BREAKOUT_LOOKBACK && breakGate(side, h, l, c, i)) fails.push('no breakout'); // Dec 20: same break rule as the live DI trigger
      if (pWide || (MAX_STOP_PCT > 0 && risk / entry * 100 > MAX_STOP_PCT * wx(side))) fails.push('stop too wide');
      if (mmFail) fails.push('measured move too small');
    }
    if (RALLY_SHORT && side === 'SHORT' && c[i] > c[i - 12]) fails.push('rally into short');
    if (FOL_ON && side === 'SHORT' && btcMom && sym !== 'BTCUSDT') { let fo = null; try { fo = btcMom.follow(ct, c, i, FOL_BARS, FOL_BTC_BARS); } catch (e) {} if (fo && fo.bu >= FOL_BTC_UP && fo.corr >= FOL_CORR) fails.push('BTC follower while BTC rises'); }
    if (side === 'SHORT' && SHORT_BODY_MAX > 0 && op && (op[i] - c[i]) / a > SHORT_BODY_MAX) fails.push('big red candle');
    if (VOL_MAX > 0 && v && (VOL_MAX_SIDE === 'BOTH' || side === VOL_MAX_SIDE)) { const av = v.slice(i - 20, i).reduce((x, y) => x + y, 0) / 20; if (av > 0 && v[i] / av >= VOL_MAX) fails.push('volume spike'); }
    let pat = []; try { pat = [...patternsAt(side, h, l, c, i, op), ...(barMs ? crtTags(side, h, l, c, ct, i, barMs) : [])]; } catch (e) {}
    if (side === 'SHORT' && CRT1H_SHORT && !pat.includes('crt1h')) fails.push('no 1h CRT sweep');
    if (side === 'LONG' && EMA_STACK_LONG && emaS) { const [e1, e2, e3] = emaS; if (i >= 205 && e1[i] !== null && e3[i - 5] !== null && !(c[i] > e1[i] && e1[i] > e2[i] && e2[i] > e3[i] && e1[i] > e1[i - 5] && e2[i] > e2[i - 5] && e3[i] > e3[i - 5])) fails.push('no EMA up-stack'); }
    if (side === 'SHORT' && NO_CRT4H_SHORT && pat.includes('crt4h')) fails.push('after 4h CRT sweep');
    if (side === 'SHORT' && BADPAT_SHORT && BAD_SHORT_PATTERNS.some(p => pat.includes(p))) fails.push('bad short pattern');
    if (side === 'SHORT' && STRUCT_SHORT) { let ms = null; try { ms = structureAt(side, h, l, i); } catch (e) {} if (ms === 0 && !(CRT1H_PASS && pat.includes('crt1h'))) fails.push('no lower highs/lows'); }
    // Dec 20 paper tests of rules moved off live (owner: "losing filters to paper test"): same definition as the live rule
    const pk = side === 'LONG' ? 'l' : 's';
    if (kind !== 'RETEST' && PAPER_SET.has(pk + 'break') && !NR[side].brk && i > BREAKOUT_LOOKBACK && breakGate(side, h, l, c, i)) pf.push('no breakout');
    if (barMs && crtAgainst(side, h, l, c, ct, i, barMs)) pf.push('4h CRT sweep against'); // Dec 22 paper
    if (isNear50(side, [0, 0, 0, 0, 0, (c[i] - s50) / a], barMs)) pf.push('close above SMA50'); // Dec 22 paper
    if (PAPER_SET.has(pk + 'mm') && !NR[side].mm && mmR != null && mmR < MM_MIN_R) pf.push('measured move too small');
    if (side === 'SHORT' && !STRUCT_SHORT) { let ms = null; try { ms = structureAt(side, h, l, i); } catch (e) {} if (ms === 0 && !(CRT1H_PASS && pat.includes('crt1h'))) pf.push('no lower highs/lows'); }
    // walk forward: stop first if a candle touches both, thirds at TP1/TP2/TP3, stop moves after TP1/TP2, time stop if no TP1 in time
    const tps = [1, 2, tp3R].map(k => entry + dir * risk * k);
    let stop = entry - dir * risk, b = 0, r = null, end = n;
    for (let j = i + 1; j <= n; j++) {
      if (tsOf(side) > 0 && b === 0 && j - i > tsOf(side)) { r = Math.max(-1, Math.min(1, dir * (c[j - 1] - entry) / risk)); end = j - 1; break; }
      if (side === 'LONG' ? l[j] <= stop : h[j] >= stop) { const sr = dir * (stop - entry) / risk; r = b * (b + 1) / 6 + (3 - b) / 3 * sr; end = j; break; }
      let reached = b; tps.forEach((lv, m) => { if (side === 'LONG' ? h[j] >= lv : l[j] <= lv) reached = Math.max(reached, m + 1); });
      if (reached > b) {
        b = reached;
        if (b === 3) { r = (3 + tp3R) / 3; end = j; break; }
        if (smOf(side) > 0) { const ns = smOf(side) === 1 && b >= 2 ? tps[0] : entry; if (side === 'LONG' ? ns > stop : ns < stop) stop = ns; }
      }
    }
    busy[side] = end;
    if (r === null) continue; // still running at the last candle
    out.push({ side, kind, fails, ...(pf.length ? { pf } : {}), r: +(r - FEE_PCT / (risk / entry * 100)).toFixed(3), t: ct[i] });
  }
  return out;
}
function blockedReport(list) {
  const st = (a) => { const s = a.reduce((x, y) => x + y.r, 0);
    return { closed: a.length, winRate: a.length ? (a.filter(x => x.r > 0).length / a.length * 100).toFixed(1) + '%' : 'n/a', avgR: a.length ? +(s / a.length).toFixed(3) : null, totalR: +s.toFixed(1) }; };
  const side = (sd) => {
    const a = list.filter(x => x.side === sd), o = { passed: st(a.filter(x => !x.fails.length)), blocked: st(a.filter(x => x.fails.length)), byReason: {} };
    o.byTrigger = {}; // Dec 20: passed / blocked per trigger (SMA, DI, RETEST)
    [...new Set(a.map(x => x.kind))].forEach(k => { const b = a.filter(x => x.kind === k); o.byTrigger[k] = { passed: st(b.filter(x => !x.fails.length)), blocked: st(b.filter(x => x.fails.length)) }; });
    o.paperFilters = {}; // Dec 20: rules switched off live, scored on the setups that passed every live filter: wouldBlock vs wouldKeep
    const pas = a.filter(x => !x.fails.length);
    [...new Set(a.flatMap(x => x.pf || []))].forEach(k => { o.paperFilters[k] = { wouldBlock: st(pas.filter(x => (x.pf || []).includes(k))), wouldKeep: st(pas.filter(x => !(x.pf || []).includes(k))) }; });
    [...new Set(a.flatMap(x => x.fails))].forEach(k => {
      const first = a.filter(x => x.fails[0] === k), only = a.filter(x => x.fails.length === 1 && x.fails[0] === k);
      o.byReason[k] = Object.assign(st(first), { onlyThis: st(only) });
    });
    o.overlaps = {}; // how often two filters block the SAME setup (pairs), most common first
    a.forEach(x => { for (let p = 0; p < x.fails.length; p++) for (let q = p + 1; q < x.fails.length; q++) { const key = [x.fails[p], x.fails[q]].sort().join(' + '); o.overlaps[key] = (o.overlaps[key] || 0) + 1; } });
    o.overlaps = Object.fromEntries(Object.entries(o.overlaps).sort((u, w) => w[1] - u[1]));
    return o;
  };
  return { source: 'replay of the loaded candles, recomputed every scan', LONG: side('LONG'), SHORT: side('SHORT'),
    note: 'paper only, nothing filtered. Every SMA20/DI setup the basic filters blocked, followed as if taken (same entry, swing stop, TP1-3 in thirds, stop moves, time stop, net R after fees). passed = setups that cleared all these filters, scored the same way. byReason = blocked setups grouped by the FIRST filter that blocked them (as in skipSummary); onlyThis = setups blocked by that filter and nothing else, i.e. what switching just that filter off would add. A filter is costing you when its onlyThis avgR is at or above passed avgR past ~100 trades; it protects you when clearly below. Since Dec 20 every live entry filter is tracked (BTC guards, BTC SMA50, HTF trend, SMA50, volume, break rule, stop cap, DI/ADX, rally, BTC follower, volume spike, 1h/4h CRT, EMA stack, bad short patterns, short structure, measured-move target, pattern stop); a filter that is switched off is not counted. Not in here: cooldown, and the send-time gates (EV gate, learning model, paused sides/coins), which have their own reports. Dec 20: RETEST = break-and-retest setups (live trigger), byTrigger splits passed/blocked per trigger. paperFilters = rules moved OFF live (PAPER_RULES, structure rule) scored on the passed setups: a rule earns its way back when wouldBlock avgR stays clearly below wouldKeep past ~100 trades. no breakout (Dec 20) = the break rule (&lbreak / &sbreak): close not beyond the ' + BREAKOUT_LOOKBACK + '-candle high (long) / low (short), or the candle not green / red; only tested on a side where that rule is on.' };
}

function analyse(sym, raw, useTrend, volX, htf, btc, barMs, btcMom, light) { // light (Dec 19): every-minute checker; skips the paper tests, which only the main scan's log and reports use
  const cl = cleanKlines(Array.isArray(raw) ? closedOnly(raw) : raw, barMs); // drop the still-forming candle (by close time), then validate
  if (cl.reason) return { sym, bad: cl.reason };
  const k = cl.rows;
  if (k.length < 60) return null;
  const fm = Array.isArray(raw) ? formingOf(raw) : null; // still-forming candle (dropped above), null if Binance has not opened it yet: used ONLY to catch stops
  const fHi = fm ? +fm[2] : NaN, fLo = fm ? +fm[3] : NaN;
  const h = k.map(x => +x[2]), l = k.map(x => +x[3]), c = k.map(x => +x[4]), ct = k.map(x => x[6]);
  const ohlc = k.map(x => [+x[1], +x[2], +x[3], +x[4], x[6]]); // open, high, low, close, closeTime
  const vols = k.map(x => +x[5]);
  const op = k.map(x => +x[1]);
  const dm = adxSeries(h, l, c);
  const n = c.length - 1;
  const emaS = [emaSeries(c, 20), emaSeries(c, 50), emaSeries(c, 200)], atrAt = (j) => { let a = 0, m = 0; for (let k = Math.max(1, j - 13); k <= j; k++) { a += Math.max(h[k] - l[k], Math.abs(h[k] - c[k - 1]), Math.abs(l[k] - c[k - 1])); m++; } return m ? a / m : null; }; // structure context (shadow)
  const trades = [];
  let entry = null, filtered = null;
  const cdBars = COOLDOWN_H > 0 ? Math.ceil(COOLDOWN_H * 3600000 / barMs) : 0; // cooldown in candles
  const blockedUntil = { LONG: -1, SHORT: -1 };   // last candle index at which a new signal on that side is still blocked

  let pend = null; // Dec 19: a LONG waiting for its pullback (PULL_LONG)
  for (let i = 50; i <= n; i++) {
    wideAt(ct[i]);
    let s = null;
    if (pend && i > pend.i0) {
      if (pend.sweep) { // Dec 20 sweep entry: a sweep on the candle counts before TP1 (same order as the shadow 'wait' leg)
        if (i > pend.until) pend = null;
        else { const ps = sweepSignalAt(pend, h, l, c, i); if (ps) { pend = null; if (ps.side) s = ps; else { if (i === n) filtered = ps.filtered; continue; } }
          else if (pend.side === 'LONG' ? h[i] >= pend.tp1 : l[i] <= pend.tp1) pend = null; } // ran to TP1 without us
      }
      else if (i > pend.until || (pend.side === 'SHORT' ? l[i] <= pend.tp1 : h[i] >= pend.tp1)) pend = null; // no dip/rally in time, or it ran without us
      else { const ps = pend.side === 'SHORT' ? pullShortAt(pend, h, l, c, i) : pullSignalAt(pend, h, l, c, i); if (ps) { pend = null; if (ps.side) s = ps; else { if (i === n) filtered = ps.filtered; continue; } } }
    }
    if (!s) s = signalAt(h, l, c, i, useTrend, vols, volX);
    if (NO_SMA_LONG && s && s.side === 'LONG' && !s.kind) s = null; // Dec 21: no SMA20-cross longs here (retest/DI can still fill the candle)
    if (!s && DI_SIGNAL) s = diSignalAt(h, l, c, i, dm, useTrend);
    if ((!s || !s.side) && (NR.LONG.retest || NR.SHORT.retest)) for (const sd of ['LONG', 'SHORT']) { const rt = retestSignalAt(sd, h, l, c, op, i); if (rt && (rt.side || !s)) { s = rt; if (rt.side) break; } } // break-and-retest long: only fills candles with no other signal // DI cross only fills candles with no SMA20 signal
    if (!s) continue;
    const s0 = s;
    if (!s.pulled && !s.swept) { // Dec 19: a pulled-back long already passed every filter when it was armed
    if (btcMom && sym !== 'BTCUSDT' && s.side) { // BTC shock guards (skipped for an already-filtered setup, so its real reason is kept): a sudden Bitcoin bounce squeezes shorts, a Bitcoin volatility spike whipsaws both sides
      const m = btcMom.stateAt(ct[i]);
      if (m) {
        if (BTC_VOL_X > 0 && m.volX !== null && m.volX >= BTC_VOL_X) {
          // direction-aware: a spike only hurts a trade that goes AGAINST BTC's move (&volmode=all restores the old block-everything gate)
          const against = BTC_VOL_MODE === 'all' || (s.side === 'SHORT' && m.ret > 0) || (s.side === 'LONG' && m.ret < 0) || m.ret === 0;
          if (against) { if (i === n) filtered = `${s.side} against BTC while volatility spiking (${m.volX}x its average, max ${BTC_VOL_X}x, BTC ${m.ret > 0 ? '+' : ''}${m.ret}%)`; continue; }
        }
        if (s.side === 'SHORT' && BTC_BOUNCE_PCT > 0 && m.ret >= BTC_BOUNCE_PCT) { if (i === n) filtered = `SHORT while BTC bouncing (+${m.ret}% in ${BTC_BOUNCE_BARS} candles, max ${BTC_BOUNCE_PCT}%)`; continue; }
        if (s.side === 'SHORT' && BTC_GREEN_ATR > 0 && m.bodyAtr >= BTC_GREEN_ATR) { if (i === n) filtered = `SHORT after a strong green BTC candle (${m.bodyAtr} ATR, max ${BTC_GREEN_ATR})`; continue; }
      }
    }
    if (s.side === 'LONG' && btc && sym !== 'BTCUSDT') { // market filter: no longs while Bitcoin's own trend is down
      const bs = btc.dirAt(ct[i]);
      if (bs === 'SHORT' && BTC_SMA_PAPER) s.btcBelow = 1; // Dec 21: paper only, tagged not blocked
      else if (bs === 'SHORT') { if (i === n) filtered = `LONG while BTC below ${btc.label} SMA50`; continue; }
    }
    if (s.side && htf) { // higher-timeframe filter: LONG only if HTF trend is up, SHORT only if down
      const hs = htf.dirAt(ct[i]);
      if (hs === 'FLAT' && HTF_FLAT_PAPER.includes(s.side)) s.htfFlat = 1; // Dec 20: flat HTF is paper only on this side (tagged, not blocked)
      else if (hs && hs !== 'FLAT' && hs !== s.side && HTF_AGAINST_PAPER.includes(s.side)) s.htfAgainst = 1; // Dec 21: paper only on this side (tagged, not blocked)
      else if (hs && hs !== s.side) { if (i === n) filtered = hs === 'FLAT' ? `${s.side} while ${htf.label} trend is flat or mixed` : `${s.side} against ${htf.label} trend`; continue; }
    }
    if (!s.side) { if (i === n) filtered = s.filtered; continue; }
    // RALLY RULE (live from Dec 11, shorts only): no short when price is higher than 12 candles ago (a rally into the short).
    // Paper test on the trade log: 15m shorts it skips -0.04R avg (412 trades) vs +0.18R kept (1053); 30m -0.04R vs +0.22R. &rally=0 or env RALLY_SHORT=0 turns it off.
    if (RALLY_SHORT && s.side === 'SHORT' && i >= 12 && c[i] > c[i - 12]) { if (i === n) filtered = `SHORT after a rally (price up ${((c[i] / c[i - 12] - 1) * 100).toFixed(2)}% over 12 candles)`; continue; }
    if (s.side === 'SHORT' && btcMom && sym !== 'BTCUSDT') { // BTC-FOLLOWER RULE (see FOL_ON)
      let fo = null; try { fo = btcMom.follow(ct, c, i, FOL_BARS, FOL_BTC_BARS); } catch (e) {}
      if (fo) {
        s.fo = fo;
        if (FOL_ON && i >= n - (FOL_LIVE_BARS - 1) && fo.bu >= FOL_BTC_UP && fo.corr >= FOL_CORR) {
          if (i === n) filtered = `SHORT on a BTC follower while BTC rises (corr ${fo.corr}, beta ${fo.beta}, BTC +${fo.bu}% in ${FOL_BTC_BARS} candles)`; continue;
        }
      }
    }
    if ((ADX_MIN > 0 || ADX_RISING || ADX_DIR) && s.kind !== 'DI') { // ADX gate on the SMA20 cross
      const a0 = dm.adx[i], a3 = dm.adx[i - 3];
      if (a0 === null) continue;
      if (ADX_DIR && dm.pdi[i] !== null && dm.mdi[i] !== null && (s.side === 'LONG' ? dm.pdi[i] <= dm.mdi[i] : dm.mdi[i] <= dm.pdi[i])) { if (i === n) filtered = `${s.side} against the DI direction (+DI ${dm.pdi[i].toFixed(0)}, -DI ${dm.mdi[i].toFixed(0)})`; continue; }
      if (ADX_MIN > 0 && a0 < ADX_MIN) { if (i === n) filtered = `${s.side} in weak trend (ADX ${a0.toFixed(0)}, need ${ADX_MIN})`; continue; }
      if (ADX_RISING && a3 !== null && a0 <= a3) { if (i === n) filtered = `${s.side} with falling ADX`; continue; }
    }
    }
    if (cdBars > 0 && i <= blockedUntil[s.side]) { if (i === n) filtered = `${s.side} cooldown (earlier ${s.side} trade on this coin still open or closed < ${COOLDOWN_H}h ago)`; continue; }
    const t = { sym, ...s, idx: i, closeTime: ct[i], events: [], status: 'OPEN', feat: entryFeatures(s, i, op, c, vols, ct, btc, sym, dm, btcMom), pat: [...patternsAt(s.side, h, l, c, i, op), ...crtTags(s.side, h, l, c, ct, i, barMs)], ...(crtAgainst(s.side, h, l, c, ct, i, barMs) ? { crtAg: 1 } : {}), ch24: change24At(c, i, barMs), crtLv: (() => { try { return crtLevels(s.side, h, l, ct, i, barMs); } catch (e) { return {}; } })(), ms: structureAt(s.side, h, l, i), mw: STRUCT_WINDOWS.map(w => structureAt(s.side, h, l, i, w)) };
    if (isNear50(t.side, t.feat, barMs)) t.near50 = 1; // paper tag
    if (barMs === 900000) { t.dv = dayVolAt(c, vols, i, barMs); if (t.dv !== null && t.dv < VOL30) t.lowVol = 1; // no auto-trade, see VOL30_LIVE
      if (btcMom && btcMom.weight && t.closeTime >= SLOTS_FROM) { const nb = Math.min(480, i - 4); try { const w = sym === 'BTCUSDT' ? 1 : nb >= 200 ? btcMom.weight(ct, c, i, nb, 4) : null; if (Number.isFinite(w)) t.bwt = +w.toFixed(2); } catch (e) {} } } // BTC weight at the entry, for lib/slotspaper.js
    try { crtStopLive(t, t.atr || atr(h.slice(0, i + 1), l.slice(0, i + 1), c.slice(0, i + 1))); } catch (e) {} // Dec 21: stop past a nearby 1h/4h CRT high/low
    if (t.side === 'SHORT' && SHORT_BODY_MAX > 0 && !s.swept && Array.isArray(t.feat) && t.feat[8] > SHORT_BODY_MAX) { if (i === n) filtered = `SHORT after a big red candle (body ${t.feat[8]} ATR, max ${SHORT_BODY_MAX})`; continue; }
    if (VOL_MAX > 0 && (VOL_MAX_SIDE === 'BOTH' || t.side === VOL_MAX_SIDE) && Array.isArray(t.feat) && t.feat[3] >= VOL_MAX) { if (i === n) filtered = `${t.side} on a volume spike (${t.feat[3]}x avg, max ${VOL_MAX}x)`; continue; }
    if (t.side === 'SHORT' && CRT1H_SHORT && !t.pat.includes('crt1h')) { if (i === n) filtered = 'SHORT without a 1h CRT sweep'; continue; }
    if (t.side === 'LONG' && EMA_STACK_LONG) { const [a, b, d] = emaS; if (i >= 205 && a[i] !== null && d[i - 5] !== null && !(c[i] > a[i] && a[i] > b[i] && b[i] > d[i] && a[i] > a[i - 5] && b[i] > b[i - 5] && d[i] > d[i - 5])) { if (i === n) filtered = 'LONG without an EMA20/50/200 up-stack'; continue; } }
    if (t.side === 'LONG' && LDROP && Array.isArray(t.feat) && t.feat[7] < 0) { if (i === n) filtered = 'LONG after a drop (price lower than 12 candles ago)'; continue; }
    if (t.side === 'LONG' && LSMAFLAT && Array.isArray(t.feat) && t.feat[6] <= 0) { if (i === n) filtered = 'LONG while SMA20 is not rising'; continue; }
    if (t.side === 'SHORT' && NO_CRT4H_SHORT && t.pat.includes('crt4h')) { if (i === n) filtered = 'SHORT after a 4h CRT sweep'; continue; }
    if (t.side === 'SHORT' && BADPAT_SHORT) { const bp = BAD_SHORT_PATTERNS.find(p => t.pat.includes(p)); if (bp) { if (i === n) filtered = `SHORT on a ${bp === 'double' ? 'double top' : bp} pattern (losing short pattern)`; continue; } }
    if (t.side === 'SHORT' && STRUCT_SHORT && i >= n - (STRUCT_LIVE_BARS - 1) && t.ms === 0 && !(CRT1H_PASS && t.pat.includes('crt1h'))) { if (i === n) filtered = 'SHORT without lower highs and lower lows (no 1h CRT sweep to pass it)'; continue; }
    if (SWEEP_ENTRY && !s.pulled && !s.swept) { t.src0 = s0; pend = sweepArm(t, h, l, c, i); if (i >= n - WT_BARS) filtered = `${t.side} armed: waiting for a sweep of the ${SW_BARS}-candle ${t.side === 'LONG' ? 'low' : 'high'} that closes back inside (sweep entry)`; continue; }
    if (PULL_SHORT && t.side === 'SHORT' && !s.pulled) { pend = { side: 'SHORT', i0: i, until: i + WT_BARS, tp1: t.tp1 }; if (i >= n - WT_BARS) filtered = 'SHORT armed: waiting for a green rally into SMA20 that closes below SMA50 (sell-the-rally rule)'; continue; }
    if (SHORT_TP1_ALL && t.side === 'SHORT') { t.tp2 = t.tp1; t.tp3 = t.tp1; t.tp1All = 1; }
    else if (SHORT_TP1_PCT > 0 && t.side === 'SHORT') { t.tp2 = t.tp3; t.w1 = SHORT_TP1_PCT / 100; } // Dec 22: part at TP1, rest rides to TP3
    if (PULL_LONG && t.side === 'LONG' && !s.pulled) { pend = { i0: i, until: i + WT_BARS, tp1: t.tp1 }; if (i >= n - WT_BARS) filtered = 'LONG armed: waiting for a red dip to SMA20 that closes above SMA50 (pullback rule)'; continue; }
    const long = t.side === 'LONG', tps = [t.tp1, t.tp2, t.tp3];
    let tp = 0, tsProt = false, curStop = t.stop; // curStop moves up after TP1/TP2 when smOf(t.side) is on; t.stop stays the stop that was sent
    for (let j = i + 1; j <= n; j++) {
      // time stop: no TP1 yet after tsOf(t.side) candles -> exit at that candle's close (counted by its real R, usually a small loss)
      if (tsOf(t.side) > 0 && tp === 0 && j - i > tsOf(t.side)) {
        const jj = j - 1, rr = long ? (c[jj] - t.entry) / t.risk : (t.entry - c[jj]) / t.risk;
        const hardEnd = j - i > tsOf(t.side) * Math.max(1, TIME_STOP_EXT);
        if (TIME_STOP_GRACE_R > 0 && rr >= TIME_STOP_GRACE_R && !hardEnd) {
          // clearly green at the time stop: do not cut it, protect it (stop to +0.3R) and let it run to the extended limit
          const lock = long ? t.entry + t.risk * 0.3 : t.entry - t.risk * 0.3;
          if (long ? lock > curStop : lock < curStop) { curStop = lock; tsProt = true; }
        } else {
          t.events.push({ type: 'TS', time: ct[jj], price: c[jj], r: +Math.max(-1, Math.min(1, rr)).toFixed(2), idx: jj });
          t.status = 'TS';
          break;
        }
      }
      // conservative: if one candle touches both the stop and a target, the stop counts first,
      // UNLESS the TP card for this trade was already posted (we saw the TP first): then TP -> stop moved -> the moved stop is checked on this candle
      if (smOf(t.side) > 0 && tp < 2 && (long ? l[j] <= curStop : h[j] >= curStop)) {
        let seenLv = 0;
        tps.forEach((lv, m) => { if (m < 2 && m + 1 > tp && (long ? h[j] >= lv : l[j] <= lv) && TP_SEEN.has(`${sym}:${t.closeTime}:${m + 1}`)) seenLv = m + 1; });
        if (seenLv > tp) {
          for (let m = tp + 1; m <= seenLv; m++) t.events.push({ type: 'TP' + m, time: ct[j], price: tps[m - 1], r: m, idx: j, seenFirst: true });
          if (t.j1 === undefined) t.j1 = j;
          tp = seenLv;
          const ns = smOf(t.side) === 1 && tp >= 2 ? t.tp1 : t.entry; if (long ? ns > curStop : ns < curStop) curStop = ns;
        }
      }
      if (long ? l[j] <= curStop : h[j] >= curStop) {
        const rr = (long ? curStop - t.entry : t.entry - curStop) / t.risk; // -1 original stop, 0 breakeven stop, +1 stop at TP1
        t.events.push({ type: 'SL', time: ct[j], price: curStop, r: +rr.toFixed(2), idx: j, ...(tsProt && tp === 0 ? { tsp: true } : {}) });
        t.status = 'SL';
        break;
      }
      let reached = tp;
      tps.forEach((lv, m) => { if (long ? h[j] >= lv : l[j] <= lv) reached = Math.max(reached, m + 1); });
      if (reached > tp) {
        tp = reached;
        t.events.push({ type: 'TP' + tp, time: ct[j], price: tps[tp - 1], r: tp === 3 ? (t.tp3R || 3) : tp, idx: j });
        if (t.j1 === undefined) t.j1 = j; // first TP candle (shadow: close-at-TP1 / re-enter)
        if (tp === 3) {
          t.status = 'TP3';
          // SHADOW ONLY (no effect on alerts, stops or scoring): follow price after TP3 to see how far the trade would really have run, up to 5R
          let mx = t.tp3R || 3, k = j;
          for (; k + 1 <= n; k++) {
            const nx = k + 1;
            if (long ? l[nx] <= t.tp1 : h[nx] >= t.tp1) break; // runner assumed trailed at TP1 (2R behind); price back through it ends the run
            const rr2 = long ? (h[nx] - t.entry) / t.risk / tpOfRisk(t) : (t.entry - l[nx]) / t.risk / tpOfRisk(t);
            if (rr2 > mx) mx = rr2;
            if (mx >= Math.max(5, t.tp3R || 3)) break;
          }
          t.runnerMaxR = +Math.min(Math.max(5, t.tp3R || 3), mx).toFixed(2);
          break;
        }
        if (smOf(t.side) > 0) { const ns = smOf(t.side) === 1 && tp >= 2 ? t.tp1 : t.entry; if (long ? ns > curStop : ns < curStop) curStop = ns; } // only ever tighten (a time-stop lock at +0.3R must not drop back to entry); from the NEXT candle on (a candle that touches a target and the new stop counts the stop)
      }
      // BTC WARNING CLOSE (live from Dec 12, shorts by default): BTC moved BTC_BOUNCE_PCT+ against the trade over the last BTC_BOUNCE_BARS candles
      // -> the rest of the trade closes at this candle's close. Booked TPs keep their thirds. Recorded as a TS event with bw: true.
      if (btcMom && sym !== 'BTCUSDT' && BTC_BOUNCE_PCT > 0 && (BTC_WARN_CLOSE === 'BOTH' || BTC_WARN_CLOSE === t.side)) {
        const m = btcMom.stateAt(ct[j]);
        if (m && (long ? -1 : 1) * m.ret >= BTC_BOUNCE_PCT) {
          const got = (t.w1 ? (tp ? t.w1 : 0) : tp >= 2 ? 1 / 3 + 2 / 3 : tp === 1 ? 1 / 3 : 0) * tpOfRisk(t), left = t.w1 ? (tp ? 1 - t.w1 : 1) : 1 - tp / 3, cR = long ? (c[j] - t.entry) / t.risk : (t.entry - c[j]) / t.risk;
          t.events.push({ type: 'TS', time: ct[j], price: c[j], r: +(got + left * Math.max(-1, cR)).toFixed(2), idx: j, bw: true, btcRet: m.ret });
          t.status = 'TS';
          break;
        }
      }
    }
    if (smOf(t.side) > 0 && t.status === 'OPEN' && tp < 2 && Number.isFinite(fHi) && Number.isFinite(fLo)) { // TP card already posted for the forming candle: that TP came first, move the stop before the stop check
      let seenLv = 0;
      tps.forEach((lv, m) => { if (m < 2 && m + 1 > tp && (long ? fHi >= lv : fLo <= lv) && TP_SEEN.has(`${sym}:${t.closeTime}:${m + 1}`)) seenLv = m + 1; });
      if (seenLv > tp && (long ? fLo <= curStop : fHi >= curStop)) { // only needed when the forming candle ALSO reached the old stop
        for (let m = tp + 1; m <= seenLv; m++) t.events.push({ type: 'TP' + m, time: Date.now(), price: tps[m - 1], r: m, idx: n, seenFirst: true });
        if (t.j1 === undefined) t.j1 = n;
        tp = seenLv;
        const ns = smOf(t.side) === 1 && tp >= 2 ? t.tp1 : t.entry; if (long ? ns > curStop : ns < curStop) curStop = ns;
      }
    }
    if (FORMING_STOP && t.status === 'OPEN' && Number.isFinite(fHi) && Number.isFinite(fLo) && (long ? fLo <= curStop : fHi >= curStop)) {
      const rr = (long ? curStop - t.entry : t.entry - curStop) / t.risk;
      t.events.push({ type: 'SL', time: Date.now(), price: curStop, r: +rr.toFixed(2), idx: n });
      t.status = 'SL';
    }
    if (FORMING_TP && t.status === 'OPEN' && Number.isFinite(fHi) && Number.isFinite(fLo)) { // TP touched in the forming candle: event for the card only, status unchanged
      let reached = tp;
      tps.forEach((lv, m) => { if (long ? fHi >= lv : fLo <= lv) reached = Math.max(reached, m + 1); });
      if (reached > tp) t.events.push({ type: 'TP' + reached, time: Date.now(), price: tps[reached - 1], r: reached === 3 ? (t.tp3R || 3) : reached, idx: n, forming: true });
    }
    if (!light) { // paper tests only: the checker (light) never logs trades, so it skips them (Dec 19: ~5x CPU on the every-minute call)
    if (t.j1 !== undefined) { try { const x = tp1ExitShadow(t, t.j1, h, l, c, n), S = stopX(t), T = tpX(t); t.x1 = { ...x, x1: T, x2: x.x2 === null ? null : T + (x.x2 - 1) * S, leg: x.leg === null ? null : x.leg * S }; } catch (e) {} } // SHADOW ONLY
    if (t.status !== 'OPEN') { try { const ep = earlyPartialShadow(t, h, l, c, i, n); if (ep) t.ep = ep; } catch (e) {} }
    if (isFinal(t)) { try { const sw = sweepShadow(t, h, l, c, i, n); if (sw) t.sw = sw; } catch (e) {} } // SHADOW ONLY
    if (t.status !== 'OPEN') { try { const bw = btcWarnShadow(t, h, l, c, i, n, ct, sym === 'BTCUSDT' ? null : btcMom); if (bw) t.bw = bw; } catch (e) {} }
    try { const an = atrAt(i); t.sx = structCtx(t, h, l, c, i, n, emaS, an > 0 ? an : t.risk); } catch (e) {} // SHADOW ONLY
    if (t.status !== 'OPEN') { try { const sp = smallProfitShadow(t, h, l, c, i, n); if (sp && t.ep) t.sp = { plan: t.ep.ex, sp }; } catch (e) {} }
    }
    trades.push(t);
    if (cdBars > 0) blockedUntil[t.side] = (t.status === 'OPEN' ? n : t.events[t.events.length - 1].idx) + cdBars; // open trade blocks until now + cooldown, closed trade until its exit + cooldown
    if (i === n) entry = t;
  }
  // Dec 18: failed-breakout short, flip-a-stopped-long and safe-stop shadows removed (verdicts: -446R, -29.5R, worse for shorts).
  let blk = null; if (!light) { try { blk = blockedReplay(sym, h, l, c, vols, ct, dm, n, useTrend, volX, htf, btc, op, btcMom, barMs, emaS); } catch (e) {} } // SHADOW ONLY (Dec 20)
  return { sym, trades, entry, filtered, ohlc, n, blk, ...(barMs === 900000 ? { dvn: dayVolAt(c, vols, n, barMs) } : {}) }; // dvn: $ a day now, for lib/wavepaper.js
}

// ---------------------------------------------------------------- image card (satori + resvg-js)
const C = { bg: 'linear-gradient(160deg,#0a0e17 0%,#140b15 100%)', panel: 'rgba(255,255,255,0.055)', green: '#22c55e', red: '#ef4444', mute: '#8b93a7', white: '#f3f5f9', soft: '#cbd5e1' };
const el = (type, style, children) => ({ type, props: { style: { display: 'flex', ...style }, children } });
const node = (type, props) => ({ type, props });

let fontCache;
const FONT_FILES = [[400, 'inter-latin-400-normal.woff'], [700, 'inter-latin-700-normal.woff'], [800, 'inter-latin-800-normal.woff']];
async function loadFonts() {
  if (fontCache) return fontCache;
  try { // 1) bundled copy (vercel.json includeFiles)
    const fs = require('fs');
    fontCache = FONT_FILES.map(([weight, f]) => ({ name: 'Inter', data: fs.readFileSync(require.resolve('@fontsource/inter/files/' + f)), weight, style: 'normal' }));
    return fontCache;
  } catch (e) {}
  try { // 2) fallback: download once from the CDN, so cards still render if the bundle is missing the font files
    fontCache = await Promise.all(FONT_FILES.map(async ([weight, f]) => {
      const r = await fetch('https://cdn.jsdelivr.net/npm/@fontsource/inter@5.0.8/files/' + f);
      if (!r.ok) throw new Error('font download ' + r.status);
      return { name: 'Inter', data: Buffer.from(await r.arrayBuffer()), weight, style: 'normal' };
    }));
    return fontCache;
  } catch (e) { fontCache = undefined; return null; }
}

// Classic chart (used by the entry card)
function chartSvgClassic(ohlc, from, to, levels, markIdx, W, H, extra) {
  const cs = ohlc.slice(from, to + 1);
  let lo = Math.min(...cs.map(c => c[2]), ...levels.map(v => v.price));
  let hi = Math.max(...cs.map(c => c[1]), ...levels.map(v => v.price));
  const pad = (hi - lo) * 0.06 || hi * 0.01; lo -= pad; hi += pad;
  const y = (v) => +(H - (v - lo) / (hi - lo) * H).toFixed(1);
  const step = W / cs.length, bw = Math.max(2, step * 0.6);
  const kids = [];
  levels.forEach(v => kids.push(node('line', { x1: 0, x2: W, y1: y(v.price), y2: y(v.price), stroke: v.color, strokeWidth: v.bold ? 3 : 1.6, strokeDasharray: v.solid ? '0' : '9 7', opacity: v.bold ? 1 : 0.8 })));
  cs.forEach((c, i) => {
    const x = +(i * step + step / 2).toFixed(1), col = c[3] >= c[0] ? C.green : C.red;
    kids.push(node('line', { x1: x, x2: x, y1: y(c[1]), y2: y(c[2]), stroke: col, strokeWidth: 1.5 }));
    kids.push(node('rect', { x: +(x - bw / 2).toFixed(1), y: y(Math.max(c[0], c[3])), width: +bw.toFixed(1), height: Math.max(1.5, +Math.abs(y(c[0]) - y(c[3])).toFixed(1)), fill: col }));
  });
  const xAt = (idx) => +((idx - from) * step + step / 2).toFixed(1);
  if (extra && extra.path && extra.path.length > 1) { // point-to-point line: entry -> where the trade ended
    for (let k = 1; k < extra.path.length; k++) {
      const a = extra.path[k - 1], b = extra.path[k];
      kids.push(node('line', { x1: xAt(a.idx), y1: y(a.price), x2: xAt(b.idx), y2: y(b.price), stroke: extra.color, strokeWidth: 3.5, strokeDasharray: '2 7', strokeLinecap: 'round' }));
    }
  }
  if (markIdx >= from && markIdx <= to)
    kids.push(node('circle', { cx: xAt(markIdx), cy: y(ohlc[markIdx][3]), r: 8, fill: '#ffffff', stroke: '#0a0e17', strokeWidth: 3 }));
  if (extra && extra.exit && extra.exit.idx >= from && extra.exit.idx <= to) { // exit marker: ring in the outcome colour on the exact hit price
    kids.push(node('circle', { cx: xAt(extra.exit.idx), cy: y(extra.exit.price), r: 11, fill: extra.color, stroke: '#ffffff', strokeWidth: 3 }));
  }
  return node('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, children: kids });
}

const BIN_G = '#0ECB81', BIN_R = '#F6465D';
// Binance-style chart: big candles, grid, price tags on a right axis, time axis, labelled dots.
// extra: { path:[{idx,price}..], color, exit:{idx,price}, labels:[{idx,price,text,bg,fg,above}] }
function chartSvg(ohlc, from, to, levels, markIdx, W, H, extra) {
  const axisW = 104, botH = 32, plotW = W - axisW, plotH = H - botH;
  const cs = ohlc.slice(from, to + 1);
  let lo = Math.min(...cs.map(c => c[2]), ...levels.map(v => v.price));
  let hi = Math.max(...cs.map(c => c[1]), ...levels.map(v => v.price));
  const pad = (hi - lo) * 0.12 || hi * 0.01; lo -= pad; hi += pad;
  const y = (v) => +(plotH - (v - lo) / (hi - lo) * plotH).toFixed(1);
  const step = plotW / cs.length, bw = Math.max(6, step * 0.7);
  const xAt = (idx) => +((idx - from) * step + step / 2).toFixed(1);
  const kids = [];
  for (let g = 1; g <= 4; g++) { const gy = +(plotH * g / 5).toFixed(1); kids.push(node('line', { x1: 0, x2: plotW, y1: gy, y2: gy, stroke: 'rgba(132,142,156,0.16)', strokeWidth: 1 })); }
  levels.forEach(v => kids.push(node('line', { x1: 0, x2: plotW, y1: y(v.price), y2: y(v.price), stroke: v.color, strokeWidth: v.bold ? 2.8 : 1.6, strokeDasharray: v.solid ? '0' : '9 7', opacity: v.bold ? 1 : 0.85 })));
  cs.forEach((c, i) => {
    const x = +(i * step + step / 2).toFixed(1), col = c[3] >= c[0] ? BIN_G : BIN_R;
    kids.push(node('line', { x1: x, x2: x, y1: y(c[1]), y2: y(c[2]), stroke: col, strokeWidth: 2.5 }));
    kids.push(node('rect', { x: +(x - bw / 2).toFixed(1), y: y(Math.max(c[0], c[3])), width: +bw.toFixed(1), height: Math.max(2, +Math.abs(y(c[0]) - y(c[3])).toFixed(1)), fill: col }));
  });
  if (extra && extra.path && extra.path.length > 1) { // point-to-point line: entry -> where the trade ended
    for (let k = 1; k < extra.path.length; k++) {
      const p = extra.path[k - 1], q = extra.path[k];
      kids.push(node('line', { x1: xAt(p.idx), y1: y(p.price), x2: xAt(q.idx), y2: y(q.price), stroke: extra.color, strokeWidth: 4, strokeDasharray: '2 8', strokeLinecap: 'round' }));
    }
  }
  if (markIdx >= from && markIdx <= to)
    kids.push(node('circle', { cx: xAt(markIdx), cy: y(ohlc[markIdx][3]), r: 9, fill: '#ffffff', stroke: '#0a0e17', strokeWidth: 3 }));
  if (extra && extra.exit && extra.exit.idx >= from && extra.exit.idx <= to)
    kids.push(node('circle', { cx: xAt(extra.exit.idx), cy: y(extra.exit.price), r: 12, fill: extra.color, stroke: '#ffffff', strokeWidth: 3.5 }));

  const over = [];
  levels.forEach(v => { // price tag on the right axis
    const ty = Math.max(0, Math.min(plotH - 40, y(v.price) - 20));
    over.push(el('div', { position: 'absolute', left: plotW + 4, top: Math.round(ty), width: axisW - 4, height: 40, borderRadius: 6, background: v.color, flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }, [
      el('div', { fontSize: 12, fontWeight: 800, color: '#0B0E11', letterSpacing: 1 }, v.name || ''),
      el('div', { fontSize: 16, fontWeight: 700, color: '#0B0E11' }, fmt(v.price)),
    ]));
  });
  ((extra && extra.labels) || []).forEach(L => { // named dots: "STOP LOSS", "TP1 HIT", "ENTRY"
    if (L.idx < from || L.idx > to) return;
    const w = L.text.length * 13 + 30, h = 34;
    const px = Math.max(4, Math.min(plotW - w - 4, xAt(L.idx) - w / 2));
    const yy = y(L.price), fitsUp = yy - h - 20 >= 2, fitsDown = yy + 20 + h <= plotH - 2;
    let up = L.above; if (up && !fitsUp && fitsDown) up = false; else if (!up && !fitsDown && fitsUp) up = true; // flip when the label would not fit
    const py = Math.max(2, Math.min(plotH - h - 2, up ? yy - h - 20 : yy + 20));
    over.push(el('div', { position: 'absolute', left: Math.round(px), top: Math.round(py), width: w, height: h, borderRadius: 8, background: L.bg, color: L.fg || '#ffffff', fontSize: 19, fontWeight: 800, letterSpacing: 1, alignItems: 'center', justifyContent: 'center' }, L.text));
  });
  const every = Math.max(1, Math.round(cs.length / 5));
  for (let i = from; i <= to; i += every) { // time axis (UTC)
    const t = ohlc[i][4], cx = xAt(i);
    if (!t || cx - 30 < 0 || cx + 30 > plotW) continue;
    over.push(el('div', { position: 'absolute', left: Math.round(cx - 30), top: plotH + 8, width: 60, justifyContent: 'center', fontSize: 15, color: '#848E9C' }, new Date(t).toISOString().slice(11, 16)));
  }
  return el('div', { position: 'relative', width: W, height: H }, [node('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, children: kids }), ...over]);
}

let BG_ON = true;         // card background artwork (override: &bgimg=0 to turn it off)
function bgLayers(H) {   // artwork + dark overlay behind the card text; BG_IMG is defined at the very end of this file
  if (!BG_ON || typeof BG_IMG === 'undefined' || !BG_IMG) return [];
  return [
    { type: 'img', props: { src: BG_IMG, width: 900, height: H, style: { position: 'absolute', left: 0, top: 0, width: 900, height: H, objectFit: 'cover' } } },
    el('div', { position: 'absolute', left: 0, top: 0, width: 900, height: H, background: 'rgba(8,10,18,0.55)' }, ''),
  ];
}

// o: { sym, side, tag, rows[], ohlc, from, to, levels[], mark, footer: {...} | banner: {...} }
function cardTree(o) {
  const sideCol = o.side === 'LONG' ? C.green : C.red;
  const row = (r) => el('div', {
    height: 60, borderRadius: 10, overflow: 'hidden', alignItems: 'center',
    background: r.hit ? r.color + '2b' : C.panel, border: `2px solid ${r.hit ? r.color : 'transparent'}`,
  }, [
    el('div', { width: 8, height: '100%', background: r.color }),
    el('div', { flex: 1, justifyContent: 'space-between', alignItems: 'center', padding: '0 22px' }, [
      el('div', { alignItems: 'baseline', gap: 12 }, [
        el('div', { fontSize: 26, fontWeight: 800, color: r.color, letterSpacing: 1 }, r.label),
        r.sub ? el('div', { fontSize: 20, color: C.mute }, r.sub) : el('div', {}, ''),
      ]),
      el('div', { fontSize: 30, fontWeight: 700, color: C.white }, r.value),
    ]),
  ]);
  const bottom = o.banner
    ? el('div', { marginTop: 22, flexDirection: 'column', alignItems: 'center', gap: 6, border: `2px solid ${o.banner.color}`, borderRadius: 14, padding: '16px 20px', background: o.banner.color + '1c' }, [
        el('div', { fontSize: 36, fontWeight: 800, color: o.banner.color, letterSpacing: 1 }, o.banner.title),
        el('div', { fontSize: 22, fontWeight: 700, color: C.white }, o.banner.sub),
      ])
    : el('div', { marginTop: 22, justifyContent: 'space-between', fontSize: o.footer.length > 3 ? 17 : 20, color: C.mute }, o.footer.map(t => el('div', {}, t)));
  const chartH = o.chartH || 230;
  const H = (o.banner ? 1150 : 1040) + (chartH - 230) - (o.noRows ? 362 : 0); // result cards carry an extra banner; noRows drops the 5 price rows (Telegram crops tall cards)
  return el('div', { width: 900, height: H, background: C.bg, color: C.white, fontFamily: 'Inter', position: 'relative' }, [...(o.bg ? bgLayers(H) : []), ...(o.own ? [[0, 0, 900, 8], [0, H - 8, 900, 8], [0, 0, 8, H], [892, 0, 8, H]].map(([left, top, width, height]) => el('div', { position: 'absolute', left, top, width, height, background: o.own.color }, '')) : []), el('div', { width: 812, height: H - 80, flexDirection: 'column', margin: '40px 44px', position: 'relative' }, [
    el('div', { justifyContent: 'space-between', alignItems: 'center' }, [
      el('div', { alignItems: 'center', gap: 14 }, [
        el('div', { width: 46, height: 46, borderRadius: 11, background: o.own ? o.own.color : '#e11d48', ...(o.own ? { color: '#0B0E11' } : {}), alignItems: 'center', justifyContent: 'center', fontSize: 26, fontWeight: 800 }, o.own ? o.own.mark : 'S'),
        el('div', { flexDirection: 'column' }, [
          el('div', { fontSize: 28, fontWeight: 800, letterSpacing: 3, ...(o.own ? { color: o.own.color } : {}) }, o.own ? o.own.title : 'SIGNALS'),
          el('div', { fontSize: 13, letterSpacing: o.own ? 3 : 7, color: C.mute }, o.own ? o.own.sub : 'BOT'),
        ]),
      ]),
      el('div', { fontSize: 17, color: C.mute, letterSpacing: 2 }, 'BINANCE FUTURES · USDT-M PERP'),
    ]),
    el('div', { fontSize: 84, fontWeight: 800, marginTop: 20, letterSpacing: -1 }, o.sym),
    el('div', { marginTop: 8 }, [
      el('div', { border: `2px solid ${sideCol}`, borderRadius: 12, padding: '8px 22px', fontSize: 23, fontWeight: 700, color: sideCol, letterSpacing: 2 }, o.tag),
    ]),
    o.classic
      ? el('div', { marginTop: 22, background: C.panel, borderRadius: 14, padding: 12 }, [chartSvgClassic(o.ohlc, o.from, o.to, o.levels, o.mark, 788, 230)])
      : el('div', { marginTop: 22, background: 'rgba(11,14,17,0.80)', borderRadius: 14, padding: 12 }, [chartSvg(o.ohlc, o.from, o.to, o.levels, o.mark, 788, chartH, o.extra)]),
    ...(o.noRows ? [] : [el('div', { flexDirection: 'column', gap: 10, marginTop: 22 }, o.rows.map(row))]),
    bottom,
  ])]);
}

let lastImageError = null;
async function renderPng(tree) {
  try {
    const satori = (await import('satori')).default;
    const { Resvg } = await import('@resvg/resvg-js');
    const fonts = await loadFonts();
    if (!fonts) throw new Error('fonts not found (bundle and CDN fallback both failed)');
    const svg = await satori(tree, { width: 900, height: tree.props.style.height, fonts });
    return Buffer.from(new Resvg(svg, { fitTo: { mode: 'width', value: 900 } }).render().asPng());
  } catch (e) { lastImageError = String(e && e.message || e); return null; }
}

const usd = (v) => '$' + (Math.abs(v) < 10 ? Math.abs(v).toFixed(2) : Math.abs(v).toFixed(1));
const RETEST_CARD = { color: '#fb923c', mark: 'R', title: 'RETEST SHORT', sub: 'BROKE THE LOW, CAME BACK, FAILED' }; // own look for retest shorts
function levelRows(t, hitType, riskUsd) { // riskUsd: show the dollar result next to each level (entry alerts)
  const TX = tpX(t), SX = stopX(t), r1 = +TX.toFixed(1), r2 = +(2 * TX).toFixed(1), r3 = +((t.tp3R || 3) * TX).toFixed(1), split = t.w1 > 0 && t.w1 < 1, $ = (k, sign, part = 1 / 3) => riskUsd ? ` · ${sign}${usd(riskUsd / SX * TX * k * part)}` : ''; // 1/3 of the position closes at each TP, or the short split
  return [
    { label: 'ENTRY', value: `${fmt(t.zoneLo)} - ${fmt(t.zoneHi)}`, color: C.soft },
    { label: 'TP1', sub: r1 + 'R' + $(1, '+', split ? t.w1 : 1 / 3), value: fmt(t.tp1), color: C.green, hit: hitType === 'TP1' },
    ...(split ? [] : [{ label: 'TP2', sub: r2 + 'R' + $(2, '+'), value: fmt(t.tp2), color: C.green, hit: hitType === 'TP2' }]),
    { label: 'TP3', sub: r3 + 'R' + $(t.tp3R || 3, '+', split ? 1 - t.w1 : 1 / 3), value: fmt(t.tp3), color: C.green, hit: hitType === 'TP3' },
    { label: 'STOP', ...(riskUsd ? { sub: '−' + usd(riskUsd) } : {}), value: fmt(t.stop), color: C.red, hit: hitType === 'SL' },
  ];
}
function levelLines(t, hitType) {
  return [
    ...(isRetestS(t) && t.lvl > 0 && !hitType ? [{ name: 'LOW', price: t.lvl, color: RETEST_CARD.color }] : []), // the broken low it came back to
    { name: 'ENTRY', price: t.entry, color: '#e2e8f0' },
    { name: 'TP1', price: t.tp1, color: C.green, bold: hitType === 'TP1' }, ...(t.w1 > 0 && t.w1 < 1 ? [] : [{ name: 'TP2', price: t.tp2, color: C.green, bold: hitType === 'TP2' }]),
    { name: 'TP3', price: t.tp3, color: C.green, bold: hitType === 'TP3' }, { name: 'STOP', price: t.stop, color: C.red, bold: hitType === 'SL' },
  ];
}

// ---------------------------------------------------------------- terminal link
// Link that opens your SMC Pro Terminal on the alert's coin + timeframe and draws the alert's own entry zone, stop and TP1-3 on the chart.
const TERMINAL_URL = (process.env.TERMINAL_URL || 'https://tradingfutureslive.vercel.app').replace(/\/+$/, '');
const num8 = (v) => String(Number(Number(v).toPrecision(8)));
function terminalLink(x, interval) {
  const p = new URLSearchParams({ sym: x.sym, tf: interval, side: x.side, elo: num8(x.zoneLo), ehi: num8(x.zoneHi), px: num8(x.entry),
    stop: num8(x.stop), tp1: num8(x.tp1), tp2: num8(x.tp2), tp3: num8(x.tp3), t: String(x.closeTime) });
  return `${TERMINAL_URL}/?${p.toString()}`;
}
const escAttr = (u) => u.replace(/&/g, '&amp;');

// ---------------------------------------------------------------- messages
// Chart patterns found at entry (tracking only, nothing is filtered). Double top/bottom first: it is the one being watched.
const PAT_LABEL = { double: (sd) => sd === 'LONG' ? 'double bottom' : 'double top', triple: (sd) => sd === 'LONG' ? 'triple bottom' : 'triple top', hs: (sd) => sd === 'LONG' ? 'inverse head & shoulders' : 'head & shoulders',
  flag: () => 'flag', pennant: () => 'pennant', triangle: () => 'triangle', wedge: () => 'wedge', rectangle: () => 'rectangle', cup: () => 'cup & handle', pin: () => 'pin bar', engulf: () => 'engulfing',
  star: (sd) => sd === 'LONG' ? 'morning star' : 'evening star', tweezer: (sd) => sd === 'LONG' ? 'tweezer bottom' : 'tweezer top', soldiers: (sd) => sd === 'LONG' ? 'three white soldiers' : 'three black crows',
  marubozu: () => 'marubozu', inside3: (sd) => sd === 'LONG' ? 'three inside up' : 'three inside down', doji: (sd) => sd === 'LONG' ? 'dragonfly doji' : 'gravestone doji',
  crt1h: (sd) => sd === 'LONG' ? 'CRT 1h (low swept)' : 'CRT 1h (high swept)', crt4h: (sd) => sd === 'LONG' ? 'CRT 4h (low swept)' : 'CRT 4h (high swept)' };
function patternLine(x) {
  const p = Array.isArray(x.pat) ? [...x.pat] : [];
  if (!p.length) return '';
  p.sort((a, b) => (b === 'double') - (a === 'double'));
  return '<b>Pattern:</b> ' + p.map(n => (PAT_LABEL[n] ? PAT_LABEL[n](x.side) : n) + (n === 'double' ? ' ✓' : '')).join(' · ') + ' <i>(tracking)</i>';
}
function modelLine(m) { // live gate: the score of an alert that passed; shadow mode: the score plus what the gate WOULD do (nothing is filtered)
  if (!m) return '';
  return '\n🤖 <b>Model:</b> ' + Math.round(m.p * 100) + '% win · EV ' + sgn(m.ev) + 'R' + (m.skipped ? ' → ⛔ <b>skipped by model</b> <i>(tracking only)</i>' : m.shadow ? (m.skip ? ' → would skip' : ' → would keep') + ' <i>(shadow)</i>' : '');
}
// Dec 23 (owner: ASTER's entry came without its picture): Telegram refuses a photo whose caption is over 1,024 visible characters, and the card then went out
// as plain text. Lines that matter least go first until it fits; entry, targets, stop, risk and the not-auto-traded note always stay.
const capLen = (t) => t.replace(/<[^>]+>/g, '').replace(/&(lt|gt|amp|quot);/g, '_').length;
function fitCaption(lines, max = 1020) {
  const l = lines.flatMap(v => String(v).split('\n'));
  for (const re of [/^<i>USDT amounts/, /^<b>Pattern:/, /^🧩/, /^🧠/, /^🤖|^24H vol/, /^📝 <i>Paper notes/, /^<b>Stop:<\/b>/]) { if (capLen(l.join('\n')) <= max) break; const i = l.findIndex(v => re.test(v)); if (i >= 0) l.splice(i, 1); }
  return l.join('\n');
}
function entryCard(x, ohlc, n, interval, useTrend, opts = {}) { // opts.htf === false: setup has no higher-timeframe filter (daily.js)
  const stopPct = x.risk / x.entry * 100;
  const maxLev = Math.max(1, Math.min(10, Math.floor(25 / stopPct)));
  const lev = CARD_LEV, liqDist = 100 / lev - MMR_PCT;                       // % move to liquidation (isolated margin, approx.)
  const liq = x.side === 'LONG' ? x.entry * (1 - liqDist / 100) : x.entry * (1 + liqDist / 100);
  const liqFirst = stopPct >= liqDist;
  const K = x.sizeR > 0 && x.sizeR < x.risk ? x.risk / x.sizeR : 1, RU = CARD_USD * K * stakeOf(x), RT = CARD_USD * tpX(x) * stakeOf(x), rt = k => +(k * tpX(x)).toFixed(1); // swing stop wider than the ATR stop: same size, bigger $ at stop and at each TP
  const marginUsd = CARD_USD * stakeOf(x) / (stopPct / K / 100) / lev;                       // margin needed so a stop costs CARD_USD dollars                                       // stop beyond liquidation at this leverage
  const tree = cardTree({
    ...(isRetestS(x) ? { own: RETEST_CARD } : {}), sym: x.sym, side: x.side, tag: `${x.side} • ${interval.toUpperCase()} • ${x.kind === 'DI' ? 'DI CROSS + ADX' : x.kind === 'RETEST' ? 'BREAK + RETEST' : x.kind === 'PULL' ? 'SMA20 PULLBACK' : 'SMA20 CROSS'}${useTrend ? ' + SMA50' : ''}${opts.htf === false ? '' : ' + HTF'}`,
    rows: levelRows(x, null, RU), ohlc, from: Math.max(0, n - 48), to: n, levels: levelLines(x), mark: x.idx, bg: true, classic: true,
    footer: [`RISK ${usd(RU)} · ${lev}X`, ...(x.rl ? [`RL ${x.rl.stake}X`] : []), `MARGIN ~${usd(marginUsd)}`, `LIQ ${fmt(liq)}`, ...(x.model ? [`${x.model.skipped ? 'SKIPPED' : x.model.shadow ? 'SHADOW' : 'MODEL'} ${Math.round(x.model.p * 100)}% ${sgn(x.model.ev)}R`] : [])],
  });
  const dirIcon = x.side === 'LONG' ? '🟢' : '🔴';
  const trigger = x.kind === 'PULL' ? (x.side === 'SHORT' ? interval + ' crossed below SMA20, then a green candle rallied to SMA20 and closed below SMA50 (sell-the-rally entry)' : interval + ' crossed above SMA20, then a red candle dipped to SMA20 and closed above SMA50 (pullback entry)') : x.kind === 'RETEST' ? interval + (x.side === 'LONG' ? ' broke the ' + BREAKOUT_LOOKBACK + '-candle high, retested it and bounced' : ' broke the ' + BREAKOUT_LOOKBACK + '-candle low, retested it and failed') : x.kind === 'DI' ? interval + ' ' + (x.side === 'LONG' ? '+DI crossed above -DI' : '-DI crossed above +DI') + ', ADX trending' : interval + ' close crossed ' + (x.side === 'LONG' ? 'above' : 'below') + ' SMA20';
  const caption = fitCaption([
    ...(x.model && x.model.skipped ? [`⛔ <b>SKIPPED BY ${x.model.by === 'unsupervised' ? 'UNSUPERVISED' : 'SUPERVISED'} MODEL</b> · not a trade signal`, ''] : []),
    ...(!(x.model && x.model.skipped) ? [`🏷 <b>${x.src === 'UNSUPERVISED' ? 'UNSUPERVISED MODEL' : 'SUPERVISED MODEL'}</b>` + (x.rl ? ` · <b>REINFORCED</b> ${x.rl.stake}x` : '') + (x.src !== 'UNSUPERVISED' && x.cm && x.cm.verdict === 'TAKE' ? ' · unsupervised agrees' : ''), ''] : []),
    ...(isRetestS(x) ? ['🔁 <b>RETEST SHORT</b> · broke the low, came back to it, failed'] : []),
    `${dirIcon} <b>${x.side} · ${x.sym}</b> · ${interval.toUpperCase()}`,
    '',
    `<b>Entry</b>  <code>${fmt(x.zoneLo)} – ${fmt(x.zoneHi)}</code>`,
    `<b>Now</b>  <code>${x.live ? fmt(x.live) : 'n/a'}</code>`,
    '',
    ...(x.tp1 === x.tp3 ? [`<b>TP1</b>  <code>${fmt(x.tp1)}</code>  · ${rt(1)}R · <b>+${usd(RT)}</b> · <b>all out at TP1</b>`] : x.w1 > 0 && x.w1 < 1 ? [ // Dec 22: shorts close fully at TP1
    `<b>TP1</b>  <code>${fmt(x.tp1)}</code>  · ${rt(1)}R · <b>+${usd(RT * x.w1)}</b> · take ${Math.round(x.w1 * 100)}%, ${smOf(x.side) > 0 ? 'stop to entry' : 'stop stays put'}`,
    `<b>TP3</b>  <code>${fmt(x.tp3)}</code>  · ${rt(x.tp3R || 3)}R · <b>+${usd(RT * (x.w1 + (1 - x.w1) * (x.tp3R || 3)))}</b> · the other ${100 - Math.round(x.w1 * 100)}% rides`] : [
    `<b>TP1</b>  <code>${fmt(x.tp1)}</code>  · ${rt(1)}R · <b>+${usd(RT / 3)}</b>`,
    `<b>TP2</b>  <code>${fmt(x.tp2)}</code>  · ${rt(2)}R · <b>+${usd(RT * 2 / 3)}</b>`,
    `<b>TP3</b>  <code>${fmt(x.tp3)}</code>  · ${rt(x.tp3R || 3)}R · <b>+${usd(RT * (x.tp3R || 3) / 3)}</b>${x.tp3R && x.tp3R !== 3 ? ' (measured move)' : ''}`]),
    `<b>Stop</b>  <code>${fmt(x.stop)}</code>  · ${stopPct.toFixed(1)}% away · <b>−${usd(RU)}</b>`,
    '',
    `⚙️ <b>${lev}x</b> · Liq ≈ <code>${fmt(liq)}</code> (${liqDist.toFixed(1)}% away) · stop = ${Math.round(stopPct * lev)}% of margin`,
    `💰 <b>Risk ${usd(RU)} at ${lev}x</b> → margin ≈ <b>${usd(marginUsd)}</b> · all TPs ≈ <b>+${usd(x.tp1 === x.tp3 ? RT : x.w1 > 0 && x.w1 < 1 ? RT * (x.w1 + (1 - x.w1) * (x.tp3R || 3)) : RT * (1 + 2 + (x.tp3R || 3)) / 3)}</b>`,
    `<i>USDT amounts: ${x.tp1 === x.tp3 ? 'the whole position closes at TP1' : x.w1 > 0 && x.w1 < 1 ? Math.round(x.w1 * 100) + '% closes at TP1, the rest at TP3' : '⅓ of the position closes at each TP'}, before fees</i>`,
    ...(liqFirst ? [`⚠️ Stop is past liquidation at ${lev}x: use ${maxLev}x or less`] : []),
    `24H vol $${fmtVol(x.vol || 0)}${modelLine(x.model)}`,
    ...(x.cm ? [`🧩 <b>Unsupervised model${CM_LIVE && x.side === 'LONG' ? '' : ' (paper)'}:</b> group ${x.cm.group} · <b>${x.cm.verdict}</b>` + (x.cm.n ? ` (${sgn(x.cm.avgR)}R/trade over ${x.cm.n} past trades)` : '')] : []),
    ...(x.rl ? [`🧠 <b>Reinforced model:</b> ${x.rl.arm} · stake <b>${x.rl.stake}x</b>` + (x.rl.db ? ' (raised: double bottom)' : '' ) + (x.rl.trades >= 20 ? ` (recent ${sgn(x.rl.recentAvgR)}R/trade over ${x.rl.trades} trades)` : ' (under 20 trades: 1x)')] : []),
    ...(x.alertOnly ? [x.fw ? `🔕 <b>Alert only: the first ${x.fw.need} longs today must win (${x.fw.seen.filter(y => y.state === 'won').length} won)</b>` : '🔕 <b>Alert only: auto-trade takes shorts only</b>'] : x.lh ? [`⚖️ <b>Long at ${x.lh === 0.5 ? 'half' : x.lh + 'x'} stake</b>`] : []),
    '',
    `<b>Setup:</b> ${trigger}${useTrend ? ' · SMA50 trend ✓' : ''}`,
    ...(patternLine(x) ? [patternLine(x)] : []),
    ...(x.lowVol ? [`📝 <i>Coin trades about $${(x.dv / 1e6).toFixed(0)}M a day, under $30M. ${noAuto(x) ? 'Alert only, not auto-traded.' : 'Paper test only.'}</i>`] : []),
    ...(x.near50 || x.crtAg ? [`📝 <i>Paper notes (block nothing): ${[x.near50 ? 'entry close above SMA50' : '', x.crtAg ? '4h CRT high swept against it' : ''].filter(Boolean).join(' · ')}</i>`] : []),
    `<b>Stop:</b> ${opts.stopNote ? opts.stopNote : `${x.crtStop && x.crtStop.from ? (x.side === 'LONG' ? 'under the 1h/4h CRT low ' : 'above the 1h/4h CRT high ') + fmt(x.crtStop.lvl) + ' + ' + CRTS_BUF_ATR + ' ATR (same size)' : x.swept ? (x.side === 'LONG' ? 'under the sweep low' : 'above the sweep high') + ' + ' + WT_BUF_ATR + ' ATR (sweep entry)' : x.kind === 'PULL' ? (x.side === 'SHORT' ? 'above the rally candle high' : 'under the pullback candle low') : x.pstop ? (x.kind === 'RETEST' ? (x.side === 'LONG' ? 'just under' : 'just above') + ' the broken level' + (x.pwide ? ', widened to ' + PSTOP_MIN_ATR * (x.wst ? WIDE_X : 1) + 'x ATR' : '') : (x.side === 'LONG' ? 'below the ' + PSTOP_BARS + '-candle low' : 'above the ' + PSTOP_BARS + '-candle high')) : x.sizeR ? (x.side === 'LONG' ? 'below the ' + SW_BARS + '-candle low' : 'above the ' + SW_BARS + '-candle high') + ' (swing stop, same size as a ' + STOP_ATR * (x.wst ? WIDE_X : 1) + 'x ATR stop)' : STOP_ATR * (x.wst ? WIDE_X : 1) + 'x ATR14'} (min ${+(MIN_STOP_PCT * (x.wst ? WIDE_X : 1)).toFixed(2)}%)${smOf(x.side) === 0 ? '' : ' · ' + (smOf(x.side) === 1 ? 'entry after TP1, TP1 after TP2' : 'entry after TP1')}`}`,
    '',
    `<i>Candle closed ${new Date(x.closeTime).toISOString().slice(11, 16)} UTC · Not financial advice</i>`,
  ]); // the chart link is the "Open on chart" button under the message
  return { tree, caption };
}

// Dec 16: AUTO JOURNAL. Every posted entry alert is written to Redis hash 'jr' (key sym:iv:closeTime, zset 'jrz' keeps the order, last
// 400 kept) and every TP/stop/time-stop result card updates it, so the app's Trade journal fills in and scores itself. Result R is the
// same "1/3 at each TP" booked R the result cards show; $ = R x $1 risk. Trades posted before this update are added at their first result.
function bookedR(t, e) {
  const priorTp = Math.max(0, ...t.events.filter(v => /^TP\d$/.test(v.type) && v.time <= e.time && v !== e).map(v => +v.type.slice(2)));
  const kTp = /^TP\d$/.test(e.type) ? +e.type.slice(2) : 0, bTp = Math.max(kTp, priorTp);
  if (e.type === 'TS' || e.tsp) return evR(t, e);
  const T = tpX(t), sr = e.type === 'SL' ? evR(t, e) : 0;
  const w = t.tp1All ? 1 : t.w1 > 0 && t.w1 < 1 ? t.w1 : 0; // Dec 22 split shorts: w at TP1, the rest at TP3 or at the stop
  if (w) return bTp === 0 ? evR(t, e) : w * T + (1 - w) * (e.type === 'SL' ? sr : kTp === 3 ? (t.tp3R || 3) * T : 0);
  return e.type === 'SL' ? bTp * (bTp + 1) / 6 * T + (3 - bTp) / 3 * sr : (kTp === 3 ? (3 + (t.tp3R || 3)) / 3 : kTp * (kTp + 1) / 6) * T;
}
// Dec 20 (owner: "tag each journal trade with the filters that applied"): the live filters and models this trade was checked by when it
// was posted, so the journal can be split by filter later. on = every switchable live filter the trade had to pass (it passed them all,
// or it would not be posted); the other fields say how the models and stop treated it. Read from the settings of the scan that posted it.
function journalFilters(x, iv) {
  const L = x.side === 'LONG', pat = Array.isArray(x.pat) ? x.pat : [], on = [];
  if (x.learnOk || x.regime) on.push(x.regime ? 'learning (BTC regime pass)' : 'learning');
  if (x.evBar !== null && x.evBar !== undefined) on.push('evGate');
  if (L && EMA_STACK_LONG) on.push('emaStack');
  if (L && CM_LIVE && x.cm) on.push('unsupervised');
  if (!L && STRUCT_SHORT) on.push(x.ms === 0 && CRT1H_PASS && pat.includes('crt1h') ? 'structure (1h CRT pass)' : 'structure');
  if (!L && BADPAT_SHORT) on.push('badPattern');
  if (!L && CRT1H_SHORT) on.push('crt1hOnly');
  if (!L && NO_CRT4H_SHORT) on.push('noCrt4h');
  if (!L && SHORT_BODY_MAX > 0) on.push('shortBody max ' + SHORT_BODY_MAX + ' ATR');
  if (!L && FOL_ON && x.sym !== 'BTCUSDT') on.push('btcFollower');
  if (VOL_MAX > 0 && (VOL_MAX_SIDE === 'BOTH' || (L ? 'LONG' : 'SHORT') === VOL_MAX_SIDE)) on.push('volMax ' + VOL_MAX + 'x');
  if (x.kind === 'PULL') on.push('pullback');
  if (isRetestS(x)) on.push('retest short');
  if (x.swept) on.push('sweep entry');
  if (x.htfFlat) on.push('HTF flat (paper, let through)');
  if (x.alertOnly) on.push('long (alert only, not auto-traded)');
  if (x.lowVol) on.push(noAuto(x) ? 'under $30M a day (alert only, not auto-traded)' : 'under $30M a day (paper, let through)');
  if (x.near50) on.push('close above SMA50 (paper, let through)');
  if (x.crtAg) on.push('4h CRT sweep against (paper, let through)');
  let lock = null; try { const c = require('../lib/smalllock.js').CFG(); if (c.on && c.sides.includes(x.side) && c.ivs.includes(iv)) lock = c.lockR; } catch (e) {}
  return { on, ev: x.evBar ?? null, by: x.src === 'UNSUPERVISED' ? 'unsupervised' : 'supervised',
    cm: x.cm ? { g: x.cm.group, v: x.cm.verdict, live: !!(L && CM_LIVE) } : null, stake: x.rl ? x.rl.stake : 1, ...(x.lh ? { lh: x.lh } : {}),
    stop: x.swept ? 'sweep' : x.kind === 'PULL' ? 'pullback' : x.pstop ? (x.pwide ? 'pattern (widened)' : 'pattern') : x.sizeR > 0 && x.sizeR < x.risk ? 'swing' : 'atr',
    lock, pat: pat.slice(0, 6) };
}
async function journalEntry(x, iv) {
  const k = `${x.sym}:${iv}:${x.closeTime}`;
  let fl = null; try { fl = journalFilters(x, iv); } catch (e) {}
  const rec = { sym: x.sym, iv, side: x.side, entry: x.entry, stop: x.stop, tp1: x.tp1, tp2: x.tp2, tp3: x.tp3, u: +(unitOf(x) / x.entry * 100).toFixed(3), t: x.closeTime, posted: Date.now(),
    model: x.model ? { p: x.model.p, ev: x.model.ev, skip: !!x.model.skip } : null, fl, status: 'open', tp: 0, r: null, events: [] };
  await redis([['HSETNX', 'jr', k, JSON.stringify(rec)], ['ZADD', 'jrz', 'NX', String(x.closeTime), k]]);
  const old = (await redis([['ZRANGE', 'jrz', '0', '-401']]))[0] || [];
  if (old.length) await redis([['ZREM', 'jrz', ...old], ['HDEL', 'jr', ...old]]);
}
async function journalResult(t, e, iv) {
  const k = `${t.sym}:${iv}:${t.closeTime}`;
  let rec = null; try { rec = JSON.parse((await redis([['HGET', 'jr', k]]))[0] || 'null'); } catch (er) {}
  if (!rec) rec = { sym: t.sym, iv, side: t.side, entry: t.entry, stop: t.stop, tp1: t.tp1, tp2: t.tp2, tp3: t.tp3, u: +(unitOf(t) / t.entry * 100).toFixed(3), t: t.closeTime, posted: t.closeTime, model: null, status: 'open', tp: 0, r: null, events: [], late: 1 };
  if ((rec.events || []).some(v => v.type === e.type)) return;
  if (!(rec.u > 0)) { rec.u = +(unitOf(t) / t.entry * 100).toFixed(3); rec.stop = t.stop; } // posted before Dec 24: from here on counted in real money
  const r = +bookedR(t, e).toFixed(2);
  rec.events = (rec.events || []).concat({ type: e.type, price: e.price, at: e.time || Date.now(), r });
  if (/^TP\d$/.test(e.type)) rec.tp = Math.max(rec.tp || 0, +e.type.slice(2));
  rec.r = r; rec.exit = e.price;
  if (e.type === 'SL' || e.type === 'TS' || e.type === 'TP3') { rec.status = e.type === 'TP3' ? 'tp3' : e.type === 'TS' ? (e.bw ? 'btc exit' : 'time stop') : r > 0.05 ? 'stop in profit' : r >= -0.05 ? 'breakeven' : 'stopped'; rec.closed = e.time || Date.now(); }
  else rec.status = 'tp' + rec.tp + ' (running)';
  await redis([['HSET', 'jr', k, JSON.stringify(rec)], ['ZADD', 'jrz', 'NX', String(t.closeTime), k]]);
}
function outcomeCard(t, e, ohlc, n, interval, lev, useTrend) {
  const dir = t.side === 'LONG' ? 1 : -1;
  const move = dir * (e.price - t.entry) / t.entry * 100;
  const stopPct = t.risk / t.entry * 100;
  const prot = e.type === 'SL' && e.r >= 0; // stop that had already been moved up: profit protected, not a loss
  const win = e.type.startsWith('TP') || (e.type === 'TS' && e.r > 0) || prot;
  const title = e.type === 'TS' && e.bw ? 'BTC WARNING EXIT' : e.type === 'TS' ? 'TIME STOP' : e.type === 'SL' ? (prot ? (e.r >= 0.98 * tpOfRisk(t) ? 'STOP HIT AT TP1' : e.r > 0 ? 'PROTECTED STOP HIT' : 'STOPPED AT BREAKEVEN') : 'STOP LOSS HIT') : e.type === 'TP3' ? 'FINAL TP3 HIT' : `${e.type} HIT`;
  const head = e.type === 'TS' && e.bw ? `⚠️ BTC WARNING EXIT — BTC ${e.btcRet > 0 ? '+' : ''}${e.btcRet}% against the trade, closed early` : e.type === 'TS' ? '⏱️ TIME STOP — closed, no TP1 in time' : e.type === 'SL' ? (prot ? (e.r >= 0.98 * tpOfRisk(t) ? '🛡️ STOP HIT AT TP1 — profit protected' : e.r > 0 ? '🛡️ PROTECTED STOP HIT — closed in profit' : '🟰 STOPPED AT BREAKEVEN — profit already booked') : '🛑 STOP LOSS HIT') : e.type === 'TP3' ? '🎯 TP3 FINAL TARGET HIT' : `✅ ${e.type} HIT`;
  const held = dur(e.time - t.closeTime);
  const kTp = /^TP\d$/.test(e.type) ? +e.type.slice(2) : 0;
  const booked = bookedR(t, e); // 1/3 at each target, or the short split (t.w1)
  const worst = kTp && kTp < 3 ? (t.w1 > 0 && t.w1 < 1 ? t.w1 * tpX(t) - (smOf(t.side) > 0 ? 0 : (1 - t.w1) * stopX(t)) : slScale(kTp, t.side) * tpX(t)) : null; // result if the stop is hit later (with the stop rule in force)
  const end = Math.min(n, e.idx + 3);
  const start = Math.max(0, t.idx - 14, end - 45); // ~14 candles of context before entry; long trades keep the last 45 candles
  const exitText = e.type === 'SL' ? (prot ? (e.r >= 0.98 * tpOfRisk(t) ? 'STOP @ TP1' : e.r > 0 ? 'PROT STOP' : 'BE STOP') : 'STOP LOSS') : e.type === 'TS' ? (e.bw ? 'BTC EXIT' : 'TIME STOP') : e.type + ' HIT', upExit = e.price >= t.entry;
  const tree = cardTree({
    ...(isRetestS(t) ? { own: RETEST_CARD } : {}), sym: t.sym, side: t.side, tag: `${t.side} • ${interval.toUpperCase()} • ${lev}X`,
    rows: levelRows(t, e.type), ohlc, from: start, to: end, levels: levelLines(t, e.type), mark: t.idx, chartH: 400, noRows: true,
    extra: { color: win ? BIN_G : BIN_R, exit: { idx: e.idx, price: e.price }, labels: [
      { idx: e.idx, price: e.price, text: exitText, bg: win ? BIN_G : BIN_R, above: upExit },
      { idx: t.idx, price: t.entry, text: 'ENTRY', bg: '#EAECEF', fg: '#0B0E11', above: !upExit },
    ], path: t.idx >= start ? [{ idx: t.idx, price: t.entry }, { idx: e.idx, price: e.price }] : null },
    banner: { color: win ? C.green : C.red, title, sub: `MOVE ${sgn(move)}% • ${lev}X ROI ${sgn(move * lev)}% • BOOKED ${sgn(booked)}R • ${held}` },
  });
  const exitLabel = e.type === 'SL' ? 'Stop' : e.type === 'TS' ? 'Exit' : e.type;
  const lines = [
    `${head}`,
    ...(isRetestS(t) ? ['🔁 <b>RETEST SHORT</b>'] : []),
    `<b>${t.sym} · ${t.side}</b> · ${interval.toUpperCase()} · ${lev}x`,
    '',
    `<b>Entry</b>  <code>${fmt(t.entry)}</code>`,
    `<b>${exitLabel}</b>  <code>${fmt(e.price)}</code>`,
    '',
    `<b>Move</b> ${sgn(move)}% · <b>ROI</b> ${sgn(move * lev)}%`,
    `<b>Price reached</b> ${sgn(evR(t, e))}R · <b>Booked so far</b> ${sgn(booked)}R${worst !== null ? ' <i>(' + sgn(worst) + 'R if stopped later)</i>' : ''}`,
    `<b>Held</b> ${held}`,
  ];
  if (e.type !== 'SL' && e.type !== 'TS' && e.type !== 'TP3') lines.push('', '<i>Trade still open' + (smOf(t.side) === 0 ? ', stop unchanged.' : kTp === 1 ? ' — move your stop to entry (breakeven).' : smOf(t.side) === 1 ? ' — move your stop to TP1 (profit locked).' : ' — keep the stop at entry.') + '</i>');
  if (stopPct * lev >= 100) lines.push('', `⚠️ At ${lev}x the ${stopPct.toFixed(1)}% stop is beyond liquidation: a real trade would have been liquidated first.`);
  lines.push('', `<i>${interval.toUpperCase()} ${t.kind === 'DI' ? 'DI cross + ADX' : t.kind === 'RETEST' ? 'break + retest' : t.kind === 'PULL' ? 'SMA20 pullback' : 'SMA20 cross'}${useTrend ? ' + SMA50' : ''} · theoretical, no fees/slippage</i>`);
  const caption = lines.join('\n');
  return { tree, caption };
}


// ---------------------------------------------------------------- daily report card
function reportCard(rep, dateLabel) {
  const W = 900, rowH = 46;
  const groups = [
    { key: 'TP3', label: 'TP3 HIT', color: C.green, items: rep.tp3 },
    { key: 'TP2', label: 'TP2 HIT', color: C.green, items: rep.tp2 },
    { key: 'TP1', label: 'TP1 HIT', color: '#86efac', items: rep.tp1 },
    { key: 'SL', label: 'STOP LOSS', color: C.red, items: rep.sl },
  ].filter(g => g.items.length);
  const MAXROWS = 6;
  const chip = (t, color) => el('div', { padding: '8px 16px', borderRadius: 10, background: color + '22', border: `2px solid ${color}`, fontSize: 22, fontWeight: 700, color: C.white }, t.sym.replace('USDT', '') + (t.side === 'LONG' ? ' L' : ' S'));
  const groupBlock = (g) => {
    const shown = g.items.slice(0, 18);
    const more = g.items.length - shown.length;
    return el('div', { flexDirection: 'column', marginTop: 18, background: C.panel, borderRadius: 14, padding: '16px 20px', borderLeft: `8px solid ${g.color}` }, [
      el('div', { justifyContent: 'space-between', alignItems: 'center' }, [
        el('div', { fontSize: 26, fontWeight: 800, color: g.color, letterSpacing: 1 }, g.label),
        el('div', { fontSize: 24, fontWeight: 700, color: C.white }, String(g.items.length)),
      ]),
      el('div', { flexWrap: 'wrap', gap: 10, marginTop: 12 }, shown.map(t => chip(t, g.color)).concat(more > 0 ? [el('div', { fontSize: 20, color: C.mute, alignItems: 'center' }, `+${more} more`)] : [])),
    ]);
  };
  const rows = groups.reduce((a, g) => a + Math.ceil(Math.min(g.items.length, 18) / 6), 0);
  const H = 640 + groups.length * 110 + rows * 52;
  const good = rep.totalR >= 0;
  const stat = (label, value, color) => el('div', { flex: 1, flexDirection: 'column', alignItems: 'center', background: C.panel, borderRadius: 14, padding: '16px 8px' }, [
    el('div', { fontSize: 18, color: C.mute, letterSpacing: 2 }, label),
    el('div', { fontSize: 40, fontWeight: 800, color: color || C.white, marginTop: 6 }, value),
  ]);
  return el('div', { width: W, height: H, background: C.bg, color: C.white, fontFamily: 'Inter' }, [el('div', { width: 812, height: H - 80, flexDirection: 'column', margin: '40px 44px' }, [
    el('div', { justifyContent: 'space-between', alignItems: 'center' }, [
      el('div', { alignItems: 'center', gap: 14 }, [
        el('div', { width: 46, height: 46, borderRadius: 11, background: '#e11d48', alignItems: 'center', justifyContent: 'center', fontSize: 26, fontWeight: 800 }, 'S'),
        el('div', { flexDirection: 'column' }, [
          el('div', { fontSize: 28, fontWeight: 800, letterSpacing: 3 }, 'SIGNALS'),
          el('div', { fontSize: 13, letterSpacing: 7, color: C.mute }, 'BOT'),
        ]),
      ]),
      el('div', { fontSize: 17, color: C.mute, letterSpacing: 2 }, 'BINANCE FUTURES · USDT-M PERP'),
    ]),
    el('div', { fontSize: 64, fontWeight: 800, marginTop: 22, letterSpacing: -1 }, 'DAILY REPORT'),
    el('div', { fontSize: 24, color: C.mute, marginTop: 4, letterSpacing: 2 }, `${dateLabel} · ${rep.interval.toUpperCase()} SIGNALS`),
    el('div', { gap: 12, marginTop: 24 }, [
      stat('POSTED', String(rep.total)),
      stat('WINS', String(rep.wins), C.green),
      stat('LOSSES', String(rep.losses), C.red),
      stat('OPEN', String(rep.open), C.soft),
    ]),
    el('div', { gap: 12, marginTop: 12 }, [
      stat('WIN : BE : LOSS', `${rep.wins} : ${rep.be} : ${rep.losses}`, good ? C.green : C.red),
      stat('AVG R', rep.avgR === null ? 'n/a' : (rep.avgR >= 0 ? '+' : '') + rep.avgR + 'R', good ? C.green : C.red),
      stat('WIN RATE', rep.winRate, good ? C.green : C.red),
      stat('TOTAL R', (rep.totalR >= 0 ? '+' : '') + rep.totalR + 'R', good ? C.green : C.red),
    ]),
    ...groups.map(groupBlock),
    el('div', { marginTop: 22, justifyContent: 'center', fontSize: 18, color: C.mute }, 'Net of fees. 1/3 closed at each TP, ' + stopRuleText() + '.'),
  ])]);
}

function buildReport(trades, interval) {
  // Chips are grouped by the best target reached; the numbers use the realistic score (1/3 off at each TP, stop unchanged, fees deducted).
  const rep = { interval, tp1: [], tp2: [], tp3: [], sl: [], openList: [] };
  // Dec 15: a TP1-then-stop-at-entry trade nets about +0.1R after fees, so "above 0R = win" printed 100% win rates while the R total fell.
  // Now: win = net R >= +0.2, breakeven = between -0.2 and +0.2, loss = -0.2 or worse. Win rate counts breakevens in the total.
  let totalR = 0, wins = 0, losses = 0, be = 0, wonR = 0, lostR = 0;
  for (const t of trades) {
    const best = bestTp(t);
    if (best === 3) rep.tp3.push(t);
    else if (best === 2) rep.tp2.push(t);
    else if (best === 1) rep.tp1.push(t);
    else if (t.status === 'SL' || t.status === 'TS') rep.sl.push(t);
    const r = tradeR(t);
    if (r === null) rep.openList.push(t);
    else { totalR += r; if (r >= 0.2) wins++; else if (r <= -0.2) losses++; else be++; if (r > 0) wonR += r; else lostR += r; }
  }
  rep.total = trades.length;
  rep.wins = wins;
  rep.losses = losses;
  rep.be = be;
  rep.open = rep.openList.length;
  const closed = wins + losses + be;
  rep.winRate = closed ? (wins / closed * 100).toFixed(0) + '%' : 'n/a';
  rep.avgR = closed ? +(totalR / closed).toFixed(2) : null;
  rep.wonR = +wonR.toFixed(1); rep.lostR = +lostR.toFixed(1);
  rep.totalR = +totalR.toFixed(1);
  return rep;
}
function reportCaption(rep, dateLabel) {
  const list = (a) => a.map(t => t.sym.replace('USDT', '')).join(', ');
  const row = (icon, name, a) => a.length ? `${icon} <b>${name} (${a.length}):</b> ${list(a)}` : null;
  return [
    `📊 <b>Daily report · ${dateLabel}</b> · ${rep.interval.toUpperCase()}`,
    '',
    `<b>Posted</b> ${rep.total} · <b>Open</b> ${rep.open}`,
    `<b>Win / Breakeven / Loss</b> ${rep.wins} / ${rep.be} / ${rep.losses} · <b>Win rate</b> ${rep.winRate}`,
    `<b>Net</b> ${sgn(rep.totalR, 1)}R · <b>Avg</b> ${rep.avgR === null ? 'n/a' : sgn(rep.avgR, 2) + 'R'} · <b>Won</b> +${rep.wonR}R · <b>Lost</b> ${rep.lostR}R`,
    '',
    row('🎯', 'TP3', rep.tp3), row('✅', 'TP2', rep.tp2), row('✅', 'TP1', rep.tp1), row('🛑', 'Stop', rep.sl),
    '',
    `<i>1/3 closed at each TP · ${FEE_PCT}% fees+slippage deducted · win = +0.2R or better, breakeven = between -0.2R and +0.2R</i>`,
  ].filter(l => l !== null).join('\n').replace(/\n{3,}/g, '\n\n');
}

// ---------------------------------------------------------------- delivery
// Dec 18 (owner: "one window, not a new browser tab every time"): buttons open the chart as a Telegram Mini App (web_app) inside Telegram,
// which reuses one window. Private chats only; falls back to normal links in a group chat, if Telegram refuses, or with env TG_WEBAPP=0.
const btn = (text, url, web) => web ? { text, web_app: { url } } : { text, url };
const keyboard = (url, take, web) => ({ inline_keyboard: [[btn('📈 Open on chart', url, web)]] });
const toMd = (s) => s.replace(/<a href="(.*?)">(.*?)<\/a>/g, (m, u, t) => `[${t}](${u.replace(/&amp;/g, '&')})`).replace(/<b>(.*?)<\/b>/g, '**$1**').replace(/<[^>]+>/g, '');
async function deliver(caption, png, replyTo, linkUrl, take) { // Dec 23: the ⚡ Take trade button is gone (owner), take is unused
  const out = [];
  let msgId = null, tgOk = true;
  const { TG_TOKEN, TG_CHAT_ID, DISCORD_WEBHOOK } = process.env;
  if (TG_TOKEN && TG_CHAT_ID) {
    let web = process.env.TG_WEBAPP !== '0' && +TG_CHAT_ID > 0 && !!linkUrl && /^https:/.test(linkUrl);
    const callOnce = (usePhoto) => {
      if (usePhoto) {
        const fd = new FormData();
        fd.append('chat_id', TG_CHAT_ID); fd.append('caption', caption); fd.append('parse_mode', 'HTML');
        if (replyTo) { fd.append('reply_to_message_id', String(replyTo)); fd.append('allow_sending_without_reply', 'true'); }
        if (linkUrl) fd.append('reply_markup', JSON.stringify(keyboard(linkUrl, take, web)));
        fd.append('photo', new Blob([png], { type: 'image/png' }), 'signal.png');
        return fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendPhoto`, { method: 'POST', body: fd });
      }
      return fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: TG_CHAT_ID, text: caption, parse_mode: 'HTML', ...(linkUrl ? { reply_markup: keyboard(linkUrl, take, web) } : {}), ...(replyTo ? { reply_to_message_id: +replyTo, allow_sending_without_reply: true } : {}) }),
      });
    };
    const call = (usePhoto) => tgRetry(() => callOnce(usePhoto));
    try {
    let r = await call(!!png);
    if (r.status === 400 && web) { web = false; r = await call(!!png); } // Telegram refused the Mini App button: send plain link buttons
    if (r.status === 429) { // rate limited: wait what Telegram asks, retry once
      let wait = 3;
      try { wait = Math.min(15, (await r.json()).parameters.retry_after || 3); } catch (e) {}
      await sleep(wait * 1000);
      r = await call(!!png);
    }
    if (!r.ok && png) r = await call(false); // photo failed: still deliver the text
    try { msgId = (await r.clone().json()).result.message_id; } catch (e) {}
    tgOk = r.ok;
    out.push('telegram:' + r.status);
    } catch (e) { // still no connection: report "not sent" (the caller frees the key so a later scan can send it) instead of stopping the whole scan
      if (!notConnected(e)) throw e;
      tgOk = false; out.push('telegram:no connection');
      console.error('[telegram] not sent, no connection after 3 tries');
    }
  }
  if (DISCORD_WEBHOOK) {
    let r;
    if (png) {
      const fd = new FormData();
      fd.append('payload_json', JSON.stringify({ content: toMd(caption).slice(0, 1900) }));
      fd.append('files[0]', new Blob([png], { type: 'image/png' }), 'signal.png');
      r = await fetch(DISCORD_WEBHOOK, { method: 'POST', body: fd });
    } else {
      r = await fetch(DISCORD_WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: toMd(caption).slice(0, 1900) }) });
    }
    out.push('discord:' + r.status);
  }
  return { via: out, ok: out.length > 0 && tgOk, msgId };
}

// ---- Market mood alert: Fear & Greed + BTC move + funding. Sends to Telegram only when the mood or the danger flag CHANGES. ----
async function marketMood(btcMom, interval, dry) {
  const out = { mood: null, warn: null, sent: false };
  try {
    const st = btcMom ? btcMom.stateAt(Date.now()) : null;                       // BTC short-term move on the scan interval
    let fng = null, fngLabel = null;
    try { const r = await fetch('https://api.alternative.me/fng/?limit=1'); if (r.ok) { const j = await r.json(); fng = +j.data[0].value; fngLabel = j.data[0].value_classification; } } catch (e) {}
    let fund = null;                                                              // average funding rate (%) across the majors
    try {
      const r = await mdFetch(`${BASE}/fapi/v1/premiumIndex`);
      if (r.ok) {
        const all = await r.json(), want = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'BNBUSDT', 'DOGEUSDT'];
        const v = all.filter(x => want.includes(x.symbol)).map(x => +x.lastFundingRate * 100);
        if (v.length) fund = v.reduce((a, b) => a + b, 0) / v.length;
      }
    } catch (e) {}
    // score: -2 .. +2 (greed positive)
    let score = 0;
    if (fng !== null) score += fng >= 75 ? 1 : fng >= 55 ? 0.5 : fng <= 25 ? -1 : fng <= 45 ? -0.5 : 0;
    if (fund !== null) score += fund >= 0.03 ? 0.5 : fund <= -0.01 ? -0.5 : 0;
    // Dec 18: the BTC move no longer moves the mood (it only drives the warning line), and an Extreme Fear / Extreme Greed
    // reading pins the mood, so a short BTC bounce can't flip FEARFUL -> NEUTRAL -> FEARFUL.
    const mood = fng !== null && fng <= 25 ? 'FEARFUL' : fng !== null && fng >= 75 ? 'GREEDY' : score >= 1 ? 'GREEDY' : score <= -1 ? 'FEARFUL' : 'NEUTRAL';
    let warn = 'NONE';
    if (st && st.ret >= BTC_BOUNCE_PCT) warn = 'SHORTS_DANGEROUS';                 // BTC rising: shorts get squeezed
    else if (st && st.ret <= -BTC_BOUNCE_PCT) warn = 'LONGS_DANGEROUS';             // BTC falling: longs get hit
    out.mood = mood; out.warn = warn;
    out.detail = { fng, fngLabel, fundingPct: fund === null ? null : +fund.toFixed(4), btcRetPct: st ? st.ret : null, btcVolX: st ? st.volX : null, score };
    const stateNow = mood + '|' + warn;
    let last = null;
    if (HAS_REDIS) { try { last = (await redis([['GET', 'mood:last']]))[0]; } catch (e) {} }
    // Dec 16: the warning state, every 15m run, for the BTC-warning profit lock + re-entry (lib/btclock.js). since = when this warning began.
    if (HAS_REDIS && !dry && st) {
      try {
        let prev = null; try { prev = JSON.parse((await redis([['GET', 'bw:state']]))[0] || 'null'); } catch (e) {}
        const since = prev && prev.warn === warn && prev.since ? prev.since : Date.now();
        await redis([['SET', 'bw:state', JSON.stringify({ warn, ret: st.ret, since, at: Date.now() }), 'EX', '1800']]);
        out.bwState = { warn, since: new Date(since).toISOString().slice(11, 16) + ' UTC' };
      } catch (e) {}
    }
    if (last === stateNow) return out;                                            // nothing changed: stay quiet
    if (!HAS_REDIS && !dry) return out;                                           // without Redis we cannot remember the last state, so do not spam
    const icon = mood === 'GREEDY' ? '🟢' : mood === 'FEARFUL' ? '🔴' : '⚪';
    const lines = [`${icon} <b>Market mood: ${mood}</b>`];
    const facts = [];
    if (fng !== null) facts.push(`Fear & Greed ${fng} (${fngLabel})`);
    if (fund !== null) facts.push(`funding ${fund.toFixed(4)}%`);
    if (facts.length) lines.push(facts.join(' · '));
    if (st) lines.push(`BTC ${st.ret > 0 ? '+' : ''}${st.ret}% over ${BTC_BOUNCE_BARS}×${interval} · volatility ${st.volX}x`);
    if (warn === 'SHORTS_DANGEROUS') lines.push('', '⚠️ <b>BTC is rising: shorts are dangerous.</b>');
    if (warn === 'LONGS_DANGEROUS') lines.push('', '⚠️ <b>BTC is dropping: longs are dangerous.</b>');
    if (warn === 'NONE' && last && last.endsWith('SHORTS_DANGEROUS')) lines.push('', '✅ Short danger over, BTC has calmed down.');
    if (warn === 'NONE' && last && last.endsWith('LONGS_DANGEROUS')) lines.push('', '✅ Long danger over, BTC has calmed down.');
    if (dry) { out.preview = lines.join('\n'); return out; }
    const d = await deliver(lines.join('\n'), null);
    if (d.ok && HAS_REDIS) { try { await redis([['SET', 'mood:last', stateNow, 'EX', TTL]]); } catch (e) {} }
    out.sent = d.ok;
  } catch (e) { out.error = String(e.message || e); }
  return out;
}

// ---------------------------------------------------------------- handler
// ---- LTF ENTRY PAPER TEST (Dec 21, owner: "put the lower-timeframe entry on paper first"). PAPER ONLY: alerts, auto-trade, scoring untouched.
// After a 15m alert closes, drop to the 5m for the next LTF_WIN candles (30 min). LONG: wait for a dip (a red 5m candle), then enter when a
// 5m candle closes above the previous 5m high (the turn). SHORT mirrored. Not triggered in time = missed (0R). Price through the live stop
// before the turn = skipped (0R). Two versions, same TP prices as the alert, stop moves as live (entry after TP1, TP1 after TP2), time stop 3h:
//   ltf   = better entry, SAME stop and SAME size as the live trade (R in the live trade's R)
//   tight = stop just past the 5m pullback low/high (0.1 ATR), same $ risk, so a bigger position (R in its own risk)
// Each finished alert is scored once (5m candles fetched for at most LTF_MAX coins per scan) and kept in Redis ltf:log:<interval>.
const LTF_WIN = 6, LTF_MAX = 6, LTF_BUF_ATR = 0.1;
function ltfLeg(t, k5) {
  const long = t.side === 'LONG', after = k5.filter(x => +x[0] >= t.closeTime + 1).map(x => ({ o: +x[1], h: +x[2], l: +x[3], c: +x[4], ct: +x[6] }));
  if (after.length < LTF_WIN) return null;
  let dip = false, ext = long ? Infinity : -Infinity, fill = -1;
  for (let j = 0; j < LTF_WIN; j++) {
    const b = after[j]; ext = long ? Math.min(ext, b.l) : Math.max(ext, b.h);
    if (long ? ext <= t.stop : ext >= t.stop) return { skip: 1 };
    if (dip && j > 0 && (long ? b.c > after[j - 1].h : b.c < after[j - 1].l)) { fill = j; break; }
    if (long ? b.c < b.o : b.c > b.o) dip = true;
  }
  if (fill < 0) return { miss: 1 };
  const e = after[fill].c, Rl = Math.abs(t.entry - t.stop), tps = [t.tp1, t.tp2, t.tp3];
  const buf = LTF_BUF_ATR * (t.atr || Rl / 2);
  let tStop = long ? ext - buf : ext + buf; if (long ? tStop <= t.stop : tStop >= t.stop) tStop = t.stop;
  if (long ? e <= tStop || tps[0] <= e : e >= tStop || tps[0] >= e) return { miss: 1, late: 1 }; // already at TP1 or under the stop: no trade
  const run = (stop0, Ru) => {
    let b = 0, cur = stop0, got = 0; const tsBars = (tsOf(long ? 'LONG' : 'SHORT') || 12) * 3;
    for (let j = fill + 1; j < after.length; j++) {
      const x = after[j];
      if (b === 0 && j - fill > tsBars) return got + ((long ? after[j - 1].c - e : e - after[j - 1].c) / Ru);
      if (long ? x.l <= cur : x.h >= cur) return got + (3 - b) / 3 * ((long ? cur - e : e - cur) / Ru);
      let reached = b; tps.forEach((lv, m) => { if (long ? x.h >= lv : x.l <= lv) reached = Math.max(reached, m + 1); });
      if (reached > b) { for (let m = b; m < reached; m++) got += ((long ? tps[m] - e : e - tps[m]) / Ru) / 3; b = reached; if (b === 3) return got;
        if (smOf(long ? 'LONG' : 'SHORT') > 0) { const ns = smOf(long ? 'LONG' : 'SHORT') === 1 && b >= 2 ? tps[0] : e; if (long ? ns > cur : ns < cur) cur = ns; } }
    }
    return null; // still running
  };
  const g1 = run(t.stop, Rl), Rt = Math.abs(e - tStop), g2 = run(tStop, Rt);
  if (g1 === null || g2 === null) return null;
  return { ltf: +(g1 - FEE_PCT / (Rl / t.entry * 100)).toFixed(3), tight: +(g2 - FEE_PCT / (Rt / e * 100)).toFixed(3), better: +((long ? t.entry - e : e - t.entry) / Rl).toFixed(3), stopPct: +(Rt / e * 100).toFixed(2) };
}
function ltfReport(rows) {
  const out = { note: 'paper only. live = the real alert (net R). ltf = 5m turn entry with the live stop and size; tight = 5m turn entry with the stop under the 5m pullback, same $ risk. missed/skipped count as 0R; missedLiveR = what the missed trades made live (the cost of waiting). betterAvgR = how much better the 5m entry price was, in live R. Worth going live when ltfTotalR or tightTotalR stays clearly above liveTotalR past ~100 trades per side.' };
  for (const sd of ['LONG', 'SHORT']) {
    const a = rows.filter(r => r.side === sd && typeof r.base === 'number'); if (!a.length) { out[sd] = { trades: 0 }; continue; }
    const f = a.filter(r => r.x && r.x.ltf !== undefined), ms = a.filter(r => r.x && r.x.miss), sk = a.filter(r => r.x && r.x.skip);
    const sum = (arr, fn) => +arr.reduce((s2, r) => s2 + fn(r), 0).toFixed(1), av = (arr, fn) => arr.length ? +(arr.reduce((s2, r) => s2 + fn(r), 0) / arr.length).toFixed(3) : null;
    out[sd] = { trades: a.length, filled: f.length, missed: ms.length, skippedStopFirst: sk.length,
      liveTotalR: sum(a, r => r.base), ltfTotalR: sum(f, r => r.x.ltf), tightTotalR: sum(f, r => r.x.tight),
      filledLiveR: sum(f, r => r.base), missedLiveR: sum(ms, r => r.base), skippedLiveR: sum(sk, r => r.base),
      winRate: { live: a.length ? Math.round(a.filter(r => r.base > 0).length / a.length * 100) + '%' : 'n/a', ltf: f.length ? Math.round(f.filter(r => r.x.ltf > 0).length / f.length * 100) + '%' : 'n/a', tight: f.length ? Math.round(f.filter(r => r.x.tight > 0).length / f.length * 100) + '%' : 'n/a' },
      betterAvgR: av(f, r => r.x.better), tightStopAvgPct: av(f, r => r.x.stopPct) };
  }
  return out;
}
async function ltfShadowRun(allTrades, interval, deadline) {
  const key = 'ltf:log:' + interval, have = new Set(((await redis([['HKEYS', key]]))[0]) || []), now = Date.now();
  const todo = allTrades.filter(t => isFinal(t) && now - t.closeTime < 3 * 86400000 && !have.has(`${t.sym}:${t.closeTime}`));
  const bySym = {}; todo.forEach(t => { (bySym[t.sym] = bySym[t.sym] || []).push(t); });
  const add = [];
  for (const sym of Object.keys(bySym).slice(0, LTF_MAX)) {
    if (Date.now() > deadline) break;
    try {
      const st = Math.min(...bySym[sym].map(t => t.closeTime)) + 1;
      const r = await mdFetch(`${BASE}/fapi/v1/klines?symbol=${sym}&interval=5m&startTime=${st}&limit=1000`); if (!r.ok) continue;
      const k5 = closedOnly(await r.json());
      for (const t of bySym[sym]) { const x = ltfLeg(t, k5); if (x) add.push(`${sym}:${t.closeTime}`, JSON.stringify({ side: t.side, base: +tradeR(t).toFixed(3), x })); }
    } catch (e) {}
  }
  if (add.length) await redis([['HSET', key, ...add]]);
  const raw = (await redis([['HGETALL', key]]))[0] || [], rows = [];
  for (let k = 0; k < raw.length; k += 2) { try { rows.push(JSON.parse(raw[k + 1])); } catch (e) {} }
  return Object.assign({ source: 'trade log (this timeframe), grows from Dec 21', scoredThisRun: add.length / 2, waiting: todo.length - add.length / 2 }, ltfReport(rows));
}

// ---- LTF ENTRY ALERTS (Dec 21, owner: "let the 5m send its own setups, without interfering with the other one"). Runs from the every-minute
// checker. For every 15m alert that was SENT (Redis lastsig), it watches the next LTF_WIN 5m candles with the same rule as the ltfShadow
// paper test; when the 5m turn comes, ONE extra Telegram message goes out: "5m entry", with the better entry and the tight 5m stop.
// Information only: no auto-trade, no orders, no change to the 15m alert, its tracking or its stats. Each alert is handled once (Redis ltfa:*).
// OFF since Dec 22 (owner): the 5m entry did worse than the live entry on both sides (longs -0.1R vs +33.9R, shorts +17.7R vs +21.6R). env LTF_ALERTS=1 turns it on.
async function ltfLiveAlerts(send) {
  const raw = (await redis([['HGETALL', 'lastsig']]))[0] || [], now = Date.now(), out = [];
  const winMs = (LTF_WIN * 5 + 3) * 60000;
  for (let k = 0; k < raw.length && out.length < 8; k += 2) {
    let a; try { a = JSON.parse(raw[k + 1]); } catch (e) { continue; }
    const sym = raw[k]; if (!a || a.iv !== '15m' || !a.t || now - a.t > winMs || now < a.t) continue;
    const key = `ltfa:${sym}:${a.t}`;
    if ((await redis([['EXISTS', key]]))[0]) continue;
    const r = await mdFetch(`${BASE}/fapi/v1/klines?symbol=${sym}&interval=5m&startTime=${a.t + 1}&limit=${LTF_WIN + 1}`); if (!r.ok) continue;
    const bars = closedOnly(await r.json()).map(x => ({ o: +x[1], h: +x[2], l: +x[3], c: +x[4] })).slice(0, LTF_WIN);
    const long = a.side === 'LONG', done = (why) => redis([['SET', key, why, 'EX', '172800']]);
    let dip = false, ext = long ? Infinity : -Infinity, fill = -1, stopFirst = false;
    for (let j = 0; j < bars.length; j++) {
      const b = bars[j]; ext = long ? Math.min(ext, b.l) : Math.max(ext, b.h);
      if (long ? ext <= a.stop : ext >= a.stop) { stopFirst = true; break; }
      if (dip && j > 0 && (long ? b.c > bars[j - 1].h : b.c < bars[j - 1].l)) { fill = j; break; }
      if (long ? b.c < b.o : b.c > b.o) dip = true;
    }
    if (stopFirst) { await done('stop'); out.push({ sym, ltf: 'stop hit before the 5m turn' }); continue; }
    if (fill < 0) { if (bars.length >= LTF_WIN) { await done('miss'); out.push({ sym, ltf: 'no 5m turn in 30 min' }); } continue; }
    const e = bars[fill].c, Rl = Math.abs(a.entry - a.stop), buf = LTF_BUF_ATR * Rl / 2.5;
    let st = long ? ext - buf : ext + buf; if (long ? st <= a.stop : st >= a.stop) st = a.stop;
    if (long ? e >= a.tp1 || e <= st : e <= a.tp1 || e >= st) { await done('late'); out.push({ sym, ltf: 'price already at TP1' }); continue; }
    const pct = (x) => (Math.abs(x - e) / e * 100).toFixed(2), better = ((long ? a.entry - e : e - a.entry) / a.entry * 100);
    const msg = `⏱️ <b>5m ENTRY</b> · ${sym} ${long ? '🟢 LONG' : '🔴 SHORT'} · paper test, NOT auto-traded\n` +
      `From the 15m alert at ${fmt(a.entry)}: the 5m chart turned ${long ? 'up after a dip' : 'down after a bounce'}.\n` +
      `<b>Entry:</b> ${fmt(e)} (${better >= 0 ? better.toFixed(2) + '% better' : (-better).toFixed(2) + '% worse'} than the alert)\n` +
      `<b>Stop:</b> ${fmt(st)} (${pct(st)}%, past the 5m ${long ? 'pullback low' : 'bounce high'})${st === a.stop ? ' = alert stop' : ''}\n` +
      `<b>TP1/TP2/TP3:</b> ${fmt(a.tp1)} / ${fmt(a.tp2)} / ${fmt(a.tp3)} (same as the alert)\n` +
      `Same $ risk on a tighter stop = a bigger position. Scored in ltfShadow.`;
    await done('sent'); await send(msg); out.push({ sym, ltf: 'sent', entry: e, stop: st });
  }
  return out;
}

async function handleScan(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(500).json({ error: 'Set CRON_SECRET in Vercel env vars' });
  const q = req.query || {};
  let redisErr = null;
  const authed = req.headers.authorization === `Bearer ${secret}` || q.key === secret;
  // Read-only mode for logged-in chart users: dry=1 with a valid account session (X-Session header, see api/auth.js) is allowed
  // (used by the Live Scanner panel in index.html). dry=1 sends nothing and writes nothing to Redis; test=1 still needs the key.
  const wantsDry = !authed && q.dry === '1' && q.test !== '1';
  const publicDry = wantsDry && !!(await sessionEmail(req));
  if (!authed && !publicDry) return res.status(401).json({ error: wantsDry ? 'Log in to use the scanner.' : 'unauthorized' });
  if (publicDry) { // keep user scans cheap: default-size scan only; the browser may reuse an answer for a minute (not shared caches: login needed)
    if (q.candles !== undefined && +q.candles > 499) q.candles = '499';
    if (q.top !== undefined && !(+q.top > 0 && +q.top <= 100)) q.top = '100';
    if (q.pairs !== undefined) q.pairs = String(q.pairs).split(',').slice(0, 100).join(',');
    res.setHeader('Cache-Control', 'private, max-age=60');
  }
  // Dec 15: the app's Live Scanner (dry) uses the SAME filter settings as the scheduled job for that timeframe, so the signals it shows
  // are the ones the bot would send (it showed WLFIUSDT with default settings that the stricter live job never sends).
  // Every keyed, non-dry run saves its settings; a dry app scan with &like=live fills in any setting it did not pass (coin cap stays 100).
  if (HAS_REDIS) {
    const SKIP = new Set(['key', 'dry', 'test', 'only', 'purge', 'confirm', 'like', 'perCoin', 'mintrades', '_']);
    const iv0 = q.interval || '15m';
    try {
      if (authed && q.dry !== '1' && q.test !== '1' && !q.only && q.purge === undefined) {
        const keep = {}; Object.keys(q).forEach(k => { if (!SKIP.has(k)) keep[k] = String(q[k]); });
        await redis([['SET', 'liveq:' + iv0, JSON.stringify(keep)]]);
      } else if (q.dry === '1' && q.like === 'live') {
        if (publicDry && q.fresh !== '1') { // Dec 20: answer from the last scheduled scan (no CPU-heavy rescan) when it is under 1.5 candles old
          const last = JSON.parse((await redis([['GET', 'scanlast:' + iv0]]))[0] || 'null');
          if (last && Date.now() - last.at < (INTERVAL_MIN[iv0] || 15) * 90000) return res.status(200).json(Object.assign(last, { cached: true }));
        }
        const saved = JSON.parse((await redis([['GET', 'liveq:' + iv0]]))[0] || '{}');
        Object.keys(saved).forEach(k => { if (q[k] === undefined && !SKIP.has(k)) q[k] = saved[k]; });
        if (publicDry && !(+q.top > 0 && +q.top <= 100)) q.top = '100';
      }
    } catch (e) { redisErr = String(e.message || e); }
  }

  // Trade-log cleanup (key only): remove finished trades of one trigger kind on one timeframe, e.g. replayed RETEST trades that were
  // logged while new rules were switched on. &purge=retest&interval=15m shows what would go; add &confirm=1 to delete.
  if (q.purge !== undefined) {
    if (!authed || !HAS_REDIS) return res.status(authed ? 400 : 401).json({ error: authed ? 'needs Redis' : 'unauthorized' });
    const kind = String(q.purge).toUpperCase(), iv = q.interval || '15m', side = q.side ? String(q.side).toUpperCase() : null;
    const keys = (await redis([['ZRANGE', 'tlz', 0, -1]]))[0] || [], hit = [];
    for (let i = 0; i < keys.length; i += 500) {
      const part = keys.slice(i, i + 500), vals = (await redis([['HMGET', 'tlh', ...part]]))[0] || [];
      vals.forEach((v, j) => { try { const r = v && JSON.parse(v); if (r && r.iv === iv && (r.k || 'SMA') === kind && (!side || r.side === side)) hit.push({ key: part[j], side: r.side, t: r.t, rs: r.rs }); } catch (e) {} });
    }
    const out = { purge: kind, interval: iv, side: side || 'both', logged: keys.length, matched: hit.length,
      bySide: hit.reduce((o, x) => { o[x.side] = (o[x.side] || 0) + 1; return o; }, {}),
      from: hit.length ? new Date(Math.min(...hit.map(x => x.t))).toISOString() : null, to: hit.length ? new Date(Math.max(...hit.map(x => x.t))).toISOString() : null };
    if (q.confirm !== '1') return res.status(200).json({ ...out, deleted: 0, note: 'preview only: add &confirm=1 to delete' });
    let deleted = 0;
    for (let i = 0; i < hit.length; i += 200) {
      const ks = hit.slice(i, i + 200).map(x => x.key);
      const r = await redis([['HDEL', 'tlh', ...ks], ['ZREM', 'tlz', ...ks], ['HDEL', 'tlsh', ...ks]]);
      deleted += r[1] || 0;
    }
    return res.status(200).json({ ...out, deleted });
  }

  if (q.test === '1') return res.status(200).json({ test: (await deliver('✅ Signal scanner connected.', null)).via, redis: HAS_REDIS });

  const interval = q.interval || process.env.SCAN_INTERVAL || '1h';
  const barMin = INTERVAL_MIN[interval];
  if (!barMin) return res.status(400).json({ error: 'interval must be one of ' + Object.keys(INTERVAL_MIN).join(', ') });

  // Dec 22 FIX: the every-minute checker (&only=results) ran with its OWN link's settings. When it starts the backup full scan (safety net
  // below) that scan could send and auto-trade entries the real scan link blocks (e.g. 15m retest longs), and its result cards were judged
  // with other rules. It now takes every switch from the last real scan of this timeframe (Redis liveq:<interval>); without that record
  // the backup scan does not run at all. &like=own on the checker link = old way.
  let liveSettings = q.only !== 'results';
  if (q.only === 'results' && authed && HAS_REDIS && q.like !== 'own') {
    try {
      const saved = JSON.parse((await redis([['GET', 'liveq:' + interval]]))[0] || 'null');
      if (saved) { CHECKER_LIVE(q, saved); liveSettings = true; }
    } catch (e) { redisErr = String(e.message || e); }
  }

  // Ping ONCE per candle, 1-2 min after it closes (1h: minute 2 of every hour), so every
  // entry and every outcome is sent exactly once. Never ping more often than the candle length.
  const windowMin = +(q.window || process.env.SCAN_WINDOW_MIN || Math.min(10, barMin - 1));
  const risk = +(q.risk || process.env.RISK_PCT || 1);
  const lev = +(q.lev || process.env.LEVERAGE || 25);
  CARD_LEV = lev > 0 ? lev : 25; CARD_RISK = risk > 0 ? risk : 1;
  const riskUsd = +(q.riskusd || process.env.RISK_USD || 1); CARD_USD = riskUsd > 0 ? riskUsd : 1;
  const dry = q.dry === '1';
  const useTrend = q.trend !== '0';
  const useLive = q.live !== '0';
  const maxDrift = +(q.drift || 0.5);
  let top = q.top !== undefined ? +q.top : +(process.env.TOP_PAIRS || 100);
  if (publicDry && !(top > 0 && top <= 100)) top = 100; // also caps a TOP_PAIRS env value of 0 (= every pair) for anonymous scans
  const maxAlerts = +(q.maxalerts || 20);
  const maxOut = +(q.maxout || 10);
  const volX = q.vol === '0' ? 0 : +(q.volx || 0.8); // Dec 18: default 0.8 (was 1.1; trades below 1.0x avg earned +0.16R, 2x+ only +0.03R). volume gate: signal candle must beat the 20-candle average by this factor, same default on every interval (&volx=0.8 to loosen)
  const useHtf = q.htf !== '0';
  const useBtc = q.btc !== '0'; // &btc=0 turns the Bitcoin long filter off
  MIN_STOP_PCT = q.minstop !== undefined ? +q.minstop : (interval === '15m' ? 0.9 : DEFAULTS.MIN_STOP_PCT);
  STOP_ATR = q.stopatr !== undefined ? +q.stopatr : (interval === '15m' ? 2.5 : 2);
  WIDE_SHORT = wideCfg(interval, q); RETEST4 = retest4Cfg(interval, q);
  PSTOP_MIN_ATR = q.pstopmin !== undefined ? +q.pstopmin || 0 : process.env.PSTOP_MIN_ATR !== undefined ? +process.env.PSTOP_MIN_ATR || 0 : STOP_ATR;
  BG_ON = q.bgimg !== undefined ? q.bgimg !== '0' : true;
  MAX_STOP_PCT = q.maxstop !== undefined ? +q.maxstop : DEFAULTS.MAX_STOP_PCT;
  SWING_STOP = q.swingstop !== undefined ? q.swingstop !== '0' : process.env.SWING_STOP !== undefined ? process.env.SWING_STOP !== '0' : interval !== '30m';
  CRT_STOP = q.crtstop !== undefined ? q.crtstop !== '0' : process.env.CRT_STOP !== undefined ? process.env.CRT_STOP !== '0' : interval !== '30m';
  { const ha = q.htfagainst === 'block' ? 'none' : q.htfagainst === 'paper' ? 'LONG,SHORT' : process.env.HTF_AGAINST_PAPER !== undefined ? String(process.env.HTF_AGAINST_PAPER) : (interval === '30m' ? 'LONG' : 'none');
    HTF_AGAINST_PAPER = ha.trim().toLowerCase() === 'none' ? [] : ha.toUpperCase().split(/[\s,]+/).filter(x => x === 'LONG' || x === 'SHORT'); }
  NO_SMA_LONG = q.smalong !== undefined ? q.smalong === '0' : NO_SMA_LONG_IVS.includes(interval);
  { const ivs = (k) => String(process.env[k] || '').split(',').map(x => x.trim()).includes(interval);
    PULL_SHORT = q.spull !== undefined ? q.spull === '1' : ivs('PULL_SHORT_IVS'); SHORT_TP1_PCT = q.stp1pct !== undefined ? +q.stp1pct : q.stp1 !== undefined ? (q.stp1 === '1' ? 100 : 0) : process.env.SHORT_TP1_PCT !== undefined ? +process.env.SHORT_TP1_PCT : 60;
    if (!(SHORT_TP1_PCT >= 0 && SHORT_TP1_PCT <= 100)) SHORT_TP1_PCT = 60;
    SHORT_TP1_ALL = SHORT_TP1_PCT >= 100; // Dec 22 (owner): default 60% at TP1, rest to TP3 (was all out at TP1 earlier the same day)
    LDROP = q.ldrop !== undefined ? q.ldrop === '1' : process.env.LDROP_IVS !== undefined ? ivs('LDROP_IVS') : false; /* Dec 22 (owner): OFF again (was back on for a few hours that day after the 80-day backtest). &ldrop=1 / env LDROP_IVS=15m on */ DB_STAKE = interval !== '15m' ? 0 : Math.min(1.5, Math.max(0, +(q.dbstake !== undefined ? q.dbstake : process.env.DB_STAKE !== undefined ? process.env.DB_STAKE : 1.5) || 0)); LSMAFLAT = q.lsmaflat !== undefined ? q.lsmaflat === '1' : ivs('LSMAFLAT_IVS'); }
  TIME_STOP_BARS = q.timestop !== undefined ? +q.timestop : DEFAULTS.TIME_STOP_BARS;
  TIME_STOP_GRACE_R = q.tsgrace !== undefined ? +q.tsgrace : DEFAULTS.TIME_STOP_GRACE_R;
  TIME_STOP_EXT = q.tsext !== undefined ? +q.tsext : DEFAULTS.TIME_STOP_EXT;
  ADX_MIN = q.adxmin !== undefined ? +q.adxmin : DEFAULTS.ADX_MIN;
  ADX_RISING = q.adxrise !== undefined ? q.adxrise === '1' : DEFAULTS.ADX_RISING;
  ADX_DIR = q.adxdir !== undefined ? q.adxdir !== '0' : DEFAULTS.ADX_DIR;
  HTF_STRICT = q.htfstrict !== '0';
  { const hf = q.htfflat === 'block' ? 'none' : q.htfflat === 'paper' ? 'LONG,SHORT' : process.env.HTF_FLAT_PAPER !== undefined ? String(process.env.HTF_FLAT_PAPER) : interval === '15m' ? 'none' : 'LONG'; // Dec 22 (owner): a flat HTF blocks 15m longs again (80-day backtest). &htfflat=paper / env HTF_FLAT_PAPER=LONG off
    HTF_FLAT_PAPER = hf.trim().toLowerCase() === 'none' ? [] : hf.toUpperCase().split(/[\s,]+/).filter(x => x === 'LONG' || x === 'SHORT'); }
  DI_SIGNAL = q.di !== undefined ? q.di === '1' : DEFAULTS.DI_SIGNAL;
  DI_ADX_MIN = q.diadx !== undefined ? +q.diadx : DEFAULTS.DI_ADX_MIN;
  SP_RISK_USD = q.sprisk !== undefined && +q.sprisk > 0 ? +q.sprisk : 1;
  SP_TRIGGERS = q.sptrig ? String(q.sptrig).split(',').map(Number).filter(x => x > 0).slice(0, 6) : [0.2, 0.5, 0.8]; if (!SP_TRIGGERS.length) SP_TRIGGERS = [0.2, 0.5, 0.8];
  EP_R = q.epr !== undefined && +q.epr > 0 && +q.epr < 1 ? +q.epr : 0.5;
  TS_BTC = q.tsbtc !== undefined && +q.tsbtc > 0 && +q.tsbtc <= 5 ? +q.tsbtc : 0.5;
  SX_TOL = q.sxtol !== undefined && +q.sxtol > 0 && +q.sxtol <= 1 ? +q.sxtol : 0.15; SX_BUF = q.sxbuf !== undefined && +q.sxbuf >= 0 && +q.sxbuf <= 1 ? +q.sxbuf : 0.1;
  SAFE_BUF_R = q.sbuf !== undefined && +q.sbuf >= 0 && +q.sbuf <= 1 ? +q.sbuf : 0.1;
  const qn = (k, d, lo, hi) => q[k] !== undefined && +q[k] >= lo && +q[k] <= hi ? +q[k] : d; // sweep shadow knobs (shadow only)
  SW_BARS = Math.round(qn('swbars', 8, 2, 50)); SW_BUF_ATR = qn('swbuf', 0.3, 0, 3); SW_PAD_ATR = qn('swpad', 0.5, 0, 3); RC_BARS = Math.round(qn('rcbars', 4, 1, 20)); RC_BUF_ATR = qn('rcbuf', 0.2, 0, 3); WT_BARS = Math.round(qn('wtbars', 8, 2, 40)); WT_BUF_ATR = qn('wtbuf', 0.2, 0, 3); HUNT_BUF_ATR = qn('huntbuf', 0.1, 0, 2); HUNT_STOP_ATR = qn('huntstop', 0.7, 0.1, 3);
  STOP_MOVE = q.stopmove !== undefined && [0, 1, 2].includes(+q.stopmove) ? +q.stopmove : DEFAULTS.STOP_MOVE;
  { const n = (k, ok) => q[k] !== undefined && q[k] !== '' && ok(+q[k]) ? +q[k] : null, sm = (v) => [0, 1, 2].includes(v), ts = (v) => Number.isInteger(v) && v >= 0 && v <= 500;
    SM_SIDE = { LONG: n('lstopmove', sm), SHORT: n('sstopmove', sm) }; TS_SIDE = { LONG: interval === '15m' ? (+process.env.LONG_TIME_STOP > 0 ? Math.round(+process.env.LONG_TIME_STOP) : n('ltimestop', ts) === 12 ? 0 : n('ltimestop', ts) ?? 0) : n('ltimestop', ts), SHORT: n('stimestop', ts) ?? (interval === '15m' && q.timestop === undefined ? 0 : null) }; } /* Dec 23: 15m shorts: no time stop by default either (it was only off through stimestop=0 in the link) */ // Dec 23 (owner): 15m longs have no time stop (LONGS EXIT: +152.6R against +88.9R, could be luck). The old ltimestop=12 still in the 15m link counts as 0. Env LONG_TIME_STOP=12 = 3 h again
  COOLDOWN_H = q.cooldown !== undefined && +q.cooldown >= 0 ? +q.cooldown : DEFAULTS.COOLDOWN_H;
  RALLY_SHORT = q.rally !== undefined ? q.rally !== '0' : process.env.RALLY_SHORT !== '0'; // Dec 22 (owner): back ON the same day it was switched off (80-day backtest: shorts +109.6R with it, +98.6R without). &rally=0 / env RALLY_SHORT=0 off
  PULL_LONG = q.pull !== undefined ? q.pull !== '0' : PULL_LONG_IVS.includes(interval);
  SHORT_BODY_MAX = q.sbody !== undefined ? Math.max(0, +q.sbody || 0) : SHORT_BODY_IVS.includes(interval) ? (+(process.env.SHORT_BODY_ATR || 1) || 1) : 0;
  SWEEP_ENTRY = q.sweep !== undefined ? q.sweep !== '0' : SWEEP_IVS.includes(interval);
  BANDIT_LIVE = q.bandit !== undefined ? q.bandit !== '0' : process.env.BANDIT_LIVE !== '0';
  VOL_MAX = q.volmax !== undefined ? (+q.volmax > 0 ? +q.volmax : 0) : process.env.VOL_MAX !== undefined ? (+process.env.VOL_MAX > 0 ? +process.env.VOL_MAX : 0) : 0; // Dec 19 (later): back to PAPER ONLY (volCheck last 60: skipped +0.12R avg vs kept -0.20R). volCheck keeps scoring the 2x cut. &volmax=2 or env VOL_MAX=2 turns it on
  // Dec 21 (owner): spike skip back ON live for 15m LONGS only (trade log: 2x+ volume 128 trades +0.08R avg vs about 0.27R below 2x; last 60: spikes -0.31R avg). &volmax=0 or env VOL_MAX=0 turns it off.
  // Dec 22 (owner: "vol spike longs off"): default OFF again (paper: the longs it alone blocked made +0.24R vs +0.145R passed). &volmax=2 / env VOL_MAX=2 turns it on.
  VOL_MAX_SIDE = String(q.volside || process.env.VOL_MAX_SIDE || 'LONG').toUpperCase(); if (!['LONG', 'SHORT', 'BOTH'].includes(VOL_MAX_SIDE)) VOL_MAX_SIDE = 'LONG';
  CRTS_NEAR_R = q.crtsnear !== undefined ? +q.crtsnear : 0.5; CRTS_BUF_ATR = q.crtsbuf !== undefined ? +q.crtsbuf : 0.15;
  CRT1H_SHORT = q.crt1h !== undefined ? q.crt1h === '1' : process.env.CRT1H_SHORT === '1';
  EMA_STACK_LONG = q.emastack !== undefined ? q.emastack === '1' : process.env.EMA_STACK_LONG !== undefined ? process.env.EMA_STACK_LONG === '1' : interval === '15m';
  NO_CRT4H_SHORT = q.nocrt4h !== undefined ? q.nocrt4h === '1' : process.env.NO_CRT4H_SHORT === '1';
  const on15 = (qk, ek) => q[qk] !== undefined ? q[qk] === '1' : process.env[ek] !== undefined ? process.env[ek] === '1' : interval === '15m';
  STRUCT_WINDOWS = q.structw ? String(q.structw).split(',').map(x => Math.round(+x)).filter(x => x >= 3 && x <= 60).slice(0, 6) : [8, 12, 16, 20]; if (!STRUCT_WINDOWS.length) STRUCT_WINDOWS = [8, 12, 16, 20];
  EV_GATE_MIN = q.evmin !== undefined && isFinite(+q.evmin) ? +q.evmin : process.env.EV_GATE_MIN !== undefined && isFinite(+process.env.EV_GATE_MIN) ? +process.env.EV_GATE_MIN : 0;
  CM_LIVE = q.cmlive !== undefined ? q.cmlive === '1' : process.env.CM_LIVE === '1'; // Dec 22 (owner, later): PAPER again. The group tag stays on every alert, nothing is skipped or let through by it // Dec 21 (owner: "stop it for now"): OFF by default. 15m walk-forward: AVOID longs 34 trades +0.52R/trade vs TAKE 268 at -0.04R (edge -0.52). Still tags every alert (paper). &cmlive=1 / env CM_LIVE=1 on
  CM_ON = q.cm !== '0' && process.env.CLUSTER_MODEL !== '0'; CM_K = q.cmk && +q.cmk >= 3 && +q.cmk <= 16 ? Math.round(+q.cmk) : 8;
  BTC_SMA_PAPER = q.btcsma !== undefined ? q.btcsma !== 'block' : process.env.BTC_SMA_PAPER !== '0';
  STRUCT_SHORT = q.structshort !== undefined ? q.structshort === '1' : process.env.STRUCT_SHORT === '1'; // Dec 20 (owner): PAPER ONLY by default (blockedShadow: it blocked 9 shorts, all winners, +0.64R avg); blockedShadow paperFilters keeps scoring it. &structshort=1 / env STRUCT_SHORT=1 on
  CRT1H_PASS = on15('crtpass', 'CRT1H_PASS'); BADPAT_SHORT = on15('badpat', 'BADPAT_SHORT'); EV_GATE = q.evgate !== undefined ? q.evgate === '1' : process.env.EV_GATE === '1'; // Dec 20 (owner): PAPER ONLY by default (long model failed its walk-forward test, AUC 0.54; shadow gateEdgeR -0.01). The model keeps scoring every alert (shadow). &evgate=1 / env EV_GATE=1 on
  FOL_ON = q.follow !== undefined ? q.follow === '1' : process.env.FOLLOW_SHORT === '1'; // Dec 19 (later): back to PAPER ONLY (followShadow: it blocked 2 shorts, both winners). Shorts are still tagged, so followShadow keeps scoring it. &follow=1 or env FOLLOW_SHORT=1 turns it on
  FOL_CORR = q.folcorr !== undefined && +q.folcorr > 0 && +q.folcorr <= 1 ? +q.folcorr : 0.7;
  FOL_BTC_UP = q.folbtc !== undefined && +q.folbtc >= 0 && +q.folbtc <= 10 ? +q.folbtc : 0.3;
  FOL_BARS = q.folbars !== undefined && +q.folbars >= 12 && +q.folbars <= 400 ? Math.round(+q.folbars) : 48;
  FOL_BTC_BARS = q.folbtcbars !== undefined && +q.folbtcbars >= 1 && +q.folbtcbars <= 100 ? Math.round(+q.folbtcbars) : 12;
  BTC_BOUNCE_PCT = q.btcbounce !== undefined && +q.btcbounce >= 0 ? +q.btcbounce : DEFAULTS.BTC_BOUNCE_PCT;
  // Dec 14: LONGS too on 15m (btcWarnShadow, 53 15m longs: close +0.26R avg vs hold +0.06R; owner said switch it on). Other timeframes stay SHORT.
  // Dec 20 (owner): OFF everywhere, HOLD through BTC warnings. btcWarnShadow trade log, 15m: longs hold +0.53R vs close +0.33R vs protect +0.44R (159 trades),
  // shorts hold +0.43R vs close +0.18R (27). env BTC_WARN_CLOSE=LONG|SHORT|BOTH or &bwclose= turns it back on.
  BTC_WARN_CLOSE = String(q.bwclose !== undefined ? q.bwclose : (process.env.BTC_WARN_CLOSE || 'NONE')).toUpperCase(); // Dec 14 (owner): BTC-warning exit OFF for shorts; kept for 15m longs (&bwclose=BOTH|SHORT|LONG|NONE)
  BTC_BOUNCE_BARS = q.btcbars !== undefined && +q.btcbars >= 1 ? Math.round(+q.btcbars) : DEFAULTS.BTC_BOUNCE_BARS;
  BTC_GREEN_ATR = q.btcgreen !== undefined && +q.btcgreen >= 0 ? +q.btcgreen : DEFAULTS.BTC_GREEN_ATR;
  BTC_VOL_X = q.btcvol !== undefined && +q.btcvol >= 0 ? +q.btcvol : DEFAULTS.BTC_VOL_X;
  BTC_VOL_MODE = q.volmode === 'all' ? 'all' : 'dir';
  FORMING_STOP = q.formstop !== '0';
  FORMING_TP = q.formtp !== '0';
  MAX_SAME_SIDE = q.maxside !== undefined && +q.maxside >= 0 ? Math.round(+q.maxside) : DEFAULTS.MAX_SAME_SIDE;
  LONG_STAKE = interval === '15m' ? +(q.lstake !== undefined ? q.lstake : process.env.LONG_STAKE !== undefined ? process.env.LONG_STAKE : 0.5) : 1; if (!(LONG_STAKE >= 0.1 && LONG_STAKE <= 1)) LONG_STAKE = 1;
  VOL30_LIVE = interval === '15m' && q.vol30 !== '0' && process.env.VOL30_LIVE !== '0';
  WEIGHT_CAP = q.weightcap !== undefined && +q.weightcap >= 0 ? +q.weightcap : process.env.WEIGHT_CAP !== undefined && +process.env.WEIGHT_CAP >= 0 ? (interval === '15m' ? +process.env.WEIGHT_CAP : 0) : interval === '15m' ? 4.8 : 0; // 30m and 1h keep 2 per side
  FEE_PCT = q.fee !== undefined ? +q.fee : DEF_FEE;
  MIN_EV = q.minev !== undefined ? +q.minev : DEF_MIN_EV;
  MODEL_MIN = q.modelmin !== undefined ? +q.modelmin : DEF_MODEL_MIN;
  MODEL_SPLIT = q.modelsplit !== '0';
  HALF_LIFE = q.halflife !== undefined ? Math.max(0, +q.halflife || 0) : 300;
  FEAT_USED = q.feat === 'all' ? FEAT_NAMES : FEAT_LEAN;
  const rulesLive = q.rules === 'new';                       // &rules=new: the new pattern rules decide LIVE alerts (both sides). Default: off, bot behaves as before.
  // Per-timeframe defaults from env vars, e.g. SHORT_RULES_15M=brk,pstop,mm,retest,htf (or all / none), LONG_RULES_30M=...
  // Precedence: a single URL switch (&sretest=1 / 0) > &rules=new > this env var > off. Unset = old behaviour.
  const envRules = (side) => {
    const raw = String(process.env[`${side}_RULES_${interval.toUpperCase()}`] || '').trim().toLowerCase();
    if (!raw || raw === 'none' || raw === 'off' || raw === 'old') return new Set();
    if (raw === 'all' || raw === 'new') return new Set(RULE_KEYS);
    return new Set(raw.split(/[\s,]+/).filter(k => RULE_KEYS.includes(k)));
  };
  const envOn = { LONG: envRules('LONG'), SHORT: envRules('SHORT') };
  const fl = (k) => q[k] === '1' ? true : q[k] === '0' ? false : rulesLive || envOn[k[0] === 'l' ? 'LONG' : 'SHORT'].has(
    { break: 'brk', stop: 'pstop', mm: 'mm', retest: 'retest', htf: 'htf' }[k.slice(1)]);
  NR = { LONG: { brk: fl('lbreak'), pstop: fl('lstop'), mm: fl('lmm'), retest: fl('lretest'), htf: fl('lhtf') },
         SHORT: { brk: fl('sbreak'), pstop: fl('sstop'), mm: fl('smm'), retest: fl('sretest'), htf: fl('shtf') } };
  // Dec 20 (owner: "losing filters to paper test"): rules listed here are OFF live whatever the link says (blockedShadow: long 'no breakout'
  // blocked 31 setups that only it stopped, +0.17R avg; 'measured move too small' 16, +0.13R). blockedShadow paperFilters keeps scoring them.
  // env PAPER_RULES=lbreak,lmm (default) / '' or none = the link decides again. Keys: lbreak lstop lmm lretest lhtf sbreak sstop smm sretest shtf
  const paperRaw = process.env.PAPER_RULES !== undefined ? String(process.env.PAPER_RULES).trim().toLowerCase() : 'lbreak,lmm' + (interval === '15m' && q.lretest !== '2' ? ',lretest' : '');
  // Dec 22 (owner, 80-day backtest): no retest longs on 15m, although the live link says lretest=1. &lretest=2 forces them on (tests), env PAPER_RULES=lbreak,lmm turns them back on.
  const paperRules = paperRaw === 'none' ? [] : paperRaw.split(/[\s,]+/).filter(k => /^[ls](break|stop|mm|retest|htf)$/.test(k));
  paperRules.forEach(k => { NR[k[0] === 'l' ? 'LONG' : 'SHORT'][{ break: 'brk', stop: 'pstop', mm: 'mm', retest: 'retest', htf: 'htf' }[k.slice(1)]] = false; });
  if (q.lretest === '2') NR.LONG.retest = true;
  RETEST_S = 0; if (retestCfg(interval, q, paperRules)) { NR.SHORT.retest = true; RETEST_S = RETEST_FROM; } // Dec 24: retest shorts live on 15m
  PAPER_SET = new Set(paperRules);
  if (NO_SMA_LONG && q.lretest === undefined) NR.LONG.retest = true; // Dec 21: retest longs replace the dropped SMA20-cross longs
  const SHADOW_NR = { LONG: rulesOf(true), SHORT: rulesOf(true) };
  const checkerCall = q.only === 'results'; // the every-minute result checker URL
  let resultsOnly = checkerCall; // light result checker, see the pair list below
  // Dec 18 SAFETY NET (owner: "only manual runs send, nothing automatic"): the cron's 15m main-scan job was calling the
  // &only=results URL, so entries were never scanned. Now, when a checker call arrives within the entry window after a candle
  // close and NO main scan has run for that candle yet, this call runs the full scan instead (once per candle, Redis lock).
  // Every main scan stamps lastfull:<interval>. &autofull=0 on the checker URL turns this off.
  const lastClose = barMin ? Math.floor(Date.now() / (barMin * 60000)) * barMin * 60000 : 0;
  // waits 90 s after the close (Dec 23, was 60 s): on the VPS the checker and the main scan both start 62 s after it and the checker goes first,
  // so every candle was scanned twice. Now the checker of the next minute is the backup.
  if (checkerCall && liveSettings && authed && !dry && HAS_REDIS && barMin && q.autofull !== '0' && Date.now() - lastClose >= 90000 && Date.now() - lastClose < Math.min(windowMin, 5) * 60000) {
    try {
      // Dec 23 (owner): lastfull is written when a scan STARTS, so a restart in the middle of a scan lost that candle: the backup thought it was
      // done. lastdone = start time of the last full scan that FINISHED. Started for this candle, not finished and over 90 s ago = scan again.
      // Nothing is sent or traded twice: every setup is claimed in Redis (eKey, NX) first. The lock is 2 min, so a lost backup is tried again too.
      const [lf, ld] = await redis([['GET', 'lastfull:' + interval], ['GET', 'lastdone:' + interval]]);
      if (!(+ld >= lastClose) && (!(+lf >= lastClose) || Date.now() - +lf > 90000)) {
        const [got] = await redis([['SET', 'autofull:' + interval + ':' + lastClose, '1', 'NX', 'EX', '120']]);
        if (got === 'OK') resultsOnly = false;
      }
    } catch (e) {}
  }
  const fullAt = Date.now(); let fullOk = false; // fullOk: this full scan got to its end (set just before its answer)
  if (!resultsOnly && authed && !dry && HAS_REDIS) { try { await redis([['SET', 'lastfull:' + interval, String(fullAt), 'EX', String(7 * 86400)]]); } catch (e) {} }
  const shadowOn = !resultsOnly && q.shadowrules === '1' && ['LONG', 'SHORT'].some(sd => RULE_KEYS.some(k => !NR[sd][k])); // shadow pass = every new rule ON, on the same candles. &shadowrules=0 off.
  PSTOP_BARS = q.stopn !== undefined && +q.stopn >= 2 ? Math.round(+q.stopn) : 10;
  MM_MIN_R = q.mmmin !== undefined && +q.mmmin > 0 ? +q.mmmin : 2.5; MM_MAX_R = q.mmmax !== undefined && +q.mmmax > MM_MIN_R ? +q.mmmax : 6;
  HTF_MIN_SLOPE_PCT = q.htfslope !== undefined && +q.htfslope >= 0 ? +q.htfslope : 0.05;
  BREAKOUT_LOOKBACK = q.brkn !== undefined && +q.brkn >= 5 ? Math.round(+q.brkn) : 20;
  BTC_SPLIT = q.btcsplit !== '0'; BTC_UP_PCT = q.btcup !== undefined && isFinite(+q.btcup) ? +q.btcup : 0.3;
  PAUSE_SINCE = q.since !== undefined ? (/^\d+$/.test(q.since) ? +q.since : Date.parse(q.since) || 0) : DEF_PAUSE_SINCE;
  const rModeName = R_MAP[q.rmode] ? q.rmode : 'scale';
  R_KEY = R_MAP[rModeName];
  const candles = Math.max(100, Math.min(1000, +(q.candles || 499)));   // history per pair: 499 = lowest request weight; &candles=1000 backfills the model faster
  const HTF_MAP = { '5m': '15m', '15m': '1h', '30m': '4h', '1h': '4h', '2h': '4h', '4h': '1d' };
  const htfInt = q.htfint || HTF_MAP[interval];

  // &only=results: light result checker, safe to run every minute. Loads candles ONLY for coins whose entry alert was really sent
  // in the last 96 candles (Redis e: keys), posts their TP/stop result cards, and sends NO entries. Skips the shadow pass,
  // the market mood and the learning/model rebuild (the normal Scan job still does those and logs the finished trades).
  // Use the SAME URL as the Scan job (same interval and rule switches, so trades replay the same) and add &only=results.
  // Stops are caught inside the still-forming candle; TPs still count when the candle closes, as in the normal scan.
  // Dec 12 (owner: "auto trade is lagging my alerts"): the Binance work (stop-mover, auto-trade, BTC-warning exits) no longer runs
  // BEFORE the Telegram sends. Each job starts as a background promise in bg{} and runs alongside the sends; every response waits
  // for them (res.json below), and the JSON field of the same name gets the job's result.
  const bg = {}, bgMs = {}, cpu0 = process.cpuUsage(), t0 = Date.now(); // cpu0/t0: CPU and wall time per run, in the [scan] log line (Vercel Hobby: 4 h active CPU a month)
  { const _json = res.json.bind(res);
    res.json = body => { const cpuMain = (c => Math.round((c.user + c.system) / 1000))(process.cpuUsage(cpu0)), msMain = Date.now() - t0; return Promise.all(Object.entries(bg).map(async ([k, p]) => { const v = await p; if (body && typeof body === 'object' && k in body) body[k] = v; })).then(async () => {
      if (fullOk) { try { await redis([['SET', 'lastdone:' + interval, String(fullAt), 'EX', String(7 * 86400)]]); } catch (e) {} } // alerts and auto-trades are out
      // Dec 17: one line per scan in the Vercel logs (no secrets), so runs and sends can be checked there
      try { const b = body || {}, n = a => Array.isArray(a) ? a.length : undefined;
        // Dec 26: 30m shorts were found later in the trade log but never sent. Every 30m scan writes down what it said about each short (log only, changes nothing).
        if (b.interval === '30m' && !b.only && !dry && Array.isArray(b.skipped)) console.log('[shorts30]', new Date().toISOString().slice(0, 19), 'sent: ' + ((b.signals || []).join(', ') || 'none') + ' | ' + b.skipped.filter(x => !/: LONG /.test(x)).map(x => String(x).replace('USDT', '').slice(0, 70)).slice(0, 60).join('; '));
        console.log('[scan]', JSON.stringify({ iv: b.interval, only: b.only, autofull: (checkerCall && !resultsOnly) || undefined, status: res.statusCode, scanned: b.scanned, signals: n(b.signals), sent: n(b.sent) ?? n(b.outcomes), sentTo: Array.isArray(b.sent) ? b.sent.map(x => x && x.sym ? x.sym + ':' + (x.type || '') + ':' + (x.via || '') : String(x)).slice(0, 12) : undefined, error: b.error || b.redisErr || b.imageError || undefined, ms: Date.now() - t0, cpuMs: (c => Math.round((c.user + c.system) / 1000))(process.cpuUsage(cpu0)), auto: b.autoTrade ? (b.autoTrade.error || (b.autoTrade.actions || []).length) : undefined, cpuMain, msMain, md: mdOn ? mdStats.md + ' ok/' + mdStats.fallback + ' fallback' : undefined, bgMs: Object.keys(bgMs).length ? bgMs : undefined })); } catch (e) {}
      if (res.writableEnded) return; return _json(body); // VPS (Dec 21): a background scan has already answered
    }); }; } // Dec 19: cpuMain/msMain = before the background jobs finish; bgMs = wall ms per background job (which job costs the time)
  const bgRun = (name, fn) => { const s0 = Date.now(); bg[name] = Promise.resolve().then(fn).catch(e => ({ error: String(e.message || e) })).finally(() => { bgMs[name] = Date.now() - s0; }); };
  let stopMover = null;
  if (!checkerCall && authed && !dry && HAS_REDIS && interval === '15m') { const A = require('../lib/autotrade.js'); require('../lib/spotshort.js').run(redis, { renderPng, deliver }).catch(e => console.error('[spotshort]', e.message || e)); require('../lib/warnshort.js').run(redis, { renderPng, deliver }).catch(e => console.error('[warnshort]', e.message || e)); require('../lib/strongweak.js').run(redis, A.warnTg).catch(e => console.error('[strongweak]', e.message || e)).then(() => require('../lib/crowd.js').run(redis, A.warnTg)).catch(e => console.error('[crowd]', e.message || e)).then(() => require('../lib/upvol.js').run(redis, A.warnTg)).catch(e => console.error('[upvol]', e.message || e)).then(() => require('../lib/crowdlong.js').run(redis)).catch(e => console.error('[crowdlong]', e.message || e)).then(() => require('../lib/bigcandle.js').run(redis, { renderPng, deliver })).catch(e => console.error('[bigcandle]', e.message || e)).then(() => require('../lib/crowdshort.js').run(redis, { renderPng, deliver })).catch(e => console.error('[crowdshort]', e.message || e)).then(() => require('../lib/wildshort.js').run(redis, { renderPng, deliver })).catch(e => console.error('[wildshort]', e.message || e)); } // Dec 23: weekly paper test, no orders, never waited for
  if (checkerCall && authed && !dry && HAS_REDIS && q.stopmover !== '0') bgRun('stopMover', () => runStopMover(redis, loadKey)); // server stop-mover for app trades (lib/stopmove.js); &stopmover=0 skips it
  // Dec 16: BTC-warning PROFIT LOCK (close trades above +0.3 USDT on the side BTC turned against) + AUTO RE-ENTRY when BTC calms and the
  // setup still holds, 15m and 30m trades (lib/btclock.js). Runs after the stop-mover so the two never touch the same position at once. &bwlock=0 skips it.
  let btcLock = null;
  if (checkerCall && authed && !dry && HAS_REDIS && q.bwlock !== '0' && interval === (process.env.AUTO_TRADE_IV || '15m'))
    bgRun('btcLock', async () => { if (bg.stopMover) await bg.stopMover; return runBtcLock(redis, loadKey, (text) => deliver(text)); });
  // Dec 19: $0.80 (0.8R) small-profit lock for bot LONGS (lib/smalllock.js). Runs after the stop-mover and the BTC lock, so no two of them act on one position at once. &smalllock=0 skips it.
  if (checkerCall && authed && !dry && HAS_REDIS && q.smalllock !== '0' && interval === (process.env.AUTO_TRADE_IV || '15m'))
    bgRun('smallLock', async () => { if (bg.stopMover) await bg.stopMover; if (bg.btcLock) await bg.btcLock; return require('../lib/smalllock.js').runSmallLock(redis, loadKey, (text) => deliver(text)); });
  let priceAlerts = null;
  if (checkerCall && authed && !dry && HAS_REDIS && interval === '15m' && q.ltfalerts !== '0' && process.env.LTF_ALERTS === '1') bgRun('ltfAlerts', () => ltfLiveAlerts((text) => deliver(text))); // Dec 21: 5m entry messages (info only)
  if (checkerCall && authed && !dry && HAS_REDIS && q.pricealerts !== '0') bgRun('priceAlerts', () => runPriceAlerts(redis, (text) => deliver(text))); // Telegram price alerts set in the chart app (lib/pricealerts.js)
  if (resultsOnly) {
    if (!HAS_REDIS) return res.status(200).json({ only: 'results', error: 'needs Redis' });
    const since = Date.now() - barMin * 60000 * 96, syms = new Set();
    let cur = '0', loops = 0;
    try {
      do {
        const r = (await redis([['SCAN', cur, 'MATCH', `e:*:${interval}:*`, 'COUNT', '1000']]))[0] || ['0', []];
        cur = String(r[0]);
        for (const k of r[1] || []) { const p = String(k).split(':'); if (p.length === 4 && +p[3] >= since) syms.add(p[1]); }
      } while (cur !== '0' && ++loops < 50);
    } catch (e) { return res.status(200).json({ only: 'results', interval, error: 'redis: ' + String(e.message || e) }); }
    if (!syms.size) return res.status(200).json({ only: 'results', interval, coins: [], outcomes: [], stopMover, priceAlerts, btcLock });
    q.pairs = [...syms].slice(0, 100).join(','); q.minvol = '0';
  }

  // Dec 14: closed-candle check. The Scan job now runs right ON the candle close (minute 0/15/30/45). If this run starts less than
  // CLOSE_SETTLE_MS after a close, or a few seconds BEFORE one (cron fired early), wait until the close + CLOSE_SETTLE_MS so the
  // candle we trade on is fully closed. Runs started later (e.g. the old minute-1 schedule) do not wait at all. &settle=0 off.
  let settledMs = 0;
  if (!resultsOnly && q.settle !== '0' && barMin) {
    const bar = barMin * 60000, t0 = Date.now(), since = t0 % bar, until = bar - since;
    const wait = since < CLOSE_SETTLE_MS ? CLOSE_SETTLE_MS - since : until < 5000 ? until + CLOSE_SETTLE_MS : 0;
    if (wait > 0) { await sleep(wait); settledMs = wait; }
  }

  // ---------- pair list ----------
  const envPairs = (q.pairs || process.env.PAIRS || '').trim().toUpperCase();
  const explicit = !!envPairs && envPairs !== 'ALL';
  let pairs;
  try {
    if (explicit) pairs = envPairs.split(',').map(x => x.trim()).filter(Boolean);
    else {
      const info = await getJSON(`${BASE}/fapi/v1/exchangeInfo`);
      pairs = info.symbols.filter(x => x.contractType === 'PERPETUAL' && x.status === 'TRADING' && x.quoteAsset === 'USDT').map(x => x.symbol);
    }
  } catch (e) {
    return res.status(502).json({ error: 'Could not load Binance futures symbols: ' + e.message + (/451|403/.test(e.message) ? ' (Binance blocks some regions, set a non-US Vercel function region)' : '') });
  }
  const tick = {}; // 24h volume (ranking/filter) + last price (live check) in one call
  try { (await getJSON(`${BASE}/fapi/v1/ticker/24hr`)).forEach(t => { tick[t.symbol] = { price: +t.lastPrice, vol: +t.quoteVolume }; }); } catch (e) {}
  const haveTick = Object.keys(tick).length > 0;
  const minVol = +(q.minvol || process.env.MIN_VOL_USDT || 2000000); // default floor $2M 24h volume (&minvol=0 to disable)
  if (minVol && haveTick) pairs = pairs.filter(x => (tick[x] ? tick[x].vol : 0) >= minVol);
  const listed = pairs.length;
  if (!explicit && top > 0 && haveTick) pairs = pairs.sort((a, b) => (tick[b] ? tick[b].vol : 0) - (tick[a] ? tick[a].vol : 0)).slice(0, top);

  // Bitcoin trend (same HTF as the pair filter): fetched once, used to block longs in a falling market
  let btcTrend = null;
  if (useBtc && htfInt) {
    try { const rb = await mdFetch(`${BASE}/fapi/v1/klines?symbol=BTCUSDT&interval=${htfInt}&limit=200`); if (rb.ok) btcTrend = buildHtf(await rb.json(), htfInt); } catch (e) {}
  }
  // Bitcoin short-term shock state on the scan interval (bounce / green candle / volatility spike)
  let btcMom = null;
  if (useBtc) {
    try { const rm = await mdFetch(`${BASE}/fapi/v1/klines?symbol=BTCUSDT&interval=${interval}&limit=${Math.max(candles, 200)}`); if (rm.ok) btcMom = buildBtcMom(await rm.json()); } catch (e) {}
  }

  const mood = (!resultsOnly && interval === (process.env.MOOD_INTERVAL || '15m') && q.mood !== '0') ? await marketMood(btcMom, interval, dry) : null;   // market mood alert: once per 15m cycle, only on change (&mood=0 off)

  // TP cards already posted (see TP_SEEN): load once per run, drop entries older than 4 days
  TP_SEEN = new Set();
  if (HAS_REDIS) {
    try {
      const raw = (await redis([['HKEYS', 'tpf:' + interval]]))[0] || [], old = [];
      for (const f of raw) { const ctf = +f.split(':')[1]; if (Date.now() - ctf > 4 * 86400000) old.push(f); else TP_SEEN.add(f); }
      if (old.length) await redis([['HDEL', 'tpf:' + interval, ...old.slice(0, 500)]]);
    } catch (e) {}
  }

  // ---------- fetch + analyse with limited concurrency ----------
  const deadline = Date.now() + TIME_BUDGET_MS;
  const results = [], shadowResults = [];
  // Dec 22: MIDDAY SWEEP SHORT messages (lib/midsweep.js): Telegram only, never traded. Keeps the candles of the 40 biggest coins for the end of the run.
  const midOn = authed && !dry && HAS_REDIS && !resultsOnly && !explicit && haveTick && interval === '15m' && (q.midsweep !== undefined ? q.midsweep === '1' : process.env.MID_SWEEP === '1'); // Dec 23 (owner: "stop sending"): OFF, no alerts, no results. &midsweep=1 / env MID_SWEEP=1 = on
  const midRaw = new Map(midOn ? pairs.filter(x => x !== 'BTCUSDT').sort((a, b) => (tick[b] ? tick[b].vol : 0) - (tick[a] ? tick[a].vol : 0)).slice(0, 40).map(x => [x, null]) : []);
  let next = 0;
  const worker = async () => {
    while (next < pairs.length) {
      const sym = pairs[next++];
      if (Date.now() > deadline) { results.push({ sym, timedOut: true }); continue; }
      try {
        const r = await mdFetch(`${BASE}/fapi/v1/klines?symbol=${sym}&interval=${interval}&limit=${candles}`);
        if (!r.ok) { results.push({ sym, error: 'HTTP ' + r.status }); continue; }
        const raw = await r.json(); if (midRaw.has(sym)) midRaw.set(sym, raw);
        let htf = null, htfRaw = null;
        if (useHtf && htfInt) {
          try {
            const rh = await mdFetch(`${BASE}/fapi/v1/klines?symbol=${sym}&interval=${htfInt}&limit=200`);
            if (rh.ok) { htfRaw = await rh.json(); htf = buildHtf(htfRaw, htfInt, HTF_STRICT); }
          } catch (e) {}
        }
        results.push(analyse(sym, raw, useTrend, volX, htf, btcTrend, barMin * 60000, btcMom, resultsOnly || process.env.BT_LIGHT === '1') || { sym, short: true });
        if (shadowOn) { // SHADOW pass: same candles, new rules ON. Its trades only feed the comparison report: no alerts, no Redis log, no learning.
          const liveRules = NR; NR = SHADOW_NR;
          try { const a2 = analyse(sym, raw, useTrend, volX, htfRaw ? buildHtf(htfRaw, htfInt, HTF_STRICT) : null, btcTrend, barMin * 60000, btcMom); if (a2 && a2.trades) shadowResults.push(a2); } catch (e) {} finally { NR = liveRules; }
        }
      } catch (e) { results.push({ sym, error: String(e.message || e) }); }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const ok = results.filter(x => x.trades);
  const errors = results.filter(x => x.error);
  const timedOut = results.filter(x => x.timedOut).length;
  const tooNew = results.filter(x => x.short).length;
  const badData = results.filter(x => x.bad).map(x => `${x.sym}: ${x.bad}`); // pairs skipped because their candles failed validation
  const now = Date.now();
  const all = q.all === '1';

  // SHADOW ONLY: how far trades that reached TP3 kept running (up to 5R). Changes nothing; use it to decide whether TP4/TP5 or a trailing runner is worth adding.
  // sweep shadow (wider stop / confirm / reclaim / pump): replay + Redis log keyed by the entry candle (recent ones rewritten until every variant finishes)
  let sweepShadowOut = null;
  try {
    const sws = ok.flatMap(x => x.trades).filter(t => t.sw);
    const row = (t) => ({ side: t.side, base: tradeR(t), sw: t.sw });
    sweepShadowOut = { replay: sweepReport(sws.map(row), 'replay of the loaded candles') };
    if (HAS_REDIS && !resultsOnly && !dry) {
      const recent = sws.filter(t => now - t.closeTime < 2 * 86400000);
      if (recent.length) await redis([['HSET', 'sweep:log:' + interval, ...recent.flatMap(t => [`${t.sym}:${t.closeTime}`, JSON.stringify(row(t))])]]);
      const raw = (await redis([['HGETALL', 'sweep:log:' + interval]]))[0] || [], lg = [];
      for (let k = 0; k < raw.length; k += 2) { try { lg.push(JSON.parse(raw[k + 1])); } catch (e) {} }
      sweepShadowOut.log = sweepReport(lg, 'trade log (this timeframe, grows from Dec 13)');
    }
  } catch (e) { sweepShadowOut = { error: String(e.message || e) }; }
  let ltfShadow = null; // Dec 21: 5m (LTF) entry paper test
  if (HAS_REDIS && !resultsOnly && !dry && interval === '15m') { try { ltfShadow = await ltfShadowRun(ok.flatMap(x => x.trades), interval, deadline + 15000); } catch (e) { ltfShadow = { error: String(e.message || e) }; } }
  const runnerShadow = (() => {
    const t3 = ok.flatMap(x => x.trades).filter(t => t.status === 'TP3' && typeof t.runnerMaxR === 'number');
    if (!t3.length) return { tp3Trades: 0 };
    const cnt = (r) => t3.filter(t => t.runnerMaxR >= r).length;
    return { tp3Trades: t3.length, reach4R: cnt(4), reach5R: cnt(5), pct4R: +(cnt(4) / t3.length * 100).toFixed(1), pct5R: +(cnt(5) / t3.length * 100).toFixed(1),
      note: 'shadow only: runner assumed trailed at TP1 after TP3; nothing in alerts or scoring uses this' };
  })();

  // SHADOW ONLY: safe-distance moved stop vs exact moved stop (replay of the loaded candles)
  const epReport = (list) => { const r = safeStopReport(list); ['LONG', 'SHORT', 'ALL'].forEach(k => { const x = r[k]; if (x.trades) { x.planAvgR = x.exactAvgR; x.earlyAvgR = x.safeAvgR; x.earlyBetter = x.safeBetter; x.planBetter = x.exactBetter; delete x.exactAvgR; delete x.safeAvgR; delete x.safeBetter; delete x.exactBetter; } }); delete r.bufferR; r.earlyAtR = EP_R;
    r.note = 'shadow only: every finished trade scored with today\'s plan (1/3 at each TP) vs an early partial (1/4 at +earlyAtR, then 1/4 at each TP). Same stop rule. diffR > 0 means the early partial earned more. Gross R before fees; trust it only past ~100 trades.'; return r; };
  const smallProfitOut = smallProfitReport(ok.flatMap(x => x.trades).filter(t => t.sp).map(t => ({ side: t.side, plan: t.sp.plan, sp: t.sp.sp })));
  const earlyPartialOut = epReport(ok.flatMap(x => x.trades).filter(t => t.ep).map(t => ({ side: t.side, ex: t.ep.ex, sf: t.ep.sf })));

  // ---------- self-learning: log finished trades, read the rolling history, train the model ----------
  // Dec 26: the learning model (15m/30m) is PAPER unless MODEL_LIVE=1 / &model=1. Until then it switched ITSELF on when its test passed once (15m shorts, Dec 26). Its score stays on every card, marked (shadow).
  const useLearn = q.learn !== '0', useModel = q.model === '1' || process.env.MODEL_LIVE === '1';
  let cmObj = null; // Dec 19: cluster model (unsupervised, paper only)
  let logRaw = null; // the raw trade log, also read by the close-at-TP1 shadow
  let learning = null, logged = 0, logSize = 0, logTotal = 0, pruned = 0, modelObj = null, progress = null, shadow = null, excludedKinds = 0, logReports = null;
  if (interval === '15m' && !resultsOnly) { try { require('../lib/wavepaper.js').tag(ok); } catch (e) { console.error('[wavepaper]', e.message || e); } } // paper: how many coins gave a short in the last 2 hours
  if (HAS_REDIS && !dry && !resultsOnly) {
    if (interval === '15m') { try { await require('../lib/tsfix.js').run(redis); } catch (e) { console.error('[tsfix]', e.message || e); } } // Dec 23: once, removes 4 false 3-hour results
    try { logged = await logClosedTrades(ok.flatMap(x => x.trades).filter(isFinal), tick, interval); if (logged) pruned = await pruneTradeLog(); } catch (e) { redisErr = String(e.message || e); }
  }
  if (HAS_REDIS && !resultsOnly) {
    try {
      const rawLog = await loadTradeLog(); logSize = rawLog.length; logTotal = rawLog.total; logRaw = rawLog;
      // Trades of a trigger that is NOT live (e.g. RETEST trades replayed while SHORT_RULES_15M was on) never judge or train the live strategy.
      const log = rawLog.filter(r => r.k !== 'RETEST' || (NR[r.side] && NR[r.side].retest && !(r.side === 'SHORT' && r.iv === interval && r.t < RETEST_S)));
      log.total = rawLog.total; excludedKinds = rawLog.length - log.length;
      const view = forInterval(log, interval);
      learning = buildLearning(view.list); learning.basis = view.mode; learning.ownTrades = view.own; learning.breakdown = breakdowns(log, interval);
      logReports = { volCheck: (() => { // Dec 19: recent finished trades with their signal-candle volume, and what the 2x volume filter would have done
          const cut = VOL_MAX || 2, L = log.filter(r => r.iv === interval && Array.isArray(r.f) && typeof r.f[3] === 'number').sort((a, b) => b.t - a.t).slice(0, 60);
          const row = r => ({ when: new Date(r.t).toISOString().slice(5, 16).replace('T', ' ') + ' UTC', sym: r.sym, side: r.side, volX: +r.f[3].toFixed(2), netR: +netR(r).toFixed(2), filter: r.f[3] >= cut ? 'SKIP' : 'keep' });
          const sk = L.filter(r => r.f[3] >= cut), kp = L.filter(r => r.f[3] < cut);
          return { cutX: cut, filterOn: !!VOL_MAX, last60: { skipped: logPick(sk), kept: logPick(kp) }, recent: L.slice(0, 25).map(row),
            note: 'volX = signal candle volume / 20-candle average. SKIP = the volume filter would not have sent it (on by default on 15m from Dec 19). netR after fees.' }; })(),
        bandit: banditShadow(log.filter(r => r.iv === interval)), patterns: logPatternShadow(log.filter(r => r.iv === interval)), dump: logDumpShadow(log.filter(r => r.iv === interval)), earlyPartialLog: log.filter(r => r.iv === interval && r.ep).map(r => ({ side: r.side, ex: r.ep.ex, sf: r.ep.sf })), smallProfit: Object.assign({ source: 'trade log (this timeframe), grows over time; triggers as logged' }, (() => { const L = log.filter(r => r.iv === interval && r.spx && r.spx.sp); const k = JSON.stringify(Object.keys(L.length ? L[L.length - 1].spx.sp : {})); return smallProfitReport(L.filter(r => JSON.stringify(Object.keys(r.spx.sp)) === k).map(r => ({ side: r.side, plan: r.spx.plan, sp: r.spx.sp }))); })()) };
      await loadFng();
      if (interval === '15m') { try { logReports.near50 = near50Report(log.filter(r => r.iv === '15m'), fngAt); } catch (e) { logReports.near50 = { error: String(e.message || e) }; } try { logReports.vol30 = vol30Report(log.filter(r => r.iv === '15m')); } catch (e) { logReports.vol30 = { error: String(e.message || e) }; }
        try { logReports.slots = require('../lib/slotspaper.js').report(log.filter(r => r.iv === '15m'), netR); } catch (e) { logReports.slots = { error: String(e.message || e) }; }
        try { logReports.wave = require('../lib/wavepaper.js').report(log.filter(r => r.iv === '15m'), netR, ok); } catch (e) { logReports.wave = { error: String(e.message || e) }; }
        try { const K = require('../lib/crowdlong.js'); logReports.crowdLong = K.report(log.filter(r => r.iv === '15m'), netR, await K.load(redis)); } catch (e) { logReports.crowdLong = { error: String(e.message || e) }; } try { logReports.bigCandle = await require('../lib/bigcandle.js').report(redis); } catch (e) { logReports.bigCandle = { error: String(e.message || e) }; } try { logReports.crowdShort = await require('../lib/crowdshort.js').report(redis); } catch (e) { logReports.crowdShort = { error: String(e.message || e) }; } try { logReports.wildShort = await require('../lib/wildshort.js').report(redis); } catch (e) { logReports.wildShort = { error: String(e.message || e) }; } try { logReports.spotShort = await require('../lib/spotshort.js').report(redis); } catch (e) { logReports.spotShort = { error: String(e.message || e) }; } try { logReports.warnShort = await require('../lib/warnshort.js').report(redis); } catch (e) { logReports.warnShort = { error: String(e.message || e) }; } try { logReports.spotLive = await require('../lib/spotlive.js').report(redis); } catch (e) { logReports.spotLive = { error: String(e.message || e) }; } try { logReports.wildLive = await require('../lib/wildlive.js').report(redis); } catch (e) { logReports.wildLive = { error: String(e.message || e) }; } try { logReports.bigLive = await require('../lib/biglive.js').report(redis); } catch (e) { logReports.bigLive = { error: String(e.message || e) }; } }
      modelObj = buildModels(view.list);
      if (CM_ON && logRaw) { try { cmObj = clusterModel(logRaw, interval); } catch (e) { cmObj = { pub: { on: true, error: String(e.message || e) }, tag: () => null }; } }
      shadow = shadowStats(log, interval);
      if (!dry) await snapshotModel(modelObj.pub, learning, interval);
      if (!dry && useModel && modelObj.pub.active) { // one Telegram note per timeframe the first time the model passes the walk-forward test
        try {
          const first = await redis([['SET', 'modelready:' + interval, String(Date.now()), 'NX']]);
          if (first[0] === 'OK') {
            const p = modelObj.pub;
            await deliver(`✅ <b>Model now filtering ${interval.toUpperCase()} signals</b>\nAUC ${p.auc} (${p.aucLo90}–${p.aucHi90}) · trained on ${p.nTrain} trades\n\nSignals it expects to lose are skipped from this scan on. Add <code>&model=0</code> to the scan URL to switch it off.`, null, null, null);
          }
        } catch (e) {}
      }
      const hist = await loadModelHistory(interval);
      if (hist.length > 1) { const a = hist[hist.length - 1], b = hist[0]; progress = { snapshots: hist.length, since: new Date(a.t).toISOString(), tradesAdded: b.n - a.n, aucThen: a.auc, aucNow: b.auc, holdoutGatedThen: a.valGated, holdoutGatedNow: b.valGated, history: hist.slice(0, 8) }; }
    } catch (e) { redisErr = String(e.message || e); }
  }

  // ---------- new entries ----------
  const skipped = ok.filter(x => x.filtered).map(x => `${x.sym}: ${x.filtered}`);
  const byRes = new Map(ok.map(x => [x.sym, x]));
  const fresh = ok.map(x => x.entry).filter(e => e && (all || now - e.closeTime < windowMin * 60000));
  for (const x of fresh) {
    const t = tick[x.sym];
    x.vol = t ? t.vol : 0;
    x.live = t ? t.price : null;
    x.drift = useLive && x.live ? Math.abs(x.live - x.entry) / x.entry * 100 : 0;
  }
  if (cmObj) fresh.forEach(x => { x.cm = cmObj.tag(x.feat, x.vol, x.closeTime); }); // cluster-model tag on every candidate (cards show it; nothing filtered)
  let alerts = fresh.filter(x => !useLive || x.drift <= maxDrift);
  const sidesRaw = String(process.env[`SIDES_${interval.toUpperCase()}`] || 'both').trim().toUpperCase();
  const sidesOn = sidesRaw === 'BOTH' || sidesRaw === '' ? ['LONG', 'SHORT'] : sidesRaw === 'NONE' || sidesRaw === 'OFF' ? [] : sidesRaw.split(/[\s,]+/).filter(x => x === 'LONG' || x === 'SHORT');
  alerts.filter(x => !sidesOn.includes(x.side)).forEach(x => skipped.push(`${x.sym}: ${x.side} switched off on ${interval} (SIDES_${interval.toUpperCase()}=${sidesRaw})`));
  alerts = alerts.filter(x => sidesOn.includes(x.side));
  alerts.filter(x => isPaper(interval, x.side)).forEach(x => skipped.push(`${x.sym}: ${x.side} paper only on ${interval} (PAPER_IVS)`)); // tracked, not sent, not traded
  alerts = alerts.filter(x => !isPaper(interval, x.side));
  fresh.filter(x => !alerts.includes(x)).forEach(x => skipped.push(`${x.sym}: price moved ${x.drift.toFixed(2)}% from entry`));
  if (resultsOnly) alerts = []; // result checker: never sends entries
  const regimeAllowed = [];
  if (useLearn && learning) { // data-driven filter: skip sides / coins whose own track record is negative
    const keep = [];
    for (const x of alerts) {
      if (learning.blockSide[x.side] && BTC_SPLIT && learning.regimeOpen[x.side] && x.feat && x.feat[13] >= BTC_UP_PCT) { regimeAllowed.push(`${x.sym} ${x.side}`); x.regime = 1; keep.push(x); continue; } // paused side, but BTC is moving with the trade and that slice has a proven record
      if (learning.blockSide[x.side]) { const s = learning.blockSide[x.side]; skipped.push(`${x.sym}: ${x.side} paused by learning (${s.trades} trades, avg ${s.avgR}R)`); continue; }
      if (learning.blockCoin[x.sym]) { const c = learning.blockCoin[x.sym]; skipped.push(`${x.sym}: coin paused by learning (${c.trades} trades, avg ${c.avgR}R)`); continue; }
      x.learnOk = 1; keep.push(x);
    }
    alerts = keep;
  }
  const modelSkips = [], skipAlerts = q.skipalerts !== '0', maxSkipAlerts = +(q.maxskip || 5); // model-skipped setups are still posted, labelled (&skipalerts=0 off, &maxskip=N per scan)
  if (modelObj) { // model: score every candidate (shadow mode only records it); filter only once it has passed the hold-out test
    const forceEv = EV_GATE; // EV gate: skip alerts with expected R below &minev even while the model is still in shadow mode (on by default on 15m since Dec 19; &evgate=0 off)
    const gate = (useModel && modelObj.pub.active) || forceEv, keep = [], shadowCmds = [];
    for (const x of alerts) {
      const m = x.feat ? modelObj.predict(x.feat, x.vol || 0, x.closeTime) : null;
      const gateX = gate && (forceEv || !m || m.active !== false); // split models: only the side whose own model passed filters
      const cmL = CM_LIVE && x.side === 'LONG' && x.cm ? x.cm.verdict : null; // unsupervised model, live on longs
      if (m) {
        x.model = { p: +m.p.toFixed(3), ev: +m.ev.toFixed(2), shadow: !gateX, skip: m.ev < MIN_EV };
        if (HAS_REDIS && !dry) shadowCmds.push(['HSETNX', 'tlsh', `${x.sym}:${interval}:${x.closeTime}`, JSON.stringify({ p: x.model.p, ev: x.model.ev, t: Date.now() })]); // joined to the outcome when the trade closes
      }
      const bar = forceEv && !(useModel && modelObj.pub.active) ? EV_GATE_MIN : MIN_EV; // EV gate bar (0R) unless the model itself passed its test
      x.evBar = m && gateX ? bar : null; // journal tag: the EV gate checked this trade at this bar
      // Dec 22 (owner): AVOID-group longs are alerted AND traded like any other (tag only on the card); TAKE groups still pass the EV gate below
      if (cmL === 'TAKE' && m && gateX && m.ev < bar) { x.src = 'UNSUPERVISED'; keep.push(x); continue; } // its own entry: the EV gate would have skipped it
      if (m && gateX && m.ev < bar) {
        skipped.push(`${x.sym}: model expects ${sgn(m.ev)}R (< ${bar}R), P(win) ${Math.round(m.p * 100)}%`);
        if (skipAlerts) { x.model.skipped = true; modelSkips.push(x); } // not an alert: it never enters the dedupe, exposure cap or outcome flow below
        continue;
      }
      keep.push(x);
    }
    if (shadowCmds.length) { try { await redis(shadowCmds); } catch (e) { redisErr = String(e.message || e); } }
    alerts = keep;
  }
  alerts.sort((a, b) => b.vol - a.vol); // most liquid first
  // Drop setups already sent BEFORE applying the cap, so old setups never use up the slots.
  if (HAS_REDIS && !dry && alerts.length) {
    try {
      const vals = await redis([...alerts.map(x => ['GET', eKey(x.sym, interval, x.closeTime)]), ...alerts.map(x => ['GET', eLegacy(x.sym, x.closeTime)])]);
      const keep = [];
      alerts.forEach((x, i) => { if (vals[i] || (interval === LEGACY_IV && vals[alerts.length + i])) skipped.push(`${x.sym}: setup already sent`); else keep.push(x); });
      alerts = keep;
    } catch (e) { redisErr = String(e.message || e); }
  }
  // Same-side exposure cap: altcoins move as one block, so many open trades on one side = one big bet on Bitcoin's direction.
  // Counts trades still running from earlier scans that were REALLY sent (Redis), plus alerts already kept in this scan.
  const weightOn = WEIGHT_CAP > 0 && !!btcMom;
  if ((MAX_SAME_SIDE > 0 || weightOn) && alerts.length) {
    const openSent = [];
    try {
      const openT = ok.flatMap(x => x.trades).filter(t => !isFinal(t) && !alerts.includes(t));
      if (HAS_REDIS && openT.length) {
        const ks = openT.map(t => eKey(t.sym, interval, t.closeTime));
        const vs = await redis(ks.map(k => ['GET', k]));
        openT.forEach((t, i) => { if (vs[i] && vs[i] !== 'pending') openSent.push(t); });
      }
    } catch (e) { redisErr = String(e.message || e); }
    const bars = Math.round(5 * 1440 / barMin), step = Math.max(1, Math.round(60 / barMin)), memo = {};
    const weightOf = s => { if (!(s in memo)) { const r = ok.find(x => x.sym === s); try { memo[s] = s === 'BTCUSDT' ? 1 : r ? btcMom.weight(r.ohlc.map(v => v[4]), r.ohlc.map(v => v[3]), r.n, bars, step) : null; } catch (e) { memo[s] = null; } } return memo[s]; };
    const c = capVol(alerts, openSent, weightOf, weightOn ? WEIGHT_CAP : 0, MAX_SAME_SIDE);
    skipped.push(...c.skipped); alerts = c.keep;
  }
  // Dec 15: keep 'lastsig' (each coin's latest SENT alert levels, read by the hand-trade take-over in lib/stopmove.js) filled for alerts
  // that were sent before it existed too: every still-open trade whose entry alert really went out is written, newest per coin wins.
  if (HAS_REDIS) {
    try {
      const openS = ok.flatMap(x => x.trades).filter(t => !isFinal(t));
      if (openS.length) {
        const vs = await redis(openS.map(t => ['GET', eKey(t.sym, interval, t.closeTime)]));
        const sentT = openS.filter((t, i) => vs[i] && vs[i] !== 'pending');
        if (sentT.length) {
          const cur = (await redis([['HMGET', 'lastsig', ...sentT.map(t => t.sym)]]))[0] || [];
          const w = [];
          sentT.forEach((t, i) => { let c = null; try { c = JSON.parse(cur[i] || 'null'); } catch (e) {}
            if (!c || +c.t < t.closeTime) w.push(t.sym, JSON.stringify({ side: t.side, entry: t.entry, stop: t.stop, tp1: t.tp1, tp2: t.tp2, tp3: t.tp3, iv: interval, t: t.closeTime, plan: '' })); });
          if (w.length) await redis([['HSET', 'lastsig', ...w]]);
        }
      }
    } catch (e) { redisErr = String(e.message || e); }
  }
  const notSent = alerts.slice(maxAlerts).map(x => `${x.sym} ${x.side}`);
  alerts = alerts.slice(0, maxAlerts);

  // ---------- outcomes of earlier signals ----------
  // Results are ONLY posted for setups whose entry alert was really sent (tracked in Redis).
  // Without Redis, results are OFF (they would be replayed for entries that were skipped: drift, cap, missed run).
  const forceAny = q.outcomes === 'any'; // old behaviour, not recommended
  const trades = ok.flatMap(x => x.trades);
  const catchupMin = +(q.catchup || 360);
  let outcomes = [];
  if (HAS_REDIS) {
    const cand = [];
    for (const t of trades) for (const e of t.events) if (all || now - e.time < catchupMin * 60000) cand.push({ t, e });
    const legacyOn = interval === LEGACY_IV;
    const keys = [...new Set([...cand.map(c => eKey(c.t.sym, interval, c.t.closeTime)), ...(legacyOn ? cand.map(c => eLegacy(c.t.sym, c.t.closeTime)) : [])])];
    const sentEntry = {};
    try {
      if (keys.length) (await redis(keys.map(k => ['GET', k]))).forEach((v, i) => { sentEntry[keys[i]] = v; });
    } catch (e) { redisErr = String(e.message || e); }
    for (const c of cand) {
      const v = sentEntry[eKey(c.t.sym, interval, c.t.closeTime)] || (legacyOn ? sentEntry[eLegacy(c.t.sym, c.t.closeTime)] : null);
      if (v && v !== 'pending') outcomes.push({ ...c, replyTo: /^\d+$/.test(v) ? v : null });
    }
    outcomes.sort((a, b) => a.e.time - b.e.time); // TP1 before TP2 before TP3
  } else if (forceAny) {
    for (const t of trades) {
      const evs = all ? t.events : t.events.filter(e => now - e.time < windowMin * 60000);
      if (evs.length) outcomes.push({ t, e: evs[evs.length - 1], replyTo: null });
    }
    outcomes.sort((a, b) => b.e.time - a.e.time);
  }
  const outAlerts = outcomes;
  // Dec 12: real positions placed by the app/auto-trade are closed when the tracker takes a BTC warning exit on the candle that just closed
  let btcWarnClose = null;
  if (authed && !dry && HAS_REDIS && interval === (process.env.AUTO_TRADE_IV || '15m') && q.bwclose !== '0') {
    const barMsNow = barMin * 60000, warn = [];
    for (const t of trades) for (const e of t.events) if (e.bw && now - e.time < 2 * barMsNow) warn.push({ sym: t.sym, side: t.side, time: e.time, btcRet: e.btcRet, entryTime: t.closeTime, iv: interval });
    if (warn.length) bgRun('btcWarnClose', () => closeOnBtcWarn(redis, loadKey, warn));
  }

  // ---------- backtest stats over the loaded candles ----------
  // Only FINISHED trades (stop, time stop, TP3) are scored. avgR / totalR = chosen rmode (default: realistic scale-out) minus fees.
  // optimisticAvgR is the old "best target reached = win at that TP" score on the same trades, so you can see how much it overstated.
  const allTrades = ok.flatMap(x => x.trades);
  const closed = allTrades.filter(isFinal);
  if (process.env.BT_TRADES_FILE) { try { require('fs').writeFileSync(process.env.BT_TRADES_FILE, JSON.stringify(closed.map(t => { const r = tradeR(t), x = t.x1, cost = r === null ? 0 : tradeCost(t); return { sym: t.sym, side: t.side, kind: t.kind || 'SMA', t: t.closeTime, e: t.events.length ? t.events[t.events.length - 1].time : t.closeTime, f: t.feat || null, r, pat: t.pat || [], x1: x && r !== null ? x.x1 - cost : r, x2: x && r !== null ? (x.x2 === null ? null : x.x2 - cost) : r }; }))); } catch (e) {} } // scripts/backtest.js only
  const scored = scoreList;
  const stats = { candlesPerPair: candles, rMode: rModeName, feePct: FEE_PCT, ...scored(closed), open: allTrades.filter(t => !isFinal(t)).length };
  stats.long = scored(closed.filter(t => t.side === 'LONG'));
  stats.short = scored(closed.filter(t => t.side === 'SHORT'));
  const rulesShadow = shadowOn ? compareRules(allTrades, shadowResults.flatMap(x => x.trades)) : null;
  const rulesShadowNow = shadowOn ? shadowResults.filter(x => x.entry).map(x => `${x.sym} ${x.entry.side} ${x.entry.kind || 'SMA'}`) : null; // setups the new rules would alert on right now

  // ---------- per-coin breakdown (&perCoin=1&mintrades=3) ----------
  // Ranked overall AND separately for LONG and SHORT, so you can see which coins are best/worst on each side.
  let perCoin = null;
  if (q.perCoin === '1' || q.percoin === '1') {
    const minT = +(q.mintrades || 3);
    const rank = (list) => {
      const by = {};
      list.forEach(t => { const r = tradeR(t); if (r === null) return; (by[t.sym] = by[t.sym] || []).push(r); });
      const rows = Object.entries(by).filter(([, l]) => l.length >= minT).map(([sym, l]) => {
        const tot = l.reduce((a, b) => a + b, 0);
        return { sym, trades: l.length, wins: l.filter(r => r > 0).length, totalR: +tot.toFixed(1), avgR: +(tot / l.length).toFixed(2) };
      }).sort((a, b) => a.totalR - b.totalR);
      return { coins: rows.length, worst10: rows.slice(0, 10), best10: rows.slice(-10).reverse() };
    };
    perCoin = { mintrades: minT, ...rank(closed), shorts: rank(closed.filter(t => t.side === 'SHORT')), longs: rank(closed.filter(t => t.side === 'LONG')) };
  }

  // ---------- daily report (call with &report=daily, e.g. cron at 00:00 UTC) ----------
  if (q.report === 'daily') {
    if (!HAS_REDIS) return res.status(200).json({ error: 'daily report needs Upstash Redis (to know which entries were posted)' });
    const hours = +(q.hours || 24);
    const cutoff = now - hours * 3600000;
    const cands = trades.filter(t => t.closeTime >= cutoff);
    let posted = [];
    try {
      const keys = cands.map(t => eKey(t.sym, interval, t.closeTime)), lg = interval === LEGACY_IV ? cands.map(t => eLegacy(t.sym, t.closeTime)) : [];
      const vals = keys.length ? await redis([...keys, ...lg].map(k => ['GET', k])) : [];
      const val = (i) => vals[i] || vals[keys.length + i];
      posted = cands.filter((t, i) => val(i) && val(i) !== 'pending');
    } catch (e) { return res.status(200).json({ error: 'redis: ' + String(e.message || e) }); }
    const rep = buildReport(posted, interval);
    const dateLabel = new Date(now - 3600000).toISOString().slice(0, 10);
    if (!dry && posted.length) {
      let riskLine = ''; if (interval === '15m') { try { riskLine = '\n\n🧪 ' + (await require('../lib/riskpaper.js').load(redis)).text; } catch (e) {} } // 2.5% live against 1% paper
      const cap = reportCaption(rep, dateLabel) + learnLine(learning, modelObj); let slotLine = ''; try { if (logReports && logReports.slots && logReports.slots.live) slotLine = '\n🧪 ' + require('../lib/slotspaper.js').line(logReports.slots); } catch (e) {} const fits = x => (cap + x).replace(/<[^>]+>/g, '').length <= 1000; riskLine = fits(riskLine + slotLine) ? riskLine + slotLine : fits(slotLine) ? slotLine : ''; try { const K = logReports && logReports.crowdLong; if (K && K.rankings) { const cl = '\n👥 ' + require('../lib/crowdlong.js').line(K); if (fits(riskLine + cl)) riskLine += cl; } } catch (e) {} try { const V = logReports && logReports.wave; if (V && V.live) { const wl = '\n🌊 ' + require('../lib/wavepaper.js').line(V); if (fits(riskLine + wl)) riskLine += wl; } } catch (e) {} // Telegram's photo caption limit
      const d = await deliver(cap + riskLine, await renderPng(reportCard(rep, dateLabel)));
      return res.status(200).json({ report: 'sent', via: d.via, total: rep.total, wins: rep.wins, breakeven: rep.be, losses: rep.losses, avgR: rep.avgR, open: rep.open, totalR: rep.totalR, imageError: lastImageError });
    }
    return res.status(200).json({ report: dry ? 'dry run (not sent)' : 'nothing posted in window', total: rep.total, wins: rep.wins, breakeven: rep.be, losses: rep.losses, avgR: rep.avgR, open: rep.open, totalR: rep.totalR, tp3: rep.tp3.map(t => t.sym), tp2: rep.tp2.map(t => t.sym), tp1: rep.tp1.map(t => t.sym), sl: rep.sl.map(t => t.sym) });
  }

  // ---------- send ----------
  const sent = [], autoQueue = [];
  if (BANDIT_LIVE && logReports && logReports.bandit) for (const x of alerts) x.rl = banditStake(logReports.bandit, x);
  const firstLongs = (at) => { const F = require('../lib/firstwin.js'); try { return F.status(ok, at, tradeR); } catch (e) { return { need: F.need(), ok: false, seen: [], error: String(e.message || e) }; } }; // 15m longs: real money only after the first 2 of the day won
  for (const x of alerts) { const r = dbStake(x); if (r) x.rl = r; const lh = lhFor(x); if (lh < 1) x.lh = lh; if (longOff(x, interval)) x.alertOnly = 1; else if (x.side === 'LONG' && interval === (process.env.AUTO_TRADE_IV || '15m')) { const s = firstLongs(x.closeTime); if (!s.ok) { x.alertOnly = 1; x.fw = s; } } } // Dec 26: lib/firstwin.js
  let autoTrade = null;
  if (!dry) {
    // Dec 14 (owner: XMRUSDT long alerted at 344.16 but filled ~345.16): ORDER FIRST, ALERT SECOND. Each setup is claimed in Redis
    // (so it is never sent or traded twice), the auto-trade orders go to Binance, and only then are the Telegram cards drawn and sent
    // (drawing a card takes seconds per alert, and the old code traded only after ALL cards were out). Auto-trade gets up to
    // AUTO_FIRST_MS to finish before the cards go out; if Binance is slow the cards go anyway and the trade finishes alongside.
    const claimed = [];
    for (const x of alerts) {
      if (!HAS_REDIS) { claimed.push(x); continue; }
      const key = eKey(x.sym, interval, x.closeTime);
      let got;
      try { got = (await redis([['SET', key, 'pending', 'NX', 'EX', TTL]]))[0]; } catch (e) { redisErr = String(e.message || e); continue; }
      if (got !== 'OK') { skipped.push(`${x.sym}: setup already sent`); continue; }
      claimed.push(x);
      // Dec 14: the alert's own levels, kept per coin, so a trade you open BY HAND on this coin is taken over with these exact TP1/TP2/TP3 and stop (lib/stopmove.js adoptManual)
      try { await redis([['HSET', 'lastsig', x.sym, JSON.stringify({ side: x.side, entry: x.entry, stop: x.stop, tp1: x.tp1, tp2: x.tp2, tp3: x.tp3, ...(x.w1 ? { w1: x.w1 } : {}), iv: interval, t: x.closeTime, plan: x.model ? (x.model.skip ? 'skip' : 'keep') : '' })]]); } catch (e) {}
      if (interval === (process.env.AUTO_TRADE_IV || '15m')) autoQueue.push({ ...(noAuto(x) ? { low: x.dv } : {}), ...(x.lh ? { lh: x.lh } : {}), ...(x.fw ? { fw: `the first ${x.fw.need} longs of the day must win first (${require('../lib/firstwin.js').text(x.fw)})` } : {}), sigC: x.closeTime, sm: SM_SIDE[x.side], tsb: TS_SIDE[x.side], sym: x.sym, iv: interval, side: x.side, entry: x.entry, stop: x.stop, sizeR: x.sizeR || 0, tp1: x.tp1, tp2: x.tp2, tp3: x.tp3, w1: x.w1 || 0, htf: useHtf, stake: x.rl ? x.rl.stake : 0, plan: x.model ? (x.model.skip ? 'skip' : 'keep') : '' }); // automatic entries (lib/autotrade.js)
    }
    if (autoQueue.length && HAS_REDIS && q.autotrade !== '0') {
      bgRun('autoTrade', () => runAutoTrade(redis, loadKey, autoQueue));
      await Promise.race([bg.autoTrade, sleep(AUTO_FIRST_MS)]);
    }
    for (const x of claimed) {
      const r = byRes.get(x.sym);
      const { tree, caption } = entryCard(x, r.ohlc, r.n, interval, useTrend);
      const d = await deliver(caption, await renderPng(tree), undefined, terminalLink(x, interval));
      if (HAS_REDIS) { const key = eKey(x.sym, interval, x.closeTime); try { await redis([d.ok ? ['SET', key, String(d.msgId || '1'), 'EX', TTL] : ['DEL', key]]); } catch (e) {} }
      if (HAS_REDIS && d.ok) { try { await journalEntry(x, interval); } catch (e) {} } // auto journal
      sent.push({ sym: x.sym, type: 'entry', via: d.via });
      await sleep(SEND_GAP_MS);
    }
    // model-skipped setups: post the card labelled "skipped by model" so you can still watch them. Own Redis key (sk:), so they are NOT counted as sent
    // trades: no TP/stop result cards, no exposure-cap slot, not in the daily report. Without Redis they are not posted (no way to stop repeats).
    if (HAS_REDIS && modelSkips.length) {
      modelSkips.sort((a, b) => b.vol - a.vol);
      for (const x of modelSkips.slice(0, maxSkipAlerts)) {
        const r = byRes.get(x.sym);
        const key = `sk:${x.sym}:${interval}:${x.closeTime}`;
        let got;
        try { got = (await redis([['SET', key, 'pending', 'NX', 'EX', TTL]]))[0]; } catch (e) { redisErr = String(e.message || e); continue; }
        if (got !== 'OK') continue;
        const { tree, caption } = entryCard(x, r.ohlc, r.n, interval, useTrend);
        const d = await deliver(caption, await renderPng(tree), undefined, terminalLink(x, interval));
        try { await redis([d.ok ? ['SET', key, String(d.msgId || '1'), 'EX', TTL] : ['DEL', key]]); } catch (e) {}
        sent.push({ sym: x.sym, type: 'skipped-entry', via: d.via });
        await sleep(SEND_GAP_MS);
      }
    }
    let nOut = 0;
    for (const { t, e, replyTo } of outAlerts) {
      if (nOut >= maxOut) break;
      const r = byRes.get(t.sym);
      if (HAS_REDIS) { // each TP/stop event is sent once
        const key = oKey(t.sym, interval, t.closeTime, e.type);
        let got;
        if (interval === LEGACY_IV) { // result already sent under the old key (before this update): do not send it again
          try { if ((await redis([['GET', `o:${t.sym}:${t.closeTime}:${e.type}`]]))[0]) continue; } catch (er) {}
        }
        try { got = (await redis([['SET', key, '1', 'NX', 'EX', TTL]]))[0]; } catch (er) { redisErr = String(er.message || er); continue; }
        if (got !== 'OK') continue;
        nOut++;
        const { tree, caption } = outcomeCard(t, e, r.ohlc, r.n, interval, lev, useTrend), SO = require('../lib/stillopen.js'); // Dec 25: says so when the real trade is still open
        const d = await deliver(SO.put(caption, await SO.line(redis, loadKey, t, e, interval)), await renderPng(tree), replyTo);
        if (d.ok) { try { await journalResult(t, e, interval); } catch (er) {} } // auto journal
        if (!d.ok) { try { await redis([['DEL', key]]); } catch (er) {} }
        else if (/^TP[12]$/.test(e.type)) { try { await redis([['HSET', 'tpf:' + interval, `${t.sym}:${t.closeTime}:${e.type.slice(2)}`, String(Date.now())]]); } catch (er) {} } // this TP came first (TP_SEEN)
        sent.push({ sym: t.sym, type: e.type, via: d.via });
      } else {
        nOut++;
        const { tree, caption } = outcomeCard(t, e, r.ohlc, r.n, interval, lev, useTrend);
        sent.push({ sym: t.sym, type: e.type, via: (await deliver(caption, await renderPng(tree))).via });
      }
      await sleep(SEND_GAP_MS);
    }
  }

  if (interval === '15m' && NR.SHORT.retest && RETEST_S && !resultsOnly && !dry && HAS_REDIS) { try { // once
    if ((await redis([['SET', 'once:retest-short-2026-12-24', '1', 'NX']]))[0] === 'OK' && !(await deliver('🔁 <b>RETEST SHORTS are live on 15m</b>\n\nPrice breaks a low, comes back to it and fails: the bot shorts there. These alerts have an orange picture and are auto-traded with the same stop, risk and limits as your other shorts.')).ok) await redis([['DEL', 'once:retest-short-2026-12-24']]);
  } catch (e) {} }
  if (interval === '15m' && !resultsOnly && !dry && HAS_REDIS) { try { // once
    if ((await redis([['SET', 'once:real-r-2026-12-24', '1', 'NX']]))[0] === 'OK' && !(await deliver('🧮 <b>Results are now counted in real money</b>\n\nWhen the bot moves a stop further away, a stop-out now shows its full loss (for example -1.3R, not -1R). Older results are corrected too, so totals look lower.\n\n🔁 New retest shorts get a wider stop, 4x ATR, with a smaller position for the same risk. Trades already open keep their stop.')).ok) await redis([['DEL', 'once:real-r-2026-12-24']]);
  } catch (e) {} }
  if (interval === '15m' && !resultsOnly && !dry && HAS_REDIS) { try { const V = require('../lib/wavepaper.js'); // once
    if (V.on() && (await redis([['SET', 'once:wave-paper-2026-12-24', '1', 'NX']]))[0] === 'OK' && !(await deliver(V.HELLO)).ok) await redis([['DEL', 'once:wave-paper-2026-12-24']]);
  } catch (e) {} }
  if (resultsOnly) return res.status(200).json({ only: 'results', interval, stopMover, priceAlerts, ltfAlerts: null, btcWarnClose, btcLock, coins: ok.map(x => x.sym), outcomes: sent.map(x => `${x.sym} ${x.type}`), dedupe: 'redis', redisErr, errors: errors.slice(0, 20) });
  fullOk = authed && !dry && HAS_REDIS && !explicit && ok.length > 0 && ok.length >= pairs.length / 2; // most coins not readable = not done, the backup tries again
  // Dec 11: a small summary of every real (cron) scan for the chart app's "Bot performance" card: read cheaply via /api/auth botstats,
  // so the app never has to run a heavy scan itself. Real results come from the journal (lib/realstats.js).
  if (authed && !dry && HAS_REDIS) {
    try {
      const pick = (o) => o ? { trades: o.trades ?? o.closed ?? 0, winRate: o.winRate ?? null, totalR: o.totalR ?? null, avgR: o.avgR ?? null } : null;
      const sum = { at: Date.now(), interval, scanned: ok.length, signals: alerts.map(x => `${x.sym} ${x.side}`),
        live: { closed: stats.closed, winRate: stats.winRate, totalR: stats.totalR, avgR: stats.avgR, open: stats.open, long: pick(stats.long), short: pick(stats.short) },
        slots: logReports && logReports.slots && logReports.slots.live ? logReports.slots : null,
        wave: logReports && logReports.wave && logReports.wave.live ? logReports.wave : null,
        window: learning ? { LONG: pick(learning.sides && learning.sides.LONG), SHORT: pick(learning.sides && learning.sides.SHORT) } : null,
        pausedSides: learning ? Object.keys(learning.blockSide) : [], pausedCoins: learning ? Object.keys(learning.blockCoin).length : 0,
        model: modelObj ? { active: !!modelObj.pub.active, auc: modelObj.pub.auc ?? null } : null,
        mood: mood ? { mood: mood.mood || null, warn: mood.warn || null, fng: mood.detail ? mood.detail.fng : null, fngLabel: mood.detail ? mood.detail.fngLabel : null } : null,
        sides: process.env[`SIDES_${interval.toUpperCase()}`] || 'BOTH' };
      const cmds = [['SET', 'bs:' + interval, JSON.stringify(sum), 'EX', '21600']];
      await redis(cmds);
    } catch (e) {}
  }
  // Dec 20 (owner: save CPU): every scheduled (keyed, non-dry) scan saves the parts the app's Live Scanner shows, so the app reads
  // this instead of running its own ~2.5 s CPU scan. Kept 2 h; the app only uses it while under 1.5 candles old, else it scans.
  const skipSummary = skipped.reduce((o, m) => { const k = m.replace(/^[^:]+: /, '').replace(/[0-9.]+/g, '#'); o[k] = (o[k] || 0) + 1; return o; }, {});
  if (authed && !dry && HAS_REDIS && !explicit) {
    try {
      const mp = modelObj ? modelObj.pub : null;
      const lite = { interval, scanned: ok.length, listed, signals: alerts.map(x => `${x.sym} ${x.side}`),
        signalDetail: alerts.map(x => ({ sym: x.sym, side: x.side, entry: x.entry, stop: x.stop, tp1: x.tp1, tp2: x.tp2, tp3: x.tp3, t: x.closeTime })),
        skipped, skipSummary, btcFilter: useBtc ? (btcTrend ? 'on' : 'on but BTC data failed to load') : 'off',
        btcGuard: { bounce: BTC_BOUNCE_PCT, bars: BTC_BOUNCE_BARS, green: BTC_GREEN_ATR, vol: BTC_VOL_X, loaded: !!btcMom, maxSameSide: MAX_SAME_SIDE, weightCap: WEIGHT_CAP },
        stats, mood, runnerShadow, settingsFrom: 'live job',
        learning: { model: mp ? { active: mp.active, auc: mp.auc, aucLo90: mp.aucLo90, aucHi90: mp.aucHi90, reason: mp.reason } : null,
          pausedSides: learning ? Object.keys(learning.blockSide) : [], pausedCoins: learning ? Object.keys(learning.blockCoin) : [], bySide: learning ? learning.sides : undefined,
          pauseSince: PAUSE_SINCE ? new Date(PAUSE_SINCE).toISOString() : null }, at: Date.now() };
      await redis([['SET', 'scanlast:' + interval, JSON.stringify(lite), 'EX', '7200']]);
    } catch (e) {}
  }
  let crtAgainstLong = null; // Dec 22 paper log: finished 15m longs, split by a 4h CRT sweep against them. First result kept, 120 days.
  if (authed && !dry && HAS_REDIS && interval === '15m') { try {
    const fin = ok.flatMap(x => x.trades).filter(t => t.side === 'LONG' && isFinal(t) && Number.isFinite(tradeR(t)));
    const raw = (await redis([['HGETALL', 'crtag:15m']]))[0] || [], rows = [], old = [], have = new Set(raw.filter((_, k) => k % 2 === 0)), add = [];
    for (const t of fin) { const k = `${t.sym}:${t.closeTime}`; if (!have.has(k)) { have.add(k); add.push(k, JSON.stringify({ r: +tradeR(t).toFixed(3), a: t.crtAg ? 1 : 0 })); } }
    if (add.length) await redis([['HSET', 'crtag:15m', ...add]]); raw.push(...add); // one command, new trades only
    for (let k = 0; k < raw.length; k += 2) { const t = +raw[k].split(':')[1]; if (now - t > 120 * 86400000) { old.push(raw[k]); continue; } try { rows.push(Object.assign({ t }, JSON.parse(raw[k + 1]))); } catch (e) {} }
    if (old.length) await redis([['HDEL', 'crtag:15m', ...old]]);
    crtAgainstLong = crtAgReport(rows);
  } catch (e) { crtAgainstLong = { error: String(e.message || e) }; } }
  let midSweep = null; // after the alerts, orders and saves, so it can never hold them up
  if (midOn) { try {
    for (const [k, v] of midRaw) if (!v || !v.length) midRaw.delete(k);
    midSweep = await require('../lib/midsweep.js').run({ redis, raws: midRaw, send: (text) => deliver(text), fmt,
      fetchRaw: async (sym, t) => getJSON(`${BASE}/fapi/v1/klines?symbol=${sym}&interval=15m&startTime=${t}&limit=200`),
      link: (g) => escAttr(terminalLink({ sym: g.sym, side: 'SHORT', zoneLo: g.entry, zoneHi: g.entry, entry: g.entry, stop: g.stop, tp1: require('../lib/midsweep.js').tp1Of(g), tp2: g.target, tp3: g.target, closeTime: g.t }, '15m')) });
  } catch (e) { midSweep = { error: String(e.message || e) }; console.error('[midsweep]', e); } }
  // Dec 20: cron-job.org fails a run whose reply is too big ("output too large"); the full report keeps growing with paper tests.
  // Calls from cron-job.org (by User-Agent) or with &brief=1 get a short summary; the scan itself is identical. &brief=0 forces the full report.
  const briefCall = q.brief === '1' || (q.brief !== '0' && /cron-job\.org/i.test(String((req.headers && req.headers['user-agent']) || '')));
  if (briefCall) return res.status(200).json({
    brief: true, interval, scanned: ok.length, listed, timedOut, signals: alerts.map(x => `${x.sym} ${x.side}`),
    sent: (sent || []).map(x => x && x.sym ? `${x.sym} ${x.type || x.side || ''}`.trim() : String(x)),
    skipSummary: skipped.reduce((o, m) => { const k = m.replace(/^[^:]+: /, '').replace(/[0-9.]+/g, '#'); o[k] = (o[k] || 0) + 1; return o; }, {}),
    autoTrade: autoTrade ? { error: autoTrade.error || undefined, actions: (autoTrade.actions || []).length } : null,
    redisErr, imageError: lastImageError, errors: errors.slice(0, 5), errorCount: errors.length, note: 'short reply for cron-job.org; open the link in a browser (or add &brief=0) for the full report',
  });
  const body = {
    interval, windowMin, scanned: ok.length, listed, top: explicit ? 'custom list' : top, tooNew, timedOut,
    signals: alerts.map(x => `${x.sym} ${x.side}`),
    signalDetail: alerts.map(x => ({ sym: x.sym, side: x.side, entry: x.entry, stop: x.stop, tp1: x.tp1, tp2: x.tp2, tp3: x.tp3, t: x.closeTime, ev: x.model ? x.model.ev : null })),
    settingsFrom: q.like === 'live' ? 'live job' : 'this link',
    outcomes: sent.filter(x => x.type !== 'entry').map(x => `${x.sym} ${x.type}`),
    dedupe: HAS_REDIS ? 'redis' : 'OFF - add Upstash Redis; results disabled', redisErr,
    btcFilter: useBtc ? (btcTrend ? 'on' : 'on but BTC data failed to load') : 'off', rallyRule: { shorts: RALLY_SHORT, candles: 12 }, btcGuard: { bounce: BTC_BOUNCE_PCT, bars: BTC_BOUNCE_BARS, green: BTC_GREEN_ATR, vol: BTC_VOL_X, loaded: !!btcMom, maxSameSide: MAX_SAME_SIDE, weightCap: WEIGHT_CAP }, skipped, skipSummary: skipped.reduce((o, m) => { const k = m.replace(/^[^:]+: /, '').replace(/[0-9.]+/g, '#'); o[k] = (o[k] || 0) + 1; return o; }, {}), blockedShadow: (() => { try { return blockedReport(ok.flatMap(x => x.blk || [])); } catch (e) { return { error: e.message }; } })(), notSent, stats, volCheck: logReports ? logReports.volCheck : null, banditShadow: logReports ? logReports.bandit : null, perCoin,
    learning: learning ? { enabled: useLearn, logged, logSize, logTotal, pruned, rMode: rModeName, feePct: FEE_PCT, minSide: MIN_SIDE_TRADES, minCoin: MIN_COIN_TRADES, sideWindow: SIDE_WINDOW, coinWindow: COIN_WINDOW, pauseSince: PAUSE_SINCE ? new Date(PAUSE_SINCE).toISOString() : null,
      bySide: learning.sides, pausedSides: Object.keys(learning.blockSide), btcSplit: { enabled: BTC_SPLIT, upPct: BTC_UP_PCT, minTrades: REGIME_MIN_TRADES, minAvgR: REGIME_MIN_AVGR, bySide: learning.split, openSides: Object.keys(learning.regimeOpen), allowedNow: regimeAllowed }, pausedCoins: Object.keys(learning.blockCoin), byVolume: learning.bucket, basis: learning.basis, ownTrades: learning.ownTrades, byInterval: learning.breakdown.byInterval, byVolRatio: learning.breakdown.byVolRatio } : null,
    model: modelObj ? { enabled: useModel, ...modelObj.pub, progress } : null,
    clusterModel: cmObj ? Object.assign({ liveLongs: CM_LIVE }, cmObj.pub) : { on: CM_ON },
    marketData: { server: mdOn ? 'websocket server (Render)' : 'Binance REST (CANDLES_URL not set)', fromServer: mdStats.md, fellBackToBinance: mdStats.fallback },
    firstLongs: interval === '15m' && !resultsOnly ? (longOff({ side: 'LONG' }, interval) ? 'longs are not auto-traded on this server (AUTO_SIDES)' : firstLongs(Date.now())) : null, autoTrade, btcWarnClose, sweepShadow: sweepShadowOut, crtAgainstLong, near50Long: logReports ? logReports.near50 || null : null, vol30: logReports ? logReports.vol30 || null : null, slotsPaper: logReports ? logReports.slots || null : null, wavePaper: logReports ? logReports.wave || null : null, crowdLong: logReports ? logReports.crowdLong || null : null, bigCandle: logReports ? logReports.bigCandle || null : null, crowdShort: logReports ? logReports.crowdShort || null : null, wildShort: logReports ? logReports.wildShort || null : null, spotShort: logReports ? logReports.spotShort || null : null, warnShort: logReports ? logReports.warnShort || null : null, spotLive: logReports ? logReports.spotLive || null : null, wildLive: logReports ? logReports.wildLive || null : null, bigLive: logReports ? logReports.bigLive || null : null, midSweep, ltfShadow, paperOnly: ['LONG', 'SHORT'].filter(sd => isPaper(interval, sd)), sidesOn: process.env[`SIDES_${interval.toUpperCase()}`] ? (String(process.env[`SIDES_${interval.toUpperCase()}`]).toUpperCase()) : 'BOTH', liveFilters: { btcSma50Long: BTC_SMA_PAPER ? 'paper' : 'live', sweepEntry: SWEEP_ENTRY, shortBodyMax: SHORT_BODY_MAX || 'off', htfFlatPaper: HTF_FLAT_PAPER, htfAgainstPaper: HTF_AGAINST_PAPER, exits: { LONG: { stopMove: smOf('LONG'), timeStop: tsOf('LONG'), onAccount: exitText('LONG') || 'old exits' }, SHORT: { stopMove: smOf('SHORT'), timeStop: tsOf('SHORT'), onAccount: exitText('SHORT') || 'old exits' } }, longDropSkip: LDROP, pullShort: PULL_SHORT, shortTp1All: SHORT_TP1_ALL, longSmaFlatSkip: LSMAFLAT, noSmaLong: NO_SMA_LONG, swingStop: SWING_STOP, crtStop: CRT_STOP, doubleBottomStake: DB_STAKE, reinforcedModel: BANDIT_LIVE, pullLong: PULL_LONG, emaStackLong: EMA_STACK_LONG, volMax: VOL_MAX ? { x: VOL_MAX, side: VOL_MAX_SIDE } : 'off', btcFollowerShort: FOL_ON, crt1hShort: CRT1H_SHORT, noCrt4hShort: NO_CRT4H_SHORT, evGate: EV_GATE ? { on: true, minR: EV_GATE_MIN } : false, structureShort: STRUCT_SHORT, crt1hPassShort: CRT1H_PASS, badPatternShort: BADPAT_SHORT, smallLockLong: require('../lib/smalllock.js').CFG(), unsupervisedLongs: CM_LIVE }, shadow, mood, runnerShadow, smallProfitShadow: { replay: smallProfitOut, log: logReports ? logReports.smallProfit : null }, earlyPartialShadow: { replay: earlyPartialOut, log: logReports ? Object.assign({ source: 'trade log (this timeframe), grows over time' }, epReport(logReports.earlyPartialLog)) : null },
    tp1ExitShadow: (() => { const fin = allTrades.filter(isFinal), lg = logRaw ? logRaw.filter(r => r.iv === interval) : null;
      return { recentReplay: { ALL: tp1ExitStats(fin), LONG: tp1ExitStats(fin.filter(t => t.side === 'LONG')), SHORT: tp1ExitStats(fin.filter(t => t.side === 'SHORT')) },
        tradeLog: lg ? { ALL: logTp1Exit(lg), LONG: logTp1Exit(lg.filter(r => r.side === 'LONG')), SHORT: logTp1Exit(lg.filter(r => r.side === 'SHORT')) } : null,
        note: 'shadow only: normal = 1/3 at each TP with stop moves; closeAll = whole position at TP1 (+1R); closeAndReenter = +1R then a new trade at the TP1 candle close if close is beyond the 20-SMA and the 20-SMA points the same way, same stop size, second leg pays its own fees. Trust it past ~100 trades.' }; })(),
    doubleWatch: (() => { const rec = patternShadow(allTrades).double, lg = logReports ? logReports.patterns.double : null;
      return { LONG_doubleBottom: { recentReplay: rec.LONG, tradeLog: lg ? lg.LONG : null }, SHORT_doubleTop: { recentReplay: rec.SHORT, tradeLog: lg ? lg.SHORT : null },
        note: 'tracking only. recentReplay = the last ~5 days (15m) / ~10 days (30m) of candles, recomputed every scan; tradeLog = every finished trade since tags were saved (grows). Trust it past ~100 trades WITH the pattern.' }; })(),
    patternShadow: logReports ? logReports.patterns : patternShadow(allTrades), patternShadowRecent: patternShadow(allTrades), dumpShadow: logReports ? logReports.dump : dumpShadow(allTrades),
    btcWarnShadow: { tradeLog: logRaw ? btcWarnReport(logRaw.filter(r => r.iv === interval && r.bw), 'trade log (this timeframe), saved from Dec 11, grows') : null,
      recentReplay: btcWarnReport(allTrades.filter(t => t.bw), 'replay of the loaded candles') },
    followShadow: { tradeLog: logRaw ? followShadow(logRaw.filter(r => r.iv === interval).map(r => ({ side: r.side, fo: r.fo, r: netR(r) })), 'trade log (this timeframe, saved from Dec 15, grows)') : null,
      recentReplay: followShadow(allTrades.filter(isFinal).map(t => ({ side: t.side, fo: t.fo, r: tradeR(t) })), 'replay of the loaded candles') },
    structDepth: { tradeLog: logRaw ? structDepth(logRaw.filter(r => r.iv === interval).map(r => ({ side: r.side, mw: r.mw, mwW: r.mwW, ms: r.ms, r: netR(r) })), 'trade log (this timeframe)') : null,
      recentReplay: structDepth(allTrades.filter(isFinal).map(t => ({ side: t.side, mw: t.mw, mwW: STRUCT_WINDOWS, ms: t.ms, r: tradeR(t) })), 'replay of the loaded candles') },
    trendShadow: { tradeLog: logRaw ? trendShadow(logRaw.filter(r => r.iv === interval).map(r => ({ side: r.side, f: r.f, ms: r.ms, r: netR(r) })), 'trade log (this timeframe, all finished trades)') : null,
      recentReplay: trendShadow(allTrades.filter(isFinal).map(t => ({ side: t.side, f: t.feat, ms: t.ms, r: tradeR(t) })), 'replay of the loaded candles') },
    structShadow: { tradeLog: logRaw ? structReport(logRaw.filter(r => r.iv === interval && r.sx).map(r => ({ side: r.side, sx: r.sx, r: netR(r), cost: FEE_PCT / r.sp })), 'trade log (this timeframe), saved from Dec 14, grows') : null,
      recentReplay: structReport(allTrades.filter(t => isFinal(t) && t.sx).map(t => ({ side: t.side, sx: t.sx, r: tradeR(t), cost: tradeCost(t) })), 'replay of the loaded candles') },
    retestShorts: { on: NR.SHORT.retest, from: RETEST_S ? new Date(RETEST_S).toISOString() : null, ...(logRaw && RETEST_S ? retestStat(logRaw, RETEST_S) : {}), note: 'finished 15m shorts since the start, net R, every setup (also those without a free slot)' },
    excludedFromLearning: excludedKinds,
    rules: { mode: rulesLive ? 'new (live)' : (envOn.LONG.size || envOn.SHORT.size) ? 'per-timeframe env (live)' : 'old (live)', fromEnv: { LONG: [...envOn.LONG], SHORT: [...envOn.SHORT] }, paperRules, liveRules: NR, shadowPass: shadowOn }, rulesShadow, rulesShadowNow,
    sent, imageError: lastImageError,
    errors: errors.slice(0, 20), errorCount: errors.length, badData: badData.slice(0, 20), badDataCount: badData.length,
  };
  return res.status(200).json(body); // Dec 23: must be returned: the server ends the reply (and a restart may follow) as soon as the handler is done, before trades and lastdone were finished
}

// One scan at a time per server instance. The settings (&minstop=, &stopatr=, rules, fees...) live in module-level variables
// that every request overwrites, so two overlapping requests on a warm instance could run with each other's settings.
// Keyed requests (cron, manual) wait their turn; anonymous dry=1 requests never queue: they get 429 when a scan is running.
let scanChain = Promise.resolve(), scansActive = 0;
module.exports = async (req, res) => {
  if (require('../lib/viewonly.js').viewOnly(req)) { // Dec 23: a link opened in a browser only shows the report
    const j = res.json.bind(res); res.json = b => j(b && typeof b === 'object' && !Array.isArray(b) ? { viewOnly: 'opened in a browser: nothing sent, traded or saved', ...b } : b);
  }
  const q = req.query || {}, secret = process.env.CRON_SECRET;
  const authed = !!secret && (req.headers.authorization === `Bearer ${secret}` || q.key === secret);
  if (!authed && q.dry === '1' && scansActive > 0) {
    res.setHeader('Retry-After', '30');
    return res.status(429).json({ error: 'busy: another scan is running, retry in a moment' });
  }
  scansActive++;
  const prev = scanChain;
  let release;
  scanChain = new Promise(r => { release = r; });
  try {
    await prev;
    return await handleScan(req, res);
  }
  finally { scansActive--; release(); }
};

module.exports.__test = { tradeR, tradeRs, tradeCost, bookedR, unitOf, evR, tpX, stopX, RETEST4_FROM, setRetest4: (v) => { RETEST4 = v; }, retestCfg, RETEST_FROM, retestStat, entryCard, outcomeCard, renderPng, setNR: (sd, k, v) => { NR[sd][k] = v; }, setRetest: (v) => { RETEST_S = v; }, wideAt, wideCfg, WIDE_FROM, signalAt, retestSignalAt, buildLevels, setWide: (v) => { WIDE_SHORT = v; }, fitCaption, capLen, capVol, noAuto, setVol30: (v) => { VOL30_LIVE = v; }, dayVolAt, vol30Report, isNear50, near50Report, dbStake, setDbStake: (v) => { DB_STAKE = v; }, capAlerts, buildBtcMom, bookedR, setSide: (sd, v) => { SM_SIDE[sd] = v; }, crtAgainst, crtAgReport, CHECKER_LIVE, setNoSmaLong: (v) => { NO_SMA_LONG = v; }, setShortModes: (p, t) => { PULL_SHORT = p; SHORT_TP1_ALL = t; }, ltfLeg, ltfReport, journalFilters, blockedReport, blockedReplay, crtLevels, crtStopLeg, clusterModel, structDepth, banditShadow, setPull: (v) => { PULL_LONG = v; }, setSweep: (v) => { SWEEP_ENTRY = v; }, sweepSignalAt, sweepArm, huntLeg, pullLeg, buildBtcMom, followShadow, buildModels, swingRisk, waitSweepLeg, structCtx, structReport, trailShadow, emaSeries, sweepShadow, sweepReport, simLeg, flipShadow, flipReport, crtAt, crtTags, btcWarnShadow, btcWarnReport, structureAt, trendShadow, tp1ExitShadow, tp1ExitStats, logTp1Exit, patternsAt, patternShadow, change24At, dumpShadow, signalAt, diSignalAt, retestSignalAt, buildHtf, compareRules, scoreList, atr, setRules: (r) => { NR = r; }, getRules: () => NR, rulesOf, shadowStats, forInterval, breakdowns, cardTree, entryCard, outcomeCard, renderPng, analyse, deliver, tradeRs, tradeR, isFinal, buildLearning, buildModel, clusterStats, auc, entryFeatures, logClosedTrades, loadTradeLog, buildReport, setCost: (f, k) => { FEE_PCT = f; R_KEY = k || R_KEY; } };

// Card background artwork (cropped: badges removed, 4-0 and wings kept), 1000px JPEG
const BG_IMG = 'data:image/jpeg;base64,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';
