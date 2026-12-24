# each live short filter off, one at a time, real bot code of main, latest stretches. $1 = rb|rbm|n3, $2 = 41|44|47, $3 = part
S=/tmp/claude-0/s/494995305818/scratchpad; D=$S/filt/$1-$2-$3; mkdir -p $D/bt-cache; cd $D; cp -r $S/rel2/api $S/rel2/lib $S/rel2/scripts $S/rel2/package.json .; ln -sfn $S/rel2/node_modules node_modules; ln -sfn $S/$1/$2/bt-cache/15m-80d-top40.json bt-cache/15m-80d-top40.json
sed -i "s#return require('crypto').createHash('sha1').update(JSON.stringify(\[IV#if (q \&\& Object.keys(q).length) return 'q_' + new URLSearchParams(q).toString(); return require('crypto').createHash('sha1').update(JSON.stringify([IV#" scripts/backtest.js
A="cooldown=0|rally=0|badpat=0|btcbounce=0&btcgreen=0|nocrt4h=0"; B="cooldown=0|btcvol=0|adxmin=0&diadx=0|htf=0|volx=0.05"
[ $3 = 1 ] && T="$A" || T="$B"
node --max-old-space-size=1700 scripts/backtest.js --interval 15m --days 80 --top 40 --link "volx=0.5&stimestop=0&sstopmove=1&nocrt4h=1&wshort=1&sretest=1&rwide=1" --try "$T" > log.txt 2>&1; echo $1-$2-$3 $(ls bt-out/.runs)
