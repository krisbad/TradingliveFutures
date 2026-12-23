#!/bin/bash
# strong filter on the saved trades of the live bot (Dec 23). Needs bt-out/data-N-ts0.json (longsexit.sh) and bt-cache/slow (trend.sh).
cd "$(dirname "$0")/.." || exit 1
exec 9>bt-out/.lock; flock -n 9 || { echo 'another backtest is running, this one starts when it is done'; flock 9; }
nice -n 19 node --max-old-space-size=320 scripts/filter.js strong | tee bt-out/filter-strong-result.txt
