const fs=require('fs'),S='/tmp/claude-0/s/494995305818/scratchpad/',T=require(S+'rel2/api/scan.js').__test;
for(const p of process.argv.slice(2)){const [g,e]=p.split('-'),D=JSON.parse(fs.readFileSync(S+`flt2/${p}/bt-cache/15m-80d-top40.json`)),o=JSON.parse(fs.readFileSync(S+`flt/fund-${p}.json`))['sretest=1'];
const col=(k,j)=>k.map(x=>x[j]),M=T.buildBtcMom(D.k['BTCUSDT:15m']);const out=[],C={};
if(!M||!M.weight)throw new Error('sig '+T.buildBtcMom.toString().slice(0,200));
for(const t of o){const c=C[t.sym]||(C[t.sym]=(()=>{const k=D.k[t.sym+':15m'];return{ct:col(k,6),c:col(k,4),v:col(k,5),ix:new Map(k.map((x,i)=>[x[6],i]))}})()),i=c.ix.get(t.t);if(i===undefined){out.push([null,null]);continue;}
const nb=Math.min(480,i-4);let w=null;try{w=t.sym==='BTCUSDT'?1:nb>=200?M.weight(c.ct,c.c,i,nb,4):null}catch(x){}out.push([Number.isFinite(w)?+w.toFixed(3):null,T.dayVolAt(c.c,c.v,i,900000)]);}
fs.writeFileSync(S+`flt/wt-${p}.json`,JSON.stringify(out));console.log(p,out.length,'no weight',out.filter(x=>x[0]===null).length,'avg',(out.reduce((a,x)=>a+(x[0]||0),0)/out.length).toFixed(2),'>30M',out.filter(x=>x[1]>=3e7).length);}
