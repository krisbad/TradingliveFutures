// Checks of the fixed size (2 USDT at 25x) of lib/wildlive.js, fake Binance and Redis from wildlive-test.js: node scripts/wildlev-test.js
// The older sizes: WILD_LIVE_MARGIN=0 node scripts/wildlive-test.js
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, 'wildlive-test.js'), 'utf8'), cut = src.indexOf('(async()=>{\n');
process.env.BOT = ''; process.env.WILD_LIVE_MARGIN = '2'; process.env.WILD_LIVE_LEV = '25';
const body = `(async()=>{
 const lev=()=>ex.log.filter(x=>x[0]==='leverage').map(x=>x[1].leverage),mt=()=>ex.log.filter(x=>x[0]==='marginType').map(x=>x[1].marginType),pos=()=>Object.values(ex.pos).map(P=>+(-P.q*P.e).toFixed(2));
 fresh({eq:15});await go(t0+M);T('$15, stops 8%: three times $50 lose $12 at the stops, exactly 80%: three trades',pos().join()==='50,50,50',pos());
 T('25x, cross margin',lev().join()==='25,25,25'&&mt().every(x=>x==='CROSSED'),[lev(),mt()]);
 T('each with a stop and 3 targets for the whole position',ex.algo.length===3&&ex.lim.length===9&&st().open.every(o=>Math.abs(o.tp.reduce((a,x)=>a+x.q,0)-o.q)<1e-9));console.log(msgs[0]);
 fresh({eq:14.5});await go(t0+M);T('$14.50: the third does not fit, said on Telegram',pos().length===2&&msgs.some(x=>/skipped/.test(x)&&/may be lost/.test(x)),msgs);await go(t0+4*H+M);T('nor 4 hours later',pos().length===2);
 fresh({eq:14.5});await go(t0+M);clock=t0+30*M;hit('AUSDT',91);await go(t0+31*M);await go(t0+45*M);await go(t0+4*H+M);T('a stop at entry frees the room',Object.keys(ex.pos).length===3,ex.pos);
 fresh({eq:4});await go(t0+M);T('$4: no trade, the stop would cost too much',!orders().length);
 fresh({eq:15,fail:(m,p,a)=>p.endsWith('leverage')&&a.leverage>10?'refuse':null},'1',['AUSDT']);await go(t0+M);T('coin allows only 10x: 2 USDT at 10x = $20',pos().join()==='20'&&st().open[0].lev===10&&Math.abs(st().open[0].tp.reduce((a,x)=>a+x.q,0)-.2)<1e-9,[pos(),st().open]);
 fresh({eq:15,fail:(m,p)=>p.endsWith('leverage')?'refuse':null},'1',['AUSDT']);await go(t0+M);T('leverage cannot be set: no trade, nothing left behind',!orders().length&&!st().open.length&&!Object.keys(db['wl:own']||{}).length);
 fresh({eq:15,fail:(m,p)=>p.endsWith('marginType')?'refuse':null},'1',['AUSDT']);await go(t0+M);T('cross margin refused for an unknown reason: no trade',!orders().length&&!st().open.length);
 fresh({eq:15},'plan');await go(t0+M);T('plan counts the same way',/50\\.00/.test(msgs[0])&&!ex.log.length,msgs);
 fresh({eq:15},'1',['BUSDT']);db['wl:own']={AUSDT:String(t0-4*H)};db['wl:state']=JSON.stringify({open:[{s:'AUSDT',t:t0-4*H,at:t0-4*H,R:.1,aim:100,e:100,q:.05,tp:[{k:2,q:.05,px:'80',id:'77'}],lv:0,stop0:110,stop:110,stopId:'9',lev:5,told:1}],rest:{},step:''});
 ex.pos.AUSDT={q:-.05,e:100};ex.algo.push({algoId:9,symbol:'AUSDT',orderType:'STOP_MARKET',triggerPrice:'110',quantity:'0.05'});ex.lim.push({symbol:'AUSDT',orderId:77,price:'80',quantity:'0.05'});OWN._reset();await go(t0+M);
 T('the small trade already open is not touched',ex.pos.AUSDT.q===-.05&&ex.log.every(x=>x[1].symbol!=='AUSDT')&&pos().includes(50),ex.log);
 process.env.WILD_LIVE_MARGIN='0';fresh({eq:15});await go(t0+M);T('WILD_LIVE_MARGIN=0: the small sizes again',pos().length>0&&pos().every(v=>v<6)&&mt().every(x=>x==='ISOLATED'),pos());
 console.log(bad+' failed');process.exit(bad?1:0);})();`;
const need = x => require(x.startsWith('.') ? path.resolve(__dirname, x) : x);
new Function('require', 'process', '__dirname', src.slice(0, cut) + body)(need, process, __dirname);
