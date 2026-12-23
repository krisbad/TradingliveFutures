// A: the 15m entries of ideas.js, only where the slow daily methods agree. usage: node slowtag.js years [regex] ; events id-*.json, up-volume from d3-*.json (last 4 h step, closed candles)
const fs=require('fs');const[,,yrs,only]=process.argv,Y=yrs.split(',').map(Number),yr=t=>new Date(t).getUTCFullYear();
const R={};for(let p=0;p<4;p++){const j=JSON.parse(fs.readFileSync(`${__dirname}/m15/d3-${p}.json`)),i=j.names.indexOf('up volume share, week');for(const x of j.rows)if(x.f&&x.f[i]!=null&&(Y.includes(yr(x.t))))(R[x.t]??=[]).push([x.s,x.f[i]]);}
for(const t in R){const a=R[t].sort((p,q)=>p[1]-q[1]);R[t]=a.length<20?null:Object.fromEntries(a.map((e,k)=>[e[0],k/(a.length-1)]));}
let ev=[];for(let p=0;p<4;p++)ev=ev.concat(JSON.parse(fs.readFileSync(`${__dirname}/m15/id-${p}.json`)).filter(e=>Y.includes(yr(e[2]))));
for(const e of ev){const g=R[Math.floor(e[2]/144e5)*144e5];e.u=g?g[e[3]]:undefined;}
const up=e=>e.u!=null&&(e[1]>0?e.u>=.75:e.u<=.25),ag=e=>e.u!=null&&(e[1]>0?e.u<=.25:e.u>=.75),cw=(e,q)=>e[6]!=null&&(e[1]>0?e[6]<=q:e[6]>=1-q);
const FL={'up-volume with':up,'up-volume against':ag,'up-volume + crowd with':e=>up(e)&&cw(e,.5),'all three with':e=>up(e)&&cw(e,.5)&&e[7]===e[1]};
const F=(x,d=3)=>(x>=0?'+':'')+x.toFixed(d),cl=(l,j)=>{const m=l.reduce((s,e)=>s+e[j],0)/l.length,D={};for(const e of l){const d=Math.floor(e[2]/864e5);D[d]=(D[d]||0)+e[j]-m;}return[m,m/(Math.sqrt(Object.values(D).reduce((s,v)=>s+v*v,0))/l.length)];};
const out=[];for(const nm of[...new Set(ev.map(e=>e[0]))])for(const d of[1,-1])for(const fn in FL)for(const j of[4,5]){const k=`${nm} ${d>0?'LONG':'SHORT'} | ${fn} | ${j===4?'targets':'hold 24h'}`;if(only&&!new RegExp(only).test(k))continue;const l=ev.filter(e=>e[0]===nm&&e[1]===d&&e[j]!=null&&FL[fn](e));if(l.length<50)continue;const[m,t]=cl(l,j);out.push([t,`${k.padEnd(68)} n ${String(l.length).padStart(5)} net ${F(m)}R (t ${F(t,1)}) total ${F(m*l.length,0)}R | ${Y.map(y=>{const q=l.filter(e=>yr(e[2])===y);return q.length?F(q.reduce((a,e)=>a+e[j],0)/q.length):'-'}).join(' ')}`]);}
if(!only)out.sort((a,b)=>b[0]-a[0]);console.log('tries',out.length);console.log(out.slice(0,only?40:14).map(x=>x[1]).join('\n'));
