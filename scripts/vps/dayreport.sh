#!/bin/bash
# YOUR DAY: shows the daily message for yesterday and sends it to Telegram once. Only reads from Binance: no orders, changes nothing in the live bot.
# bash scripts/vps/dayreport.sh         = yesterday          bash scripts/vps/dayreport.sh today = today so far
cd "$(dirname "$0")/../.." || exit 1; export BOT="${BOT:-/opt/bot}"
nice -n 19 node --no-warnings --max-old-space-size=200 scripts/dayreport.js "${1:-yesterday}" send
