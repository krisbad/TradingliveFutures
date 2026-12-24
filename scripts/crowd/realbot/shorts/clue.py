import sys;sys.path.insert(0,'/tmp/claude-0/s/494995305818/scratchpad/flt')
from sum import *
names=json.load(open(S+'/mid/syms.json'));X=np.concatenate([np.fromfile(f'{S}/mid/g-{p}.f32',np.float32).reshape(-1,10) for p in range(4)]);X=X[X[:,0]>=464000];t=X[:,0].astype(int);g=(X[:,2]//40).astype(int);X,t,g=X[g<2],t[g<2],g[g<2]
o=np.lexsort((g,t));X,t,g=X[o],t[o],g[o];u,s0=np.unique(t*10+g,return_index=True);en=np.r_[s0[1:],len(t)];R={};MK={}
for k,a,b in zip(u,s0,en):
    x=X[a:b];x=x[np.isfinite(x[:,8])]
    if len(x)<15:continue
    MK[k//10,k%10]=x[:,8].mean();c=x[:,8].argsort().argsort()/(len(x)-1);w=x[:,9].argsort().argsort()/(len(x)-1)
    for r,p,q in zip(x,c,w):R[k//10,names[int(r[1])]]=(p,q)
FN={1:'stop size',2:'ATR %',3:'volume ratio',4:'distance SMA20',5:'distance SMA50',6:'SMA20 slope',7:'3h move',8:'candle body',11:'ADX',12:'ADX change',13:'BTC move with us',14:'BTC volatility'}
rows=[]
for (d,e),T in V['BASE'].items():
    for x in T:
        h=int(x['t']/36e5//4*4);p=R.get((h,x['sym']),(np.nan,np.nan));f=x['f'] or [np.nan]*15
        rows.append((0 if d=='rb' and e<=26 else 1 if d=='rb' else 2,x['r'],x['t'],f,p,MK.get((h,0),np.nan),x['pat'],x['kind']))
G3=np.array([r[0] for r in rows]);r=np.array([q[1] for q in rows]);tt=np.array([q[2] for q in rows]);F=np.array([q[3] for q in rows],float);P=np.array([q[4] for q in rows]);mk=np.array([q[5] for q in rows]);print('trades',np.bincount(G3),'crowd known %.0f%%'%(100*np.isfinite(P[:,0]).mean()))
C={}
def qq(n,x,own=False):
    a,b=(.25,.75) if own else np.nanquantile(x[G3==0],[.25,.75]);C[n+' lowest']=x<=a;C[n+' highest']=x>=b
for i,n in FN.items():qq(n,F[:,i])
qq('coin accounts long',P[:,0],1);qq('coin wildness',P[:,1],1);qq('market accounts long',mk);C['wild + crowd long']=(P[:,0]>=.8)&(P[:,1]>=.75)
hr=(tt//36e5)%24
for a in range(0,24,4):C[f'{a}-{a+4} UTC']=(hr>=a)&(hr<a+4)
dw=(tt//864e5+4)%7;C['weekend']=(dw==0)|(dw==6)
for k in sorted({p for q in rows for p in q[6]}):C['pattern '+k]=np.array([k in q[6] for q in rows])
wk=((tt/36e5+72)//168).astype(int);wk-=wk.min();W=wk.max()+1
def s(m):
    x=r[m]
    if len(x)<40:return None
    v=np.bincount(wk[m],x-x.mean(),W);return len(x),x.mean(),x.mean()/(np.sqrt((v**2).sum())/len(x)),v/np.sqrt((v**2).sum())
Z=[];O=[]
for n,m in C.items():
    a=s(m&(G3==0))
    if a and a[0]>=100:Z.append(a[3]);O.append((n,m,a))
sg=np.random.default_rng(1).choice([-1.,1.],(400,W));mx=np.sort(np.abs(sg@np.array(Z).T).max(1));print('clues',len(O),'t by luck 1 in 20: %.1f'%mx[380]);O.sort(key=lambda x:x[2][2])
b=[s(G3==k) for k in range(3)];print('ALL SHORTS'.ljust(30),' | '.join(f'{x[0]:5d} {x[1]:+.3f}' for x in b))
for n,m,a in O:
    z=[s(m&(G3==k)) for k in(1,2)];print(n.ljust(30),f'{a[0]:5d} {a[1]:+.3f} t{a[2]:+.1f} | '+' | '.join(f'{x[0]:5d} {x[1]:+.3f} t{x[2]:+.1f}' if x else 'few' for x in z))
