#!/bin/bash
# SCALPING ON 1 AND 5 MINUTES, see SCALP-PLAN.md. Runs in the background; the same command again shows how far it is, or the result.
cd "$(dirname "$0")/../.." || exit 1; O=bt-out/scalp; mkdir -p $O
if [ "$1" != run ]; then
  exec 8>$O/.lock; if ! flock -n 8; then echo "Still running:"; tail -n 2 $O/progress.txt; exit; fi
  [ -s $O/result.txt ] && { cat $O/result.txt; exit; }
  flock -u 8; exec 8>&-; nohup setsid bash "$0" run > $O/progress.txt 2>&1 < /dev/null &
  sleep 4; tail -n 2 $O/progress.txt; echo "Started in the background. Paste the same line again later to see the result."; exit
fi
exec 8>$O/.lock; flock -n 8 || exit 0
nice -n 19 node --max-old-space-size=160 scripts/vps/scalp.js || echo "FAILED, send me these lines"
