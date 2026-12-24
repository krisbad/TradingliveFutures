S=/tmp/claude-0/s/494995305818/scratchpad; D=$S/fr/out/$1; cd $D; rm -rf bt-out all.json; cp -r $S/rel2/api $S/rel2/lib $S/rel2/scripts $S/rel2/package.json .; ln -sfn $S/rel2/node_modules node_modules
sed -i "s#return require('crypto').createHash('sha1').update(JSON.stringify(\[IV#if (q \&\& Object.keys(q).length) return 'q_' + new URLSearchParams(q).toString(); return require('crypto').createHash('sha1').update(JSON.stringify([IV#" scripts/backtest.js
python3 - <<'P'
p='api/scan.js';s=open(p).read();a="  if (process.env.BT_TRADES_FILE) {";assert s.count(a)==1
s=s.replace(a,"  if (process.env.BT_TRADES_FILE && process.env.DUMP) require('fs').writeFileSync('all.json', JSON.stringify(ok.flatMap(x => x.trades).filter(t => t.side === 'SHORT').map(t => ({ sym: t.sym, k: t.kind || 'SMA', t: t.closeTime, en: t.entry, r0: t.entry - t.tp1, st: t.stop, s0: t.crtStop && t.crtStop.from || t.stop, a: t.atr, ref: t.ref, lv: Object.values(t.crtLv || {}).flat(), e: t.events.length ? t.events[t.events.length - 1].time : 0, dv: t.dv, z: t.sizeR || 0, rk: t.risk }))));\n"+a)
a="    side, entry, risk, atr: a, ...(X > 1 ? { wst: X } : {}), ...(kind ? { kind } : {}), ...(kind === 'RETEST'";assert s.count(a)==1,s.count(a);s=s.replace(a,a.replace('side, entry','ref: stopRef, side, entry',1));open(p,'w').write(s)
P
B="node --max-old-space-size=1900 scripts/backtest.js --interval 15m --days 80 --top 40"
DUMP=1 $B --link "volx=0.5&stimestop=0&sstopmove=1&nocrt4h=1&wshort=1&rwide=0" --try "cooldown=0&sretest=1" > log.txt 2>&1
$B --link "volx=0.5&stimestop=0&sstopmove=1&nocrt4h=1&wshort=1" --try "sretest=1&rwide=0|sretest=1&rwide=1" >> log.txt 2>&1; rm -rf api lib scripts; echo $1 $(ls -la all.json | awk '{print $5}') $(ls bt-out/.runs)
