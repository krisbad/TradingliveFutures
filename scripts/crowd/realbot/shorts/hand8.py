# plain dollars: $1 risk, 200 random retest shorts, 4 ATR stop, 30% at TP1, own code from candles; against sim8
import json,random
S='/tmp/claude-0/s/494995305818/scratchpad/';random.seed(8);ok=n=0;tot=tm=0
for p in('rb-8','rbm-20','n1-5','rb-41'):
    D=json.load(open(f'{S}flt2/{p}/bt-cache/15m-80d-top40.json'))['k'];z=json.load(open(f'{S}flt/s8-{p}.json'))['out']['retest 30% TP1'];A={(x['sym'],x['t']):x for x in json.load(open(f'{S}flt/x-{p}/all.json'))}
    for q in random.sample([q for q in z if q[7]],50):
        x=A[(q[2],q[0])];k=D[q[2]+':15m'];i=[r[6] for r in k].index(q[0]);en=float(k[i][4]);atr=x['a'];dist=max((x['ref'] or 0)-en+.1*atr if x['ref'] else 0,4*atr);dist=max(dist,en*.0144);stop=en+dist;coins=1/dist # $1 lost at the first stop
        lv=[v for v in x['lv'] if v>en and stop<v+.15*atr<=stop+.5*dist+.15*atr]
        if lv and (max(lv)+.15*atr-en)/en*100<=4.8:stop=max(lv)+.15*atr
        t1,t3=en-dist,en-3*dist;have=coins;cash=0;half=0
        for r in k[i+1:]:
            if float(r[2])>=stop:cash+=have*(en-stop);have=0;break
            if not half and float(r[3])<=t1:cash+=.3*coins*dist;have=.7*coins;half=r[6];stop=min(stop,en)
            if float(r[3])<=t3:cash+=have*3*dist;have=0;break
        f=sum(v*(.7 if half and half<t else 1) for t,v in json.load(open(f'{S}bt/bt-cache/slow/{q[2]}-fund.json')) if q[0]+2000<t<=r[6]+2000)*coins*en
        usd=cash-.0014*coins*en+f;n+=1;ok+=abs(usd-q[3])<.01;tot+=usd;tm+=q[3]
print(f'{ok} of {n} equal; by hand ${tot:.2f}, test {tm:.2f}R')
