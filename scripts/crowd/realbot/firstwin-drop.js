// LONGS ONLY AFTER THE FIRST 2 OF THE DAY WON, see firstwin.sh and FIRSTWIN-PLAN.md. Reads the longs that cheaptest.js worked out with the live code. Sends, trades and saves nothing.
'use strict';
const fs=require('fs'),R=process.cwd()+'/',C=R+'bt-cache',DS=[R+'bt-out/longwait'],D=864e5,bad=new Set(process.env.NOT_COINS?fs.readFileSync(process.env.NOT_COINS,'utf8').match(/[A-Z0-9]+/g):[]),per=[];let diff=0,cnt=0;
for(const a of[480,400,320,240,160,80,0]){const L=[];for(const k of[0,40]){const d=DS.find(d=>fs.existsSync(`${d}/set-${a}-${k}.json`));if(!d)continue;const s=JSON.parse(fs.readFileSync(`${d}/set-${a}-${k}.json`)),c=JSON.parse(fs.readFileSync(`${C}/15m-80d-top40${k?'-skip40':''}${a?'-ago'+a:''}.json`));if(s.st!==c.testStart)throw Error('other dates');
 for(const q of s.out['LIVE NOW']){if(bad.has(q[2]))continue;const[t,e,sy,r,,w,vol,,,ez]=q,K=c.k[sy+':15m'];let lo=0,hi=K.length;while(lo<hi){const m=lo+hi>>1;K[m][6]<t?lo=m+1:hi=m;}const tp=K[lo][4]*(1+1/ez);let kt=e,win=r>0?1:0;if(win)for(let j=lo+1;j<K.length&&K[j][6]<=e;j++)if(K[j][2]>=tp*(1-2e-5)){kt=K[j][6];break;}L.push({t,e,sy,r,w,vol,kt,win});}}
 if(!L.length)continue;L.sort((x,y)=>x.t-y.t||y.vol-x.vol);const seen=new Set(),U=L.filter(x=>!seen.has(x.sy+x.t)&&seen.add(x.sy+x.t));per.push(U);
 const day={};U.forEach(x=>{const l=day[Math.floor((x.t+1)/D)]??=[],ok=m=>l.length>=m&&l.slice(0,m).every(z=>z.win&&z.kt<=x.t);x.A=ok(2);x.B=ok(3);l.push(x);});
 U.forEach((x,i)=>{const b=U.slice(0,i).filter(z=>Math.floor((z.t+1)/D)===Math.floor((x.t+1)/D)),f=n=>b.length>=n&&b.slice(0,n).filter(z=>z.win===1&&z.kt<=x.t).length===n;cnt++;if(f(2)!==x.A||f(3)!==x.B)diff++;});}
const acc=T=>{let op=[];const out=[],sn=new Set(),dr={};for(const x of T){op=op.filter(o=>{if(o.e>x.t)return 1;const d=Math.floor(o.e/D);dr[d]=(dr[d]||0)+o.r;});const d=Math.floor((x.t+1)/D);if((dr[d]||0)<=-2||sn.has(x.sy+d)||op.length>=6||(op.length&&op.reduce((s,o)=>s+o.w,0)+x.w>4.8+1e-9)||op.some(o=>o.sy===x.sy))continue;sn.add(x.sy+d);op.push(x);out.push(x);}return out;};
const sum=l=>l.reduce((s,x)=>s+x.r,0),f=(v,n=0)=>(v>=0?'+':'')+v.toFixed(n),W=x=>Math.floor((x.t/36e5+72)/168),all=per.flat(),V={'every long':()=>1,'A first 2 won':x=>x.A,'B first 3 won':x=>x.B},base=per.map(p=>sum(acc(p)));

let sd=7;const rnd=()=>{sd=(Math.imul(sd,1103515245)+12345)>>>0;return((sd>>>8)&0xffffff)/16777216;};
const run=keep=>{let b=0,A=0;for(const p of per){const U=p.filter(x=>keep(x.sy)),day={};for(const x of U){const l=day[Math.floor((x.t+1)/D)]??=[];x.A=l.length>=2&&l[0].win&&l[1].win&&l[0].kt<=x.t&&l[1].kt<=x.t;l.push(x);}b+=sum(acc(U));A+=sum(acc(U.filter(x=>x.A)));}return[A,b];};
console.log('all coins',run(()=>1).map(v=>f(v)),'coins',new Set(all.map(x=>x.sy)).size);
for(const drop of[.1,.25,.5]){const r=[];for(let i=0;i<300;i++){const o={};r.push(run(s=>(o[s]??=rnd()>drop)));}const q=(k,p)=>f(r.map(x=>x[k]).sort((a,b)=>a-b)[Math.floor(p*300)]);
console.log('drop',drop,'first2: 5%',q(0,.05),'middle',q(0,.5),'95%',q(0,.95),'| every long',q(1,.05),q(1,.5),q(1,.95),'| under 0:',r.filter(x=>x[0]<0).length/3+'%','| better than every long',(r.filter(x=>x[0]>x[1]).length/3).toFixed(0)+'%');}
