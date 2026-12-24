# PLAN68.md: python3 acc68.py (after sim68.js for all sets and sim68f.js for the fresh ones)
import json,os,sys,numpy as np
S='/tmp/claude-0/s/494995305818/scratchpad/';D8=864e5;W=7*D8;no=set(open(S+'notcoin.txt').read().split())
ES=sorted({int(f[:-5].split('-')[2]) for f in os.listdir(S+'e68') if f.startswith('s-')});P=json.load(open(S+'fr/plan.json'))
ks=[]
for d in(('n1','n2'),('rb','rbm','n3')):
    for e in ES:
        fs=[f'{S}e68/s-{x}-{e}.json' for x in d if os.path.exists(f'{S}e68/s-{x}-{e}.json')]
        if fs:ks.append((0 if d[0]=='n1' or e<=26 else 1,fs)) # 0 = 2022-24, 1 = 2025-26, 2 = fresh 2020-22
for i in range(len(P)):ks.append((2,[f for f in(f'{S}e68/f-f{i}{h}.json' for h in'ab') if os.path.exists(f)]))
B={int(k):v for k,v in json.load(open(S+'e68/btcd.json')).items()}
def trend(t):
    d=int((t+1)//D8)-1;return[B[d]/np.mean([B[d-i] for i in range(50)])-1,B[d]/np.mean([B[d-i] for i in range(200)])-1 if d-199 in B else np.nan,B[d]/B[d-30]-1]
O=[];R=[];G=np.array([k[0] for k in ks])
for n,(g,fs) in enumerate(ks):
    o={};a={}
    for f in fs:
        z=json.load(open(f))
        for v,l in z['out'].items():o.setdefault(v,{}).update({(q[2],q[8]):q for q in l if q[2] not in no and q[6]>=3e7})
        for q in z['every']:
            if q[0] not in no:a[(q[0],q[1])]=q
    O.append({v:sorted(x.values(),key=lambda q:(q[0],-q[6])) for v,x in o.items()})
    for q in a.values():R.append((g,q[1],n,q[2],q[3]+trend(q[1]),q[4],q[0]))
g=np.array([r[0] for r in R]);t=np.array([r[1] for r in R]);m=np.array([r[3] for r in R]);F=np.array([r[4] for r in R],float);E=np.array([[np.nan if x is None else x for x in r[5]] for r in R],float);wk=(t//W).astype(int)
print('retest setups 2022-24 | 2025-26 | 2020-22:',*[(g==k).sum() for k in(0,1,2)],' average',*['%+.3f'%m[g==k].mean() for k in(0,1,2)])
def tdiff(k,s): # kept minus dropped, clustered by week
    k=k[s];x=m[s];w=wk[s];a,b=x[k].mean(),x[~k].mean();u=np.where(k,(x-a)/k.sum(),-(x-b)/(~k).sum());return a-b,(a-b)/np.sqrt((np.bincount(w-w.min(),u)**2).sum())
def tm(y,s):
    y=y[s];w=wk[s];ok=np.isfinite(y);y=y[ok];w=w[ok];return y.mean(),y.mean()*len(y)/np.sqrt((np.bincount(w-w.min(),y-y.mean())**2).sum())
N=['fall under the level','volume of the break','volume of the retest','candles between','upper wick','close under the level','poke over the level','BTC over 50-day','BTC over 200-day','BTC over 30 days ago'];cut=[np.median(F[g==0,i]) if i<7 else 0 for i in range(10)];K={}
for i,n in enumerate(N):
    ok=np.isfinite(F[:,i]);K['more '+n]=ok&(F[:,i]>cut[i]);K['less '+n]=ok&(F[:,i]<=cut[i])
z=g==0;c=g>0;print('\nversion: kept share, R kept - dropped, t | 2022-24 | 2025-26 | 2020-22 | both checks');res={}
for n,k in K.items():
    if k[z].mean()<.02:continue
    r=[tdiff(k,g==j) if 0<k[g==j].sum()<(g==j).sum() else(np.nan,0) for j in(0,1,2)]+[tdiff(k,c)];res[n]=r;print(f'{n:30s}{100*k[z].mean():3.0f}% '+' | '.join(f'{m[(g==j)&k].mean():+.3f} ({a:+.3f}, t {b:4.1f})' for j,(a,b) in enumerate(r[:3]))+f' | {r[3][0]:+.3f}, t {r[3][1]:.1f}')
EN=['limit 0.25','limit 0.5','limit 0.5 else market'];print('entry: R per signal, change against now, t')
re={}
for i,n in enumerate(EN):r=[tm(E[:,i]-m,s) for s in(g==0,g==1,g==2,c)];re[n]=r;print(f'{n:30s}',' | '.join(f'{a:+.3f}, t {b:4.1f}' for a,b in r),f'  filled {100*np.mean(E[:,i]!=0):.0f}%')
pA=max((n for n in res if K[n][z].mean()>=.25),key=lambda n:res[n][0][1]);pC=max(re,key=lambda n:re[n][0][1])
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
for nm,a,r in((pA,acct('LIVE NOW',K[pA]),res[pA]),(pC,acct(pC),re[pC])):
    k=[r[1][0]>0 and r[2][0]>0,r[3][1]>=2,a[0][1]>L[0][1] and a[0][2]>L[0][2],a[1][1]<=L[1][1] and a[1][2]<=L[1][2]]
    if nm==pA:
        rg=np.random.default_rng(3);q=[]
        for _ in range(200):x=acct('LIVE NOW',rg.random(len(R))<K[pA][c].mean(),1);q.append(x[0][1]+x[0][2])
        x=acct('LIVE NOW',K[pA],1);b=100*np.mean(np.array(q)<x[0][1]+x[0][2]);k.append(b>=95);print(f'random skips: beats {b:.0f}%')
    print('PICK '+nm.ljust(18),sh(a),'| marks',[bool(x) for x in k],'PASS' if all(k) else 'FAILED')
# the owner's question: the last 300 retest shorts, in trades
def plain(l,n):
    l=sorted(l,key=lambda x:x[3])[-n:];r=np.array([x[1] for x in l]);u=lambda x:np.datetime64(int(x),'ms').astype('datetime64[D]');lo=x=0
    for y in[a[1] for a in sorted(l)]:
        x=x+1 if y<-.02 else 0;lo=max(lo,x)
    return f'{len(r)} trades {u(l[0][3])} to {u(l[-1][3])}: {(r>.02).sum()} won (average {r[r>.02].mean():+.2f}), {(r<-.02).sum()} lost (average {r[r<-.02].mean():+.2f}), {(abs(r)<=.02).sum()} about even, total {r.sum():+.1f}, longest losing run {lo}'
A=[x for i,o in enumerate(O) if G[i]==1 for x in sim(o['LIVE NOW'])];Rr=[x for x in A if x[2]]
print('\nTAKEN BY THE ACCOUNT, retest shorts, 1 = the money at risk');[print('last',n,':',plain(Rr,n)) for n in(100,300,600)];q=sorted(Rr,key=lambda x:x[3]);print('blocks of 300, oldest first:',' '.join('%+.0f'%sum(x[1] for x in q[max(0,len(q)-300*(k+1)):len(q)-300*k]) for k in range(len(q)//300,-1,-1)));print('all shorts, last 300:',plain(A,300))
