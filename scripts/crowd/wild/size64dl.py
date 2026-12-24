# hourly turnover, number of trades and move of the futures. python3 size64dl.py -> prem/size64.npz {f|SYM: [hour, turnover, trades, move without sign]}
import sys;sys.path.insert(0,__file__.rsplit('/',1)[0])
import re,io,time,zipfile,urllib.request,urllib.parse,urllib.error,numpy as np,prem21 as p
from concurrent.futures import ThreadPoolExecutor
B='https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/'
def get(a):
    k,s,m=a;z=None;out=[]
    for q in dict.fromkeys([s]+([re.sub(r'^(1000000|1000|1M)(?=[A-Z])','',s)] if k=='s' else [])):
        u=f"{B}{'spot' if k=='s' else 'futures/um'}/monthly/klines/{urllib.parse.quote(q)}/1h/{urllib.parse.quote(q)}-1h-{m}.zip"
        for n in range(7):
            try:z=zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(u,timeout=30).read()));break
            except urllib.error.HTTPError as e:
                if e.code==404:break
                time.sleep(1+n)
            except Exception:time.sleep(1+n)
        else:raise SystemExit('no answer '+u)
        if z:
            for l in z.read(z.namelist()[0]).decode().split('\n'):
                if l[:1].isdigit():
                    r=l.split(',');h=int(r[0]);h=h//3600000000 if h>10**14 else h//3600000;out.append((h,float(r[7]),float(r[8]),abs(np.log(float(r[4])/float(r[1])))))
            break
    return k,s,out
al,X=p.table();t=X[:,0].astype(np.int64);mo=lambda h:np.asarray(h).astype('datetime64[h]').astype('datetime64[M]').astype(int);sy=X[:,1].astype(int);J=sorted(set(zip(sy,mo(t)))|set(zip(sy,mo(t-193))));J=[(k,al[s],str(np.datetime64(int(m),'M'))) for s,m in J for k in 'f'];print(len(J),'files',flush=True)
P={};miss={'f':0,'s':0};t0=time.time()
with ThreadPoolExecutor(64) as ex:
    for i,(k,s,r) in enumerate(ex.map(get,J)):
        if r:P.setdefault(k+'|'+s,[]).extend(r)
        else:miss[k]+=1
        if i%1000==0:print(i,round(time.time()-t0),flush=True)
np.savez(p.S+'prem/size64.npz',**{k:np.array(sorted(set(v))) for k,v in P.items()});print('done, missing',miss)
