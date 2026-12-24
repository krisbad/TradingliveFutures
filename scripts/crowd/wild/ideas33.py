# PLAN33.md, six ideas, one version each. python3 ideas33.py
import sys;sys.path.insert(0,__file__.rsplit('/',1)[0])
import numpy as np,prem21 as p
al,X=p.table();X=X[np.argsort(X[:,0],kind='stable')];t=X[:,0].astype(int);n=len(X);N=p.N;p.AT=AT=N.index('atr');p.X=X
c=lambda k:X[:,N.index(k)];u,f=np.unique(t,return_index=True);f=np.r_[f,n];gs=list(zip(f[:-1],f[1:]))
def rank(x):
    o=np.full(n,np.nan)
    for a,b in gs:
        v=x[a:b];k=np.flatnonzero(np.isfinite(v))
        if len(k)>=20:o[a:b][k]=np.argsort(np.argsort(v[k],kind='stable'))/(len(k)-1)
    return o
r={k:rank(c(k)) for k in('crowd','atr','crowd change 1 day','ret24h','oi24h','ret7d','vol24h')};C=r['crowd'];r24,r4,at=c('ret24h'),c('ret4h'),c('atr')
for k in('ret24h','ret4h','atr','oi24h','vol24h','crowd change 1 day'):print(k,'5/50/95%',np.round(np.nanpercentile(c(k),[5,50,95]),4),'missing',round(float((~np.isfinite(c(k))).mean()),3))
flat=np.abs(r24)<5 # ret24h is already in hourly ATRs
I=[('a fresh longs, price down',(r['crowd change 1 day']>=.8)&(r24<0),-c('crowd change 1 day'),3,7),
('b tired jump, crowd long',(r['ret24h']>=.8)&(r24>0)&(r4<0)&(C>=.5),-r24,3,7),
('c money in, price flat',(r['oi24h']>=.8)&(c('oi24h')>0)&flat&(C>=.5),-c('oi24h'),3,7),
('d weak and crowded',(r['ret7d']<=.2)&(C>=.8),-C,3,7),
('e loud and crowded',(r['vol24h']>=.8)&(C>=.8),-C,3,7),
('f BUY calm, few longs',(C<=.2)&(r['atr']<=.25),C,2,6)]
D=lambda s:int(np.datetime64(s+'T00','h').astype(int));Y0,Y1,Y2=D('2022-01-01'),D('2025-01-01'),D('2026-12-01');ys=[D(f'{y}-01-01') for y in range(2022,2027)]+[Y2]
gs=[g for g in gs if Y0<=t[g[0]]<Y2];wild=p.acct(X,t,gs,np.where((C>=.8)&(r['atr']>=.75),-C,np.nan),3,H=7);W=p.st(wild,Y0,Y2)
print(f'Wild here {W[0]:+.0f}R t {W[1]:.1f}\n\nidea                         2022-24        2025-26         all: trades, R each, t, fall | double | random beaten | link Wild | by year')
ok=[]
for nm,m,o,col,H in I:
    o=np.where(m&np.isfinite(o),o,np.nan);T=p.acct(X,t,gs,o,col,H=H);a,b,z=p.st(T,Y0,Y1),p.st(T,Y1,Y2),p.st(T,Y0,Y2);dc=p.st(p.acct(X,t,gs,o,col,2,H=H),Y0,Y2)[0]
    rg=np.random.default_rng(4);pool=np.isfinite(C);q=np.array([p.st(p.acct(X,t,gs,o,col,1,rg,pool,H),Y0,Y2)[0] for _ in range(100)]);bt=100*(q<z[0]).mean();lk=np.corrcoef(z[4],W[4])[0,1]
    # second count: plain loops
    s2=0;n2=0;L=[];by={}
    for i in np.flatnonzero(np.isfinite(o)&(t>=Y0)&(t<Y2)):by.setdefault(int(t[i]),[]).append((float(o[i]),int(i)))
    for h in sorted(by):
        for _,i in sorted(by[h]):
            if sum(1 for x in L if x[1]>h)>=3:break
            if any(x[2]==X[i,1] and h-x[0]<24 for x in L):continue
            L=[x for x in L if h-x[0]<48];L.append((h,h+X[i,H],X[i,1]));n2+=1;s2+=X[i,col]
    k=[a[0]>0,b[0]>0,z[1]>=2.6,dc>0,bt>=95];ok.append(all(k))
    print(f'{nm:27s} {a[0]:+5.0f}R t {a[1]:4.1f} {b[0]:+5.0f}R t {b[1]:4.1f}  {z[2]:5d} {z[0]/max(1,z[2]):+.3f} t {z[1]:4.1f} fall {z[3]:3.0f} | {dc:+5.0f}R | {bt:3.0f}% | {lk:+.2f} | '+' '.join('%+4.0f'%p.st(T,x,y)[0] for x,y in zip(ys,ys[1:]))+f' | {"PASS" if all(k) else "FAILED"}, second count {"equal" if n2==len(T) and abs(s2-z[0])<1e-6 else "DIFFERENT"}')
