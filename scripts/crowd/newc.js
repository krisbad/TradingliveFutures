// NEW COINS: trades in the first 30 days after a futures listing. 0.30% costs, real funding, stops fill 0.2% worse (or at the open if it gaps). usage: node newc.js years [regex] [cost %]
const fs=require('fs'),S=__dirname,[,,yrs,only,cx]=process.argv,Y=yrs.split(',').map(Number),C=+(cx||.3)/100,Q=9e5,DAY=864e5,H1=4,D1=96;const ev={};
const add=(n,t,s,R,p)=>{(ev[n]??=[]).push([t,s,R,p]);};let coins=0;
for(const f of fs.readdirSync(S+'/newc')){const s=f.slice(0,-5),a=JSON.parse(fs.readFileSync(S+'/newc/'+f));if(a.length<200)continue;const T=a[0][0];if(!Y.includes(new Date(T).getUTCFullYear()))continue;coins++;let fu=[];try{fu=JSON.parse(fs.readFileSync(`${S}/fut/${s}.fund`));}catch(e){}
 const n=a.length,o=a.map(x=>x[1]),h=a.map(x=>x[2]),l=a.map(x=>x[3]),c=a.map(x=>x[4]),v=a.map(x=>x[5]);const F=(t0,t1)=>{let z=0;for(const x of fu)if(x[0]>t0+6e4&&x[0]<=t1+6e4)z+=x[1];return z;};const tm=i=>a[i][0];
 const atr=new Float64Array(n);{let x=h[0]-l[0];for(let i=0;i<n;i++){const tr=i?Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])):h[0]-l[0];x+=(tr-x)/Math.min(14,i+1);atr[i]=x;}}
 // plain holds: enter at the open of bar i, hold q bars; a short can lose at most all its money
 const hold=(i,q,d)=>{if(i+q>=n)return null;let bust=false;if(d<0)for(let j=i;j<i+q;j++)if(h[j]>=2*o[i]){bust=true;break;}const r=bust?-1:d*(o[i+q]/o[i]-1);return(r-d*F(tm(i),tm(i+q))-C)*100;};
 for(const[w,wn]of[[1,'15 min'],[4,'1 hour'],[16,'4 hours'],[96,'1 day'],[288,'3 days'],[672,'7 days']])for(const[q,qn]of[[96,'1 day'],[672,'7 days'],[2016,'21 days']])for(const d of[1,-1]){const r=hold(w,q,d);if(r!==null)add(`${d>0?'BUY':'SHORT'} ${wn} after listing, hold ${qn}`,tm(w),s,null,r);}
 // trades with a stop. E=0: 2.5 ATR, targets 1/2/3R in thirds, stop to entry after 1R, to 1R after 2R, 3 days at most. E=1: 5 ATR, out after 24 h
 const sim=(i,d,E)=>{const e=o[i+1];let R=(E?5:2.5)*atr[i]/e;R=Math.max(R,E?.03:.015);if(!(R<=(E?.25:.12)))return null;const at=x=>d*(x/e-1)/R,lim=E?96:288;let tp=0,st=-1,got=0,left=1;const end=(j,z)=>[got+left*z-(C+d*F(tm(i+1),tm(j)))/R,R,j];
  for(let j=i+1;j<n;j++){const lo=at(d>0?l[j]:h[j]),hi=at(d>0?h[j]:l[j]);if(lo<=st)return end(j,Math.min(st,at(o[j]))-.002/R);if(!E){while(tp<3&&hi>=tp+1){got+=(tp+1)/3;left-=1/3;tp++;}if(tp===3){left=0;return end(j,0);}if(tp===1)st=0;if(tp===2)st=1;}if(j-i>=lim)return end(j,at(c[j]));}return null;};
 const bz={};const trig=(nm,up,i)=>{for(const w of[1,-1]){const d=up*w;for(const E of[0,1]){const k=`${w>0?'follow':'against'} ${nm} ${d>0?'LONG':'SHORT'} | ${E?'hold 24h':'targets'}`;if(i<(bz[k]??-1))continue;const x=sim(i,d,E);if(!x)continue;bz[k]=x[2]+4;add(k,tm(i+1),s,x[0],x[0]*x[1]*100);}}};
 let ah=-1/0,al=1/0,pv=0,sv=0,e20=c[0],e50=c[0];const H4=[-1/0,1/0],HD=[-1/0,1/0];let d4=0,dd=0;const vw=[];
 for(let i=0;i<Math.min(n-2,30*D1);i++){const pah=ah,pal=al;ah=Math.max(ah,h[i]);al=Math.min(al,l[i]);pv+=v[i];sv+=v[i]/c[i];vw[i]=pv/sv;const p20=e20,p50=e50;e20+=(c[i]-e20)*2/21;e50+=(c[i]-e50)*2/51;
  if(i<16){H4[0]=ah;H4[1]=al;}else if(i<D1&&!d4){if(c[i]>H4[0]){d4=1;trig('break of the first 4 hours',1,i);}else if(c[i]<H4[1]){d4=1;trig('break of the first 4 hours',-1,i);}}
  if(i<D1){HD[0]=ah;HD[1]=al;}else if(i<7*D1&&!dd){if(c[i]>HD[0]){dd=1;trig('break of the first day',1,i);}else if(c[i]<HD[1]){dd=1;trig('break of the first day',-1,i);}}
  if(i>=16){const m=c[i]/c[i-16]-1;if(m>.2)trig('jump of 20% in 4 hours',1,i);if(m<-.2)trig('drop of 20% in 4 hours',-1,i);}
  if(i>=3*D1){if(c[i]>pah)trig('new high since listing',1,i);if(c[i]<pal)trig('new low since listing',-1,i);
   if(c[i]>vw[i]&&c[i-1]<=vw[i-1])trig('cross of the average price since listing',1,i);if(c[i]<vw[i]&&c[i-1]>=vw[i-1])trig('cross of the average price since listing',-1,i);
   if(e20>e50&&p20<=p50)trig('EMA20/50 cross',1,i);if(e20<e50&&p20>=p50)trig('EMA20/50 cross',-1,i);
   if(v[i]>0&&i%16===0){const f=F(tm(i+1)-DAY,tm(i+1));if(f>.003)trig('funding over 0.3% a day',1,i);if(f<-.003)trig('funding under -0.3% a day',-1,i);}}}}
// t: whole weeks as one observation (coins listed together move together)
const out=[];for(const k in ev){if(only&&!new RegExp(only).test(k))continue;const l=ev[k];if(l.length<40)continue;const R=l[0][2]!==null,g=x=>R?x[2]:x[3],m=l.reduce((a,x)=>a+g(x),0)/l.length,W={};for(const x of l){const w=Math.floor(x[0]/(7*DAY));W[w]=(W[w]||0)+g(x)-m;}const t=m/(Math.sqrt(Object.values(W).reduce((a,x)=>a+x*x,0))/l.length),q=l.map(g).sort((a,b)=>b-a),u=R?'R':'%';
 out.push([t,`${k.padEnd(66)} n ${String(l.length).padStart(5)} avg ${m.toFixed(R?3:1)}${u} t ${t.toFixed(1)} middle ${q[q.length>>1].toFixed(R?2:1)}${u} won ${(q.filter(x=>x>0).length/q.length*100).toFixed(0)}% | ${Y.map(y=>{const z=l.filter(x=>new Date(x[0]).getUTCFullYear()===y);return z.length?(z.reduce((a,x)=>a+g(x),0)/z.length).toFixed(R?3:1)+u:'-';}).join(' | ')} | without its 5 best ${(q.slice(5).reduce((a,x)=>a+x,0)/(q.length-5)).toFixed(R?3:1)}${u}`]);}
out.sort((a,b)=>b[0]-a[0]);console.log('coins',coins,'tries',out.length);console.log(out.slice(0,only?40:26).map(x=>x[1]).join('\n'));
