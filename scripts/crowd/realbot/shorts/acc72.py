# PLAN72.md: python3 acc72.py (after flow72.js; uses the saved setups of round 68)
import json,os,sys,numpy as np
S='/tmp/claude-0/s/494995305818/scratchpad/';D8=864e5;W=7*D8;no=set(open(S+'notcoin.txt').read().split())
ES=sorted({int(f[:-5].split('-')[2]) for f in os.listdir(S+'e68') if f.startswith('s-')});P=json.load(open(S+'fr/plan.json'))
ks=[]
for d in(('n1','n2'),('rb','rbm','n3')):
    for e in ES:
        fs=[f'{S}e68/s-{x}-{e}.json' for x in d if os.path.exists(f'{S}e68/s-{x}-{e}.json')]
        if fs:ks.append((0 if d[0]=='n1' or e<=26 else 1,fs)) # 0 = 2022-24, 1 = 2025-26, 2 = fresh 2020-22
for i in range(0):ks.append((2,[f for f in(f'{S}e68/f-f{i}{h}.json' for h in'ab') if os.path.exists(f)]))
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
print('retest setups 2022-24 | 2025-26:',*[(g==k).sum() for k in(0,1)],' average',*['%+.3f'%m[g==k].mean() for k in(0,1)])
def tdiff(k,s): # kept minus dropped, clustered by week
    k=k[s];x=m[s];w=wk[s];a,b=x[k].mean(),x[~k].mean();u=np.where(k,(x-a)/k.sum(),-(x-b)/(~k).sum());return a-b,(a-b)/np.sqrt((np.bincount(w-w.min(),u)**2).sum())
def tm(y,s):
    y=y[s];w=wk[s];ok=np.isfinite(y);y=y[ok];w=w[ok];return y.mean(),y.mean()*len(y)/np.sqrt((np.bincount(w-w.min(),y-y.mean())**2).sum())
C=json.load(open(S+'e72/c.json'));H=np.array([[np.nan if v is None else v for v in C.get(f'{r[6]}|{int(r[1])}',[None]*6)] for r in R],float);co=np.array([r[6] for r in R])
import struct,datetime
U=json.load(open(S+'mid/m15/uni.json'));Ms=U['M'];rg=np.random.default_rng(1);ok=0;ns=0;cache={}
def raw(s,ms): # one candle: open time -> 11 numbers
    k=max(i for i,x in enumerate(Ms) if x<=ms);f=f'{S}mid/m15/{s}-{k}.bin'
    if f not in cache:cache[f]=np.fromfile(f,np.float32).reshape(-1,11) if os.path.exists(f) else None
    a=cache[f];p=int((ms-Ms[k])//900000);return a[p].astype(float) if a is not None and p<len(a) else None
J={(r[6],r[1]):int(r[4][3]) for r in R}
for i in rg.choice(np.flatnonzero(np.isfinite(H).all(1)),1000,replace=False):
    s_,t_=R[i][6],int(R[i][1]);o_=t_+1-900000;n_=J[(s_,R[i][1])];x=[raw(s_,o_-900000*k) for k in range(n_+97)] # x[0] = r, x[n_] = b
    if any(v is None or v[3]<=0 for v in x):continue
    ns+=1;sm=lambda c_,a,b:sum(v[c_] for v in x[a:b]);ba=sm(5,n_+1,n_+97)/sm(4,n_+1,n_+97)
    w=[x[1][10]/x[n_+1][10]-1,sm(5,0,n_)/sm(4,0,n_)-ba,x[n_][5]/x[n_][4]-ba,x[1][9]-x[n_+1][9],x[1][8]-x[n_+1][8],np.log(x[0][4]/x[0][6])-np.log(sm(4,n_+1,n_+97)/sm(6,n_+1,n_+97))]
    ok+=np.allclose(w,H[i],atol=2e-6)
print('clues again from the raw files:',ok,'of',ns,'equal; known',np.isfinite(H).mean(0).round(2))
N=[('open interest grew more','open interest grew less'),('more buying on the way back','less buying on the way back'),('more buying on the break','less buying on the break'),('crowd added longs','crowd cut longs'),('top traders added longs','top traders cut longs'),('large orders on the retest','small orders on the retest')];H=H-np.nanmedian(H[g==0],0)
K={}
for i,(a,b) in enumerate(N):u=np.isnan(H[:,i]);K[a]=u|(H[:,i]>0);K[b]=u|(H[:,i]<=0)
z=g==0;c=g>0;print('\nversion: kept share, R kept - dropped, t | 2022-24 | 2025-26');res={}
for n,k in K.items():
    if k[z].mean()<.02:continue
    r=[tdiff(k,g==j) if 0<k[g==j].sum()<(g==j).sum() else(np.nan,0) for j in(0,1)];res[n]=r;print(f'{n:30s}{100*k[z].mean():3.0f}% '+' | '.join(f'{m[(g==j)&k].mean():+.3f} ({a:+.3f}, t {b:4.1f})' for j,(a,b) in enumerate(r[:3])))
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
    tot=np.zeros((Z,len(O)));fl=np.zeros((Z,2))
    for z in range(Z):
        rg=np.random.default_rng(seed+z);al=[[],[]]
        for i,o in enumerate(O):
            T=o[v];ok=None if keep is None else[not q[7] or(keep[key[(q[2],q[8])]] if(q[2],q[8]) in key else False) for q in T];r=sim(T,ok,rg.random(len(T)) if z else None);tot[z,i]=sum(x[1] for x in r);al[G[i]]+=r
        fl[z]=[fall(a) for a in al]
    m=tot.mean(0);return[m[G==j].sum() for j in(0,1)],fl.mean(0),m
L=acct('LIVE NOW');sh=lambda a:' | '.join(f'{x:+4.0f}R fall {y:3.0f}' for x,y in zip(a[0],a[1]));print('\nACCOUNT 2022-24 | 2025-26 (average of 11 runs)\nlive now               ',sh(L))
for nm,kp in(('no retests',np.zeros(len(R),bool)),):print(nm.ljust(23),sh(acct('LIVE NOW',kp)))
for n in K:print('  '+n.ljust(21),sh(acct('LIVE NOW',K[n],5)))
r=res[pA];k=K[pA];a=acct('LIVE NOW',k);hv=np.array([sorted(set(co)).index(x)%2 for x in co]);hh=[tdiff(k,(g==1)&(hv==q))[0] for q in(0,1)]
rg=np.random.default_rng(3);q=[acct('LIVE NOW',rg.random(len(R))<k[c].mean(),1)[0][1] for _ in range(200)];b=100*np.mean(np.array(q)<acct('LIVE NOW',k,1)[0][1])
mk=[r[1][0]>0 and r[1][1]>=2,min(hh)>0,a[0][1]>L[0][1] and a[1][1]<=L[1][1],b>=95];print('PICK',pA,sh(a),'| halves of the coins %+.3f %+.3f | beats %.0f%% of random skips | marks'%(*hh,b),[bool(x) for x in mk],'PASS' if all(mk) else 'FAILED')
