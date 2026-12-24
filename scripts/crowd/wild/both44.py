# PLAN44.md part B. python3 both44.py
import sys;sys.path.insert(0,__file__.rsplit('/',1)[0])
import warnings,numpy as np,prem21 as p
warnings.filterwarnings('ignore')
al,X=p.table();X=X[np.argsort(X[:,0],kind='stable')];t=X[:,0].astype(int);n=len(X);N=p.N;p.AT=AT=N.index('atr');p.X=X;c=lambda k:X[:,N.index(k)]
u,f=np.unique(t,return_index=True);f=np.r_[f,n];gs=list(zip(f[:-1],f[1:]));t0=u[0];T=(u[-1]-t0)//4+1;G=np.full((T,len(al)),np.nan);G4=(t-t0)//4;sy=X[:,1].astype(int);G[G4,sy]=c('ret4h')
def rank(x):
    o=np.full(n,np.nan)
    for a,b in gs:
        v=x[a:b];k=np.flatnonzero(np.isfinite(v))
        if len(k)>=20:o[a:b][k]=np.argsort(np.argsort(v[k],kind='stable'))/(len(k)-1)
    return o
import json
day=t//24;D0=int(day.min())-900;ND=int(day.max())-D0+2;K=np.full((len(al),ND),np.nan)
for i,s in enumerate(al):
    d=json.load(open(f'{p.S}bt/bt-cache/slow/{s}-1d.json'));d=d.get('k',d) if isinstance(d,dict) else d
    for r in d:
        k=r[0]//86400000-D0
        if 0<=k<ND:K[i,k]=r[4]
q=day-D0-1                                          # the last finished day
lo=np.fmin.accumulate(K,1);hi=np.fmax.accumulate(K,1);cnt=np.isfinite(K).cumsum(1);last=K[sy,q];lo1,hi1=lo[sy,q-1],hi[sy,q-1];old=cnt[sy,q-1]>=60
mon=((day+3)%7==0)&(t%24==0)                        # day 0 = Thursday, so Monday 00:00
wk=np.where(mon,K[sy,q]/K[sy,q-2]-1,np.nan);C,V=rank(c('crowd')),rank(c('atr'));cr=c('crowd');al1=np.where(np.isfinite(cr)&old,1.,np.nan);m1=np.where(mon&np.isfinite(wk),1.,np.nan)
assert all(np.datetime64(int(x),'h').astype(object).weekday()==0 for x in t[mon][::500]);nl=old&(last<lo1);nh=old&(last>hi1);near=old&(last<=1.05*np.fmin(lo1,last))
print(n,'coin moments; Mondays',len(np.unique(t[mon])),'; weekend gain over 5%% in %.2f; new record low %.3f, near %.3f, new high %.3f'%((wk[mon]>.05).mean(),nl.mean(),near.mean(),nh.mean()))
D=lambda s:int(np.datetime64(s+'T00','h').astype(int));Y0,Y1,Y2=D('2022-01-01'),D('2025-01-01'),D('2026-12-01');gs=[g for g in gs if Y0<=t[g[0]]<Y2]
wild=(C>=.8)&(V>=.75);O={'w':np.where(wild,-cr,np.nan),'l':np.where(nl,-cr,np.nan)}
def run(use):
    op={'w':[],'l':[]};rest={'w':{},'l':{}};T={'w':[],'l':[]}
    for a,b in gs:
        h=t[a]
        for w in use:
            op[w]=[x for x in op[w] if x[0]>h];o=O[w][a:b];k=np.flatnonzero(np.isfinite(o))
            for j in k[np.argsort(o[k],kind='stable')]:
                if len(op[w])>=3:break
                i=a+j;s=sy[i]
                if rest[w].get(s,0)>h or any(x[1]==s for v in use for x in op[v]):continue
                e=h+X[i,7];op[w].append((e,s));rest[w][s]=max(h+24,e);T[w].append((h,e,X[i,3]))
    return T
A,B=run('w'),run('wl');W=run('l')['l'];nw=(Y2-Y0)//168+1
def wk(T,m=1):v=np.zeros(nw);[v.__setitem__((x[0]-Y0)//168,v[(x[0]-Y0)//168]+m*x[2]) for x in T];return v
tt=lambda v:v.mean()/v.std()*len(v)**.5
fall=lambda v:(np.maximum.accumulate(np.r_[0,v.cumsum()])-np.r_[0,v.cumsum()]).max()
cut=(Y1-Y0)//168;a=wk(A['w']);l=wk(B['l']);print(f'link of the weeks {np.corrcoef(a,l)[0,1]:+.2f}; low short alone {sum(x[2] for x in W):+.0f}R {len(W)} tr, next to Wild {l.sum():+.0f}R {len(B["l"])} tr; Wild trades changed: {len(A["w"])-len(B["w"])}')
base=None
for n,v in(('Wild alone',a),('Wild + low, full stake',wk(B['w'])+l),('Wild + low, half stake',wk(B['w'])+l/2)):
    k=1 if base is None else base/v.std();base=base or v.std();r=(tt(v[:cut]),tt(v[cut:]),fall(v*k));print(f'{n:24s}{v.sum():+5.0f}R t {tt(v):.2f} | 2022-24 {v[:cut].sum():+.0f}R t {r[0]:.2f} | 2025-26 {v[cut:].sum():+.0f}R t {r[1]:.2f} | weekly fall {fall(v):.0f}R, at equal ups and downs {r[2]:.0f}R making {v.sum()*k:+.0f}R')
    if n=='Wild alone':z=r
    elif 'full' in n:print('MARK B','PASS' if r[0]>z[0] and r[1]>z[1] and r[2]<=z[2] else 'FAILED')
w=a<0;print(f'in the {w.sum()} weeks Wild lost, the low short made {l[w].mean():+.2f}R a week, in the others {l[~w].mean():+.2f}R')
