CHECKER FOR THE REAL WILD COIN SHORT TRADES (Dec 24), marks written before the first real trade.
For every finished real trade: the same trade by the backtest's rules (entry = open of the 15m candle at the 4-hour mark, stop 3 hourly ATR from closed hourly candles, live code `follow`, 0.14% costs, real funding)
next to what Binance really filled (own count from the account's fills and fees, compared with the bot's own log). A trade too small to split: everything at TP2 with a fixed stop, on both sides.
Reads only: GET calls to Binance, read commands to Redis. Uses the live code in /opt/bot.
IT TRADES AS PLANNED, judged from 20 finished trades on, all five:
1. entry on average at most 0.10% worse than the test price
2. stops filled on average at most 0.30% worse than their price
3. fees at most 0.14% of the position, in and out together
4. at least 80% end the same way as in the test
5. result on average at most 0.05R a trade under the test
A pass says that real trading works as tested. It does NOT say that there is an edge: 20 to 30 trades can't show that (average expected +0.03 to +0.04R, one trade swings about 1R; that needs several hundred).
