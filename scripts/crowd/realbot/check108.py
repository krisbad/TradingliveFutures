# second count of PLAN108: places of 500 random longs from the raw 15m files, own code: python3 check108.py <scratch>
import json,sys,os,random,numpy as np
S=sys.argv[1]+'/';random.seed(8);C=json.load(open(S+'c108.json'));no=set(open(S+'notcoin.txt').read().split());U={k:json.load(open(S+k+'/uni.json')) for k in('m15','mid/m15')};F={}
def val(d,s,t,col):
    M=U[d]['M'];i=np.searchsorted(M,t,'right')-1;f=f'{S}{d}/{s}-{i}.bin'
    if f not in F:F[f]=np.fromfile(f,np.float32).reshape(-1,11)[:,[3,9]] if os.path.exists(f) else None
    a=F[f];k=int((t-M[i])//900000);return a[k,col] if a is not None and k<len(a) else np.nan
def crowd(s,t):
    for d in U:
        v=val(d,s,t,1)
        if np.isfinite(v) and v!=0:return v
    return np.nan
ok=0;K=random.sample(sorted(C),500);bad=[]
for k in K:
    s,t=k.split('|');t=int(t);m=(t+1)//14400000*14400000;i=np.searchsorted(U['m15']['M'],m,'right')-1;l=[x for x in U['m15']['uni'][str(i)] if x!='BTCUSDT' and x not in no][:40];v=crowd(s,m-900000);o=[crowd(x,m-900000) for x in l if x!=s];o=[x for x in o if np.isfinite(x)];pl=sum(x<v for x in o)/len(o);b=val('m15','BTCUSDT',t+1-900000,0)/val('m15','BTCUSDT',t+1-900000-86400000,0)-1
    g=abs(pl-C[k][0])<1e-3 and abs(b-C[k][1])<1e-4;ok+=g
    if not g:bad.append((k,pl,b,C[k]))
print(ok,'of 500 equal',bad[:4])
