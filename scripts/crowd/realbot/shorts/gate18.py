# round 18: PLAN18.md
import sys,json,numpy as np;from multiprocessing import Pool
import two11
from two11 import D,G,T0,D8,W,tt,fall,syms
import clean;clean.drop();no=clean.no
X=np.concatenate([np.fromfile(f'g-{p}.f32',np.float32).reshape(-1,10) for p in range(4)]);bad=np.array([s in no for s in syms]);X=X[~bad[X[:,1].astype(int)]&(X[:,2]<120)&np.isfinite(X[:,8])&np.isfinite(X[:,9])];CL={}
o=np.lexsort((X[:,1],X[:,0]));X=X[o];u,st,n=np.unique(X[:,0],return_index=True,return_counts=True)
for a,s,k in zip(u,st,n):
    if k<20:continue
    x=X[s:s+k];rk=lambda y:y.argsort(kind='stable').argsort()/(k-1)
    CL[int(a)]={syms[int(j)]:(c,v) for j,c,v in zip(x[:,1],rk(x[:,8]),rk(x[:,9]))}
def clue(q):return CL.get(int((q[0]+1)//144e5*4),{}).get(q[2])
L=[[q for q in d['LIVE NOW'] if q[6]>=3e7] for d in D];C=[[clue(q) for q in l] for l in L]
gates={'C>=1/2':(.5,0),'C>=2/3':(2/3,0),'C>=0.8':(.8,0),'V>=1/2':(0,.5),'V>=3/4':(0,.75),'C&V>=1/2':(.5,.5),'C>=2/3 V>=1/2':(2/3,.5),'wild rule':(.8,.75)}
def keep(i,g,allS):return np.array([(not allS and not q[7]) or (c is not None and c[0]>=g[0] and c[1]>=g[1]) for q,c in zip(L[i],C[i])],bool)
def sim(T,ok,drop):
    op=[];seen=set();dr={};K=[]
    for k,q in enumerate(T):
        if not ok[k] or(drop is not None and drop[k]<.1):continue
        now=q[0]+1;m=[]
        for z in op:
            if z[0]>now:m.append(z)
            else:dr[z[0]//D8]=dr.get(z[0]//D8,0)+z[3]
        op=m;d=now//D8;e,s,r,w=q[1]+1,q[2],q[3],q[5]
        if dr.get(d,0)<=-2 or(s,d) in seen or len(op)>=6 or(op and sum(z[2] for z in op)+w>4.8+1e-9) or any(z[1]==s for z in op):continue
        seen.add((s,d));op.append((e,s,w,r));K.append((e,r,q[7],now,s))
    return K
def acct(a):
    ok,Z=a;WK=np.zeros((18,Z,12));N=np.zeros((18,Z));F=np.zeros((18,Z))
    for z in range(Z):
        rg=np.random.default_rng(100+z)
        for i in range(18):
            dr=rg.random(len(L[i]));K=sim(L[i],ok[i],dr if z else None)
            for q in K:WK[i,z,min(11,max(0,int((q[0]-T0[i])//W)))]+=q[1]
            N[i,z]=len(K);F[i,z]=fall([q[:2] for q in K]) if K else 0
    return WK,N,F
early=G!=1;late=G==1;tot=lambda x,m=slice(None):x[0].sum(2).mean(1)[m].sum()
if __name__=='__main__':
    p=Pool(4);V={'LIVE NOW':[np.ones(len(l),bool) for l in L],'no retests':[np.array([not q[7] for q in l],bool) for l in L]}
    for a,t in((0,'retests '),(1,'all ')):
        for n,g in gates.items():V[t+n]=[keep(i,g,a) for i in range(18)]
    R=dict(zip(V,p.map(acct,[(v,21) for v in V.values()],chunksize=1)));b=R['LIVE NOW'][0].sum(2).mean(1)
    r=np.array([q[7] for l in L for q in l]);have=np.array([c is not None for l in C for c in l]);print('setups',len(r),'retests',r.sum(),'with clue numbers',have.sum(),'of retests',(have&(r==1)).sum())
    pick=max((n for n in V if n[:3] in('ret','all')),key=lambda n:tt(R[n][0][early]))
    print('version | R 2022-24, 2025-26 = all | trades | t 2022-24, 2025-26, all | worst fall | better')
    for n,x in R.items():
        s=x[0].sum(2).mean(1);print(f"{n:24s}{tot(x,early):+5.0f} {tot(x,late):+5.0f} = {tot(x):+5.0f} {x[1].sum(0).mean():5.0f} | {tt(x[0][early]):4.1f} {tt(x[0][late]):4.1f} {tt(x[0]):4.1f} | {x[2].max(0).mean():3.0f} | {(s>b+1e-9).sum():2d}/18{'  <- PICK' if n==pick else ''}")
    # random skips of the same size and kind
    ok=V[pick];allS=pick.startswith('all');sh=1-sum((~o).sum() for o in ok)/sum(len(l) if allS else sum(q[7] for q in l) for l in L);rg=np.random.default_rng(5);J=[]
    for _ in range(100):J.append(([np.array([(not allS and not q[7]) or rg.random()<sh for q in l],bool) for l in L],3))
    y=np.array([tot(z) for z in p.map(acct,J)]);x=R[pick];lv=R['LIVE NOW'];nr=R['no retests'];s=x[0].sum(2).mean(1);bt=100*(y<tot(x)).mean()
    print(f'\nPICK {pick}: keeps {100*sh:.0f}%, random skips middle {np.median(y):+.0f}R, beats {bt:.0f}%')
    m=[tot(x,late)>max(tot(lv,late),tot(nr,late)) and tt(x[0][late])>max(tt(lv[0][late]),tt(nr[0][late])),(s>b+1e-9).sum()>=12,bt>=95,x[2].max(0).mean()<=lv[2].max(0).mean()];print('MARKS',m,'PASS' if all(m) else 'FAILED','| proven profit (t 2 over all):',tt(x[0])>=2);print('stretches live ',*['%+.0f'%v for v in b]);print('stretches pick ',*['%+.0f'%v for v in s])
    # every setup without limits, by clue
    Q=[(q[3],q[7],c,g) for l,cc,g in zip(L,C,G) for q,c in zip(l,cc) if c is not None];print('\nEVERY SETUP, average real R (number): 2022-24 | 2025-26')
    for kd in(1,0):
        for nm,j in(('accounts long',0),('wild',1)):
            print(['SMA   ','RETEST'][kd],nm.ljust(14),'  '.join((lambda A,B:f"{lo:.1f}-{lo+.2:.1f}: {np.mean(A):+.3f} | {np.mean(B):+.3f} ({len(A)+len(B)})")([z[0] for z in Q if z[1]==kd and z[3]!=1 and lo<=z[2][j]<lo+.2+1e-3*(lo>.7)],[z[0] for z in Q if z[1]==kd and z[3]==1 and lo<=z[2][j]<lo+.2+1e-3*(lo>.7)]) for lo in(0,.2,.4,.6,.8)))
    json.dump({'L':L,'ok':[o.tolist() for o in ok],'T0':[float(t) for t in T0],'want':[[tot((acct((V[n],1))[0],))] for n in('LIVE NOW',pick)]},open('g18.json','w'),default=float)
