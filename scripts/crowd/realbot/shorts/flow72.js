// PLAN72.md: clues from the 15m numbers for the saved retest setups of round 68 -> e72/c.json {SYM|time: [6 clues]}
const fs=require('fs'),S='/tmp/claude-0/s/494995305818/scratchpad/',L=require(S+'mid/lib15.js'),Q=9e5,W={};let miss=0;
for(const f of fs.readdirSync(S+'e68').filter(f=>/^s-/.test(f)))for(const q of JSON.parse(fs.readFileSync(S+'e68/'+f)).every)((W[q[0]]??={})[q[1]])=q[3][3];
const out={};for(const s in W){const R=L.syms.includes(s)?L.series(s,L.all):[];for(const t in W[s]){const r=R.find(r=>r.t0<=+t&&+t<r.t0+r.n*Q),i=r?Math.round((+t+1-r.t0)/Q)-1:-1,j=i-W[s][t];if(!r||j<98){miss++;continue;}
 const sh=(a,b)=>{let x=0,y=0;for(let k=a;k<=b;k++){x+=r.tb[k];y+=r.v[k];}return y>0?x/y:NaN;},sz=(a,b)=>{let x=0,y=0;for(let k=a;k<=b;k++){x+=r.nt[k];y+=r.v[k];}return x>0&&y>0?Math.log(y/x):NaN;},ba=sh(j-96,j-1),d=(a,g)=>a[i-1]!==0&&a[j-1]!==0?g(a[i-1],a[j-1]):NaN;
 out[s+'|'+t]=[d(r.oic,(a,b)=>a>0&&b>0?a/b-1:NaN),sh(j+1,i)-ba,sh(j,j)-ba,d(r.crowd,(a,b)=>a-b),d(r.top,(a,b)=>a-b),sz(i,i)-sz(j-96,j-1)].map(x=>Number.isFinite(x)?+x.toFixed(8):null);}}
fs.mkdirSync(S+'e72',{recursive:true});fs.writeFileSync(S+'e72/c.json',JSON.stringify(out));console.log('setups with numbers',Object.keys(out).length,'without',miss);
