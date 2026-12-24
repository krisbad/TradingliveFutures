# PLAN51.md (first: python3 big51dl.py). python3 big51.py
import sys;sys.path.insert(0,__file__.rsplit('/',1)[0])
import numpy as np,prem21 as p
al,X=p.table();X=X[np.argsort(X[:,0],kind='stable')];t=X[:,0].astype(int);N=p.N;AT=N.index('atr');Z=np.load(p.S+'prem/big51.npz')
D=lambda s:int(np.datetime64(s+'T00','h').astype(int));Y0,Y1,Y2=D('2022-01-01'),D('2025-01-01'),D('2026-12-01');h0=D('2021-10-01');n=Y2-h0
def ser(k):
    a=np.full(n,np.nan);z=Z[k];i=z[:,0].astype(int)-h0;m=(i>=0)&(i<n);a[i[m]]=z[m,1];return a
BB,VV=ser('Q'),ser('V')
q,f=np.unique(t,return_index=True);f=np.r_[f,len(t)];H=[];B=[]                          # basket results per moment
for i,x in enumerate(q):
    if not Y0<=x<Y2:continue
    a=X[f[i]:f[i+1]];k=np.isfinite(a[:,2])&np.isfinite(a[:,3]);a=a[k];c=(.0014/np.maximum(3*a[:,AT],.006)).mean();H.append(x);B.append((a[:,3].mean(),a[:,2].mean(),c,np.maximum(a[:,6],a[:,7]).max()))
H=np.array(H);B=np.array(B);
last=lambda a,x:a[x-h0-1]                                                              # last hour closed before x
av=lambda A:np.array([np.nanmean(A[x-h0-24:x-h0]) if np.isfinite(A[x-h0-24:x-h0]).sum()>=20 else np.nan for x in range(h0+200,Y2)]);ch=lambda A,r:np.array([(last(A,x)/A[x-h0-25]-1 if r else last(A,x)-A[x-h0-25]) if np.isfinite(A[x-h0-25]) else np.nan for x in range(h0+200,Y2)])
def place(A,x):                                                                          # share of the last 30 days, every 4 h, below today
    i=x-h0-200;w=A[i-720:i:4];w=w[np.isfinite(w)];return (w<A[i]).mean() if len(w)>120 and np.isfinite(A[i]) else np.nan
PL={k:np.array([place(A,x) for x in H]) for k,A in(('quarterly price, level',av(BB)),('quarterly price, 24 h change',ch(BB,0)),('expected movement, level',av(VV)),('expected movement, 24 h change',ch(VV,1)))};print(len(H),'moments, known',{k:round(float(np.isfinite(v).mean()),2) for k,v in PL.items()},'; any moment short %+.3f buy %+.3f'%(B[:,0].mean(),B[:,1].mean()))
def run(ok):
    o=[];r=-99
    for i in np.flatnonzero(ok):
        if H[i]>=r:o.append(i);r=H[i]+24
    return np.array(o,int)
def st(i,v,lo,hi):
    i=i[(H[i]>=lo)&(H[i]<hi)];w=np.zeros((hi-lo)//168+1);np.add.at(w,(H[i]-lo)//168,v[i]);r=v[i]
    if not len(i):return 0,0.,0.
    m=r.mean();e=np.zeros_like(w);np.add.at(e,(H[i]-lo)//168,r-m);return len(i),m,m*len(i)/np.sqrt((e**2).sum())
V=[]
for k in PL:
    nm=k
    for e,ok in(('top',PL[k]>=.9),('low',PL[k]<=.1)):
        for sd,sn in((0,'short'),(1,'buy')):i=run(ok);V.append((f'{nm} {e} {sn}',i,B[:,sd],B[:,2],sd,st(i,B[:,sd],Y0,Y1),st(i,B[:,sd],Y1,Y2)))
V.sort(key=lambda v:-v[5][2]);ys=[D(f'{y}-01-01') for y in range(2022,2027)]+[Y2]
for v in V:print(f'{v[0]:46s} 2022-24 {v[5][0]:4d} {v[5][1]:+.3f} t {v[5][2]:4.1f} | 2025-26 {v[6][0]:4d} {v[6][1]:+.3f} t {v[6][2]:4.1f} | '+' '.join('%+4.0f'%v[2][v[1][(H[v[1]]>=a)&(H[v[1]]<b)]].sum() for a,b in zip(ys,ys[1:])))
c=[v for v in V if v[5][0]>=60 and v[5][1]>0]
if not c:print('NONE: FAILED')
else:
    v=c[0];i=v[1][H[v[1]]>=Y1];r=v[2][i];rg=np.random.default_rng(1);pool=np.flatnonzero(H>=Y1);z=np.array([v[2][rg.choice(pool,len(i),replace=False)].mean() for _ in range(2000)]);dc=(r-v[3][i]).sum();w5=np.sort(r)[:-5].sum();m=[r.sum()>0 and v[6][2]>=2,dc>0,w5>0,(z<r.mean()).mean()>=.95]
    s=0;k=0;nx=-1
    for x,a in zip(H.tolist(),range(len(H))):                                           # second count
        z2=PL[v[0].rsplit(' ',2)[0]][a];ok=z2>=.9 if ' top ' in v[0] else z2<=.1
        if ok and x>=nx:
            nx=x+24
            if x>=Y1:s+=float(v[2][a]);k+=1
    print(f'\nPICK {v[0]}: 2025-26 {r.sum():+.1f}R, double costs {dc:+.1f}, without 5 best {w5:+.1f}, beats {100*(z<r.mean()).mean():.0f}% of random moments\nMARKS',[bool(x) for x in m],'PASS' if all(m) else 'FAILED','| second count','equal' if k==len(i) and abs(s-r.sum())<1e-9 else 'DIFFERENT')
