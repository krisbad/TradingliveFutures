// light data for the wild-coin rule by volume rank: same entry, stop and exit code as day24m.js. usage: node gen.js part parts
const s0=require('fs').readFileSync(__dirname+'/../day24m.js','utf8');const L=require('./lib15.js'),fs=require('fs'),{series,U,Q}=L,[,,part,parts]=process.argv.map(Number),COST=.0014,FD=__dirname+'/fut/';
const cutS=(a,b)=>{const i=s0.indexOf(a),j=s0.indexOf(b,i);if(i<0||j<0)throw a;return s0.slice(i,j);};
const pre=cutS('let fu=[];','\n'),atrS=cutS("const A=new Float64Array(n).fill(NaN)",'\n'),simS=cutS('const sim=','\n');
const uni=JSON.parse(fs.readFileSync(__dirname+'/m15/uni.json')).uni,rank={};for(const m in uni)uni[m].forEach((s,i)=>(rank[m]=rank[m]||{})[s]=i);
const out=[],syms=L.syms.slice().sort();const run=new Function('s','si','L','fs','FD','COST','Q','rank','out','series',pre+`for(const r of series(s,L.all)){const{o,h,l,c,v,tb,oi,n,t0,crowd}=r;if(n<900)continue;`+atrS+`\n`+simS+`
 for(let i=Math.round((Math.ceil(t0/144e5)*144e5-t0)/Q);i+97<n;i+=16){if(i<700)continue;const t=t0+i*Q,k=(rank[L.mOf(t)]||{})[s];if(k===undefined||!(A[i-1]>0))continue;const y=[sim(i,1,3),sim(i,-1,3),sim(i,-1,1.5)];if(y.some(z=>!z))continue;out.push([t/36e5,si,k,y[0][0],y[1][0],y[2][0],y[0][1],y[1][1],Math.log(crowd[i-1]),A[i-1]/c[i-1]]);}}`);
syms.forEach((s,si)=>{if(si%parts===part&&s!=='BTCUSDT')run(s,si,L,fs,FD,COST,Q,rank,out,series);});
const f=new Float32Array(out.length*10);out.forEach((x,i)=>f.set(x,i*10));fs.writeFileSync(__dirname+`/g-${part}.f32`,Buffer.from(f.buffer));fs.writeFileSync(__dirname+'/syms.json',JSON.stringify(syms));console.log(part,out.length);
