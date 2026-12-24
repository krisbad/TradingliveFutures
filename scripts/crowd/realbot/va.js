// 15m SHORT setups only, all out within 24 hours. A = 2.5 ATR stop, 60% at 1R, 40% at 3R, stop to entry; B = 5 ATR stop, thirds at 1/2/3R. From ideas.js. usage: DIR=<data folder> node shorts15.js part parts
const L=require(process.env.DIR+'/lib15.js'),fs=require('fs'),{series,syms,U,M,ext,Q}=L;const T=require(process.env.SCAN||'/home/user/TradingliveFutures/api/scan.js').__test;
const[,,part,parts]=process.argv.map(Number);const COST=.14;
const wk={};
const cr={};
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
 const sim=(i,d,V)=>{const [K,w,lim,mv]=V;const e=o[i+1],a=A[i];if(!(e>0)||!(a>0))return null;let R=K*a/e;R=Math.max(R,K*.0036);if(R>K*.012)return null;const cs=COST/100/R;const at=x=>d*(x/e-1)/R;
  let tp=0,st=-1,got=0;let left=1;
  for(let j=i+1;j<n;j++){const lo=at(d>0?l[j]:h[j]),hi=at(d>0?h[j]:l[j]);if(lo<=st)return[got+left*Math.min(st,at(o[j])<st?at(o[j]):st)-cs,j,R];{while(tp<3&&hi>=tp+1){got+=w[tp]*(tp+1);left-=w[tp];tp++;}if(tp===3)return[got-cs,j,R];if(tp>=1)st=Math.max(st,0);if(tp>=2&&w[1])st=1;}if(lim===96&&j-i>=96)return[got+left*at(c[j])-cs,j,R];if(lim===-96&&tp===0&&j-i>=96&&(at(c[j])<.5||j-i>=192))return[at(c[j])-cs,j,R];}
  return null;};
 const T3=[1/3,1/3,1/3],S6=[.6,0,.4],VV=[[2.5,S6,0],[2.5,T3,0],[2.5,S6,96],[2.5,T3,96],[5,S6,0],[5,T3,0],[5,S6,96],[5,T3,96],[5,T3,-96],[3.75,T3,96],[3.75,S6,0]];
 const busy={};const add=(nm,d,i)=>{if(nm[0]!=='1'||nm[1]!==' ')return;if(i<(busy[d]??-1))return;const z=VV.map(V=>sim(i,d,V));if(z.some(x=>!x))return;busy[d]=Math.max(i+16,z[0][1]);ev.push([t0+(i+1)*Q,s,...z.flatMap(x=>[+x[0].toFixed(3),(x[1]-i)/4])]);};
 const h24=ext(h,96,1),l24=ext(l,96,-1);let mi=L.mOf(t0);const did={};
 for(let i=300;i+2<n;i++){const t=t0+i*Q;while(M[mi+1]<=t)mi++;if(!U[mi]||!U[mi].has(s)||!(v[i]>0))continue;const day=Math.floor(t/864e5),a=A[i];
  if(rnd()<.01)add('0 random entry',-1,i);
  for(const d of[-1]){const S=(x,y)=>d*(x-y)>0;const pt=T.patternsAt(d>0?'LONG':'SHORT',H,Lw,C,i,O);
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
   const bd=o[i]-c[i];if(bd>2*A[i-1]&&v[i]>2*v20[i])add('12 big red candle, high volume',d,i);
   if(yh[i]===yh[i]&&h[i]>yh[i]&&c[i]<yh[i]&&c[i]<o[i]&&c[i-1]>yh[i])add('13 failed break of yesterday high',d,i);
   if(e50[i]<e200[i]&&h[i]>=e50[i]&&c[i]<e50[i]&&c[i]<o[i]&&c[i-1]<e50[i-1]&&h[i-1]<e50[i-1]&&h[i-2]<e50[i-2]&&h[i-4]<e50[i-4]&&h[i-8]<e50[i-8])add('14 turned down at EMA50',d,i);
   if(i%1===0&&c[i]<l24[i]&&(h24[i]-l24[i])/a<8)add('15 new 24h low after a quiet day',d,i);
  }}}
fs.writeFileSync(`${process.env.DIR}/m15/va-${part}.json`,JSON.stringify(ev));console.log(part,ev.length);
