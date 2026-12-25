// Checks of lib/stillopen.js with a fake Binance and Redis, no network: node scripts/stillopen-test.js
'use strict';
const S=require('../lib/stillopen.js'),M=6e4;let bad=0;const T=(n,c,x)=>{if(!c)bad++;console.log((c?'ok   ':'FAIL ')+n,c?'':JSON.stringify(x));};
const T0=Date.UTC(2026,11,25,7,14),t={sym:'ENAUSDT',side:'LONG',entry:.13424,stop:.1313,risk:.00294,closeTime:T0};
let P,al,pl,calls,aut;const reset=()=>{P={symbol:'ENAUSDT',positionAmt:'219',entryPrice:'0.13407',unRealizedProfit:'-0.34'};pl={at:T0+5e3};calls=[];aut=['a'];
 al=[{symbol:'ENAUSDT',side:'SELL',orderType:'STOP_MARKET',triggerPrice:'0.1290'},{symbol:'ENAUSDT',side:'SELL',orderType:'STOP_MARKET',triggerPrice:'0.1311'},{symbol:'ENAUSDT',side:'SELL',orderType:'TAKE_PROFIT_MARKET',triggerPrice:'0.1372'}];};
const redis=async c=>c.map(([k,a])=>k==='SMEMBERS'?(a==='aut:on'?aut:['a','b']):k==='HGET'?(pl&&JSON.stringify(pl)):(()=>{throw Error('WRITE '+k);})());
let down=0;const make=()=>({sync:async()=>{},req:async(m,p)=>{calls.push(m);if(m!=='GET')throw Error('WRITE');if(down===1)throw Error('down');if(down===2)await new Promise(r=>setTimeout(r,400));return p.endsWith('positionRisk')?(P?[P]:[]):al;}});
const go=(e='SL',iv='15m',x=t)=>S.line(redis,async()=>({}),x,{type:e},iv,make,100);
(async()=>{console.error=()=>{};
 reset();let r=await go();T('ENA: open, nearest stop, result now',/still open<\/b>, now -\$0\.34\nStop on Binance: <code>0\.1311<\/code>/.test(r),r);T('only reads',calls.every(m=>m==='GET'));
 const cap='🛑 <b>STOP LOSS HIT</b>\n<b>ENAUSDT · LONG</b>\n\nEntry',c=S.put(cap,r);console.log('---\n'+c+'\n---');T('line stands under the title, rest unchanged',c.startsWith('🛑 <b>STOP LOSS HIT</b>\n💼')&&c.endsWith(cap.slice(cap.indexOf('\n'))));T('no line: message as before',S.put(cap,'')===cap);T('too long for a picture: message as before',S.put('a\n'+'x'.repeat(980),r)==='a\n'+'x'.repeat(980));
 for(const e of['TP1','TP2'])T(e+' : no line',await go(e)==='');T('TP3 : line',!!await go('TP3'));T('30m: no line',await go('SL','30m')==='');
 P=null;T('really closed: no line',await go()==='');reset();P.positionAmt='-219';T('other side: no line',await go()==='');reset();pl.at=T0-9*M;T('trade from before the alert: no line',await go()==='');reset();P.entryPrice='0.1390';T('entry far away: no line',await go()==='');reset();pl=null;T('no saved plan, entry fits: line',!!await go());
 reset();al=[al[2]];T('no stop on Binance: warning',/No stop seen/.test(await go()));reset();aut=[];T('unclear account: no line',await go()==='');
 reset();const s={...t,side:'SHORT',entry:1,stop:1.02,risk:.02};P={symbol:'ENAUSDT',positionAmt:'-5',entryPrice:'1.001',unRealizedProfit:'0.1'};al=[1.05,1.021].map(x=>({symbol:'ENAUSDT',side:'BUY',type:'STOP_MARKET',stopPrice:String(x)}));r=await go('SL','15m',s);T('short, nearest stop',/\+\$0\.10\n.*<code>1\.021</.test(r),r);
 reset();down=1;T('Binance down: no line',await go()==='');down=2;const a=Date.now();T('slow Binance: no line, message not held up',await go()===''&&Date.now()-a<250);down=0;process.env.STILL_OPEN='0';T('switched off',await go()==='');
 console.log(bad?bad+' FAILED':'all passed');process.exit(bad?1:0);})();
