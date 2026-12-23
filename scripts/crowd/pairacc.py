# the pair rules of pairs24.py as an account: shorts, at most CAP open, one trade per coin at a time, order inside a step by the crowd. usage: python3 pairacc.py
import re;src=open('pairs24.py').read();exec(src[:src.index('F=np.array(F).T')]);ix={n_:i for i,n_ in enumerate(nm)}
crowd=np.where(np.isfinite(X[:,N.index('crowd')]),X[:,N.index('crowd')],-9);sy=X[:,1].astype(int);hS=X[:,N.index('hS')];at=X[:,N.index('atr')];Y=X[:,3];uy=yr[st];rg=np.random.default_rng(5)
def acct(m,cap,order=None,cost=1,seedless=True):
    y=Y-(cost-1)*.0014/np.maximum(3*at,.006);op=[];T=[];o=crowd if order is None else order
    for i in range(len(u)):
        op=[e for e in op if e[0]>u[i]]
        if len(op)>=cap:continue
        g=np.arange(st[i],st[i]+n[i]);g=g[m[g]]
        if op and len(g):g=g[~np.isin(sy[g],[e[1] for e in op])]
        for j in g[np.argsort(-o[g])][:cap-len(op)]:op.append((u[i]+np.ceil(hS[j]),sy[j]));T.append(j)
    return np.array(T),y
def show(l,m,cap,**k):
    T,y=acct(m,cap,**k);r=y[T];w=wk[T];z=np.array([(r[w==x]-r.mean()).sum() for x in np.unique(w)]);cu=np.cumsum(r[np.argsort(u[inv[T]]+hS[T],kind='stable')]);f=(np.maximum.accumulate(np.r_[0,cu])-np.r_[0,cu]).max();co=np.bincount(sy[T],r);print(f'{l:46s}{cap} open',' '.join(f'{r[yr[T]==v].sum():+.0f}R/{(yr[T]==v).sum()}' for v in range(2022,2027)),f'| {r.sum():+.0f}R {r.mean():+.3f} t {r.mean()/(np.sqrt((z**2).sum())/len(r)):.1f} won {100*(r>0).mean():.0f}% fall {f:.0f}R, without 10 best {r.sum()-np.sort(co)[-10:].sum():+.0f}R');return r.sum()
g=lambda *a:np.logical_and.reduce([F[ix[z]] for z in a]);RU={'most longs':g('crowd: highest'),'+ open interest up, week':g('crowd: highest','oi7d: highest'),'+ open interest up, day':g('crowd: highest','oi24h: highest'),'+ wildest coins':g('crowd: highest','atr: highest'),'+ open interest up (week or day)':g('crowd: highest')&(F[ix['oi7d: highest']]|F[ix['oi24h: highest']]),'+ open interest up (week) and wild':g('crowd: highest','oi7d: highest','atr: highest')}
if __name__=='__main__':
    for l,m in RU.items():
        for cap in(3,5):show(l,m,cap)
    print('\ndouble costs');[show(l,m,3,cost=2) for l,m in RU.items()]
    print('\nany coin, no rule, random order');base=[show('any coin',np.ones(len(t),bool),3,order=rg.random(len(t))) for _ in range(3)]
    print('\nchecks on the opposite: fewest longs');show('fewest longs',g('crowd: lowest'),3,order=-crowd);show('fewest longs + open interest up, week',g('crowd: lowest','oi7d: highest'),3,order=-crowd)
