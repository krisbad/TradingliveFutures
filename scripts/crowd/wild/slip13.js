// real slip of stops from Binance's record of every trade (PLAN13.md)
const fs=require('fs'),{spawn,execFile}=require('child_process'),rl=require('readline');const P=JSON.parse(fs.readFileSync('s13/pick.json')),U='https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/futures/um/daily/aggTrades/',Z='s13/z/';fs.mkdirSync(Z,{recursive:true});fs.mkdirSync('s13/o',{recursive:true});
const run=(c,a)=>new Promise(r=>execFile(c,a,(e,o)=>r(e?null:o||'ok')));
async function one(i){const x=P[i],out=`s13/o/${i}.json`;if(fs.existsSync(out))return;const f=`${x.c}-aggTrades-${new Date(x.bar).toISOString().slice(0,10)}`,z=`${Z}${i}.zip`;
 const ok=fs.existsSync(z)||await run('curl',['-sf','--retry','4','-m','300','-o',z+'.p',`${U}${x.c}/${f}.zip`]);if(!ok){fs.writeFileSync(out,JSON.stringify({i,miss:1}));return;}if(fs.existsSync(z+'.p'))fs.renameSync(z+'.p',z);
 const p=spawn('unzip',['-p',z]),L=rl.createInterface({input:p.stdout});let tr=null,before=null,buys=[],top=0;
 for await(const l of L){const a=l.split(','),t=+a[5];if(!(t>=x.bar))continue;const px=+a[1];if(tr===null){if(t>=x.bar+9e5)break;if(px>=x.stop*(1-1e-9)){tr=t;before=px;}else continue;}if(t>tr+9e5)break;if(t<=tr+6e4)top=Math.max(top,px);if(a[6].trim().toLowerCase()==='false')buys.push([t,px,+a[2]]);if(t>tr+7e3&&buys.length&&buys[buys.length-1][0]>=tr+5e3)break;}
 L.close();p.kill();const fill=d=>{let w=buys.filter(b=>b[0]>=tr+d&&b[0]<tr+d+1e3);if(!w.length)w=buys.filter(b=>b[0]>=tr+d).slice(0,1);if(!w.length)return null;return w.reduce((s,b)=>s+b[1]*b[2],0)/w.reduce((s,b)=>s+b[2],0);};
 const r=tr===null?{i,none:1}:{i,tr,first:before,f:[300,1000,5000].map(fill),top};fs.writeFileSync(out,JSON.stringify(r));if(i%10)fs.rmSync(z);}
(async()=>{const me=+process.env.PART,q=P.map((_,i)=>i).filter(i=>i%3===me);await Promise.all([0,1,2,3].map(async()=>{while(q.length){const i=q.shift();try{await one(i);}catch(e){console.log(i,e.message);}}}));console.log('done');})();
