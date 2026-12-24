# hourly closes of a few spot pairs -> prem/flow49.npz
import io,zipfile,urllib.request,urllib.error,time,numpy as np
from concurrent.futures import ThreadPoolExecutor
S='/tmp/claude-0/s/494995305818/scratchpad/'
def get(a):
    s,m=a;u=f'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/spot/monthly/klines/{s}/1h/{s}-1h-{m}.zip'
    for k in range(6):
        try:z=zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(u,timeout=30).read()));break
        except urllib.error.HTTPError as e:
            if e.code==404:return s,[]
            time.sleep(1+k)
        except Exception:time.sleep(1+k)
    else:raise SystemExit('no answer '+u)
    o=[]
    for l in z.read(z.namelist()[0]).decode().split('\n'):
        if l[:1].isdigit():r=l.split(',');h=int(r[0]);o.append((h//3600000000 if h>10**14 else h//3600000,float(r[4]),float(r[7])))
    return s,o
J=[(s,str(m)) for s in('USDCUSDT','BUSDUSDT','BTCTRY','BTCUSDT','USDTTRY') for m in np.arange(np.datetime64('2021-10'),np.datetime64('2026-12'))];P={}
with ThreadPoolExecutor(48) as ex:
    for s,o in ex.map(get,J):P.setdefault(s,[]).extend(o)
np.savez(S+'prem/flow49.npz',**{k:np.array(sorted(set(v))) for k,v in P.items()});print({k:len(v) for k,v in P.items()})
