// account worked out again, own code (plain JS, from the trade files): live and pick D, no random gaps
const fs=require('fs'),S='/tmp/claude-0/s/494995305818/scratchpad/flt/',J=f=>JSON.parse(fs.readFileSync(S+f)),STEP=9e5,DAY=864e5;
const P=[];for(let e=5;e<=47;e+=3)P.push(['rb','rbm','n3'].map(d=>d+'-'+e));for(const e of[5,8,11])P.push(['n1','n2'].map(d=>d+'-'+e));
const run=pick=>{let R=0,N=0;for(const sets of P){const tr=new Map(),big=new Map(),sig=new Map();
  for(const p of sets){const z=J(`s8-${p}.json`);for(const q of z.out['LIVE NOW'])tr.set(q[2]+'|'+q[0],q);for(const q of z.every){if(!sig.has(q[0]))sig.set(q[0],new Set());sig.get(q[0]).add((q[1]+1)/STEP);}for(const[s,l]of Object.entries(J(`dv9-${p}.json`))){if(!big.has(s))big.set(s,new Set());for(const x of l)big.get(s).add(x);}}
  const share=c=>{let n=0,k=0;for(const[s,b]of big)if(b.has(c)){n++;const g=sig.get(s);if(g)for(let i=0;i<8;i++)if(g.has(c-i)){k++;break;}}return n>=20?k/n:0;};
  const T=[...tr.values()].filter(q=>q[6]>=3e7).sort((a,b)=>a[0]-b[0]||b[6]-a[6]),taken=[];
  for(const q of T){const[t,e,s,m,,w]=q;const now=taken.filter(x=>x[1]>t),day=Math.floor(t/DAY);
    const lost=taken.filter(x=>x[1]<=t&&Math.floor(x[1]/DAY)===day).reduce((a,x)=>a+x[3],0);if(lost<=-2)continue;
    if(taken.some(x=>x[2]===s&&(x[1]>t||Math.floor(x[0]/DAY)===day)))continue;
    let cap=4.8,mx=6;if(pick){if(share((t+1)/STEP)>=.18){cap=7.2;mx=9}else{cap=2.4;mx=3}}
    if(now.length>=mx||(now.length&&now.reduce((a,x)=>a+x[5],0)+w>cap+1e-9))continue;taken.push(q);R+=m;N++;}}
 return`${N} trades ${R.toFixed(2)}R`;};
console.log('live',run(0));console.log('D   ',run(1));
