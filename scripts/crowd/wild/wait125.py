# PLAN125.md: python3 wait125.py <scratch> <folder with m-*.json of the wild VPS test> [load]
import json,glob,sys,os,io,zipfile,csv,random,urllib.request,datetime as dt,numpy as np
from concurrent.futures import ThreadPoolExecutor;from decimal import Decimal;from math import gcd
S=sys.argv[1]+'/';D=864e5;M=6e4;ms=lambda y:dt.datetime(y,1,1,tzinfo=dt.timezone.utc).timestamp()*1000
def wild():
    X=sorted((t,sorted((q for q in c if q['k']>=0),key=lambda q:q['k'])) for f in glob.glob(sys.argv[2]+'/m-*.json') for t,c in json.load(open(f))['steps'] if ms(2022)<=t<dt.datetime(2026,12,1,tzinfo=dt.timezone.utc).timestamp()*1000);op=[];rest={};T=[]
    for t,c in X:
        op=[x for x in op if x>t]
        for q in c:
            if len(op)>=3:break
            if rest.get(q['s'],0)>t:continue
            rest[q['s']]=t+D;op.append(q['e']);T.append((q['s'],t,-1,1/q['R']))
    return T
def longs():
    f=S+'r125/longs.json'
    if os.path.exists(f):return [tuple(x) for x in json.load(open(f))]
    no=set(open(S+'notcoin.txt').read().split());T=[]
    for d in('rb','rbm'):
        for p in glob.glob(f'{S}{d}/*/w/0.json'):
            K=json.load(open(p.replace('w/0.json','bt-cache/15m-80d-top40.json')));A=[x for x in json.load(open(p)) if x['side']=='LONG' and x['r'] is not None and x['t']>=K['testStart'] and x['sym'] not in no];ix={}
            for x in A:
                k=K['k'][x['sym']+':15m'];ix.setdefault(x['sym'],{r[6]:i for i,r in enumerate(k)});i=ix[x['sym']].get(x['t'])
                if i is None or i<15:continue
                v=[[float(z) for z in r[1:5]] for r in k[i-14:i+1]];a=sum(max(v[j][1],v[j-1][3])-min(v[j][2],v[j-1][3]) for j in range(1,15))/14;T.append((x['sym'],x['t']+1,1,1/min(.03,max(.009,2.5*a/v[-1][3]))))
    T=sorted(set(T));random.seed(126);T=random.sample(T,1500);json.dump(T,open(f,'w'));return T
def day(a):
    s,d=a;f=f'{S}r125/k/{s}-{d}.json'
    for g in(f,f.replace('r125','r121')):
        if os.path.exists(g):return json.load(open(g))
    for _ in range(3):
        try:z=zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(f'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/futures/um/daily/klines/{s}/1m/{s}-1m-{d}.zip',timeout=20).read()));break
        except Exception as e:
            if '404' in str(e):return None
    else:return None
    x=[[int(r[0]),*map(float,r[1:5])] for r in csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]))) if r[0][0].isdigit()];json.dump(x,open(f,'w'));return x
def step(k):
    v=[Decimal(repr(z)) for r in k[::5] for z in r[1:5]];e=max(0,-min(z.as_tuple().exponent for z in v));g=0
    for z in v:g=gcd(g,int(z*10**e))
    return g/10**e
dn=lambda t:dt.datetime.fromtimestamp(t/1000,dt.timezone.utc).strftime('%Y-%m-%d')
if __name__=='__main__':
    for name,T,cut in(('125 WILD COIN SHORT',wild(),ms(2025)),('126 15m LONGS',longs(),ms(2025))):
        T=[x for x in T if x[1]%D<=D-17*M]
        with ThreadPoolExecutor(48) as ex:K=list(ex.map(day,[(x[0],dn(x[1])) for x in T]))
        if len(sys.argv)>3:print(name,len(T),'no file',sum(k is None for k in K));continue
        ST={};R=[];bad=eq=n2=0
        for(s,t,d,z),k in zip(T,K):
            i=int(t%D//M)+1
            if not k or len(k)<i+16 or k[i][0]!=t+M:bad+=1;continue
            p=k[i][1];u=step(k);h=u/p/2;L=p-d*u;o=[]
            for strict in(1,0):
                for n in(1,3,5,15):
                    w=k[i:i+n];ext=min(r[3] for r in w) if d>0 else max(r[2] for r in w);hit=(ext-L)*d<(-u*.01 if strict else u*.01)
                    fill=L if hit else w[-1][4]*(1+d*h);fee=.0002 if hit else .0005;y=-d*(fill/p-1)-fee+h+.0005;o.append((y,hit))
                    # again in dollars, minute by minute: $1000 worth of coins
                    c=1000/p;f=None
                    for r in w:
                        if (r[3]<L-u*(.01 if strict else -.01)) if d>0 else (r[2]>L+u*(.01 if strict else -.01)):f=(L,.0002);break
                    if f is None:f=(w[-1][4]*(1+d*h),.0005)
                    paid=-d*c*f[0]-1000*f[1];mkt=-d*c*p*(1+d*h)-1000*.0005;n2+=1;eq+=abs((paid-mkt)/1000-y)<1e-9
            R.append((t,z,h,o))
        t=np.array([r[0] for r in R]);z=np.array([r[1] for r in R]);W=(t//(7*D)).astype(int);W-=W.min();a=t<cut;Y=np.array([[q[0] for q in r[3]] for r in R]);H=np.array([[q[1] for q in r[3]] for r in R]);f=lambda y,m:(y[m].mean(),y[m].mean()*m.sum()/np.sqrt((np.bincount(W[m],y[m]-y[m].mean())**2).sum()))
        print(f'\n{name}: {len(R)} trades, {bad} without candles; counted twice equal {eq} of {n2}; stop middle {100/np.median(z):.1f}%, price step middle {200*np.median([r[2] for r in R]):.3f}%');X=[]
        for j in range(8):
            y=Y[:,j];x=f(y*z,a)+f(y*z,~a)+f(y*z,a|~a);X.append(x);print(('traded through' if j<4 else 'only touched  '),'wait %2d min: filled %.0f%%, saves %+.3f%% (filled %+.3f, not filled %+.3f) | first %+.4fR (t %.1f) | 2025-26 %+.4fR (t %.1f) | both %+.4fR (t %.1f)'%((1,3,5,15)[j%4],100*H[:,j].mean(),100*y.mean(),100*y[H[:,j]].mean(),100*y[~H[:,j]].mean(),*x))
        j=max(range(4),key=lambda j:X[j][0]);x=X[j];ok=x[0]>0 and x[2]>0 and x[5]>=2;s=Y[:,j].mean();print('PICK wait',(1,3,5,15)[j],'min',('PASS' if ok else 'FAILED'),'| saves on a $6 position %.2f cents, $50 %.1f cents a trade; all %d trades together %+.1fR'%(600*s,5000*s,len(R),(Y[:,j]*z).sum()))
