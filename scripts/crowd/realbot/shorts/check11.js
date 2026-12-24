// joint account again, own code; also live with the day taken from the candle's last millisecond (as in rounds 8 and 9: must be 3815 trades, 139.17R)
const J=JSON.parse(require('fs').readFileSync(__dirname+'/two11.json')),DAY=864e5,H=36e5;
function run(a,b,shift){let n=0,R=0;for(let i=0;i<18;i++){const ev=[];if(b)for(const[t,h,s,r]of J.wild[i])ev.push({t,e:t+h*H,s,r:r*b,wild:true,block:t+Math.max(24,h)*H});if(a)for(const q of J.live[i])if(q[6]>=3e7)ev.push({t:q[0]+shift,e:q[1]+shift,s:q[2],r:q[3]*a,w:q[5],wild:false});
 ev.sort((x,y)=>x.t-y.t||(y.wild-x.wild));const took=[];for(const x of ev){const day=Math.floor(x.t/DAY),open=took.filter(y=>y.e>x.t);const loss=took.filter(y=>y.e<=x.t&&Math.floor(y.e/DAY)===day).reduce((s,y)=>s+y.r,0);if(loss<=-2||open.some(y=>y.s===x.s))continue;
  const same=open.filter(y=>y.wild===x.wild);if(x.wild){if(same.length>=3||took.some(y=>y.wild&&y.s===x.s&&y.block>x.t))continue;}else{if(took.some(y=>!y.wild&&y.s===x.s&&Math.floor(y.t/DAY)===day)||same.length>=6||(same.length&&same.reduce((s,y)=>s+y.w,0)+x.w>4.8+1e-9))continue;}
  took.push(x);n++;R+=x.r;}}return n+' '+R.toFixed(2);}
console.log('live',run(1,0,1),'| wild',run(0,1,1),'| half',run(.5,.5,1),'| full',run(1,1,1),'| live, round 9 way',run(1,0,0));
