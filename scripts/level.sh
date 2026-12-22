#!/bin/bash
# VOLUME LEVEL on four data sets. Reuses the replays saved by near50.sh, so it is quick if those are there.
cd "$(dirname "$0")/.." || exit 1; BOT="${1:-/opt/bot}"; mkdir -p bt-cache bt-out
exec 9>bt-out/.lock; flock -n 9 || { echo 'another backtest is running, this one starts when it is done'; flock 9; }
for f in jobs.txt .env node_modules; do [ -e "$BOT/$f" ] && ln -sfn "$BOT/$f" "$f"; done
for f in "$BOT"/bt-cache/*.json; do [ -e "$f" ] && [ ! -e "bt-cache/$(basename "$f")" ] && ln -sfn "$f" bt-cache/; done
one() { local out="bt-out/pool-$1.txt" json="bt-out/pool-$1.json" t="$2"; shift 2; [ -s "$json" ] && return # saved by an earlier test: use the same trades
  nice -n 19 node --expose-gc --max-old-space-size=320 scripts/backtest.js --interval 15m --days 80 --top 40 --ml pool --title "$t" --json "$json" "$@" 2>&1 | tee "$out" | grep -v '^\[scan\]' | grep -E 'downloading|coins, [0-9]+ trades|rror|busy|kept refusing'; }
one 1 "Oct-Dec"
one 2 "Jul-Oct" --ago 80
one 3 "Oct-Dec coins 41-80" --skip 40
one 4 "Jul-Oct coins 41-80" --skip 40 --ago 80
for i in 1 2 3 4; do [ -s "bt-out/pool-$i.json" ] || echo "set $i did not finish: $(tail -n 1 "bt-out/pool-$i.txt")"; done
echo; node scripts/pause.js level bt-out/pool-[1-4].json | tee bt-out/level-result.txt
