import sys,json,numpy as np;S='/tmp/claude-0/s/494995305818/scratchpad/';sys.path[:0]=[S+'flt',S+'fr']
from acc10 import D,P,D8,W,fall
from multiprocessing import Pool
V=json.load(open(S+'fr/vol18.json'));L=[[q for q in d['LIVE NOW'] if q[6]>=3e7] for d in D];C=[[V[i].get(str(int((q[0]+1)//144e5*144e5)),{}).get(q[2],-1) for q in l] for i,l in enumerate(L)]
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
        seen.add((s,d));op.append((e,s,w,r));K.append((e,r))
    return K
def acct(a):
    ok,Z=a;w=np.zeros((6,Z,12));N=np.zeros((6,Z));F=np.zeros(Z)
    for z in range(Z):
        rg=np.random.default_rng(100+z);al=[]
        for i in range(6):
            K=sim(L[i],ok[i],rg.random(len(L[i])) if z else None);al+=K;N[i,z]=len(K)
            for q in K:w[i,z,min(11,max(0,int((q[0]-P[i]['start'])//W)))]+=q[1]
        F[z]=fall(al)
    return w,N,F
tt=lambda w:w.mean((0,2)).mean()/w.std((0,2)).mean()*72**.5
if __name__=='__main__':
    p=Pool(4);A={'LIVE NOW':[[True]*len(l) for l in L],'top quarter':[[c>=.75 for c in l] for l in C],'top half (shown only)':[[c>=.5 for c in l] for l in C]};R={n:acct((o,21)) for n,o in A.items()};b=R['LIVE NOW'][0].sum(2).mean(1)
    print('setups over $30M',sum(map(len,L)),'without a place',sum(c<0 for l in C for c in l));print('version | by stretch, old to new = R | trades | weekly t | worst fall | better')
    for n,(w,N,F) in R.items():
        s=w.sum(2).mean(1);print(f"{n:22s} {' '.join('%+4.0f'%x for x in s[::-1])} = {s.sum():+4.0f}R {N.sum(0).mean():5.0f} t {tt(w):4.1f} fall {F.mean():3.0f} {(s>b+1e-9).sum()}/6")
    sh=sum(map(sum,A['top quarter']))/sum(map(len,L));rg=np.random.default_rng(5);y=np.array([z[0].sum(2).mean(1).sum() for z in p.map(acct,[([list(rg.random(len(l))<sh) for l in L],3) for _ in range(200)])]);w=R['top quarter'][0];s=w.sum(2).mean(1);bt=100*(y<s.sum()).mean()
    print(f'keeps {100*sh:.0f}%, random skips middle {np.median(y):+.0f}R, beats {bt:.0f}%');m=[s.sum()>b.sum(),tt(w)>tt(R['LIVE NOW'][0]),(s>b+1e-9).sum()>=4,bt>=90,s.sum()>0];print('MARKS',[bool(x) for x in m],'PASS' if all(m) else 'FAILED')
    print('EVERY SETUP by place (average real R, number):')
    for k in(1,0):print(['SMA   ','RETEST'][k],'  '.join('%.2f+: %+.3f (%d)'%(lo,np.mean(z),len(z)) for lo in(0,.25,.5,.75) for z in[[q[3] for l,c in zip(L,C) for q,v in zip(l,c) if q[7]==k and lo<=v<lo+.25+(lo==.75)]]))
