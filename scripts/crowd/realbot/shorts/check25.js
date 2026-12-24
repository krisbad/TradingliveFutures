// second count of acct25.py: year 1 of every setting in separate code
const Z=JSON.parse(require('fs').readFileSync('/tmp/claude-0/s/494995305818/scratchpad/flt/z25.json')),H=36e5,D=864e5;let ok=0,n=0;
for(const[k,want]of Object.entries(Z.first)){let[a,w,c]=k.split('|');a=+a;w=+w;let bal=12,min=12,N15=0,NW=0,stop=false;
 Z.pk[0].forEach((i,m)=>{if(stop)return;const until=Z.T0[i]+(m<4?80:40)*D,open=new Map(),used={},until24={},loss={};
  const settle=t=>{for(const[s,o]of[...open].sort((x,y)=>x[1].end-y[1].end||(x[0]<y[0]?-1:1)))if(o.end<=t){open.delete(s);bal+=o.usd;min=Math.min(min,bal);if(o.bot){const d=Math.floor(o.end/D);loss[d]=(loss[d]||0)+o.r0;}}};
  Z.ev[i].some((x,j)=>{const[t,bot]=x;if(t>until)return true;if(Z.ms[m][j]<.1||(bot?!a:!w))return false;settle(t);if(bal<=.5){stop=true;return true;}const s=x[4],mine=[...open.values()].filter(o=>o.bot===bot);if(open.has(s))return false;
   let dist,pos,L,r,end,wt=0;if(bot){const d=Math.floor(t/D);if((loss[d]||0)<=-2||used[s+d]||mine.length>=6)return false;wt=x[7];if(mine.length&&mine.reduce((p,o)=>p+o.wt,0)+wt>4.8+1e-9)return false;dist=x[10];L=Math.min(25,Math.max(1,Math.floor(1/(1.4*dist+.05))));pos=Math.min(bal*a*1.3/(dist+.001),bal/5*L);if(pos<(s==='ETHUSDT'?20:s==='BTCUSDT'?50:5))return false;r=x[5];end=x[3]+1;}
   else{if(mine.length>=3||(until24[s]||0)>t)return false;dist=x[6];L=Math.min(5,Math.max(1,Math.floor(1/(1.4*dist+.05))));pos=Math.min(bal*.01/dist,bal);if(pos<5.5){if(5.5*dist>.05*bal||bal<5.5)return false;pos=5.5;}r=x[5];end=t+x[3]*H;}
   if(pos/L>.95*(bal-[...open.values()].reduce((p,o)=>p+o.mar,0)))return false;if(bot){used[s+Math.floor(t/D)]=1;N15++;}else{until24[s]=t+Math.max(24,x[3])*H;NW++;}
   open.set(s,{end,bot,wt,r0:r,usd:pos*dist*(r-(c==='r'?Z.cut[bot?0:1]:0)),mar:pos/L});return false;});
  if(!stop){settle(1/0);if(bal<=.5){bal=Math.max(bal,0);stop=true;}}});
 n++;const good=Math.abs(bal-want[0])<1e-6&&Math.abs(min-want[1])<1e-6&&N15===want[2]&&NW===want[3];ok+=good;if(!good)console.log(k,bal,min,N15,NW,want);}console.log(`second count: ${ok} of ${n} settings equal`);
