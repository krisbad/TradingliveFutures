// PLAN108.md: place of the coin by accounts long at the last 4-hour mark, for every long of the real bot -> <scratch>/c108.json {SYM|t: [place 0..1, BTC 24h]}
const fs=require('fs'),S=process.argv[2]+'/',A=require(S+'lib15.js'),B=require(S+'mid/lib15.js'),Q=9e5,H=144e5,no=new Set(fs.readFileSync(S+'notcoin.txt','utf8').split(/\s+/)),C={};
const get=(L,k,s)=>C[k+s]??=(L.syms.includes(s)?L.series(s,L.all):[]).map(r=>({t0:r.t0,n:r.n,x:r.crowd,c:r.c}));
const at=(l,t,f)=>{for(const r of l)if(t>=r.t0&&t<r.t0+r.n*Q)return r[f][Math.round((t-r.t0)/Q)];return NaN;};
const cr=(s,t)=>{let v=at(get(A,'a',s),t,'x');if(!(Number.isFinite(v)&&v!==0))v=at(get(B,'b',s),t,'x');return Number.isFinite(v)&&v!==0?v:NaN;};
const ref={},out={};let miss=0,n=0;
for(const d of['rb','rbm'])for(const e of[5,8,11,14,17,20,23,26,29,32,35,38,41,44,47])for(const x of JSON.parse(fs.readFileSync(S+`${d}/${e}/w/0.json`))){if(x.side!=='LONG'||x.r===null||no.has(x.sym)||x.sym==='BTCUSDT')continue;n++;
 const m=Math.floor((x.t+1)/H)*H,l=ref[m]??=[...A.U[A.mOf(m)]].filter(s=>s!=='BTCUSDT'&&!no.has(s)).slice(0,40).map(s=>[s,cr(s,m-Q)]).filter(a=>Number.isFinite(a[1])),v=cr(x.sym,m-Q),o=l.filter(a=>a[0]!==x.sym);
 if(!Number.isFinite(v)||o.length<20){miss++;continue;}const b=get(A,'a','BTCUSDT'),i=x.t+1-Q;out[x.sym+'|'+x.t]=[+(o.filter(a=>a[1]<v).length/o.length).toFixed(4),+(at(b,i,'c')/at(b,i-96*Q,'c')-1).toFixed(6)];}
fs.writeFileSync(S+'c108.json',JSON.stringify(out));console.log('longs',n,'without a place',miss);
