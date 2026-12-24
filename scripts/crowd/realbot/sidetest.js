const A=require(process.argv[2]+'/lib/autotrade.js');let ok=0;const is=(n,c)=>{if(!c){console.log('FAIL',n);process.exitCode=1;}else ok++;};
is('long off',A.sideOff('LONG'));is('short on',!A.sideOff('SHORT'));process.env.AUTO_SIDES='BOTH';is('both',!A.sideOff('LONG'));delete process.env.AUTO_SIDES;
(async()=>{let calls=[];global.fetch=async u=>{calls.push(String(u));const p=String(u);const j=/exchangeInfo/.test(p)?{symbols:[]}:/time/.test(p)?{serverTime:Date.now()}:[];return new Response(JSON.stringify(j),{status:200});};
const logs=[];const redis=async c=>c.map(x=>{if(x[0]==='SMEMBERS')return['u'];if(x[0]==='LPUSH')logs.push(x[2]);if(x[0]==='GET')return'{"riskPct":2.5}';return null;});
const x={sym:'AAAUSDT',iv:'15m',entry:10,stop:9.8,tp1:10.2,tp2:10.4,tp3:10.6};
let r=await A.runAutoTrade(redis,async()=>({key:'k',secret:'s'}),[{...x,side:'LONG'}]);is('long skipped',/shorts only/.test(JSON.stringify(r)));is('no signed call',!calls.some(c=>/signature/.test(c)));calls=[];
r=await A.runAutoTrade(redis,async()=>({key:'k',secret:'s'}),[{...x,side:'SHORT',stop:10.2,tp1:9.8,tp2:9.6,tp3:9.4}]);is('short goes on',!/shorts only/.test(JSON.stringify(r))&&calls.some(c=>/signature/.test(c)));console.log('ok',ok,JSON.stringify(r).slice(0,200));})();
