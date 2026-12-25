// PLAN114.md, made from sim68.js. node sim115.js <S|N|F>:<set> ... -> <scratch>/r115/
const fs=require('fs'),S='/tmp/claude-0/s/494995305818/scratchpad/',T=require(S+'rel2/api/scan.js').__test,Q=9e5;
const L={k:3,w:.6,t1:1,t3:3,be:1,ts:0,tr:0,crt:1};
const V={'LIVE NOW':{},a:{s:'a'},b:{s:'b'},c:{s:'c'},d:{s:'d'},e:{s:'e'},f:{s:'f'},g:{s:'g'},h:{s:'h'},i:{s:'i'}};
for(const arg of process.argv.slice(2)){const[K,p]=arg.split(':'),dir={S:`flt2/${p}`,N:`sm/out/${p}`,F:`fr/out/${p}`}[K],D=JSON.parse(fs.readFileSync(S+dir+'/bt-cache/15m-80d-top40.json')),A=JSON.parse(fs.readFileSync(S+(K==='S'?`flt/x-${p}`:dir)+'/all.json')).sort((a,b)=>a.t-b.t),M=T.buildBtcMom(D.k['BTCUSDT:15m']),C={},st=D.testStart;
const g=s=>C[s]||(C[s]=(()=>{const k=D.k[s+':15m'],f=JSON.parse(fs.readFileSync(S+`${K==='F'?'fr/fund':'bt/bt-cache/slow'}/${s}-fund.json`));return{h:k.map(x=>+x[2]),l:k.map(x=>+x[3]),c:k.map(x=>+x[4]),v:k.map(x=>+x[5]),ct:k.map(x=>x[6]),ix:new Map(k.map((x,i)=>[x[6],i])),f}})());
const crt=(en,stop,lv,a,cap)=>{const R=stop-en,b=.15*a,n=lv.filter(x=>x>en&&stop<x+b&&x+b-stop<=.5*R+b);if(!n.length)return stop;const s=Math.max(...n)+b;return(s-en)/en*100>cap?stop:s;};
for(const x of A){const c=g(x.sym),i=x.i=c.ix.get(x.t),nb=Math.min(480,i-4);let w=null;try{w=x.sym==='BTCUSDT'?1:nb>=200?M.weight(c.ct,c.c,i,nb,4):null}catch(e){}x.w=Number.isFinite(w)?Math.max(.2,w):1.2;x.vol=T.dayVolAt(c.c,c.v,i,Q)||0;}
const one=(x,o)=>{const c=g(x.sym),en=x.en,n=c.c.length-1;let r0=x.r0,stop=x.s0,z=x.z>0?x.z:x.rk;
 if(o.k!==3){const f=o.k/2.5;r0=Math.max(x.ref?x.ref-en+.1*x.a:0,o.k*x.a);if(r0/en*100<.9*f)r0=en*.009*f;if(r0/en*100>3*f)return null;stop=en+r0;z=r0;}
 if(!o.crt){if(x.st!==x.s0&&Math.abs(x.z-x.r0)<1e-9*en)z=r0;}else stop=o.k===3?x.st:crt(en,stop,x.lv,x.a,3*o.k/2.5);
 const rk=stop-en;if(o.rs)z=rk;let t1=en-o.t1*r0,t3=en-o.t3*r0;const G=o.str;if(G==='h')o={...o,w:.8};if(G==='i')o={...o,w:1};let nl=0;let left=1,got=0,gr=0,cur=stop,tp=0,e=-1,low=en,fj=[],R1=1;
 // got = money per coin; gr = the replay's own R (TP1 = 1R, TP3 = 3R, full stop = -1R)
 for(let j=x.i+1;j<=n;j++){fj=j;if(o.ts&&!tp&&j-x.i>o.ts){got+=left*(en-c.c[j-1]);gr+=left*(en-c.c[j-1])/rk;e=j-1;break;}
  if(c.h[j]>=cur){got+=left*(en-cur);gr+=left*(en-cur)/rk;e=j;break;}
  if(!tp&&c.l[j]<=t1){tp=j;got+=o.w*(en-t1);gr+=o.w*o.t1;left=1-o.w;if(left<=1e-9){e=j;break;}if(o.be)cur=Math.min(cur,en);}
  if(c.l[j]<=t3){got+=left*(en-t3);gr+=left*o.t3;e=j;break;}
  if(c.l[j]<low)nl=j;if(G&&tp){const lw=Math.min(low,c.l[j]);if(G==='a')cur=Math.min(cur,en-.5*r0);if(G==='b')cur=Math.min(cur,lw+r0);if(G==='c')cur=Math.min(cur,lw+1.5*r0);if(G==='e'&&lw<=en-2*r0)cur=Math.min(cur,en-r0);
   if(G==='d'&&j-3>x.i){const q=j-3;let ok=1;for(let k=1;k<=3;k++)if(c.h[q-k]>=c.h[q]||c.h[q+k]>=c.h[q])ok=0;if(ok)cur=Math.min(cur,c.h[q]+.1*x.a);}
   let out=G==='f'&&j-Math.max(nl,tp)>=8;if(G==='g'){let m=0;for(let k=j-19;k<=j;k++)m+=c.c[k]/20;out=c.c[j]>m;}if(out||(cur<=c.c[j]&&cur<en)){got+=left*(en-c.c[j]);gr+=left*(en-c.c[j])/rk;e=j;break;}}
  low=Math.min(low,c.l[j]);if(o.tr&&tp)cur=Math.min(cur,low+o.tr*r0);}
 const res={i:x.i,e:e<0?n:e,open:e<0};if(e<0)return res;const a=x.t+2000,b=c.ct[e]+2000;let fu=0;const f=c.f;let lo=0,hi=f.length;while(lo<hi){const m=lo+hi>>1;if(f[m][0]>a)hi=m;else lo=m+1;}
 for(let q=lo;q<f.length&&f[q][0]<=b;q++)fu+=f[q][1]*(tp&&c.ct[tp]<f[q][0]?1-o.w:1);
 const cost=.0014*en;return Object.assign(res,{ez:en/z,r:gr-cost/rk,m:(got-cost+fu*en)/z,g:(got-cost)/z,K:rk/z});};
const out={};
const every=[];
const ent=(x,o)=>{if(!o.q)return one(x,o);const c=g(x.sym),p=x.en+o.q*x.a;for(let j=x.i+1;j<=x.i+4&&j<c.c.length;j++)if(c.h[j]>p*(1+1e-9)){const y={...x,en:p,i:j,t:c.ct[j]};if(c.h[j]>=p+4*x.a)return null;const z=one(y,o);return z&&{...z,en:p,j};}if(!o.mk||x.i+4>=c.c.length)return'none';const z=one({...x,en:c.c[x.i+4],i:x.i+4,t:c.ct[x.i+4]},o);return z&&{...z,en:c.c[x.i+4],j:x.i+4};};
for(const[n,q]of Object.entries(V)){const bl={},O=[],os={...L,str:q.s},or={...L,k:4,str:q.s};for(const x of A){const rt=x.k==='RETEST';if(x.i<=(bl[x.sym]??-1))continue;const y=rt?ent(x,or):one(x,os);if(!y||y==='none')continue;bl[x.sym]=y.open?1e9:y.e+16;if(!y.open&&x.t>=st)O.push([rt&&q.r?g(x.sym).ct[y.j]:x.t,g(x.sym).ct[y.e],x.sym,+y.m.toFixed(4),0,+x.w.toFixed(3),x.vol,rt?1:0,x.t,+y.ez.toFixed(4)]);}out[n]=O.sort((a,b)=>a[0]-b[0]);}
for(const x of A){if(x.t<st||!(x.vol>=3e7))continue;const m=Object.values(V).map(q=>one(x,{...L,k:x.k==='RETEST'?4:3,str:q.s}));if(m.some(y=>!y||y.open))continue;every.push([x.sym,x.t,x.k==='RETEST'?1:0,...m.map(y=>+y.m.toFixed(4))]);}
fs.writeFileSync(S+`r115/${K}-${p}.json`,JSON.stringify({out,every,st}));}
