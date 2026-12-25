# second count of PLAN107: $1 risk, 200 random small retest shorts in plain dollars from the candles, own code (4 ATR stop, 60% at TP1, 40% at TP3, stop to entry), against sim
import json,random,os
S='/tmp/claude-0/s/494995305818/scratchpad/';random.seed(107);ok=n=0;tot=tm=0;bad=[]
no=set(open(S+'notcoin.txt').read().split())
for e in range(5,48,3):
  for p in(f'{e}a',f'{e}b'):
    D=json.load(open(f'{S}sm/out/{p}/bt-cache/15m-80d-top40.json'))['k'];z=json.load(open(f'{S}sm/r/n-{p}.json'))['out']['LIVE NOW'];A={(x['sym'],x['t']):x for x in json.load(open(f'{S}sm/out/{p}/all.json')) if x['k']=='RETEST'}
    l=[q for q in z if q[7] and 5e6<=q[6]<3e7 and q[2] not in no]
    for q in random.sample(l,min(7,len(l))):
        x=A[(q[2],q[0])];k=D[q[2]+':15m'];i=[r[6] for r in k].index(q[0]);en=float(k[i][4]);atr=x['a'];dist=max((x['ref'] or 0)-en+.1*atr if x['ref'] else 0,4*atr);dist=max(dist,en*.0144);stop=en+dist;coins=1/dist
        lv=[v for v in x['lv'] if v>en and stop<v+.15*atr<=stop+.5*dist+.15*atr]
        if lv and (max(lv)+.15*atr-en)/en*100<=4.8:stop=max(lv)+.15*atr
        t1,t3=en-dist,en-3*dist;have=coins;cash=0;half=0
        for r in k[i+1:]:
            if float(r[2])>=stop:cash+=have*(en-stop);have=0;break
            if not half and float(r[3])<=t1:cash+=.6*coins*dist;have=.4*coins;half=r[6];stop=min(stop,en)
            if float(r[3])<=t3:cash+=have*3*dist;have=0;break
        f=sum(v*(.4 if half and half<t else 1) for t,v in json.load(open(f'{S}bt/bt-cache/slow/{q[2]}-fund.json')) if q[0]+2000<t<=r[6]+2000)*coins*en
        turn=sum(float(r[4])*float(r[5]) for r in k[max(0,i-480):i])/min(i,480)*96;usd=cash-.0014*coins*en+f;n+=1;good=abs(usd-q[3])<.01 and abs(turn/q[6]-1)<.02;ok+=good;tot+=usd;tm+=q[3]
        if not good:bad.append((p,q[2],q[0],round(usd,3),q[3],round(turn/1e6,1),round(q[6]/1e6,1)))
print(f'{ok} of {n} equal; by hand ${tot:.2f}, test {tm:.2f}R',bad[:6])
