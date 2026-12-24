# HINDSIGHT: only retests, only the wildest quarter (seen in the tables of round 18 and 18b)
import sys,json;from gate18 import *
def rnd(ok,rt,seed,L,acct,p): # random retests, same share
    sh=sum(sum(map(bool,o)) for o in ok)/sum(sum(q[7] for q in l) for l in L);rg=np.random.default_rng(seed);return sh,[(z[0].sum((0,2)).mean()) for z in p.map(acct,[([[bool(q[7]) and rg.random()<sh for q in l] for l in L],3) for _ in range(100)])]
if __name__=='__main__':
    p=Pool(4);on=lambda lo:[np.array([bool(q[7]) and (c is not None and c[1]>=lo or lo==0) for q,c in zip(l,cc)],bool) for l,cc in zip(L,C)]
    lv=acct(([np.ones(len(l),bool) for l in L],21));b=lv[0].sum(2).mean(1)
    for n,lo in(('only retests',0),('only retests, top half',.5),('only retests, top 1/3',2/3),('only retests, top 1/4',.75),('only retests, top 1/5',.8)):
        x=acct((on(lo),21));s=x[0].sum(2).mean(1);print(f"{n:24s} 2022-24 {tot(x,early):+4.0f}  2025-26 {tot(x,late):+4.0f} = {tot(x):+4.0f}R {x[1].sum(0).mean():5.0f} tr | t {tt(x[0][early]):4.1f} {tt(x[0][late]):4.1f} all {tt(x[0]):4.1f} | fall {x[2].max(0).mean():3.0f} | better {(s>b+1e-9).sum()}/18")
    x=acct((on(.75),21));sh,y=rnd(on(.75),1,5,L,acct,p);print(f"random retests, same number: middle {np.median(y):+.0f}R, top 1/4 beats {100*np.mean(np.array(y)<tot(x)):.0f}%")
    J={}
    for n,ok in(('live',[np.ones(len(l),bool) for l in L]),('all top 1/4',[keep(i,(0,.75),1) for i in range(18)]),('only retests top 1/4',on(.75))):J[n]={'ok':[o.tolist() for o in ok],'R':float(acct((ok,1))[0].sum()),'n':float(acct((ok,1))[1].sum())}
    json.dump({'L':L,'J':J},open('g18.json','w'),default=float)
