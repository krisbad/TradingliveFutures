// PLAN123.md: doji clues of every live short setup, counted twice. node doji123.js <K>:<set> ...
const fs=require('fs'),S='/tmp/claude-0/s/494995305818/scratchpad/';
for(const a of process.argv.slice(2)){const[K,p]=a.split(':'),D=JSON.parse(fs.readFileSync(S+{S:`flt2/${p}`,N:`sm/out/${p}`,F:`fr/out/${p}`}[K]+'/bt-cache/15m-80d-top40.json')).k,Z=JSON.parse(fs.readFileSync(S+`r117/${K}-${p}.json`)),ix={},R=[];let eq=0;
 for(const[s,t]of new Map([...Z.out['LIVE NOW'].map(q=>[q[2],q[8]]),...Z.every.map(q=>[q[0],q[1]])].map(x=>[x.join(),x])).values()){const k=D[s+':15m'];ix[s]??=new Map(k.map((r,i)=>[r[6],i]));const i=ix[s].get(t);if(i===undefined)continue;
  const dj=j=>{const[,o,h,l,c]=k[j].map(Number);return h>l&&Math.abs(c-o)<=.1*(h-l);},gr=j=>{const[,o,h,l,c]=k[j].map(Number);return dj(j)&&h-Math.max(o,c)>=.7*(h-l);};
  const x=[+(gr(i)||gr(i-1)),+(dj(i)||dj(i-1)),+(dj(i)||dj(i-1)||dj(i-2)||dj(i-3))];
  let g=0,d2=0,d4=0;for(const r of k.slice(i-3,i+1).reverse().entries()){const[n,q]=r,[O,H,L,C]=q.slice(1,5).map(Number),top=O>C?O:C,bot=O>C?C:O,f=(top-bot)/(H-L);if(H-L>0&&f<=.1){d4=1;if(n<2){d2=1;if((H-top)/(H-L)>=.7)g=1;}}}
  eq+=x[0]===g&&x[1]===d2&&x[2]===d4;R.push([s,t,...x]);}
 fs.writeFileSync(S+`r123/${K}-${p}.json`,JSON.stringify({R,eq}));}
