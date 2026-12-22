#!/bin/bash
# Runs the volume gate + double bottom test from this separate copy, using the live bot's saved candles and scan link (read only for the live bot).
cd "$(dirname "$0")/.." || exit 1; BOT="${1:-/opt/bot}"
for f in jobs.txt .env node_modules; do [ -e "$BOT/$f" ] && ln -sfn "$BOT/$f" "$f"; done
mkdir -p bt-cache; for f in "$BOT"/bt-cache/*.json; do [ -e "$f" ] && ln -sfn "$f" bt-cache/; done
exec nice -n 19 node --expose-gc --max-old-space-size=320 scripts/backtest.js --interval 15m --days 80 --top 40 --ml "${2:-gate}"
