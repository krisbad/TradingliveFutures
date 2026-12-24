// per stretch and 15m step: which coins trade over $30M a day (bot's own dayVolAt), for the wave's denominator
const fs=require('fs'),S='/tmp/claude-0/s/494995305818/scratchpad/',f=require(S+'rel2/api/scan.js').__test.dayVolAt;
for(const p of process.argv.slice(2)){const D=JSON.parse(fs.readFileSync(S+`flt2/${p}/bt-cache/15m-80d-top40.json`)),o={};
for(const k in D.k){if(!k.endsWith(':15m'))continue;const K=D.k[k],c=K.map(x=>x[4]),v=K.map(x=>x[5]);const r=[];for(let i=96;i<K.length;i+=16)if(f(c,v,i,9e5)>=3e7)r.push(Math.floor(K[i][6]/144e5));o[k.split(':')[0]]=r;}
fs.writeFileSync(S+`flt/nb-${p}.json`,JSON.stringify(o));}
