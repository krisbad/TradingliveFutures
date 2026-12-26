#!/bin/bash
# Which 30m shorts were found and which were really SENT to Telegram (Dec 26). Only reads. A few seconds.
cd "$(dirname "$0")/../.." || exit 1; export BOT="${BOT:-/opt/bot}"; mkdir -p bt-out
{ nice -n 19 node --no-warnings --max-old-space-size=200 scripts/vps/alerts30.js; echo; echo "LAST 30m SCANS IN THE BOT'S LOG:"; cat "${PM2_HOME:-$HOME/.pm2}"/logs/bot-*.log 2>/dev/null | grep -a '"iv":"30m"\|\[job\] 30m' | tail -6 | cut -c1-230; } | tee bt-out/alerts30.txt
