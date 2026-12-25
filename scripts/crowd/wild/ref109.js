// PLAN109.md: sorted accounts-long ratios of the month's 40 biggest coins at every 4-hour mark (row 15 minutes before) -> mid/ref109.json
const M='/tmp/claude-0/s/494995305818/scratchpad/mid/',fs=require('fs'),L=require(M+'lib15.js'),Q=9e5,H=144e5,no=new Set(fs.readFileSync(M+'../notcoin.txt','utf8').split(/\s+/)),R={};
const uni=JSON.parse(fs.readFileSync(M+'m15/uni.json')).uni,T={};for(const m in uni)T[m]=new Set(uni[m].filter(s=>s!=='BTCUSDT'&&!no.has(s)).slice(0,40));
for(const s of L.syms){if(!Object.values(T).some(x=>x.has(s)))continue;for(const r of L.series(s,L.all))for(let t=Math.ceil((r.t0+Q)/H)*H;t<=r.t0+r.n*Q;t+=H){if(!T[L.mOf(t)]?.has(s))continue;const v=r.crowd[Math.round((t-Q-r.t0)/Q)];if(v===v&&v!==0)(R[t]??=[]).push([v,s]);}}
for(const t in R)R[t].sort((a,b)=>a[0]-b[0]);fs.writeFileSync(M+'ref109.json',JSON.stringify(R));console.log('marks',Object.keys(R).length,'coins at a mark, fewest',Math.min(...Object.values(R).map(x=>x.length)));
