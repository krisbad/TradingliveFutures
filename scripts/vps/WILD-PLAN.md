WILD COIN SHORT ON THE OWNER'S VPS (Dec 24), written before the code and before any result. Can it replace the live 15m shorts?
Rule: exactly the paper test, with the code that is live on the VPS (`pick` of lib/wildshort.js, `plan` and `follow` of lib/crowdshort.js, `atr` of lib/bigcandle.js). Nothing tuned.
Data: Binance's public archive, downloaded by the VPS itself, coins removed from Binance included. The 40 biggest coins are worked out again EVERY DAY as the live bot does (my earlier test did it once a month), crowd ratio 15 minutes before the entry as live. 0.14% costs, real funding.
Dates: Jan 2022 - Nov 2026 (seen before by the rule) and two pieces it never saw: Dec 2021 and Dec 2026 (few trades, shown only).
PASS = all of:
 1. Jan 2022 - Nov 2026 plus after costs, weekly t of 2 or more, plus in at least 4 of 5 years.
 2. Still plus with double costs.
 3. Beats 95% of 200 random choices among the wild coins at the same moments.
 4. Last 560 days: more R and a smaller worst fall than the live rules in the owner's own VPS test of Dec 24 (retests 4 ATR: -41R, fall 49R).
NOT PASSED = any of them missing. A pass does not mean proven: the rule was made on these years. It means: worth a small live test, asked first.
Checks: every trade also counted in plain dollars by separate code; entry prices of 30 trades compared with Binance's live server.
