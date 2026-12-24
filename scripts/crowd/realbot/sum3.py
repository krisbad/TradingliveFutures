import json,numpy as np
ES=[5,8,11,14,17,20,23,26,29,32,35,38,41,44,47];X=['0','1.2','1.4','1.6'];NM={'0':'NOW 2.5 ATR','1.2':'3.0 ATR','1.4':'3.5 ATR','1.6':'4.0 ATR'}
def load(d,x):
    o=[]
    for e in ES:
        st=json.load(open(f'{d}/{e}/bt-cache/15m-80d-top40.json'))['testStart'];o+=[(e,t) for t in json.load(open(f'{d}/{e}/w/{x}.json')) if t['t']>=st and t['side']=='SHORT' and t['r'] is not None]
    return o
def cl(t,r):
    w=((np.array(t)/36e5+72)//168).astype(int);v=np.bincount(w-w.min(),r-r.mean());return r.mean()/(np.sqrt((v**2).sum())/len(r)+1e-9)
def acct(T):
    op=[];K=[];ld={}
    for e,x in sorted(T,key=lambda z:z[1]['t']):
        op=[q for q in op if q>x['t']]
        if len(op)>=4 or ld.get(x['sym'])==x['t']//864e5:continue
        op.append(x['e']);ld[x['sym']]=x['t']//864e5;K.append((x['e'],x['r'],e))
    K.sort();c=np.r_[0,np.cumsum([k[1] for k in K])];return c[-1],(np.maximum.accumulate(c)-c).max(),len(K),{e:sum(k[1] for k in K if k[2]==e) for e in ES}
for nm,ds in(('40 BIGGEST (seen)',['rb']),('COINS 41-80 (fresh)',['rbm']),('BOTH',['rb','rbm'])):
    print('\n'+nm);D={x:[z for d in ds for z in load(d,x)] for x in X};b={(t['sym'],t['t']):t['r'] for e,t in D['0']};A0=acct(D['0'])
    for x in X:
        T=D[x];r=np.array([t['r'] for e,t in T]);h=np.mean([(t['e']-t['t'])/36e5 for e,t in T]);p=[(t['t'],t['r']-b[(t['sym'],t['t'])]) for e,t in T if (t['sym'],t['t']) in b];d=np.array([q[1] for q in p]);A=acct(T);y={}
        for e,t in T:y.setdefault(1970+int(t['t']//(365.25*864e5)),[]).append(t['r'])
        print(f"{NM[x]:12s}{len(r)} tr {r.sum():+.0f}R {r.mean():+.3f} t {cl([t['t'] for e,t in T],r):.1f} won {100*(r>0).mean():.0f}% {h:.0f}h",'['+' '.join(f'{np.mean(y[k]):+.2f}' for k in sorted(y))+']',f"| same trades {d.mean():+.3f} t {cl([q[0] for q in p],d):.1f} better {sum(np.mean([t['r'] for q,t in T if q==e])>np.mean([t['r'] for q,t in D['0'] if q==e]) for e in ES)}/15 | account {A[0]:+.0f}R {A[2]} tr fall {A[1]:.0f}R, better {sum(A[3][e]>A0[3][e] for e in ES)}/15")
