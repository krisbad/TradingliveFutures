import re,bisect,numpy as np
from multiprocessing import Pool
from lim import *
B='/tmp/claude-0/s/494995305818/scratchpad/flt2/'
def syms(d,e):
    s=open(f'{B}{d}-{e}/bt-cache/15m-80d-top40.json').read(6000);return set(re.findall(r'"(\w+)"',re.search(r'"syms":\[(.*?)\]',s)[1]))
NC={k:len(set().union(*[syms(d,k[1] if k[0]<2 else k[1]+100) for d in(('n1','n2') if k[0]==2 else ('rb','rbm','n3'))])) for k in ks}
HS=(1,2,4,8);SH=(.05,.1,.15,.2);Q=900000
# wave per 15m step: share of coins with a setup in the last H hours
WV={}
for k in ks:
    T=A[k];t0=T[0][0];n=int((T[-1][0]-t0)//Q)+1;ev={}
    for t in T:ev.setdefault(int((t[0]-t0)//Q),set()).add(t[2])
    for H in HS:
        m=H*4;last={};v=np.zeros(n)
        cnt={};win=[]
        for i in range(n):
            for s in ev.get(i,()):cnt[s]=cnt.get(s,0)+1
            for s in ev.get(i-m,()):
                cnt[s]-=1
                if not cnt[s]:del cnt[s]
            v[i]=len(cnt)
        WV[k,H]=v/NC[k]
def wv(k,H,sh=0):
    v=np.roll(WV[k,H],sh) if sh else WV[k,H];t0=A[k][0][0];return [v[int((t[0]-t0)//Q)] for t in A[k]]
def ev_(keep):
    out=[]
    for k in ks:
        K,_=sim([t for t,u in zip(A[k],keep[k]) if u],4.8,6);w=np.zeros(12);a=A[k][0][0]
        for q in K:w[min(11,int((q[0]-a)//W))]+=q[1]
        out.append((K,w))
    return out
G=[k[0] for k in ks]
def tt(o,g):
    v=np.concatenate([x[1] for x,q in zip(o,G) if q==g]);return v.mean()/(v.std() or 1)*v.size**.5
def cell(o,g):
    K=[q for x,z in zip(o,G) if z==g for q in x[0]];return f"{sum(q[1] for q in K):+5.0f}R {len(K):4d}tr {np.mean([q[1] for q in K]) if K else 0:+.3f} f{fall(K) if K else 0:3.0f} t{tt(o,g):4.1f}"
def one(a):
    H,s=a;return a,ev_({k:np.array(wv(k,H))>=s for k in ks})
def rnd(seed):
    rg=np.random.default_rng(seed);sh={k:int(rg.integers(96*3,len(WV[k,1])-96*3)) for k in ks};r=[]
    for H in HS:
        for s in SH:
            o=ev_({k:np.array(wv(k,H,sh[k]))>=s for k in ks});r.append([tt(o,g) for g in(0,1,2)]+[sum(len(x[0]) for x,q in zip(o,G) if q==0)])
    return r
if __name__=='__main__':
    print('coins per stretch',[NC[k] for k in ks])
    print('\nEVERY SETUP by wave (share of coins in the last H hours): trades avgR per period')
    for H in HS:
        x=np.concatenate([wv(k,H) for k in ks]);r=np.array([t[3] for k in ks for t in A[k]]);g=np.array([k[0] for k in ks for t in A[k]])
        for a,b in((0,.05),(.05,.1),(.1,.15),(.15,.2),(.2,.3),(.3,1.1)):
            m=(x>=a)&(x<b);print(f'{H}h {100*a:3.0f}-{100*min(b,1):.0f}%',' | '.join(f'{(m&(g==q)).sum():5d} {r[m&(g==q)].mean() if (m&(g==q)).any() else 0:+.3f}' for q in(0,1,2)))
    base=ev_({k:np.ones(len(A[k])) for k in ks});print('\nACCOUNT, live limits: 2023-24 | 2025-26 | 2022');print('LIVE'.ljust(12),' | '.join(cell(base,g) for g in(0,1,2)))
    with Pool(4) as p:
        J=p.map(one,[(H,s) for H in HS for s in SH]);R=np.array(p.map(rnd,range(200),chunksize=5))
    bt=[tt(base,g) for g in(0,1,2)];best=None
    for i,(a,o) in enumerate(J):
        T=[tt(o,g) for g in(0,1,2)];n=sum(len(x[0]) for x,q in zip(o,G) if q==0);b=[100*(R[:,i,g]<T[g]).mean() for g in(0,1,2)]
        print(f'{a[0]}h >={100*a[1]:.0f}%'.ljust(12),' | '.join(cell(o,g) for g in(0,1,2)),'| beats random waves %d %d %d%%'%tuple(b))
        if n>=300 and(best is None or T[0]>best[1][0]):best=(a,T,i,o)
    a,T,i,o=best;mx=np.where(R[:,:,3]>=300,R[:,:,0],-9).max(1)
    print('\nPICK',a,'t',np.round(T,2),'live t',np.round(bt,2),'| best of 16 beats best of 16 random: %.0f%%'%(100*(mx<T[0]).mean()));s=np.array([x[1].sum() for x in o]);z=np.array([x[1].sum() for x in base]);print('stretches better',(s>z).sum(),'/18  total',round(s.sum()),'live',round(z.sum()))
