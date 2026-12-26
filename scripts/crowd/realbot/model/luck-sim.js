// Needs a copy of api/scan.js that also exports __m = { buildModel, setU, lean }.
// no edge at all: random entry numbers, results shared within a 4 h window, model checked every 10 new trades from 200 to 600. How often does it ever switch itself on?
const M=require("./api/scan.js").__m;M.setU(M.lean.filter(n=>n!=='long'));const sd=+process.argv[2],K=+process.argv[3];
let a=sd;const R=()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296},G=()=>Math.sqrt(-2*Math.log(1-R()))*Math.cos(6.2832*R());
let ever=0,now=0;for(let k=0;k<K;k++){const L=[];let t=Date.UTC(2026,8,1);while(L.length<600){t+=144e5*(1+Math.floor(R()*2));const m=G(),mk=Array.from({length:18},G),c=1+Math.floor(R()*7);for(let i=0;i<c&&L.length<600;i++){const win=0.5*m+G()>-0.1;L.push({side:'SHORT',t:t+i*9e5,r:win?1.1:-1.0,rs:win?1.1:-1.0,rp:win?1.1:-1.0,vol:1e7+R()*3e8,sp:2,f:Array.from({length:18},(_,j)=>j<9?G():0.8*mk[j]+0.6*G())})}}
let e=false,l=false;for(let n=200;n<=600;n+=10){const p=M.buildModel(L.slice(0,n)).pub;if(!p.auc&&n===600&&k===0)console.error(p.reason);l=p.active;if(l)e=true}ever+=e;now+=l}
console.log(JSON.stringify({K,ever,now}));
