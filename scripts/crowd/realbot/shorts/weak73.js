// PLAN73.md: how weak the coin is against the 40 biggest -> e73/c.json {SYM|time: [4h, 24h, 3 days, 7 days]}
const fs=require('fs'),S='/tmp/claude-0/s/494995305818/scratchpad/',L=require(S+'mid/lib15.js'),Q=9e5,B=[16,96,288,672],W={},T={};
for(const f of fs.readdirSync(S+'e68').filter(f=>/^s-/.test(f)))for(const q of JSON.parse(fs.readFileSync(S+'e68/'+f)).every){(W[q[0]]??={})[q[1]]=1;T[q[1]]??=B.map(()=>[]);}
const TS=Object.keys(T).map(Number).sort((a,b)=>a-b),J=JSON.parse(fs.readFileSync(S+'mid/m15/uni.json')).uni,own={},no=new Set(fs.readFileSync(S+'notcoin.txt','utf8').split(/\s+/));let hasList=null;
const top={};for(const m in J)top[m]=new Set(J[m].filter(s=>!no.has(s)).slice(0,40));
for(const s of L.syms){const t40=Object.keys(top).some(m=>top[m].has(s));if(!W[s]&&!t40)continue;for(const r of L.series(s,L.all)){const ok=(a,b)=>b>=0&&r.v[a]>0&&r.c[b]>0;for(const t of TS){if(t+1<r.t0+Q||t>=r.t0+r.n*Q)continue;const i=Math.round((t+1-r.t0)/Q)-1,w=W[s]&&W[s][t],k=top[L.mOf(t)].has(s);if(!w&&!k)continue;const v=B.map(b=>ok(i,i-b)?r.c[i]/r.c[i-b]-1:NaN);if(k)v.forEach((x,n)=>x===x&&T[t][n].push(x));if(w)own[s+'|'+t]=v;}}}
const med=a=>{a.sort((x,y)=>x-y);const h=a.length>>1;return a.length%2?a[h]:(a[h-1]+a[h])/2;},M={};for(const t of TS)M[t]=T[t].map(a=>{if(a.length<20)return null;const m=med(a);return[m,med(a.map(x=>Math.abs(x-m)))];});
const out={};for(const k in own){const m=M[k.split('|')[1]];out[k]=own[k].map((x,n)=>x===x&&m[n]&&m[n][1]>0?+((x-m[n][0])/m[n][1]).toFixed(6):null);}
fs.mkdirSync(S+'e73',{recursive:true});fs.writeFileSync(S+'e73/c.json',JSON.stringify(out));console.log('setups',Object.keys(out).length,'moments',TS.length);
