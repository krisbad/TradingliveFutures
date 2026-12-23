#!/bin/bash
# UNSEEN: 240 older days, never used before (Dec 23). The first run downloads them; everything is saved, so a stopped run carries on.
cd "$(dirname "$0")/.." || exit 1; BOT="${1:-/opt/bot}"; mkdir -p bt-cache bt-out
exec 9>bt-out/.lock; flock -n 9 || { echo 'another backtest is running, this one starts when it is done'; flock 9; }
for f in jobs.txt .env node_modules; do [ -e "$BOT/$f" ] && ln -sfn "$BOT/$f" "$f"; done
for f in "$BOT"/bt-cache/*.json; do [ -e "$f" ] && [ ! -e "bt-cache/$(basename "$f")" ] && ln -sfn "$f" bt-cache/; done
one() { local out="bt-out/data-$1.txt" json="bt-out/data-$1.json" t="$2"; shift 2; [ -s "$json" ] && return # saved by an earlier test: use the same trades
  nice -n 19 node --expose-gc --max-old-space-size=320 scripts/backtest.js --interval 15m --days 80 --top 40 --ml pool --title "$t" --json "$json" "$@" 2>&1 | tee "$out" | grep -v '^\[scan\]' | grep -E 'downloading|coins, [0-9]+ trades|rror|busy|kept refusing'; }
sets() { local x="$1"; shift # six sets of 80 days: 9-10, 11-12 and 13-14 are the same days for coins 1-40 and 41-80
  one "9$x" "Nov-Feb" --ago 320 "$@"; one "10$x" "Nov-Feb coins 41-80" --skip 40 --ago 320 "$@"
  one "11$x" "Aug-Nov" --ago 400 "$@"; one "12$x" "Aug-Nov coins 41-80" --skip 40 --ago 400 "$@"
  one "13$x" "Jun-Aug" --ago 480 "$@"; one "14$x" "Jun-Aug coins 41-80" --skip 40 --ago 480 "$@"; }
echo "=== 1 of 2: 3-hour time stop on longs"; sets ""; echo "=== 2 of 2: no time stop on longs"; sets "-ts0" --set "ltimestop=0"
node scripts/unseen.js unseen | tee bt-out/unseen-result.txt
