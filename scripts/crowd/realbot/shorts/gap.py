import numpy as np,bisect
from acc8 import *
rows=[]
for i,a in enumerate(E):
    L=sorted(a.values(),key=lambda q:q[1]);tm=[q[1] for q in L];ns=len({q[0] for q in L});last={}
    for j,q in enumerate(L):
        lo=bisect.bisect_left(tm,q[1]-2*36e5+1);sh=len({x[0] for x in L[lo:j+1]}|{q[0]})/ns
        p=last.get(q[0],[]);n=sum(1 for x in p if x>q[1]-864e5);last.setdefault(q[0],[]).append(q[1]);rows.append((G[i],i*100000+q[1]//D8,q[2],q[4],sh,n,q[3]/4))
R=np.array(rows)
def ct(M):
    _,ix=np.unique(R[M,1],return_inverse=True);s=np.bincount(ix,R[M,2]);return s.sum()/np.sqrt((s**2).sum())
def show(n,M):print(f'{n:34s}',*[f'{R[M&(R[:,0]==g),2].mean():+.3f} ({(M&(R[:,0]==g)).sum()}, t{ct(M&(R[:,0]==g)):.1f})' for g in(0,1,2)])
print('coins with a short in the last 2 h')
for a,b in((0,.05),(.05,.1),(.1,.15),(.15,.2),(.2,.3),(.3,.5),(.5,1.1)):show(f'{a:.0%} to {b:.0%}',(R[:,4]>a)&(R[:,4]<=b))
print('earlier setups on the same coin in 24 h')
for n in range(6):show(str(n)+('+' if n==5 else ''),(R[:,5]>=n) if n==5 else (R[:,5]==n))
print('hours held SMA, retest',R[R[:,3]==0,6].mean(),R[R[:,3]==1,6].mean())
b=job(('LIVE NOW',None,21))[0].mean(1);rg=np.random.default_rng(3)
for n in('retest 30% TP1','retest 0% TP1','both 30% TP1','both 0% TP1'):
    w=job((n,None,21))[0].mean(1);d=(w-b*1).ravel();e=(w/w.std()-b/b.std()).ravel();bs=lambda x:(x[rg.integers(0,216,(4000,216))].sum(1)<=0).mean()
    print(n,'gain',round(d.sum()),'luck',f'{bs(d):.0%}','at equal ups and downs',round(e.sum()*b.std()),f'{bs(e):.0%}')
