# PLAN132.md. python3 pause132.py <scratch dir>
import sys,json,os,random,numpy as np
from multiprocessing import Pool
S=sys.argv[1]+'/';no=set(open(S+'notcoin.txt').read().split());D8=864e5;H4=144e5;DAY90=90*D8
ES=list(range(5,48,3));V=['no pause','LIVE','coin shorts + side','side only','coin shorts','coin both']
def shorts(fs):
    o={}
    for f in fs:
        p=f'{S}r113/{f}.json'
        if os.path.exists(p):
            for q in json.load(open(p))['out']['LIVE NOW']:
                if q[2] not in no:o[(q[2],q[8])]=q
    return sorted(o.values(),key=lambda q:(q[0],-q[6]))
def longs():
    o={}
    for d in('rb','rbm'):
        for e in ES:
            for x in json.load(open(f'{S}{d}/{e}/w/0.json')):
                if x['side']=='LONG' and x['r'] is not None and x['sym'] not in no:o[(x['sym'],x['t'])]=(x['t'],x['e'],x['r'])
    c={}
    for (s,_),v in o.items():c.setdefault(s,[]).append(v)
    return c
def bad(h,mt,mb,cut,few): # h: list of (t,r), newest last
    n=len(h)
    if n<mt:return False
    r=np.array([x[1] for x in h]);b=(np.array([x[0] for x in h])//H4).astype(int);u=len(set(b.tolist()));m=round(r.mean(),2)
    if u<mb or m>=cut:return False
    s=np.sqrt((np.bincount(b-b.min(),r-r.mean())**2).sum())/n;up=round(r.mean()+s,2)
    return up<0 and (not few or u>=12 or m+2*round(s,2)<0)
def flags(Q,L): # Q every short in time order -> for each: coin paused by both, by shorts, side paused
    bys={}
    for q in Q:bys.setdefault(q[2],[]).append((q[0],q[1],q[3]))
    both={s:sorted(l+L.get(s,[])) for s,l in bys.items()};al=[(q[0],q[1],q[3]) for q in Q];ts=np.array([a[0] for a in al]);te=np.array([a[1] for a in al]);rr=np.array([a[2] for a in al]);F=[];memo={}
    for k,q in enumerate(Q):
        t=q[0];kn=lambda l:[(a,c) for a,b,c in l if a<t and b<=t and a>=t-DAY90][-30:]
        x=bad(kn(both[q[2]]),8,3,-.25,0) if L else False;y=bad(kn(bys[q[2]]),8,3,-.25,0)
        if t not in memo:
            i=np.flatnonzero((te<=t)&(ts<t)&(ts>=t-DAY90))[-300:];memo[t]=bad(list(zip(ts[i],rr[i])),30,6,0,1)
        F.append((x,y,memo[t]))
    return np.array(F,bool).reshape(-1,3)
def keep(F):x,y,z=F.T;return {'no pause':np.ones(len(F),bool),'LIVE':~(x|z),'coin shorts + side':~(y|z),'side only':~z,'coin shorts':~y,'coin both':~x}
def sim(T,drop):
    op=[];seen=set();dr={};out=[]
    for k,q in enumerate(T):
        if q[6]<3e7 or(drop is not None and drop[k]<.1):continue
        now=q[0]+1;m=[]
        for o in op:
            if o[0]>now:m.append(o)
            else:dr[o[0]//D8]=dr.get(o[0]//D8,0)+o[3]
        op=m;d=now//D8;e,s,r,w=q[1]+1,q[2],q[3],q[5]
        if dr.get(d,0)<=-2 or(s,d) in seen or len(op)>=6 or(op and sum(o[2] for o in op)+w>4.8+1e-9) or any(o[1]==s for o in op):continue
        seen.add((s,d));op.append((e,s,w,r));out.append((e,r))
    return out
def acct(a):
    Ts=a;X=[]
    for z in range(21):
        rg=np.random.default_rng(100+z);R=[]
        for T,ok in Ts:
            d=rg.random(len(T)) if z else None;R.append(sim([q for q,o in zip(T,ok) if o],d[ok] if z else None))
        X.append(([sum(y[1] for y in r) for r in R],[y for r in R for y in sorted(r)]))
    s=np.mean([x[0] for x in X],0);w=np.mean([sum(y[1]>0 for y in x[1]) for x in X]);l=np.mean([sum(y[1]<=0 for y in x[1]) for x in X]);f=0
    for x in X:c=np.r_[0,np.cumsum([y[1] for y in x[1]])];f+=(np.maximum.accumulate(c)-c).max()/21
    return s,w,l,f
def tt(t,d):
    w=(np.array(t)//(7*D8)).astype(int);return d.mean()*len(d)/max(1e-9,np.sqrt((np.bincount(w-w.min(),d-d.mean())**2).sum()))
def block(files,L):
    st=[shorts(f) for f in files];Q=sorted({(q[2],q[8]):q for T in st for q in T}.values(),key=lambda q:(q[0],-q[6]));F=flags(Q,L);ix={(q[2],q[8]):i for i,q in enumerate(Q)}
    K=keep(F);return Q,F,K,[(T,np.array([ix[(q[2],q[8])] for q in T])) for T in st]
if __name__=='__main__':
    L=longs();Q,F,K,ST=block([[f'S-{d}-{e}' for d in('rb','rbm')] for e in ES],L);P={'2023-24':range(0,8),'2025-26':range(8,15)};p=Pool(4)
    print('shorts',len(Q),'longs',sum(map(len,L.values())),'| paused: coin by both %.1f%%, coin by shorts %.1f%%, side %.1f%%'%tuple(100*F.mean(0)))
    T=np.array([q[0] for q in Q]);r=np.array([q[3] for q in Q]);big=np.array([q[6]>=3e7 for q in Q]);late=T>=ST[8][0][0][0]
    print('EVERY SETUP over $30M: paused R each (number, t) against the rest, 2023-24 | 2025-26')
    for n,m in(('coin by both',F[:,0]),('coin by shorts',F[:,1]),('side',F[:,2])):print(n.ljust(16),' | '.join('%+.3f (%d, %.1f) rest %+.3f'%(r[big&g&m].mean() if (big&g&m).any() else 0,(big&g&m).sum(),tt(T[big&g&m],r[big&g&m]) if (big&g&m).sum()>3 else 0,r[big&g&~m].mean()) for g in(~late,late)))
    print('ACCOUNT live limits, 21 runs: R, won/lost, fall');J=[(v,g) for v in V for g in P];X=dict(zip(J,p.map(acct,[[(ST[i][0],K[v][ST[i][1]]) for i in P[g]] for v,g in J])))
    for v in V:print(v.ljust(20),' | '.join('%+4.0fR %4.0f/%4.0f f%3.0f'%(X[v,g][0].sum(),*X[v,g][1:]) for g in P))
    pk=max((v for v in V if v!='LIVE'),key=lambda v:X[v,'2023-24'][0].sum());a,l,o=X[pk,'2025-26'],X['LIVE','2025-26'],X['no pause','2025-26'];d=(K[pk].astype(float)-K['LIVE'])*r;g=big&late&(K[pk]!=K['LIVE'])
    M=[a[0].sum()>l[0].sum() and (pk=='no pause' or a[0].sum()>o[0].sum()),g.sum()>3 and tt(T[g],d[g])>=2,(a[0]>l[0]+1e-9).sum()>=5,a[3]<=l[3]+5]
    print('PICK',pk,'| differs on',g.sum(),'setups, gain %+.3fR each, t %.1f | better in %d of 7'%(d[g].mean() if g.any() else 0,tt(T[g],d[g]) if g.sum()>3 else 0,(a[0]>l[0]+1e-9).sum()),'| MARKS',*[bool(m) for m in M],'PASS' if all(M) else 'FAILED')
    print('\nOTHER DATA, no longs in the history')
    for nm,fs in(('2022, coins 1-80',[[f'S-{d}-{e}' for d in('n1','n2')] for e in(5,8,11)]),('coins 81-120, 2023-26',[[f'S-n3-{e}'] for e in ES]),('Nov 2020 - Mar 2022',[[f'F-f{i}{h}' for h in'ab'] for i in range(6)])):
        q2,f2,k2,s2=block(fs,{});vs=['no pause','coin shorts + side','side only','coin shorts'];x=p.map(acct,[[(T_,k2[v][ix]) for T_,ix in s2 if T_] for v in vs]);print(nm.ljust(24),' | '.join('%s %+.0fR f%.0f'%(v,y[0].sum(),y[3]) for v,y in zip(vs,x)))
    # second count, plain code
    random.seed(4);ok=0;I=random.sample(range(len(Q)),500)
    def slow(h,mt,mb,cut,few):
        if len(h)<mt:return False
        m=sum(x[1] for x in h)/len(h);g={}
        for t,x in h:g[int(t//H4)]=g.get(int(t//H4),0)+x-m
        s=sum(v*v for v in g.values())**.5/len(h);m2,s2=round(m,2),round(s,2);return len(g)>=mb and m2<cut and round(m+s,2)<0 and(not few or len(g)>=12 or m2+2*s2<0)
    for i in I:
        t=Q[i][0];s=Q[i][2];kn=lambda l,n:sorted((a,b) for a,e,b in l if a<t and e<=t and t-a<=DAY90)[-n:]
        sh=[(q[0],q[1],q[3]) for q in Q if q[2]==s];al=[(q[0],q[1],q[3]) for q in Q]
        ok+=(slow(kn(sh+L.get(s,[]),30),8,3,-.25,0),slow(kn(sh,30),8,3,-.25,0),slow([(a,b) for a,e,b in al if a<t and e<=t and t-a<=DAY90][-300:],30,6,0,1))==tuple(bool(z) for z in F[i])
    print('pause decisions counted twice:',ok,'of 500 equal')
