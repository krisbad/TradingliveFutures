// Complete 15m trades (stop, targets, 0.14% costs) from 11 triggers + a random-entry benchmark. In at the next open. usage: node ideas.js part parts
const L=require('./lib15.js'),fs=require('fs'),{series,syms,U,M,ext,Q}=L;const T=require(process.env.SCAN||__dirname+'/../../api/scan.js').__test;
const[,,part,parts]=process.argv.map(Number);const COST=.14;
const wk=JSON.parse(fs.readFileSync(__dirname+'/m15/rank.json'));
// crowd rank every 4 h among the coins of the month, from the last bar that CLOSED at least 15 minutes before
const CF=__dirname+'/m15/crowdrank.json';
if(part<0){const tab={};for(const s of syms)if(s!=='BTCUSDT')for(const r of series(s,L.all)){for(let t=Math.ceil(r.t0/144e5)*144e5;t<r.t0+r.n*Q;t+=144e5){const i=(t-r.t0)/Q-2;if(i<0)continue;const m=L.mOf(t);if(!U[m]||!U[m].has(s))continue;const x=r.crowd[i];if(x>0)(tab[t]??=[]).push([s,x]);}}
 const out={};for(const t in tab){const a=tab[t].sort((p,q)=>p[1]-q[1]);if(a.length<20)continue;out[t]=Object.fromEntries(a.map((e,k)=>[e[0],+(k/(a.length-1)).toFixed(3)]));}fs.writeFileSync(CF,JSON.stringify(out));console.log('crowd steps',Object.keys(out).length);process.exit();}
const cr=JSON.parse(fs.readFileSync(CF));
const ema=(x,n)=>{const o=new Float64Array(x.length);let e=x[0];const k=2/(n+1);for(let i=0;i<x.length;i++){e+=(x[i]-e)*k;o[i]=e;}return o;};
const sma=(x,n)=>{const o=new Float64Array(x.length).fill(NaN);let a=0;for(let i=0;i<x.length;i++){a+=x[i];if(i>=n)a-=x[i-n];if(i>=n-1)o[i]=a/n;}return o;};
function dmi(h,l,c){const n=c.length,A=new Float64Array(n),P=A.slice(),N=A.slice(),X=A.slice();let a=0,p=0,m=0,x=0;for(let i=1;i<n;i++){const tr=Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])),u=h[i]-h[i-1],d=l[i-1]-l[i];a+=(tr-a)/14;p+=((u>d&&u>0?u:0)-p)/14;m+=((d>u&&d>0?d:0)-m)/14;A[i]=a;P[i]=a>0?p/a*100:0;N[i]=a>0?m/a*100:0;const dx=P[i]+N[i]>0?Math.abs(P[i]-N[i])/(P[i]+N[i])*100:0;x+=(dx-x)/14;X[i]=x;}return{A,P,N,X};}
let seed=7+part;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
const ev=[];
for(const s of syms.filter((x,i)=>i%parts===part))for(const r of series(s,L.all)){const{n,o,h,l,c,v,t0}=r;if(n<1000)continue;
 const{A,P,N,X}=dmi(h,l,c),s20=sma(c,20),s50=sma(c,50),s200=sma(c,200),e20=ema(c,20),e50=ema(c,50),e200=ema(c,200),v20=sma(v,20);
 const H=Array.from(h),Lw=Array.from(l),C=Array.from(c),O=Array.from(o);
 const rsi=new Float64Array(n);{let g=0,d=0;for(let i=1;i<n;i++){const x=c[i]-c[i-1];g+=(Math.max(x,0)-g)/14;d+=(Math.max(-x,0)-d)/14;rsi[i]=g+d>0?100*g/(g+d):50;}}
 // day values: VWAP so far, yesterday's high/low, first 2 hours, US open hour
 const vw=new Float64Array(n),yh=vw.slice().fill(NaN),yl=yh.slice(),ah=yh.slice(),al=yh.slice(),uh=yh.slice(),ul=yh.slice();
 {let pv=0,sv=0,dh=-1/0,dl=1/0,ph=NaN,pl=NaN,a1,a2,u1,u2;for(let i=0;i<n;i++){const b=Math.round(((t0+i*Q)%864e5)/Q);if(b===0){if(i>=96){ph=dh;pl=dl;}pv=sv=0;dh=-1/0;dl=1/0;a1=u1=-1/0;a2=u2=1/0;}dh=Math.max(dh,h[i]);dl=Math.min(dl,l[i]);const q=v[i]/c[i];pv+=v[i];sv+=q;vw[i]=sv>0?pv/sv:c[i];yh[i]=ph;yl[i]=pl;if(b<8){a1=Math.max(a1,h[i]);a2=Math.min(a2,l[i]);}else{ah[i]=a1;al[i]=a2;}if(b>=54&&b<58){u1=Math.max(u1,h[i]);u2=Math.min(u2,l[i]);}else if(b>=58){uh[i]=u1;ul[i]=u2;}}}
 const sim=(i,d,E)=>{const e=o[i+1],a=A[i];if(!(e>0)||!(a>0))return null;let R=(E?5:2.5)*a/e;R=Math.max(R,E?.018:.009);if(R>(E?.06:.03))return null;const cs=COST/100/R;const lim=E?96:480,at=x=>d*(x/e-1)/R;
  let tp=0,st=-1,got=0;const w=d>0?[1/3,1/3,1/3]:[.6,0,.4];let left=1;
  for(let j=i+1;j<n;j++){const lo=at(d>0?l[j]:h[j]),hi=at(d>0?h[j]:l[j]);if(lo<=st)return[got+left*Math.min(st,at(o[j])<st?at(o[j]):st)-cs,j,R];if(!E){while(tp<3&&hi>=tp+1){got+=w[tp]*(tp+1);left-=w[tp];tp++;}if(tp===3)return[got-cs,j,R];if(tp>=1)st=Math.max(st,0);if(tp>=2&&d>0)st=1;}if(j-i>=lim)return[got+left*at(c[j])-cs,j,R];}
  return null;};
 const busy={};const add=(nm,d,i,pat)=>{const k=nm+d;if(i<(busy[k]??-1))return;const x=sim(i,d,0),y=sim(i,d,1);if(!x&&!y)return;busy[k]=Math.max(i+16,x?x[1]:0);const t=t0+(i+1)*Q,g=cr[Math.floor(t/144e5)*144e5],q=g?g[s]:undefined;const rk=wk[Math.floor((t+3*864e5)/6048e5)];
  ev.push([nm,d,t,s,x?+x[0].toFixed(3):null,y?+y[0].toFixed(3):null,q??null,rk&&rk[s]?rk[s]:0,pat?1:0,x?+(x[2]*100).toFixed(2):null]);};
 let mi=L.mOf(t0);const did={};
 for(let i=300;i+2<n;i++){const t=t0+i*Q;while(M[mi+1]<=t)mi++;if(!U[mi]||!U[mi].has(s)||!(v[i]>0))continue;const day=Math.floor(t/864e5),a=A[i];
  if(rnd()<.01)add('0 random entry',rnd()<.5?1:-1,i);
  for(const d of[1,-1]){const S=(x,y)=>d*(x-y)>0;const pt=T.patternsAt(d>0?'LONG':'SHORT',H,Lw,C,i,O);
   const x20=S(c[i],s20[i])&&!S(c[i-1],s20[i-1]),pd=d>0?P:N,nd=d>0?N:P,xdi=pd[i]>nd[i]&&pd[i-1]<=nd[i-1];
   if((x20||xdi)&&S(c[i],s50[i])&&pd[i]>nd[i]&&X[i]>=20&&X[i]>X[i-3]&&v[i]>=.5*v20[i]&&S(c[i],s200[i])&&S(s200[i],s200[i-8])&&(d<0||(e20[i]>e50[i]&&e50[i]>e200[i]&&c[i]>e20[i]&&e20[i]>e20[i-5]&&e50[i]>e50[i-5]&&e200[i]>e200[i-5])))add('1 bot-like',d,i,pt.includes('double'));
   if(pt.includes('double'))add('2 double bottom/top',d,i);
   if(pt.includes('hs'))add('3 head and shoulders',d,i);
   if(pt.includes('triangle'))add('4 triangle',d,i);
   if(pt.includes('wedge'))add('5 wedge',d,i);
   if(pt.includes('flag'))add('6 flag',d,i);
   if(S(e50[i],e200[i])&&S(c[i],e200[i])&&(d>0?rsi[i]>30&&rsi[i-1]<=30:rsi[i]<70&&rsi[i-1]>=70))add('7 dip in a trend',d,i);
   if(S(c[i],vw[i])&&!S(c[i-1],vw[i-1])){let mx=0;const b=Math.round((t%864e5)/Q);if(b>=16){for(let k=1;k<=16;k++)mx=Math.max(mx,d*(vw[i-k]-c[i-k])/a);if(mx>2)add('8 VWAP reclaim',d,i);}}
   const lv=d>0?uh[i]:ul[i];if(lv===lv&&Number.isFinite(lv)&&S(c[i],lv)&&did['u'+d]!==day){did['u'+d]=day;add('9 US open range break',d,i);}
   const la=d>0?ah[i]:al[i],b=Math.round((t%864e5)/Q);if(b<48&&la===la&&Number.isFinite(la)&&S(c[i],la)&&did['a'+d]!==day){did['a'+d]=day;add('10 first 2 hours break',d,i);}
   const y=d>0?yh[i]:yl[i];if(y===y&&S(c[i],y)&&did['y'+d]!==day){did['y'+d]=day;if(!S(c[i-1],y)&&v[i]>2*v20[i])add('11 yesterday high/low break',d,i);}
  }}}
fs.writeFileSync(`${__dirname}/m15/id-${part}.json`,JSON.stringify(ev));console.log(part,ev.length);
