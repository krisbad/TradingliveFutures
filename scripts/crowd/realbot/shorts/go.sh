# $1 = rb|rbm, $2 = stretch, $3 = chunk
S=/tmp/claude-0/s/494995305818/scratchpad; D=$S/flt/$1-$2-$3; mkdir -p $D; cd $D; cp -r $S/rel2/api $S/rel2/lib $S/rel2/scripts $S/rel2/package.json .; ln -sfn $S/rel2/node_modules node_modules; mkdir -p bt-cache; ln -sfn $S/$1/$2/bt-cache/15m-80d-top40.json bt-cache/15m-80d-top40.json
sed -i "s#^const RUNS = path.join(OUT, '.runs').*#const RUNS = path.join(OUT, '.runs'); fs.mkdirSync(RUNS, { recursive: true });#; s#return require('crypto').createHash('sha1').update(JSON.stringify(\[IV#if (q \&\& Object.keys(q).length) return 'q_' + new URLSearchParams(q).toString(); return require('crypto').createHash('sha1').update(JSON.stringify([IV#" scripts/backtest.js
A="rally=0|badpat=0|nocrt4h=0|btcbounce=0|btcgreen=0|adxmin=0|adxmin=25|adxrise=1|htf=0"
B="volx=0.8|volx=0.3|sbody=0|sbody=1|sretest=1|di=1|structshort=1|crtstop=0|swingstop=0|stp1pct=0|stp1pct=30|cooldown=0"
[ $3 = 1 ] && T="$A" || T="$B"
node --max-old-space-size=1700 scripts/backtest.js --interval 15m --days 80 --top 40 --link "volx=0.5&stimestop=0&sstopmove=1&nocrt4h=1&wshort=1" --try "$T" > log.txt 2>&1
rm -rf api lib scripts
