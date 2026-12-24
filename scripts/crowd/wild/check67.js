// lines 1, 2, 5, 7 and the cut-off test of line67.js again: node check67.js
const M='/tmp/claude-0/s/494995305818/scratchpad/mid/',L=require(M+'lib15.js'),{events}=require('./line67.js');let bad=0,n0=0,same=0,tot=0;
for(const s of L.syms.slice().sort().filter((x,i)=>i%25===3).slice(0,8)){const r=L.series(s,L.all).find(x=>x.n>6000);if(!r)continue;const E=events(r).E;
 // no future data: cut the candles off, events before the cut must be the same
 const N=5000,cut={...r,n:N};for(const k of'ohlcv')cut[k]=r[k].slice(0,N);const F=events(cut).E;E.forEach((e,k)=>{tot++;same+=JSON.stringify(e.filter(i=>i<N))===JSON.stringify(F[k]);});
 // plain: big red candle and box conditions hold at every event
 const{o,h,l,c,v}=r,tr=i=>Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])),A=i=>{let a=0;for(let q=i-13;q<=i;q++)a+=tr(q);return a/14;};
 for(const i of E[7]){n0++;let y=0;for(let b=i-1;b>=i-24;b--)if(o[b]-c[b]>=2*A(b-1)*(1-1e-9)&&h[i]>=(o[b]+c[b])/2-.3*A(i)*(1+1e-9)&&c[i]<(o[b]+c[b])/2&&c[i]<o[i]&&Math.min(...l.slice(b+1,i))<=c[b])y=1;bad+=!y;}
 for(const i of E[5]){n0++;let y=0;for(let b=i-1;b>=i-24;b--){const B=Math.min(...l.slice(b-32,b)),H=Math.max(...h.slice(b-32,b));if(H-B<=5*A(b-1)*(1+1e-9)&&c[b]<B&&h[i]>=B-.3*A(i)*(1+1e-9)&&c[i]<B&&c[i]<o[i])y=1;}bad+=!y;}}
console.log('no future data:',same,'of',tot,'lists equal after cutting; box and big red candle conditions hold:',n0-bad,'of',n0);
