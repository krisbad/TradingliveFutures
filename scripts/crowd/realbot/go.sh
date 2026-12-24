e=$1; cd $e; mkdir -p api lib scripts; cp -r ../../rel2/api ../../rel2/lib ../../rel2/scripts ../../rel2/package.json . 2>/dev/null; ln -sfn ../../rel2/node_modules node_modules
node --max-old-space-size=2500 scripts/backtest.js --interval 15m --days 80 --top 40 --link "volx=0.5&stimestop=0&sstopmove=1" --try "wshort=0|wshort=1" > log.txt 2>&1
