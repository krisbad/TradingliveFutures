#!/bin/bash
# The near-SMA50 long skip on three data sets. Finished parts are kept, so running it again carries on.
cd "$(dirname "$0")/.." || exit 1; BOT="${1:-/opt/bot}"; mkdir -p bt-cache bt-out
for f in jobs.txt .env node_modules; do [ -e "$BOT/$f" ] && ln -sfn "$BOT/$f" "$f"; done
for f in "$BOT"/bt-cache/*.json; do [ -e "$f" ] && [ ! -e "bt-cache/$(basename "$f")" ] && ln -sfn "$f" bt-cache/; done
one() { local out="bt-out/near50-$1.txt" t="$2"; shift 2
  nice -n 19 node --expose-gc --max-old-space-size=320 scripts/backtest.js --interval 15m --days 80 --top 40 --ml near50 --title "$t" "$@" 2>&1 | tee "$out" | grep -v '^\[scan\]' | grep -E 'downloading|coins, [0-9]+ trades|rror|busy|kept refusing'; }
one 1 "1. SAME DAYS (leak was found here)"
one 2 "2. EARLIER DAYS (unseen)" --ago 80
one 3 "3. OTHER COINS (unseen)" --skip 40
echo; echo "======== NEAR SMA50 (send this) ========"
for i in 1 2 3; do grep -A40 "^$i\. " "bt-out/near50-$i.txt" || echo "$i. did not finish: $(tail -n 1 "bt-out/near50-$i.txt")"; done
