import json,sys,numpy as np;from multiprocessing import Pool
from lim import fall,D8,W,ES
S='/tmp/claude-0/s/494995305818/scratchpad/flt/'
ks=[(0 if e<=26 else 1,e,('rb','rbm','n3')) for e in ES]+[(2,e,('n1','n2')) for e in(5,8,11)];G=[k[0] for k in ks]
D=[]
for g,e,ds in ks:
    o={};a={}
    for d in ds:
        z=json.load(open(f'{S}s6-{d}-{e}.json'))
        for n,l in z['out'].items():o.setdefault(n,{}).update({(q[2],q[0]):q for q in l})
        for n,l in z['all'].items():a.setdefault(n,{}).update({q[0]:q[1:] for q in l})
    D.append(({n:sorted(x.values(),key=lambda q:(q[0],-q[6])) for n,x in o.items()},a))
NM=list(D[0][0])
def sim(T,c,drop=None): # c = 3 money, 4 as the replay counts it
    op=[];seen=set();K=[];dr={}
    for i,q in enumerate(T):
        if q[6]<3e7 or(drop is not None and drop[i]<.1):continue
        t,e,s,r,w=q[0],q[1],q[2],q[c],q[5];n=[]
        for o in op:
            if o[0]>t:n.append(o)
            else:dr[o[0]//D8]=dr.get(o[0]//D8,0)+o[3]
        op=n;d=t//D8
        if dr.get(d,0)<=-2 or(s,d) in seen or len(op)>=6 or(op and sum(o[2] for o in op)+w>4.8+1e-9) or any(o[1]==s for o in op):continue
        seen.add((s,d));op.append((e,s,w,r));K.append((e,r))
    return K
def job(a):
    n,c=a;WK=np.zeros((18,21,12));N=np.zeros((18,21));F=np.zeros((18,21))
    for z in range(21):
        rg=np.random.default_rng(100+z)
        for i in range(18):
            T=D[i][0][n];K=sim(T,c,None if z==0 else rg.random(len(T)));t0=min(q[0] for q in D[i][0]['live'])
            for q in K:WK[i,z,min(11,max(0,int((q[0]-t0)//W)))]+=q[1]
            N[i,z]=len(K);F[i,z]=fall(K) if K else 0
    return WK,N,F
if __name__=='__main__':
    J=[(n,3) for n in NM]+[('live',4),('ALL no CRT move',4)]
    with Pool(4) as p:X=dict(zip(J,p.map(job,J,chunksize=1)))
    g=np.array(G);tt=lambda w:w.mean((0,2)).mean()/w.std((0,2)).mean()*(w.shape[0]*12)**.5
    b=X[('live',3)][0];sp=lambda w:w.sum((0,2)).mean()/w.std((0,2)).mean()*b.std((0,2)).mean()
    kk=np.concatenate([[q[8] for q in d[0]['live'] if q[6]>=3e7] for d in D]);print(f'full stop costs more than 1R in {100*(kk>1.001).mean():.0f}% of shorts, on average there {kk[kk>1.001].mean():.2f}R, all {kk.mean():.2f}R')
    for k in(0,1):
        l=[q for d in D for q in d[0]['live'] if q[6]>=3e7 and q[7]==k];print(['SMA','RETEST'][k],len(l),'every setup: replay R %+.3f, real money %+.3f'%(np.mean([q[4] for q in l]),np.mean([q[3] for q in l])))
    print('\nACCOUNT 2023-24 | 2025-26 | 2022 | total, t each, worst fall, equal-spread total, stretches better; SAME RETEST SETUPS: gain a trade 23-24 | 25-26 | 22, t of the last two, hours')
    for n,c in J:
        w,N,F=X[(n,c)];s=w.sum(2).mean(1);o=[s[g==q].sum() for q in(0,1,2)];T=[tt(w[g==q]) for q in(0,1,2)];sm='';
        if c==3 and n!='live':
            v=[];wk=[];hh=[]
            for i,d in enumerate(D):
                A,B=d[1]['live'],d[1][n];
                if n[:3]=='ALL':A=d[1]['ALL live'] if 'ALL live' in d[1] else None
                if A is None:continue
                for k in A:
                    if k in B:v.append((g[i],B[k][0]-A[k][0]));wk.append((i,int(k[:13])//int(D8)));hh.append(B[k][1]/4)
            if v:
                v=np.array(v);dd={}
                for (q,x),y in zip(v,wk):
                    if q>0:dd.setdefault(y,[]).append(x)
                z=np.array([sum(x) for x in dd.values()]);sm='%+.3f %+.3f %+.3f t%.1f %.0fh'%(*[v[v[:,0]==q,1].mean() for q in(0,1,2)],z.sum()/np.sqrt((z**2).sum()),np.mean(hh))
        print(f"{(n+(' [as replay]' if c==4 else '')).ljust(26)} {o[0]:+5.0f} {o[1]:+5.0f} {o[2]:+5.0f} = {sum(o):+5.0f}R {N.sum(0).mean():5.0f}tr t {T[0]:4.1f} {T[1]:4.1f} {T[2]:4.1f} fall {F.max(0).mean():3.0f} same-spread {sp(w):+5.0f} better {(s>b.sum(2).mean(1)).sum():2d}/18 | {sm}")
