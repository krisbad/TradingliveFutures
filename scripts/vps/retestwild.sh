#!/bin/bash
# ONLY THE WILDEST RETEST SHORTS (Dec 24), see RETEST-PLAN.md. Uses what truemoney.sh saved on this server, downloads nothing, about a minute. No orders, no messages.
# bash scripts/vps/retestwild.sh
cd "$(dirname "$0")/../.." || exit 1; ls bt-out/truemoney/set-*.json > /dev/null 2>&1 || { echo "The saved trades are missing. Run truemoney.sh first."; exit 1; }
nice -n 19 node --no-warnings --max-old-space-size=${MB:-400} scripts/vps/retestwild.js | tee bt-out/retestwild.txt
