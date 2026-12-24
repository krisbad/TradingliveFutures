const J=JSON.parse(require('fs').readFileSync(__dirname+'/pair16.json')),H=36e5,ev=[];for(const k of['wild','big'])for(const[t,h,s,r]of J[k])ev.push({t,h,s,r,k});ev.sort((a,b)=>a.t-b.t||(a.k===b.k?0:a.k==='wild'?-1:1));
const got=[];for(const x of ev){const near=got.slice(-60),open=near.filter(y=>y.t+y.h*H>x.t);if(open.some(y=>y.s===x.s)||open.filter(y=>y.k===x.k).length>=3||near.some(y=>y.k===x.k&&y.s===x.s&&y.t+24*H>x.t))continue;got.push(x);}
for(const k of['wild','big']){const l=got.filter(x=>x.k===k);console.log('second count',k,l.length,l.reduce((a,x)=>a+x.r,0).toFixed(2));}
