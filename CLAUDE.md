# Project memory (read first)

Binance USDT-M futures signal bot. It sends Telegram alerts (bot "DOLLARPRINTER"), has a chart app (index.html), auto-trades on the owner's Binance account and moves stops on the server.
This file is the shared memory for Claude sessions. Update it when something important changes: what runs where, what is live, and what was tested.

## Where things run (as of Dec 22, 2026)
- **VPS (HostKey, from Dec 21)** runs `server.js`. It serves every `api/*.js` handler on one Node server under pm2 and loads `.env` next to it.
  - `jobs.txt` on the VPS replaces cron-job.org (see `jobs.example.txt`):
    - `every` (every minute): `/api/scan?interval=15m&only=results`, the checker for stop moves, results, price alerts and BTC lock.
    - `0,15,30,45`: the 15m main scan, `top=150&window=5`.
    - `0,30`: the 30m main scan, `top=150`.
  - Auto-update: the VPS pulls GitHub `main` every 5 min (fast-forward only) and restarts. **Pushing to main = deploying live.** `AUTO_UPDATE=0` turns it off.
  - The VPS also pings `tradinglive-md.onrender.com/health` every 10 min to keep that free Render server awake.
- **Netlify** serves index.html and forwards `/api/*` to the VPS (`_redirects`). Public domain: `empiremainafx.co.ke`.
- **Vercel** project "tradingfutureslive" (Hobby, 4 h Active CPU a month) was the old host and still deploys from main. Runtime logs are kept 1 h.
- **Upstash Redis** holds everything shared, so all hosts see the same state:
  - trade log `tlz`/`tlh`;
  - saved scan-link settings `liveq:<iv>`;
  - last scan for the app `scanlast:<iv>`;
  - stats `bs:<iv>`;
  - sessions `sess:*`.
- `scripts/`: offline tools that place no trades and write nothing to Redis.
  - `backtest.js`: 80-day replay of scan.js; tunes on the first 2/3 and tests on the last 1/3; `--try`, `--exits`, `--side`, `--ml`.
  - `ml.js`, `sessions.js`.
  - `alphas.js` (`--ml alphas`, Dec 22): 25 of the "101 Formulaic Alphas" one by one (side and stop size taken out, luck-corrected), then as extra inputs to the transfer-learning trees in 4 purged walk-forward tests, plus exact SHAP. Checks: 0 false winners in 10 sets of random prices, finds a planted signal, no future data. **VPS result Dec 22 (15m, 80 days, 40 coins): 0 of 25 formulas passed; model FAIL (take all 600 tr +177.5R, model +166.2R, better in 1 of 4 tests).** SHAP: `short` leads by far (+0.162R); btcVol high = worse, trend and rising ADX = better in every test. Don't add any of the formulas. **30m, same test: 0 of 25 passed, model FAIL** (take all 600 tr +18.9R, model -7.2R); by two weeks -37.1, +5.3, +0.3, +50.5R, so the 30m gain comes from the last two weeks only.
  - `vol.js` (`--ml vol`, Dec 22): 2-hour volatility forecast (HAR regression, walk-forward) against the current ATR; 4 skip rules and a 1.4x wider stop per side, 14 tries luck-corrected. Checks: 0 false passes in 8 random sets, finds planted effects, no future data. **VPS result Dec 22 (15m, 80 days, 40 coins): nothing passed.** Judged days, no rule: longs 355 tr +15.7R, shorts 446 tr +176.0R. Skipping before a wild or quiet spell cuts winning shorts (+0.41 to +0.62R/tr). Wider stop on every short -11.5R. Only lead: longs when BTC is about to be wild, 52 tr -4.5R, negative in all 3 periods but too few, and not bad on all setups.
  - `factor.js` (`--ml factor`, Dec 22): beta and link to BTC per coin (5 days of 1-hour moves), 4 skip rules per side, 8 tries luck-corrected. Checks: recovers known betas, 0 false passes in 8 random sets, finds a planted effect, no future data. **VPS result Dec 22 (15m): beta is steady (0.79 between 5-day blocks, average 1.21), but all 8 skip rules cut winners.** Shorts whose move was only BTC: 206 tr +120.7R of the shorts' +252.1R (550 tr); longs 400 tr +7.0R. Keep the BTC-follower rule off.
  - `portfolio.js` (`--ml portfolio`, Dec 22): replays the live-rule trades with the limits of that day (2 per side, one trade per coin per day) and 9 other limits. All other backtest totals ignore these limits, so they OVERSTATE what the account can make. Checks: hand-made cases, 3 false passes in 1,350 zero-edge tries. **VPS result Dec 22 (15m, 80 days, 40 coins):**
    - Live limit (2 per side): 368 tr **+31.4R**, worst fall 17.9R, most open 4. Every trade together made +254.1R, so the limit leaves out +222.7R.
    - No limit: 916 tr +244.6R, fall 20.1R, up to 21 open. The only PASS (beyond luck).
    - 4 per side +61.1R / fall 16.1R; 6 per side +94.4R / 19.2R; BTC weight of 4 average coins per side +71.0R / fall 12.1R, 9 open. More R in all 3 periods, but could be luck.
    - Pause a side after 2 losses in a row: no gain, idea dropped. **Owner chose the BTC weight limit LIVE on Dec 22 (see below).**
  - `report.js` (`--ml report`, Dec 22): the live-rule trades with the live limits (BTC weight 4.8 and 6 per side) at 5% and 3% risk: weeks, losing runs, time under water, and 4,000 random versions of the next 80 days (whole weeks redrawn, also with half the edge). **VPS result Dec 22:** 544 tr +70.4R (longs +9.2, shorts +61.2), 8 of 11 weeks up, 11 losses in a row, worst fall 12.1R. With half the edge: 5% = 98% chance to lose half on the way, 3% = 43%. The bandit stake is not in these numbers.
  - `pairs.js` (`--ml pairs`, Dec 22): pairs trading as a separate strategy, candles only (no replay). Engle-Granger on 27 past days, 10 best pairs traded in the next 13-day block, 4 walk-forward tests, 3 entry levels luck-corrected, random pairs as the benchmark. Checks: 0 false passes in 25 random sets, finds planted pairs, no future data. **VPS result Dec 22: FAIL**, 79 trades, -0.97% each, negative in all 4 tests, no better than random pairs. Dropped. Live would need new code to open and close both legs together.
  - `gate.js` (`--ml gate`, Dec 22, only on branch `backtest-volume-double`): volume gate and double-bottom stake. **VPS result Dec 22 (15m, 80 days, 40 coins), with the live limits:** 0.8x 454 tr +75.8R (fall 13.6R), 0.5x 577 tr +79.5R (13.8R), 0.3x 642 tr +66.5R (13.2R), off 645 tr +63.0R (15.3R). The differences are small enough to be luck. Every short: 0.8x +128.0R, 0.5x +201.9R, 0.3x +227.3R (0.3x beats 0.8x beyond luck); the longs 0.3x adds lose (261 tr -9.1R). **Shorts 0.3x + longs 0.8x (`--ml split`):** +69.7R, 9.8R less than 0.5x both, worse in all 3 periods. Dropped. Double-bottom longs 44 tr +2.0R vs other longs 315 tr -9.0R; the 1.5x stake adds +1.0R, could be luck.
  - `longs.js`, `near50.js` + `near50.sh` (same branch, Dec 22): where the 15m longs lose. Exits are not the problem (no other exit beat the live ones). One leak: longs under 1.5 ATR above SMA50. **VPS results, 0.5x gate, live limits:**
    - Top 40, Oct 3 - Dec 22: near longs 112 tr -26.5R; account +79.5R, with the skip +89.3R.
    - Top 40, Jul 15 - Oct 3 (unseen): near longs 130 tr +11.9R; account **-15.4R, worst fall 36.7R** (longs +19.1R, so shorts about -34.5R), with the skip -24.9R.
    - 40 other coins, Oct 3 - Dec 22 (unseen): near longs 116 tr -17.2R; account +11.9R, worst fall 26.2R, with the skip +29.3R.
    - So the skip is PAPER only (`near50Long` in the 15m scan JSON, also split by Extreme Fear), and **the live rules' profit is not steady: they lost money in Jul-Oct.** Test new ideas on all three sets.
  - `regime.sh`, `limits.sh`, `shorts.sh`, `safer.sh`, `coins.sh` (same branch, Dec 22; three or four data sets: top 40 / coins 41-80, each Oct-Dec and Jul-Oct). **VPS results, live limits:**
    - Live rules: top 40 Oct-Dec +85.4R (fall 14R), Jul-Oct -19.1R (37R); coins 41-80 Oct-Dec +14.1R (26R), Jul-Oct -56.0R (65R).
    - MARKET MOOD (BTC against its 7-day average, pause a losing side): not steady, dropped. SHORTS BREAKDOWN: no leak and no better exit; in Jul-Oct every kind of short lost a little.
    - SAFER MIX: day stop at -2R +46.6R in total against +24.4R live, smaller falls on every set. Owner stopped it once, then switched it on after FRESH DAYS: **LIVE since Dec 22, 23:00 Nairobi (see Changes).** Half the BTC weight +27.8R, smaller falls.
    - COIN PICK (80 coins together): only coins over $30M a day: Oct-Dec +28.4 -> +59.0R, Jul-Oct -24.9 -> -21.1R, smaller falls, a third fewer trades. PROMISING, but random data also gave that verdict 1 time in 6, so it is **PAPER only (owner, Dec 22): `vol30` in the 15m scan JSON, `dv` in the trade log.**
  - `pause.sh`, `level.sh`, `fees.sh`, `fresh.sh` (same branch, Dec 22). **VPS results, 80 coins in one account, live limits (Oct-Dec | Jul-Oct):** live +28.4R | -24.9R.
    - SHORT PAUSE (3-12 h after -2R or -3R): none beats 95% of random pauses, dropped. VOLUME LEVEL: $30M beats only 76% of random coin picks, NOT PROVEN; $10M +60.5R | -1.3R but picked from 7 levels, checked again in FRESH DAYS.
    - FEE CHECK: before costs +103.8R | +86.1R, costs take 75.4R | 111.0R (about 0.09R a trade). Take-profits as limits +36.4R | -14.1R (live now). Limit entry +37.5R | -26.3R: not steady, the 7% of trades it misses made +0.51R each.
    - FRESH DAYS (Apr-Jul, unseen until then): live -15.2R (longs -39.3, shorts +24.1). **All 240 days, 80 coins: 2,950 tr -11.7R (-0.004R a trade): no edge shown.** Longs lost in all 3 stretches (-53.7, -8.6, -39.3R), shorts +82.1, -16.3, +24.1R. On the fresh days: day stop +25.7R better, only over $30M +38.3R (beats 88% of random picks), over $10M +9.6R (43%), skip longs near SMA50 +12.3R. No time of day pays in all three.
    - **LONGS FIX and COMBO (Dec 22, 80 coins, 4 stretches of 80 days: Oct-Dec | Jul-Oct | Apr-Jul | Feb-Apr, the last one unseen; limit TPs and -2R day stop on):**
      - live +49.5 | -8.2 | +17.9 | -41.4 = +17.9R over 3,122 tr, worst fall 46R.
      - Every stretch together: longs 1,789 tr -0.053R (lose, just beyond luck), shorts 1,333 tr +0.085R (could be luck).
      - only over $30M: +70.5 | -7.5 | +46.5 | -20.6 = +88.9R, fall 37R, beats 98% of random picks: PASS (one of 5 rules tried, still minus on Feb-Apr). **LIVE for auto-trades since Dec 22, 23:55 Nairobi (see Changes).**
      - no longs +71.5R; longs at half stake +43.4R; no longs + over $30M +109.1R (fall 22R, could be luck). Skip longs near SMA50 FAILED (-2.4R, beats 9% of random): don't turn it on.
    - **LONGS EXIT (all coins):** no time stop on longs +26.6R against +17.9R, deeper falls, could be luck: keep 3 h. About half the longs end on the time stop (about -0.2R each). No group of longs (hour, volume, speed, stop size, SMA50) earns in all 4 stretches; longs over $30M about -0.02R a trade. More long filters are unlikely to help; the choice is half stake or none.
    - **LONGS EXIT and DAY STOP again with the $30M floor on:** longs 3 h (live) +88.9R; 6 h +110.3R; no time stop +152.6R (better in all 4 stretches, falls 12/34/15/40R against 13/24/17/37R), could be luck: about 25R of the 64R gain is in the SHORTS, only from which trades got a slot, and every long without limits is mixed (-24.6 | +47.7 | +50.6 | -85.2 against -6.5 | -5.7 | +14.6 | -49.0). Live since Dec 23 by the owner's choice (see Changes). Day stop: nothing (none, -3R, -4R) beats -2R.
    - **STOP SIZE (over $30M):** skipping tight stops: 1% +92.0R, 1.25% +83.8R, 1.5% +52.0R, 2% +24.1R against +88.9R. Dropped.
    - **RISK (over $30M, 320 days, $100 start; end, worst fall, chance to lose half on the way):** today 5% $726 / 93% / 100%, 3% $590 / 78% / 99%, 2% $398 / 63% / 76%, 1% $220 / 38% / 10%. Longs at half stake 1% $222 / 25% / 3%. No longs 5% $4908 / 83% / 100%, 2% $689 / 46% / 38%, 1% $279 / 25% / 1%. The bandit stake (about 1.3x) comes on top.
    - **SLOW METHODS (Dec 23, `slowdata.js`, `slow.js`, same branch):** TREND (breakouts, daily and 4h), STRONG-WEAK (weekly basket), CROWDED (extreme funding, crashes), BOTS (funding collection, grid, martingale), from 2022, coins as they ranked then, delisted ones included. Random markets: a false PASS in 1 of 24 sets for TREND, 0 for the others; 'PROMISING' appears in about 1 of 3, so it means little.
      - **STRONG-WEAK, VPS result Dec 23 (2022 | 23 | 24 | 25 | 26, 259 weeks, 164 delisted coins included, % on the money at 1x):** strongest of 1 week -7 | +13 | +33 | +130 | +35 = +203%, fall 66%; 2 weeks -25 | +2 | +4 | +119 | +119 = +219%, fall 67%; 4 weeks -3 | -17 | +45 | +168 | +126 = +319%, fall 70%. All three beat 100% of random baskets and the opposite (buy the weakest) loses with every look-back, but none is beyond luck (PROMISING at best). Best lead so far. Needs about $50 at 1x (10 positions of $5), so not for a $13 account.
      - **TREND, same run, no PASS:** 4h 5 days both sides in the account -2 | +46 | +26 | -6 | +45R, fall 41R, 1% risk $100 -> $222 (fall 34%); 4h 20 days longs only -39 | +128 | +37 | +14 | +16R, fall 57R, $339 (44%). Both only PROMISING.
      - **CROWDED, VPS result Dec 23 (3 days, 2 daily ATR stop), no PASS:** short on funding over 0.15% a day -30.6R (603 tr), over 0.3% -10.0R; long on funding under -0.15% +41.4R (1,359 tr, not steady), under -0.3% +33.5R (840 tr, +0.04R, PROMISING, 1% risk $100 -> $134); long after a 15% crash -1.0R; **short after a 25% jump -86.6R (345 tr, -0.25R, every year down)**: fits STRONG-WEAK.
      - **BOTS, same run:** funding collection BTC 1.7-6.0% a year before costs. Grid -3% to -11% in an average month, every year, 35% of months won. Martingale: 9,376 deals won, 30 of 50 accounts wiped out. All dropped.
    - **STRONG FILTER and JUMP FILTER (Dec 23, `filter.js`, same branch; live rules +122.1R, 320 days): nothing worth a closer look, dropped.** Shorts earn in total in every strength quarter of the week (+64.7, +139.3, +83.8, +44.0R, weakest to strongest). The bot almost never shorts a coin that jumped 10%+ the day before (3 of 2,000+ shorts), so that rule changes nothing. No longs after a +10% day: +114.0R, worse.
    - **BLOCKERS and SLOTS (Dec 23, `blockers.js`, same branch, 320 days, live rules +122.1R):** each of 12 live filters switched off alone: **no filter is proven to block winners.** Account without it: 1h trend +162.4, flat 1h (longs) +141.2, 4 h rest +137.2, bad patterns +132.0, BTC bounce/green +126.8, EMA stack +122.8, no 4h CRT shorts +117.0, BTC volatility +114.6, ADX +113.5, rally rule +112.3, no retest longs +107.9, volume 0.5x +78.0R. The higher ones come from which trades got a slot (blocked trades about 0R each).
      - SLOTS (live +128.7R there, fall 29R): shorts 7.2/9 +179.6; shorts 9.6/12 +211.2; shorts no limit +320.0 (29 open, 75% fall at 2.5%); both 7.2/9 +182.6; **longs 2.4/3 + shorts 7.2/9 +172.9, better in all 4 stretches, same fall**; coin twice a day +120.6; tighter 3.6/4 +95.3R. No PASS, and "could be luck" shows in 9 of 12 random sets.
    - **RECHECK on 240 UNSEEN days (Dec 23, `unseen.js`, same branch; Jun 2025 - Feb 2026, 80 of today's coins, data sets 9-14): THE BOT TODAY LOST in all 3 stretches.** Nov-Feb | Aug-Nov | Jun-Aug: -14.8 | -17.3 | -13.2 = **-45.2R, 1,202 tr (-0.038R a trade), worst fall 44R.** So the +122.1R on Feb-Dec 2026, where its rules were chosen, did not carry over: no edge shown. Against it, same days: 1h trend off -35.6R, flat 1h off -29.0R, 4 h rest off -54.4R, longs 2.4/3 + shorts 7.2/9 (the SLOTS paper test) -40.4R with a much deeper fall (79R), shorts 7.2/9 -44.3R, shorts 9.6/12 -52.9R. No version made money; switch none of them on. UNSEEN (last night's choices one by one) ran too, result not seen yet.
    - **CRT sweeps as an entry (Dec 22, `sweep.js`): 4h CRT and daily CRT, 8 improvements, 2 exits, both sides: nothing works, none even promising.** 4h longs -0.21R a trade. Don't auto-trade them.
    - **ASIAN and MIDDAY range sweeps, same test (Dec 22): nothing works.** Asian shorts 8,543 tr -0.114R, longs 9,626 tr -0.185R. Midday shorts (the live paper alerts) +212 | -407 | -19 | -464R = 7,229 tr -0.094R: Oct-Dec, where the idea came from, was the only good stretch. Midday longs -0.278R. Least bad: midday shorts after a poke over 1 ATR, 1,270 tr -0.019R. Keep paper only.
  - `real.js`: real account vs plan, read only. **Result Dec 23, last 14 days:** 111 closed trades -11.27 USDT; 24 matched to a bot alert -1.15 (15 won), 87 without an alert -10.12 (43 won). Entries 0.002% off the alert, fees 0.098% a trade (backtests assume 0.14%), 4 alerts missed. The journal had only 30 alerts, the oldest match is Dec 20, so part of the 87 may be older bot trades. Since Dec 23 it also prints WHO TRADED: opened in the Binance app or through the API key, from Binance's own order label. **WHO TRADED, Dec 23 12:13 (110 trades, -7.17 USDT):** none opened in the Binance app; 3 have no label (+0.64). Matched to an alert 25 tr -1.39 (longs +0.43, shorts -1.82). API key, no alert, since the journal began (Dec 20 20:29) 13 tr +0.46. API key before the journal, bot or trade buttons unknown, 69 tr -6.88 (longs +0.38, shorts -7.25). One trade, ASTER short Dec 15 ($170 size, 10.7 h), lost 5.04; the other 109 together -2.13. Earlier wording that the 87 were hand trades is not supported.

## Working rules
- Develop on the session branch, then push the branch, then `git push origin HEAD:main`. Before pushing main, always run:
  `git fetch origin main && (git merge-base --is-ancestor origin/main HEAD || git merge --no-edit origin/main)`.
  Another Claude session pushes to main in parallel, so expect merge conflicts in `api/scan.js`.
- Check `node -e "require('./api/scan.js')"` before pushing.
- Never print or decrypt CRON_SECRET, Redis tokens, TRADE_KEY_SECRET or Binance keys. The owner's email stays private.
- Live auto-trading is authorized by the owner. Recommend Binance API keys with withdrawals OFF.
- Don't create PRs unless asked.
- **Never switch a removed filter back on without telling the owner first** that it was removed and why (owner's rule, Dec 22). Off by the owner's choice on 15m longs: BTC below SMA50 (`btcsma`). Also off: the 12-candle drop (`ldrop`), switched off again by the owner on Dec 22 at 16:56. Flat HTF and no-retest-longs are ON for 15m longs (owner, Dec 22).
- Every new rule starts as a paper ("shadow") test. Trust it only past ~100 trades in the bucket you're judging (blocked, kept, with or without). Read the R figures as gross or net exactly as each note in the JSON says.
- From this container, fapi.binance.com is geo-blocked. Use `data-api.binance.vision` (spot) with `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt`.

## Live strategy (15m and 30m)
- **Triggers:** SMA20 cross, DI cross and RETEST (break and retest, with a pattern stop).
  - 30m (from Dec 21): no SMA-cross longs (retest longs instead). "Against HTF trend" no longer blocks 30m longs. Swing stop and CRT stop move are off on 30m.
  - **30m longs are not sent (seen Dec 23, 13:31):** three separate blocks, `PAPER_IVS` default `30m:LONG`, `SIDES_30M=SHORT` in the VPS `.env`, and the learning pause (last 300 trades -74.7R). They are only tracked. 30m is never auto-traded (`AUTO_TRADE_IV` = 15m).
- **Pattern stop:** never tighter than `PSTOP_MIN_ATR` = the timeframe's STOP_ATR (2.5 ATR on 15m), Dec 19. Cards say "widened to 2.5x ATR". `&pstopmin=0` restores the old tight stop.
  - Backtest (longs): the old tight stop −0.058R; 2.5 ATR +0.053R.
- **Long filters:**
  - trend and structure: SMA50, 1h HTF, ADX/DI direction, EMA20/50/200 stack;
  - volume: code default ≥0.8×, but the live 15m link in the VPS `jobs.txt` sets it. **Owner chose `volx=0.5` for both sides on Dec 22, 20:31** (was 0.3; he changes `jobs.txt` himself, so check it before assuming). 30m not changed. The volume-spike skip is OFF again since Dec 22 (`VOL_MAX=2` / `&volmax=2` on);
  - 15m only, on since Dec 22: flat 1h trend blocks (`&htfflat=paper` / env `HTF_FLAT_PAPER=LONG` off), no RETEST longs (`lretest` is in the default PAPER_RULES on 15m, so it beats `lretest=1` in the live link; `&lretest=2` forces retests on, env `PAPER_RULES=lbreak,lmm` turns them back on);
  - BTC volatility gate;
  - EV gate: paper by default since Dec 20 (`EV_GATE=1` on).
- **Short filters:**
  - rally rule: ON (switched off and back on Dec 22 after the 80-day backtest; `RALLY_SHORT=0` / `&rally=0` off);
  - BTC bounce and BTC green-candle blocks;
  - structure rule: paper by default since Dec 20 (`STRUCT_SHORT=1` on);
  - bad-pattern veto (double/triangle/rectangle);
  - NO_CRT4H_SHORT=1 (no shorts after a 4h CRT sweep);
  - EV gate: paper, same as longs.
- **Exits:** longs TP1/TP2/TP3 in thirds. **Shorts since Dec 22: 60% at TP1, the other 40% rides to TP3, stop to entry after TP1** (TP2 = TP3; two orders; replay/log score it as 0.6×1R + 0.4×TP3 or stop). `SHORT_TP1_PCT` / `&stp1pct=`: 100 = all out at TP1, 0 = thirds; model-KEEP gets ¼/¼/½. After TP1 the stop moves to breakeven, then to TP1 after TP2. The CRT guard moves a profit-locked stop past a nearby 1h/4h CRT level (`CRT_GUARD_LOCKED=0` off).
- **Off or paper by default:**
  - small-profit lock (`SMALL_LOCK=1` on, since Dec 22);
  - cluster model: PAPER since Dec 22 (owner). Its group (TAKE/AVOID) is still shown on every alert, marked "(paper)"; all alerts are sent and traded as normal. `CM_LIVE=1` / `&cmlive=1` = live TAKE override past the EV gate;
  - supervised model (walk-forward AUC <0.5);
  - BTC-warning close (default NONE; set by env/link `BTC_WARN_CLOSE` / `&bwclose=`);
  - midday sweep short: **switched OFF by the owner on Dec 23** (13 live paper trades, 0 wins, -14.65R; 320-day test -0.09R a trade). No alerts, no results, no paper tracking (`MID_SWEEP=1` / `&midsweep=1` on). Hand shorts already taken from its alerts keep their targets;
  - long switch `&lsmaflat=1`;
  - short switch `&spull=1` (sell the rally);
  - per-side exits `sstopmove`/`lstopmove`/`stimestop`/`ltimestop`.
- **Stake:** reinforced (bandit) stake 0.5–1.5× per trade kind (about 1.33-1.35× on Dec 22, so a 3% setting really risks ~4%). 15m longs with a double bottom get 1.5× since Dec 22 (owner; nothing is filtered; `&dbstake=0` / env `DB_STAKE=0` off). Trade log then: 64 longs +0.42R vs +0.14R without; recheck past 100.

## Changes by date
- **Dec 19:**
  - Pattern-stop minimum of 2.5 ATR.
  - Checker "light" mode (no shadow work on results-only runs, ~28% less CPU).
  - `[scan]` log line gets `cpuMain`/`msMain`/`bgMs`.
  - `window.showToast` fix in index.html.
  - `NO_CRT4H_SHORT=1` on Vercel.
- **Dec 20:**
  - The app's Live Scanner reads `scanlast:<iv>`, the last scheduled scan's result, instead of rescanning. Its status line says "Bot scan: … HH:MM". It falls back to a real scan when the saved result is over 1.5 candles old; `&fresh=1` forces one.
  - cron-job.org callers get a brief reply ("output too large" fix). The scanner result is saved before that early return.
- **Dec 21:**
  - Moved to the VPS with `jobs.txt` and auto-update.
  - White theme v2/v3.
  - 30m filter cleanup.
  - Backtest script.
  - CRT guard for locked stops.
  - Cluster AVOID skip moved to paper.
  - Long volume-spike skip back on.
  - New off-by-default long and short switches.
- **Dec 22:**
  - Owner: shorts 60% at TP1 + 40% rides to TP3 with stop at entry (first all-out-at-TP1, changed the same day), rally rule off then back on the same day, long volume-spike skip off, cluster model back on as tag + TAKE override, then back to paper the same day (tag still shown). Alert cards show one "all out at TP1" line for shorts. If the VPS link or `.env` sets `rally`/`volmax`/`stp1`/`cmlive`, that wins over these defaults.
  - Trade safety fixes: keep the plan on better fills, honest emergency close, stop-mover outside the scan queue, call timeouts (45 s on the VPS), no trade when day PnL is unreadable.
  - Checker and backup scan now use the saved real settings (`liveq:<iv>`).
  - CRT guard measured from the original stop.
  - Small-profit lock OFF.
  - Per-side exits.
  - `scripts/ml.js` (KNN/boosted trees, funding/premium; backtest only).
  - `scripts/real.js`.
  - Midday sweep short (paper only).
  - **Hand shorts opened from a midday sweep alert get that alert's targets (owner, live):** half at the middle of the 11am-7pm range, half at its low (`matchHand`, `asSig` in `lib/midsweep.js`; `alignToAlert`/`adoptManual` in `lib/stopmove.js`). Opened from one candle before to 4 h after the alert, entry between target and stop; open trades are moved too, their stop is not. `plan.mid` keeps later 15m alerts from moving it again. The paper score still counts everything out at the range low.
  - **Take-profits are LIMIT orders (owner, live, Dec 22 evening; open trades too):** `lib/tplimit.js`. Trades open with market take-profits as before; the every-minute checker (`limitTps`, end of `runStopMover`) swaps each for a reduce-only limit one tick nearer to the entry. Refused = market take-profit put back, tried again after 30 min. `wrap()` shows these limits to all other code as algo orders with id `L:<symbol>:<orderId>` (also for the app, `bxApp` in auth.js). Stops are untouched. Env `TP_LIMIT=0` = no new swaps. Entries stay market orders.
  - **Dec 23, 00:00 Nairobi (owner, live, 15m):** (1) **no time stop on longs** (code default `ltimestop=0`; an old `ltimestop=12` in the 15m link counts as 0 too; env `LONG_TIME_STOP=12` = 3 h again). He was told it could be luck. Trades already open keep their 3 h. (2) **longs at half stake** in auto-trade (`LONG_STAKE` 0.5, on top of the reinforced and double-bottom stake; the day stop counts a half-stake loss as half an R). `&lstake=1` / env `LONG_STAKE=1` = full. (3) **risk 2.5%** (5%, then 3%, then 2.5% at 00:42): written once by the server (`riskOnce` in `lib/autotrade.js`, Redis flag `aut:once:risk-2026-12-23`, only if exactly one account auto-trades), after that the app's setting counts. `riskpaper.js` compares 2.5% live with 1% paper. (4) **Opening trades from the site is removed (owner: "so that I do not place trades on my own"):** Take trade screen (risk, leverage, margin), its Telegram button and "Place setup trade". Don't bring them back without asking. Closing and cancelling stay. Volume gate 0.5 confirmed in `jobs.txt`. **NEW BOT (both together, over $30M, 320 days):** +79.0 | -1.7 | +57.5 | -12.8 = +122.1R, worst fall 28R (before that night +88.9R, 37R): better, could be luck. $100 at 3% -> $1972, worst fall 62%, 87% chance to lose half on the way; 2% $848 / 46% / 39%; 1% $314 / 26% / 1%.
  - **Signals page shows real results (Dec 23, owner asked if it was true):** `lib/realstats.js` reads the journal (posted alerts, last 14 days, R after 0.14% costs), sent by `botstats` as `real`; new "Latest alerts" list. Before, the card always said "0 trades, 0.0R, losing" (it read a count as results), and "Now" / "This scan, by side" were a replay of today's rules, not trades. The replay is still there, folded and labelled as a backtest. `own` and `bsh:*` are gone. The Position size box is removed and the Trade tab is now "Account" (owner). Account page redone (Dec 23): balance from `/fapi/v2/account` (total incl. open profit, free, used, BNB), auto-trade state and risk, links to Positions and History, key form folded once connected; the old Close position button is gone (closing is in Positions).
  - **SLOTS paper test (Dec 23, owner):** `lib/slotspaper.js`: live limits against longs 2.4/3 + shorts 7.2/9 on the same finished 15m setups over $30M since Dec 23 02:00 UTC. `slotsPaper` in the 15m scan JSON, one line in the 15m daily report and on the Signals page. Trades get their BTC weight at entry (`bwt` in the trade log). Judge at 100+ paper trades. Changes nothing live.
  - **STRONG-WEAK weekly paper test (Dec 23, owner):** `lib/strongweak.js`, started by the 15m main scan, first week Mon Dec 28 00:00 UTC. No orders. Redis `sw:cur`, `sw:log`; one Telegram message each Monday 3am Nairobi. Judge after ~20 weeks. Env `STRONG_WEAK=0` = off.
  - **$30M FLOOR (owner, live, 15m auto-trade, 23:55 Nairobi):** coins under $30M a day are alerts only (`VOL30_LIVE`, `noAuto`, `capVol` in scan.js; skip in `placeFor`). Alerts, results, journal and trade log still include them; they only get the slots the big coins leave. Went live before 100 paper trades by the owner's choice. `&vol30=0` / env `VOL30_LIVE=0` = off. `riskpaper.js` leaves them out.
  - **DAY STOP -2R (owner, live, 15m auto-trade):** `dayStop` in `lib/autotrade.js`. No new auto-trades while today's (UTC) closed auto-trades add up to -2R or worse; a later winner can lift it again, as in the backtest. R = result / $ at risk of that trade (Redis `aut:risk:<email>`). Hand trades don't count and aren't blocked; alerts keep coming; waiting limit entries are cancelled. Env `DAY_STOP_R=0` = off. `riskpaper.js` follows it.
  - Fees in BNB (10% off, owner's wish): `scripts/bnbfee.js on` on the VPS switches Binance's setting; needs BNB in the futures wallet. `lib/bnb.js` turns BNB commissions into USDT for the daily loss limit and the history.
  - Fix (STRKUSDT): a hand trade was moved onto the targets of an older alert whose stop was already behind the entry. Such alerts are now ignored.
  - Auto-trade risk can be a % of the balance: `aut:cfg:<email>` holds `riskPct` (or the old `riskUsd`), set in the app under Positions > Bot by tapping the $ to switch to %. Owner chose **5%** (was $1 on a small account), then **2.5%** on Dec 23. The reinforced stake (0.5-1.5x) still multiplies it, and a wider swing stop can lose more than the set risk (size comes from the ATR stop). Telegram cards still show $ for a $1 risk.
  - **Open-trades limit on 15m (owner, live): BTC weight up to 4.8 per side (about 4 average coins) instead of 2 trades per side**, `capAlerts` in scan.js; plus a safety limit of 6 trades per side. No BTC candles = back to 2 per side. Off: `&weightcap=0` / env `WEIGHT_CAP=0`. 30m and 1h keep 2 per side. The backtest gain (+71.0R vs +31.4R) was not beyond luck, so check it after ~100 trades.
  - `lib/riskpaper.js`: PAPER, 3% risk per trade against the live 5% on the same posted 15m alerts since Dec 22 14:00 UTC (growth and worst fall in %, from the journal). Shown on the app's journal page and in the 15m daily report. Changes nothing live.
  - `lib/tg.js`: Telegram sends that can't connect are tried again after 1 s and 3 s (scan cards, auto-trade and stop-mover messages). Only connection failures, so no duplicates. If all 3 fail, `deliver` returns ok=false and the scan carries on.
  - 15m longs after a 4h CRT sweep against them: paper tag + log only (`crtAgainstLong` in the scan JSON, Redis `crtag:15m`). Backtest 311 trades, -40.3R, not beyond luck.

## Paper-test findings to watch (from the 15m scan JSON, Dec 22)
- **BTC-warning close:** trade log, gross R, for trades that got the warning.
  - Longs: hold +0.61R vs close +0.35R (606 trades). Shorts: hold +0.28R vs close +0.13R (90 trades).
  - Holding wins, so keep BTC_WARN_CLOSE at NONE.
- **TP1 exit, trade log:**
  - Longs (1,085 trades): TP1 + re-enter +0.385R vs thirds +0.305R vs all-at-TP1 +0.199R. The recent replay (269 trades) favours thirds (0.172 vs 0.157), so confirm with `backtest.js --exits` before changing.
  - Shorts (136 trades): all-at-TP1 +0.131R vs thirds +0.080R (`&stp1=1` exists).
- **Long volume-spike skip (turned OFF Dec 22 on this):** blocked-only trades 52 at +0.24R vs passed longs +0.145R. It may be skipping winners; recheck at 100.
- **Rally rule (shorts; stays ON, the 80-day backtest outweighs this):** blocked-only trades 27 at +0.21R vs passed shorts +0.10R; recheck at 100. Bad-pattern veto: 9 blocked trades at +0.66R; tiny sample.
- **"BTC below SMA50" (paper long filter):** it would block 23 longs at +0.50R, so don't turn it on.
- **Small-profit lock and early partial:** both worse than the plan (lock trigger +0.21R vs plan +0.40R on 1,083 longs), so off is right.
- **5m entry (ltfShadow):** worse than the live entry on both sides (316 longs -0.1R vs +33.9R, 116 shorts +17.7R vs +21.6R). Its Telegram messages are OFF since Dec 22 (`LTF_ALERTS=1` on).
- **Stop variants (swing/buf):** worse than the current stop in the recent replay.
- **Cluster model:** AVOID trades 15 at +0.80R. Moving the skip to paper was right.
- **Supervised model:** LONG walk-forward AUC 0.37, worse than chance, so it stays off. SHORT is collecting data (152/200).

## 80-day backtest of the removed long filters (VPS, 15m, top 40 coins, Oct 3 - Dec 22; A = first 2/3, B = last 1/3)
Longs only (shorts are the same in every row: A +95.1R, B +26.4R). Owner's decision Dec 22: htfflat + no retest longs ON, btcsma OFF; ldrop was ON until 16:56, then OFF.
- Live: A -99.1R, B +8.2R. `htfflat=block`: A -65.4, B +19.8. `ldrop=1`: A -84.3, B +13.1. These two help in both periods.
- `btcsma=block`: A -70, B -5.7. `lsmaflat=1`: A -94.8, B +3.3. `lretest=0`: A -50, B +5.3. These three make B worse.
- btcsma + htfflat + lretest=0: A -12.7, B +14.1. The same + ldrop: A +1.7, B +14.6.
- B has been looked at in several runs, so it is no longer a clean unseen test.
- Check of the chosen mix (htfflat + ldrop + no retests, btcsma off) on Binance SPOT candles, 40 other coins, same 80 days: longs A -17.2R, B +18.3R (before: A -139.3R, B -18.8R). With btcsma=block too: A -8.1R, B +21.4R.
- Short changes of Dec 22 on the same spot data (shorts only, total A+B): morning settings (thirds, rally rule on) +115.2R; now (60/40, rally off) +98.6R. Rally rule off cost about 11R, 60/40 vs thirds about 6R; all out at TP1 is worst (+51.3R). Last third alone: now +26.8R vs +24.7R before.
- Bug fixed Dec 22: with `stp1pct=100` / `stp1=1` the replay scored a TP1 win as 2R. Ignore older "all out at TP1" backtest rows.
- VPS run on futures data (Dec 22, 40 coins, code f46ce44, link `stimestop=0 sstopmove=0 ltimestop=12 lretest=0`): longs A -7.9R, B +13.6R; shorts A +216.8R, B +31.6R (thirds: A +236.4R, B +32.9R; rally off: A +229.9R, B +31.3R). The big short gain comes from `stimestop=0` (no time stop on shorts).
- `sstopmove=0` in the link means a short's stop does NOT go to entry after TP1. The owner wants it at entry: the link should say `sstopmove=1` (same R on spot data: +211.2R vs +210.0R). Check `jobs.txt` before assuming it was changed.
- Dec 22: result cards, journal and entry cards count split shorts as 60/40 (they still used thirds). Shorts opened by hand: see the next line.
- **Dec 23 (owner, live): shorts opened by hand and taken over are split 60% at TP1, 40% at TP3** like the bot's own (`handSplit` in `lib/stopmove.js`; share from the alert, `lastsig.w1`, else env `SHORT_TP1_PCT`). Lost take-profits of any split short are put back 60/40 too. Not changed: longs (thirds), midday sweep targets (half/half), hand shorts taken over before this.
- **Dec 23 (owner, live): scan links opened in a browser are view-only** (`lib/viewonly.js`, called from `server.js` and `api/scan.js`). Such a request gets `dry=1&like=live`: no alerts, no trades, nothing saved, and settings missing from the link come from the real bot. The JSON starts with `viewOnly`. Before, an old bookmark ran a real scan by its own settings and overwrote `liveq:<iv>`. Browser = `Sec-Fetch-Mode: navigate` or `Accept: text/html`, except cron-job.org. VPS jobs and curl are not affected; `test=1` and `purge=` still work in a browser.
- **Dec 23 (owner, live): the backup scan checks that a scan FINISHED**, not only that it started. `lastfull:<iv>` = start of the last full scan, new `lastdone:<iv>` = start time of the last one that got to its end (at least half the coins read, alerts and auto-trades out). Started for this candle, not finished, over 90 s ago = the every-minute checker scans again, up to 5 min after the close (lock `autofull:<iv>:<close>` is now 2 min). No double alerts or trades: setups are claimed first (`e:` keys). A setup already claimed when the bot was killed is not sent again.
