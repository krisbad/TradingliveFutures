// PLAN123.md: doji as an entry. node doji124.js 0..3 | sum
const M='/tmp/claude-0/s/494995305818/scratchpad/mid/',fs=require('fs'),Q=9e5,A0=Date.UTC(2022,0,1),Y1=Date.UTC(2025,0,1),Z=Date.UTC(2026,11,1),C=.0014,SL=.001;
const KN=['124 e long-wick doji, with the trend','124 f long-wick doji at the 24 h extreme','124 g doji after 3 candles, then broken','124 h as g, with the trend'],TG=[1.5,3];
// signals of one coin: S[kind] = [[candle, side -1 short | 1 buy]]
function signals(r){const{o,h,l,c,n}=r,S=KN.map(()=>[]),cs=new Float64Array(n+1),A=new Float64Array(n);let q=0;const tr=i=>i?Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])):h[i]-l[i];for(let i=0;i<n;i++){cs[i+1]=cs[i]+c[i];q+=tr(i);if(i>=14)q-=tr(i-14);A[i]=q/14;}
 const dj=i=>h[i]-l[i]>=.5*A[i]&&h[i]>l[i]&&Math.abs(c[i]-o[i])<=.1*(h[i]-l[i]);
 for(let i=820;i<n;i++){const up=c[i]>(cs[i+1]-cs[i-799])/800,D=dj(i),P=dj(i-1);if(!D&&!P)continue;for(const d of[-1,1]){const T=d>0?up:!up;
  if(D&&(d<0?h[i]-Math.max(o[i],c[i]):Math.min(o[i],c[i])-l[i])>=.7*(h[i]-l[i])){if(T)S[0].push([i,d]);let x=1;for(let j=i-95;j<i;j++)if(d<0?h[j]>=h[i]:l[j]<=l[i]){x=0;break;}if(x)S[1].push([i,d]);}
  if(P&&(d<0?c[i]<l[i-1]:c[i]>h[i-1])&&[2,3,4].every(k=>d*(c[i-k]-o[i-k])<0)){S[2].push([i,d]);if(T)S[3].push([i,d]);}}}
 return S;}
module.exports={signals};
if(require.main===module&&process.argv[2]!=='sum'){const L=require(M+'lib15.js'),P=+process.argv[2],no=new Set(fs.readFileSync(M+'../notcoin.txt','utf8').split(/\s+/)),uni=JSON.parse(fs.readFileSync(M+'m15/uni.json')).uni,RK={},out=[];for(const m in uni){RK[m]={};uni[m].filter(s=>!no.has(s)).forEach((s,i)=>RK[m][s]=i);}let ck=0,n2=0,sd=P+3;const rnd=()=>(sd=(Math.imul(sd,1103515245)+12345&2147483647))/2147483648;
 L.syms.slice().sort().forEach((s,si)=>{if(si%4!==P||no.has(s))return;let fu=[];try{fu=JSON.parse(fs.readFileSync(M+'fut/'+s+'.fund'));}catch(e){}
  for(const r of L.series(s,L.all)){const{o,h,l,c,n,t0}=r;if(n<3000)continue;
   // d = -1 short | 1 buy at the open of candle i, stop R and target T as a share of the entry price
   const trade=(i,d,R,T,chk)=>{if(i<1||i+96>=n)return null;const e=o[i],bad=d<0?h:l,good=d<0?l:h,f=x=>d*(x/e-1);let g=null,j=i;for(;j<i+96;j++){if(f(bad[j])<=-R+1e-9){g=Math.min(-R,f(o[j]))-SL;break;}if(f(good[j])>=T-1e-9){g=T;break;}}if(g===null){j--;g=f(c[j]);}
    const t=t0+i*Q;let F=0,a=0,z=fu.length;while(a<z){const m=a+z>>1;if(fu[m][0]<=t+6e4)a=m+1;else z=m;}for(;a<fu.length&&fu[a][0]<=t0+(j+1)*Q;a++)F+=fu[a][1];
    if(chk){const q=1000/(e*R),S=e*(1-d*R),G=e*(1+d*T);let x=i,px=null;while(px===null){if(x===i+96)px=c[x-1];else if(d<0?h[x]>=S-1e-9*e:l[x]<=S+1e-9*e)px=(d<0?Math.max(S,o[x]):Math.min(S,o[x]))-d*SL*e;else if(d<0?l[x]<=G+1e-9*e:h[x]>=G-1e-9*e)px=G;x++;}n2++;ck+=Math.abs(d*q*(px-e)/1000-g/R)<1e-6;}
    return[+((g-C-d*F)/R).toFixed(4),+(C/R).toFixed(4),t0+(j+1)*Q];};
   const S=signals(r),A=new Float64Array(n);{let q=0;const tr=i=>i?Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])):h[i]-l[i];for(let i=0;i<n;i++){q+=tr(i);if(i>=14)q-=tr(i-14);A[i]=q/14;}}
   S.forEach((L0,k)=>{const last=[-1e9,-1e9];for(const[i,d]of L0){const y=d<0?0:1,t=t0+(i+1)*Q;if(i-last[y]<96||i+1>=n||t<A0||t>=Z)continue;const rk=RK[L.mOf(t)]?.[s];if(rk===undefined||rk>=120)continue;last[y]=i;const R=Math.min(.048,Math.max(.0144,4*A[i]/o[i+1]));
    TG.forEach((G,g)=>{const x=trade(i+1,d,R,G*R,1);if(!x)return;const z=[];for(let u=0;u<20&&z.length<4;u++){const q=trade(i+1+Math.round((rnd()-.5)*2*1344),d,R,G*R);if(q)z.push(q[0]);}out.push([k*4+y*2+g,t,si,rk,x[0],x[1],x[2],z]);});}});}});
 fs.writeFileSync(M+`r124-${P}.json`,JSON.stringify(out));console.log(P,out.length,'trades, counted twice',ck,'of',n2);process.exit();}
if(require.main===module){const D=[0,1,2,3].flatMap(p=>JSON.parse(fs.readFileSync(M+`r124-${p}.json`))),f=(v,d=3)=>(v>=0?'+':'')+v.toFixed(d),W=6048e5,st=(l,k=0)=>{const n=l.length;if(!n)return{n,m:0,t:0,w:0};const m=l.reduce((a,x)=>a+x[4]-k*x[5],0)/n,w={};for(const x of l){const q=Math.floor(x[1]/W);w[q]=(w[q]||0)+x[4]-k*x[5]-m;}return{n,m,w:100*l.filter(x=>x[4]>0).length/n,t:m*n/Math.sqrt(Object.values(w).reduce((a,x)=>a+x*x,0))};};
 const acc=l=>{let op=[],s=0,n=0,w=0,pk=0,d=0;for(const x of[...l].sort((a,b)=>a[1]-b[1]||a[3]-b[3])){op=op.filter(e=>e>x[1]);if(op.length>=4)continue;op.push(x[6]);s+=x[4];n++;w+=x[4]>0;pk=Math.max(pk,s);d=Math.max(d,pk-s);}return[s,n,d,w];};
 const V=[];for(let v=0;v<16;v++){const l=D.filter(x=>x[0]===v),a=l.filter(x=>x[3]<40&&x[1]<Y1),b=l.filter(x=>x[3]<40&&x[1]>=Y1),o=l.filter(x=>x[3]>=40);V.push({n:`${KN[v>>2]}, ${v>>1&1?'BUY':'short'}, ${TG[v&1]}R`,a,b,o,A:st(a),B:st(b),O:st(o)});}
 V.sort((x,y)=>y.A.t-x.A.t);console.log('version: trades, won, R each after costs (before costs), t: coins 1-40 2022-24 | 2025-26 | coins 41-120');const g=(s,l)=>`${String(s.n).padStart(6)} ${s.w.toFixed(0)}% ${f(s.m)} (${f(st(l,-1).m)}) ${s.t.toFixed(1).padStart(5)}`;for(const v of V)console.log(`${v.n.padEnd(56)} ${g(v.A,v.a)} | ${g(v.B,v.b)} | ${g(v.O,v.o)}`);
 for(const rd of['124']){const X=V.filter(v=>v.n.startsWith(rd));console.log('\nROUND '+rd);
 let p=X.find(v=>v.A.n>=200&&v.A.m>0);console.log(p?'\nPICK '+p.n:'\nNONE plus on 2022-24: FAILED. Shown for the least bad one: '+X[0].n);const q=!!p;p??=X[0];const G=[...p.b,...p.o].filter(x=>x[7].length),e=G.map(x=>x[4]-x[7].reduce((u,v)=>u+v,0)/x[7].length);let s=5,w=0;const r=()=>(s=(Math.imul(s,1103515245)+12345&2147483647))/2147483648;for(let i=0;i<1000;i++){let a=0;for(let j=0;j<e.length;j++)a+=e[Math.floor(r()*e.length)];w+=a>0;}
 const d1=st(p.b,1),d2=st(p.o,1),c0=acc(p.a),c1=acc(p.b),c2=acc(p.o),m=[p.B.m>0&&p.B.t>=1.5,p.O.m>0&&p.O.t>=2,d1.m>0&&d2.m>0,w>=950,c1[0]>0&&c2[0]>0],k=x=>`${f(x[0],0)}R (${x[3]} won, ${x[1]-x[3]} lost, fall ${x[2].toFixed(0)})`;
 console.log(`double costs ${f(d1.m)} | ${f(d2.m)}R each; better than random times in ${(w/10).toFixed(0)}%, by ${f(e.reduce((a,x)=>a+x,0)/e.length)}R\naccount 4 open, 2022-24 ${k(c0)} | 2025-26 ${k(c1)} | coins 41-120 ${k(c2)}\nMARKS ${m.join(' ')} ${q&&m.every(Boolean)?'PASS':'FAILED'}`);}}
