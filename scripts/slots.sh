#!/bin/bash
# SLOTS: other limits on open trades, on the saved trades of the live bot (Dec 23).
cd "$(dirname "$0")/.." || exit 1
exec 9>bt-out/.lock; flock -n 9 || { echo 'another backtest is running, this one starts when it is done'; flock 9; }
nice -n 19 node --max-old-space-size=320 scripts/blockers.js slots | tee bt-out/slots-result.txt
