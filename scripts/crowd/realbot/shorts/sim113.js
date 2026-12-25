// PLAN113.md, made from sim68.js. node sim113.js <S|N|F>:<set> ... -> <scratch>/r113/
const fs=require('fs'),S='/tmp/claude-0/s/494995305818/scratchpad/',T=require(S+'rel2/api/scan.js').__test,Q=9e5;
const L={k:3,w:.6,t1:1,t3:3,be:1,ts:0,tr:0,crt:1};
const V={'LIVE NOW':{},a:{s:'a'},b:{s:'b'},c:{s:'c'},d:{s:'d'},e:{s:'e'},f:{s:'f'}};
for(const arg of process.argv.slice(2)){const[K,p]=arg.split(':'),dir={S:`flt2/${p}`,N:`sm/out/${p}`,F:`fr/out/${p}`}[K],D=JSON.parse(fs.readFileSync(S+dir+'/bt-cache/15m-80d-top40.json')),A=JSON.parse(fs.readFileSync(S+(K==='S'?`flt/x-${p}`:dir)+'/all.json')).sort((a,b)=>a.t-b.t),M=T.buildBtcMom(D.k['BTCUSDT:15m']),C={},st=D.testStart;
const g=s=>C[s]||(C[s]=(()=>{const k=D.k[s+':15m'],f=JSON.parse(fs.readFileSync(S+`${K==='F'?'fr/fund':'bt/bt-cache/slow'}/${s}-fund.json`));return{h:k.map(x=>+x[2]),l:k.map(x=>+x[3]),c:k.map(x=>+x[4]),v:k.map(x=>+x[5]),ct:k.map(x=>x[6]),ix:new Map(k.map((x,i)=>[x[6],i])),f}})());
const crt=(en,stop,lv,a,cap)=>{const R=stop-en,b=.15*a,n=lv.filter(x=>x>en&&stop<x+b&&x+b-stop<=.5*R+b);if(!n.length)return stop;const s=Math.max(...n)+b;return(s-en)/en*100>cap?stop:s;};
for(const x of A){const c=g(x.sym),i=x.i=c.ix.get(x.t),nb=Math.min(480,i-4);let w=null;try{w=x.sym==='BTCUSDT'?1:nb>=200?M.weight(c.ct,c.c,i,nb,4):null}catch(e){}x.w=Number.isFinite(w)?Math.max(.2,w):1.2;x.vol=T.dayVolAt(c.c,c.v,i,Q)||0;}
// swing lows under the entry, not broken since, nearest first; as R from the entry (0.1 ATR above the level)
const lows=(l,i,k,n)=>{const v=[];let m=l[i];for(let j=i-1;j>=Math.max(k,i-n);j--){if(l[j]<m){if(j<=i-k){let ok=1;for(let q=1;q<=k;q++)if(l[j-q]<=l[j]||l[j+q]<=l[j])ok=0;if(ok)v.push(l[j]);}m=l[j];}}return v;};
const H1={},struct=(x,v,en,r0)=>{const c=g(x.sym),i=x.i,f=a=>(en-a-.1*x.a)/r0;let L1;if(v==='e'){let m=1/0;for(let j=i-95;j<=i;j++)m=Math.min(m,c.l[j]);const r=f(m);return r>=1.5&&r<=6?[en-r0,en-r*r0]:null;}
 if(v==='f'){const h=H1[x.sym]??=(()=>{const k=D.k[x.sym+':1h'];return{l:k.map(q=>+q[3]),t:k.map(q=>q[6])};})();let j=h.t.length-1;while(j>=0&&h.t[j]>x.t)j--;L1=lows(h.l,j,3,200).map(f);}else L1=lows(c.l,i,5,200).map(f);
 const n=(a,b)=>L1.find(r=>r>=a&&r<=b);if(v==='d'){const r=n(1,6);return r?[en-r*r0,en-r*r0]:null;}const A1=v==='b'?undefined:n(.6,2),w=A1??1,B1=v==='a'?undefined:n(v==='b'?1.5:Math.max(1.5,w+.5),6);return A1===undefined&&B1===undefined?null:[en-w*r0,en-(B1??3)*r0];};
const one=(x,o)=>{const c=g(x.sym),en=x.en,n=c.c.length-1;let r0=x.r0,stop=x.s0,z=x.z>0?x.z:x.rk;
 if(o.k!==3){const f=o.k/2.5;r0=Math.max(x.ref?x.ref-en+.1*x.a:0,o.k*x.a);if(r0/en*100<.9*f)r0=en*.009*f;if(r0/en*100>3*f)return null;stop=en+r0;z=r0;}
 if(!o.crt){if(x.st!==x.s0&&Math.abs(x.z-x.r0)<1e-9*en)z=r0;}else stop=o.k===3?x.st:crt(en,stop,x.lv,x.a,3*o.k/2.5);
 const rk=stop-en;if(o.rs)z=rk;let t1=en-o.t1*r0,t3=en-o.t3*r0;if(o.str){const q=struct(x,o.str,en,r0);if(q){[t1,t3]=q;if(o.str==='d')o={...o,w:1};}}let left=1,got=0,gr=0,cur=stop,tp=0,e=-1,low=en,fj=[],R1=1;
 // got = money per coin; gr = the replay's own R (TP1 = 1R, TP3 = 3R, full stop = -1R)
 for(let j=x.i+1;j<=n;j++){fj=j;if(o.ts&&!tp&&j-x.i>o.ts){got+=left*(en-c.c[j-1]);gr+=left*(en-c.c[j-1])/rk;e=j-1;break;}
  if(c.h[j]>=cur){got+=left*(en-cur);gr+=left*(en-cur)/rk;e=j;break;}
  if(!tp&&c.l[j]<=t1){tp=j;got+=o.w*(en-t1);gr+=o.w*o.t1;left=1-o.w;if(left<=1e-9){e=j;break;}if(o.be)cur=Math.min(cur,en);}
  if(c.l[j]<=t3){got+=left*(en-t3);gr+=left*o.t3;e=j;break;}
  low=Math.min(low,c.l[j]);if(o.tr&&tp)cur=Math.min(cur,low+o.tr*r0);}
 const res={i:x.i,e:e<0?n:e,open:e<0};if(e<0)return res;const a=x.t+2000,b=c.ct[e]+2000;let fu=0;const f=c.f;let lo=0,hi=f.length;while(lo<hi){const m=lo+hi>>1;if(f[m][0]>a)hi=m;else lo=m+1;}
 for(let q=lo;q<f.length&&f[q][0]<=b;q++)fu+=f[q][1]*(tp&&c.ct[tp]<f[q][0]?1-o.w:1);
 const cost=.0014*en;return Object.assign(res,{ez:en/z,r:gr-cost/rk,m:(got-cost+fu*en)/z,g:(got-cost)/z,K:rk/z});};
const out={};
const every=[];
const ent=(x,o)=>{if(!o.q)return one(x,o);const c=g(x.sym),p=x.en+o.q*x.a;for(let j=x.i+1;j<=x.i+4&&j<c.c.length;j++)if(c.h[j]>p*(1+1e-9)){const y={...x,en:p,i:j,t:c.ct[j]};if(c.h[j]>=p+4*x.a)return null;const z=one(y,o);return z&&{...z,en:p,j};}if(!o.mk||x.i+4>=c.c.length)return'none';const z=one({...x,en:c.c[x.i+4],i:x.i+4,t:c.ct[x.i+4]},o);return z&&{...z,en:c.c[x.i+4],j:x.i+4};};
for(const[n,q]of Object.entries(V)){const bl={},O=[],os={...L,str:q.s},or={...L,k:4,str:q.s};for(const x of A){const rt=x.k==='RETEST';if(x.i<=(bl[x.sym]??-1))continue;const y=rt?ent(x,or):one(x,os);if(!y||y==='none')continue;bl[x.sym]=y.open?1e9:y.e+16;if(!y.open&&x.t>=st)O.push([rt&&q.r?g(x.sym).ct[y.j]:x.t,g(x.sym).ct[y.e],x.sym,+y.m.toFixed(4),0,+x.w.toFixed(3),x.vol,rt?1:0,x.t,+y.ez.toFixed(4)]);}out[n]=O.sort((a,b)=>a[0]-b[0]);}
for(const x of A){if(x.t<st||!(x.vol>=3e7))continue;const m=Object.values(V).map(q=>one(x,{...L,k:x.k==='RETEST'?4:3,str:q.s}));if(m.some(y=>!y||y.open))continue;every.push([x.sym,x.t,x.k==='RETEST'?1:0,...m.map(y=>+y.m.toFixed(4))]);}
fs.writeFileSync(S+`r113/${K}-${p}.json`,JSON.stringify({out,every,st}));}
