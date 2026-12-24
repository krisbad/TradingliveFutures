# PLAN45.md (first: python3 flow45dl.py). python3 flow45.py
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
Z=np.load(p.S+'prem/flow45.npz')
def share(kind,s,h):                                 # share of market buys in the 24 h before h, minus the 7 days before those
    if kind+'|'+s not in Z.files:return np.full(len(h),np.nan)
    z=Z[kind+'|'+s];a0=int(z[0,0]);m=int(z[-1,0])-a0+2;q=np.zeros((3,m+1));i=z[:,0].astype(int)-a0+1;q[0,i]=z[:,1];q[1,i]=z[:,2];q[2,i]=1;q=q.cumsum(1);g=lambda x:q[:,np.clip(x-a0,0,m)]
    x,y=g(h)-g(h-24),g(h-24)-g(h-192);ok=(x[2]>=23)&(y[2]>=120)&(x[0]>0)&(y[0]>0);return np.where(ok,x[1]/np.maximum(x[0],1)-y[1]/np.maximum(y[0],1),np.nan)
FS=np.full(n,np.nan);SS=FS.copy()
for i,s in enumerate(al):
    m=np.flatnonzero(sy==i);FS[m]=share('f',s,t[m]);SS[m]=share('s',s,t[m])
FS[~np.isfinite(SS)]=np.nan;GG=FS-SS;R,Q=rank(GG),rank(SS);r24=c('ret24h');C,V=rank(c('crowd')),rank(c('atr'))
print(n,'coin moments; spot known %.2f; futures minus spot sd %.4f; link F with S %.2f'%(np.isfinite(GG).mean(),np.nanstd(GG),np.corrcoef(FS[np.isfinite(GG)],SS[np.isfinite(GG)])[0,1]))
# check: futures share of 24 h by plain sums for 300 random rows
rg=np.random.default_rng(1);ok=0
for j in rg.choice(np.flatnonzero(np.isfinite(FS)),300,replace=False):
    z=Z['s|'+al[sy[j]]];h=z[:,0];a=z[(h>=t[j]-24)&(h<t[j])];b=z[(h>=t[j]-192)&(h<t[j]-24)];ok+=abs(a[:,2].sum()/a[:,1].sum()-b[:,2].sum()/b[:,1].sum()-SS[j])<1e-9
print('spot share again by plain sums:',ok,'of 300 equal')
I=[('a short futures-only buying',R>=.8,-GG,3,7,R),('b BUY futures-only selling',R<=.2,GG,2,6,R),('c short spot sells',Q<=.2,SS,3,7,Q),('d BUY spot buys',Q>=.8,-SS,2,6,Q),('e short a, coin up',(R>=.8)&(r24>0),-GG,3,7,R),('f BUY b, coin down',(R<=.2)&(r24<0),GG,2,6,R)]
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
    k=[a[0]>0,b[0]>0,z[1]>=2.6,dc>0,bt>=95,lk<.6]
    print(f'{nm:27s} 2022-24 {a[0]:+5.0f}R t {a[1]:4.1f} | 2025-26 {b[0]:+5.0f}R t {b[1]:4.1f} | {z[2]:5d} tr {z[0]/z[2]:+.3f} t {z[1]:4.1f} fall {z[3]:3.0f} | double {dc:+5.0f}R | beats {bt:3.0f}% | link {lk:+.2f} | '+' '.join('%+4.0f'%p.st(A,x,y)[0] for x,y in zip(ys,ys[1:]))+f' | {"PASS" if all(k) else "FAILED"}, second count {"equal" if n2==len(A) and abs(s2-z[0])<1e-6 else "DIFFERENT"}')
