#!/bin/bash
# Market mood test on the three data sets. Reuses the replays saved by near50.sh, so it is quick if those are there.
cd "$(dirname "$0")/.." || exit 1; BOT="${1:-/opt/bot}"; mkdir -p bt-cache bt-out
for f in jobs.txt .env node_modules; do [ -e "$BOT/$f" ] && ln -sfn "$BOT/$f" "$f"; done
for f in "$BOT"/bt-cache/*.json; do [ -e "$f" ] && [ ! -e "bt-cache/$(basename "$f")" ] && ln -sfn "$f" bt-cache/; done
one() { local out="bt-out/regime-$1.txt" json="bt-out/regime-$1.json" t="$2"; shift 2; rm -f "$json"
  nice -n 19 node --expose-gc --max-old-space-size=320 scripts/backtest.js --interval 15m --days 80 --top 40 --ml regime --title "$t" --json "$json" "$@" 2>&1 | tee "$out" | grep -v '^\[scan\]' | grep -E 'downloading|coins, [0-9]+ trades|rror|busy|kept refusing'; }
one 1 "1. SAME DAYS (most earlier tests)"
one 2 "2. EARLIER DAYS" --ago 80
one 3 "3. OTHER COINS" --skip 40
echo; echo "======== MARKET MOOD (send this) ========"
for i in 1 2 3; do grep -A40 "^$i\. " "bt-out/regime-$i.txt" || echo "$i. did not finish: $(tail -n 1 "bt-out/regime-$i.txt")"; done
echo; node scripts/regime.js bt-out/regime-1.json bt-out/regime-2.json bt-out/regime-3.json
