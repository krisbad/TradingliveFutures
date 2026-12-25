#!/bin/bash
# WILD COIN SHORT WITH 2 USDT AT UP TO 25x, a stop may cost only a part of the balance (Dec 25), plan: CAP-PLAN.md. Uses the trades wildtest.sh saved here, downloads nothing, a minute or two. No orders.
# bash scripts/vps/wildcap.sh          with another balance: bash scripts/vps/wildcap.sh 30
cd "$(dirname "$0")/../.." || exit 1
ls bt-out/wild/m-*.json > /dev/null 2>&1 || { echo "The saved trades are missing. Run wildtest.sh first."; exit 1; }
echo "Counting, a minute or two..."
nice -n 19 node --no-warnings --max-old-space-size=300 scripts/vps/wildcap.js "${1:-15}" | tee bt-out/wildcap.txt
