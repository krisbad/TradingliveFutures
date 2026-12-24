// PLAN69.md, made from fresh/sim10.js
const fs=require('fs'),S='/tmp/claude-0/s/494995305818/scratchpad/',T=require(S+'rel2/api/scan.js').__test,Q=9e5;
const L={k:3,w:.6,t1:1,t3:3,be:1,ts:0,tr:0,crt:1};
const V={'LIVE NOW':{},'1 hour':{r:{hx:4}},'2 hours':{r:{hx:8}},'4 hours':{r:{hx:16}}};
for(const p of process.argv.slice(2)){const D=JSON.parse(fs.readFileSync(S+`fr/out/${p}/bt-cache/15m-80d-top40.json`)),A=JSON.parse(fs.readFileSync(S+`fr/out/${p}/all.json`)).sort((a,b)=>a.t-b.t),M=T.buildBtcMom(D.k['BTCUSDT:15m']),C={},st=D.testStart;
const g=s=>C[s]||(C[s]=(()=>{const k=D.k[s+':15m'],f=JSON.parse(fs.readFileSync(S+`fr/fund/${s}-fund.json`));return{h:k.map(x=>+x[2]),l:k.map(x=>+x[3]),c:k.map(x=>+x[4]),v:k.map(x=>+x[5]),ct:k.map(x=>x[6]),ix:new Map(k.map((x,i)=>[x[6],i])),f}})());
const crt=(en,stop,lv,a,cap)=>{const R=stop-en,b=.15*a,n=lv.filter(x=>x>en&&stop<x+b&&x+b-stop<=.5*R+b);if(!n.length)return stop;const s=Math.max(...n)+b;return(s-en)/en*100>cap?stop:s;};
for(const x of A){const c=g(x.sym),i=x.i=c.ix.get(x.t),nb=Math.min(480,i-4);let w=null;try{w=x.sym==='BTCUSDT'?1:nb>=200?M.weight(c.ct,c.c,i,nb,4):null}catch(e){}x.w=Number.isFinite(w)?Math.max(.2,w):1.2;x.vol=T.dayVolAt(c.c,c.v,i,Q)||0;}
const one=(x,o)=>{const c=g(x.sym),en=x.en,n=c.c.length-1;let r0=x.r0,stop=x.s0,z=x.z>0?x.z:x.rk;
 if(o.k!==3){const f=o.k/2.5;r0=Math.max(x.ref?x.ref-en+.1*x.a:0,o.k*x.a);if(r0/en*100<.9*f)r0=en*.009*f;if(r0/en*100>3*f)return null;stop=en+r0;z=r0;}
 if(!o.crt){if(x.st!==x.s0&&Math.abs(x.z-x.r0)<1e-9*en)z=r0;}else stop=o.k===3?x.st:crt(en,stop,x.lv,x.a,3*o.k/2.5);
 const rk=stop-en;if(o.rs)z=rk;const t1=en-o.t1*r0,t3=en-o.t3*r0;let left=1,got=0,gr=0,cur=stop,tp=0,e=-1,low=en,fj=[],R1=1;
 // got = money per coin; gr = the replay's own R (TP1 = 1R, TP3 = 3R, full stop = -1R)
 for(let j=x.i+1;j<=n;j++){fj=j;if((o.ts&&!tp&&j-x.i>o.ts)||(o.hx&&j-x.i>o.hx)){got+=left*(en-c.c[j-1]);gr+=left*(en-c.c[j-1])/rk;e=j-1;break;}
  if(c.h[j]>=cur){got+=left*(en-cur);gr+=left*(en-cur)/rk;e=j;break;}
  if(!tp&&c.l[j]<=t1){tp=j;got+=o.w*(en-t1);gr+=o.w*o.t1;left=1-o.w;if(left<=1e-9){e=j;break;}if(o.be)cur=Math.min(cur,en);}
  if(c.l[j]<=t3){got+=left*(en-t3);gr+=left*o.t3;e=j;break;}
  low=Math.min(low,c.l[j]);if(o.tr&&tp)cur=Math.min(cur,low+o.tr*r0);}
 const res={i:x.i,e:e<0?n:e,open:e<0};if(e<0)return res;const a=x.t+2000,b=c.ct[e]+2000;let fu=0;const f=c.f;let lo=0,hi=f.length;while(lo<hi){const m=lo+hi>>1;if(f[m][0]>a)hi=m;else lo=m+1;}
 for(let q=lo;q<f.length&&f[q][0]<=b;q++)fu+=f[q][1]*(tp&&c.ct[tp]<f[q][0]?1-o.w:1);
 const cost=.0014*en;return Object.assign(res,{z0:z,stop0:stop,r:gr-cost/rk,m:(got-cost+fu*en)/z,g:(got-cost)/z,K:rk/z});};
const out={};
const every=[];
const ent=(x,o)=>{if(!o.q)return one(x,o);const c=g(x.sym),p=x.en+o.q*x.a;for(let j=x.i+1;j<=x.i+4&&j<c.c.length;j++)if(c.h[j]>p*(1+1e-9)){const y={...x,en:p,i:j,t:c.ct[j]};if(c.h[j]>=p+4*x.a)return null;const z=one(y,o);return z&&{...z,en:p,j};}if(!o.mk||x.i+4>=c.c.length)return'none';const z=one({...x,en:c.c[x.i+4],i:x.i+4,t:c.ct[x.i+4]},o);return z&&{...z,en:c.c[x.i+4],j:x.i+4};};
const shape=x=>{const c=g(x.sym),k=D.k[x.sym+':15m'],i=x.i,a=x.a,op=q=>+k[q][1];for(let j=i-6;j<=i-1;j++){if(j<21)return null;let L=1/0;for(let q=j-20;q<j;q++)L=Math.min(L,c.l[q]);if(!(c.c[j]<L))continue;let ok=1;for(let q=j+1;q<i;q++)if(c.c[q]>L)ok=0;if(!ok||!(c.h[i]>=L-.3*a&&c.c[i]<L&&c.c[i]<op(i)))continue;let lo=1/0,v=0;for(let q=j;q<i;q++)lo=Math.min(lo,c.l[q]);for(let q=j-20;q<j;q++)v+=c.v[q]/20;return[(L-lo)/a,v>0?c.v[j]/v:0,c.v[j]>0?c.v[i]/c.v[j]:9,i-j,(c.h[i]-op(i))/Math.max(c.h[i]-c.l[i],1e-12),(L-c.c[i])/a,(c.h[i]-L)/a];}return null;};
let noShape=0;for(const x of A){if(x.k!=='RETEST'||x.t<st||!(x.vol>=3e7))continue;const b=one(x,{...L,k:4});if(!b||b.open)continue;const f=shape(x);if(!f){noShape++;continue;}const E=[4,8,16].map(hx=>{const y=one(x,{...L,k:4,hx});return y&&{...y,en:x.en,j:x.i};});every.push([x.sym,x.t,+b.m.toFixed(4),f.map(v=>+v.toFixed(4)),E.map(e=>e==='none'?0:!e||e.open?null:+e.m.toFixed(4)),E.map(e=>e&&e!=='none'&&!e.open?[e.en,e.j-x.i,e.e-x.i]:null),b.e-x.i,x.a,x.ref,g(x.sym).ix.get(x.t)]);}
let ok2=0,n2=0;A.filter(x=>x.k==='RETEST'&&x.t>=st&&x.vol>=3e7).forEach((x,q)=>{if(q%40)return;for(const hx of[4,8,16]){const y=one(x,{...L,k:4,hx});if(!y||y.open)continue;const K=D.k[x.sym+':15m'],i=K.findIndex(k=>k[6]===x.t),live=one(x,{...L,k:4});let dist=Math.max(x.ref?x.ref-x.en+.1*x.a:0,4*x.a);dist=Math.max(dist,x.en*.0144);const stop=x.en+live.K*(live.zz||0),coins=100/y.z0;let left=coins,cash=0,sl=y.stop0,half=0;for(let j=i+1;j<=i+hx&&left>1e-12*coins;j++){const[,,hi,lo,cl]=K[j].map(Number);if(hi>=sl){cash+=left*(x.en-sl);left=0;break;}if(!half&&lo<=x.en-dist){cash+=.6*coins*dist;left-=.6*coins;half=1;sl=Math.min(sl,x.en);}if(left>0&&lo<=x.en-3*dist){cash+=left*3*dist;left=0;break;}if(j===i+hx){cash+=left*(x.en-cl);left=0;}}n2++;ok2+=Math.abs(cash-coins*x.en*.0014-100*y.g)<1e-6*100;}});
for(const[n,q]of Object.entries(V)){const bl={},O=[],os={...L},or={...L,k:4,...q.r};for(const x of A){const rt=x.k==='RETEST';if(x.i<=(bl[x.sym]??-1))continue;const y=rt?ent(x,or):one(x,os);if(!y||y==='none')continue;bl[x.sym]=y.open?1e9:y.e+16;if(!y.open&&x.t>=st)O.push([rt&&q.r?x.t:x.t,g(x.sym).ct[y.e],x.sym,+y.m.toFixed(4),0,+x.w.toFixed(3),x.vol,rt?1:0,x.t]);}out[n]=O.sort((a,b)=>a[0]-b[0]);}
console.log(p,'second count',ok2,'of',n2,'retests',every.length,'no shape',noShape);fs.writeFileSync(S+`e69/f-${p}.json`,JSON.stringify({out,every,st}));}
