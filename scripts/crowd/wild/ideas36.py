# PLAN36.md. python3 ideas36.py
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
# habit: the row at time q holds the move of the 4 hours before q, so the coming 4 hours on day -d is the row of t+4-24d
L=np.stack([np.where(G4+1-6*d>=0,G[np.maximum(G4+1-6*d,0),sy],np.nan) for d in range(1,8)]);habit=np.where(np.isfinite(L).sum(0)>=5,np.nanmean(L,0),np.nan)
r24=c('ret24h')*c('atr') # back to a share of the price
fr=np.full(n,np.nan)
for a,b in gs:
    g=G4[a]
    if g<180:continue
    s=sy[a:b];W=G[g-179:g+1][:,s];ok=np.isfinite(W);W0=np.where(ok,W,0);cnt=ok.T.astype(float)@ok;m=(W0.T@ok)/cnt;v=((W0**2).T@ok)/cnt-m**2;cov=(W0.T@W0)/cnt-m*m.T;cr=cov/np.sqrt(v*v.T);cr[cnt<120]=np.nan;np.fill_diagonal(cr,np.nan)
    for i in range(len(s)):
        k=np.flatnonzero(np.isfinite(cr[i]))
        if len(k)>=10:q=k[np.argsort(-cr[i][k],kind='stable')[:5]];fr[a+i]=r24[a+i]-r24[a:b][q].mean()
H,F,C,V=rank(habit),rank(fr),rank(c('crowd')),rank(c('atr'));print(n,'coin moments; habit known %.2f, friends known %.2f'%(np.isfinite(H).mean(),np.isfinite(F).mean()))
I=[('a same hours, short worst',H<=.2,habit,3,7,H),('b same hours, BUY best',H>=.8,-habit,2,6,H),('c short ahead of friends',F>=.8,-fr,3,7,F),('d BUY behind friends',F<=.2,fr,2,6,F),('e short behind friends',F<=.2,fr,3,7,F),('f BUY ahead of friends',F>=.8,-fr,2,6,F)]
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
    k=[a[0]>0,b[0]>0,z[1]>=2.6,dc>0,bt>=95]
    print(f'{nm:27s} 2022-24 {a[0]:+5.0f}R t {a[1]:4.1f} | 2025-26 {b[0]:+5.0f}R t {b[1]:4.1f} | {z[2]:5d} tr {z[0]/z[2]:+.3f} t {z[1]:4.1f} fall {z[3]:3.0f} | double {dc:+5.0f}R | beats {bt:3.0f}% | link {lk:+.2f} | '+' '.join('%+4.0f'%p.st(A,x,y)[0] for x,y in zip(ys,ys[1:]))+f' | {"PASS" if all(k) else "FAILED"}, second count {"equal" if n2==len(A) and abs(s2-z[0])<1e-6 else "DIFFERENT"}')
