import io,contextlib
from wave import *
def sim2(T,wave,mult,extra):
    op=[];seen=set();K=[];dr={}
    for (t,e,s,r,w,_,kd),b in zip(T,wave):
        n=[]
        for q in op:
            if q[0]>t:n.append(q)
            else:dr[q[0]//D8]=dr.get(q[0]//D8,0)+q[3]
        op=n;d=t//D8;cap,mx=(7.2,9) if b and extra else (4.8,6);m=mult if b else 1
        if dr.get(d,0)<=-2 or (s,d) in seen or len(op)>=mx or(op and sum(q[2] for q in op)+w>cap+1e-9) or any(q[1]==s for q in op):continue
        seen.add((s,d));op.append((e,s,w,r));K.append((e,r*m))
    return K
def run(a,sh=None):
    o=[]
    for k in ks:
        K=sim2(A[k],np.array(wv(k,2,sh[k] if sh else 0))>=.15,*a);w=np.zeros(12);t0=A[k][0][0]
        for q in K:w[min(11,int((q[0]-t0)//W))]+=q[1]
        o.append((K,w))
    return o
V={'live':(1,0),'wave 1.5x':(1.5,0),'wave 2x':(2,0),'wave +3 slots':(1,1),'both 1.5x':(1.5,1)}
def r2(seed):
    rg=np.random.default_rng(seed);sh={k:int(rg.integers(288,len(WV[k,1])-288)) for k in ks};return [tall(run(a,sh)) for a in V.values()]
def tall(o):
    v=np.concatenate([x[1] for x in o]);return v.mean()/v.std()*v.size**.5
if __name__=='__main__':
    with Pool(4) as p:R=np.array(p.map(r2,range(200),chunksize=5))
    o0=run((1,0));b=np.array([x[1] for x in o0])
    for i,(n,a) in enumerate(V.items()):
        o=run(a);w=np.array([x[1] for x in o]);print(n.ljust(14),' | '.join(cell(o,g) for g in(0,1,2)),f'| all {w.sum():+.0f}R t{tall(o):.2f} same-spread {w.sum()/w.std()*b.std():+.0f}R beats moved waves {100*(R[:,i]<tall(o)).mean():.0f}% stretches {((w.sum(1)/w.std())>(b.sum(1)/b.std())).sum()}/18 worst fall {fall([q for x in o for q in x[0]]):.0f}')
