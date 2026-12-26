ROUND 132 (Dec 26), written before the run. THE LEARNING PAUSE ON 15m SHORTS: does it help, and should a coin be judged by its shorts only?
The live bot pauses a coin when its last 30 trades (8 or more, in 3 or more 4-hour windows, buys and sells together) average under -0.25R and stay under zero one error up, and a side when its last 300 (30 or more, 6 windows) do. NO backtest so far had this rule in it.
Data: every setup of the real bot code, 15 stretches of 80 days, Mar 2023 - Nov 2026, coins 1-80, crypto only. Shorts in real money with funding (live exits), longs in the old counting. History = trades finished before the setup and at most 90 days old, as in the live trade log.
VERSIONS (6): no pause | LIVE (coin by both sides + side) | coin by shorts only + side | side only | coin by shorts only | coin by both sides.
ACCOUNT: exact live limits, average of 21 runs. PICK on 2023-24 (most R in the account, LIVE left out).
PASS (change the live rule to the pick) = on 2025-26 (1) more R in the account than LIVE and than no pause (if the pick is not "no pause"); (2) setups where the pick and LIVE differ: gain by week t of 2 or more; (3) better than LIVE in at least 5 of 7 stretches; (4) worst fall no more than 5R deeper.
ALSO SHOWN: average of paused and not paused setups; versions without longs on all other data (2022, coins 81-120, 2020-22).
Limits known beforehand: coins under $30M and the 30m trades are not in this history; longs before Dec 22 rules are not separated.
Checks: pause decisions by separate plain code, 500 setups.
