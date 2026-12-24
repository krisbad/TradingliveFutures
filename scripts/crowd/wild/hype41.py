# PLAN41.md (first: node spot41dl.js). python3 hype41.py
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
sv=json.load(open(p.S+'mid/spotvol.json'));day=t//24;D0=int(day.min())-8;ND=int(day.max())-D0+2;sp=np.zeros((len(al),ND));fv=np.zeros((len(al),ND))
for i,s in enumerate(al):
    d=json.load(open(f'{p.S}bt/bt-cache/slow/{s}-1d.json'));d=d.get('k',d) if isinstance(d,dict) else d
    for r in d:
        k=r[0]//86400000-D0
        if 0<=k<ND:fv[i,k]=r[5]
    for q,v in sv.get(s,[]):
        if 0<=q-D0<ND:sp[i,int(q-D0)]=v
w7=lambda M:sum(M[sy,np.maximum(day-D0-d,0)] for d in range(1,8))   # the 7 days before today
a7,f7=w7(sp),w7(fv);assert (f7>0).mean()>.98;hype=np.where((a7>0)&(f7>0),f7/np.maximum(a7,1),np.nan);nos=(a7==0)&(f7>0)
CG=np.full((T,len(al)),np.nan);CG[G4,sy]=c('crowd');dc24=c('crowd')-np.where(G4>=6,CG[np.maximum(G4-6,0),sy],np.nan);r24=c('ret24h')
H,DR,C,V=rank(hype),rank(dc24),rank(c('crowd')),rank(c('atr'));al1=np.where(np.isfinite(c('crowd')),1.,np.nan)
print(n,'coin moments; no spot market %.2f; hype middle %.1f, top fifth over %.1f; crowd change known %.2f'%(nos.mean(),np.nanmedian(hype),np.nanpercentile(hype,80),np.isfinite(dc24).mean()))
print('coins without spot in the list, by year',[round(float(nos[(t>=x)&(t<x+8766)].mean()),2) for x in (455832+8766*k for k in range(5))])
I=[('a short most hype',H>=.8,-hype,3,7,H),('b short no spot market',nos,-c('crowd'),3,7,al1),('c BUY least hype',H<=.2,hype,2,6,H),('d short dip buyers',(DR>=.8)&(r24<0),-dc24,3,7,DR),('e BUY left alone',(DR<=.2)&(r24>0),dc24,2,6,DR)]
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
