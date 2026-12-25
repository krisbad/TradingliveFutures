// PLAN77.md: the conditions written again the slow way, and lists after cutting the future off
const M='/tmp/claude-0/s/494995305818/scratchpad/mid/',L=require(M+'lib15.js'),{events}=require('./three77.js'),Q=9e5;let same=0,cuts=0,eq=0,all=0,tbad=0;
const ks=['v','tb','o','h','l','c'];
for(const s of['SOLUSDT','LINKUSDT','1000PEPEUSDT','AVAXUSDT','GALAUSDT','SUIUSDT'])for(const r0 of L.series(s,L.all)){if(r0.n<9000)continue;const N=9000,cut=(m)=>{const x={n:m,t0:r0.t0};for(const k of ks)x[k]=r0[k].slice(0,m);return x;},r=cut(N),{o,h,l,c,v,tb,t0}=r,E=events(r).E;
 for(const m of[4000,6123,7777]){const e=events(cut(m)).E;for(let k=1;k<7;k++){cuts++;same+=JSON.stringify(e[k])===JSON.stringify(E[k].filter(i=>i<m));}}
 for(let i=0;i<N;i++)if(tb[i]>v[i]*1.0001||tb[i]<0)tbad++;
 const A=i=>{let a=0;for(let j=i-13;j<=i;j++)a+=Math.max(h[j]-l[j],Math.abs(h[j]-c[j-1]),Math.abs(l[j]-c[j-1]));return a/14;},P=[];let p=0;for(let i=0;i<N;i++){p+=2*(tb[i]||0)-(v[i]||0);P.push(p);}
 const last=(f,a,b)=>{let m=a;for(let j=a;j<b;j++)if(f(j)>=f(m))m=j;return m;},R=(a,b)=>Array.from({length:b-a},(_,j)=>a+j);
 const nh=j=>j>=96&&h[j]>Math.max(...h.slice(j-96,j)),div=j=>{const q=last(x=>h[x],j-96,j);return j-q>=8&&P[q]>P[j];},ds=i=>i-Math.round(((t0+i*Q)%864e5)/Q);
 const B=Array.from({length:7},()=>new Set());for(let i=300;i<N;i++){const a=A(i);
  let j=i-1;while(j>=i-8&&!nh(j))j--;if(j>=i-8&&div(j)&&c[i]<l[j]&&R(j+1,i).every(x=>c[x]>=l[j]))B[1].add(i);
  if(P[i]>Math.max(...P.slice(i-96,i))&&Math.max(...c.slice(i-96,i))-c[i]>=2*a&&c[i]<o[i])B[2].add(i);
  const d=ds(i),c3=x=>Math.max(...h.slice(d,x+1))-o[d]>=8*A(x)&&c[x]<o[d],c4=x=>c[d-1]-o[d-96]>=8*A(x)&&c[x]<o[d-96];if(c3(i)&&!R(d,i).some(c3))B[3].add(i);if(c4(i)&&!R(d,i).some(c4))B[4].add(i);
  const w=R(i-15,i+1),dn=c[i-16]-c[i];if(w.filter(x=>c[x]<o[x]).length>=11&&dn>=2*a&&dn<=6*a&&w.every(x=>h[x]-l[x]<=1.5*a))B[5].add(i);
  const u=R(i-12,i),t=Math.max(...u.map(x=>h[x]));if(c[i]<Math.min(...u.map(x=>l[x]))&&u.filter(x=>h[x]>=t-.2*a&&h[x]>l[x]&&h[x]-Math.max(o[x],c[x])>=.4*(h[x]-l[x])).length>=3)B[6].add(i);}
 const cnt=[];for(let k=1;k<7;k++){const e=E[k].filter(i=>i>=300);cnt.push(e.length+'/'+B[k].size);all+=new Set([...e,...B[k]]).size;eq+=e.filter(i=>B[k].has(i)).length;}console.log(s,cnt.join(' '));}
console.log('no future data:',same,'of',cuts,'lists equal | setups found by both programs:',eq,'of',all,'| wrong buy volumes',tbad);
