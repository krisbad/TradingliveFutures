# PLAN27.md (first: node top27.js 0..3)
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
Q={};[Q.__setitem__(n,setups(lo,hi)) for n,lo,hi in(('1-40',0,40),('41-80',40,80),('81-120',80,120))]
z=Q['1-40'][0];cut=np.nanmedian(z[z[:,0]<Y,4]);print(f'cut: place {cut:.3f} among the 40 | setups without the big-trader number:',{k:f'{v[1]} of {len(v[0])}' for k,v in Q.items()})
V=[('1-40, 2022-24 (cut made here)',z[z[:,0]<Y]),('1-40, 2025-26',z[z[:,0]>=Y]),('41-80',Q['41-80'][0]),('81-120',Q['81-120'][0])];D={};m1=[];m3=[]
for n,z in V:
    a,b=z[:,4]<=cut,z[:,4]>cut;lo,hi=z[0,0],z[-1,0];g=[z[k,2].mean() for k in(a,b)];A=[acct(z,k) for k in(np.ones(len(z),bool),a,b)];S=[(sum(x[2] for x in T),len(T),tt(wk([x[0] for x in T],[x[2] for x in T],lo,hi)),fall(T)) for T in A]
    d=wk(z[a,0],z[a,2]-g[0],lo,hi)/a.sum()-wk(z[b,0],z[b,2]-g[1],lo,hi)/b.sum();se=np.sqrt((d**2).sum());print(f'\n{n}: every setup DISAGREE {g[0]:+.3f}R ({a.sum()}), AGREE {g[1]:+.3f}R ({b.sum()}), difference {g[0]-g[1]:+.3f}R t {(g[0]-g[1])/se:.1f}')
    for w,q in zip(('as it is','only DISAGREE','only AGREE'),S):print(f'   account {w:14s}{q[0]:+5.0f}R {q[1]:5d} tr {q[0]/q[1]:+.3f}R t {q[2]:4.1f} fall {q[3]:3.0f}')
    if '2022-24' not in n:m1.append(g[0]>g[1]);m3.append(S[1][2]>S[0][2]);D[n]=(g[0]-g[1],se)
# three groups share the same weeks: errors added up as if fully linked is too strict, as if independent too mild; weekly sums taken together
T0,T1=min(v[1][0,0] for v in V[1:]),max(v[1][-1,0] for v in V[1:]);e=0
for n,z in V[1:]:
    a,b=z[:,4]<=cut,z[:,4]>cut;e=e+wk(z[a,0],z[a,2]-z[a,2].mean(),T0,T1)/a.sum()-wk(z[b,0],z[b,2]-z[b,2].mean(),T0,T1)/b.sum()
t=sum(x[0] for x in D.values())/np.sqrt((e**2).sum());print(f'\nthree groups together: difference {np.mean([x[0] for x in D.values()]):+.3f}R, t {t:.1f}');m=[all(m1),t>=2,sum(m3)>=2];print('MARKS',[bool(x) for x in m],'PASS' if all(m) else 'FAILED')
# second count of the account, own code
for n,z in V:
    for nm,keep in(('as it is',lambda p:True),('only DISAGREE',lambda p:p<=cut)):
        L={};H=[];s=0;k=0
        for t,c,r,h,p in z:
            if keep(p) and sum(e>t for e in H)<3 and not(c in L and (t-L[c][0]<24 or L[c][1]>t)):L[c]=(t,t+h);H=[e for e in H if e>t]+[t+h];s+=r;k+=1
        T=acct(z,[bool(keep(p)) for p in z[:,4]]);assert k==len(T) and abs(s-sum(x[2] for x in T))<1e-6
print('second count: equal')
