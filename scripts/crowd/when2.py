# WHEN TO TRADE: average result of a buy / short on all 40 coins (stop, TP1-3, 24 h at most; data of day24m.js) by market condition, picked on 2022-24, checked on 2025 and 2026;
# then the same conditions on the bot-like 15m trades of ideas.js. usage: python3 when.py
import json,numpy as np,itertools,os
D=os.path.dirname(os.path.abspath(__file__));N=json.load(open(D+'/m15/ml.names.json'));K=len(N)
X=np.concatenate([np.fromfile(f'{D}/{d}m15/ml-{p}.f32',dtype=np.float32).reshape(-1,K) for d in('y22/','') for p in range(4)]);X=X[np.unique(X[:,:2],axis=0,return_index=True)[1]];X=X[np.argsort(X[:,0],kind='stable')]
t=X[:,0].astype(np.int64);u,st=np.unique(t,return_index=True);n=np.diff(np.r_[st,len(t)]);avg=lambda v:np.add.reduceat(np.nan_to_num(v),st)/np.maximum(1,np.add.reduceat(np.isfinite(v).astype(float),st));cntok=lambda v:np.add.reduceat(np.isfinite(v).astype(float),st)/n;c=lambda k:X[:,N.index(k)]
yr=u.astype('datetime64[h]').astype('datetime64[Y]').astype(int)+1970;wk=(u+72)//168
C={'BTC against its average':c('btcTrend')[st],'BTC week':c('btc7d')[st],'BTC day':c('btc24h')[st],'BTC jumpiness':c('btcVol')[st],'BTC jumpiness, day against week':c('btcVolRatio')[st],'coins, week':avg(c('ret7d')),'coins, day':avg(c('ret24h')),'share of coins up today':avg((c('ret24h')>0).astype(float)),'crowd, how long':np.where(cntok(np.where(np.isfinite(c('crowd')),c('crowd'),np.nan))>.5,avg(np.where(np.isfinite(c('crowd')),c('crowd'),np.nan)),np.nan),'funding':avg(c('funding'))}
R={(s,w):avg(c(f'{s}{k}')) for s in('long','short') for w,k in((3,'3'),(1.5,'15'))};A=yr<=2024
v=C['crowd, how long'];ho={s:c(s+[k for k in ('Hold15','15h','H15') if s+k in N][0]) if any(s+k in N for k in('Hold15','15h','H15')) else np.full(len(t),24.) for s in('long','short')}
def rel(days,q=.67):
    w=days*6;o=np.zeros(len(v),bool)
    for i in range(w//2,len(v)):o[i]=v[i]>np.nanquantile(v[max(0,i-w):i],q)
    return o
def wt(r,m):
    s={}
    for a,b in zip(wk[m],r[m]):s.setdefault(a,[]).append(b)
    e=np.array([np.sum(np.array(x)-r[m].mean()) for x in s.values()]);return r[m].mean()/(np.sqrt((e**2).sum())/m.sum())
sy=c('sym').astype(int);hS=np.nan_to_num(c('hS'),nan=24);crowd=np.where(np.isfinite(c('crowd')),c('crowd'),-9);coin=c('coin') if 'coin' in N else c('sym') if 'sym' in N else None
for nm,m in[('level high (fixed)',v>=np.nanquantile(v[A],2/3))]+[(f'high against last {d} days',rel(d)) for d in(30,90,180)]+[('90 days AND coin-week not falling',rel(90)&(C['coins, week']>0))]:
    print('\n'+nm)
    for w in(3,1.5):
        r=R[('short',w)];print(f' every coin short, stop {w}: '+' '.join(f'{r[m&(yr==y)].mean():+.3f}({100*(m&(yr==y)).sum()/(yr==y).sum():.0f}%)' if (m&(yr==y)).any() else '-' for y in range(2022,2027)),'| t 2022-24 %.1f, 2025-26 %.1f'%(wt(r,m&A),wt(r,m&~A)),'| other times '+' '.join(f'{r[~m&(yr==y)].mean():+.3f}' for y in range(2022,2027)))
        Y=c('short'+('3' if w==3 else '15'))
        for pick in('most crowded','any'):
            res={y:[] for y in range(2021,2027)};rg=np.random.default_rng(1);runs=1 if pick!='any' else 20
            for k in range(runs):
                op=[]
                for i in np.flatnonzero(m):
                    op=[e for e in op if e[0]>u[i]]
                    if len(op)>=3:continue
                    g=np.arange(st[i],st[i]+n[i]);g=g[np.isfinite(Y[g])&~np.isin(sy[g],[e[1] for e in op])]
                    o=g[np.argsort(-crowd[g])] if pick!='any' else rg.permutation(g)
                    for a in o[:3-len(op)]:op.append((u[i]+np.ceil(hS[a]),sy[a]));res[yr[i]].append(Y[a])
            print(f'   3 open, {pick}: '+' '.join(f'{np.sum(x)/runs:+.0f}R/{len(x)//runs}' for x in list(res.values())[1:]))
bot=[]
for d in('y22/',''):
    for p in range(4):bot+=[(e[2]//36e5//4*4,e[1],e[4]) for e in json.load(open(f'{D}/{d}m15/id-{p}.json')) if e[0]=='1 bot-like' and e[4] is not None]
bot=np.array(bot);pos=np.searchsorted(u,bot[:,0]);g=(pos<len(u));g[g]&=u[pos[g]]==bot[g,0];bot,pos=bot[g],pos[g];by=yr[pos]
q=(bot[:,1]==-1)
print('\nbot-like 15m shorts when high against last 90 days / not')
m=rel(90)
for f in(m,~m):print(' '.join(f'{bot[q&f[pos]&(by==y),2].mean():+.2f}({(q&f[pos]&(by==y)).sum()})' for y in range(2022,2027)))

# what the crowd level adds beyond luck: same-length blocks of time placed at random (circular shifts), relative rule
r=R[('short',3)]
for nm,m in(('level',v>=np.nanquantile(v[A],2/3)),('90 days',rel(90))):
    x=[r[np.roll(m,k)].mean() for k in np.random.default_rng(4).integers(180,len(m)-180,1000)];print(nm,'all years',round(r[m].mean(),3),'beats',round(100*(np.array(x)<r[m].mean()).mean()),'% of shifted versions')

cr=c('crowd');print('missing crowd, share of rows by year',[round(float((~np.isfinite(cr))[yr[np.searchsorted(u,t)]==y].mean()),3) for y in range(2021,2027)],'steps without crowd',int((~np.isfinite(v)).sum()));crowd=np.where(np.isfinite(cr),cr,-9)
print('\nMOST CROWDED SHORTS, stop 3 hourly ATR, one trade per coin at a time')
Y=c('short3');H=hS;at=c('atr')
def acct(m,cap):
    op=[];T=[]
    for i in np.flatnonzero(m&(yr>=2022)):
        op=[e for e in op if e[0]>u[i]]
        if len(op)>=cap:continue
        g=np.arange(st[i],st[i]+n[i]);g=g[np.isfinite(Y[g])&~np.isin(sy[g],[e[1] for e in op])]
        for a in g[np.argsort(-crowd[g])][:cap-len(op)]:op.append((u[i]+np.ceil(H[a]),sy[a]));T.append((i,a))
    T=np.array(T);r=Y[T[:,1]];e=(u[T[:,0]]+H[T[:,1]]);cu=np.cumsum(r[np.argsort(e,kind='stable')]);f=(np.maximum.accumulate(np.r_[0,cu])-np.r_[0,cu]).max()
    ww=wk[T[:,0]];z=np.array([(r[ww==x]-r.mean()).sum() for x in np.unique(ww)]);by_=yr[T[:,0]]
    co={}
    for a,b in zip(sy[T[:,1]],r):co[a]=co.get(a,0)+b
    return ' '.join(f'{r[by_==y].sum():+.0f}R/{(by_==y).sum()}' for y in range(2022,2027))+f' | all {r.sum():+.0f}R, {r.mean():+.3f}R a trade, t {r.mean()/(np.sqrt((z**2).sum())/len(r)):.1f}, won {100*(r>0).mean():.0f}%, fall {f:.0f}R, hold {H[T[:,1]].mean():.0f}h, without 10 best coins {r.sum()-sum(sorted(co.values())[-10:]):+.0f}R'
L=v>=np.nanquantile(v[A],2/3)
for nm,m in(('level',L),('30 days',rel(30)),('level or 90 days',L|rel(90)),('always',np.ones(len(u),bool)),('never high (level)',~L)):
    for cap in(1,3,5):print(f'{nm}, {cap} open:',acct(m,cap))
