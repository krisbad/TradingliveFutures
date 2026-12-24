// exits for retest shorts, own replay of every setup of the real bot code; R as the replay counts it (new stop = 1R) and in real money (size from the old stop distance = 1R)
const fs=require('fs'),S='/tmp/claude-0/s/494995305818/scratchpad/',T=require(S+'rel2/api/scan.js').__test,Q=9e5;
const L={k:3,w:.6,t1:1,t3:3,be:1,ts:0,tr:0,crt:1};
const V={live:{},'stop 2':{k:2},'stop 2.5':{k:2.5},'stop 3.5':{k:3.5},'stop 4':{k:4},'stop 5':{k:5},'0% at TP1':{w:0},'30% at TP1':{w:.3},'80% at TP1':{w:.8},'100% at TP1':{w:1},'TP3 at 2R':{t3:2},'TP3 at 4R':{t3:4},'TP3 at 5R':{t3:5},'TP1 at 0.75R':{t1:.75},'TP1 at 1.5R':{t1:1.5},'stop stays':{be:0},'trail 1R':{tr:1,t3:99},'trail 2R':{tr:2,t3:99},'out 12 h':{ts:48},'out 24 h':{ts:96},'no CRT move':{crt:0},
 'ALL no CRT move':{crt:0,all:1},'ALL size on real stop':{rs:1,all:1},'ALL no CRT, real size':{crt:0,rs:1,all:1}};
if(process.env.R2){for(const n in V)if(n!=='live')delete V[n];for(const[n,q]of Object.entries({'ALL live':{},'ALL plain 3':{k:3.0001},'ALL stop 4':{k:4},'ALL stop 5':{k:5},'ALL stop 6':{k:6},'ALL stop 4, 0% TP1':{k:4,w:0},'ALL stop 4, 30% TP1':{k:4,w:.3},'ALL stop 5, 0% TP1':{k:5,w:0},'ALL stop 5, 30% TP1':{k:5,w:.3},'ALL stop 4, TP3 4R':{k:4,t3:4},'ALL stop 4, no CRT':{k:4,crt:0},'ALL stop 5, no CRT':{k:5,crt:0}}))V[n]={...q,all:1};}
for(const p of process.argv.slice(2)){const D=JSON.parse(fs.readFileSync(S+`flt2/${p}/bt-cache/15m-80d-top40.json`)),A=JSON.parse(fs.readFileSync(S+`flt/x-${p}/all.json`)).sort((a,b)=>a.t-b.t),real=JSON.parse(fs.readFileSync(S+`flt2/${p}/bt-out/.runs/q_sretest=1.json`)).filter(t=>t.side==='SHORT'),M=T.buildBtcMom(D.k['BTCUSDT:15m']),C={},st=D.testStart;
const g=s=>C[s]||(C[s]=(()=>{const k=D.k[s+':15m'],f=JSON.parse(fs.readFileSync(S+`bt/bt-cache/slow/${s}-fund.json`));return{h:k.map(x=>+x[2]),l:k.map(x=>+x[3]),c:k.map(x=>+x[4]),v:k.map(x=>+x[5]),ct:k.map(x=>x[6]),ix:new Map(k.map((x,i)=>[x[6],i])),f}})());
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
 const cost=.0014*en;return Object.assign(res,{r:gr-cost/rk,m:(got-cost+fu*en)/z,K:rk/z});};
const out={},all={};for(const[n,q]of Object.entries(V)){const bl={},O=[];const o={...L,...q},base=q.all?{...L,...q}:L;for(const x of A){if(x.i<=(bl[x.sym]??-1))continue;const y=one(x,x.k==='RETEST'?o:base);if(!y)continue;bl[x.sym]=y.open?1e9:y.e+16;if(!y.open&&x.t>=st)O.push([x.t,g(x.sym).ct[y.e],x.sym,+y.m.toFixed(4),+y.r.toFixed(4),+x.w.toFixed(3),x.vol,x.k==='RETEST'?1:0,+y.K.toFixed(3)]);}
 out[n]=O;all[n]=A.filter(x=>(q.all||x.k==='RETEST')&&x.t>=st&&x.vol>=3e7).map(x=>{const y=one(x,o);return y&&!y.open?[x.t+x.sym,+y.m.toFixed(4),y.e-x.i]:null}).filter(Boolean);}
const mine=new Map(out.live.map(q=>[q[2]+q[0],q])),R=real.filter(t=>t.t>=st&&t.r!==null);let same=0,miss=0,df=[];for(const t of R){const m=mine.get(t.sym+t.t);if(!m){miss++;continue;}if(Math.abs(m[4]-t.r)<.011&&m[1]===t.e)same++;else df.push([t.sym,t.kind,t.r,m[4],(t.e-m[1])/Q]);}
console.log(p,'real',R.length,'mine',mine.size,'same',same,'missing',miss,JSON.stringify(df.slice(0,2)));fs.writeFileSync(S+`flt/s${process.env.R2?7:6}-${p}.json`,JSON.stringify({out,all}));}
