#!/bin/bash
# ASIAN on eight data sets. Reuses the replays saved by near50.sh, so it is quick if those are there.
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
NAME=asian; TITLE=ASIAN; KINDS=asian,midday
sweep() { node --max-old-space-size=320 scripts/sweep.js collect "$KINDS" "bt-out/$NAME-$1.json" "bt-cache/15m-80d-top40$2.json" || echo "set $1 did not finish"; }
rm -f bt-out/$NAME-[1-8].json
sweep 1 ""; sweep 2 "-skip40"; sweep 3 "-ago80"; sweep 4 "-skip40-ago80"; sweep 5 "-ago160"; sweep 6 "-skip40-ago160"; sweep 7 "-ago240"; sweep 8 "-skip40-ago240"
echo; node scripts/sweep.js "$TITLE" "$KINDS" bt-out/$NAME-{1,2,3,4,5,6,7,8}.json | tee "bt-out/$NAME-result.txt"
