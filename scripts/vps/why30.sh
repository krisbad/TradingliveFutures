#!/bin/bash
# Why were the 30m shorts of Dec 21-24 not sent? Runs the bot's own 30m scan again as it stood right after each candle closed, with this server's
# settings and trade history. Nothing is sent, traded or saved. About a minute.
cd "$(dirname "$0")/../.." || exit 1; export BOT="${BOT:-/opt/bot}"; mkdir -p bt-out
nice -n 19 node --no-warnings --max-old-space-size=400 scripts/vps/why30.js | tee bt-out/why30.txt
