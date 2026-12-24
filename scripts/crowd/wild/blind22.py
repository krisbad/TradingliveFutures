# PLAN22.md. python3 blind22.py
import numpy as np,sys,time
sys.argv=[sys.argv[0],'x'];import prem21 as P;from prem21 import *
t0=time.time();al,X=table();X=X[np.argsort(X[:,0],kind='stable')];t=X[:,0].astype(int);h=lambda s:int(np.datetime64(s+'T00','h').astype(int));END=h('2026-12-01');k=t<END;X=X[k];t=t[k];n=len(X);P.AT=AT=N.index('atr')
u,f=np.unique(t,return_index=True);cnt=np.diff(np.r_[f,n]);gs=list(zip(f,np.r_[f[1:],n]));inv=np.repeat(np.arange(len(u)),cnt)
mk={'btc4h','btc24h','btc7d','btcTrend','btcVol','btcVolRatio','hour','dow'};J=[j for j in range(8,K) if N[j] not in mk]
def rank(x):
    ok=np.isfinite(x);o=np.lexsort((np.where(ok,x,np.inf),inv));r=np.empty(n);r[o]=np.arange(n)-np.repeat(f,cnt);c=np.add.reduceat(ok.astype(int),f)[inv];r=r/np.maximum(1,c-1);r[~ok|(c<20)]=np.nan;return r
RK=np.array([rank(X[:,j]) for j in J]);F=np.concatenate([RK<=.25,RK>=.75]).T.astype(np.float32);nm=[N[j]+': lowest' for j in J]+[N[j]+': highest' for j in J];kd=np.array(J*2);iu=np.triu_indices(len(nm));kp=(kd[iu[0]]!=kd[iu[1]])|(iu[0]==iu[1]);iu=(iu[0][kp],iu[1][kp]);NP=len(iu[0])
wk=(t-W0)//168;NWK=wk.max()+1;wi=np.searchsorted(wk,np.arange(NWK+1));VS=[('buy',2,6),('short',3,7),('buy tight',4,None),('short tight',5,None)]
# tight exits: hours held not saved, 24 h assumed for the places (stricter)
X=np.c_[X,np.full(n,24.)];P.X=X;VS=[(a,b,c if c else X.shape[1]-1) for a,b,c in VS]
C=np.zeros((NWK,NP),np.float32);A=np.zeros((4,NWK,NP),np.float32)
for w in range(NWK):
    g=F[wi[w]:wi[w+1]];C[w]=(g.T@g)[iu]
    for v,(_,c,_) in enumerate(VS):A[v,w]=(g.T@(g*X[wi[w]:wi[w+1],c:c+1].astype(np.float32)))[iu]
print(n,'setups,',NP*4,'versions,',round(time.time()-t0),'s',flush=True)
def score(A,W):
    c=C[:W];cs=c.sum(0);ok=(cs>=500)&((c>0).sum(0)>=W/2);o=[]
    for v in range(4):a=A[v,:W];m=a.sum(0)/np.maximum(1,cs);e=a-m*c;z=m/np.maximum(1e-9,np.sqrt((e**2).sum(0))/np.maximum(1,cs));z[~ok]=-99;o.append(z)
    return np.array(o)
B=[h(f'{y}-{m}-01') for y in range(2023,2027) for m in('01','07')]+[END];mark=[np.searchsorted(u,b) for b in B]
crowd,vol=RK[J.index(N.index('crowd'))],RK[J.index(AT)];ci,vi=nm.index('crowd: highest'),nm.index('atr: highest');me=int(np.flatnonzero((iu[0]==min(ci,vi))&(iu[1]==max(ci,vi)))[0])
def order(p):
    a,b=iu[0][p],iu[1][p];L=len(J);d=lambda q:RK[q%L] if q<L else 1-RK[q%L];return np.where((F[:,a]>0)&(F[:,b]>0),d(a)+d(b),np.nan)
def trade(o,v,b):return acct(X,t,gs[mark[b]:mark[b+1]],o,VS[v][1],H=VS[v][2])
def summ(L):
    w=np.zeros(NWK);r=[x for l in L for x in l]
    for x in r:w[(x[1]-W0)//168]+=x[3]
    z=w[(B[0]-W0)//168:];return sum(x[3] for x in r),z.mean()/z.std()*len(z)**.5,len(r),z
GR=[(a,b) for a in(.9,.8,.7) for b in(.85,.75,.65)];GO=[np.where((crowd>=a)&(vol>=b),-crowd,np.nan) for a,b in GR]
def grid(Y,W):# weekly t of the average setup of each cut-off, past only
    o=[]
    for g in GO:
        m=np.isfinite(g)&(wk<W);c=np.bincount(wk[m],minlength=W);s=np.bincount(wk[m],Y[m],minlength=W);a=s.sum()/c.sum();e=s-a*c;o.append(a/(np.sqrt((e**2).sum())/c.sum()))
    return np.array(o)
pl=[];one=[];ten=[[] for _ in range(10)];cf=[]
for b in range(8):
    W=(B[b]-168-W0)//168;z=score(A,W);q=np.argsort(-z.ravel())[:10];v,p=np.divmod(q,NP);valid=(z>-99).sum();pc=100*(z>z[1,me]).sum()/valid;pl.append(pc);nxt=[trade(order(pp),vv,b) for vv,pp in zip(v,p)];one.append(nxt[0]);[ten[i].append(x) for i,x in enumerate(nxt)]
    gz=grid(X[:,3],W);g=int(gz.argmax());cf.append(trade(GO[g],1,b));r=lambda l:sum(x[3] for x in l)
    print(f"{str(np.datetime64(B[b],'h'))[:7]} A best: {VS[v[0]][0]} {nm[iu[0][p[0]]]} + {nm[iu[1][p[0]]]} (t {z.ravel()[q[0]]:.1f}) -> {r(nxt[0]):+.0f}R, 10 best {np.mean([r(x) for x in nxt]):+.0f}R | B place: best {pc:.1f}% of {valid} (t {z[1,me]:.1f}) | C cut-offs {GR[g]} -> {r(cf[-1]):+.0f}R",flush=True)
a1=summ(one);T=[summ(x) for x in ten];z10=np.mean([x[3] for x in T],0);cc=summ(cf);fx=summ([trade(GO[4],1,b) for b in range(8)])
print(f'\nA blind search, best one {a1[0]:+.0f}R {a1[2]} tr t {a1[1]:.1f}; 10 best averaged {np.mean([x[0] for x in T]):+.0f}R t {z10.mean()/z10.std()*len(z10)**.5:.1f}, {sum(x[0]>0 for x in T)} of 10 plus')
fl=lambda z:(np.maximum.accumulate(np.r_[0,np.cumsum(z)])-np.r_[0,np.cumsum(z)]).max()
print(f'C fixed idea, blind details {cc[0]:+.0f}R {cc[2]} tr {cc[0]/cc[2]:+.3f}R each t {cc[1]:.1f} fall by weeks {fl(cc[3]):.0f} | live cut-offs, same dates {fx[0]:+.0f}R {fx[2]} tr {fx[0]/fx[2]:+.3f}R t {fx[1]:.1f}')
rg=np.random.default_rng(4);D1=[];D2=[]
for i in range(20):# no edge: each week's results flipped around the average of the moment
    sg=rg.choice([-1.,1.],NWK)[wk];Y=X.copy()
    for _,c,_ in VS[:2]:m=(np.add.reduceat(X[:,c],f)/cnt)[inv];Y[:,c]=m+sg*(X[:,c]-m)
    s=[]
    for b in range(8):W=(B[b]-168-W0)//168;g=int(grid(Y[:,3],W).argmax());s.append(acct(Y,t,gs[mark[b]:mark[b+1]],GO[g],3,H=7))
    q=summ(s);D1.append(q[0]);D2.append(q[1])
print(f'D no edge between coins, 20 times: C makes middle {np.median(D1):+.0f}R (best {max(D1):+.0f}R), t middle {np.median(D2):.1f} (best {max(D2):.1f}); the real C beats {sum(x<cc[0] for x in D1)} of 20')
m=[cc[0]>0 and cc[1]>=2,max(pl)<=5,np.mean([x[0] for x in T])>0];print('MARKS C, B, A',[bool(x) for x in m],'PASS' if all(m) else 'NOT PASSED');print(round(time.time()-t0),'s')
# second count of C: plain loops, cut-offs printed above
n2=0;s2=0.;L=[]
for b in range(8):
    W=(B[b]-168-W0)//168;best=None
    for hi,lo in GR:
        pw={}
        for i in np.flatnonzero((crowd>=hi)&(vol>=lo)&(wk<W)):pw.setdefault(int(wk[i]),[]).append(X[i,3])
        c=sum(map(len,pw.values()));a=sum(map(sum,pw.values()))/c;v=a*c/sum((sum(x)-a*len(x))**2 for x in pw.values())**.5
        if best is None or v>best[0]:best=(v,hi,lo)
    L=[]
    for q in range(mark[b],mark[b+1]):
        c=[i for i in range(*gs[q]) if crowd[i]>=best[1] and vol[i]>=best[2]]
        for i in sorted(c,key=lambda i:-crowd[i]):
            if len([1 for x in L if x[1]>u[q]])>=3:break
            if any(x[2]==X[i,1] and u[q]-x[0]<24 for x in L):continue
            L.append((u[q],u[q]+X[i,7],X[i,1]));L=[x for x in L if u[q]-x[0]<48];n2+=1;s2+=X[i,3]
print('second count of C:',n2,round(s2,2),'| first',cc[2],round(cc[0],2))
