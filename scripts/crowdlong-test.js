const D=__dirname+'/..',K=require(D+'/lib/crowdlong.js'),C=require(D+'/lib/crowd.js');const ok=(n,c)=>console.log(c?'ok  ':'FAIL',n);
const db={},h={};const redis=async cs=>cs.map(c=>{const[a,k,f,v]=c;if(a==='GET')return db[k]??null;if(a==='SET'){if(c.includes('NX')&&db[k])return null;db[k]=f;return'OK';}if(a==='HEXISTS')return h[f]?1:0;if(a==='HSET'){h[f]=v;return 1;}if(a==='HKEYS')return Object.keys(h);if(a==='HDEL'){c.slice(2).forEach(x=>delete h[x]);return 1;}if(a==='HGETALL')return Object.entries(h).flat();if(a==='LRANGE')return[];return null;});
(async()=>{const day=Date.UTC(2026,11,24),S=144e5;const l=Array.from({length:40},(_,i)=>'C'+i+'USDT');let asked=[];const ratio=async(s,t)=>{asked.push(t);return s==='C5USDT'?NaN:1+ +s.slice(1,-4);};
ok('no list yet: nothing done',await K.run(redis,day+S+9e4,ratio)===null&&!Object.keys(h).length);K._reset();
db['crowd:big']=JSON.stringify({day,l});h[String(day-130*864e5)]='{}';
let r=await K.run(redis,day+2*6e4+S,ratio);ok('ranks 39 of 40 (one without data)',r&&r.coins===39);ok('asks for the value 15 min before the 4 hours',asked.every(t=>t===day+S-9e5));
ok('second run does nothing',await K.run(redis,day+S+36e5,ratio)===null);K._reset();ok('also after a restart',await K.run(redis,day+S+36e5,ratio)===null);
K._reset();await K.run(redis,day+864e5+6e4,ratio);ok('old rankings are removed at midnight',!h[String(day-130*864e5)]);
K._reset();ok('list older than 2 days: stops',await K.run(redis,day+3*864e5+S,ratio)===null);K._reset();
let threw=0;try{await K.run(redis,day+2*S,async()=>{throw Error('timeout')});}catch(e){threw=1;}ok('failed read: nothing saved',threw&&!h[String(day+2*S)]);
const T=(sym,side,t,x)=>({sym,side,t:t-1,x});const recs=[T('C39USDT','LONG',day+S,-1),T('C39USDT','LONG',day+S-9e5,-9),T('C0USDT','LONG',day+S+9e5,2),T('C20USDT','LONG',day+S,1),T('ZZUSDT','LONG',day+S,3),T('C39USDT','SHORT',day+S,.5),T('C39USDT','LONG',day+2*S-9e5,-1)];
const R=K.report(recs,r=>r.x,await K.load(redis));ok('split right, before the start left out',R.LONG.piledIn.closed===2&&R.LONG.piledIn.totalR===-2&&R.LONG.avoided.totalR===2&&R.LONG.middle.totalR===1&&R.LONG.notRanked.totalR===3&&R.SHORT.piledIn.totalR===.5);console.log(K.line(R));ok('empty history',K.report(recs,r=>r.x,{}).LONG.piledIn.closed===0);
// crowd.js writes the list
global.fetch=async u=>{const p=new URL(u),q=p.searchParams;let b=[];if(p.pathname.includes('exchangeInfo'))b={symbols:['BTCUSDT',...l].map(s=>({symbol:s,status:'TRADING',contractType:'PERPETUAL',quoteAsset:'USDT',underlyingType:'COIN',onboardDate:0}))};else if(p.pathname.includes('klines')){for(let t=day-62*864e5;t<=day;t+=864e5)b.push([t,'1','1','1','1','1',t+864e5-1,'9e7']);}else if(p.pathname.includes('24hr'))b=['BTCUSDT',...l].map(s=>({symbol:s,quoteVolume:'9e7'}));else if(p.pathname.includes('Ratio'))b=[{timestamp:+q.get('endTime'),longShortRatio:String(1+Math.random())}];return{ok:true,status:200,json:async()=>b};};
delete db['crowd:big'];await C.run(redis,async()=>{},day+6*6e4);const b=JSON.parse(db['crowd:big']||'null');ok('crowd.js saves its 40 coins without BTC',b&&b.day===day&&b.l.length===40&&!b.l.includes('BTCUSDT'));
})();
