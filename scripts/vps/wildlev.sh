#!/bin/bash
# WILD COIN SHORT WITH 2 USDT AT 25x (Dec 24), plan: LEV-PLAN.md. Uses the trades wildtest.sh saved here, downloads nothing, a minute or two. No orders.
# bash scripts/vps/wildlev.sh          with another balance: bash scripts/vps/wildlev.sh 30
cd "$(dirname "$0")/../.." || exit 1
ls bt-out/wild/m-*.json > /dev/null 2>&1 || { echo "The saved trades are missing. Run wildtest.sh first."; exit 1; }
echo "Counting, a minute or two..."
nice -n 19 node --no-warnings --max-old-space-size=300 scripts/vps/wildlev.js "${1:-15}" | tee bt-out/wildlev.txt
