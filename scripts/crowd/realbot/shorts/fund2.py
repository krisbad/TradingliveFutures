import sys;sys.path.insert(0,'/tmp/claude-0/s/494995305818/scratchpad/flt')
from size import *
def load(run):
    l=lambda d,e:json.load(open(f'{S}/flt/fund-{d}-{e}.json'))[run]
    B={(0 if e<=26 else 1,e):[t for d in('rb','rbm','n3') for t in l(d,e)] for e in ES}|{(2,e-100):[t for d in('n1','n2') for t in l(d,e)] for e in(5,8,11)}
    return {k:sorted({(t['sym'],t['t']):t for t in T}.values(),key=lambda t:t['t']) for k,T in B.items()}
V={n:load(n) for n in('LIVE','sretest=1')};ks=sorted(V['LIVE'])
f=[t for T in V['sretest=1'].values() for t in T];x=np.array([t['fund'] for t in f]);r=np.array([t['r'] for t in f]);la=np.array([t['last'] for t in f])
print('all setups',len(f),'mean funding R %+.4f'%x.mean(),'no payment %.0f%%'%(100*np.mean([t['nf']==0 for t in f])),'received %.0f%% paid %.0f%%'%(100*(x>0).mean(),100*(x<0).mean()),'worst %.2f best %.2f'%(x.min(),x.max()))
print('kind',{k:round(float(np.mean([t['fund'] for t in f if t['kind']==k])),4) for k in{t['kind'] for t in f}},'hours held %.1f'%np.mean([(t['e']-t['t'])/36e5 for t in f]))
print('\nfunding before entry (per 8h): trades, r before, funding, after')
E=[-1,-.002,-.001,-.0005,-.0001,0,.0001001,.0003,.0005,1]
g=np.concatenate([[k[0]]*len(V['sretest=1'][k]) for k in V['sretest=1']])
for a,b in zip(E,E[1:]):
    m=(la>=a)&(la<b)
    if m.sum():print(f'{100*a:+.2f}..{100*b:+.2f}% {m.sum():6d} {r[m].mean():+.3f} {x[m].mean():+.3f} {(r+x)[m].mean():+.3f}  by group',' '.join(f'{(r+x)[m&(g==q)].mean():+.3f}({(m&(g==q)).sum()})' for q in(0,1,2) if (m&(g==q)).sum()))
def mk(T,fu,skip=False):return {k:acct([{**t,'r':t['r']+(t['fund'] if fu else 0)} for t in v if not(skip and t['last']<-.0005)]) for k,v in T.items()}
print('\naccount: 23-24 | 25-26 | 2022 | total')
RR={}
for n,a in(('no retests, no funding',('LIVE',0)),('no retests, funding',('LIVE',1)),('live, no funding',('sretest=1',0)),('live, funding',('sretest=1',1)),('live, funding, skip rule',('sretest=1',1,1))):
    R=RR[n]=mk(V[a[0]],*a[1:]);o=[]
    for G in(0,1,2,9):
        K=[q for k in ks if G in(k[0],9) for q in R[k]];o.append(f"{sum(q[1] for q in K):+5.0f}R {len(K):4d}tr {sum(q[1] for q in K)/len(K):+.3f} f{fall(K):3.0f}")
    print(n.ljust(26),' | '.join(o),f"won {100*np.mean([q[1]>0 for q in K]):.0f}%")
s=lambda n:np.array([sum(q[1] for q in RR[n][k]) for k in ks]);print('stretches better: retests with funding',(s('live, funding')>s('no retests, funding')).sum(),'skip rule',(s('live, funding, skip rule')>s('live, funding')).sum(),'/18; stretches plus with funding',(s('live, funding')>0).sum())
rg=np.random.default_rng(3);w=[]
for k in ks:
    t0=V['sretest=1'][k][0]['t'];L=[[] for _ in range(12)]
    for q in sorted(RR['live, funding'][k]):L[min(11,int((q[0]-t0)//W))].append(q[1])
    w+=L
wk_=np.array([sum(q) for q in w]);print('weekly t %.2f'%(wk_.mean()/wk_.std()*len(wk_)**.5))
mean=np.mean([a for q in w for a in q])
for rk in(.01,.015,.02,.025):
    o=[]
    for edge in(1,.5):
        Gd=[np.log1p(rk*(np.array(q)-(1-edge)*mean)) if q else np.zeros(1) for q in w];e=[];h2=0
        for _ in range(3000):
            c=np.r_[0,np.cumsum(np.concatenate([Gd[i] for i in rg.integers(0,len(Gd),52)]))];e.append(c[-1]);h2+=c.min()<np.log(.5)
        o.append(f'${100*np.exp(np.median(e)):.0f} loss {100*(np.array(e)<0).mean():.0f}% halve {h2/30:.0f}%')
    print(f'{100*rk}%',' | half: '.join(o))
