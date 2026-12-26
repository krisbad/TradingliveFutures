#!/bin/bash
# What did the bot's own log say at the moments 30m shorts were found but not sent? Reads the pm2 log only. A few seconds.
cd "$(dirname "$0")/../.." || exit 1; mkdir -p bt-out
F=$(ls -tr ${LOGS:-/root/.pm2/logs/bot-out*.log} 2>/dev/null)
[ -z "$F" ] && { echo "No pm2 log found"; exit 1; }
cat $F | grep -aE '\[scan\]|\[update\]|\[job\]|JOB RUNNER' | node --no-warnings scripts/vps/log30.js | tee bt-out/log30.txt
