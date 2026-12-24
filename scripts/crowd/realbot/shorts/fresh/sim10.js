// exits for retest shorts, own replay of every setup of the real bot code; R as the replay counts it (new stop = 1R) and in real money (size from the old stop distance = 1R)
const fs=require('fs'),S='/tmp/claude-0/s/494995305818/scratchpad/',T=require(S+'rel2/api/scan.js').__test,Q=9e5;
const L={k:3,w:.6,t1:1,t3:3,be:1,ts:0,tr:0,crt:1};
const V={'LIVE NOW':{},'SMA stop 4':{s:{k:4}},'retest 30% TP1':{r:{w:.3}},'retest 0% TP1':{r:{w:0}},'both 30% TP1':{s:{w:.3},r:{w:.3}},'both 0% TP1':{s:{w:0},r:{w:0}},'SMA 4, both 30%':{s:{k:4,w:.3},r:{w:.3}},'SMA 4, both 0%':{s:{k:4,w:0},r:{w:0}},'no SMA shorts':{no:'SMA'},'no retests':{no:'RETEST'},'retests 3 ATR':{r:{k:3}}};
for(const p of process.argv.slice(2)){const D=JSON.parse(fs.readFileSync(S+`fr/out/${p}/bt-cache/15m-80d-top40.json`)),A=JSON.parse(fs.readFileSync(S+`fr/out/${p}/all.json`)).sort((a,b)=>a.t-b.t),real=JSON.parse(fs.readFileSync(S+`fr/out/${p}/bt-out/.runs/q_sretest=1&rwide=1.json`)).filter(t=>t.side==='SHORT'),M=T.buildBtcMom(D.k['BTCUSDT:15m']),C={},st=D.testStart;
const g=s=>C[s]||(C[s]=(()=>{const k=D.k[s+':15m'],f=JSON.parse(fs.readFileSync(S+`fr/fund/${s}-fund.json`));return{h:k.map(x=>+x[2]),l:k.map(x=>+x[3]),c:k.map(x=>+x[4]),v:k.map(x=>+x[5]),ct:k.map(x=>x[6]),ix:new Map(k.map((x,i)=>[x[6],i])),f}})());
const crt=(en,stop,lv,a,cap)=>{const R=stop-en,b=.15*a,n=lv.filter(x=>x>en&&stop<x+b&&x+b-stop<=.5*R+b);if(!n.length)return stop;const s=Math.max(...n)+b;return(s-en)/en*100>cap?stop:s;};
for(const x of A){const c=g(x.sym),i=x.i=c.ix.get(x.t),nb=Math.min(480,i-4);let w=null;try{w=x.sym==='BTCUSDT'?1:nb>=200?M.weight(c.ct,c.c,i,nb,4):null}catch(e){}x.w=Number.isFinite(w)?Math.max(.2,w):1.2;x.vol=T.dayVolAt(c.c,c.v,i,Q)||0;}
const one=(x,o)=>{const c=g(x.sym),en=x.en,n=c.c.length-1;let r0=x.r0,stop=x.s0,z=x.z>0?x.z:x.rk;
 if(o.k!==3){const f=o.k/2.5;r0=Math.max(x.ref?x.ref-en+.1*x.a:0,o.k*x.a);if(r0/en*100<.9*f)r0=en*.009*f;if(r0/en*100>3*f)return null;stop=en+r0;z=r0;}
 if(!o.crt){if(x.st!==x.s0&&Math.abs(x.z-x.r0)<1e-9*en)z=r0;}else stop=o.k===3?x.st:crt(en,stop,x.lv,x.a,3*o.k/2.5);
 const rk=stop-en;if(o.rs)z=rk;const t1=en-o.t1*r0,t3=en-o.t3*r0;let left=1,got=0,gr=0,cur=stop,tp=0,e=-1,low=en,fj=[],R1=1;
 // got = money per coin; gr = the replay's own R (TP1 = 1R, TP3 = 3R, full stop = -1R)
 for(let j=x.i+1;j<=n;j++){fj=j;if(o.ts&&!tp&&j-x.i>o.ts){got+=left*(en-c.c[j-1]);gr+=left*(en-c.c[j-1])/rk;e=j-1;break;}
  if(c.h[j]>=cur){got+=left*(en-cur);gr+=left*(en-cur)/rk;e=j;break;}
  if(!tp&&c.l[j]<=t1){tp=j;got+=o.w*(en-t1);gr+=o.w*o.t1;left=1-o.w;if(left<=1e-9){e=j;break;}if(o.be)cur=Math.min(cur,en);}
  if(c.l[j]<=t3){got+=left*(en-t3);gr+=left*o.t3;e=j;break;}
  low=Math.min(low,c.l[j]);if(o.tr&&tp)cur=Math.min(cur,low+o.tr*r0);}
 const res={i:x.i,e:e<0?n:e,open:e<0};if(e<0)return res;const a=x.t+2000,b=c.ct[e]+2000;let fu=0;const f=c.f;let lo=0,hi=f.length;while(lo<hi){const m=lo+hi>>1;if(f[m][0]>a)hi=m;else lo=m+1;}
 for(let q=lo;q<f.length&&f[q][0]<=b;q++)fu+=f[q][1]*(tp&&c.ct[tp]<f[q][0]?1-o.w:1);
 const cost=.0014*en;return Object.assign(res,{r:gr-cost/rk,m:(got-cost+fu*en)/z,g:(got-cost)/z,K:rk/z});};
const out={},F=new Map();
const every=[];for(const[n,q]of Object.entries(V)){const bl={},O=[],os={...L,...q.s},or={...L,k:4,...q.r};for(const x of A){const rt=x.k==='RETEST',y0=n==='LIVE NOW'?one(x,rt?or:os):null;if(y0&&!y0.open&&x.t>=st&&x.vol>=3e7)every.push([x.sym,x.t,+y0.m.toFixed(4),y0.e-x.i,rt?1:0,F.get(x.sym+x.t)||null,+y0.g.toFixed(4)]);
 if((q.no==='SMA'&&!rt)||(q.no==='RETEST'&&rt)||x.i<=(bl[x.sym]??-1))continue;const y=y0||one(x,rt?or:os);if(!y)continue;bl[x.sym]=y.open?1e9:y.e+16;if(!y.open&&x.t>=st)O.push([x.t,g(x.sym).ct[y.e],x.sym,+y.m.toFixed(4),+y.g.toFixed(4),+x.w.toFixed(3),x.vol,rt?1:0,+y.K.toFixed(3)]);}out[n]=O;}
const mine=new Map(out['LIVE NOW'].map(q=>[q[2]+q[0],q])),R=real.filter(t=>t.t>=st&&t.r!==null);let same=0,miss=0,df=[];for(const t of R){const m=mine.get(t.sym+t.t);if(!m){miss++;continue;}if(Math.abs(m[4]-t.r)<.011&&m[1]===t.e)same++;else df.push([t.sym,t.kind,t.r,m[4],(t.e-m[1])/Q]);}
console.log(p,'real',R.length,'mine',mine.size,'same',same,'missing',miss,JSON.stringify(df.slice(0,2)));const old=JSON.parse(fs.readFileSync(S+`fr/out/${p}/bt-out/.runs/q_sretest=1&rwide=0.json`)).filter(t=>t.side==='SHORT'&&t.t>=st&&t.r!==null),mo=new Map(out['retests 3 ATR'].map(q=>[q[2]+q[0],q]));console.log(' 3 ATR',old.length,'same',old.filter(t=>{const q=mo.get(t.sym+t.t);return q&&Math.abs(q[4]-t.r)<.011}).length);
const allr={};for(const[n,q]of Object.entries(V)){if(!q.r)continue;const o={...L,k:4,...q.r};allr[n]=A.filter(x=>x.k==='RETEST'&&x.t>=st&&x.vol>=3e7).map(x=>{const y=one(x,o),b=one(x,{...L,k:4});return y&&b&&!y.open&&!b.open?[x.t,+y.m.toFixed(4),+b.m.toFixed(4),y.e-x.i]:null}).filter(Boolean);}
fs.writeFileSync(S+`fr/s10-${p}.json`,JSON.stringify({out,every,allr,used:D.syms.length}));}
