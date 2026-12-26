#!/bin/bash
# WHY WERE 30m SHORTS NOT SENT, last question (Dec 26): was the bot's own trade history different then? Compares the pause record it saved every 6 hours with the trade log of today. Only reads, a few seconds.
cd "$(dirname "$0")/../.." || exit 1; node --max-old-space-size=300 scripts/vps/log30b.js
