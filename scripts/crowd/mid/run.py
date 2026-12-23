# usage: python3 run.py lo hi   ranks [lo,hi)
import numpy as np,sys
lo,hi=int(sys.argv[1]),int(sys.argv[2]);X=np.concatenate([np.fromfile(f'g-{p}.f32',np.float32).reshape(-1,10) for p in range(4)]);X=X[(X[:,0]>=455832)&(X[:,2]>=lo)&(X[:,2]<hi)];X=X[np.lexsort((X[:,1],X[:,0]))]
t=X[:,0].astype(np.int64);sy=X[:,1].astype(int);u,st,inv,n=np.unique(t,return_index=True,return_inverse=True,return_counts=True);yr=t.astype('datetime64[h]').astype('datetime64[Y]').astype(int)+1970;crowd,at,hL,hS=X[:,8],X[:,9],X[:,6],X[:,7]
def rk(x):
    ok=np.isfinite(x);o=np.lexsort((np.where(ok,x,np.inf),inv));cnt=np.add.reduceat(ok.astype(int),st);r=np.empty(len(t));r[o]=np.arange(len(t))-np.repeat(st,n);p=r/np.maximum(1,cnt[inv]-1);p[~ok]=np.nan;p[cnt[inv]<20]=np.nan;return p
c,a=rk(crowd),rk(at)
def acct(m,Y,cap=3,cost=1,o=crowd,H=hS):
    y=Y-(cost-1)*.0014/np.maximum(3*at,.006);op=[];last={};T=[]
    for i in range(len(u)):
        op=[e for e in op if e>u[i]]
        if len(op)>=cap:continue
        g=np.arange(st[i],st[i]+n[i]);g=g[m[g]];g=[j for j in g[np.argsort(-o[g])] if last.get(sy[j],-99)<=u[i]][:cap-len(op)]
        for j in g:op.append(u[i]+np.ceil(H[j]));last[sy[j]]=u[i]+max(24,np.ceil(H[j]));T.append(j)
    return np.array(T,int),y
def show(l,m,Y,**k):
    T,y=acct(m,Y,**k);r=y[T];w=(t[T]+72)//168;z=np.array([(r[w==x]-r.mean()).sum() for x in np.unique(w)]);H=k.get('H',hS);cu=np.r_[0,np.cumsum(r[np.argsort(t[T]+H[T],kind='stable')])];co=np.bincount(sy[T],r)
    print(f'{l:26s}',' '.join(f'{r[yr[T]==v].sum():+.0f}R/{(yr[T]==v).sum()}' for v in range(2022,2027)),f'| {r.sum():+.0f}R {r.mean():+.3f} t {r.mean()/(np.sqrt((z**2).sum())/len(r)):.1f} won {100*(r>0).mean():.0f}% fall {(np.maximum.accumulate(cu)-cu).max():.0f}R no best 10 {r.sum()-np.sort(co)[-10:].sum():+.0f}R');return T
print(f'RANK {lo+1}-{hi}: rows {len(X)}, steps {len(u)}, with 20+ coins',[(int(v),round(float((n[(u.astype("datetime64[h]").astype("datetime64[Y]").astype(int)+1970)==v]>=20).mean()),2)) for v in range(2022,2027)])
b=(c>=.8)&(a>=.75);S,B=X[:,4],X[:,3];T=show('THE RULE',b,S);show('double costs',b,S,cost=2);show('buying the same coins',b,B,H=hL);show('fewest longs, wild',(c<=.2)&(a>=.75),S,o=-crowd);show('most longs, not wild',(c>=.8)&(a<.75),S);show('5 open',b,S,cap=5);show('stop 1.5 ATR',b,X[:,5])
rg=np.random.default_rng(2);w=a>=.75;pool={i:np.flatnonzero(w[st[i]:st[i]+n[i]])+st[i] for i in set(inv[T])};s=np.array([sum(S[rg.choice(pool[inv[j]])] for j in T) for _ in range(200)]);print(f'random wild coins, same moments: middle {np.median(s):+.0f}R, 95% {np.quantile(s,.95):+.0f}R, rule {S[T].sum():+.0f}R beats {100*(s<S[T].sum()).mean():.0f}%\n')
