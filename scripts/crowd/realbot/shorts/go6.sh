S=/tmp/claude-0/s/494995305818/scratchpad; O=$S/flt2/$1; D=$S/flt/x-$1; rm -rf $D; mkdir -p $D/bt-out/.runs $D/bt-cache; cd $D; cp -r $S/rel2/api $S/rel2/lib $S/rel2/scripts $S/rel2/package.json .; ln -sfn $S/rel2/node_modules node_modules; ln -sfn $(readlink -f $O/bt-cache/15m-80d-top40.json) bt-cache/15m-80d-top40.json
cp $(ls $O/bt-out/.runs/*.json | grep -v q_) bt-out/.runs/base.json
sed -i "s#return require('crypto').createHash('sha1').update(JSON.stringify(\[IV#return (q \&\& Object.keys(q).length) ? 'q_all' : 'base'; return require('crypto').createHash('sha1').update(JSON.stringify([IV#" scripts/backtest.js
python3 - <<'P'
p='api/scan.js';s=open(p).read();a="  if (process.env.BT_TRADES_FILE) {";assert s.count(a)==1
s=s.replace(a,"  if (process.env.BT_TRADES_FILE) require('fs').writeFileSync('all.json', JSON.stringify(ok.flatMap(x => x.trades).filter(t => t.side === 'SHORT').map(t => ({ sym: t.sym, k: t.kind || 'SMA', t: t.closeTime, en: t.entry, r0: t.entry - t.tp1, st: t.stop, s0: t.crtStop && t.crtStop.from || t.stop, a: t.atr, ref: t.ref, lv: Object.values(t.crtLv || {}).flat(), r: tradeR(t), e: t.events.length ? t.events[t.events.length - 1].time : 0, dv: t.dv, z: t.sizeR || 0, rk: t.risk }))));\n"+a)
a="    side, entry, risk, atr: a, ...(X > 1 ? { wst: 1 } : {}), ...(kind ? { kind } : {}), ...(kind === 'RETEST'";assert s.count(a)==1,s.count(a);s=s.replace(a,a.replace('side, entry','ref: stopRef, side, entry',1));open(p,'w').write(s)
P
node --max-old-space-size=1900 scripts/backtest.js --interval 15m --days 80 --top 40 --link "volx=0.5&stimestop=0&sstopmove=1&nocrt4h=1&wshort=1" --try "cooldown=0&sretest=1" > log.txt 2>&1; rm -rf api lib scripts; ls -la all.json | awk '{print $5}'
