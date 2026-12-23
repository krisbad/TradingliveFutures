// Checks of lib/swlive.js and lib/swown.js against a fake Binance and a fake Redis, no network: node scripts/swlive-test.js
const path=require('path').join(__dirname,'..','lib')+'/';process.env.UPSTASH_REDIS_REST_URL='http://r';process.env.UPSTASH_REDIS_REST_TOKEN='t';
const db={};const redis=async cs=>cs.map(([c,k,...a])=>{c=c.toUpperCase();if(c==='GET')return db[k]??null;if(c==='SET'){if(a.includes('NX')&&db[k]!=null)return null;db[k]=a[0];return'OK';}if(c==='DEL'){delete db[k];return 1;}if(c==='SMEMBERS')return[...(db[k]||[])];if(c==='HSET'){(db[k]??={})[a[0]]=a[1];return 1;}if(c==='HDEL'){if(db[k])delete db[k][a[0]];return 1;}if(c==='HKEYS')return Object.keys(db[k]||{});if(c==='LPUSH'){(db[k]??=[]).unshift(a[0]);return 1;}if(c==='LTRIM')return'OK';throw Error(c);});
global.fetch=async(u,o)=>({ok:true,json:async()=>(await redis(JSON.parse(o.body))).map(result=>({result}))});
const SL=require(path+'swlive.js'),OWN=require(path+'swown.js'),SW=require(path+'strongweak.js');
const DAY=864e5,W=Date.UTC(2027,0,4),MIN=6e4;const syms=['BTCUSDT','ETHUSDT',...Array.from({length:40},(_,i)=>'C'+String(i).padStart(2,'0')+'USDT')];
const drift={};const rows=async w=>{const o={};syms.forEach((s,i)=>{const g=(((i*7+w/DAY/7*(3))%41)-20)/2000;o[s]=Array.from({length:62},(_,d)=>{const t=w-(61-d)*DAY,c=(s==='BTCUSDT'?90000:1+i)*Math.exp(g*(d-60));return{t,o:c,c,v:1e9-i*1e6};});});return o;};
let ex;const mkEx=o=>{ex=Object.assign({pos:{},px:{},eq:300,orders:[],fail:null,dual:false,calls:0},o);syms.forEach((s,i)=>ex.px[s]=s==='BTCUSDT'?90000:1+i);};
const err=(m,u)=>Object.assign(new Error(m),{unknown:u});
const req=async(m,p,a={})=>{ex.calls++;if(p.endsWith('exchangeInfo'))return{symbols:syms.map(s=>({symbol:s,filters:[{filterType:'LOT_SIZE',stepSize:s==='BTCUSDT'?'0.001':'0.01',minQty:s==='BTCUSDT'?'0.001':'0.01',maxQty:'1000000'},{filterType:'MIN_NOTIONAL',notional:s==='BTCUSDT'?'100':'5'}]}))};
 if(p.endsWith('positionRisk'))return Object.entries(ex.pos).map(([symbol,q])=>({symbol,positionAmt:String(q),markPrice:String(ex.px[symbol])}));
 if(p.endsWith('premiumIndex'))return syms.map(symbol=>({symbol,markPrice:String(ex.px[symbol])}));if(p.endsWith('dual'))return{dualSidePosition:ex.dual};if(p.endsWith('account'))return{totalMarginBalance:String(ex.eq)};if(p.endsWith('leverage'))return{};
 if(p.endsWith('/order')&&m==='POST'){const f=ex.fail&&ex.fail(a);if(f==='refuse')throw err('Margin is insufficient');let q=(a.side==='BUY'?1:-1)*a.quantity,h=ex.pos[a.symbol]||0;if(a.reduceOnly&&(!h||Math.sign(q)===Math.sign(h)))throw err('ReduceOnly Order is rejected');const n=+(h+q).toFixed(8);if(n)ex.pos[a.symbol]=n;else delete ex.pos[a.symbol];ex.orders.push(a);if(f==='lost')throw err('no answer',true);return{avgPrice:String(ex.px[a.symbol])};}
 if(p.endsWith('openAlgoOrders'))return[{symbol:'C05USDT',algoId:1},{symbol:'ZZUSDT',algoId:2}];throw Error('unexpected '+m+p);};
const deps={client:()=>({req,sync:async()=>{}}),rows};let msgs=[];const send=async t=>{msgs.push(t)};const go=(t)=>SL.run(redis,async()=>({key:'k',secret:'s'}),send,t,deps);
let ok=0,no=0;const T=(n,c,x)=>{c?ok++:no++;console.log((c?'ok   ':'FAIL ')+n+(c?'':' '+JSON.stringify(x)));};
const fresh=(o={},m='1')=>{for(const k in db)delete db[k];db['amv:on']=new Set(['a']);SL._reset();OWN._reset();msgs=[];mkEx(o);process.env.SW_LIVE=m;};
const st=()=>JSON.parse(db['swl:state']||'{}');
const sides=()=>{const v=Object.values(ex.pos);return[v.filter(x=>x>0).length,v.filter(x=>x<0).length].join('/')};
(async()=>{
 fresh();delete process.env.SW_LIVE;await go(W+5*MIN);T('off: no calls, no message',ex.calls===0&&!msgs.length);
 fresh({},'plan');await go(W+5*MIN);await go(W+6*MIN);T('plan: message once, no orders',ex.orders.length===0&&msgs.length===1&&/NOTHING ordered/.test(msgs[0]),msgs);console.log(msgs[0]);
 fresh();await go(W+3*DAY);T('starts only on Monday',ex.calls===0);
 await go(W+5*MIN+7*DAY);T('10 long, 10 short',sides()==='10/10',sides());T('BTC left out',!ex.pos.BTCUSDT);T('own list = 20',Object.keys(db['swl:own']).length===20);const n1=ex.orders.length;const slot=300*.5/20;T('sizes near $7.50',Object.entries(ex.pos).every(([s,q])=>{const v=Math.abs(q)*ex.px[s];return v>5&&v<=slot*1.001}),ex.pos);
 await go(W+6*MIN+7*DAY);await go(W+7*MIN+7*DAY);T('no second orders',ex.orders.length===n1&&st().open===0);T('done message',/20 of 20/.test(msgs.at(-1)),msgs);
 // same picks as the backtest routine
 const L=st().target;ex.eq=310;await go(W+14*DAY+5*MIN);await go(W+14*DAY+6*MIN);await go(W+14*DAY+7*MIN);T('week 2: 10/10 and matches target',sides()==='10/10'&&Object.keys(st().target).every(s=>Math.sign(ex.pos[s])===Math.sign(st().target[s])),[sides()]);T('week 2: owns exactly its positions',Object.keys(db['swl:own']).sort().join()===Object.keys(ex.pos).sort().join());T('last week reported',msgs.some(m=>/Last week/.test(m)));T('changed coins',Object.keys(L).join()!==Object.keys(st().target).join());
 // lost answers
 let k=0;fresh({fail:()=>++k%3===0?'lost':0});await go(W+5*MIN);await go(W+6*MIN);await go(W+7*MIN);T('lost answers: nothing doubled',sides()==='10/10'&&ex.orders.length===20&&Object.entries(ex.pos).every(([s,q])=>Math.abs(q)*ex.px[s]<7.6),[sides(),ex.orders.length]);
 // restart midway
 k=0;fresh({fail:()=>++k>7?'refuse':0});await go(W+5*MIN);ex.fail=null;SL._reset();OWN._reset();await go(W+6*MIN);await go(W+7*MIN);T('stopped midway, then finished',sides()==='10/10'&&ex.orders.length===20,[sides(),ex.orders.length]);
 fresh({fail:a=>a.symbol==='C05USDT'||a.symbol==='C10USDT'||a.symbol==='C15USDT'?'refuse':0});for(let i=5;i<45;i++)await go(W+i*MIN);T('refused coins: gives up, says so, own list clean',/Not opened/.test(msgs.at(-1))&&Object.keys(db['swl:own']).length===Object.keys(ex.pos).length&&st().open===0,[msgs.at(-1)]);
 fresh({pos:{C03USDT:5,C20USDT:-1}});await go(W+5*MIN);await go(W+6*MIN);T('hand trades untouched and not chosen',ex.pos.C03USDT===5&&ex.pos.C20USDT===-1&&!db['swl:own'].C03USDT&&!ex.orders.some(o=>/C03|C20/.test(o.symbol)));
 // limits
 for(const[s,q]of Object.entries(ex.pos))if(db['swl:own'][s])ex.px[s]*=q>0?.75:1.25;await go(W+DAY);await go(W+DAY+MIN);await go(W+DAY+2*MIN);T('week limit: only hand trades left',Object.keys(ex.pos).sort().join()==='C03USDT,C20USDT'&&/limit is -20%/.test(msgs.find(m=>/🛑/.test(m))||''),[ex.pos,msgs.at(-1)]);const m0=msgs.length;await go(W+2*DAY);T('stays out rest of week',Object.keys(ex.pos).length===2&&msgs.length===m0);
 await go(W+7*DAY+5*MIN);await go(W+7*DAY+6*MIN);T('starts again next Monday, total -25',sides()==='11/11'&&Math.abs(st().cum+25)<1,[sides(),st().cum]);
 for(const[s,q]of Object.entries(ex.pos))if(db['swl:own'][s])ex.px[s]*=q>0?.88:1.12;await go(W+8*DAY);await go(W+8*DAY+MIN);await go(W+8*DAY+2*MIN);await go(W+14*DAY+5*MIN);T('total limit: off for good',Object.keys(ex.pos).length===2&&st().off==='loss limit',[ex.pos,st()]);
 fresh();await go(W+5*MIN);await go(W+6*MIN);const h=Object.keys(ex.pos)[0];delete ex.pos[h];await go(W+DAY);await go(W+DAY+MIN);T('closed by hand: not opened again',!ex.pos[h]&&!db['swl:own'][h]);
 process.env.SW_LIVE='close';await go(W+DAY+3*MIN);await go(W+DAY+4*MIN);T('close: all gone',!Object.keys(ex.pos).length&&!Object.keys(db['swl:own']).length&&/everything is closed/.test(msgs.at(-1)));
 fresh({eq:60});await go(W+5*MIN);T('too little money: no orders, says how much',!ex.orders.length&&/not enough/.test(msgs[0]),msgs);console.log(msgs[0]);
 fresh({dual:true});await go(W+5*MIN);T('hedge mode refused',!ex.orders.length&&/hedge/.test(msgs[0]));fresh();db['aut:on']=new Set(['a']);await go(W+5*MIN);T('auto-trade on: refused',!ex.orders.length&&/auto-trade is on/.test(msgs[0]));
 fresh();await go(W+5*MIN);delete process.env.SW_LIVE;SL._reset();await go(W+DAY);T('switched off with coins: warning, nothing ordered',/still holds 20/.test(msgs.at(-1)));
 // guard
 fresh();db['swl:own']={C05USDT:'1'};ex.pos={C05USDT:3,C06USDT:2};const g=OWN.guard(req);T('guard hides position',(await g('GET','/fapi/v2/positionRisk')).map(p=>p.symbol).join()==='C06USDT');T('guard hides orders',(await g('GET','/fapi/v1/openAlgoOrders')).length===1);let e='';try{await g('POST','/fapi/v1/order',{symbol:'C05USDT'})}catch(x){e=x.message}T('guard refuses orders',/weekly basket/.test(e));
 console.log(ok,'ok',no,'failed');})().catch(e=>{console.error(e);process.exit(1)});
