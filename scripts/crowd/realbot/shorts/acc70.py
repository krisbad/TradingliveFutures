# PLAN70.md: python3 acc70.py (uses the saved setups of round 68)
import json,os,sys,numpy as np
S='/tmp/claude-0/s/494995305818/scratchpad/';D8=864e5;W=7*D8;no=set(open(S+'notcoin.txt').read().split())
ES=sorted({int(f[:-5].split('-')[2]) for f in os.listdir(S+'e68') if f.startswith('s-')});P=json.load(open(S+'fr/plan.json'))
ks=[]
for d in(('n1','n2'),('rb','rbm','n3')):
    for e in ES:
        fs=[f'{S}e68/s-{x}-{e}.json' for x in d if os.path.exists(f'{S}e68/s-{x}-{e}.json')]
        if fs:ks.append((0 if d[0]=='n1' or e<=26 else 1,fs)) # 0 = 2022-24, 1 = 2025-26, 2 = fresh 2020-22
for i in range(len(P)):ks.append((2,[f for f in(f'{S}e68/f-f{i}{h}.json' for h in'ab') if os.path.exists(f)]))
O=[];R=[];G=np.array([k[0] for k in ks])
for n,(g,fs) in enumerate(ks):
    o={};a={}
    for f in fs:
        z=json.load(open(f))
        for v,l in z['out'].items():o.setdefault(v,{}).update({(q[2],q[8]):q for q in l if q[2] not in no and q[6]>=3e7})
        for q in z['every']:
            if q[0] not in no:a[(q[0],q[1])]=q
    O.append({v:sorted(x.values(),key=lambda q:(q[0],-q[6])) for v,x in o.items()})
    for q in a.values():R.append((g,q[1],n,q[2],q[3],q[4],q[0],q[1]+q[6]*9e5))
g=np.array([r[0] for r in R]);t=np.array([r[1] for r in R]);m=np.array([r[3] for r in R]);F=np.array([r[4] for r in R],float);E=np.array([[np.nan if x is None else x for x in r[5]] for r in R],float);wk=(t//W).astype(int)
print('retest setups 2022-24 | 2025-26 | 2020-22:',*[(g==k).sum() for k in(0,1,2)],' average',*['%+.3f'%m[g==k].mean() for k in(0,1,2)])
def tdiff(k,s): # kept minus dropped, clustered by week
    k=k[s];x=m[s];w=wk[s];a,b=x[k].mean(),x[~k].mean();u=np.where(k,(x-a)/k.sum(),-(x-b)/(~k).sum());return a-b,(a-b)/np.sqrt((np.bincount(w-w.min(),u)**2).sum())
def tm(y,s):
    y=y[s];w=wk[s];ok=np.isfinite(y);y=y[ok];w=w[ok];return y.mean(),y.mean()*len(y)/np.sqrt((np.bincount(w-w.min(),y-y.mean())**2).sum())
st=np.array([r[2] for r in R]);co=np.array([r[6] for r in R]);en=np.array([r[7] for r in R]);H=np.full((len(R),5),np.nan)
import bisect
for n in np.unique(st):
    ix=np.flatnonzero(st==n);by=ix[np.argsort(en[ix],kind='stable')];e=en[by];cs=np.r_[0,np.cumsum(m[by])];own={};sg={}
    for i in by:own.setdefault(co[i],([],[]));own[co[i]][0].append(en[i]);own[co[i]][1].append(m[i])
    for i in ix:sg.setdefault(co[i],[]).append(t[i])
    for v in sg.values():v.sort()
    for i in ix:
        b=np.searchsorted(e,t[i],'right')
        for c_,(d,q) in enumerate(((1,10),(3,30),(7,50))):
            a=np.searchsorted(e,t[i]-d*D8,'right')
            if b-a>=q:H[i,1+c_]=(cs[b]-cs[a])/(b-a)
        o=own[co[i]];k=bisect.bisect_right(o[0],t[i])-1
        if k>=0 and o[0][k]>t[i]-7*D8:H[i,0]=o[1][k]
        l=sg[co[i]];H[i,4]=1 if bisect.bisect_left(l,t[i])-bisect.bisect_left(l,t[i]-D8)==0 else -1
rg=np.random.default_rng(1);ok=0
for i in rg.choice(len(R),2000,replace=False):
    s_=np.flatnonzero(st==st[i]);f_=s_[en[s_]<=t[i]];w=[]
    for d,q in((1,10),(3,30),(7,50)):
        x=f_[en[f_]>t[i]-d*D8];w.append(m[x].mean() if len(x)>=q else np.nan)
    x=f_[(co[f_]==co[i])&(en[f_]>t[i]-7*D8)];u=set(m[x[en[x]==en[x].max()]]) if len(x) else {np.nan};l=((co[s_]==co[i])&(t[s_]<t[i])&(t[s_]>=t[i]-D8)).sum()
    ok+=np.allclose(w,H[i,1:4],equal_nan=True,atol=1e-6) and(H[i,0] in u or(np.isnan(H[i,0]) and not len(x))) and(H[i,4]>0)==(l==0)
print('clues again by plain loops:',ok,'of 2000 equal; known',np.isfinite(H).mean(0).round(2))
N=[('own last retest won','own last retest lost'),('market 24 h good','market 24 h bad'),('market 3 days good','market 3 days bad'),('market 7 days good','market 7 days bad'),('first in 24 h','later one in 24 h')];K={}
for i,(a,b) in enumerate(N):u=np.isnan(H[:,i]);K[a]=u|(H[:,i]>0);K[b]=u|(H[:,i]<=0)
z=g==0;c=g>0;print('\nversion: kept share, R kept - dropped, t | 2022-24 | 2025-26 | 2020-22 | both checks');res={}
for n,k in K.items():
    if k[z].mean()<.02:continue
    r=[tdiff(k,g==j) if 0<k[g==j].sum()<(g==j).sum() else(np.nan,0) for j in(0,1,2)]+[tdiff(k,c)];res[n]=r;print(f'{n:30s}{100*k[z].mean():3.0f}% '+' | '.join(f'{m[(g==j)&k].mean():+.3f} ({a:+.3f}, t {b:4.1f})' for j,(a,b) in enumerate(r[:3]))+f' | {r[3][0]:+.3f}, t {r[3][1]:.1f}')
pA=max((n for n in res if K[n][z].mean()>=.25),key=lambda n:res[n][0][1])
key={(r[6],r[1]):i for i,r in enumerate(R)}
def sim(T,ok=None,dr0=None):
    op=[];seen=set();dr={};out=[]
    for k,q in enumerate(T):
        if(ok is not None and not ok[k]) or(dr0 is not None and dr0[k]<.1):continue
        now=q[0]+1;op2=[]
        for x in op:
            if x[0]>now:op2.append(x)
            else:dr[x[0]//D8]=dr.get(x[0]//D8,0)+x[3]
        op=op2;d=now//D8;e,s,r,w=q[1]+1,q[2],q[3],q[5]
        if dr.get(d,0)<=-2 or(s,d) in seen or len(op)>=6 or(op and sum(x[2] for x in op)+w>4.8+1e-9) or any(x[1]==s for x in op):continue
        seen.add((s,d));op.append((e,s,w,r));out.append((e,r,q[7],now,s))
    return out
def fall(l):
    c=np.cumsum([0]+[x[1] for x in sorted(l)]);return(np.maximum.accumulate(c)-c).max()
def acct(v,keep=None,Z=11,seed=100):
    tot=np.zeros((Z,len(O)));fl=np.zeros((Z,3))
    for z in range(Z):
        rg=np.random.default_rng(seed+z);al=[[],[],[]]
        for i,o in enumerate(O):
            T=o[v];ok=None if keep is None else[not q[7] or(keep[key[(q[2],q[8])]] if(q[2],q[8]) in key else False) for q in T];r=sim(T,ok,rg.random(len(T)) if z else None);tot[z,i]=sum(x[1] for x in r);al[G[i]]+=r
        fl[z]=[fall(a) for a in al]
    m=tot.mean(0);return[m[G==j].sum() for j in(0,1,2)],fl.mean(0),m
L=acct('LIVE NOW');sh=lambda a:' | '.join(f'{x:+4.0f}R fall {y:3.0f}' for x,y in zip(a[0],a[1]));print('\nACCOUNT 2022-24 | 2025-26 | 2020-22 (average of 11 runs)\nlive now               ',sh(L))
for nm,kp in(('no retests',np.zeros(len(R),bool)),):print(nm.ljust(23),sh(acct('LIVE NOW',kp)))
for n in K:print('  '+n.ljust(21),sh(acct('LIVE NOW',K[n],5)))
for nm,a,r in((pA,acct('LIVE NOW',K[pA]),res[pA]),):
    k=[r[1][0]>0 and r[2][0]>0,r[3][1]>=2,a[0][1]>L[0][1] and a[0][2]>L[0][2],a[1][1]<=L[1][1] and a[1][2]<=L[1][2]]
    if nm==pA:
        rg=np.random.default_rng(3);q=[]
        for _ in range(200):x=acct('LIVE NOW',rg.random(len(R))<K[pA][c].mean(),1);q.append(x[0][1]+x[0][2])
        x=acct('LIVE NOW',K[pA],1);b=100*np.mean(np.array(q)<x[0][1]+x[0][2]);k.append(b>=95);print(f'random skips: beats {b:.0f}%')
    print('PICK '+nm.ljust(18),sh(a),'| marks',[bool(x) for x in k],'PASS' if all(k) else 'FAILED')
