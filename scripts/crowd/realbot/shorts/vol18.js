// place 0..1 by hourly ATR % at every 4-hour mark, per stretch: node vol18.js
const fs=require('fs'),S=__dirname+'/',{atr}=require('/home/user/TradingliveFutures/lib/bigcandle.js').h,H=36e5,H4=144e5,out=[];const no=new Set(fs.readFileSync(S+'../notcoin.txt','utf8').split(/\s+/));
for(let i=0;i<6;i++){const V={};for(const h of'ab'){const f=`${S}out/f${i}${h}/bt-cache/15m-80d-top40.json`;if(!fs.existsSync(f))continue;const k=JSON.parse(fs.readFileSync(f)).k;for(const s in k){if(!s.endsWith(':15m')||s==='BTCUSDT:15m'||no.has(s.slice(0,-4)))continue;const b=[];for(const r of k[s]){const t=Math.floor(r[0]/H)*H,y=b.at(-1);if(y&&y[0]===t){y[2]=Math.max(y[2],+r[2]);y[3]=Math.min(y[3],+r[3]);y[4]=+r[4];}else b.push([t,+r[1],+r[2],+r[3],+r[4]]);}
  const a=atr(b,24);b.forEach((x,j)=>{const t=x[0]+H;if(j>=48&&t%H4===0)(V[t]??={})[s.slice(0,-4)]=a[j]/x[4];});}}
 const o={};for(const t in V){const l=Object.keys(V[t]).sort((x,y)=>V[t][x]-V[t][y]);if(l.length>=20)o[t]=Object.fromEntries(l.map((s,j)=>[s,j/(l.length-1)]));}out.push(o);console.log(i,Object.keys(o).length,'marks');}
fs.writeFileSync(S+'vol18.json',JSON.stringify(out));
