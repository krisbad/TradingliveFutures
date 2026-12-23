#!/bin/bash
# BLOCKERS on eight data sets. Reuses the replays saved by near50.sh, so it is quick if those are there.
cd "$(dirname "$0")/.." || exit 1; BOT="${1:-/opt/bot}"; mkdir -p bt-cache bt-out
exec 9>bt-out/.lock; flock -n 9 || { echo 'another backtest is running, this one starts when it is done'; flock 9; }
for f in jobs.txt .env node_modules; do [ -e "$BOT/$f" ] && ln -sfn "$BOT/$f" "$f"; done
for f in "$BOT"/bt-cache/*.json; do [ -e "$f" ] && [ ! -e "bt-cache/$(basename "$f")" ] && ln -sfn "$f" bt-cache/; done
one() { local out="bt-out/data-$1.txt" json="bt-out/data-$1.json" t="$2"; shift 2; [ -s "$json" ] && return # saved by an earlier test: use the same trades
  nice -n 19 node --expose-gc --max-old-space-size=320 scripts/backtest.js --interval 15m --days 80 --top 40 --ml pool --title "$t" --json "$json" "$@" 2>&1 | tee "$out" | grep -v '^\[scan\]' | grep -E 'downloading|coins, [0-9]+ trades|rror|busy|kept refusing'; }
one 1 "Oct-Dec"
one 2 "Jul-Oct" --ago 80
one 3 "Oct-Dec coins 41-80" --skip 40
one 4 "Jul-Oct coins 41-80" --skip 40 --ago 80
one 5 "Apr-Jul" --ago 160
one 6 "Apr-Jul coins 41-80" --skip 40 --ago 160
one 7 "Feb-Apr" --ago 240
one 8 "Feb-Apr coins 41-80" --skip 40 --ago 240
# one live filter off at a time; saved per set, so a stopped run carries on
n=0; while IFS='|' read -r key set <&3; do n=$((n+1)); echo "=== filter $n of 12: $key off"
  off() { local f="$1"; shift; one "$f-$key" "$@" --set "ltimestop=0&$set" < /dev/null; }
  off 1 "Oct-Dec"; off 2 "Jul-Oct" --ago 80; off 3 "Oct-Dec coins 41-80" --skip 40; off 4 "Jul-Oct coins 41-80" --skip 40 --ago 80
  off 5 "Apr-Jul" --ago 160; off 6 "Apr-Jul coins 41-80" --skip 40 --ago 160; off 7 "Feb-Apr" --ago 240; off 8 "Feb-Apr coins 41-80" --skip 40 --ago 240
done 3< <(node scripts/blockers.js list)
node scripts/blockers.js blockers | tee bt-out/blockers-result.txt
