# separate code: shorts that ended by the Bitcoin warning, walked candle by candle in plain dollars ($1 at risk for the size), BTC move worked out here
import json,random,sys,os
S='/tmp/claude-0/s/494995305818/scratchpad/t30/';PCT,BARS=float(sys.argv[1]),int(sys.argv[2]);random.seed(5);al=[]
for p in sorted(os.listdir(S)):
    f=S+p+'/out130.json'
    if os.path.exists(f):al+=[(p,x) for x in json.load(open(f))['warning close'] if x['ev'][-1][0]=='TS']
random.shuffle(al);al=sorted(al[:330],key=lambda z:z[0]);C={};ok=w=n=0;bad=[]
for p,x in al:
    if n>=300:break
    if p not in C:C={p:json.load(open(S+p+'/bt-cache/30m-80d-top40.json'))['k']}
    k=C[p];b=k['BTCUSDT:30m'];bi={r[6]:i for i,r in enumerate(b)};a=k[x['sym']+':30m'];i={r[6]:i for i,r in enumerate(a)}[x['t']]
    q=1/x['u'];left=q;cash=0;st=x['st'];hit=False;end=None;warn=False
    for j in range(i+1,len(a)):
        t,o,h,l,c=a[j][6],*a[j][1:5]
        if h>=st:cash+=left*(x['en']-st);end=t;break
        if not hit and l<=x['tp'][0]:cash+=.6*q*(x['en']-x['tp'][0]);left-=.6*q;hit=True;st=x['en']
        if hit and l<=x['tp'][2]:cash+=left*(x['en']-x['tp'][2]);end=t;break
        z=bi.get(t)
        if z is not None and (b[z][4]/b[z-BARS][4]-1)*100>=PCT:cash+=left*(x['en']-c);end=t;warn=True;break
        if t>=x['e']:end=t;break
    if end==x['e'] and not warn:continue # ended by the time stop, not a warning
    n+=1;r=cash-.0014*x['en']*q
    if end==x['e'] and abs(r-x['r'])<.012:ok+=1
    else:bad.append((p,x['sym'],x['t'],round(r,3),round(x['r'],3),end==x['e']))
print(f'{ok} of {n} equal',bad[:6])
