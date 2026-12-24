ROUND 13 (Dec 24), written before any result. HOW FAR DO THE STOPS OF WILD COIN SHORT REALLY SLIP?
Round 12: stops filled 0.3% worse +117R, 1% worse +59R. Here the slip is measured, not assumed.
- Trades: the account of round 12 (1,901 trades). From all that ended on a stop (first stop or moved stop) 400 drawn at random (seed 13), plus the 20 with the biggest 15m jump over the stop, reported apart and not mixed into the average.
- Data: Binance public archive, futures aggTrades (every trade) of that coin and day. Trigger = first trade at or over the stop inside the 15m candle where the test stopped. Fill = average price of the market BUYS (they pay the ask) in the first second starting 0.3 s after the trigger; also starting 1 s and 5 s after. No buy in that second = the next buy.
- Slip = fill against the price the test used, in %. Cost of order size is not in it: positions here are $5 to a few hundred dollars.
- Then every stop in the account gets a slip drawn from the measured ones (200 runs, 0.3 s and 5 s).
PASS: average slip at 0.3 s under 0.30%, and the account with drawn slips is plus with weekly t of 2 or more in the middle run, plus in 95% of the runs.
Extra, no mark: slip by year, by stop distance, worst cases; 5 s late with double costs.
Second count: 40 of the files worked out again by separate code (Python).
