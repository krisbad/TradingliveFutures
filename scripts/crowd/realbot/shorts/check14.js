// the side-by-side account again, own code
const J=JSON.parse(require('fs').readFileSync(__dirname+'/risk14.json')),DAY=864e5,H=36e5,n=[0,0],R=[0,0];
for(let i=0;i<18;i++){const ev=[];for(const[t,h,s,r]of J.wild[i])ev.push({t,e:t+h*H,s,r,k:1,block:t+Math.max(24,h)*H});for(const q of J.live[i])if(q[6]>=3e7)ev.push({t:q[0]+1,e:q[1]+1,s:q[2],r:q[3],w:q[5],k:0});
 ev.sort((x,y)=>x.t-y.t||y.k-x.k);const took=[];
 for(const x of ev){const open=took.filter(y=>y.e>x.t),same=open.filter(y=>y.k===x.k),day=Math.floor(x.t/DAY);if(open.some(y=>y.s===x.s))continue;
  if(x.k){if(same.length>=3||took.some(y=>y.k&&y.s===x.s&&y.block>x.t))continue;}
  else{const own=took.filter(y=>!y.k);if(own.filter(y=>y.e<=x.t&&Math.floor(y.e/DAY)===day).reduce((s,y)=>s+y.r,0)<=-2||own.some(y=>y.s===x.s&&Math.floor(y.t/DAY)===day)||same.length>=6||(same.length&&same.reduce((s,y)=>s+y.w,0)+x.w>4.8+1e-9))continue;}
  took.push(x);n[x.k]++;R[x.k]+=x.r;}}
console.log('second count: 15m',n[0],R[0].toFixed(2),'| wild',n[1],R[1].toFixed(2));
