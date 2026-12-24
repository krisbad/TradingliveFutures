// node pos46gen.js part of 4 -> prem/pos46-<part>.json {coin: [[hour, open interest in $ / a day's turnover]]}
const S='/tmp/claude-0/s/494995305818/scratchpad/',L=require(S+'mid/lib15.js'),p=+process.argv[2],o={};
L.syms.forEach((s,q)=>{if(q%4!==p)return;const l=[];for(const r of L.series(s,L.all)){const v=L.psum(r.v,672);for(let i=672;i<r.n;i++){const t=r.t0+i*9e5;if(t%144e5)continue;const oi=r.oi[i-2];if(oi>0&&v[i-1]>0)l.push([t/36e5,+(oi/(v[i-1]/7)).toPrecision(6)]);}}if(l.length)o[s]=l;});
require('fs').writeFileSync(S+`prem/pos46-${p}.json`,JSON.stringify(o));
