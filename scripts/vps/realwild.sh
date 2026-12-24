#!/bin/bash
# REAL WILD COIN SHORT TRADES next to the backtest (Dec 24), see REAL-PLAN.md. Only reads: no orders, no messages. A few seconds, longer with many trades.
# bash scripts/vps/realwild.sh
cd "$(dirname "$0")/../.." || exit 1; export BOT="${BOT:-/opt/bot}"; mkdir -p bt-out
nice -n 19 node --no-warnings --max-old-space-size=200 scripts/vps/realwild.js | tee bt-out/realwild.txt
