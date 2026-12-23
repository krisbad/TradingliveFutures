# WHEN TO TRADE: average result of a buy / short on all 40 coins (stop, TP1-3, 24 h at most; data of day24m.js) by market condition, picked on 2022-24, checked on 2025 and 2026;
# then the same conditions on the bot-like 15m trades of ideas.js. usage: python3 when.py
import json,numpy as np,itertools,os
D=os.path.dirname(os.path.abspath(__file__));N=json.load(open(D+'/m15/ml.names.json'));K=len(N)
X=np.concatenate([np.fromfile(f'{D}/{d}m15/ml-{p}.f32',dtype=np.float32).reshape(-1,K) for d in('y22/','') for p in range(4)]);X=X[np.unique(X[:,:2],axis=0,return_index=True)[1]];X=X[np.argsort(X[:,0],kind='stable')]
t=X[:,0].astype(np.int64);u,st=np.unique(t,return_index=True);n=np.diff(np.r_[st,len(t)]);avg=lambda v:np.add.reduceat(np.nan_to_num(v),st)/np.maximum(1,np.add.reduceat(np.isfinite(v).astype(float),st));cntok=lambda v:np.add.reduceat(np.isfinite(v).astype(float),st)/n;c=lambda k:X[:,N.index(k)]
yr=u.astype('datetime64[h]').astype('datetime64[Y]').astype(int)+1970;wk=(u+72)//168
C={'BTC against its average':c('btcTrend')[st],'BTC week':c('btc7d')[st],'BTC day':c('btc24h')[st],'BTC jumpiness':c('btcVol')[st],'BTC jumpiness, day against week':c('btcVolRatio')[st],'coins, week':avg(c('ret7d')),'coins, day':avg(c('ret24h')),'share of coins up today':avg((c('ret24h')>0).astype(float)),'crowd, how long':np.where(cntok(np.where(np.isfinite(c('crowd')),c('crowd'),np.nan))>.5,avg(np.where(np.isfinite(c('crowd')),c('crowd'),np.nan)),np.nan),'funding':avg(c('funding'))}
R={(s,w):avg(c(f'{s}{k}')) for s in('long','short') for w,k in((3,'3'),(1.5,'15'))};A=yr<=2024
def base(v):q=np.nanquantile(v[A],[1/3,2/3]);return [v<q[0],(v>=q[0])&(v<q[1]),v>=q[1]],q
M,nm,cut=[],[],{}
for k,v in C.items():
    b,q=base(v);cut[k]=q
    for m,l in zip(b,('low','middle','high')):M.append(m);nm.append(f'{k}: {l}')
one=len(M)
for i,j in itertools.combinations(range(one),2):
    if i//3!=j//3:M.append(M[i]&M[j]);nm.append(nm[i]+' + '+nm[j])
M=np.array(M);ok=(M[:,A].sum(1)>400);M,nm=M[ok],[a for a,b in zip(nm,ok) if b]
a0=np.flatnonzero(A);wi=np.unique(wk[a0],return_inverse=True)[1];W=wi.max()+1;MA=M[:,a0].astype(np.float32);cnt=MA.sum(1);P=np.zeros((len(a0),W),np.float32);P[np.arange(len(a0)),wi]=1;MW=MA@P
def ts(r):m=(MA@r)/cnt;S=(MA*r)@P-m[:,None]*MW;return m,m/(np.sqrt((S**2).sum(1))/cnt)
rg=np.random.default_rng(2);out=[]
for key,r in R.items():
    m,T=ts(r[a0].astype(np.float32));out+=[(T[i],m[i],key,i) for i in range(len(nm))]
mx=[]
for _ in range(60):
    sh=int(rg.integers(180,len(a0)-180));mx.append(max(ts(np.roll(r[a0],sh).astype(np.float32)-r[a0].mean()+min(0,r[a0].mean()))[1].max() for r in R.values()))
print('rules tried',len(out),'| best t by luck alone (shifted in time): middle %.1f, 95%% %.1f'%(np.median(mx),np.quantile(mx,.95)))
bot=[]
for d in('y22/',''):
    for p in range(4):bot+=[(e[2]//36e5//4*4,e[1],e[4]) for e in json.load(open(f'{D}/{d}m15/id-{p}.json')) if e[0]=='1 bot-like' and e[4] is not None]
bot=np.array(bot);pos=np.searchsorted(u,bot[:,0]);g=(pos<len(u));g[g]&=u[pos[g]]==bot[g,0];bot,pos=bot[g],pos[g];by=yr[pos]
def line(key,i):
    r=R[key];s=' '.join(f'{r[M[i]&(yr==y)].mean():+.3f}({100*(M[i]&(yr==y)).sum()/(yr==y).sum():.0f}%)' if (M[i]&(yr==y)).any() else '-' for y in range(2022,2027));sd=1 if key[0]=='long' else -1;q=(bot[:,1]==sd)&M[i][pos]
    return s+' | bot-like 15m '+' '.join(f'{bot[q&(by==y),2].mean():+.2f}({(q&(by==y)).sum()})' if (q&(by==y)).any() else '-' for y in range(2022,2027))
print('\nAll the time, 2022..2026');[print(k,' '.join(f'{r[yr==y].mean():+.3f}' for y in range(2022,2027))) for k,r in R.items()]
print('bot-like all the time',{s:' '.join(f'{bot[(bot[:,1]==d)&(by==y),2].mean():+.2f}' for y in range(2022,2027)) for s,d in(('long',1),('short',-1))})
out.sort(reverse=True,key=lambda x:x[0]);seen={}
print('\nBest rules on 2022-24; average R of every coin, share of the time')
for T,m,key,i in out:
    if seen.get(key[0],0)>=7:continue
    base_=[x for x in out if 0];seen[key[0]]=seen.get(key[0],0)+1;print(f'{key[0]} stop {key[1]} | {nm[i]} | t {T:.1f} {m:+.3f}\n      ',line(key,i))
print('\nSingle conditions, stop 1.5')
for i in range(len(nm)):
    if '+' not in nm[i]:
        for s in('long','short'):print(f'{s:5s} {nm[i]:42s}',line((s,1.5),i))
print({k:[round(float(x),4) for x in v] for k,v in cut.items()})
