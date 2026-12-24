# PLAN28.md (first: node fund28.js 0..3)
import json,numpy as np
M='/tmp/claude-0/s/494995305818/scratchpad/mid/';D=sum((json.load(open(f'{M}f28-{p}.json')) for p in range(4)),[]);D.sort(key=lambda x:(x[0],x[1]));sy=sorted({d[1] for d in D});ix={s:i for i,s in enumerate(sy)}
X=np.array([[d[0],ix[d[1]],*d[2:]] for d in D],float);h=lambda s:int(np.datetime64(s+'T00','h').astype(int));Y0,Y1,Y2=h('2022-01-01'),h('2025-01-01'),h('2026-12-01');t=X[:,0]
u,f=np.unique(t,return_index=True);f=np.r_[f,len(X)]
def acct(m,col,order,cost=1,rg=None,lo=Y0):
    op=[];rest={};T=[];k=np.flatnonzero(m&(t>=lo))
    if not len(k):return T
    for g in np.split(k,np.flatnonzero(np.diff(t[k]))+1):
        now=t[g[0]];op=[e for e in op if e>now]
        for i in g[np.argsort(order[g],kind='stable')]:
            if len(op)>=3:break
            if rest.get(X[i,1],0)>now:continue
            rest[X[i,1]]=now+24
            if rg is not None:q=np.searchsorted(u,now);i=int(rg.integers(f[q],f[q+1]))
            op.append(now+X[i,col+1]);T.append((now,now+X[i,col+1],X[i,col]-(cost-1)*.0014/X[i,3],i))
    return T
def st(T,a,b):
    r=[x for x in T if a<=x[0]<b];w=np.zeros((b-a)//168+1)
    for x in r:w[int((x[0]-a)//168)]+=x[2]
    c=np.cumsum([x[2] for x in sorted(r,key=lambda x:x[1])]);return w.sum(),w.mean()/w.std()*len(w)**.5 if w.std()>0 else 0,len(r),(np.maximum.accumulate(np.r_[0,c])-np.r_[0,c]).max(),w
V=[]
for rn,m,o in(('over +0.1%',X[:,2]>.001,-X[:,2]),('under -0.1%',X[:,2]<-.001,X[:,2]),('under -0.3%',X[:,2]<-.003,X[:,2])):
    print(f'{rn}: {m.sum()} payments of {len(X)}')
    for hi,H in enumerate((1,4,8)):
        for d,dn in enumerate(('buy  ','short')):T=acct(m,4+hi*4+d*2,o);V.append((f'{rn:12s}{dn} {H} h',T,m,4+hi*4+d*2,o,st(T,Y0,Y1)))
V.sort(key=lambda v:-v[5][1]);ys=[h(f'{y}-01-01') for y in range(2022,2027)]+[Y2];print('\nversion               2022-24                      | by year 2022..26 (last two only shown)')
for v in V:a=v[5];print(f'{v[0]:22s}{a[0]:+5.0f}R {a[2]:4d} tr t {a[1]:4.1f} fall {a[3]:3.0f} | '+' '.join('%+4.0f'%st(v[1],p,q)[0] for p,q in zip(ys,ys[1:])))
import os;os.environ['Q']='1';G=np.concatenate([np.fromfile(f'{M}g-{p}.f32',np.float32).reshape(-1,10) for p in range(4)]).astype(float);no=set(open(M+'../notcoin.txt').read().split());s2=json.load(open(M+'syms.json'));G=G[(G[:,0]>=Y0)&~np.array([s in no for s in s2])[G[:,1].astype(int)]];G=G[np.lexsort((G[:,2],G[:,0]))];W=[];op=[];rest={};pl=lambda v:v.argsort(kind='stable').argsort()/(len(v)-1)
for x in np.split(G,np.flatnonzero(np.diff(G[:,0]))+1):
    x=x[:40];x=x[np.isfinite(x[:,8])&np.isfinite(x[:,9])]
    if len(x)<20:continue
    now=x[0,0];op=[e for e in op if e>now]
    for j in sorted(np.flatnonzero((pl(x[:,8])>=.8)&(pl(x[:,9])>=.75)&np.isfinite(x[:,4])),key=lambda j:-x[j,8]):
        if len(op)>=3 or rest.get(x[j,1],0)>now:continue
        rest[x[j,1]]=now+24;op.append(now+x[j,7]);W.append((now,now+x[j,7],x[j,4],0))
c=[v for v in V if v[5][2]>=200 and v[5][0]>0]
if not c:print('\nNO VERSION is plus on 2022-24 with 200 trades: FAILED, 2025-26 not judged')
else:
    v=c[0];p=st(v[1],Y1,Y2);dc=st(acct(v[2],v[3],v[4],2,lo=Y1),Y1,Y2);rg=np.random.default_rng(1);z=np.array([st(acct(v[2],v[3],v[4],1,rg,Y1),Y1,Y2)[0] for _ in range(200)]);l=np.corrcoef(p[4],st(W,Y1,Y2)[4])[0,1]
    print(f'\nPICK {v[0]}: 2025-26 {p[0]:+.0f}R {p[2]} tr t {p[1]:.1f} fall {p[3]:.0f}; double costs {dc[0]:+.0f}R; random coins middle {np.median(z):+.0f}R, beats {100*(z<p[0]).mean():.0f}%; link with Wild {l:.2f}')
    m=[p[0]>0 and p[1]>=1.5,dc[0]>0,(z<p[0]).mean()>=.95,l<.5];print('MARKS',[bool(x) for x in m],'PASS' if all(m) else 'FAILED')
for v in V: # second count of the account
    L=[];last={};s=0;n=0;R={}
    for i in np.flatnonzero(v[2]):R.setdefault(t[i],[]).append((v[4][i],i))
    for q in sorted(R):
        for _,i in sorted(R[q]):
            if sum(e>q for e in L)<3 and q-last.get(X[i,1],-99)>=24:last[X[i,1]]=q;L=[e for e in L if e>q]+[q+X[i,v[3]+1]];s+=X[i,v[3]];n+=1
    assert n==len(v[1]) and abs(s-sum(x[2] for x in v[1]))<1e-6,(v[0],n,len(v[1]))
print('second count: equal, all 18')
