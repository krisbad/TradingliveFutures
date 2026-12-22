#!/bin/bash
# Slow and popular methods (Dec 23). First run downloads prices since 2021 (resumes when stopped), later runs reuse them.
cd "$(dirname "$0")/.." || exit 1; mkdir -p bt-cache bt-out
exec 9>bt-out/.lock; flock -n 9 || { echo 'another backtest is running, this one starts when it is done'; flock 9; }
[ -s bt-cache/slow/meta.json ] && [ -e bt-cache/slow/.done ] || { nice -n 19 node --max-old-space-size=300 scripts/slowdata.js && touch bt-cache/slow/.done; } || exit 1
nice -n 19 node --max-old-space-size=320 scripts/slow.js crowded | tee bt-out/crowded-result.txt
