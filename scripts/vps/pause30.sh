#!/bin/bash
# Were the 30m shorts of Dec 21-24 stopped by the learning pause? Replays those moments with only the trades that had finished by then, by the code of today and of
# Dec 22, and shows what the bot saved about its pauses. Nothing is sent, traded or saved. About a minute.
cd "$(dirname "$0")/../.." || exit 1; export BOT="${BOT:-/opt/bot}" ASOF=1; mkdir -p bt-out
nice -n 19 node --no-warnings --max-old-space-size=400 scripts/vps/pause30.js 2>&1 | grep -v '^Settings' | tee bt-out/pause30.txt
O="$PWD/bt-out/old-1222"; rm -rf "$O"; mkdir -p "$O"
if git -C "$BOT" archive f38091f api lib 2>/dev/null | tar x -C "$O" 2>/dev/null && [ -f "$O/api/scan.js" ]; then ln -sfn "$BOT/node_modules" "$O/node_modules"; [ -f "$BOT/.env" ] && ln -sfn "$BOT/.env" "$O/.env"
  echo; echo "THE SAME WITH THE CODE OF DEC 22:"; ASOF=1 QUIET=1 BOT="$O" nice -n 19 node --no-warnings --max-old-space-size=400 scripts/vps/pause30.js 2>&1 | grep -v '^Settings' | grep -E 'SENDS|known then|error' | tee -a bt-out/pause30.txt; fi; rm -rf "$O"
