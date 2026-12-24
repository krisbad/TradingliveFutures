BIG CANDLE ON THE OWNER'S VPS (Dec 24), written before the code and before any result. Is it good enough to run next to Wild Coin Short?
Rule: exactly the paper test, with the code that is live on the VPS (`signal`, `plan`, `follow` of lib/bigcandle.js, `places` of lib/crowdlong.js). Nothing tuned. At most 3 open, fewest longs first, one trade per coin in 24 h, as the live version.
Data: Binance's public archive, downloaded by the VPS itself, removed coins included, only crypto. The 40 biggest coins of every day and the Wild Coin Short trades come from the Wild test on the same VPS (made again if they are missing). 0.14% costs, real funding (a buy pays positive funding).
Dates: Jan 2022 - Nov 2026, all seen before by this rule (it was the best of 1,108 versions on 2023-24). Shown only: Dec 2021 and Dec 2026 (few trades).
PASS on normal fills = all of:
 1. Jan 2022 - Nov 2026 plus after costs, weekly t of 2 or more, plus in at least 4 of 5 years.
 2. Still plus with double costs.
 3. Beats 95% of 200 random buys among the coins with few longs at the same moments.
 4. Wild Coin Short + Big Candle at half stake: higher weekly t than Wild alone in 2022-24 AND in 2025-26, and no deeper worst fall.
PASS on bad fills = still plus when everything is worse at once: in 15 minutes late, entry 0.1% worse, stops 0.3% worse, targets must be passed by 0.1%. I already know this failed in my own test (-3R), so expect a NO here.
Both = ready for a small live test. Only the first = wait for real fills of Wild Coin Short and for the paper test. First missing = no live version.
Checks: every trade counted a second time in plain dollars by separate code; 30 entry prices compared with Binance's live server.
