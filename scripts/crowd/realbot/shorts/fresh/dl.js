// fresh dates: daily candles for the ranking, then 15m candles and funding of the picked coins
const fs=require('fs'),zlib=require('zlib'),S=__dirname+'/',B='https://s3-ap-northeast-1.amazonaws.com/data.binance.vision',H=B+'/data/futures/um/monthly/',DAY=864e5;
const END=Date.UTC(2022,2,13),P=[0,1,2,3,4,5].map(i=>({end:END-i*80*DAY,start:END-(i+1)*80*DAY}));
async function get(u){for(let k=0;k<5;k++){try{const r=await fetch(u,{signal:AbortSignal.timeout(25000)});if(r.ok)return Buffer.from(await r.arrayBuffer());if(r.status===404)return null;}catch(e){}await new Promise(z=>setTimeout(z,500*(k+1)));}throw Error(u);}
function unzip(b){let i=b.length-22;while(i>=0&&b.readUInt32LE(i)!==0x06054b50)i--;const c=b.readUInt32LE(i+16),m=b.readUInt16LE(c+10),n=b.readUInt32LE(c+20),o=b.readUInt32LE(c+42),s=o+30+b.readUInt16LE(o+26)+b.readUInt16LE(o+28),d=b.subarray(s,s+n);return(m===8?zlib.inflateRawSync(d):d).toString();}
const rows=b=>unzip(b).split('\n').map(l=>l.split(',')).filter(a=>/^\d/.test(a[0]));
async function pool(l,n,f){let i=0,bad=0;await Promise.all(Array.from({length:n},async()=>{while(i<l.length){const x=l[i++];try{await f(x)}catch(e){bad++;console.log('FAILED',e.message)}}}));return bad;}
const months=(a,b)=>{const o=[];for(let d=new Date(a);d<=b;d=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1)))o.push(d.toISOString().slice(0,7));return o;};
(async()=>{let mk='',sy=[];for(;;){const x=(await get(`${B}?prefix=data/futures/um/monthly/klines/&delimiter=/&marker=${mk}`)).toString(),l=[...x.matchAll(/<Prefix>data\/futures\/um\/monthly\/klines\/([^/<]+)\/<\/Prefix>/g)].map(m=>m[1]);sy.push(...l);if(!/<IsTruncated>true/.test(x))break;mk=`data/futures/um/monthly/klines/${l.at(-1)}/`;}
 sy=sy.filter(s=>/^[A-Z0-9]+USDT$/.test(s));console.log('coins ever listed',sy.length);
 const D={};if(fs.existsSync(S+'daily.json'))Object.assign(D,JSON.parse(fs.readFileSync(S+'daily.json')));else{
  // coins that existed in this window: ask one month listing per coin
  const bad=await pool(sy,24,async s=>{const x=(await get(`${B}?prefix=data/futures/um/monthly/klines/${s}/1d/&max-keys=60`)).toString(),m=[...new Set([...x.matchAll(/1d-(\d{4}-\d\d)\.zip</g)].map(q=>q[1]))].filter(q=>q>='2020-09'&&q<='2022-03');const a=[];for(const q of m){const b=await get(`${H}klines/${s}/1d/${s}-1d-${q}.zip`);if(b)for(const r of rows(b))a.push([+r[0],+r[7]]);}if(a.length)D[s]=a.sort((x,y)=>x[0]-y[0]);});
  console.log('daily done, failed',bad,'coins',Object.keys(D).length);fs.writeFileSync(S+'daily.json',JSON.stringify(D));}
 const need=new Set(),fn=new Set();P.forEach((p,i)=>{const l=[];for(const s in D){const a=D[s].filter(r=>r[0]>=p.start-30*DAY&&r[0]<p.start),v=a.reduce((x,r)=>x+r[1],0)/a.length;if(a.length>=28&&v>=3e7&&s!=='BTCUSDT'&&!/^(USDC|BUSD|BTCDOM|DEFI)/.test(s))l.push([v,s]);}p.u=l.sort((a,b)=>b[0]-a[0]).slice(0,80).map(x=>x[1]);console.log(new Date(p.start).toISOString().slice(0,10),new Date(p.end).toISOString().slice(0,10),'over $30M',l.length);
  for(const s of['BTCUSDT',...p.u])for(const m of months(p.start-10*DAY,p.end-1)){need.add(s+'|'+m);fn.add(s+'|'+m);}});
 fs.writeFileSync(S+'plan.json',JSON.stringify(P));const j=[...need].filter(x=>!fs.existsSync(S+'k/'+x.replace('|','-')+'.json'));console.log('15m files',j.length);let miss=0;
 const b1=await pool(j,24,async x=>{const[s,m]=x.split('|'),b=await get(`${H}klines/${s}/15m/${s}-15m-${m}.zip`);if(!b)miss++;fs.writeFileSync(S+'k/'+s+'-'+m+'.json',JSON.stringify(b?rows(b).map(r=>[+r[0],+r[1],+r[2],+r[3],+r[4],+r[5]]):[]));});
 const b2=await pool([...fn].filter(x=>!fs.existsSync(S+'f/'+x.replace('|','-')+'.json')),24,async x=>{const[s,m]=x.split('|'),b=await get(`${H}fundingRate/${s}/${s}-fundingRate-${m}.zip`);fs.writeFileSync(S+'f/'+s+'-'+m+'.json',JSON.stringify(b?rows(b).map(r=>[+r[0],+r[2]]):null));});
 console.log('DONE failed',b1,b2,'missing candles',miss);})();
