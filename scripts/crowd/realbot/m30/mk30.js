// 30m backtest caches from the futures archive: node mk30.js <end month 5..47> <group 0|1> <outdir>
const fs=require('fs'),S='/tmp/claude-0/s/494995305818/scratchpad/',L0=require(S+'lib15.js'),L1=require(S+'mid/lib15.js');const [,,e,gr,out]=process.argv,Q=9e5,H=18e5,F=144e5,D=80;
// month index: L0 starts Dec 2022, L1 (coins 41-120) has its own months
const E0=+e,end=L0.M[E0+1],start=end-D*864e5,ws=start-260*H,hs=start-220*F,bad=new Set(fs.readFileSync(__dirname+'/../shorts/notcoin.txt','utf8').match(/[A-Z0-9]+/g));
const L=+gr?L1:L0,E=L.M.indexOf(L0.M[E0]),ser=(L,E,s)=>L.series(s,[E-4,E-3,E-2,E-1,E].filter(x=>x>=0)).find(r=>r.t0<=hs&&r.t0+r.n*Q>=end);
if(E<0)throw Error('months');const list=(+gr?[...L.U[E]].slice(40,100):[...L.U[E]]).filter(s=>s!=='BTCUSDT'&&!bad.has(s)),pick=[],data={end,testStart:start,syms:pick,tick:[],k:{}};
for(const s of['BTCUSDT',...list]){if(pick.length>=40)break;const r=s==='BTCUSDT'?ser(L0,E0,s):ser(L,E,s);if(!r){if(s==='BTCUSDT')throw Error('no BTC');continue;}
 const agg=(from,ms)=>{const o=[],n=ms/Q;for(let t=from;t<end;t+=ms){const i=(t-r.t0)/Q;let h=-1/0,l=1/0,v=0;for(let k=i;k<i+n;k++){h=Math.max(h,r.h[k]);l=Math.min(l,r.l[k]);v+=r.v[k]/r.c[k];}o.push([t,r.o[i],h,l,r.c[i+n-1],v,t+ms-1]);}return o;};
 data.k[s+':30m']=agg(ws,H);data.k[s+':4h']=agg(hs,F);data.tick.push({symbol:s,quoteVolume:'300000000',lastPrice:String(r.c[r.n-1]),priceChangePercent:'0'});if(s!=='BTCUSDT')pick.push(s);}
fs.mkdirSync(out,{recursive:true});fs.writeFileSync(out+'/30m-80d-top40.json',JSON.stringify(data));console.log(e,gr,new Date(start).toISOString().slice(0,10),pick.length,data.k['BTCUSDT:30m'].length,data.k['BTCUSDT:4h'].length);
