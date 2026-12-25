# PLAN107.md: retest shorts under $30M a day: python3 acc107.py
import json,os,numpy as np
from multiprocessing import Pool
S='/tmp/claude-0/s/494995305818/scratchpad/sm/r/';D8=864e5;W=7*D8;no=set(open(S+'../../notcoin.txt').read().split());ES=list(range(5,48,3));O=[];T0=[]
for e in ES:
    a={}
    for f in [f's-{x}-{e}' for x in('rb','rbm','n3')]+[f'n-{e}a',f'n-{e}b']:
        if os.path.exists(S+f+'.json'):
            z=json.load(open(S+f+'.json'));T0.append((e,z['st']))
            for q in z['out']['LIVE NOW']:
                if q[2] not in no:a[(q[2],q[8])]=q
    O.append(sorted(a.values(),key=lambda q:(q[0],-q[6])))
G=np.array([0 if e<=26 else 1 for e in ES]) # 0 = 2022-24, 1 = 2025-26
def money(q,x):return q[3]-(x*q[9] if q[6]<3e7 else 0) # x = extra cost under $30M
def sim(T,fl,fs,x,drop):
    op=[];seen=set();dr={};out=[]
    for k,q in enumerate(T):
        if q[6]<(fl if q[7] else fs) or drop is not None and drop[k]<.1:continue
        now=q[0]+1;k2=[]
        for o in op:
            if o[0]>now:k2.append(o)
            else:dr[o[0]//D8]=dr.get(o[0]//D8,0)+o[3]
        op=k2;d=now//D8;e,s,r,w=q[1]+1,q[2],money(q,x),q[5]
        if dr.get(d,0)<=-2 or(s,d) in seen or len(op)>=6 or(op and sum(o[2] for o in op)+w>4.8+1e-9) or any(o[1]==s for o in op):continue
        seen.add((s,d));op.append((e,s,w,r));out.append((e,r,q[7],now,q[6]))
    return out
def fall(l):
    c=np.cumsum([0]+[a[1] for a in sorted(l)]);return(np.maximum.accumulate(c)-c).max()
def acct(a):
    fl,fs,x=a;tot=np.zeros((21,15));F=np.zeros((21,2));n=np.zeros((21,2));sm=np.zeros((21,2));smr=np.zeros((21,2));first=None
    for z in range(21):
        rg=np.random.default_rng(100+z);al=[[],[]]
        for i,T in enumerate(O):
            r=sim(T,fl,fs,x,rg.random(len(T)) if z else None);tot[z,i]=sum(a[1] for a in r);al[G[i]]+=r
        F[z]=[fall(a) for a in al];n[z]=[len(a) for a in al];sm[z]=[sum(a[4]<3e7 for a in l) for l in al];smr[z]=[sum(a[1] for a in l if a[4]<3e7) for l in al]
    m=tot.mean(0);return m,F.mean(0),n.mean(0),sm.mean(0),smr.mean(0)
def tw(r,t):
    if len(r)<9:return 0
    w=(np.array(t)//W).astype(int);w-=w.min();r=np.array(r);return r.sum()/np.sqrt((np.bincount(w,r-r.mean())**2).sum())
def grp(k,lo,hi,x):
    s=[]
    for g in(0,1,None):
        l=[(money(q,x),q[0]) for i,o in enumerate(O) if g is None or G[i]==g for q in o if q[7]==k and lo<=q[6]<hi];r=np.array([a[0] for a in l]);s.append((len(r),(r>0).sum(),r.mean() if len(r) else 0,tw(r,[a[1] for a in l]),len({(q[2]) for i,o in enumerate(O) if g is None or G[i]==g for q in o if q[7]==k and lo<=q[6]<hi})))
    return s
if __name__=='__main__':
    p=Pool(4);print('EVERY SETUP (no slots), 2022-24 | 2025-26 | both: trades, won, R a trade after 0.20% (0.14% over $30M), t; then at 0.30%')
    for k,nm in((1,'RETEST'),(0,'SMA20')):
        for lo,hi in((0,5),(5,10),(10,20),(20,30),(5,30),(10,30),(30,1e6)):
            a=grp(k,lo*1e6,hi*1e6,.0006);b=grp(k,lo*1e6,hi*1e6,.0016);print(f"{nm:7s}{'$%g-%gM'%(lo,hi) if hi<1e6 else 'over $30M':11s}",' | '.join(f'{n:5d} {100*w/max(n,1):2.0f}% {m:+.3f} t {t:4.1f}' for n,w,m,t,_ in a),f'  coins {a[2][4]}  0.30%: {b[0][2]:+.3f} | {b[1][2]:+.3f}' if hi<1e6 else '')
    V={'live, all over $30M':(3e7,3e7,.0006),'retests over $20M':(2e7,3e7,.0006),'retests over $10M':(1e7,3e7,.0006),'retests over $5M':(5e6,3e7,.0006),'no retests':(1e18,3e7,.0006),'everything over $10M':(1e7,1e7,.0006),'over $20M at 0.30%':(2e7,3e7,.0016),'over $10M at 0.30%':(1e7,3e7,.0016),'over $5M at 0.30%':(5e6,3e7,.0016)}
    R=dict(zip(V,p.map(acct,V.values(),chunksize=1)));L=R['live, all over $30M'];sh=lambda a:' | '.join(f'{a[0][G==g].sum():+4.0f}R fall {a[1][g]:3.0f} {a[2][g]:4.0f}tr (small {a[3][g]:4.0f}, {a[4][g]:+4.0f}R)' for g in(0,1))
    print('\nONE ACCOUNT, 4.8 / 6, day stop -2R, average of 21 runs, 2022-24 | 2025-26; better in how many of 15 stretches')
    for n,a in R.items():print(f'{n:23s}',sh(a),f'  {(a[0]>L[0]+1e-9).sum()}/15')
    fl={'retests over $20M':20,'retests over $10M':10,'retests over $5M':5};pk=max(fl,key=lambda n:R[n][0][G==0].sum());a=grp(1,fl[pk]*1e6,3e7,.0006);b=grp(1,fl[pk]*1e6,3e7,.0016);A=R[pk]
    m=[a[0][2]>0 and a[1][2]>0,a[2][3]>=2,b[2][2]>0,all(A[0][G==g].sum()>L[0][G==g].sum() for g in(0,1)) and all(A[1][g]<=L[1][g]+3 for g in(0,1))];print('\nPICK on 2022-24:',pk,'| marks',[bool(x) for x in m],'PASS' if all(m) else 'FAILED')
