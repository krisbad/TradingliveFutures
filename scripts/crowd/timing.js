// AGAINST THE CROWD with better 15m execution. usage: node cxt.js years N  (6 start hours averaged, 24h hold, 0.14% per changed coin, real funding)
const L=require('./lib15.js'),fs=require('fs'),{Q}=L,ST=144e5,DAY=864e5;const Y=process.argv[2].split(',').map(Number),N=+process.argv[3]||10;const cr=JSON.parse(fs.readFileSync(__dirname+'/m15/crowdrank.json'));
const lo=Date.UTC(Y[0],Y[0]===2022?2:0,1),hi=Math.min(Date.UTC(Y[Y.length-1]+1,0,1),L.M[L.M.length-1]-2*DAY);
const steps=[];for(let t=lo;t<hi;t+=ST)if(cr[t])steps.push(t);
const pick=(t,n)=>{const e=Object.entries(cr[t]).sort((a,b)=>a[1]-b[1]).map(x=>x[0]);return{L:e.slice(0,n),S:e.slice(-n)};};
// baskets: plain and "keep until it leaves the best 2N"
const B={plain:{},keep:{}};for(const t of steps){B.plain[t]=pick(t,N);const p=B.keep[t-DAY],w=pick(t,2*N),o={};for(const k of['L','S']){const order=k==='L'?w.L:w.S.slice().reverse(),kept=p?p[k].filter(s=>order.includes(s)):[];o[k]=[...kept,...order.filter(s=>!kept.includes(s))].slice(0,N);}B.keep[t]=o;}
const need={};for(const b in B)for(const t in B[b])for(const k of['L','S'])for(const s of B[b][t][k])(need[s]??=new Set()).add(+t);
const X={};// coin|t -> measurements
for(const s in need){let fu=[];try{fu=JSON.parse(fs.readFileSync(__dirname+'/fut/'+s+'.fund'));}catch(e){}
 for(const r of L.series(s,L.all)){const{n,o,h,l,c,t0}=r;for(const t of need[s]){const i=(t-t0)/Q;if(i<100||i+96>=n||!(o[i]>0))continue;const e=o[i],x=o[i+96];let v=0,m=0;const w=Math.min(672,i-1);for(let j=i-w;j<i;j++)v+=Math.log(c[j]/c[j-1])**2||0;const sd=Math.sqrt(v/w)*Math.sqrt(96);
  const q={r:x/e-1,sd,f:0,m4:c[i-1]/c[i-17]-1};for(const[ft,fr]of fu)if(ft>t+6e4&&ft<=t+DAY+6e4)q.f+=fr;
  for(const d of[1,-1]){const z={};let sm=0;for(let j=i-20;j<i;j++)sm+=c[j];
   // dip: limit 0.25 daily sd better, 8 h, then market / skip ; confirm: first close on the right side of SMA20 within 8 h, then market
   for(const[nm,k]of[['dip',.25],['dip2',.5]]){const lv=e*(1-d*k*sd);let hit=0;for(let j=i;j<i+32&&!hit;j++)if(d>0?l[j]<lv:h[j]>lv)hit=1;z[nm]=x/(hit?lv:o[i+32])-1;z[nm+'s']=hit?x/lv-1:null;}
   let en=o[i+32],ok=0;for(let j=i;j<i+32;j++){sm+=c[j]-c[j-20];if(d*(c[j]-sm/20)>0){en=o[j+1];ok=1;break;}}z.conf=x/en-1;z.confs=ok?z.conf:null;
   for(const k of[1.5,2.5]){const sv=e*(1-d*k*sd);let out=null;for(let j=i;j<i+96;j++)if(d>0?l[j]<=sv:h[j]>=sv){out=(d>0?Math.min(sv,o[j]):Math.max(sv,o[j]))/e-1;break;}z['st'+k]=out;}
   for(const k of[2]){const tv=e*(1+d*k*sd);let out=null;for(let j=i;j<i+96;j++)if(d>0?h[j]>=tv:l[j]<=tv){out=tv/e-1;break;}z.tp=out;}
   q[d]=z;}X[s+'|'+t]=q;}}}
function run(bk,o={}){const D={},held={};for(const t of steps){const b=B[bk][t],p=held[t-DAY],H=held[t]={L:new Set(),S:new Set()};let R=0;for(const[k,d]of[['L',1],['S',-1]]){const l=b[k].map(s=>({s,q:X[s+'|'+t]})).filter(x=>x.q);if(!l.length)continue;const w=l.map(x=>o.vol?1/Math.max(.015,x.q.sd):1),W=w.reduce((a,x)=>a+x,0);l.forEach((x,i)=>{const nw=!p||!p[k].has(x.s);let r=x.q.r,cost=nw?.0014:0;const z=x.q[d];if(nw&&o.en){r=z[o.en];if(r===null)return;}if(o.skipm&&nw&&d*x.q.m4>0)return;let out=0;for(const st of[].concat(o.stop||[]))if(!out&&z[st]!==null){r=z[st];out=1;}if(!out)H[k].add(x.s);R+=(d*r-d*x.q.f-cost)*w[i]/W/2;});}const w=Math.floor((t+3*DAY)/(7*DAY));D[w]=(D[w]||0)+R*100/6;}return D;}
const sum=o=>Object.values(o).reduce((a,x)=>a+x,0);const base=run('plain');
const show=(n,W)=>{const a=Object.keys(W).sort((x,y)=>x-y).map(k=>W[k]);let c=0,tp=0,dd=0;for(const v of a){c+=v;tp=Math.max(tp,c);dd=Math.max(dd,tp-c);}const m=c/a.length,sd=Math.sqrt(a.reduce((x,y)=>x+(y-m)**2,0)/a.length);const df=Object.keys(W).map(k=>W[k]-(base[k]||0)),dm=df.reduce((x,y)=>x+y,0)/df.length,ds=Math.sqrt(df.reduce((x,y)=>x+(y-dm)**2,0)/df.length);const by=Y.map(y=>{const z=Object.keys(W).filter(k=>new Date(k*7*DAY).getUTCFullYear()===y);return z.reduce((x,k)=>x+W[k],0).toFixed(0)+'%'});
 console.log(n.padEnd(40),by.join(' | ').padEnd(16),`total ${c.toFixed(0)}% fall ${dd.toFixed(0)}% ratio ${(m/sd*Math.sqrt(52)).toFixed(2)}  against today's: ${(c-sum(base)).toFixed(0)}% (t ${ds>0?(dm/ds*Math.sqrt(df.length)).toFixed(1):'-'})`);};
console.log('N',N,Y.join(','));show('as in the paper test',base);
for(const[n,b,o]of[['keep a coin until it leaves the best 2N','keep',{}],['equal risk per coin','plain',{vol:1}],['keep + equal risk','keep',{vol:1}],['wait for a small dip, else in after 8h','plain',{en:'dip'}],['wait for a bigger dip, else after 8h','plain',{en:'dip2'}],['only if the small dip comes','plain',{en:'dips'}],['wait for 15m close over SMA20, else 8h','plain',{en:'conf'}],['stop 1.5 daily moves','plain',{stop:'st1.5'}],['stop 2.5 daily moves','plain',{stop:'st2.5'}],['take profit 2 daily moves','plain',{stop:'tp'}],['new coins only after 4h against','plain',{skipm:1}],['4h against + take profit','plain',{skipm:1,stop:'tp'}]])show(n,run(b,o));
