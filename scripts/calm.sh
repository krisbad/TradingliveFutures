#!/bin/bash
# CALM BASKET (Dec 23): uses the prices saved by the slow tests; downloads them if they are not there.
cd "$(dirname "$0")/.." || exit 1; mkdir -p bt-cache bt-out
exec 9>bt-out/.lock; flock -n 9 || { echo 'another backtest is running, this one starts when it is done'; flock 9; }
[ -s bt-cache/slow/meta.json ] && [ -e bt-cache/slow/.done ] || { nice -n 19 node --max-old-space-size=300 scripts/slowdata.js && touch bt-cache/slow/.done; } || exit 1
nice -n 19 node --max-old-space-size=320 scripts/calm.js | tee bt-out/calm-result.txt
