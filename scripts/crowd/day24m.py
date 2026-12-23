# 24-HOUR MODEL: gradient-boosted trees learn from every coin and every 4 h step how a buy / short with stop and TP1-3 ends within 24 h; retrained each quarter on the past only.
# usage: python3 day24m.py train <last year to predict>  |  python3 day24m.py eval 2023,2024
import sys,json,numpy as np,lightgbm as lgb,os
D=os.path.dirname(os.path.abspath(__file__));names=json.load(open(D+'/m15/ml.names.json'));K=len(names)
def load():
    X=np.concatenate([np.fromfile(f'{D}/{d}m15/ml-{p}.f32',dtype=np.float32).reshape(-1,K)+(0 if d=='' else 0) for d in('y22/','') for p in range(4)]);y22=sum(os.path.getsize(f'{D}/y22/m15/ml-{p}.f32') for p in range(4))//4//K
    X[:y22,1]+=5000;return X[np.lexsort((X[:,1],X[:,0]))]
X=load();t=X[:,0].astype(np.int64);sym=X[:,1].astype(int);Y={('long',3):X[:,2],('short',3):X[:,3],('long',1.5):X[:,4],('short',1.5):X[:,5]};hold={'long':X[:,6],'short':X[:,7]};yr=(t.astype('datetime64[h]')).astype('datetime64[Y]').astype(int)+1970
def feats():
    F=X[:,8:].copy();st=np.flatnonzero(np.r_[True,t[1:]!=t[:-1]]);en=np.r_[st[1:],len(t)];R=np.full_like(F,np.nan);nm=names[8:];cs=[i for i,n in enumerate(nm) if not n.startswith('btc') and n not in('hour','dow')]
    for a,b in zip(st,en):
        f=F[a:b][:,cs];o=np.argsort(np.argsort(np.where(np.isnan(f),np.inf,f),axis=0),axis=0).astype(np.float32);k=np.maximum((~np.isnan(f)).sum(0)-1,1);r=o/k;r[np.isnan(f)]=np.nan;R[a:b][:,cs]=r
    br=np.zeros((len(t),3),np.float32);i24,i7,i4=nm.index('ret24h'),nm.index('ret7d'),nm.index('ret4h')
    for a,b in zip(st,en):br[a:b]=[np.nanmean(F[a:b,i24]),np.nanmean(F[a:b,i7]),np.nanmean(F[a:b,i4])]
    return np.hstack([F,R[:,cs],br]),nm+[nm[i]+' rank' for i in cs]+['market 24h','market 7d','market 4h']
P=dict(objective='regression',learning_rate=.03,num_leaves=15,min_data_in_leaf=2000,feature_fraction=.4,bagging_fraction=.6,bagging_freq=1,lambda_l2=50,verbose=-1,num_threads=1,seed=int(os.environ.get('SEED','1')))
def q0(y,q):return np.datetime64(f'{y}-{3*q+1:02d}-01T00','h').astype(np.int64)
if sys.argv[1]=='train':
    last=int(sys.argv[2]);only=(sys.argv[3],float(sys.argv[4]));Y={k:v for k,v in Y.items() if k==only};F,fn=feats();out={k:np.full(len(t),np.nan,np.float32) for k in Y};imp={k:np.zeros(len(fn)) for k in Y}
    for y in(last,):
        for q in range(4):
            a,b=q0(y,q),q0(y+(q==3),(q+1)%4);te=(t>=a)&(t<b);tr=t<a-48
            if not te.any():continue
            for k in Y:
                m=lgb.train(P,lgb.Dataset(F[tr],np.clip(Y[k][tr],-1.2,2.2)),300);out[k][te]=m.predict(F[te]);imp[k]+=m.feature_importance('gain')
        print(y,'done',flush=True)
    np.save(f'{D}/m15/mlp-{last}-{only[0]}-{only[1]:g}-{P["seed"]}.npy',out[only])
    for k in Y:print(k,'most used:',', '.join(fn[i] for i in np.argsort(-imp[k])[:10]))
else:
    def pred(ys):
        o={}
        for sd,w in Y:
            z=np.full(len(t),np.nan,np.float32)
            for y in ys:
                if y<2025:p=np.load(f'{D}/m15/ml-pred-2024.npz')[f'{sd}_{w}']
                else:p=np.load(f'{D}/m15/mlp-{y}-{sd}-{w:g}-1.npy')
                z[yr==y]=p[yr==y]
            o[f'{sd}_{w}']=z
        return o
    ys=[int(v) for v in sys.argv[2].split(',')];Z=pred(ys);M=np.isin(yr,ys)
    def st(idx,r):
        if len(idx)<30:return f'n {len(idx)}'
        m=r.mean();d=t[idx]//24;u,inv=np.unique(d,return_inverse=True);s=np.bincount(inv,r-m);T=m/(np.sqrt((s**2).sum())/len(r));o=np.sort(r)[::-1]
        return f'n {len(idx):5d} {m:+.3f}R t {T:+.1f} won {100*(r>0).mean():.0f}% | '+' '.join(f'{y}: {r[yr[idx]==y].sum():+.0f}R' for y in ys)+f' | without 10 best {o[10:].sum():+.0f}R'
    for w in(3,1.5):
        for sd in('long','short'):
            p,r=Z[f'{sd}_{w}'],Y[(sd,w)];g=np.flatnonzero(M&~np.isnan(p));e=np.quantile(p[g],np.linspace(0,1,11));b=np.clip(np.searchsorted(e,p[g],side='right')-1,0,9);print(f'{sd} stop {w}: average R by tenth of the forecast, lowest to highest',' '.join(f'{r[g][b==i].mean():+.2f}' for i in range(10)))
    def trades(w,thr,top,sides=('long','short'),mode='abs'):
        res=[];last={};st_=np.flatnonzero(np.r_[True,t[1:]!=t[:-1]]);en=np.r_[st_[1:],len(t)]
        for a,b in zip(st_,en):
            if yr[a] not in ys:continue
            c=[]
            for sd in sides:
                p=Z[f'{sd}_{w}'][a:b];c+=[(float(p[i]),a+i,sd) for i in np.argsort(-p)[:top*2] if p[i]>thr]
            c.sort(reverse=True);n=0
            for pp,i,sd in c:
                if n>=top:break
                if t[i]<last.get(sym[i],0):continue
                last[sym[i]]=t[i]+24;res.append((i,sd));n+=1
        return res
    for w in(3,1.5):
        for thr in(.05,.1,.2):
            for top in(1,3):
                T=trades(w,thr,top);i=np.array([x[0] for x in T],int);r=np.array([Y[(x[1],w)][x[0]] for x in T]);print(f'stop {w}, forecast over {thr}, best {top} each 4 h:',st(i,r))
                for sd in('long','short'):
                    q=np.array([x[1]==sd for x in T],bool)
                    if len(T):print(f'      {sd}s',st(i[q],r[q]))
    if len(sys.argv)>3: # the fixed rule in detail
        T=trades(1.5,.2,3);i=np.array([x[0] for x in T]);sd=np.array([x[1] for x in T]);r=np.array([Y[(b,1.5)][a] for a,b in T]);h=np.array([hold[b][a] for a,b in T]);print('\nFIXED RULE',st(i,r))
        end=np.sort(np.arange(len(i)));o=np.argsort(t[i]);c=np.cumsum(r[o]);print('worst fall',f'{(np.maximum.accumulate(np.r_[0,c])-np.r_[0,c]).max():.0f}R','days with a trade',len(np.unique(t[i]//24)),'most entries in 24 h',max(((t[i]>a-24)&(t[i]<=a)).sum() for a in np.unique(t[i])))
        q=(yr[i]-2020)*4+((t[i].astype('datetime64[h]').astype('datetime64[M]').astype(int)%12)//3);print('by quarter',' '.join(f'{r[q==v].sum():+.0f}' for v in np.unique(q)))
        rg=np.random.default_rng(3);groups=[np.flatnonzero(t==v) for v in np.unique(t)];gi={v:g for v,g in zip(np.unique(t),groups)};s=[]
        for _ in range(300):s.append(sum(Y[(b,1.5)][rg.choice(gi[t[a]])] for a,b in T))
        s=np.array(s);print(f'random coins, same moments and sides: middle {np.median(s):+.0f}R, beats {100*(s<r.sum()).mean():.0f}% of 300')
        cost=[.0014*k for k in(1,)];
        for cap in(1,2,3,5):
            op=[];k=[]
            for j in o:
                op=[e for e in op if e>t[i[j]]]
                if len(op)<cap:op.append(t[i[j]]+h[j]);k.append(j)
            k=np.array(k);cc=np.cumsum(r[k]);print(f'at most {cap} open: ',st(i[k],r[k]),f'fall {(np.maximum.accumulate(np.r_[0,cc])-np.r_[0,cc]).max():.0f}R')
