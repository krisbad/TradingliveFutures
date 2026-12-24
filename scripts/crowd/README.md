New 15m methods and AGAINST THE CROWD (Dec 23). Backtest only, no keys, no orders. Copy this folder outside the repo (it writes about 500 MB), or run it here and delete `fut/` and `m15/` after.
1. `node ../swdata.js fut` then `mkdir m15`, `for p in 0 1 2 3; do node dl15.js $p 4 & done; wait`, `node rank.js`
2. `node hunt.js 0 4` .. `3 4`, `node base.js`, `node look2.js 2023,2024` = single-coin signals
3. `node xs.js 2023,2024` = coins against each other. `node crowd2.js a|b|c` = attempts to break AGAINST THE CROWD. `node mix.js` = together with STRONG-WEAK, weekly
For 2022: change the first month in dl15.js, END in lib15.js and A/Z in crowd2.js.
4. Complete 15m trades with stops and targets (after step 1): `node ideas.js -1 0`, then `node ideas.js 0 4` .. `3 4`, `node idlook.js 2023,2024`, `node idgap.js 2023,2024 2025`, `node idfin.js`. Outside the repo set SCAN=/path/to/api/scan.js
5. 15m timing for AGAINST THE CROWD (needs crowdrank.json from `ideas.js -1 0`): `node timing.js 2023,2024 10`
6. Second daily method: `node d2f.js 0 4` .. `3 4`, then `node d2.js 2023,2024 10`
7. Round 2: `node d3f.js 0 4` .. `3 4`, `node d3.js 2023,2024 10`, `node alt.js 2023,2024`, `node upv.js 2023,2024,2025 10` = attempts to break the UP-VOLUME method
8. `node slowtag.js 2023,2024` = 15m entries only where the slow methods agree (after steps 4 and 7). `node mkt.js 2023,2024` = the 40 coins as one basket on 15m events
9. New coins, first 30 days (needs `fut/` from step 1): `mkdir newc`, `node newdl.js 0 4` .. `3 4`, `node newc.js 2023,2024`
10. The three slow methods as one account: `node trio.js a|b|c` (needs d3-*.json and rank.json here for 2023-26, and the same in `y22/m15/` for 2022)
11. Daily closes only: `node dclose.js 2021,2022,2023` (needs fut/), with `ONE=1` for trades of 1 day; `node trio.js d` = slow rankings held 24 h
12. Trades of 1 to 24 hours with stop and TP1-3: `for p in 0 1 2 3; do node day24.js $p 4 & done; wait`, then `node day24r.js 2023,2024` (needs crowdrank.json and d3-*.json)
13. The 24-hour model: `for p in 0 1 2 3; do node day24m.js $p 4 & done; wait` (here and in `y22/`), then `python3 day24m.py train 2025 short 1.5` (one year, side and stop per run, 4 at once), `python3 day24m.py eval 2025 x`. The 2023-24 forecasts came from one file, `ml-pred-2024.npz`, made by an earlier version of `train` with the same settings (all quarters of both years in one run). Needs lightgbm.
14. When to trade at all: `python3 when.py` (all market conditions, with the bot-like trades of `ideas.js`), `python3 when2.py` (shorts when the whole crowd is long, as an account). Both use the files of steps 4 (`ideas.js`) and 13.
15. Two clues together, 1 to 24 hours: `python3 pairs24.py` (all pairs), `python3 pairacc.py` and `python3 pairchk.py` (the pair rules as an account, checks), `python3 crowdwild.py` (short the wild coins the crowd is long on). Run them inside this folder, after step 13.
16. The wild-coin short on coins 41-120 by volume (`mid/`, rule fixed first in `mid/PLAN.md`): copy the folder next to `day24m.js` and `fut/`, `mkdir m15`, link `fut` into it, `for p in 0 1 2 3; do node dl15.js $p 4 & done`, `node gen.js 0 4` .. `3 4`, `python3 run.py 40 80`, `python3 run.py 80 120`
17. The wild-coin rule as a skip rule for the 15m bot's longs: `python3 botskip.py` (after steps 4 and 13, here and in `y22/`)
18. 15m shorts only, out within 24 h: `DIR=. node shorts15.js 0 4` .. `3 4` (also `DIR=y22`), `mkdir sh15`, `python3 shsearch.py`, `python3 shacct.py`; fresh coins: `DIR=mid node shorts15.js 0 12` .. `11 12`, then `python3 fresh.py` in `mid/` (after step 16)
19. Real bot code on the archive (`realbot/`): `node mkbt.js <month index> rb/<index>/bt-cache` (47 = Nov 2026, every third month down to 5), `bash go.sh <index>` in `rb/` (copies api, lib and scripts of a clean checkout next to it and runs `backtest.js`), then `python3 sum.py`. `wide-short.patch` = the wide stop for 15m shorts, not live; `go2.sh`, `sum2.py` = its other versions. `va.js`, `va.py` = the same on the copy
