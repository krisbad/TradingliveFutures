#!/bin/bash
# BIG CANDLE on Binance's archive (Dec 24), see BIG-PLAN.md. Runs in the background; the same command again shows how far it is, or the result. No orders, no messages.
# bash scripts/vps/bigtest.sh        start / look        bash scripts/vps/bigtest.sh again   = everything once more
cd "$(dirname "$0")/../.." || exit 1; export BOT="${BOT:-/opt/bot}"; O=bt-out/big-vps; mkdir -p $O
if [ "$1" != run ]; then
  exec 8>$O/.lock; if ! flock -n 8; then echo "Still running:"; tail -n 2 $O/progress.txt; exit; fi
  [ "$1" = again ] && rm -f $O/result.txt $O/m-*.json
  [ -s $O/result.txt ] && { cat $O/result.txt; exit; }
  flock -u 8; exec 8>&-; nohup setsid bash "$0" run > $O/progress.txt 2>&1 < /dev/null &
  sleep 3; tail -n 2 $O/progress.txt; echo "Started in the background. Run the same command again later to see the result."; exit
fi
exec 8>$O/.lock; flock -n 8 || exit 0
N="nice -n 19 node --no-warnings --max-old-space-size=${MB:-400} scripts/vps/bigtest.js"
mkdir -p bt-out/wild; W="${N/bigtest/wildtest}" # the list of the day and the Wild trades: does nothing when the Wild test already ran here
ok=0; for try in 1 2 3; do $W days && $W months && $N months && { ok=1; break; }; echo "a download failed, trying again in a minute"; sleep 60; done
[ $ok = 1 ] && $N report > $O/result.tmp && mv $O/result.tmp $O/result.txt && echo "DONE" || echo "FAILED, send me these lines"
