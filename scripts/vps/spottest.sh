#!/bin/bash
# SHORT AFTER A SPOT LISTING on Binance's archive (Dec 24), see SPOT-PLAN.md. No orders, no messages. About a minute or two.
# bash scripts/vps/spottest.sh        start / look        bash scripts/vps/spottest.sh again   = everything once more
cd "$(dirname "$0")/../.." || exit 1; O=bt-out/spot-vps; mkdir -p $O
if [ "$1" != run ]; then
  exec 8>$O/.lock; if ! flock -n 8; then echo "Still running:"; tail -n 2 $O/progress.txt; exit; fi
  [ "$1" = again ] && rm -f $O/result.txt $O/c-*.json
  [ -s $O/result.txt ] && { cat $O/result.txt; exit; }
  flock -u 8; exec 8>&-; nohup setsid bash "$0" run > $O/progress.txt 2>&1 < /dev/null &
  sleep 3; tail -n 2 $O/progress.txt; echo "Started in the background. Run the same command again in 2 minutes to see the result."; exit
fi
exec 8>$O/.lock; flock -n 8 || exit 0
N="nice -n 19 node --no-warnings --max-old-space-size=${MB:-300} scripts/vps/spottest.js"; ok=0
for try in 1 2 3; do $N get && { ok=1; break; }; echo "a download failed, trying again in a minute"; sleep 60; done
[ $ok = 1 ] && $N report > $O/result.tmp && mv $O/result.tmp $O/result.txt && echo "DONE" || echo "FAILED, send me these lines"
