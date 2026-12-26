# PLAN134.md. python3 acc134.py <scratch dir>
import sys,json,os,numpy as np
from multiprocessing import Pool
S=sys.argv[1]+'/';D8=864e5;Q=9e5;no=set(open(S+'notcoin.txt').read().split())
ST=[(0,[f'S-{d}-{e}' for d in('n1','n2')]) for e in(5,8,11)]+[(0 if e<=26 else 1,[f'S-{d}-{e}' for d in('rb','rbm','n3')]+[f'N-{e}{h}' for h in'ab']) for e in range(5,48,3)]+[(2,[f'F-f{i}{h}' for h in'ab']) for i in range(6)]
G=np.array([g for g,_ in ST]);V={'LIVE':None,'+2R':('p',2),'+3R':('p',3),'+4R':('p',4),'+6R':('p',6),'-2R':('l',-2),'-3R':('l',-3),'give back 3R':('g',3),'give back 4R':('g',4)}
def load(i):
    o={}
    for f in ST[i][1]:
        p=f'{S}r134/{f}.json'
        if os.path.exists(p):
            for q in json.load(open(p))['out']['LIVE NOW']:
                if q[2] not in no and q[6]>=3e7:o[(q[2],q[8])]=q
    return sorted(o.values(),key=lambda q:(q[0],-q[6]))
hit=lambda v,s,pk:v[0]=='p' and s>=v[1] or v[0]=='l' and s<=v[1] or v[0]=='g' and pk>=v[1] and s<=pk/2
def sim(T,drop,v):
    op=[];seen=set();dr={};out=[];pk=0;clock=None;n=0 # op: [end, coin, weight, r, t, path]
    def book(e,r):dr[e//D8]=dr.get(e//D8,0)+r;out.append((e,r))
    def upto(now): # every 15m close from the last look up to now
        nonlocal op,pk,clock,n
        while op and clock<=now:
            t=clock;k=[]
            for o in op:
                if o[0]<=t:book(o[0],o[3])
                else:k.append(o)
            op=k
            if v and op:
                L=[(o,o[5][int(round((t-o[4]-1)/Q))-1]) for o in op if t>o[4]+1]
                if L:
                    s=sum(x for _,x in L);pk=max(pk,s)
                    if hit(v,s,pk):
                        n+=1;pk=0
                        for o,x in L:book(t,x)
                        op=[o for o in op if t<=o[4]+1]
                else:pk=0
            if not op:pk=0
            clock+=Q
    for k,q in enumerate(T):
        if drop is not None and drop[k]<.1:continue
        now=q[0]+1
        if op:upto(now)
        d=now//D8;e,s,r,w=q[1]+1,q[2],q[3],q[5]
        if dr.get(d,0)<=-2 or(s,d) in seen or len(op)>=6 or(op and sum(o[2] for o in op)+w>4.8+1e-9) or any(o[1]==s for o in op):continue
        if not op:clock=now+Q;pk=0
        seen.add((s,d));op.append((e,s,w,r,q[0],q[10]))
    upto(9e15);return out,n
def slow(T,v): # second program: walks candle by candle over the whole time, plain lists
    B={}
    for q in T:B.setdefault(q[0]+1,[]).append(q)
    t=T[0][0]+1;end=max(q[1] for q in T)+1;op={};done=[];used=set();best=0
    while t<=end:
        for c in[c for c,q in op.items() if q[1]+1==t]:done.append((t,op.pop(c)[3]))
        val={c:q[10][round((t-1-q[0])/Q)-1] for c,q in op.items()};tot=sum(val.values());best=max(best,tot) if op else 0
        if op and v and hit(v,tot,best):
            done+=[(t,x) for x in val.values()];op={};best=0
        for q in B.get(t,[]):
            day=t//D8
            if sum(r for a,r in done if a//D8==day)<=-2 or(q[2],day) in used or len(op)>=6 or q[2] in op or(op and sum(o[5] for o in op.values())+q[5]>4.8+1e-9):continue
            used.add((q[2],day));op[q[2]]=q
        t+=Q
    return done
def job(i):
    T=load(i);R={}
    for n,v in V.items():
        a=[]
        for z in range(21):
            rg=np.random.default_rng(100+z);a.append(sim(T,rg.random(len(T)) if z else None,v))
        R[n]=a
    return R
if __name__=='__main__':
    X=Pool(4).map(job,range(len(ST)),chunksize=1);PN=['2022-24','2025-26','2020-22'];tot={};fall={};wk={}
    print('average of 21 runs: R, won/lost, worst fall, group closes |',' | '.join(PN))
    for n in V:
        s=n.ljust(14);tot[n]=np.array([np.mean([sum(y[1] for y in a[0]) for a in x[n]]) for x in X]);wk[n]={}
        for i,x in enumerate(X):
            for a,_ in x[n]:
                for e,r in a:k=(G[i],int(e//(7*D8)));wk[n][k]=wk[n].get(k,0)+r/21
        for g in(0,1,2):
            A=[]
            for z in range(21):
                l=sorted(y for i in np.flatnonzero(G==g) for y in X[i][n][z][0]);r=np.array([y[1] for y in l]);c=np.r_[0,np.cumsum(r)];A.append((r.sum(),(r>0).sum(),(r<=0).sum(),(np.maximum.accumulate(c)-c).max(),sum(X[i][n][z][1] for i in np.flatnonzero(G==g))))
            a=np.mean(A,0);fall[n,g]=a[3];s+=' | %+4.0fR %4.0f/%4.0f f%3.0f x%3.0f'%tuple(a)
        print(s)
    pk=max(list(V)[1:],key=lambda n:tot[n][G==0].sum());h=np.array([wk[pk].get(k,0)-wk['LIVE'].get(k,0) for k in set(wk[pk])|set(wk['LIVE']) if k[0]>0]);t=h.sum()/np.sqrt(((h-h.mean())**2).sum());b=(tot[pk]>tot['LIVE'])[G>0].sum()
    M=[all(tot[pk][G==g].sum()>tot['LIVE'][G==g].sum() for g in(1,2)),t>=2,b>=.6*(G>0).sum(),all(fall[pk,g]<=fall['LIVE',g]+5 for g in(1,2))]
    print('PICK',pk,'later weeks t %.1f, better in %d of %d | MARKS'%(t,b,(G>0).sum()),*[bool(m) for m in M],'PASS' if all(M) else 'FAILED')
    eq=0;K=[(i,n) for i in(1,6,12,20) for n in V]
    for i,n in K:
        A=sorted((int(e),round(r,3)) for e,r in X[i][n][0][0]);B=sorted((int(e),round(r,3)) for e,r in slow(load(i),V[n]));eq+=A==B
    print('second program:',eq,'of',len(K),'accounts equal')
