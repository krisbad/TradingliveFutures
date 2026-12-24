# PLAN40.md (first: node age40dl.js)
import numpy as np,json
M='/tmp/claude-0/s/494995305818/scratchpad/mid/';no=set(open(M+'../notcoin.txt').read().split());sy=json.load(open(M+'syms.json'));bad=np.array([s in no for s in sy])
X=np.concatenate([np.c_[np.fromfile(f'{M}g-{p}.f32',np.float32).reshape(-1,10),np.fromfile(f'{M}top-{p}.f32',np.float32).reshape(-1,2)[:,0]] for p in range(4)]).astype(float);X=X[(X[:,0]>=455832)&~bad[X[:,1].astype(int)]];X=X[np.lexsort((X[:,2],X[:,0]))];Y=int(np.datetime64('2025-01-01T00','h').astype(int))
u,s=np.unique(X[:,0],return_index=True);G=np.split(X,s[1:]);pl=lambda v:v.argsort(kind='stable').argsort()/(len(v)-1)
def setups(lo,hi):
    o=[];miss=0
    for x in G:
        x=x[lo:hi];x=x[np.isfinite(x[:,8])&np.isfinite(x[:,9])]
        if len(x)<20:continue
        w=(pl(x[:,8])>=.8)&(pl(x[:,9])>=.75);t=np.full(len(x),np.nan);k=np.isfinite(x[:,10])&(x[:,10]>0)
        if k.sum()>=20:t[k]=pl(x[k,10])
        for j in sorted(np.flatnonzero(w&np.isfinite(x[:,4])),key=lambda j:-x[j,8]):o.append((x[j,0],x[j,1],x[j,4],np.ceil(x[j,7]),t[j]));miss+=not np.isfinite(t[j])
    return np.array(o),miss
def acct(Z,keep):
    op=[];rest={};T=[]
    for (t,c,r,h,_),k in zip(Z,keep):
        op=[e for e in op if e>t]
        if not k or len(op)>=3 or rest.get(c,0)>t:continue
        rest[c]=t+max(24,h);op.append(t+h);T.append((t,t+h,r))
    return T
def wk(t,r,a,b):w=np.zeros(int((b-a)//168)+1);np.add.at(w,((np.asarray(t)-a)//168).astype(int),r);return w
tt=lambda w:w.mean()/w.std()*len(w)**.5
def fall(T):c=np.cumsum([x[2] for x in sorted(T,key=lambda x:x[1])]);return (np.maximum.accumulate(np.r_[0,c])-np.r_[0,c]).max()

F=json.load(open(M+'first.json'));f0=np.array([F.get(s,np.nan) for s in sy])/36e5;Q={n:setups(lo,hi)[0] for n,lo,hi in(('1-40 (seen)',0,40),('41-80',40,80),('81-120',80,120))}
age=lambda z:(z[:,0]-f0[z[:,1].astype(int)])/24;ys=[int(np.datetime64(f'{y}-01-01T00','h').astype(int)) for y in range(2022,2027)]+[10**9];T0,T1=min(z[0,0] for z in Q.values()),max(z[-1,0] for z in Q.values());e=0;D=[];m2=[];m3=[];m4=[];wy=0
for n,z in Q.items():
    g=age(z);assert np.isfinite(g).all();a=g<365;b=~a;A={k:acct(z,m) for k,m in(('full rule',np.ones(len(z),bool)),('under 1 year',a),('over 1 year',b))};S={k:(sum(x[2] for x in T),len(T),tt(wk([x[0] for x in T],[x[2] for x in T],T0,T1)),fall(T)) for k,T in A.items()}
    print(f'\n{n}: every setup young {z[a,2].mean():+.3f}R ({a.sum()}), old {z[b,2].mean():+.3f}R ({b.sum()})')
    for k,q in S.items():print(f'   account {k:13s}{q[0]:+5.0f}R {q[1]:5d} tr {q[0]/q[1]:+.3f}R t {q[2]:4.1f} fall {q[3]:3.0f} | by year '+' '.join('%+4.0f'%sum(x[2] for x in A[k] if u<=x[0]<v) for u,v in zip(ys,ys[1:])))
    c=np.array([z[(g>=u)&(g<v),2].mean() for u,v in((0,90),(90,180),(180,365),(365,730),(730,9e9))]);print('   shown only, by age 0-90 | 90-180 | 180-365 days | 1-2 | over 2 years: '+' '.join('%+.3f'%x for x in c))
    # second count, own code
    for k,m in(('full rule',np.ones(len(z),bool)),('under 1 year',a)):
        L={};H=[];s=0;c=0
        for (t,co,r,h,_),kk in zip(z,m):
            if kk and sum(q>t for q in H)<3 and not(co in L and (t-L[co][0]<24 or L[co][1]>t)):L[co]=(t,t+h);H=[q for q in H if q>t]+[t+h];s+=r;c+=1
        assert c==S[k][1] and abs(s-S[k][0])<1e-6
    if 'seen' in n:continue
    m2.append(z[a,2].mean()>z[b,2].mean());m3.append(S['under 1 year'][0]>0);m4.append(S['under 1 year'][0]>=.8*S['full rule'][0] and S['under 1 year'][3]<S['full rule'][3]);wy=wy+wk([x[0] for x in A['under 1 year']],[x[2] for x in A['under 1 year']],T0,T1)
P=np.concatenate([Q['41-80'],Q['81-120']]);a=age(P)<365;b=~a;d=wk(P[a,0],P[a,2]-P[a,2].mean(),T0,T1)/a.sum()-wk(P[b,0],P[b,2]-P[b,2].mean(),T0,T1)/b.sum();df=P[a,2].mean()-P[b,2].mean();t=df/np.sqrt((d**2).sum())
m=[t>=2,all(m2),all(m3) and tt(wy)>=2,all(m4)];print(f'\ncoins 41-120 together: young better by {df:+.3f}R, t {t:.1f}; accounts of the young together t {tt(wy):.1f}\nMARKS',[bool(x) for x in m],'PASS' if all(m) else 'FAILED','| second count equal')
