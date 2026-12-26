ROUND 129 (Dec 26), written before any 30m run. THE 30m SHORTS ON THE REAL BOT CODE (never tested over years before).
Data: Binance futures archive, 15 stretches of 80 days, Mar 2023 - Nov 2026, coins 1-40 and 41-80 of each stretch, crypto only (notcoin.txt left out). 30m candles made from the 15m ones, 4h from the same. Live code of main (api/scan.js), results in real money, 0.14% costs, real funding.
LIVE = 30m rules as the bot runs them (code defaults, no short after a 4h CRT sweep, stop 2 ATR, 60/40, time stop 12 candles = 6 h).
VERSIONS, one change each: no time stop | stop 2.5 | 3 | 4 ATR (floor and cap grow with it) | stop 3 and no time stop | retest shorts too | retest, stop 3, no time stop | only the retests of that | CRT stop move | 4 h rest off | volume 0.5x | bad pattern veto | ADX 25 | 0% at TP1.
ACCOUNT: at most 4 open, one trade per coin a day, over $30M a day.
PICK on coins 1-40, 2023-24 (most R in the account). PASS = (1) better than live in the account on coins 1-40 2025-26 and on coins 41-80; (2) better in at least 60% of those unseen stretches; (3) average trade over all unseen setups above zero with t of 2 or more; (4) still above zero with double costs.
ALSO SHOWN, no choice from it: live itself; the best version next to the 15m shorts in one account.
Checks: 200 trades of the pick in plain dollars from the 15m candles by separate code; no future data (cut-off run).
CORRECTION before any result was seen: the owner's 30m scan (Dec 26, 09:22) shows volume 0.5x is LIVE on 30m, so the version "volume 0.5x" is the baseline (LIVE). The other versions still carry 0.8x; a pick is run again with 0.5x before anything is offered.
SECOND CORRECTION (Dec 26, 09:33, owner's VPS): the VPS itself runs 30m with volume 0.8x and window 29 (the 0.5x came from the link opened on the old Vercel copy). So the baseline is "live" (0.8x) again, as first written; the 9 parts seen by then had both rows in them.
