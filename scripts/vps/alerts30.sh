#!/bin/bash
# Which 30m shorts were found and which were really SENT to Telegram (Dec 26). Only reads. A few seconds.
cd "$(dirname "$0")/../.." || exit 1; export BOT="${BOT:-/opt/bot}"; mkdir -p bt-out
{ nice -n 19 node --no-warnings --max-old-space-size=200 scripts/vps/alerts30.js; echo; echo "30m SCANS IN THE BOT'S LOG THAT FOUND OR SENT SOMETHING:"; cat "${PM2_HOME:-$HOME/.pm2}"/logs/bot-*.log 2>/dev/null | grep -a '"iv":"30m"' | tee /tmp/a30.txt | grep -av '"signals":0,"sent":0' | tail -15 | cut -c1-330; echo "30m scans in the log: $(wc -l < /tmp/a30.txt)"; rm -f /tmp/a30.txt; } | tee bt-out/alerts30.txt
