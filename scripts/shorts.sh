#!/bin/bash
# SHORTS BREAKDOWN on the three data sets. Reuses the replays saved by near50.sh, so it is quick if those are there.
cd "$(dirname "$0")/.." || exit 1; BOT="${1:-/opt/bot}"; mkdir -p bt-cache bt-out
exec 9>bt-out/.lock; flock -n 9 || { echo 'another backtest is running, this one starts when it is done'; flock 9; }
for f in jobs.txt .env node_modules; do [ -e "$BOT/$f" ] && ln -sfn "$BOT/$f" "$f"; done
for f in "$BOT"/bt-cache/*.json; do [ -e "$f" ] && [ ! -e "bt-cache/$(basename "$f")" ] && ln -sfn "$f" bt-cache/; done
one() { local out="bt-out/shorts-$1.txt" json="bt-out/shorts-$1.json" t="$2"; shift 2; rm -f "$json"
  nice -n 19 node --expose-gc --max-old-space-size=320 scripts/backtest.js --interval 15m --days 80 --top 40 --ml shorts --title "$t" --json "$json" "$@" 2>&1 | tee "$out" | grep -v '^\[scan\]' | grep -E 'downloading|coins, [0-9]+ trades|rror|busy|kept refusing'; }
one 1 "Oct-Dec"
one 2 "Jul-Oct" --ago 80
one 3 "other coins" --skip 40
for i in 1 2 3; do [ -s "bt-out/shorts-$i.json" ] || echo "set $i did not finish: $(tail -n 1 "bt-out/shorts-$i.txt")"; done
echo; node scripts/shorts.js shorts bt-out/shorts-1.json bt-out/shorts-2.json bt-out/shorts-3.json | tee bt-out/shorts-result.txt
