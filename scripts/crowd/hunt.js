// New 15m methods. Signal at a bar's close, in at the next open, out after 1h/4h/24h. usage: node hunt.js part parts -> events file
const L=require('./lib15.js'),fs=require('fs'),{series,syms,U,M,z,ext,psum,roll,Q}=L;const[,,part,parts]=process.argv.map(Number);
const HOLD=[4,16,96];const btc={};for(const r of series('BTCUSDT',L.all))for(let i=0;i<r.n;i++)btc[r.t0+i*Q]=r.c[i];
const wk=JSON.parse(fs.readFileSync(__dirname+'/m15/rank.json'));
const ev=[];// [name, dirType(+1 up kind/-1 down kind), t, sym, r1,r4,r24 raw % of price move]
const my=syms.filter((s,i)=>i%parts===part);
for(const s of my)for(const r of series(s,L.all)){const{n,o,h,l,c,v,tb,nt,oi,top,crowd,oic,t0}=r;if(n<2000)continue;
 const lr=new Float64Array(n),bl=new Float64Array(n);for(let i=1;i<n;i++){lr[i]=c[i]>0&&c[i-1]>0?Math.log(c[i]/c[i-1]):NaN;const a=btc[t0+i*Q],b=btc[t0+(i-1)*Q];bl[i]=a>0&&b>0?Math.log(a/b):0;}
 const sg=roll(lr,672).s,bs=roll(bl,672).s;// 7 days
 const hr=psum(lr,4),bh=psum(bl,4),h4=psum(lr,16),d1=psum(lr,96);
 const xy=lr.map((x,i)=>x*bl[i]),xx=bl.map(x=>x*x),Sxy=psum(xy,672),Sxx=psum(xx,672);const beta=i=>Math.max(0,Math.min(3,Sxy[i]/Sxx[i]));
 const v1=psum(v,4),tb1=psum(tb,4),imb=v1.map((x,i)=>x>0?2*tb1[i]/x-1:NaN),zi=z(imb,672);
 const dl=v.map((x,i)=>2*tb[i]-x),cvd=psum(dl,96),v96=psum(v,96);
 const vz=roll(v1,672).m;const hi=ext(h,96,1),lo=ext(l,96,-1);
 const doi=oic.map((x,i)=>i>=4&&x>0&&oic[i-4]>0?Math.log(x/oic[i-4]):NaN),zo=z(doi,672);const doi24=oic.map((x,i)=>i>=96&&x>0&&oic[i-96]>0?Math.log(x/oic[i-96]):NaN),zo24=z(doi24,1344);
 const zc=z(crowd,672),zt=z(top,672);
 const ts=v.map((x,i)=>nt[i]>0?Math.log(x/nt[i]):NaN),zs=z(ts,672);
 const rg=hi.map((x,i)=>Math.log(x/lo[i])),rmin=ext(rg,1344,-1),rmax=ext(rg,1344,1);
 const last={};const add=(name,d,i)=>{const k=name+d;if(i<(last[k]??-1))return;const e=o[i+1];if(!(e>0))return;const R=HOLD.map(H=>i+1+H<n?(o[i+1+H]/e-1)*100:NaN);if(R[2]!==R[2])return;last[k]=i+96;ev.push([name,d,t0+(i+1)*Q,s,...R.map(x=>+x.toFixed(4)),+(sg[i]*100).toFixed(4)]);};
 let mi=L.mOf(t0);for(let i=1344;i+97<n;i++){const t=t0+i*Q;while(M[mi+1]<=t)mi++;if(!U[mi]||!U[mi].has(s)||mi<2||!(sg[i]>0)||!(v[i]>0))continue;const S1=sg[i]*2,m1=hr[i]/S1,up=x=>x>0?1:-1;
  if(Math.abs(zi[i])>3)add('A buy/sell pressure extreme',up(zi[i]),i);
  if(h[i]>hi[i]&&cvd[i]/v96[i]<-.02)add('B new 24h high/low against the flow',1,i);if(l[i]<lo[i]&&cvd[i]/v96[i]>.02)add('B new 24h high/low against the flow',-1,i);
  if(h[i]>hi[i]&&cvd[i]/v96[i]>.03)add('B2 new 24h high/low with the flow',1,i);if(l[i]<lo[i]&&cvd[i]/v96[i]<-.03)add('B2 new 24h high/low with the flow',-1,i);
  if(zo[i]>3&&Math.abs(m1)>1.5)add('C new money + move',up(m1),i);
  if(zo[i]<-3&&Math.abs(m1)>1.5)add('D liquidation flush + move',up(m1),i);
  if(zo24[i]>2.5&&Math.abs(d1[i]/(sg[i]*9.8))<.5)add('D2 money builds, price flat, by crowd',up((zc[i]||0)),i);
  if(Math.abs(zc[i])>3)add('E crowd positioning extreme',up(zc[i]),i);
  if(Math.abs(zt[i])>3)add('E2 top traders extreme',up(zt[i]),i);
  if(Math.abs(zt[i]-zc[i])>4)add('F top traders against crowd',up(zt[i]-zc[i]),i);
  if(s!=='BTCUSDT'){const b=beta(i);if(Math.abs(bl[i]/bs[i])>3.5&&Math.abs(b*bl[i])>.002&&up(bl[i])*(lr[i]-.5*b*bl[i])<0)add('G lags a sharp BTC move',up(bl[i]),i);
   const id=(hr[i]-b*bh[i])/S1;if(Math.abs(id)>4&&v1[i]>3*vz[i])add('H own jump on big volume',up(id),i);}
  if(rg[i-1]<=rmin[i-1]+.1*(rmax[i-1]-rmin[i-1])){if(c[i]>hi[i])add('I squeeze breakout',1,i);if(c[i]<lo[i])add('I squeeze breakout',-1,i);}
  if(zs[i]>3&&Math.abs(imb[i])>.15)add('J big orders',up(dl[i]),i);
  const R=h[i]-l[i];if(R/c[i]>4*sg[i]){if((Math.min(o[i],c[i])-l[i])/R>.6)add('M long wick',1,i);if((h[i]-Math.max(o[i],c[i]))/R>.6)add('M long wick',-1,i);}
  const rk=wk[Math.floor((t+3*864e5+Q)/6048e5)];if(rk){const d=rk[s];if(d){const x=h4[i]/(sg[i]*4);if(d*x<-2)add('O weekly leader pulls back',d,i);if(d>0?h[i]>hi[i]:l[i]<lo[i])add('P weekly leader breaks 24h level',d,i);}}
 }}
fs.writeFileSync(`${__dirname}/m15/ev-${part}.json`,JSON.stringify(ev));console.log(part,ev.length);
