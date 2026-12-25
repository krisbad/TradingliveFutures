# PLAN108.md: python3 crowd108.py <scratch>
import json,sys,numpy as np
S=sys.argv[1];C=json.load(open(S+'/c108.json'));T={}
for g,d in((0,'rb'),(1,'rbm')):
    for e in range(5,48,3):
        st=json.load(open(f'{S}/{d}/{e}/bt-cache/15m-80d-top40.json'))['testStart']
        for x in json.load(open(f'{S}/{d}/{e}/w/0.json')):
            k=f"{x['sym']}|{x['t']}"
            if x['side']=='LONG' and x['r'] is not None and x['t']>=st and k in C:T.setdefault((x['t'],x['sym']),(x['t'],x['e'],x['r'],g,x['sym'],.14/x['f'][1],*C[k]))
T=sorted(T.values());t,e,r,G,fee,p,b=(np.array([x[i] for x in T],float) for i in(0,1,2,3,5,6,7));L=t>=1735689600000;W=((t/36e5+72)//168).astype(int);W-=W.min();n=len(T);P=(~L,L)
def tt(m,v):
    v=v[m];return v.mean()/np.sqrt((np.bincount(W[m],v-v.mean())**2).sum())*len(v) if len(v)>5 else 0
def td(a,c):
    z=np.zeros(n);z[a]=(r[a]-r[a].mean())/a.sum();z[c]=-(r[c]-r[c].mean())/c.sum();return(r[a].mean()-r[c].mean())/np.sqrt((np.bincount(W,z)**2).sum())
def acc(m,v):
    op=[];ld={};K=[]
    for i in np.flatnonzero(m):
        op=[q for q in op if q>t[i]];D=(t[i]+1)//86400000
        if len(op)>=4 or ld.get(T[i][4])==D:continue
        op.append(e[i]);ld[T[i][4]]=D;K.append(v[i])
    K=np.array(K);c=np.r_[0,np.cumsum(K)];return K.sum(),f'{K.sum():+.0f}R, {(K>0).sum()} won {(K<=0).sum()} lost, fall {(np.maximum.accumulate(c)-c).max():.0f}'
hi=p>=.75;lo=p<=.25;up=b>0
print('longs with a place',n,'| fee per trade %.3fR on average'%fee.mean());print('group: trades, won | before fees | after 0.14% (t) | after 0.28% || coins 1-40 | 41-80 after fees')
for nm,m in(('piled in',hi),('middle',~hi&~lo),('avoided',lo),('piled in, BTC up 24h',hi&up),('piled in, BTC down 24h',hi&~up),('all others, BTC up 24h',~hi&up)):
    for q,l in((~L,'2023-24'),(L,'2025-26')):
        a=m&q;print(f'{nm:24s}{l} {a.sum():5d}, {100*(r[a]>0).mean():.0f}% | {(r+fee)[a].mean():+.3f} | {r[a].mean():+.3f} ({tt(a,r):4.1f}) | {(r-fee)[a].mean():+.3f} || '+' | '.join(f'{r[a&(G==g)].mean():+.3f}' for g in(0,1)))
print('\nACCOUNT 4 open, one trade per coin a day, 2023-24 | 2025-26')
al=np.ones(n,bool)
for nm,m in(('every long',al),('only piled in',hi),('skip piled in',~hi),('piled in, BTC up',hi&up)):print(f'{nm:18s}',' | '.join(acc(m&q,r)[1] for q in P),'  double fees',' | '.join('%+.0fR'%acc(m&q,r-fee)[0] for q in P))
def A(m):return[all(r[m&q&(G==g)].mean()>0 for q in P for g in(0,1)),tt(m,r)>=2,all(acc(m&q,r)[0]>0 for q in P),(r-fee)[m].mean()>0]
def pr(n_,k,x=''):print(n_,[bool(i) for i in k],x,'PASS' if all(k) else 'FAILED')
print();pr('A only piled in',A(hi),'t %.1f'%tt(hi,r));pr('B skip piled in',[all(r[hi&q&(G==g)].mean()<r[~hi&q&(G==g)].mean() for q in P for g in(0,1)),td(hi,~hi)<=-2,all(acc(~hi&q,r)[0]>acc(al&q,r)[0] for q in P)],'t %.1f'%td(hi,~hi));pr('C piled in, BTC up',A(hi&up),'t %.1f'%tt(hi&up,r))
