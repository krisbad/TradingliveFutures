# PLAN96.md: coin-margined futures from Binance's archive. python3 -I cm96dl.py klines|liq|metrics
import sys,io,zipfile,urllib.request,datetime as D,numpy as np,os,time
from concurrent.futures import ThreadPoolExecutor
O='/tmp/claude-0/s/494995305818/scratchpad/cm/';B='https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/futures/cm/'
C='AAVE ADA ALGO APE APT ATOM AVAX AXS BCH BNB BTC CHZ CRV DOGE DOGS DOT EGLD ENS EOS ETC ETH FIL FTM GALA GMT ICX KNC LINK LTC LUNA MANA MATIC NEAR OP ROSE RUNE SAND SOL SUI THETA TRX UNI VET WIF WLD XLM XMR XRP XTZ ZIL'.split()
def get(u):
    for k in range(5):
        try:
            z=zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(B+u,timeout=30).read()));return z.read(z.namelist()[0]).decode().splitlines()
        except urllib.error.HTTPError as e:
            if e.code==404:return None
        except Exception:pass
        time.sleep(1+k)
    print('FAIL',u,flush=True);return None
kind=sys.argv[1];E=D.datetime(1970,1,1)
def ts(s):return (D.datetime.strptime(s[:19],'%Y-%m-%d %H:%M:%S')-E).total_seconds()*1e3
def days(a,b):
    while a<b:yield a.isoformat();a+=D.timedelta(1)
if kind=='klines':L=[f'{y}-{m:02d}' for y in range(2021,2027) for m in range(1,13) if (2021,12)<=(y,m)<=(2026,11)]
elif kind=='liq':L=list(days(D.date(2023,6,25),D.date(2024,10,15)))
else:L=list(days(D.date(2021,12,20),D.date(2026,12,1)))
def one(a):
    c,d=a;s=c+'USD_PERP'
    if kind=='klines':
        r=get(f'monthly/klines/{s}/15m/{s}-15m-{d}.zip');return r and [[float(x[0]),float(x[4]),float(x[7]),float(x[10])] for x in (l.split(',') for l in r) if x[0].isdigit()]
    if kind=='liq':
        r=get(f'daily/liquidationSnapshot/{s}/{s}-liquidationSnapshot-{d}.zip')
        if not r:return r
        g={}# one forced order can have several lines: keep the last filled amount of each
        for x in (l.split(',') for l in r):
            if x[0].isdigit():k=(x[0],x[1],x[4],x[5]);g[k]=max(g.get(k,0),float(x[9]))
        return [[float(k[0]),1 if k[1]=='SELL' else -1,v] for k,v in g.items()]
    r=get(f'daily/metrics/{s}/{s}-metrics-{d}.zip')
    if not r:return r
    h=r[0].split(',');out=[]
    f=lambda x:float(x.strip('"')) if x.strip('"') else np.nan
    for l in r[1:]:
        x=l.split(',');t=ts(x[0])
        if t%9e5<6e4:out.append([t-t%9e5]+[f(x[i]) for i in range(2,min(8,len(x)))]+[np.nan]*(8-len(x)))
    return out
def coin(c):
    p=O+f'{kind}-{c}.npy'
    if os.path.exists(p):return
    R=[one((c,d)) for d in L] if 0 else list(P.map(one,[(c,d) for d in L]));a=[x for r in R if r for x in r];np.save(p,np.array(a,float));print(c,len(a),sum(1 for r in R if r),flush=True)
with ThreadPoolExecutor(48) as P:
    for c in C[int(sys.argv[2]) if len(sys.argv)>2 else 0::int(sys.argv[3]) if len(sys.argv)>3 else 1]:coin(c)
print('done')
