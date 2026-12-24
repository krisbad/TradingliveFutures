# hourly BVOL and quarterly future -> prem/big51.npz   {V: [hour, value], Q: [hour, basis per year]}
import io,zipfile,urllib.request,urllib.error,time,numpy as np
from concurrent.futures import ThreadPoolExecutor
S='/tmp/claude-0/s/494995305818/scratchpad/';B='https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/'
def zp(u):
    for k in range(6):
        try:z=zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(B+u,timeout=40).read()));return z.read(z.namelist()[0]).decode().split('\n')
        except urllib.error.HTTPError as e:
            if e.code==404:return None
            time.sleep(1+k)
        except Exception:time.sleep(1+k)
    raise SystemExit('no answer '+u)
def vol(d):
    l=zp(f'option/daily/BVOLIndex/BTCBVOLUSDT/BTCBVOLUSDT-BVOLIndex-{d}.zip')
    if not l:return []
    if d=='2024-05-06':print(l[:3])
    o={}
    for r in l:
        if r[:1].isdigit():a=r.split(',');h=int(a[0])//3600000;o[h]=float(a[-1])      # last value of the hour
    return list(o.items())
def kl(a):
    s,m=a;l=zp(f'futures/um/monthly/klines/{s}/1h/{s}-1h-{m}.zip') or [];return s,[(int(r.split(',')[0])//3600000,float(r.split(',')[4])) for r in l if r[:1].isdigit()]
E=['211231','220325','220624','220930','221230','230331','230630','230929','231229','240329','240628','240927','241227','250328','250627','250926','251226','260327','260626','260925','261225','270326'];mo=[str(m) for m in np.arange(np.datetime64('2021-10'),np.datetime64('2026-12'))]
J=[('BTCUSDT',m) for m in mo]+[('BTCUSDT_'+e,str(m)) for e in E for m in np.arange(np.datetime64(f'20{e[:2]}-{e[2:4]}')-6,np.datetime64(f'20{e[:2]}-{e[2:4]}')+1)];P={}
with ThreadPoolExecutor(48) as ex:
    for s,o in ex.map(kl,J):P.setdefault(s,{}).update(o)
    V=[x for l in ex.map(vol,[str(d) for d in np.arange(np.datetime64('2023-06-20'),np.datetime64('2026-12-01'))]) for x in l]
Q=[]
for h,p in sorted(P['BTCUSDT'].items()):
    for e in E:
        x=int(np.datetime64(f'20{e[:2]}-{e[2:4]}-{e[4:]}T08','h').astype(int))
        if x-h>=336:
            q=P.get('BTCUSDT_'+e,{}).get(h)
            if q:Q.append((h,(q/p-1)*8766/(x-h)))
            break
np.savez(S+'prem/big51.npz',V=np.array(sorted(V)),Q=np.array(Q));print('BVOL hours',len(V),'basis hours',len(Q),'of',len(P['BTCUSDT']),'middle basis %.3f'%np.median([x[1] for x in Q]))
