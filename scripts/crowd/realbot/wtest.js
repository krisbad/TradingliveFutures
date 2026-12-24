const fs=require('fs'),R=process.argv[2];const d=JSON.parse(fs.readFileSync('/tmp/claude-0/s/494995305818/scratchpad/rb/47/bt-cache/15m-80d-top40.json'));
const S=require(R+'/api/scan.js'),T=S.__test;let ok=0,bad=0;const is=(n,c)=>{c?ok++:(bad++,console.log('FAIL',n));};
is('30m off',T.wideCfg('30m',{})===0);is('15m from',T.wideCfg('15m',{})===T.WIDE_FROM);is('link off',T.wideCfg('15m',{wshort:'0'})===0);is('link on',T.wideCfg('15m',{wshort:'1'})===1);
process.env.WIDE_SHORT='0';is('env off',T.wideCfg('15m',{})===0);delete process.env.WIDE_SHORT;is('from 07:00',new Date(T.WIDE_FROM).toISOString()==='2026-12-24T07:00:00.000Z');
let ns=0,nl=0;for(const s of d.syms.slice(0,10)){const k=d.k[s+':15m'],h=k.map(x=>x[2]),l=k.map(x=>x[3]),c=k.map(x=>x[4]);for(let i=300;i<2300;i++){T.setWide(5000);T.wideAt(4999);const a=T.signalAt(h,l,c,i,true,null,0);T.wideAt(5000);const b=T.signalAt(h,l,c,i,true,null,0);
 if(!a||!b||!a.side||!b.side)continue;if(a.side==='LONG'){nl++;is('long same',JSON.stringify(a)===JSON.stringify(b)&&!b.wst);}else{ns++;is('old short untagged',!a.wst);is('short wider',b.wst===1&&b.risk>=a.risk-1e-12&&b.risk/b.entry<=.0601);is('tp',Math.abs(b.entry-b.tp1-b.risk)<1e-9&&Math.abs(b.stop-b.entry-b.risk)<1e-9);is('size',Math.abs((b.sizeR||b.risk)/(a.sizeR||a.risk)-1.2)<2e-3);}}}
console.log('longs',nl,'shorts',ns,'ok',ok,'fail',bad);
