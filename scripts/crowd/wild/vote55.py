# PLAN55.md. python3 vote55.py
import sys;sys.path.insert(0,__file__.rsplit('/',1)[0])
import warnings,numpy as np,prem21 as p
warnings.filterwarnings('ignore')
al,X=p.table();X=X[np.argsort(X[:,0],kind='stable')];t=X[:,0].astype(int);n=len(X);N=p.N;p.AT=AT=N.index('atr')
D=lambda s:int(np.datetime64(s+'T00','h').astype(int));Y1,Y2=D('2025-01-01'),D('2026-12-01');print(n,'rows; columns 0-7:',N[:8],'clues',len(N)-8)
u,f=np.unique(t,return_index=True);f=np.r_[f,n];gs=list(zip(f[:-1],f[1:]));st_=np.repeat(np.arange(len(u)),np.diff(f))
def rank(x): # rank among the coins of the moment, -0.5 .. 0.5, unknown = 0
    o=np.lexsort((np.where(np.isfinite(x),x,np.inf),st_));r=np.empty(n);r[o]=np.arange(n)-f[st_[o]];k=np.add.reduceat(np.isfinite(x).astype(float),f[:-1])[st_];return np.where(np.isfinite(x)&(k>=20),r/np.maximum(1,k-1)-.5,0)
def dem(x):
    g=np.isfinite(x);return np.where(g,x-(np.add.reduceat(np.where(g,x,0),f[:-1])/np.maximum(1,np.add.reduceat(g.astype(float),f[:-1])))[st_],0)
J=list(range(8,len(N)));R=np.empty((n,len(J)),np.float32)
for a,j in enumerate(J):
    x=X[:,j];R[:,a]=rank(x)
use=np.abs(R).sum(0)>0;R=R[:,use];J=[j for j,k in zip(J,use) if k];print('clues that differ between coins',len(J))
wk=(t-t.min())//168;HB=[D(f'{y}-{m}-01') for y in range(2023,2027) for m in('01','07')]+[Y2];wild=np.where((rank(X[:,N.index('crowd')])>=.3)&(rank(X[:,AT])>=.25),-X[:,N.index('crowd')],np.nan);g2=[g for g in gs if HB[0]<=t[g[0]]<Y2]
Wd=p.st(p.acct(X,t,g2,wild,3,H=7),HB[0],Y2);print(f'Wild Coin Short, live cut-offs: {Wd[0]:+.0f}R t {Wd[1]:.1f}')
for nm,col,H in(('SHORT',3,7),('BUY',2,6)):
    y=dem(X[:,col]);end=t+X[:,H];S=np.full(n,np.nan);cw=np.empty((wk.max()+1,R.shape[1]));info=[]
    for a in range(R.shape[1]):cw[:,a]=np.bincount(wk,R[:,a]*y,minlength=wk.max()+1)
    for lo,hi in zip(HB,HB[1:]):
        K=(lo-48-t.min())//168;w=cw[:K];w=w[np.abs(w).sum(1)>0];tv=w.mean(0)/w.std(0)*len(w)**.5;v=np.sign(tv)*(np.abs(tv)>1);m=(t>=lo)&(t<hi);S[m]=R[m]@v/max(1,np.abs(v).sum());info.append(int(np.abs(v).sum()))
        if hi==Y2:top=sorted(zip(tv,J),key=lambda x:-abs(x[0]))[:8]
    Rk=rank(S);o=np.where(Rk>=.4,-S,np.nan);T=p.acct(X,t,g2,o,col,H=H);z,a,b=p.st(T,HB[0],Y2),p.st(T,HB[0],Y1),p.st(T,Y1,Y2);dc=p.st(p.acct(X,t,g2,o,col,2,H=H),HB[0],Y2)[0];rg=np.random.default_rng(5);q=np.array([p.st(p.acct(X,t,g2,o,col,1,rg,np.isfinite(S),H),HB[0],Y2)[0] for _ in range(60)]);bt=100*(q<z[0]).mean()
    L=[];s2=0;n2=0;last={}
    for h in range(HB[0],Y2,4):
        i=np.searchsorted(t,h);e=np.searchsorted(t,h+1);c=sorted((o[k],k) for k in range(i,e) if o[k]==o[k])
        for _,k in c:
            if sum(x>h for x in L)>=3:break
            if h-last.get(X[k,1],-99)<24:continue
            last[X[k,1]]=h;L=[x for x in L if x>h]+[h+X[k,H]];s2+=X[k,col];n2+=1
    M=[z[0]>0 and z[1]>=2,a[0]>0 and b[0]>0,dc>0,bt>=95]+([z[1]>Wd[1]] if col==3 else [])
    m=np.isfinite(S)&np.isfinite(X[:,col]);dec=[X[m&(Rk>=-.5+q/5)&(Rk<=-.3+q/5),col].mean() for q in range(5)]
    print(f'\n{nm}: {z[0]:+.0f}R {z[2]} tr {z[0]/z[2]:+.3f} t {z[1]:.1f} fall {z[3]:.0f} | 2023-24 {a[0]:+.0f}R t {a[1]:.1f} | 2025-26 {b[0]:+.0f}R t {b[1]:.1f} | double costs {dc:+.0f}R | beats {bt:.0f}% of random | link with Wild {np.corrcoef(z[4],Wd[4])[0,1]:.2f}\n  by half-year '+' '.join('%+.0f'%p.st(T,x,w)[0] for x,w in zip(HB,HB[1:]))+f'\n  clues voting {info}; R each by score, lowest fifth to highest '+' '.join('%+.3f'%x for x in dec)+f'\n  strongest votes at the end: '+', '.join(f'{N[j]} {v:+.1f}' for v,j in top)+f'\n  second count {"equal" if n2==len(T) and abs(s2-z[0])<1e-6 else "DIFFERENT"}\nMARKS {[bool(x) for x in M]} {"PASS" if all(M) else "FAILED"}')
