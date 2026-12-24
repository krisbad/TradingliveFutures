# PLAN64.md (first: python3 size64dl.py). python3 size64.py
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
Z=np.load(p.S+'prem/size64.npz')
def clue(s,h):
    if 'f|'+s not in Z.files:return np.full((2,len(h)),np.nan)
    z=Z['f|'+s];a0=int(z[0,0]);m=int(z[-1,0])-a0+2;q=np.zeros((4,m+1));i=z[:,0].astype(int)-a0+1;q[0,i]=z[:,1];q[1,i]=z[:,2];q[2,i]=z[:,3];q[3,i]=1;q=q.cumsum(1);g=lambda x:q[:,np.clip(x-a0,0,m)]
    x,y=g(h)-g(h-24),g(h-24)-g(h-192);ok=(x[3]>=23)&(y[3]>=120)&(x[:3]>0).all(0)&(y[:3]>0).all(0);x=np.where(ok,x,1);y=np.where(ok,y,1)
    return np.where(ok,[np.log(x[0]/x[1])-np.log(y[0]/y[1]),np.log(x[2]/x[0])-np.log(y[2]/y[0])],np.nan)
OS=np.full(n,np.nan);TH=OS.copy()
for i,s in enumerate(al):
    m=np.flatnonzero(sy==i)
    if len(m):OS[m],TH[m]=clue(s,t[m])
R,Q=rank(OS),rank(TH);r24=c('ret24h');C,V=rank(c('crowd')),rank(c('atr'))
print(n,'coin moments; known %.3f; link order size with thin %.2f'%(np.isfinite(OS).mean(),np.corrcoef(OS[np.isfinite(OS)],TH[np.isfinite(OS)])[0,1]))
rg=np.random.default_rng(1);ok=0
for j in rg.choice(np.flatnonzero(np.isfinite(OS)),300,replace=False):
    z=Z['f|'+al[sy[j]]];h=z[:,0];a=z[(h>=t[j]-24)&(h<t[j])].sum(0);b=z[(h>=t[j]-192)&(h<t[j]-24)].sum(0);ok+=abs(np.log(a[1]/a[2]*b[2]/b[1])-OS[j])<1e-6 and abs(np.log(a[3]/a[1]*b[1]/b[3])-TH[j])<1e-6
print('both clues again by plain sums:',ok,'of 300 equal')
I=[('64a short small orders',R<=.2,OS,3,7,R),('64b short large orders',R>=.8,-OS,3,7,R),('64c short small, coin up',(R<=.2)&(r24>0),OS,3,7,R),('65a short thin market',Q>=.8,-TH,3,7,Q),('65b short deep market',Q<=.2,TH,3,7,Q),('65c short thin, coin up',(Q>=.8)&(r24>0),-TH,3,7,Q)]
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

w=(C>=.8)&(V>=.75)&(t>=Y0)&(t<Y2)
for nm,K in (('order size, small | large',R),('market, deep | thin',Q)):print('shown only: setups of Wild by',nm,' | '.join('%s: %+.3fR (%d), %+.3fR (%d)'%(l,X[w&m&(K<.5),3].mean(),(w&m&(K<.5)).sum(),X[w&m&(K>=.5),3].mean(),(w&m&(K>=.5)).sum()) for l,m in (('2022-24',t<Y1),('2025-26',t>=Y1))))
