const fs=require('fs'),S=__dirname+'/',P=JSON.parse(fs.readFileSync(S+'plan.json')),Q=9e5,C={};
const ser=(s,a,b)=>{const m=[];for(let d=new Date(a);d<=b;d=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1)))m.push(d.toISOString().slice(0,7));const x=[];for(const q of m)x.push(...(C[s+q]??=JSON.parse(fs.readFileSync(S+'k/'+s+'-'+q+'.json'))));return x.filter(r=>r[0]>=a&&r[0]<b).sort((u,v)=>u[0]-v[0]);};
P.forEach((p,i)=>{const hs=p.start-220*36e5,ws=p.start-260*Q,from=Math.min(hs,ws),n=(p.end-from)/Q;let gap=[];
 for(const[h,l]of[['a',p.u.slice(0,40)],['b',p.u.slice(40)]]){if(!l.length)continue;const D={end:p.end,testStart:p.start,syms:[],tick:[],k:{}};for(const s of['BTCUSDT',...l]){const x=ser(s,from,p.end);
  // small holes are filled with the last close (no volume); more than a day missing = the coin is left out
  if(n-x.length>96||!x.length){gap.push(s+':'+(n-x.length));if(s==='BTCUSDT')throw Error('BTC');continue;}const m=new Map(x.map(r=>[r[0],r])),a=[];let c=x[0][1];for(let t=from;t<p.end;t+=Q){const r=m.get(t);if(r){a.push([t,r[1],r[2],r[3],r[4],r[5],t+Q-1]);c=r[4];}else a.push([t,c,c,c,c,0,t+Q-1]);}
  const b=[];for(let t=hs,j=(hs-from)/Q;t<p.end;t+=36e5,j+=4){const g=a.slice(j,j+4);b.push([t,g[0][1],Math.max(...g.map(r=>r[2])),Math.min(...g.map(r=>r[3])),g[3][4],g.reduce((q,r)=>q+r[5],0),t+36e5-1]);}
  D.k[s+':15m']=a.filter(r=>r[0]>=ws);D.k[s+':1h']=b;D.tick.push({symbol:s,quoteVolume:'300000000',lastPrice:String(c),priceChangePercent:'0'});if(s!=='BTCUSDT')D.syms.push(s);}
  const o=S+`out/f${i}${h}/bt-cache`;fs.mkdirSync(o,{recursive:true});fs.writeFileSync(o+'/15m-80d-top40.json',JSON.stringify(D));console.log('f'+i+h,new Date(p.start).toISOString().slice(0,10),D.syms.length,'coins');}console.log('  left out',gap.join(' '));});
const F={};for(const f of fs.readdirSync(S+'f')){const s=f.slice(0,-13),x=JSON.parse(fs.readFileSync(S+'f/'+f));F[s]??=[];if(x)F[s].push(...x);else console.log('no funding file',f);}
fs.mkdirSync(S+'fund',{recursive:true});for(const s in F)fs.writeFileSync(S+'fund/'+s+'-fund.json',JSON.stringify(F[s].sort((a,b)=>a[0]-b[0])));console.log('funding coins',Object.keys(F).length,'btc',F.BTCUSDT.length,F.BTCUSDT[0]);
