# slippage on the bot's real shorts (exact live account): stops filled worse, or every entry worse. python3 slip117.py <scratch> r117 0
from acct_v import *
def go(v,en,st):
    X=np.zeros(3)
    for z in range(7):
        rg=np.random.default_rng(100+z)
        for g,o in O:
            T=[]
            for q in o[v]: # part still open at a stop: all of it if TP1 was not reached, 40% after TP1, nothing if the last target was hit
                part=(0 if q[3]>1.4 else 1 if q[3]<-.6 else .4) if v=='LIVE NOW' else (0 if q[3]>2 else 1);T.append((*q[:3],q[3]-(en+st*part)*q[9],*q[4:]))
            X[g]+=sum(y[1] for y in sim(T,rg.random(len(T)) if z else None))/7
    return X
if __name__=='__main__':
    print('SLIPPAGE on top of 0.14% costs: 2022-24 | 2025-26 | 2020-22')
    for v in('LIVE NOW','3R, out at 24 h'):
        for n,e,s in(('as tested',0,0),('stops 0.02% worse (measured on Wild Coin Short)',0,.0002),('stops 0.1% worse',0,.001),('stops 0.3% worse',0,.003),('every entry 0.05% worse',.0005,0)):print(f'{v:16s} {n:48s}',' | '.join('%+.0fR'%x for x in go(v,e,s)))
