// raw top trader ratio (positions) for every row of g-<part>.f32, read 15 minutes before the entry. node top27.js <part>
const L=require('./lib15.js'),fs=require('fs'),p=process.argv[2],b=fs.readFileSync(__dirname+`/g-${p}.f32`),G=new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length)),n=G.length/10,sy=JSON.parse(fs.readFileSync(__dirname+'/syms.json')),o=new Float32Array(n*2).fill(NaN),by=new Map();
for(let i=0;i<n;i++){const s=G[i*10+1];(by.get(s)||by.set(s,[]).get(s)).push(i);}
for(const[s,l]of by)for(const r of L.series(sy[s],L.all))for(const i of l){const j=(G[i*10]*36e5-r.t0)/9e5;if(j>0&&j<r.n){o[i*2]=r.top[j-1];o[i*2+1]=Math.log(r.crowd[j-1])-G[i*10+8];}}
let bad=0,k=0;for(let i=0;i<n;i++)if(o[i*2+1]===o[i*2+1]){k++;bad+=Math.abs(o[i*2+1])>1e-5;}console.log(p,n,'crowd found',k,'different',bad);fs.writeFileSync(__dirname+`/top-${p}.f32`,Buffer.from(o.buffer));
