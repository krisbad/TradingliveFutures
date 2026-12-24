// builds backtest.js cache files from the futures archive: node mkbt.js <end month index> <months> <outdir>
const fs=require('fs'),L=require('./mid/lib15.js');const [,,e,out]=process.argv,E=+e,Q=9e5,D=80;const end=L.M[E+1],start=end-D*864e5,ws=start-260*Q,hs=start-220*36e5;
const L0=require('./m15/../lib15.js');const B=E>=16?L0.series('BTCUSDT',[E-16,E-15,E-14,E-13,E-12]).find(r=>r.t0<=hs&&r.t0+r.n*Q>=end):null;const g=s=>L.series(s,[E-4,E-3,E-2,E-1,E]).find(r=>r.t0<=hs&&r.t0+r.n*Q>=end);
const pick=[...L.U[E]].slice(+process.argv[4],+process.argv[5]).filter(s=>s!=='BTCUSDT'&&g(s)).slice(0,40),data={end,testStart:start,syms:pick,tick:[],k:{}};
for(const s of['BTCUSDT',...pick]){const r=s==='BTCUSDT'?(g(s)||B):g(s);if(!r){console.log('no',s);continue;}const a=[],b=[];for(let i=0;i<r.n;i++){const t=r.t0+i*Q;if(t<ws||t>=end)continue;a.push([t,r.o[i],r.h[i],r.l[i],r.c[i],r.v[i]/r.c[i],t+Q-1]);}
 for(let t=hs;t<end;t+=36e5){const i=(t-r.t0)/Q;let h=-1/0,l=1/0,v=0;for(let k=i;k<i+4;k++){h=Math.max(h,r.h[k]);l=Math.min(l,r.l[k]);v+=r.v[k]/r.c[k];}b.push([t,r.o[i],h,l,r.c[i+3],v,t+36e5-1]);}
 data.k[s+':15m']=a;data.k[s+':1h']=b;const n=r.n-1;data.tick.push({symbol:s,quoteVolume:String(3e8),lastPrice:String(r.c[n]),priceChangePercent:'0'});}
fs.mkdirSync(out,{recursive:true});fs.writeFileSync(out+'/15m-80d-top40.json',JSON.stringify(data));console.log(new Date(start).toISOString().slice(0,10),new Date(end).toISOString().slice(0,10),pick.length,data.k['BTCUSDT:15m']&&data.k['BTCUSDT:15m'].length);
