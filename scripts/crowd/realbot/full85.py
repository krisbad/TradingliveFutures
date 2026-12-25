# Round 85: longs by candle tag, real bot code. python3 full85.py <scratch dir with rb/ and rbm/> <notcoin.txt>
import json,sys,re,numpy as np
S,N=sys.argv[1:3];bad=set(re.findall(r'[A-Z0-9]+',open(N).read()))
ST=[5,8,11,14,17,20,23,26,29,32,35,38,41,44,47];T=[]
for g,d in((1,'rb'),(2,'rbm')):
    for e in ST:
        w=json.load(open(f'{S}/{d}/{e}/w/0.json'))
        import glob
        st=json.load(open(glob.glob(f'{S}/{d}/{e}/bt-cache/15m-80d-*.json')[0]))['testStart']
        for x in w:
            if x['side']=='LONG' and x['r'] is not None and x['t']>=st and x['sym'] not in bad and x['sym'].replace('USDT','') not in bad:T.append((g,e,x['t'],x['r'],x.get('pat') or [],x['sym']))
seen=set();U=[]
for x in T:
    if (x[5],x[2]) in seen:continue
    seen.add((x[5],x[2]));U.append(x)
T=U;G=np.array([x[0] for x in T]);E=np.array([x[1] for x in T]);t=np.array([x[2] for x in T]);r=np.array([x[3] for x in T])
W=((t/36e5+72)//168).astype(int);W-=W.min();late=t>=1735689600000
def tt(m):
    v=r[m]
    if len(v)<5:return 0
    return v.mean()/(np.sqrt((np.bincount(W[m],v-v.mean())**2).sum())/len(v))
def td(m):
    a,b=r[m].mean(),r[~m].mean();z=np.where(m,(r-a)/m.sum(),-(r-b)/(~m).sum());return (a-b)/np.sqrt((np.bincount(W,z)**2).sum())
print('all longs',len(r),'%+.3fR won %.0f%%'%(r.mean(),100*(r>0).mean()))
print('tag        trades won lost  avgR   t   vs rest  t | 1-40 23-24, 25-26 | 41-80 23-24, 25-26 | stretches plus')
for p in ['marubozu','double','triple','flag','pennant','hs','triangle','wedge','rectangle','cup','pin','engulf','star','tweezer','soldiers','inside3','doji','crt1h','crt4h']:
    m=np.array([p in x[4] for x in T])
    if m.sum()<20:print(p,m.sum(),'too few');continue
    c=[r[m&(G==g)&(late==l)] for g in(1,2) for l in(False,True)]
    print('%-10s %5d %4d %4d %+.3f %4.1f  %+.3f %4.1f | '%(p,m.sum(),(r[m]>0).sum(),(r[m]<=0).sum(),r[m].mean(),tt(m),r[m].mean()-r[~m].mean(),td(m))+' '.join('%+.3f(%d)'%(v.mean() if len(v) else 0,len(v)) for v in c)+' | %d of 15'%sum(r[m&(E==e)].sum()>0 for e in ST))
