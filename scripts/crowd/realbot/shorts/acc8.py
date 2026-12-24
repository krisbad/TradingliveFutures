import json,sys,numpy as np;from multiprocessing import Pool
from lim import fall,D8,W,ES
S='/tmp/claude-0/s/494995305818/scratchpad/flt/'
ks=[(0 if e<=26 else 1,e,('rb','rbm','n3')) for e in ES]+[(2,e,('n1','n2')) for e in(5,8,11)];G=np.array([k[0] for k in ks]);D=[];E=[]
for g,e,ds in ks:
    o={};a={}
    for d in ds:
        z=json.load(open(f'{S}s8-{d}-{e}.json'))
        for n,l in z['out'].items():o.setdefault(n,{}).update({(q[2],q[0]):q for q in l})
        for q in z['every']:a[(q[0],q[1])]=q
    D.append({n:sorted(x.values(),key=lambda q:(q[0],-q[6])) for n,x in o.items()});E.append(a)
T0=[min(q[0] for q in d['LIVE NOW']) for d in D]
def sim(T,cap=4.8,mx=6,drop=None,skip=None):
    op=[];seen=set();K=[];dr={}
    for i,q in enumerate(T):
        if q[6]<3e7 or(drop is not None and drop[i]<.1) or(skip is not None and (q[2],q[0]) in skip):continue
        t,e,s,r,w=q[0],q[1],q[2],q[3],q[5];n=[]
        for o in op:
            if o[0]>t:n.append(o)
            else:dr[o[0]//D8]=dr.get(o[0]//D8,0)+o[3]
        op=n;d=t//D8
        if dr.get(d,0)<=-2 or(s,d) in seen or len(op)>=mx or(op and sum(o[2] for o in op)+w>cap+1e-9) or any(o[1]==s for o in op):continue
        seen.add((s,d));op.append((e,s,w,r));K.append((e,r))
    return K
LIM={'limit 3.6/4':(3.6,4),'limit 6/8':(6,8),'limit 7.2/9':(7.2,9)}
def job(a): # name, skip sets or None, runs
    n,sk,Z=a;cap,mx=LIM.get(n,(4.8,6));v=n if n in D[0] else 'LIVE NOW';WK=np.zeros((18,Z,12));N=np.zeros((18,Z));F=np.zeros((18,Z))
    for z in range(Z):
        rg=np.random.default_rng(100+z)
        for i in range(18):
            T=D[i][v];K=sim(T,cap,mx,None if z==0 else rg.random(len(T)),sk[i] if sk else None)
            for q in K:WK[i,z,min(11,max(0,int((q[0]-T0[i])//W)))]+=q[1]
            N[i,z]=len(K);F[i,z]=fall(K) if K else 0
    return WK,N,F
tt=lambda w:w.mean((0,2)).mean()/w.std((0,2)).mean()*(w.shape[0]*12)**.5
def line(n,X,b):
    w,N,F=X;s=w.sum(2).mean(1);o=[s[G==q].sum() for q in(0,1,2)];T=[tt(w[G==q]) for q in(0,1,2)]
    print(f"{n:32s} {o[0]:+5.0f} {o[1]:+5.0f} {o[2]:+5.0f} = {sum(o):+5.0f}R {N.sum(0).mean():5.0f}tr  t {T[0]:4.1f} {T[1]:4.1f} {T[2]:4.1f} all {tt(w):4.1f}  fall {F.max(0).mean():3.0f}  better {(s>b.sum(2).mean(1)+1e-9).sum():2d}/18",flush=True)
FN=['side','stop %','ATR %','volume x','from SMA20','from SMA50','SMA20 slope','12-candle move','candle body','BTC side','hour','ADX','ADX change','BTC move','BTC volatility']
if __name__=='__main__':
    p=Pool(3);J=[(n,None,21) for n in list(D[0])+list(LIM)];X={a[0]:x for a,x in zip(J,p.map(job,J,chunksize=1))};b=X['LIVE NOW'][0]
    print('ACCOUNT in real money: 2023-24 | 2025-26 | 2022');[line(a[0],X[a[0]],b) for a in J]
    R=[(g,i,k,q) for i,(g,a) in enumerate(zip(G,E)) for k,q in a.items() if q[5]];g=np.array([r[0] for r in R]);m=np.array([r[3][2] for r in R]);rt=np.array([r[3][4] for r in R]);f=np.array([r[3][5] for r in R],float);day=np.array([r[1]*100000+r[3][1]//D8 for r in R]);hb=((np.array([r[3][1] for r in R])+1)//36e5%24//4).astype(int)
    print('\nEVERY SETUP',len(m),'without entry numbers',sum(len(a) for a in E)-len(m));
    for k in(0,1):print(['SMA','RETEST'][k],*['%+.3f (%d)'%(m[(g==q)&(rt==k)].mean(),((g==q)&(rt==k)).sum()) for q in(0,1,2)])
    def ct(M):
        _,ix=np.unique(day[M],return_inverse=True);s=np.bincount(ix,m[M]);return s.sum()/np.sqrt((s**2).sum()) if len(s)>5 else 0
    C={}
    for j in range(1,15):
        lo,hi=np.quantile(f[g==0,j],[1/3,2/3]);C[FN[j]+f' lowest (<= {lo:.2f})']=f[:,j]<=lo;C[FN[j]+f' highest (>= {hi:.2f})']=f[:,j]>=hi
    for h in range(6):C[f'{h*4:02d}-{h*4+4:02d} UTC']=hb==h
    print('\nGROUPS: R a trade 2023-24 | 2025-26 | 2022, t per day');pick=[]
    for n,M in sorted(C.items(),key=lambda x:ct(x[1]&(g==0))):
        t=[ct(M&(g==q)) for q in(0,1,2)];a=[m[M&(g==q)].mean() for q in(0,1,2)];sel=t[0]<-2
        if sel:pick.append((n,M,a))
        print(f"{n:34s} {(M&(g==0)).sum():5d} {a[0]:+.3f} {a[1]:+.3f} {a[2]:+.3f}  t {t[0]:4.1f} {t[1]:4.1f} {t[2]:4.1f}{'  PICKED' if sel else ''}")
    print('\nSKIP RULES picked:',len(pick));rg=np.random.default_rng(5);J=[];key=[r[2] for r in R];st=np.array([r[1] for r in R])
    sets=lambda M:[{key[i] for i in np.flatnonzero(M&(st==s))} for s in range(18)]
    for n,M,a in pick[:6]:
        x=job((n,sets(M),11));line('skip '+n,x,b);tot=x[0].sum((0,2)).mean();fr=M.mean();y=p.map(job,[('r',sets(rg.random(len(m))<fr),1) for _ in range(40)]);print('   beats',int(100*np.mean([tot>q[0].sum() for q in y])),'% of random skips')
