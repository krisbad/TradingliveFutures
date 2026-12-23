# SHORT THE WILD COINS THE CROWD IS LONG ON: crowd in the top share a, hourly ATR % in the top share c of the 40, one trade per coin per REST hours. usage: python3 crowdwild.py
s_=open('pairchk.py').read().split("print('cut-offs")[0];exec(s_)
def acct(m,cap,order=None,cost=1,rest=24):
    y=Y-(cost-1)*.0014/np.maximum(3*at,.006);op=[];last={};T=[];o=crowd if order is None else order
    for i in range(len(u)):
        op=[e for e in op if e>u[i]]
        if len(op)>=cap:continue
        g=np.arange(st[i],st[i]+n[i]);g=g[m[g]]
        g=[j for j in g[np.argsort(-o[g])] if last.get(sy[j],-99)<=u[i]][:cap-len(op)]
        for j in g:op.append(u[i]+np.ceil(hS[j]));last[sy[j]]=u[i]+max(rest,np.ceil(hS[j]));T.append(j)
    return np.array(T),y
R=lambda a,c:(c_>=1-a)&(a_>=1-c)
print('one trade per coin per 24 h; share by crowd / by wildness')
for a in(.1,.15,.2,.25,.35,.5):
    for c in(.15,.25,.35):show(f'{a}/{c}',R(a,c),3)
b=R(.2,.25);print('\nmiddle of the table, 0.2/0.25');[show('open places',b,k) for k in(1,2,3,5)];show('double costs',b,3,cost=2);show('triple costs',b,3,cost=3);show('coin may come back at once',b,3,rest=0);show('coin rests 48 h',b,3,rest=48);show('wildest first instead of most longs first',b,3,order=at);show('fewest longs instead (0.2)',(c_<=.2)&(a_>=.75),3,order=-crowd);show('buying instead',b,3) if 0 else None
Y=X[:,2];show('BUYING the same coins',b,3);Y=X[:,5];show('stop 1.5 ATR',b,3);Y=X[:,3]
T,_=acct(b,3);r=Y[T];rg=np.random.default_rng(2);pool=[np.flatnonzero((a_>=.75)[st[i]:st[i]+n[i]])+st[i] for i in range(len(u))];s=np.array([sum(Y[rg.choice(pool[inv[j]])] for j in T) for _ in range(300)]);print(f'random wild coins, same moments: middle {np.median(s):+.0f}R, 97% {np.quantile(s,.97):+.0f}R, rule {r.sum():+.0f}R');q=yr[T]*10+((t[T].astype("datetime64[h]").astype("datetime64[M]").astype(int)%12)//3);print('by quarter',' '.join(f'{r[q==v].sum():+.0f}' for v in np.unique(q)));bt=X[:,N.index('btcTrend')];print('BTC under / over its average',[f'{r[z].sum():+.0f}R/{z.sum()}' for z in(bt[T]<0,bt[T]>=0)],'stop middle',round(100*np.median(3*at[T]),1),'% a week',round(len(T)/256,1),'held',hS[T].mean().round(),'h; best single trade',r.max().round(2),'worst',r.min().round(2))
