# PLAN21.md: futures against spot price. python3 prem21.py dl | python3 prem21.py
import sys,os,io,json,re,zipfile,urllib.request,urllib.parse,time,numpy as np
from concurrent.futures import ThreadPoolExecutor
S='/tmp/claude-0/s/494995305818/scratchpad/';N=json.load(open(S+'m15/ml.names.json'));K=len(N);no=set(open(S+'notcoin.txt').read().split());M0=np.datetime64('2021-11','M')
def names(d):return [s for s in dict.fromkeys(re.sub(r'-\d+\.bin$','',f) for f in os.listdir(S+d+'m15') if f.endswith('.bin'))]
def rows():
    O=[]
    for d in('y22/',''):
        X=np.concatenate([np.fromfile(f'{S}{d}m15/ml-{p}.f32',dtype=np.float32).reshape(-1,K) for p in range(4)]);O.append((d,X))
    return O
SY={d:json.load(open(S+f'prem/syms{i}.json')) for i,d in enumerate(('y22/',''))} if os.path.exists(S+'prem/syms1.json') else None
def table():
    al=sorted(set(SY['y22/'])|set(SY['']));ix={s:i for i,s in enumerate(al)};T=[]
    for d,X in rows():X=X[:,:].copy();X=X.astype(np.float64);X[:,1]=np.array([ix[s] for s in SY[d]])[X[:,1].astype(int)];T.append(X)
    X=np.concatenate(T);X=X[(X[:,0]>=455832)&~np.isin(X[:,1],[ix[s] for s in al if s in no])];_,u=np.unique(X[:,:2],axis=0,return_index=True);return al,X[u]
def get(a):
    s,m=a;u=f'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/futures/um/monthly/premiumIndexKlines/{urllib.parse.quote(s)}/1h/{urllib.parse.quote(s)}-1h-{m}.zip'
    for k in range(6):
        try:
            z=zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(u,timeout=30).read()));return s,[(int(l.split(',')[0])//3600000,float(l.split(',')[4])) for l in z.read(z.namelist()[0]).decode().split('\n') if l[:1].isdigit()]
        except urllib.error.HTTPError as e:
            if e.code==404:return s,None
            time.sleep(1+k)
        except Exception:time.sleep(1+k)
    raise SystemExit('no answer '+s+m)
if __name__=='__main__' and sys.argv[1:]==['dl']:
    al,X=table();t=X[:,0].astype(np.int64);J=set()
    mo=lambda h:np.asarray(h).astype('datetime64[h]').astype('datetime64[M]');J=set(zip(X[:,1].astype(int),mo(t).astype(int)))|set(zip(X[:,1].astype(int),mo(t-25).astype(int)));J=[(al[s],str(np.datetime64(int(m),'M'))) for s,m in sorted(J)];print(len(J),'files',flush=True)
    P={};miss=0;t0=time.time()
    with ThreadPoolExecutor(48) as ex:
        for i,(s,r) in enumerate(ex.map(get,J)):
            if r is None:miss+=1
            else:P.setdefault(s,{}).update(r)
            if i%1000==0:print(i,round(time.time()-t0),flush=True)
    np.savez_compressed(S+'prem/p.npz',**{s:np.array(sorted(v.items())) for s,v in P.items()});print('done, missing',miss)
W0=455832;NW=258
def acct(X,t,gs,order,col,cost=1,rnd=None,pool=None,H=None,ok=None,cap=3):
    # gs: start index of each time step; order: extremity (small = first), nan = not allowed
    op=[];rest={};T=[]
    for a,b in gs:
        q=np.flatnonzero(np.isfinite(order[a:b]))
        if not len(q):continue
        now=t[a];op=[e for e in op if e>now]
        for j in q[np.argsort(order[a:b][q],kind='stable')]:
            if len(op)>=cap:break
            i=a+j;s=X[i,1]
            if rest.get(s,-99)>now:continue
            rest[s]=now+24
            if rnd is not None:
                pl=a+np.flatnonzero(pool[a:b]);i=pl[int(rnd.random()*len(pl))]
            op.append(now+X[i,H]);T.append((i,now,now+X[i,H],X[i,col]-(cost-1)*.0014/max(3*X[i,AT],.006)))
    return T
def st(T,lo,hi):
    w=np.zeros((hi-lo)//168+1)
    for _,n,e,r in T:
        if lo<=n<hi:w[(n-lo)//168]+=r
    r=[x for x in T if lo<=x[1]<hi];c=np.cumsum([x[3] for x in sorted(r,key=lambda x:x[2])]) if r else np.zeros(1);return w.sum(),w.mean()/w.std()*len(w)**.5 if w.std()>0 else 0,len(r),(np.maximum.accumulate(np.r_[0,c])-np.r_[0,c]).max(),w
if __name__=='__main__' and not sys.argv[1:]:
    al,X=table();X=X[np.argsort(X[:,0],kind='stable')];t=X[:,0].astype(int);AT=N.index('atr');P=np.load(S+'prem/p.npz');n=len(X);G={}
    for w in(4,24):
        g=np.full(n,np.nan)
        for si,s in enumerate(al):
            m=np.flatnonzero(X[:,1]==si)
            if not len(m) or s not in P:continue
            p=P[s];h=p[:,0].astype(int);c=np.r_[0,np.cumsum(p[:,1])];a=np.searchsorted(h,t[m]-w);b=np.searchsorted(h,t[m]);g[m]=np.where(b-a>=w*.75,(c[b]-c[a])/np.maximum(1,b-a),np.nan)
        G[w]=g
    u,f=np.unique(t,return_index=True);f=np.r_[f,n];gs=list(zip(f[:-1],f[1:]))
    def rank(x):
        o=np.full(n,np.nan)
        for a,b in gs:
            v=x[a:b];k=np.flatnonzero(np.isfinite(v))
            if len(k)>=20:o[a:b][k]=np.argsort(np.argsort(v[k],kind='stable'))/(len(k)-1)
        return o
    V=rank(X[:,AT]);RG={w:rank(G[w]) for w in G};C=rank(X[:,N.index('crowd')]);Y0,Y1,Y2=W0,int(np.datetime64('2025-01-01T00','h').astype(int)),int(np.datetime64('2026-12-01T00','h').astype(int));print(n,'rows, gap known',[round(float(np.isfinite(G[w]).mean()),3) for w in G],'coins a step',round(n/len(gs),1))
    wild=np.where((C>=.8)&(V>=.75),-C,np.nan);wt=acct(X,t,gs,wild,3,H=7);print('Wild Coin Short, monthly list: 2022-24 %+.0fR t %.1f | 2025-26 %+.0fR t %.1f'%(*st(wt,Y0,Y1)[:2],*st(wt,Y1,Y2)[:2]))
    D=[]
    for side,col,H in(('short',3,7),('buy  ',2,6)):
        for end in('highest','lowest'):
            for sub in('all coins','wildest'):
                for w in(4,24):
                    r=RG[w];o=np.where((r>=.8) if end=='highest' else (r<=.2),-r if end=='highest' else r,np.nan);pool=np.isfinite(r)
                    if sub=='wildest':o=np.where(V>=.75,o,np.nan);pool&=V>=.75
                    T=acct(X,t,gs,o,col,H=H);D.append((f'{side} gap {end:7s} {sub:9s} {w:2d} h',T,o,pool,col,H,st(T,Y0,Y1)))
    D.sort(key=lambda d:-d[6][1] if d[6][2]>=300 else 99)
    print('2022-24 only:')
    for d in D:print(f'  {d[0]}  {d[6][0]:+5.0f}R {d[6][2]:5d} tr t {d[6][1]:4.1f} fall {d[6][3]:3.0f}')
    d=D[0];b=st(d[1],Y1,Y2);dc=st(acct(X,t,gs,d[2],d[4],2,H=d[5]),Y1,Y2);g2=[g for g in gs if t[g[0]]>=Y1];rg=np.random.default_rng(3);z=np.array([st(acct(X,t,g2,d[2],d[4],1,rg,d[3],d[5]),Y1,Y2)[0] for _ in range(200)]);lk=np.corrcoef(b[4],st(wt,Y1,Y2)[4])[0,1];lk0=np.corrcoef(d[6][4],st(wt,Y0,Y1)[4])[0,1]
    print(f'\nPICK {d[0]}: 2025-26 {b[0]:+.0f}R, {b[2]} tr, t {b[1]:.1f}, fall {b[3]:.0f}; double costs {dc[0]:+.0f}R; random coins middle {np.median(z):+.0f}R, beats {100*(z<b[0]).mean():.0f}%; link with Wild {lk:.2f} (2022-24 {lk0:.2f})')
    m=[b[0]>0 and b[1]>=1.5,(z<b[0]).mean()>=.95,dc[0]>0,lk<.5];print('MARKS',[bool(x) for x in m],'PASS' if all(m) else 'FAILED')
    print('\nby year, shown only (all versions, 2025-26 now seen):')
    ys=[int(np.datetime64(f'{y}-01-01T00','h').astype(int)) for y in range(2022,2027)]+[Y2]
    for d in D:print(f'  {d[0]}  '+' '.join('%+4.0f'%st(d[1],a,b)[0] for a,b in zip(ys,ys[1:])))
    # second count: plain loops, own order of work
    d=D[0];n2=0;s2=0.;L=[];by={}
    for i in range(n):
        if np.isfinite(d[2][i]) and t[i]<Y2:by.setdefault(int(t[i]),[]).append((float(d[2][i]),i))
    for q in sorted(by):
        for _,i in sorted(by[q]):
            if sum(1 for x in L if x[1]>q)>=3:break
            if any(x[2]==X[i,1] and q-x[0]<24 for x in L):continue
            L=[x for x in L if q-x[0]<48];L.append((q,q+X[i,d[5]],X[i,1]));n2+=1;s2+=X[i,d[4]]
    a=[x for x in d[1] if x[1]<Y2];print('second count',n2,round(s2,3),'first',len(a),round(sum(x[3] for x in a),3))
