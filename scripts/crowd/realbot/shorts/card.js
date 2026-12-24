const fs=require('fs'),d=JSON.parse(fs.readFileSync(__dirname+'/../rb/47/bt-cache/15m-80d-top40.json')),R=__dirname+'/../rel2/';
const T=require(R+'api/scan.js').__test,L=require(R+'lib/autotrade.js');(async()=>{
let c=T.retestCfg;console.log('cfg',c('15m',{},[]),!c('30m',{},[]),!c('15m',{sretest:'0'},[]),!c('15m',{sretest:'1'},[]),!c('15m',{},['sretest']));process.env.RETEST_SHORT='0';console.log('env off',!c('15m',{},[]));
T.setNR('SHORT','retest',true);T.setWide(1);let hit=null;
for(const s of d.syms.slice(3)){const k=d.k[s+':15m'],h=k.map(x=>x[2]),l=k.map(x=>x[3]),cl=k.map(x=>x[4]),o=k.map(x=>x[1]);for(let i=3000;i<3400;i++){T.setRetest(k[i][0]+1);T.wideAt(k[i][0]);const no=T.retestSignalAt('SHORT',h,l,cl,o,i);T.setRetest(0);T.wideAt(k[i][0]);const r=T.retestSignalAt('SHORT',h,l,cl,o,i);if(no)console.log('FAIL cut');if(r&&r.side&&!hit){hit={s,k,i,r};}}if(hit)break;}
const {s,k,i,r}=hit,n=i;const x={sym:s,...r,tp2:r.tp3,w1:.6,idx:i,closeTime:k[i][0]+9e5-1,vol:9e7,live:r.entry,pat:['crt1h'],events:[],status:'OPEN',rl:{arm:'RETEST SHORT',stake:1,trades:0},feat:[]};
console.log(s,'stop %',(r.risk/r.entry*100).toFixed(2),'risk/atr',(r.risk/r.atr).toFixed(2),'lvl',r.lvl,'entry',r.entry);
const O=k.map(b=>[b[1],b[2],b[3],b[4],b[0]+9e5-1]);
const e=T.entryCard(x,O,n,'15m',true);console.log(e.caption,'\nlen',T.capLen(e.caption));fs.writeFileSync(__dirname+'/e.png',await T.renderPng(e.tree));
const ev={type:'TP1',time:k[i+9][0],price:x.tp1,r:1,idx:i+9};x.events.push(ev);const q=T.outcomeCard(x,ev,O,i+12,'15m',10,true);console.log(q.caption);fs.writeFileSync(__dirname+'/o.png',await T.renderPng(q.tree));
})();
