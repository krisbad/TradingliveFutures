// Checks of lib/dayreport.js against a fake Binance, Redis and Telegram, no network: node scripts/dayreport-test.js
'use strict';
const D=require('../lib/dayreport.js'),H=36e5,M=6e4,DAY=D.DAY;delete process.env.WILD_LIVE_EMAIL;let bad=0;const T=(n,c,x)=>{if(!c)bad++;console.log((c?'ok   ':'FAIL ')+n,c?'':JSON.stringify(x));};
const now=Date.UTC(2026,11,25,21,6),from=D.dayOf(now)-DAY;T('the day is midnight to midnight Nairobi',from===Date.UTC(2026,11,24,21),from);
let trades=[],inc=[],orders={},pos=[],algos=[],log=[],id=1;
// one trade: side d, entry e, quantity q, exits [[time, price, share]]
const trade=(s,d,e,q,t0,ex,who='x1',bnb)=>{const f=(side,p,n,t,pnl)=>{const fee=n*p*.0005,o=id++;orders[o]={clientOrderId:who};trades.push({id:o,symbol:s,side,price:String(p),qty:String(n),realizedPnl:String(pnl),commission:String(fee),commissionAsset:'USDT',orderId:o,time:t});if(pnl)inc.push({symbol:s,incomeType:'REALIZED_PNL',income:String(pnl),asset:'USDT',time:t,tranId:id++});inc.push({symbol:s,incomeType:'COMMISSION',income:String(-fee),asset:'USDT',time:t,tranId:id++});};
 f(d>0?'BUY':'SELL',e,q,t0,0);for(const[t,p,w]of ex)f(d>0?'SELL':'BUY',p,q*w,t,(p-e)*d*q*w);};
trade('SOLUSDT',1,60,.5,from+7*H,[[from+9*H,62,.5],[from+10*H,64,.5]]);           // 15m bot long, won
trade('POWERUSDT',-1,.14,100,from-2*H,[[from+3*H,.145,1]]);                          // opened the day before, lost today
trade('RIVERUSDT',-1,1.25,40,from-5*H,[[from+19*H,1.30,1]],'x2');                    // Wild Coin Short with extra coins
trade('BTCUSDT',1,50000,.001,from+H,[[from+2*H,49000,1]],'android_abc');              // by hand
trade('OLDUSDT',1,1,10,from-DAY-9*H,[[from-DAY-H,2,1]]);                              // over before this day: only in the 7 days
trade('SUIUSDT',1,.58,10,from+20*H,[]);                                              // still open
inc.push({symbol:'RIVERUSDT',incomeType:'FUNDING_FEE',income:'0.02',asset:'USDT',time:from+4*H,tranId:id++},{incomeType:'TRANSFER',income:'5',asset:'USDT',time:from+4*H,tranId:id++});
pos=[{symbol:'SUIUSDT',positionAmt:'10',entryPrice:'0.58',unRealizedProfit:'0.05'},{symbol:'ZECUSDT',positionAmt:'-2',entryPrice:'50',unRealizedProfit:'-1'},{symbol:'XRPUSDT',positionAmt:'-10',entryPrice:'1',unRealizedProfit:'0'}];
algos=[{symbol:'SUIUSDT',side:'SELL',orderType:'STOP_MARKET',triggerPrice:'0.57',closePosition:true},{symbol:'ZECUSDT',side:'BUY',orderType:'STOP_MARKET',triggerPrice:'55',quantity:'1'},{symbol:'SUIUSDT',side:'SELL',orderType:'TAKE_PROFIT_MARKET',triggerPrice:'0.6',quantity:'5'}];
const page=(l,q)=>l.filter(x=>(!q.symbol||x.symbol===q.symbol)&&x.time>=q.startTime&&x.time<=q.endTime).sort((a,b)=>a.time-b.time).slice(0,q.limit);let down=false;
const req=async(m,p,q={})=>{log.push([m,p]);if(down)throw new Error('binance <down>');if(m!=='GET')throw new Error('WRITE');const e=p.split('/').pop();return e==='income'?page(inc,q):e==='userTrades'?page(trades,q):e==='order'?orders[q.orderId]:e==='account'?{totalWalletBalance:'14.5'}:e==='positionRisk'?pos:e==='openAlgoOrders'?algos:(()=>{throw new Error(p);})();};
const A=(sym,side,t,o)=>({sym,iv:'15m',side,entry:100,stop:side==='LONG'?98:102,tp1:102,u:2,t,posted:t+2e3,status:'x',tp:0,r:null,...o});
const jr=[A('SOLUSDT','LONG',from+7*H-5e3,{r:2,closed:from+10*H,tp:3}),A('ADAUSDT','LONG',from+8*H,{r:-1,closed:from+9*H}),A('POWERUSDT','SHORT',from-2*H-5e3,{r:-1.28,closed:from+3*H}),A('SUIUSDT','LONG',from+20*H-4e3,{}),A('DOTUSDT','SHORT',from-9*H,{r:1,closed:from-H}),A('LATEUSDT','SHORT',now-M,{})];
const db={'jr':jr,'amv:on':['a@b'],'aut:on':['a@b'],'wl:log':[{s:'RIVERUSDT',at:from-5*H,end:from+19*H,big:1}],'ws:log':[{sym:'X',end:from+H,r:.5},{sym:'Y',end:from-H,r:9}],'wn:log':[{sym:'Z',end:from+2*H,r:-1.06}]},wrote=[];
const redis=async cs=>cs.map(([c,k,...a])=>{if(c==='ZREVRANGE')return db.jr.map((x,i)=>String(i));if(c==='HMGET')return a.map(i=>JSON.stringify(db.jr[i]));if(c==='SMEMBERS')return db[k]||[];if(c==='LRANGE')return(db[k]||[]).map(x=>JSON.stringify(x));if(c==='GET')return db[k]??null;wrote.push(k);if(c==='SET'){if(db[k])return null;db[k]=1;return'OK';}if(c==='DEL'){delete db[k];return 1;}throw Error(c);});
const deps={client:()=>({req,sync:async()=>{}}),nap:async()=>{}},msgs=[];let ok=true;const send=async t=>{msgs.push(t);return{ok};},key=async()=>({}),go=t=>D.run(redis,key,send,t,deps);
(async()=>{
 T('nothing before five past midnight',await go(D.dayOf(now)+4*M)===null&&!log.length);
 await go(now);const r0=await D.build(redis,key,from,now,deps),t=r0.full,vis=x=>x.replace(/<[^>]+>/g,'').length,pic=process.env.PIC,shot=async(n,c)=>{const b=await require('../api/scan.js').__test.renderPng(c);T('picture '+n,b&&b.length>5000,b);if(pic&&b)require('fs').writeFileSync(pic+'/day-'+n+'.png',b);};console.log(t+'\n----- SENT -----\n'+msgs[0]);await shot('normal',r0.card);
 T('short text: money, trades, warnings, alerts',vis(msgs[0])<1000&&/1 won, 3 lost/.test(msgs[0])&&/NO STOP: XRP/.test(msgs[0])&&/only part: ZEC/.test(msgs[0])&&/3 sent, 1 won, 2 lost/.test(msgs[0]));
 // the day's money worked out by hand from prices: SOL +1.5-.03075, POWER -.5-(exit fee .00725), RIVER -2-.026+.02, BTC -1-.0495, SUI entry fee .0029
 const day=(.5+1-.015-.0155/2*1-.016/2*1)-(.5+.00725)-(2+.026-.02)-(1+.025+.0245)-.0029;T('money of the day',t.includes(`<b>-$${Math.abs(day).toFixed(2)}</b> for the day`),day);
 T('4 closed, 1 won',/4 closed trades: 1 won, 3 lost/.test(t));T('15m bot, longs and shorts',/15m bot: 1 won, 1 lost/.test(t)&&/longs: 1 won, 0 lost/.test(t));T('Wild Coin Short with hand coins',/Wild Coin Short: 0 won, 1 lost/.test(t)&&/RIVER short .*coins added by hand/.test(t));T('by hand',/By hand: 0 won, 1 lost/.test(t));
 T('the finished day before is not listed',!/OLD /.test(t));T('money moved in is no result',/Moved in: \$5\.00/.test(t));T('balance',/Balance now \$14\.50/.test(t));
 T('alerts sent: 3, 2 traded',/Sent: 3 \(3 longs, 0 shorts\), 2 of them traded/.test(t));T('finished 3 in R after costs',/Finished: 1 won, 2 lost, <b>-0\.5R/.test(t));T('traded or not',/you traded: 1 won, 1 lost/.test(t)&&/you did not trade: 0 won, 1 lost/.test(t));T('SOL marked as traded',/SOL long \+1\.93R · 💵 traded/.test(t));
 T('paper: only this day',/Wild Coin Short: 1 won, 0 lost, \+0\.5R/.test(t)&&/Binance Warning Short: 0 won, 1 lost, -1\.1R/.test(t));T('open: stop, half stop, no stop',/SUI long \+\$0\.05 · -\$0\.10 at its stop/.test(t)&&/ZEC short .*-\$5\.00 at its stop · ⚠️ the stop covers only part/.test(t)&&/XRP short .*NO STOP/.test(t));
 const wk=day+(10-.005-.01);T('7 days',t.includes(`Last 7 days: +$${(wk-.007-.025).toFixed(2)}`),wk-.032);
 T('only reads, one own key',log.every(x=>x[0]==='GET')&&wrote.every(k=>/^dr:sent:2026-12-25$/.test(k)),wrote);
 await go(now+M);D._reset();await go(now+2*M);T('sent once, also after a restart',msgs.length===1);
 D._reset();delete db['dr:sent:2026-12-25'];ok=false;await go(now);ok=true;await go(now+M);const n=msgs.length;await go(now+11*M);await go(now+30*M);T('Telegram refused: again after 10 minutes, then once',n===2&&msgs.length===3,[n,msgs.length]);
 D._reset();delete db['dr:sent:2026-12-25'];await D.run(redis,key,async()=>{throw Error('timeout');},now,deps);await go(now+11*M);T('no clear answer: not sent twice',msgs.length===3);
 D._reset();delete db['dr:sent:2026-12-25'];down=true;for(let i=0;i<6;i++)await go(now+i*11*M);T('Binance down: three tries, then without the money part',msgs.length===4&&/could not be read: binance &lt;down&gt;/.test(msgs[3])&&/3 sent, 1 won/.test(msgs[3]),msgs.length);down=false;
 D._reset();delete db['dr:sent:2026-12-25'];process.env.DAY_REPORT='0';await go(now);T('switched off',msgs.length===4);delete process.env.DAY_REPORT;
 for(let i=0;i<90;i++){db.jr.push(A('LONGNAME'+i+'USDT','SHORT',from+i*9*M,{r:i%2?1:-1,closed:from+20*H}));trade('MANY'+i+'USDT',1,1,10,from+i*M,[[from+H*3,i%2?1.01:.99,1]]);}
 D._reset();await go(now);const r1=await D.build(redis,key,from,now,deps),b=r1.full;T('busy day: short text fits under a picture',vis(msgs[4])<1000,vis(msgs[4]));await shot('busy',r1.card);T('a very busy day still fits',b.length<4000&&/94 closed trades: 46 won, 48 lost/.test(b)&&/…/.test(b),b.length);
 for(let i=0;i<2300;i++)inc.push({symbol:'SOLUSDT',incomeType:'FUNDING_FEE',income:'0.001',asset:'USDT',time:from+5*H+Math.floor(i/3),tranId:id++});const x=await D.build(redis,key,from,now,deps),f=/, funding ([+-]\S+)/.exec(x.full)[1];T('more than 1,000 rows: none lost, none twice',f==='+$2.32',f);
 inc=[];trades=[];pos=[];db.jr=[];db['ws:log']=db['wn:log']=[];const q=await D.build(redis,key,from,now,deps);T('quiet day',/no trade closed/.test(q.text)&&/none finished/.test(q.text));await shot('quiet',q.card);
 console.log(bad?bad+' FAILED':'all passed');process.exit(bad?1:0);
})();
