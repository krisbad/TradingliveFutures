# PLAN113: 200 trades of versions c, d and e in plain dollars, own code
import json,random
S='/tmp/claude-0/s/494995305818/scratchpad/';random.seed(113);ok=n=0;bad=[]
for K,p in(('S','rb-41'),('S','rbm-20'),('S','n3-32'),('N','29a'),('F','f1a')):
    dr={'S':f'flt2/{p}','N':f'sm/out/{p}','F':f'fr/out/{p}'}[K];D=json.load(open(f'{S}{dr}/bt-cache/15m-80d-top40.json'))['k'];z=json.load(open(f'{S}r113/{K}-{p}.json'))['every'];A={(x['sym'],x['t'],x['k']=='RETEST'):x for x in json.load(open(f"{S}{'flt/x-'+p if K=='S' else dr}/all.json"))}
    for q in random.sample([q for q in z if q[2]==1 and any(abs(q[3]-q[i])>1e-9 for i in(6,7,8))],40):
        x=A[(q[0],q[1],True)];k=D[q[0]+':15m'];i=[r[6] for r in k].index(q[1]);en=float(k[i][4]);atr=x['a'];dist=max(max(x['ref']-en+.1*atr if x['ref'] else 0,4*atr),en*.0144);stop0=en+dist;lv=[v for v in x['lv'] if v>en and stop0<v+.15*atr<=stop0+.5*dist+.15*atr]
        if lv and (max(lv)+.15*atr-en)/en*100<=4.8:stop0=max(lv)+.15*atr
        lo=[float(r[3]) for r in k[:i+1]];sw=[lo[j] for j in range(max(5,i-200),i-4) if lo[j]<min(lo[j-5:j]+lo[j+1:j+6]) and lo[j]<min(lo[j+1:i+1])];R=sorted((en-v-.1*atr)/dist for v in sw)
        f=lambda a,b:next((r for r in R if a<=r<=b),None);a1=f(.6,2);b3=f(max(1.5,(a1 or 1)+.5),6);dd=f(1,6);e24=(en-min(lo[i-95:i+1])-.1*atr)/dist
        for col,(r1,r3,w) in((6,(a1 or 1,b3 or 3,.6)),(7,(dd,dd,1) if dd else (1,3,.6)),(8,(1,e24,.6) if 1.5<=e24<=6 else (1,3,.6))):
            coins=1/dist;have=coins;cash=0;half=0;stop=stop0
            for r in k[i+1:]:
                h,l=float(r[2]),float(r[3])
                if h>=stop:cash+=have*(en-stop);have=0;break
                if not half and l<=en-r1*dist*(1-1e-12):
                    cash+=w*coins*r1*dist;have-=w*coins;half=r[6];stop=min(stop,en)
                    if have<1e-9*coins:have=0;break
                if l<=en-r3*dist*(1-1e-12):cash+=have*r3*dist;have=0;break
            fd=json.load(open(f"{S}{'fr/fund' if K=='F' else 'bt/bt-cache/slow'}/{q[0]}-fund.json"));fu=sum(v*((1-w) if half and half<t else 1) for t,v in fd if q[1]+2000<t<=r[6]+2000)*coins*en;usd=cash-.0014*coins*en+fu;n+=1;g=abs(usd-q[col])<.01;ok+=g
            if not g:bad.append((K,p,q[0],q[1],col,round(usd,3),q[col]))
print(ok,'of',n,'equal in plain dollars',bad[:4])
