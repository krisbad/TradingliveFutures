#!/bin/bash
# REINFORCED STAKE AGAINST A FIXED STAKE (Dec 26), see STAKE-PLAN.md. Uses the finished trades of cheaptest.sh and longwait.sh, takes under a minute. Only reads.
cd "$(dirname "$0")/../.." || exit 1; nice -n 19 node --max-old-space-size=380 scripts/vps/staketest.js
