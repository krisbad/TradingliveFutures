# PLAN42.md. python3 record42.py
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
I=[('a short weekend gainers',wk>.05,-wk,3,7,m1),('b BUY weekend losers',wk<-.05,wk,2,6,m1),('c BUY weekend gainers',wk>.05,-wk,2,6,m1),('d short new record low',nl,-cr,3,7,al1),('e short near record low',near,-cr,3,7,al1),('f BUY new record high',nh,cr,2,6,al1)]
D=lambda s:int(np.datetime64(s+'T00','h').astype(int));Y0,Y1,Y2=D('2022-01-01'),D('2025-01-01'),D('2026-12-01');ys=[D(f'{y}-01-01') for y in range(2022,2027)]+[Y2];gs=[g for g in gs if Y0<=t[g[0]]<Y2]
W=p.st(p.acct(X,t,gs,np.where((C>=.8)&(V>=.75),-C,np.nan),3,H=7),Y0,Y2);print(f'Wild here {W[0]:+.0f}R t {W[1]:.1f}')
for nm,m,o,col,HH,K in I:
    o=np.where(m,o,np.nan);A=p.acct(X,t,gs,o,col,H=HH);a,b,z=p.st(A,Y0,Y1),p.st(A,Y1,Y2),p.st(A,Y0,Y2);dc=p.st(p.acct(X,t,gs,o,col,2,H=HH),Y0,Y2)[0];rg=np.random.default_rng(4);q=np.array([p.st(p.acct(X,t,gs,o,col,1,rg,np.isfinite(K),HH),Y0,Y2)[0] for _ in range(60)]);bt=100*(q<z[0]).mean();lk=np.corrcoef(z[4],W[4])[0,1]
    s2=0;n2=0;l=[];by={}
    for i in np.flatnonzero(np.isfinite(o)&(t>=Y0)&(t<Y2)):by.setdefault(int(t[i]),[]).append((float(o[i]),int(i)))
    for h in sorted(by):
        for _,i in sorted(by[h]):
            if sum(1 for x in l if x[1]>h)>=3:break
            if any(x[2]==X[i,1] and h-x[0]<24 for x in l):continue
            l=[x for x in l if h-x[0]<48];l.append((h,h+X[i,HH],X[i,1]));n2+=1;s2+=X[i,col]
    k=[a[0]>0,b[0]>0,z[1]>=2.6,dc>0,bt>=95,lk<.6,z[2]>=100]
    print(f'{nm:27s} 2022-24 {a[0]:+5.0f}R t {a[1]:4.1f} | 2025-26 {b[0]:+5.0f}R t {b[1]:4.1f} | {z[2]:5d} tr {z[0]/z[2]:+.3f} t {z[1]:4.1f} fall {z[3]:3.0f} | double {dc:+5.0f}R | beats {bt:3.0f}% | link {lk:+.2f} | '+' '.join('%+4.0f'%p.st(A,x,y)[0] for x,y in zip(ys,ys[1:]))+f' | {"PASS" if all(k) else "FAILED"}, second count {"equal" if n2==len(A) and abs(s2-z[0])<1e-6 else "DIFFERENT"}')
