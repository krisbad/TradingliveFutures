// PLAN67.md. node line67.js 0..3 | sum
const M='/tmp/claude-0/s/494995305818/scratchpad/mid/',fs=require('fs'),Q=9e5,A0=Date.UTC(2022,0,1),Y1=Date.UTC(2025,0,1),Z=Date.UTC(2026,11,1),C=.0014,SL=.001,KN=['0 like live: 20-candle low','1 EMA50','2 day average','3 support, two touches','4 rising trend line','5 box','6 second retest','7 big red candle','8 quiet retest'];
function events(r){const{o,h,l,c,v,n,t0}=r,A=new Float64Array(n),E=KN.map(()=>[]),off=Math.round(t0/Q);let s=0;const tr=i=>i?Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])):h[i]-l[i];for(let i=0;i<n;i++){s+=tr(i);if(i>=14)s-=tr(i-14);A[i]=s/14;}
 let e20=c[0],e50=c[0],e200=c[0],s800=0,b50=0,bv=0,pv=0,vv=0;const ok=new Uint8Array(n),dq=[],hi=[],piv=[];const add=(k,i)=>{if(ok[i])E[k].push(i);},fail=(i,L)=>h[i]>=L-.3*A[i]&&c[i]<o[i]&&c[i]<L;
 // break-and-retest machine: line(i) = level at candle i
 const mk=(k,win,cond)=>({k,win,cond,L:null,b:0,away:0}),R={0:mk(0,6),3:mk(3,24),4:mk(4,24),5:mk(5,24),8:mk(8,24,(i,b)=>v[i]<.5*v[b])};let second=null;
 const step=(m,i,nl)=>{if(m.L){const L=m.L(i);if(i-m.b>m.win||c[i]>L+.5*A[i])m.L=null;else{if(m.away&&fail(i,L)&&(!m.cond||m.cond(i,m.b))){add(m.k,i);const z=m.L;m.L=null;if(m.k===0)second={L:z(i),i};return;}if(l[i]<=L-.5*A[i])m.away=1;}}
  if(!m.L&&nl){const L=nl(i);if(c[i]<L&&c[i-1]>=nl(i-1)){m.L=nl;m.b=i;m.away=l[i]<=L-.5*A[i]?1:0;}}};
 let big=null;for(let i=1;i<n;i++){e20+=(c[i]-e20)*2/21;e50+=(c[i]-e50)*2/51;e200+=(c[i]-e200)*2/201;s800+=c[i];if(i>800)s800-=c[i-800];ok[i]=i>800&&e20<e50&&e50<e200&&c[i]<s800/800?1:0;
  // 1 EMA50
  if(b50>=24&&fail(i,e50))add(1,i);b50=c[i]<e50?b50+1:0;
  // 2 day average
  const g=(i+off)%96;if(g===0){pv=0;vv=0;bv=0;}pv+=v[i]*(h[i]+l[i]+c[i])/3;vv+=v[i];const w=pv/vv;if(g>=16&&bv>=8&&fail(i,w))add(2,i);bv=c[i]<w?bv+1:0;
  // second retest, before the machine makes a new first one
  if(second){if(i-second.i>24||c[i]>second.L+.5*A[i])second=null;else if(i-second.i>=2&&fail(i,second.L)){add(6,i);second=null;}}
  const lo=dq.length?l[dq[0]]:NaN;if(i>=20){const L=lo,f=x=>L;if(L===L){step(R[0],i,f);step(R[8],i,f);}}
  // swing lows known 4 candles later
  if(i>=8){const p=i-4;let y=true;for(let q=p-4;q<=p+4&&y;q++)if(q!==p&&(l[q]<l[p]||(l[q]===l[p]&&q<p)))y=false;if(y){piv.push(p);if(piv.length>12)piv.shift();}}
  let two=null,line=null;const b=piv[piv.length-1];if(b!==undefined&&i-b<=96){for(let q=piv.length-2;q>=0&&!two;q--){const a=piv[q];if(b-a>96)break;if(b-a>=8&&Math.abs(l[a]-l[b])<=.5*A[i]){const L=Math.min(l[a],l[b]);two=()=>L;}}const a=piv[piv.length-2];if(a!==undefined&&b-a>=8&&b-a<=96&&l[b]>l[a]){const m=(l[b]-l[a])/(b-a);line=x=>l[a]+m*(x-a);}}
  step(R[3],i,two);step(R[4],i,line);
  // box of the 32 candles before this one
  let box=null;if(i>=33&&hi.length){const H=h[hi[0]];let B=1/0;for(let q=i-32;q<i;q++)if(l[q]<B)B=l[q];if(H-B<=5*A[i-1])box=()=>B;}step(R[5],i,box);
  // 7 big red candle
  if(big){if(i-big.i>24||c[i]>big.m+.5*A[i])big=null;else{if(big.away&&fail(i,big.m)){add(7,i);big=null;}else if(l[i]<=big.c-.5*A[i])big.away=1;}}
  if(!big&&o[i]-c[i]>=2*A[i-1])big={i,m:(o[i]+c[i])/2,c:c[i],away:0};
  while(dq.length&&dq[0]<=i-20)dq.shift();while(dq.length&&l[dq[dq.length-1]]>=l[i])dq.pop();dq.push(i);while(hi.length&&hi[0]<=i-32)hi.shift();while(hi.length&&h[hi[hi.length-1]]<=h[i])hi.pop();hi.push(i);}
 return{E,A};}
module.exports={events};
if(require.main===module&&process.argv[2]!=='sum'){const L=require(M+'lib15.js'),P=+process.argv[2],no=new Set(fs.readFileSync(M+'../notcoin.txt','utf8').split(/\s+/)),uni=JSON.parse(fs.readFileSync(M+'m15/uni.json')).uni,RK={},out=[];for(const m in uni){RK[m]={};uni[m].filter(s=>!no.has(s)).forEach((s,i)=>RK[m][s]=i);}let ck=0,n2=0,sd=P+3;const rnd=()=>(sd=(Math.imul(sd,1103515245)+12345&2147483647))/2147483648;
 L.syms.slice().sort().forEach((s,si)=>{if(si%4!==P||no.has(s))return;let fu=[];try{fu=JSON.parse(fs.readFileSync(M+'fut/'+s+'.fund'));}catch(e){}
  for(const r of L.series(s,L.all)){const{o,h,l,c,n,t0}=r;if(n<3000)continue;const{E,A}=events(r),cs=new Float64Array(n+1);for(let i=0;i<n;i++)cs[i+1]=cs[i]+c[i];
   // short at the open of candle i; X 0 = H, 1 = B
   const trade=(i,X,chk)=>{if(i<100||i+96>=n)return null;const e=o[i];let R;if(X)R=Math.min(.048,Math.max(.0144,4*A[i-1]/e));else{let a=0;for(let j=i-96;j<i;j+=4){const H=Math.max(h[j],h[j+1],h[j+2],h[j+3]),B=Math.min(l[j],l[j+1],l[j+2],l[j+3]),p=c[j-1];a+=Math.max(H-B,Math.abs(H-p),Math.abs(B-p))/24;}R=Math.max(3*a/e,.006);}if(!(R<.6))return null;
    const T=X?[[1,.6],[3,.4]]:[[1,1/3],[2,1/3],[3,1/3]],at=x=>(1-x/e)/R;let k=0,st=-1,got=0,left=1,j=i;for(;j<i+96;j++){if(at(h[j])<=st+1e-9){got+=left*(Math.min(st,at(o[j]))-SL/R);left=0;break;}while(k<T.length&&at(l[j])>=T[k][0]-1e-9){got+=T[k][0]*T[k][1];left-=T[k][1];k++;}if(k===T.length){left=0;break;}if(k)st=k-1;}if(j===i+96){j--;got+=left*at(c[j]);}
    const t=t0+i*Q;let f=0,x0=0,z=fu.length;while(x0<z){const m=x0+z>>1;if(fu[m][0]<=t+6e4)x0=m+1;else z=m;}for(;x0<fu.length&&fu[x0][0]<=t0+(j+1)*Q;x0++)f+=fu[x0][1];
    if(chk){const D=e*R,qty=1000/D;let q=qty,cash=0,S0=e+D,x=i,d1=0,d2=0,d3=0;while(q>qty*1e-9){if(x===i+96){cash-=q*c[x-1];q=0;break;}if(h[x]>=S0-1e-9*D){cash-=q*(Math.max(S0,o[x])+SL*e);q=0;break;}if(!d1&&l[x]<=e-D+1e-9*D){d1=1;const y=qty*(X?.6:1/3);cash-=y*(e-D);q-=y;}if(!X&&!d2&&l[x]<=e-2*D+1e-9*D){d2=1;cash-=qty/3*(e-2*D);q-=qty/3;}if(!d3&&l[x]<=e-3*D+1e-9*D){d3=1;const y=qty*(X?.4:1/3);cash-=y*(e-3*D);q-=y;}if(d1)S0=e;if(d2)S0=e-D;x++;}n2++;ck+=Math.abs((cash+qty*e)/1000-got)<1e-6;}
    return[+(got-(C-f)/R).toFixed(4),+(C/R).toFixed(4),t0+(j+1)*Q];};
   E.forEach((l0,k)=>{let last=-1e9;for(const i of l0){if(i-last<96||i<800)continue;last=i;const t=t0+(i+1)*Q;if(t<A0||t>=Z)continue;const rk=RK[L.mOf(t)]?.[s];if(rk===undefined||rk>=120)continue;const dn=c[i]<(cs[i+1]-cs[i-799])/800?1:0;
    for(const X of[0,1]){const x=trade(i+1,X,1);if(!x)continue;const z=[];for(let q=0;q<20&&z.length<8;q++){const y=trade(i+1+Math.round((rnd()-.5)*2*1344),X);if(y)z.push(y[0]);}out.push([k*2+X,t,si,rk,x[0],x[1],x[2],z,dn]);}}});}});
 fs.writeFileSync(M+`r67-${P}.json`,JSON.stringify(out));console.log(P,out.length,'trades, counted twice',ck,'of',n2);process.exit();}
if(require.main===module){const D=[0,1,2,3].flatMap(p=>JSON.parse(fs.readFileSync(M+`r67-${p}.json`))),f=(v,d=3)=>(v>=0?'+':'')+v.toFixed(d),W=6048e5,st=(l,k=0)=>{const n=l.length;if(!n)return{n,m:0,t:0};const m=l.reduce((a,x)=>a+x[4]-k*x[5],0)/n,w={};for(const x of l){const q=Math.floor(x[1]/W);w[q]=(w[q]||0)+x[4]-k*x[5]-m;}return{n,m,t:m*n/Math.sqrt(Object.values(w).reduce((a,x)=>a+x*x,0))};};
 const acc=l=>{let op=[],s=0,n=0,pk=0,d=0;for(const x of[...l].sort((a,b)=>a[1]-b[1]||a[3]-b[3])){op=op.filter(e=>e>x[1]);if(op.length>=4)continue;op.push(x[6]);s+=x[4];n++;pk=Math.max(pk,s);d=Math.max(d,pk-s);}return[s,n,d];};
 const V=[];for(let k=0;k<KN.length;k++)for(const X of[0,1])for(const F of[0]){const l=D.filter(x=>x[0]===k*2+X&&(!F||x[8])),a=l.filter(x=>x[3]<40&&x[1]<Y1),b=l.filter(x=>x[3]<40&&x[1]>=Y1),o=l.filter(x=>x[3]>=40);V.push({k,n:`${KN[k]}, ${X?'B 60/40':'H thirds'}${F?', trend down':''}`,a,b,o,A:st(a),B:st(b),O:st(o)});}
 V.sort((x,y)=>y.A.t-x.A.t);console.log('version                               coins 1-40 2022-24: trades, R each, t | 2025-26 | coins 41-120 | coins 1-40 by year');const g=s=>`${String(s.n).padStart(5)} ${f(s.m)} ${s.t.toFixed(1).padStart(4)}`;for(const v of V)console.log(`${v.n.padEnd(38)} ${g(v.A)} | ${g(v.B)} | ${g(v.O)} | `+[2022,2023,2024,2025,2026].map(y=>f([...v.a,...v.b].filter(x=>new Date(x[1]).getUTCFullYear()===y).reduce((a,x)=>a+x[4],0),0).padStart(4)).join(' '));
 const p=V.find(v=>v.k&&v.A.n>=200&&v.A.m>0);if(!p)console.log('\nNONE plus on 2022-24: FAILED');else{const G=[...p.b,...p.o].filter(x=>x[7].length),e=G.map(x=>x[4]-x[7].reduce((u,v)=>u+v,0)/x[7].length);let s=5,w=0;const r=()=>(s=(Math.imul(s,1103515245)+12345&2147483647))/2147483648;for(let q=0;q<1000;q++){let a=0;for(let i=0;i<e.length;i++)a+=e[Math.floor(r()*e.length)];w+=a>0;}
  const d1=st(p.b,1),d2=st(p.o,1),c1=acc(p.b),c2=acc(p.o),c0=acc(p.a),m=[p.B.m>0&&p.B.t>=1.5,p.O.m>0&&p.O.t>=2,d1.m>0&&d2.m>0,w>=950,c1[0]>0&&c2[0]>0],q=x=>`${f(x[0],0)}R (${x[1]} tr, fall ${x[2].toFixed(0)})`;
  console.log(`\nPICK ${p.n}\ndouble costs ${f(d1.m)} | ${f(d2.m)}R each; better than random times in ${(w/10).toFixed(0)}%, by ${f(e.reduce((a,x)=>a+x,0)/e.length)}R; account 4 open, 2022-24 ${q(c0)} | 2025-26 ${q(c1)} | coins 41-120 ${q(c2)}\nMARKS ${m.join(' ')} ${m.every(Boolean)?'PASS':'FAILED'}`);}}
