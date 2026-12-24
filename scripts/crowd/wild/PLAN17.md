# Round 17: can Big Candle be traded for real, next to Wild Coin Short? (written before the run)
Same rule, coins and 3 places as round 16, only crypto, real 15m candles and funding, Jan 2022 - Nov 2026. Wild Coin Short from the VPS wild test data (+142R). One trade per coin across both.
The dates are hindsight (Big Candle was the best of 1,108 versions). This only shows whether real fills would kill it.
- A. BAD CONDITIONS, Big Candle alone and as half stake next to Wild with the SAME bad conditions: entry 15 | 30 min late; entry 0.1% worse; stops 0.3% | 1% worse; targets passed by 0.1%; double costs; all bad together (15 min, 0.1%, 0.3%, targets).
  PASS: with all bad together Big Candle alone is above 0R, and Wild + Big half has a higher weekly t than Wild alone and more R.
- B. ONE EXIT for accounts too small for thirds: all at TP2 (the live code's choice, not picked here). PASS: above 0R and at least 75% of the thirds.
- C. Balance needed so that 9 of 10 trades reach the $5 minimum at 0.5% risk.
- D. The live code (lib/biglive.js + lib/livetrade.js) over the same candles: every trade equal to the backtest.
