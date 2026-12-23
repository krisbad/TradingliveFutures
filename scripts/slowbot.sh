#!/bin/bash
# SLOW BOT: the live 15m rules on 1-hour and 4-hour candles, last 560 days (Dec 23). Everything is saved, so a stopped run carries on.
cd "$(dirname "$0")/.." || exit 1; BOT="${1:-/opt/bot}"; mkdir -p bt-cache bt-out
exec 9>bt-out/.lock; flock -n 9 || { echo 'another backtest is running, this one starts when it is done'; flock 9; }
for f in jobs.txt .env node_modules; do [ -e "$BOT/$f" ] && ln -sfn "$BOT/$f" "$f"; done
for f in "$BOT"/bt-cache/*.json; do [ -e "$f" ] && [ ! -e "bt-cache/$(basename "$f")" ] && ln -sfn "$f" bt-cache/; done
one() { local out="bt-out/slowbot-$1.txt" json="bt-out/slowbot-$1.json" t="$2"; shift 2; [ -s "$json" ] && return # saved by an earlier test: use the same trades
  nice -n 19 node --expose-gc --max-old-space-size=320 scripts/backtest.js --linkiv 15m --days 140 --top 40 --ml pool --title "$t" --json "$json" "$@" 2>&1 | tee "$out" | grep -v '^\[scan\]' | grep -E 'downloading|coins, [0-9]+ trades|rror|busy|kept refusing'; }
RULES="stopatr=2.5&minstop=0.9&maxstop=40&htfflat=block&emastack=1&crtpass=1&badpat=1&lretest=0&ltimestop=0&stimestop=0&sstopmove=1" # what scan.js does by itself on 15m only, spelled out for the slower candles
for iv in 1h 4h; do echo "=== $iv candles"; for s in "0 Aug-Dec" "140 Mar-Aug" "280 Oct-Mar" "420 Jun-Oct"; do set -- $s
  one "$iv-$1-a" "$2" --interval $iv --ago $1 --set "$RULES" < /dev/null; one "$iv-$1-b" "$2 coins 41-80" --interval $iv --skip 40 --ago $1 --set "$RULES" < /dev/null; done; done
node scripts/slowbot.js | tee bt-out/slowbot-result.txt
