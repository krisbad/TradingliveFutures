# PLAN121.md part C: python3 lim121.py <scratch> r117 0
import random,io,zipfile,csv,urllib.request,datetime as dt;from concurrent.futures import ThreadPoolExecutor
from acc121 import *
def day(s,d):
    f=f'{S}r121/k/{s}-{d}.json'
    if os.path.exists(f):return json.load(open(f))
    try:
        z=zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(f'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/futures/um/daily/klines/{s}/1m/{s}-1m-{d}.zip',timeout=25).read()));x=[[int(r[0]),*map(float,r[1:5])] for r in csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]))) if r[0][0].isdigit()]
    except Exception as e:return None
    json.dump(x,open(f,'w'));return x
if __name__=='__main__':
    P=[(g,q) for g,o in RW if g<2 for q in o if (q[8]+1)%D8<=D8-16*6e4];random.seed(121);P=random.sample(P,1500);J=[(q[2],dt.datetime.fromtimestamp((q[8]+1)/1000,dt.timezone.utc).strftime('%Y-%m-%d')) for g,q in P]
    with ThreadPoolExecutor(32) as ex:K=list(ex.map(lambda a:day(*a),J))
    N=(1,3,5,15);R=[];bad=0;eq=n2=0
    for(g,q),k in zip(P,K):
        i=int(((q[8]+1)%D8)//60000)
        if not k or len(k)<i+15 or k[i][0]!=q[8]+1:bad+=1;continue
        st=max(.01,TK.get((q[2],q[8]),.01))/100;p=k[i][1];o=[]
        for n in N:
            hit=any(r[2]>p*(1+1e-9) for r in k[i:i+n]);o.append((.0003+st/2 if hit else k[i+n-1][4]/p-1,hit))
            j=i;f2=None # second count: walk minute by minute
            while j<i+n:
                if k[j][2]-p>p*1e-9:f2=p*(1+.0003+st/2);break
                j+=1
            if f2 is None:f2=k[j-1][4]
            n2+=1;eq+=abs(f2/p-1-o[-1][0])<1e-12
        R.append((g,(q[8]+1)//(7*D8),q[9],o))
    print('\nC waiting limit order:',len(R),'setups,',bad,'without 1 minute candles; counted twice equal',eq,'of',n2);g=np.array([r[0] for r in R]);w=np.array([r[1] for r in R]);w=(w-w.min()).astype(int);z=np.array([r[2] for r in R]);res={}
    for a,n in enumerate(N):
        y=np.array([r[3][a][0] for r in R]);h=np.array([r[3][a][1] for r in R]);yr=y*z;f=lambda m,y=yr:(y[m].mean(),y[m].mean()*m.sum()/np.sqrt((np.bincount(w[m],y[m]-y[m].mean())**2).sum()));res[n]=(f(g==0),f(g==1),f(g>=0));print('wait %2d min: filled %.0f%%, saves %+.4f%% of the position (filled %+.3f%%, not filled %+.3f%%)'%(n,100*h.mean(),100*y.mean(),100*y[h].mean(),100*y[~h].mean()),'| R a trade 2022-24 %+.4f (t %.1f) | 2025-26 %+.4f (t %.1f) | both %+.4f (t %.1f)'%(res[n][0]+res[n][1]+res[n][2]))
    pk=max(N,key=lambda n:res[n][0][0]);a=res[pk];ok=a[0][0]>0 and a[1][0]>0 and a[2][1]>=2;print('PICK wait',pk,'min','PASS' if ok else 'FAILED')
