#!/bin/bash
# TRUE MONEY (Dec 24): 15m shorts with stops counted by the real position size. Runs in the background; the same command again shows how far it is, or the result.
# bash scripts/vps/truemoney.sh          start / look      bash scripts/vps/truemoney.sh again   = run once more from the saved candles
cd "$(dirname "$0")/../.." || exit 1; BOT="${BOT:-/opt/bot}"; O=bt-out/truemoney; mkdir -p bt-cache $O
if [ "$1" != run ]; then
  exec 8>$O/.lock; if ! flock -n 8; then echo "Still running:"; tail -n 3 $O/progress.txt; exit; fi
  [ "$1" = again ] && rm -f $O/result.txt $O/set-*.json
  [ -s $O/result.txt ] && { cat $O/result.txt; exit; }
  flock -u 8; exec 8>&-; nohup setsid bash "$0" run > $O/progress.txt 2>&1 < /dev/null &
  sleep 3; tail -n 3 $O/progress.txt; echo "Started in the background. Run the same command again later to see the result."; exit
fi
exec 8>$O/.lock; flock -n 8 || exit 0
[ -e "$BOT/node_modules" ] && ln -sfn "$BOT/node_modules" node_modules
for d in "$BOT" /opt/bt; do for f in "$d"/bt-cache/15m-80d-top40*.json; do [ -e "$f" ] && [ ! -e "bt-cache/$(basename "$f")" ] && ln -sfn "$f" bt-cache/; done; done
export BOT; n=0; for ago in ${AGOS:-0 80 160 240 320 400 480}; do for skip in 0 40; do n=$((n+1)); [ -s "$O/set-$ago-$skip.json" ] && continue
  echo "set $n of 14: $ago days ago, coins $((skip+1))-$((skip+40))"; nice -n 19 node --expose-gc --max-old-space-size=${MB:-380} scripts/vps/truemoney.js set $ago $skip 2>&1 | grep -v '^\[scan\]' ; done; done
nice -n 19 node --max-old-space-size=380 scripts/vps/truemoney.js report > $O/result.tmp && mv $O/result.tmp $O/result.txt && echo "DONE" || echo "FAILED, send me these lines"
