import sys,os,numpy as np;os.chdir('/tmp/claude-0/s/494995305818/scratchpad/mid')
S='/tmp/claude-0/s/494995305818/scratchpad/';sys.path.insert(0,S+'flt')
import json
from acc8 import D,G,T0,D8,W,tt
from lim import fall
syms=json.load(open('syms.json'));H=36e5
def cands(lo,hi): # wild coin setups: time ms, hours, coin, R, order
    X=np.concatenate([np.fromfile(f'g-{p}.f32',np.float32).reshape(-1,10) for p in range(4)]);X=X[(X[:,0]>=455832)&(X[:,2]>=lo)&(X[:,2]<hi)];X=X[np.lexsort((X[:,1],X[:,0]))];t=X[:,0].astype(np.int64);u,st,n=np.unique(t,return_index=True,return_counts=True);C=[]
    for a,s,k in zip(u,st,n):
        x=X[s:s+k];ok=np.isfinite(x[:,8])&np.isfinite(x[:,9]);x=x[ok]
        if len(x)<20:continue
        c=x[:,8].argsort(kind='stable').argsort()/(len(x)-1);w=x[:,9].argsort(kind='stable').argsort()/(len(x)-1)
        for j in sorted(np.flatnonzero((c>=.8)&(w>=.75)),key=lambda j:-x[j,8]):
            if np.isfinite(x[j,4]):C.append((int(a)*3600000,int(np.ceil(x[j,7])),syms[int(x[j,1])],float(x[j,4])))
    return C
def joint(i,wild,sl,sw,drop=None,dropw=None):
    t0=T0[i];end=t0+80*D8;EV=[(q[0]+1,1,k,q) for k,q in enumerate(D[i]['LIVE NOW']) if q[6]>=3e7 and not(drop is not None and drop[k]<.1)] if sl else []
    EV+=[(c[0],0,k,c) for k,c in enumerate(wild[i]) if not(dropw is not None and dropw[k]<.1)] if sw else []
    EV.sort(key=lambda x:x[:3]);op=[];seen=set();last={};dr={};K=[]
    for now,kind,_,q in EV:
        n=[]
        for o in op:
            if o[0]>now:n.append(o)
            else:dr[o[0]//D8]=dr.get(o[0]//D8,0)+o[3]
        op=n;d=now//D8
        if dr.get(d,0)<=-2:continue
        if kind:
            e,s,r,w=q[1]+1,q[2],q[3],q[5];me=[o for o in op if o[4]]
            if(s,d) in seen or len(me)>=6 or(me and sum(o[2] for o in me)+w>4.8+1e-9) or any(o[1]==s for o in op):continue
            seen.add((s,d));op.append((e,s,w,r*sl,1));K.append((e,r*sl,1,now,s))
        else:
            t,h,s,r=q;me=[o for o in op if not o[4]]
            if len(me)>=3 or last.get(s,0)>now or any(o[1]==s for o in op):continue
            last[s]=now+max(24,h)*H;e=now+h*H;op.append((e,s,0,r*sw,0));K.append((e,r*sw,0,now,s))
    return K
def cut(C):return [[c for c in C if T0[i]<=c[0]<T0[i]+80*D8] for i in range(18)]
def run(wild,sl,sw,Z=21):
    WK=np.zeros((18,Z,12));F=np.zeros((18,Z));N=np.zeros((18,Z));RR=np.zeros(2)
    for z in range(Z):
        rg=np.random.default_rng(100+z)
        for i in range(18):
            a,b=rg.random(len(D[i]['LIVE NOW'])),rg.random(len(wild[i]));K=joint(i,wild,sl,sw,*((a,b) if z else (None,None)))
            for q in K:
                WK[i,z,min(11,max(0,int((q[0]-T0[i])//W)))]+=q[1]
                if not z:RR[q[2]]+=q[1]
            F[i,z]=fall([q[:2] for q in K]) if K else 0;N[i,z]=len(K)
    return WK,F,N,RR
if __name__=='__main__':
    for nm,lo,hi in(('WILD COINS 1-40 (known data)',0,40),('WILD COINS 41-80 (the careful estimate)',40,80)):
        w=cut(cands(lo,hi));X={n:run(w,*v) for n,v in{'live alone':(1,0),'wild alone':(0,1),'both, half stake':(.5,.5),'both, full stake':(1,1)}.items()};b=X['live alone'][0]
        print('\n'+nm+': 2023-24 | 2025-26 | 2022, real money R')
        for n,(k,F,N,RR) in X.items():
            s=k.sum(2).mean(1);o=[s[G==q].sum() for q in(0,1,2)];T=[tt(k[G==q]) for q in(0,1,2)];e=b.std((0,2)).mean()/k.std((0,2)).mean()
            print(f"{n:18s} {o[0]:+5.0f} {o[1]:+5.0f} {o[2]:+5.0f} = {sum(o):+5.0f}R {N.sum(0).mean():5.0f}tr t {T[0]:4.1f} {T[1]:4.1f} {T[2]:4.1f} all {tt(k):4.1f} worst fall in a stretch {F.max(0).mean():3.0f}R equal ups/downs {sum(o)*e:+4.0f}R better {(s*e>b.sum(2).mean(1)+1e-9).sum()}/18  live part {RR[1]:+.0f} wild part {RR[0]:+.0f}")
        x,y=X['live alone'][0].mean(1).ravel(),X['wild alone'][0].mean(1).ravel();r=[np.corrcoef(x.reshape(18,12)[G==q].ravel(),y.reshape(18,12)[G==q].ravel())[0,1] for q in(0,1,2)]
        print('link of the weeks %.2f (%.2f | %.2f | %.2f); wild in the weeks live lost: %+.2fR a week, live won: %+.2fR; when live lost, wild won in %d%% of weeks; worst 20 live weeks %+.0fR, wild then %+.0fR'%(np.corrcoef(x,y)[0,1],*r,y[x<0].mean(),y[x>0].mean(),100*(y[x<0]>0).mean(),np.sort(x)[:20].sum(),y[np.argsort(x)[:20]].sum()))
