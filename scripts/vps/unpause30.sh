#!/bin/bash
# UNPAUSE 30m (owner, Dec 26): adds learn=0 to the 30m job in jobs.txt, so the learning pause (a whole side, or single coins) no longer holds back 30m alerts.
# Nothing else changes: 15m keeps its pause, 30m longs stay tracked only (PAPER_IVS), all entry filters and the limit of 2 per side stay, 30m is still never auto-traded.
# bash unpause30.sh = on, bash unpause30.sh undo = the pause works again. The links (they hold a key) are never printed.
BOT="${BOT:-/opt/bot}"; F="$BOT/jobs.txt"; [ -f "$F" ] || { echo "NOT DONE: $F not found"; exit 1; }
N=$(mktemp "$F.XXXXXX") || exit 1
if ! MODE="${1:-on}" node - "$F" "$N" <<'JS'
const fs=require('fs'),[,,F,N]=process.argv,undo=process.env.MODE==='undo';let n=0,ch=0;
const out=fs.readFileSync(F,'utf8').split('\n').map(l=>{
  const m=l.match(/^(\s*[^#\s]\S*\s+)([^\s#]+)(.*)$/);if(!m)return l;let u;try{u=new URL(m[2],'http://localhost');}catch(e){return l;}
  if(!/\/api\/scan$/.test(u.pathname)||u.searchParams.get('interval')!=='30m'||u.searchParams.get('only'))return l;n++;
  const i=m[2].indexOf('?'),p=m[2].slice(i+1).split('&').filter(x=>!/^learn=/.test(x));if(!undo)p.push('learn=0');
  const r=m[1]+m[2].slice(0,i+1)+p.join('&')+m[3];if(r!==l)ch++;return r;});
if(n!==1){console.log('NOT DONE: '+n+' 30m scan jobs found, 1 expected. Nothing was changed.');process.exit(1);}
fs.writeFileSync(N,out.join('\n'));console.log(ch?(undo?'30m job changed: the learning pause works again':'30m job changed: learning pause OFF for 30m'):'Already set, nothing to change');process.exit(ch?0:3);
JS
then R=$?; rm -f "$N"; exit 0; fi
cp -p "$F" "$F.before-unpause30" && chmod --reference="$F" "$N" && chown --reference="$F" "$N" 2>/dev/null; mv "$N" "$F" || { echo "NOT DONE: could not save"; exit 1; }
echo "Lines in jobs.txt that changed: $(diff "$F.before-unpause30" "$F" | grep -c '^>') (1 expected)"
[ -n "$NORESTART" ] && exit 0
while :; do M=$(( 10#$(date +%M) % 15 )); [ $M -ge 5 ] && [ $M -le 13 ] && break; echo "waiting a few minutes so no scan is cut off..."; sleep 30; done
pm2 restart bot >/dev/null 2>&1 && echo "Bot restarted. DONE. First scan with it: next full or half hour." || echo "Saved, but the restart failed. Run: pm2 restart bot"
