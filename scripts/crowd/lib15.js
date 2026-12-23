// loads 15m series, stitched per coin into unbroken runs; W = 11 columns
const fs=require('fs'),dir=__dirname+'/m15/',{M,uni}=JSON.parse(fs.readFileSync(dir+'uni.json'));const Q=9e5,END=Date.UTC(2026,11,1);M.push(END);
const U={};for(const i in uni)U[i]=new Set(uni[i]);
function series(sym,months){const out=[];let run=null;for(const mi of months){const f=dir+sym+'-'+mi+'.bin';if(!fs.existsSync(f)){run=null;continue;}const b=fs.readFileSync(f),A=new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));if(!run||run.last!==mi-1){run={t0:M[mi],parts:[],last:mi};out.push(run);}run.parts.push(A);run.last=mi;}
 return out.map(r=>{const n=r.parts.reduce((a,p)=>a+p.length/11,0),C=Array.from({length:11},()=>new Float64Array(n));let k=0;for(const p of r.parts)for(let i=0;i<p.length/11;i++,k++)for(let c=0;c<11;c++)C[c][k]=p[i*11+c];let[o,h,l,c,v,tb,nt,oi,top,crowd,oic]=C;for(let i=1;i<n;i++)if(!(c[i]>0)&&c[i-1]>0){o[i]=h[i]=l[i]=c[i]=c[i-1];v[i]=0;tb[i]=0;nt[i]=0;}return{sym,t0:r.t0,n,o,h,l,c,v,tb,nt,oi,top,crowd,oic};});}
const syms=[...new Set(fs.readdirSync(dir).filter(f=>f.endsWith('.bin')).map(f=>f.replace(/-\d+\.bin$/,'')))];
const mOf=t=>{let i=0;while(i+1<M.length&&M[i+1]<=t)i++;return i;};
// rolling mean and sd of the w values BEFORE i (NaN skipped, needs 60%)
function roll(x,w){const n=x.length,m=new Float64Array(n).fill(NaN),s=m.slice();let a=0,b=0,k=0;for(let i=0;i<n;i++){if(k>=w*.6){m[i]=a/k;s[i]=Math.sqrt(Math.max(0,b/k-(a/k)**2));}if(x[i]===x[i]){a+=x[i];b+=x[i]*x[i];k++;}if(i>=w&&x[i-w]===x[i-w]){a-=x[i-w];b-=x[i-w]**2;k--;}}return{m,s};}
const z=(x,w)=>{const{m,s}=roll(x,w);return x.map((v,i)=>s[i]>1e-12?(v-m[i])/s[i]:NaN);};
const ext=(a,n,d)=>{const o=new Float64Array(a.length).fill(NaN),q=[];let hd=0;for(let i=0;i<a.length;i++){if(i>=n)o[i]=a[q[hd]];while(q.length>hd&&(d>0?a[q[q.length-1]]<=a[i]:a[q[q.length-1]]>=a[i]))q.pop();q.push(i);if(q[hd]<=i-n)hd++;}return o;};// of the n bars BEFORE i
const psum=(x,w)=>{const o=new Float64Array(x.length).fill(NaN);let a=0;for(let i=0;i<x.length;i++){a+=x[i]||0;if(i>=w)a-=x[i-w]||0;if(i>=w-1)o[i]=a;}return o;};
module.exports={M,U,Q,series,syms,mOf,roll,z,ext,psum,all:[...Array(48).keys()]};
