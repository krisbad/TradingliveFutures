# PLAN123.md, filter part: python3 acc123.py <scratch> r117 0
import glob;from acct_v import *
C={};eq=n=0
for f in glob.glob(S+'r123/*.json'):
    z=json.load(open(f));eq+=z['eq'];n+=len(z['R'])
    for q in z['R']:C[(q[0],q[1])]=q[2:]
RW=[(g,[q for q in o['LIVE NOW'] if (q[2],q[8]) in C]) for g,o in O]
F={'LIVE NOW':lambda c:True,'a gravestone tag':lambda c:c[0],'b any doji, last 2':lambda c:c[1],'c any doji, last 4':lambda c:c[2],'d no doji, last 4':lambda c:not c[2]}
def run(a):
    v,Z,sh=a;X=np.zeros((Z,3,4))
    for z in range(Z):
        rg=np.random.default_rng(100+z);al=[[],[],[]]
        for n,(g,o) in enumerate(RW):
            if sh is None:T=[q for q in o if F[v](C[(q[2],q[8])])]
            else:k=sum(bool(F[v](C[(q[2],q[8])])) for q in o);T=[o[i] for i in sorted(np.random.default_rng(9000+sh*50+n).choice(len(o),k,replace=False))]
            al[g]+=sim(T,rg.random(len(T)) if z else None)
        for g,x in enumerate(al):r=np.array([y[1] for y in sorted(x)]);c=np.r_[0,np.cumsum(r)];X[z,g]=r.sum(),(np.maximum.accumulate(c)-c).max(),(r>0).sum(),(r<=0).sum()
    return X.mean(0)
if __name__=='__main__':
    P=[(v[0],k[1],v[3],*C[(k[0],k[1])]) for k,v in E.items() if (k[0],k[1]) in C];A=np.array(P,float);g,t,m=A[:,0],A[:,1],A[:,2];W=(t//6048e5).astype(int);W-=W.min();print('clues counted twice equal',eq,'of',n,'| setups',len(A));R={}
    def df(s,c):
        a=m[s&c].mean();b=m[s&~c].mean();u=np.where(c,(m-a)/(s&c).sum(),-(m-b)/(s&~c).sum())[s];return a,b,(a-b)/np.sqrt((np.bincount(W[s],u)**2).sum()),(s&c).sum(),100*(m[s&c]>0).mean()
    for v in list(F)[1:]:
        c=np.array([bool(F[v](x[3:])) for x in P]);R[v]=[df(g==j,c) for j in(0,1,2)]+[df(g>0,c)];print(f'{v:20s}',' | '.join('%+.3fR against %+.3fR (t %.1f, %d tr, %.0f%% won)'%x for x in R[v]))
    pk=max(R,key=lambda v:R[v][0][2])
    with Pool(4) as p:B=dict(zip(F,p.map(run,[(v,21,None) for v in F],chunksize=1)));Q=[x[:,0].sum() for x in p.map(run,[(pk,3,s) for s in range(40)])]
    print('ACCOUNT 2022-24 | 2025-26 | 2020-22');[print(f'{v:20s}',' | '.join('%+4.0fR %4.0f won %4.0f lost, fall %3.0f'%(x[0],x[2],x[3],x[1]) for x in b)) for v,b in B.items()]
    r=R[pk];b,l=B[pk],B['LIVE NOW'];beat=np.mean([b[:,0].sum()>x for x in Q]);M=[all(r[j][0]>r[j][1] for j in(1,2)),r[3][2]>=2,all(b[i][0]>l[i][0] and b[i][0]>0 for i in(1,2)),beat>=.9];print('PICK',pk,'beats %.0f%% of random skips'%(100*beat),'MARKS',*map(bool,M),'PASS' if all(M) else 'FAILED')
