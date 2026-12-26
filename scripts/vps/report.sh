#!/bin/bash
# Test of the VPS report BEFORE it goes live: builds it on this VPS and shows it here only. Nothing is saved or sent. A few seconds.
cd "$(dirname "$0")/../.." || exit 1; export BOT="${BOT:-/opt/bot}"; mkdir -p bt-out
nice -n 19 node --no-warnings --max-old-space-size=120 scripts/vps/report.js
