import sys;sys.path.insert(0,'/tmp/claude-0/s/494995305818/scratchpad/flt')
import size as z,json,re,glob,numpy as np
from size import *
def load(run):
    def l(d,e):
        p=f'{S}/flt2/{d}-{e}';st=int(re.search(r'"testStart":(\d+)',open(p+'/bt-cache/15m-80d-top40.json').read(400))[1]);fs=glob.glob(p+'/bt-out/.runs/*.json')
        f=[x for x in fs if (os.path.basename(x)[:2]!='q_' if run=='LIVE' else os.path.basename(x)[2:-5]==run)][0]
        return [t for t in json.load(open(f)) if t['side']=='SHORT' and t['t']>=st and t['r'] is not None]
    B={(0 if e<=26 else 1,e):[t for d in('rb','rbm','n3') for t in l(d,e)] for e in ES}|{(2,e-100):[t for d in('n1','n2') for t in l(d,e)] for e in(5,8,11)}
    return {k:sorted({(t['sym'],t['t']):t for t in T}.values(),key=lambda t:t['t']) for k,T in B.items()}
ks=sorted(A);V={n:load(r) for n,r in(('before today','LIVE'),('live now (retest)','sretest=1'),('retest, no 4h rest','cooldown=0&sretest=1'),('no 4h rest only','cooldown=0'))}
RR={n:{k:acct(T[k]) for k in ks} for n,T in V.items()};WW={n:np.array([wk(RR[n][k],k) for k in ks]) for n in V};b=WW['before today'];rg=np.random.default_rng(3)
print('one account, all coins, 4 open, day stop -2R: PICK | CHECK | 2022 | total')
for n in V:
    o=[]
    for g in(0,1,2,9):
        K=[q for k in ks if g in(k[0],9) for q in RR[n][k]];o.append(f"{sum(q[1] for q in K):+5.0f}R {len(K):4d}tr {sum(q[1] for q in K)/len(K):+.3f} f{fall(K):3.0f}")
    d=(WW[n]-b).ravel();bs=d[rg.integers(0,len(d),(4000,len(d)))].mean(1);print(n.ljust(20),' | '.join(o),f'| luck {100*(bs<=0).mean():.0f}% better {(WW[n].sum(1)>b.sum(1)+.01).sum()}/18')
print('\nper stretch live now:',' '.join(f'{x:+.0f}' for x in WW['live now (retest)'].sum(1)));print('         before today:',' '.join(f'{x:+.0f}' for x in b.sum(1)))
print('\nRISK: $100, live now, closed trades, 18 stretches (4 years) in a row; next 12 months from redrawn weeks: middle, chance of loss, chance to halve on the way')
T=[sorted(RR['live now (retest)'][k]) for k in ks];a=WW['live now (retest)']
# weekly trade lists
wl=[]
for k in ks:
    t0=A[k][0]['t'];L=[[] for _ in range(12)]
    for q in sorted(RR['live now (retest)'][k]):L[min(11,int((q[0]-t0)//W))].append(q[1])
    wl+=L
mean=np.mean([x for w in wl for x in w])
for rk in(.005,.01,.015,.02,.025,.05):
    eq=[1.]
    for k in sorted(ks,key=lambda k:(k[1]+100 if k[0]==2 else k[1]+200)):
        for q in sorted(RR['live now (retest)'][k]):eq.append(eq[-1]*(1+rk*q[1]))
    eq=np.array(eq);f=(1-eq/np.maximum.accumulate(eq)).max();o=[]
    for edge in(1,.5,0):
        e=[];hv=0
        G=[np.log1p(rk*(np.array(w)-(1-edge)*mean)) if w else np.zeros(1) for w in wl]
        for _ in range(1500):
            c=np.cumsum(np.concatenate([G[i] for i in rg.integers(0,len(G),52)]));e.append(c[-1]);c=np.r_[0,c];hv+=(c.min()<np.log(.5))
        e=np.exp(e);o.append(f'${100*np.median(e):4.0f} {100*(e<1).mean():3.0f}% {100*hv/1500:3.0f}%')
    print(f'{100*rk:.1f}%: 4 years ${100*eq[-1]:6.0f} fall {100*f:3.0f}% || full edge {o[0]} | half {o[1]} | none {o[2]}')
