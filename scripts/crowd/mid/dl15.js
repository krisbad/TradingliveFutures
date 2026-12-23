const fs=require('fs'),zlib=require('zlib'),S=__dirname,[,,part,parts]=process.argv.map(Number),H='https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/futures/um/',DAY=864e5;
const M=[];for(let y=2021,m=11;y<2026||m<11;m++){if(m===12){m=0;y++;}M.push(Date.UTC(y,m,1));}
const D={};for(const f of fs.readdirSync(S+'/../fut'))if(f.endsWith('.1d')){const s=f.slice(0,-3);D[s]=JSON.parse(fs.readFileSync(S+'/../fut/'+f));}
// universe of month m: 40 biggest by volume of the 30 days before it, at least $30M a day, 60 days of history
const uni={};const need=new Set();M.forEach((t,i)=>{if(i===0)return;const l=[];for(const s in D){const a=D[s];if(a[0][0]>t-60*DAY)continue;let v=0,k=0;for(let j=a.length-1;j>=0&&a[j][0]>=t-30*DAY;j--)if(a[j][0]<t){v+=a[j][3];k++;}if(k>=25&&v/k>=30e6)l.push([v/k,s]);}l.sort((a,b)=>b[0]-a[0]);uni[i]=l.slice(0,120).map(x=>x[1]);for(const s of uni[i].slice(40))for(const d of[-1,0,1])if(M[i+d])need.add(s+'|'+(i+d));});
if(part===0)fs.writeFileSync(S+'/m15/uni.json',JSON.stringify({M,uni}));
const jobs=[...need].filter((x,i)=>i%parts===part&&!fs.existsSync(`${S}/m15/${x.replace('|','-')}.bin`));
async function get(u){for(let k=0;k<4;k++){try{const r=await fetch(H+u,{signal:AbortSignal.timeout(25000)});if(r.ok)return Buffer.from(await r.arrayBuffer());if(r.status===404)return null;}catch(e){}await new Promise(z=>setTimeout(z,600*(k+1)));}throw Error(u);}
function unzip(b){let i=b.length-22;while(i>=0&&b.readUInt32LE(i)!==0x06054b50)i--;const c=b.readUInt32LE(i+16),m=b.readUInt16LE(c+10),n=b.readUInt32LE(c+20),o=b.readUInt32LE(c+42),s=o+30+b.readUInt16LE(o+26)+b.readUInt16LE(o+28),d=b.subarray(s,s+n);return(m===8?zlib.inflateRawSync(d):d).toString();}
let ok=0,bad=0,i=0;const t0=Date.now();
// 11 columns: o h l c quoteVol takerBuyQuote trades | openInterest$ topTraderLS(positions) crowdLS(accounts) OIcoins
async function job(x){const[s,mi]=x.split('|'),t=M[+mi],e=M[+mi+1]||Date.UTC(2026,11,1),n=(e-t)/9e5,A=new Float32Array(n*11).fill(NaN),ym=new Date(t).toISOString().slice(0,7);const k=await get(`monthly/klines/${s}/15m/${s}-15m-${ym}.zip`);if(!k)return;
 for(const l of unzip(k).split('\n')){const a=l.split(',');if(!/^\d/.test(a[0]))continue;const j=Math.round(((+a[0]>1e14?a[0]/1000:+a[0])-t)/9e5);if(j<0||j>=n)continue;A.set([+a[1],+a[2],+a[3],+a[4],+a[7],+a[10],+a[8]],j*11);}
 const days=[];for(let d=t;d<e;d+=DAY)days.push(d);await Promise.all(days.map(async d=>{const ds=new Date(d).toISOString().slice(0,10),b=await get(`daily/metrics/${s}/${s}-metrics-${ds}.zip`);if(!b)return;for(const l of unzip(b).split('\n')){const a=l.split(',');if(!/^\d{4}-/.test(a[0]))continue;const T=Date.parse(a[0].replace(' ','T')+'Z'),j=Math.floor((T-t)/9e5)-1;if((T-t)%9e5>6e4||j<0||j>=n)continue;A[j*11+7]=+a[3]||NaN;A[j*11+8]=+a[5]||NaN;A[j*11+9]=+a[6]||NaN;A[j*11+10]=+a[2]||NaN;}}));
 fs.writeFileSync(`${S}/m15/${s}-${mi}.bin`,Buffer.from(A.buffer));ok++;}
(async()=>{console.log('jobs',jobs.length);await Promise.all(Array.from({length:12},async()=>{while(i<jobs.length){const x=jobs[i++];try{await job(x);}catch(e){bad++;}if((ok+bad)%50===0)console.log(ok,bad,Math.round((Date.now()-t0)/1000)+'s');}}));console.log('DONE',ok,bad);})();
