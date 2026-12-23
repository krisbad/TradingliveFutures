// features every 4 h. usage: node d2f.js part parts
const L=require('./lib15.js'),{U,Q}=L,fs=require('fs');const[,,part,parts]=process.argv.map(Number),ST=144e5,DAY=864e5;
const btc={};for(const r of L.series('BTCUSDT',L.all))for(let i=0;i<r.n;i++)btc[r.t0+i*Q]=r.c[i];const out=[];
for(const s of L.syms.filter((x,i)=>i%parts===part)){if(s==='BTCUSDT')continue;let fu=[],dd=[];try{fu=JSON.parse(fs.readFileSync(__dirname+'/fut/'+s+'.fund'));dd=JSON.parse(fs.readFileSync(__dirname+'/fut/'+s+'.1d'));}catch(e){}
 const cum=[0];fu.forEach((x,i)=>cum.push(cum[i]+x[1]));const upto=t=>{let a=0,b=fu.length;while(a<b){const m=(a+b)>>1;if(fu[m][0]<=t+6e4)a=m+1;else b=m;}return cum[a];};// funding paid up to and including t
 const di=new Map(dd.map((x,i)=>[x[0],i]));
 for(const r of L.series(s,L.all)){const{n,o,h,l,c,v,tb,oic,oi,crowd,top,t0}=r;const lr=new Float64Array(n),bl=new Float64Array(n);for(let i=1;i<n;i++){lr[i]=c[i]>0&&c[i-1]>0?Math.log(c[i]/c[i-1]):0;const a=btc[t0+i*Q],b=btc[t0+(i-1)*Q];bl[i]=a>0&&b>0?Math.log(a/b):0;}
  const W=671,sx=L.psum(lr,W),sb=L.psum(bl,W),xy=L.psum(lr.map((x,i)=>x*bl[i]),W),bb=L.psum(bl.map(x=>x*x),W),xx=L.psum(lr.map(x=>x*x),W),b24=L.psum(bl,96),v96=L.psum(v,96),v7=L.psum(v,W),t7=L.psum(tb,W);
  for(let t=Math.ceil((t0+700*Q)/ST)*ST;t<t0+n*Q;t+=ST){const e=(t-t0)/Q,i=e-1;if(!(o[e]>0))continue;const mi=L.mOf(t),inU=U[mi]&&U[mi].has(s);const row={t,s,p:+o[e].toPrecision(7),F:+upto(t).toFixed(7)};
   if(inU){const F=q=>upto(t)-upto(t-q*DAY),oc=q=>oic[i]>0&&oic[i-q]>0?Math.log(oic[i]/oic[i-q]):NaN,g=q=>Math.log(c[i]/c[i-q]),be=Math.max(0,Math.min(3,xy[i]/bb[i]));let mx=-9,mn=9;for(let k=0;k<7;k++){const a=i-96*k,b=Math.max(0,a-96);const z=Math.log(c[a]/c[b]);mx=Math.max(mx,z);mn=Math.min(mn,z);}
    const D=Math.floor(t/DAY)*DAY,j=di.get(D-DAY),m=q=>j>=q?Math.log(dd[j][2]/dd[j-q][2]):NaN,vol=q=>{if(!(j>=q))return NaN;let a=0;for(let k=j-q+1;k<=j;k++)a+=dd[k][3];return a/q;};
    const f={'crowd':Math.log(crowd[i]),'funding 1 day':F(1),'funding 3 days':F(3),'funding 7 days':F(7),'funding now vs its week':F(1)-F(7)/7,'money in 7 days':oc(W),'money in 7 days minus price':oc(W)-g(W),'money in 1 day minus price':oc(96)-g(96),'money in x price 7 days':oc(W)*Math.sign(g(W)),'own move 7 days (BTC taken out)':sx[i]-be*sb[i],'own move 1 day (BTC taken out)':g(96)-be*b24[i],'link to BTC (beta)':be,'calm to wild (own part)':Math.sqrt(Math.max(0,xx[i]-be*xy[i])),'best day of the week':mx,'worst day of the week':mn,'move 4 weeks':m(28),'move 8 weeks':m(56),'move 4 weeks without last':m(28)-m(7),'volume week vs 8 weeks':Math.log(vol(7)/vol(56)),'buyers 7 days':t7[i]/v7[i],'top minus crowd':Math.log(top[i]/crowd[i]),'interest per volume':Math.log(oi[i]/v7[i])};
    row.f=Object.values(f).map(x=>Number.isFinite(x)?+x.toPrecision(6):null);if(!out.names)out.names=Object.keys(f);}
   out.push(row);}}}
fs.writeFileSync(`${__dirname}/m15/d2-${part}.json`,JSON.stringify({names:out.names,rows:out}));console.log(part,out.length);
