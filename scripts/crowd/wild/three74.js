// PLAN74.md. node three74.js 0..3 | sum
const M='/tmp/claude-0/s/494995305818/scratchpad/mid/',fs=require('fs'),Q=9e5,A0=Date.UTC(2022,0,1),Y1=Date.UTC(2025,0,1),Z=Date.UTC(2026,11,1),C=.0014,SL=.001,KN=['0 live-like retest','1 BTC retest, late coins','2 BTC retest, weak coins','3 BTC and coin retest','4 retest on the BTC chart','5 both charts retest','6 again after the stop','7 trap after the retest'],RD=k=>k<4?74:k<6?75:76;
const atr=(h,l,c,n)=>{const A=new Float64Array(n);let s=0;const tr=i=>i?Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])):h[i]-l[i];for(let i=0;i<n;i++){s+=tr(i);if(i>=14)s-=tr(i-14);A[i]=s/14;}return A;};
// live-like retests of one chart: ev = [candle, line], br[i] = 1 when candle i closed under the low of the 20 before
function retests({o,h,l,c,n}){const A=atr(h,l,c,n),ev=[],br=new Uint8Array(n);let e20=c[0],e50=c[0],e200=c[0],s8=0,m=null;const dq=[];
 for(let i=0;i<n;i++){if(i){e20+=(c[i]-e20)*2/21;e50+=(c[i]-e50)*2/51;e200+=(c[i]-e200)*2/201;}s8+=c[i];if(i>=800)s8-=c[i-800];const ok=i>800&&e20<e50&&e50<e200&&c[i]<s8/800;
  if(m){const L=m.L;if(i-m.b>6||c[i]>L+.5*A[i])m=null;else if(m.a&&h[i]>=L-.3*A[i]&&c[i]<o[i]&&c[i]<L){if(ok)ev.push([i,L]);m=null;}else if(l[i]<=L-.5*A[i])m.a=1;}
  if(i>=20){const L=l[dq[0]];if(c[i]<L){br[i]=1;if(!m&&c[i-1]>=L)m={L,b:i,a:l[i]<=L-.5*A[i]?1:0};}}
  while(dq.length&&dq[0]<=i-20)dq.shift();while(dq.length&&l[dq[dq.length-1]]>=l[i])dq.pop();dq.push(i);}
 return{ev,br,A};}
// btc = Bitcoin's candles from the same t0 (NaN where missing), be = its retest candles
function events(r,btc,be){const{h,l,c,n}=r,{ev,br,A}=retests(r),E=KN.map(()=>[]),own=new Uint8Array(n);for(const[i]of ev){E[0].push(i);for(let j=i;j<Math.min(n,i+8);j++)own[j]=1;}
 const lb=new Int32Array(n);let q=-1e9;for(let i=0;i<n;i++){if(br[i])q=i;lb[i]=i-q;}
 if(btc){for(const i of be){if(i<44||i>=n)continue;E[lb[i]<24?2:1].push(i);if(own[i])E[3].push(i);}
  const x={n,o:r.o.map((v,i)=>v/btc.o[i]),h:h.map((v,i)=>v/btc.c[i]),l:l.map((v,i)=>v/btc.c[i]),c:c.map((v,i)=>v/btc.c[i])};for(let i=0;i<n;i++){x.h[i]=Math.max(x.h[i],x.o[i],x.c[i]);x.l[i]=Math.min(x.l[i],x.o[i],x.c[i]);}
  for(const[i]of retests(x).ev){E[4].push(i);if(own[i])E[5].push(i);}}
 for(const[i,L]of ev){const S=c[i]+4*A[i];let j=i+1;for(;j<n&&j<=i+96&&h[j]<S;j++);if(j<n&&j<=i+96)for(let k=j+1;k<n&&k<=j+48;k++)if(c[k]<L){E[6].push(k);break;}
  for(j=i+1;j<n&&j<=i+24;j++)if(c[j]>L+.5*A[j]){for(let k=j+1;k<n&&k<=j+24;k++)if(c[k]<L-.5*A[k]){E[7].push(k);break;}break;}}
 E.forEach(e=>e.sort((a,b)=>a-b));return{E,A};}
const btcFor=(B,r)=>{const b=B.find(b=>b.t0<=r.t0&&b.t0+b.n*Q>=r.t0+r.n*Q);if(!b)return null;const k=Math.round((r.t0-b.t0)/Q);return{o:b.o.slice(k,k+r.n),c:b.c.slice(k,k+r.n),e:b.e.filter(i=>i>=k&&i<k+r.n).map(i=>i-k)};};
module.exports={events,retests,btcFor};
if(require.main===module&&process.argv[2]!=='sum'){const L=require(M+'lib15.js'),P=+process.argv[2],no=new Set(fs.readFileSync(M+'../notcoin.txt','utf8').split(/\s+/)),uni=JSON.parse(fs.readFileSync(M+'m15/uni.json')).uni,RK={},out=[];for(const m in uni){RK[m]={};uni[m].filter(s=>!no.has(s)).forEach((s,i)=>RK[m][s]=i);}let ck=0,n2=0,sd=P+3;const rnd=()=>(sd=(Math.imul(sd,1103515245)+12345&2147483647))/2147483648;
 const BT=L.series('BTCUSDT',L.all).map(b=>({...b,e:retests(b).ev.map(x=>x[0])}));let nob=0;
 L.syms.slice().sort().forEach((s,si)=>{if(si%4!==P||no.has(s))return;let fu=[];try{fu=JSON.parse(fs.readFileSync(M+'fut/'+s+'.fund'));}catch(e){}
  for(const r of L.series(s,L.all)){const{o,h,l,c,n,t0}=r;if(n<3000)continue;const B0=btcFor(BT,r),{E,A}=events(r,B0,B0&&B0.e),cs=new Float64Array(n+1);for(let i=0;i<n;i++)cs[i+1]=cs[i]+c[i];
   // short at the open of candle i; X 0 = H, 1 = B
   const trade=(i,X,chk)=>{if(i<100||i+96>=n)return null;const e=o[i];let R;if(X)R=Math.min(.048,Math.max(.0144,4*A[i-1]/e));else{let a=0;for(let j=i-96;j<i;j+=4){const H=Math.max(h[j],h[j+1],h[j+2],h[j+3]),B=Math.min(l[j],l[j+1],l[j+2],l[j+3]),p=c[j-1];a+=Math.max(H-B,Math.abs(H-p),Math.abs(B-p))/24;}R=Math.max(3*a/e,.006);}if(!(R<.6))return null;
    const T=X?[[1,.6],[3,.4]]:[[1,1/3],[2,1/3],[3,1/3]],at=x=>(1-x/e)/R;let k=0,st=-1,got=0,left=1,j=i;for(;j<i+96;j++){if(at(h[j])<=st+1e-9){got+=left*(Math.min(st,at(o[j]))-SL/R);left=0;break;}while(k<T.length&&at(l[j])>=T[k][0]-1e-9){got+=T[k][0]*T[k][1];left-=T[k][1];k++;}if(k===T.length){left=0;break;}if(k)st=k-1;}if(j===i+96){j--;got+=left*at(c[j]);}
    const t=t0+i*Q;let f=0,x0=0,z=fu.length;while(x0<z){const m=x0+z>>1;if(fu[m][0]<=t+6e4)x0=m+1;else z=m;}for(;x0<fu.length&&fu[x0][0]<=t0+(j+1)*Q;x0++)f+=fu[x0][1];
    if(chk){const D=e*R,qty=1000/D;let q=qty,cash=0,S0=e+D,x=i,d1=0,d2=0,d3=0;while(q>qty*1e-9){if(x===i+96){cash-=q*c[x-1];q=0;break;}if(h[x]>=S0-1e-9*D){cash-=q*(Math.max(S0,o[x])+SL*e);q=0;break;}if(!d1&&l[x]<=e-D+1e-9*D){d1=1;const y=qty*(X?.6:1/3);cash-=y*(e-D);q-=y;}if(!X&&!d2&&l[x]<=e-2*D+1e-9*D){d2=1;cash-=qty/3*(e-2*D);q-=qty/3;}if(!d3&&l[x]<=e-3*D+1e-9*D){d3=1;const y=qty*(X?.4:1/3);cash-=y*(e-3*D);q-=y;}if(d1)S0=e;if(d2)S0=e-D;x++;}n2++;ck+=Math.abs((cash+qty*e)/1000-got)<1e-6;}
    return[+(got-(C-f)/R).toFixed(4),+(C/R).toFixed(4),t0+(j+1)*Q];};
   E.forEach((l0,k)=>{let last=-1e9;for(const i of l0){if(i-last<96||i<800)continue;last=i;const t=t0+(i+1)*Q;if(t<A0||t>=Z)continue;const rk=RK[L.mOf(t)]?.[s];if(rk===undefined||rk>=120)continue;const dn=c[i]<(cs[i+1]-cs[i-799])/800?1:0;
    for(const X of[0,1]){const x=trade(i+1,X,1);if(!x)continue;const z=[];for(let q=0;q<20&&z.length<8;q++){const y=trade(i+1+Math.round((rnd()-.5)*2*1344),X);if(y)z.push(y[0]);}out.push([k*2+X,t,si,rk,x[0],x[1],x[2],z,dn]);}}});}});
 fs.writeFileSync(M+`r74-${P}.json`,JSON.stringify(out));console.log(P,out.length,'trades, counted twice',ck,'of',n2);process.exit();}
if(require.main===module){const D=[0,1,2,3].flatMap(p=>JSON.parse(fs.readFileSync(M+`r74-${p}.json`))),f=(v,d=3)=>(v>=0?'+':'')+v.toFixed(d),W=6048e5,st=(l,k=0)=>{const n=l.length;if(!n)return{n,m:0,t:0};const m=l.reduce((a,x)=>a+x[4]-k*x[5],0)/n,w={};for(const x of l){const q=Math.floor(x[1]/W);w[q]=(w[q]||0)+x[4]-k*x[5]-m;}return{n,m,t:m*n/Math.sqrt(Object.values(w).reduce((a,x)=>a+x*x,0))};};
 const acc=l=>{let op=[],s=0,n=0,pk=0,d=0;for(const x of[...l].sort((a,b)=>a[1]-b[1]||a[3]-b[3])){op=op.filter(e=>e>x[1]);if(op.length>=4)continue;op.push(x[6]);s+=x[4];n++;pk=Math.max(pk,s);d=Math.max(d,pk-s);}return[s,n,d];};
 const V=[];for(let k=0;k<KN.length;k++)for(const X of[0,1])for(const F of[0]){const l=D.filter(x=>x[0]===k*2+X&&(!F||x[8])),a=l.filter(x=>x[3]<40&&x[1]<Y1),b=l.filter(x=>x[3]<40&&x[1]>=Y1),o=l.filter(x=>x[3]>=40);V.push({k,n:`${KN[k]}, ${X?'B 60/40':'H thirds'}${F?', trend down':''}`,a,b,o,A:st(a),B:st(b),O:st(o)});}
 V.sort((x,y)=>y.A.t-x.A.t);console.log('version                               coins 1-40 2022-24: trades, R each, t | 2025-26 | coins 41-120 | coins 1-40 by year');const g=s=>`${String(s.n).padStart(5)} ${f(s.m)} ${s.t.toFixed(1).padStart(4)}`;for(const v of V)console.log(`${v.n.padEnd(38)} ${g(v.A)} | ${g(v.B)} | ${g(v.O)} | `+[2022,2023,2024,2025,2026].map(y=>f([...v.a,...v.b].filter(x=>new Date(x[1]).getUTCFullYear()===y).reduce((a,x)=>a+x[4],0),0).padStart(4)).join(' '));
 for(const rd of[74,75,76]){const p=V.find(v=>v.k&&RD(v.k)===rd&&v.A.n>=200&&v.A.m>0);console.log('\nROUND '+rd);if(!p)console.log('NONE plus on 2022-24: FAILED');else{const G=[...p.b,...p.o].filter(x=>x[7].length),e=G.map(x=>x[4]-x[7].reduce((u,v)=>u+v,0)/x[7].length);let s=5,w=0;const r=()=>(s=(Math.imul(s,1103515245)+12345&2147483647))/2147483648;for(let q=0;q<1000;q++){let a=0;for(let i=0;i<e.length;i++)a+=e[Math.floor(r()*e.length)];w+=a>0;}
  const d1=st(p.b,1),d2=st(p.o,1),c1=acc(p.b),c2=acc(p.o),c0=acc(p.a),m=[p.B.m>0&&p.B.t>=1.5,p.O.m>0&&p.O.t>=2,d1.m>0&&d2.m>0,w>=950,c1[0]>0&&c2[0]>0],q=x=>`${f(x[0],0)}R (${x[1]} tr, fall ${x[2].toFixed(0)})`;
  console.log(`PICK ${p.n}\ndouble costs ${f(d1.m)} | ${f(d2.m)}R each; better than random times in ${(w/10).toFixed(0)}%, by ${f(e.reduce((a,x)=>a+x,0)/e.length)}R; account 4 open, 2022-24 ${q(c0)} | 2025-26 ${q(c1)} | coins 41-120 ${q(c2)}\nMARKS ${m.join(' ')} ${m.every(Boolean)?'PASS':'FAILED'}`);}}}
