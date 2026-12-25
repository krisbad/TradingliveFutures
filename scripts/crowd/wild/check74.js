// three74.js again, own code: node check74.js
const M='/tmp/claude-0/s/494995305818/scratchpad/mid/',L=require(M+'lib15.js'),{events,retests,btcFor}=require('./three74.js'),Q=9e5;let same=0,tot=0,n0=0,bad=0,al=0,aln=0;
const BT=L.series('BTCUSDT',L.all).map(b=>({...b,e:retests(b).ev.map(x=>x[0])}));console.log('Bitcoin runs',BT.map(b=>new Date(b.t0).toISOString().slice(0,10)+' '+b.n).join(', '),'retests',BT.map(b=>b.e.length).join());
for(const s of L.syms.slice().sort().filter((x,i)=>i%25===7).slice(0,10)){const r=L.series(s,L.all).find(x=>x.n>7000);if(!r)continue;const B=btcFor(BT,r);if(!B){console.log(s,'no Bitcoin candles');continue;}
 for(const i of[5,3000]){aln++;const t=r.t0+i*Q,b=BT.find(b=>b.t0<=t&&t<b.t0+b.n*Q);al+=b.c[(t-b.t0)/Q]===B.c[i];}
 const E=events(r,B,B.e).E,N=6000,cut={...r,n:N};for(const k of'ohlcv')cut[k]=r[k].slice(0,N);const cb={o:B.o.slice(0,N),c:B.c.slice(0,N),e:B.e.filter(i=>i<N)},F=events(cut,cb,cb.e).E;E.forEach((e,k)=>{tot++;const a=JSON.stringify(e.filter(i=>i<N))===JSON.stringify(F[k]);same+=a;if(!a)console.log('differs',s,k);});
 const{o,h,l,c}=r,lo=i=>Math.min(...l.slice(i-20,i)),A=i=>{let a=0;for(let q=i-13;q<=i;q++)a+=Math.max(h[q]-l[q],Math.abs(h[q]-c[q-1]),Math.abs(l[q]-c[q-1]));return a/14;};
 for(const k of[1,2])for(const i of E[k]){n0++;let w=0;for(let j=i-23;j<=i;j++)w|=c[j]<lo(j);bad+=(k===2)!==!!w||!B.e.includes(i);}
 const own=E[0];for(const i of E[3]){n0++;bad+=!own.some(j=>i>=j&&i-j<8);}
 // the retest itself: broken line, red candle under it, close back within 6 candles
 const lines=i=>{const z=[];for(let b=i-1;b>=i-6;b--){const X=lo(b);if(c[b]<X&&c[b-1]>=X*(1-1e-12)&&h[i]>=X-.3*A(i)*(1+1e-9)&&c[i]<X&&c[i]<o[i]&&Math.min(...l.slice(b,i))<=X-.5*A(i)*.4)z.push(X);}return z;}; // two breaks can both fit: any of them
 for(const i of own){n0++;bad+=!lines(i).length;}
 for(const i of E[6]){n0++;bad+=!own.some(j=>i>j&&i-j<=144&&lines(j).some(X=>c[i]<X*(1+1e-9))&&Math.max(...h.slice(j+1,i))>=c[j]+4*A(j)*(1-1e-9));}
 for(const i of E[7]){n0++;bad+=!own.some(j=>i>j&&i-j<=48&&lines(j).some(X=>c[i]<X&&Math.max(...c.slice(j+1,i))>X));}}
console.log('Bitcoin candle at the right time:',al,'of',aln,'| no future data:',same,'of',tot,'lists equal after cutting | conditions hold:',n0-bad,'of',n0);
