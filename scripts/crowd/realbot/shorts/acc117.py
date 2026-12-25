# PLAN117.md: python3 acc117.py <scratch> r117 0
import sys;from acct_v import *
def run(v,Z=21,x2=0):
    X=np.zeros((Z,len(O),6));H=[]
    for z in range(Z):
        rg=np.random.default_rng(100+z);al=[[],[],[]]
        for n,(g,o) in enumerate(O):
            T=o[v];T=[(*q[:3],q[3]-.0014*q[9],*q[4:]) for q in T] if x2 else T;r=sim(T,rg.random(len(T)) if z else None);X[z,n,0]=sum(y[1] for y in r);X[z,n,1]=sum(y[1]>0 for y in r);X[z,n,2]=len(r);al[g]+=r
        for g,x in enumerate(al):
            r=[y[1] for y in sorted(x)];c=np.r_[0,np.cumsum(r)];k=b=0
            for y in r:k=k+1 if y<=0 else 0;b=max(b,k)
            X[z,g,3]=(np.maximum.accumulate(c)-c).max();X[z,g,4]=b
    return X.mean(0)
def job(a):return run(*a)
if __name__=='__main__':
    G=np.array([g for g,_ in O]);A=np.array([q[:3+len(VN)] for q in E.values()],float);g,t,m=A[:,0],A[:,1],A[:,3:];W=(t//(7*D8)).astype(int);W-=W.min();m=m[:,:len(VN)]
    def tt(y,s):y=y[s];return y.mean(),y.mean()*len(y)/max(1e-9,np.sqrt((np.bincount(W[s],y-y.mean())**2).sum()))
    with Pool(4) as p:R=p.map(job,[(v,21,0) for v in VN]+[(v,5,1) for v in VN],chunksize=1)
    L=R[0];print('ACCOUNT, exact live limits, 21 runs:',' | '.join(PN),'| better stretches | same setups all periods (t) | double costs')
    for i,v in enumerate(VN):
        x=R[i];d=R[len(VN)+i];f=[(x[G==j,0].sum(),x[G==j,1].sum(),(x[G==j,2]-x[G==j,1]).sum(),x[j,3],x[j,4]) for j in(0,1,2)];q=tt(m[:,i]-m[:,0],g>=0);b=int((x[:,0]>L[:,0]+1e-9).sum());hold=np.array([(y[1]-y[0])/36e5 for _,o in O for y in o[v]])
        print(f'{v:18s}',' | '.join('%+4.0fR %4.0f won %4.0f lost, fall %3.0f, losing run %2.0f'%y for y in f),f'| {b}/{len(O)} | %+.3f (%.1f) |'%q,' '.join('%+.0f'%d[G==j,0].sum() for j in(0,1,2)),'R | held middle %.0f h, over 24 h %.0f%%'%(np.median(hold),100*(hold>24).mean()))
        if i:M=[all(f[j][0]>L[G==j,0].sum() and f[j][0]>0 for j in(0,1,2)),q[1]>=2,all(f[j][3]<=L[j,3]+10 for j in(0,1,2)),b>=15*len(O)/24];print('   MARKS',*[bool(y) for y in M],'PASS' if all(M) else 'FAILED')
