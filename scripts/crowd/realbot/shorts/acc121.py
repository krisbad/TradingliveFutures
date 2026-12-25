# PLAN121.md parts A and B: python3 acc121.py <scratch> r117 0
import glob;from acct_v import *
TK={}
for f in glob.glob(S+'r121/*.json'):
    for s,t,k,p in json.load(open(f)):TK[(s,t)]=k
RW=[(g,[(*q[:3],q[3]-((.10+max(.01,TK.get((q[2],q[8]),.01)))/100-.0014)*q[9],*q[4:]) for q in o['LIVE NOW']]) for g,o in O]
cost=lambda q:(.10+max(.01,TK.get((q[2],q[8]),.01)))/100*q[9]
F={'LIVE NOW':lambda q:True,**{f'A step over {x}%':(lambda q,x=x:TK.get((q[2],q[8]),.01)<=x) for x in(.03,.05,.08)},**{f'B costs over {x}% of 1R':(lambda q,x=x:cost(q)<=x/100) for x in(6,8,10)}}
def run(a):
    v,Z,sh=a;X=np.zeros((Z,3,4))
    for z in range(Z):
        rg=np.random.default_rng(100+z);al=[[],[],[]]
        for g,o in RW:
            if sh is None:T=[q for q in o if F[v](q)]
            else:
                k=sum(F[v](q) for q in o);r2=np.random.default_rng(9000+sh*50+len(al[g]));T=[o[i] for i in sorted(r2.choice(len(o),k,replace=False))]
            al[g]+=sim(T,rg.random(len(T)) if z else None)
        for g,x in enumerate(al):r=np.array([y[1] for y in sorted(x)]);c=np.r_[0,np.cumsum(r)];X[z,g]=r.sum(),(np.maximum.accumulate(c)-c).max(),(r>0).sum(),(r<=0).sum()
    return X.mean(0)
if __name__=='__main__':
    a=[(TK.get((q[2],q[8])),cost(q),q[3],g,(q[1]+1)//(7*D8)) for g,o in RW for q in o];t=np.array([x[0] or .01 for x in a]);c=np.array([x[1] for x in a]);r=np.array([x[2] for x in a]);g=np.array([x[3] for x in a])
    print('setups',len(a),'step missing',sum(x[0] is None for x in a),'step middle %.3f%%, 9 of 10 under %.3f%%'%(np.median(t),np.quantile(t,.9)),'costs middle %.1f%% of 1R'%(100*np.median(c)))
    for n,x,b in(('step %',t,(0,.01,.03,.05,.08,9)),('costs, part of 1R',c,(0,.04,.06,.08,.1,9))):
        for u,w in zip(b,b[1:]):m=(x>u)&(x<=w);print(f'{n:18s} {u} to {w}: {m.sum():6d} setups, R each '+' | '.join('%+.3f'%r[m&(g==j)].mean() if (m&(g==j)).sum()>30 else '  -  ' for j in(0,1,2)))
    with Pool(4) as p:
        B=dict(zip(F,p.map(run,[(v,21,None) for v in F],chunksize=1)));pk=max(list(F)[1:],key=lambda v:B[v][0][0]);Q=[x[:,0].sum() for x in p.map(run,[(pk,3,s) for s in range(40)])]
    for v,b in B.items():print(f'{v:24s}',' | '.join('%+4.0fR %4.0f won %4.0f lost, fall %3.0f'%(x[0],x[2],x[3],x[1]) for x in b))
    b,l=B[pk],B['LIVE NOW'];beat=np.mean([b[:,0].sum()>x for x in Q]);M=[all(b[i][0]>l[i][0] and b[i][0]>0 for i in(1,2)),all(b[i][1]<=l[i][1]+3 for i in(1,2)),beat>=.9];print('PICK',pk,'beats %.0f%% of random skips (middle %+.0fR)'%(100*beat,np.median(Q)),'MARKS',*map(bool,M),'PASS' if all(M) else 'FAILED')
