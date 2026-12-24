#!/bin/bash
# WILD COIN SHORT ON A SMALL ACCOUNT (Dec 24), plan: scripts/crowd/wild/PLAN19.md. Uses the trades wildtest.sh saved here, downloads nothing, a minute or two. No orders.
# bash scripts/vps/wildsmall.sh          with another balance: bash scripts/vps/wildsmall.sh 30
cd "$(dirname "$0")/../.." || exit 1
ls bt-out/wild/m-*.json > /dev/null 2>&1 || { echo "The saved trades are missing. Run wildtest.sh first."; exit 1; }
echo "Counting, a minute or two..."
nice -n 19 node --no-warnings --max-old-space-size=300 scripts/vps/wildsmall.js "${1:-12}" | tee bt-out/wildsmall.txt
