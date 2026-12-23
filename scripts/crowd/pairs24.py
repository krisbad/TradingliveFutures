# TWO CLUES TOGETHER for trades of 1 to 24 hours: every 4 h, each of the 40 biggest coins; clue = coin in the lowest / highest quarter of the 40 for one input, or a market condition (low / high third
# of 2022-24). All pairs, buys and shorts, stop 3 or 1.5 hourly ATR, thirds at 1/2/3R, 24 h at most, after costs and funding. Picked on 2022-24, then 2025 and 2026. usage: python3 pairs24.py
import json,numpy as np,os
D=os.path.dirname(os.path.abspath(__file__));N=json.load(open(D+'/m15/ml.names.json'));K=len(N)
X=np.concatenate([np.fromfile(f'{D}/{d}m15/ml-{p}.f32',dtype=np.float32).reshape(-1,K) for d in('y22/','') for p in range(4)]);X=X[X[:,0]>=455832];_,_u=np.unique(X[:,:2],axis=0,return_index=True);print('double rows dropped',len(X)-len(_u));X=X[_u];X=X[np.argsort(X[:,0],kind='stable')] # the 2022 and 2023 files overlap for some days
t=X[:,0].astype(np.int64);u,st,inv=np.unique(t,return_index=True,return_inverse=True);n=np.diff(np.r_[st,len(t)]);yr=(t.astype('datetime64[h]').astype('datetime64[Y]').astype(int)+1970);wk=(t+72)//168;wu,wi=np.unique(wk,return_index=True);wi=np.r_[wi,len(t)]
A=yr<=2024;mk={'btc4h','btc24h','btc7d','btcTrend','btcVol','btcVolRatio','hour','dow'};F=[];nm=[];kind=[]
for j in range(8,K):
    x=X[:,j]
    if N[j] in mk:
        if N[j]=='hour':
            for h in range(0,24,4):F.append(x==h);nm.append(f'{h}:00 UTC');kind.append(j)
        elif N[j]=='dow':F.append((x==0)|(x==6));nm.append('weekend');kind.append(j)
        else:
            q=np.nanquantile(x[A],[1/3,2/3]);F+=[x<q[0],x>=q[1]];nm+=[f'{N[j]} low',f'{N[j]} high'];kind+=[j,j]
        continue
    o=np.lexsort((np.where(np.isfinite(x),x,np.inf),inv));ok=np.isfinite(x);cnt=np.add.reduceat(ok.astype(int),st);r=np.empty(len(t));r[o]=np.arange(len(t))-np.repeat(st,n);p=r/np.maximum(1,cnt[inv]-1);ok&=cnt[inv]>=20
    F+=[ok&(p<=.25),ok&(p>=.75)];nm+=[f'{N[j]}: lowest',f'{N[j]}: highest'];kind+=[j,j]
    a=(np.add.reduceat(np.where(np.isfinite(x),x,0),st)/np.maximum(1,cnt))[inv]                      # the same input averaged over all coins = a market condition
    if N[j] in('crowd','funding','ret24h','ret7d','oi24h','oi7d','atrRatio','buy24h','vol24h'):q=np.nanquantile(a[A],[1/3,2/3]);F+=[a<q[0],a>=q[1]];nm+=[f'market {N[j]} low',f'market {N[j]} high'];kind+=[1000+j]*2
F=np.array(F).T.astype(np.float32);k=F.shape[1];kind=np.array(kind);iu=np.triu_indices(k);keep=(kind[iu[0]]!=kind[iu[1]])|(iu[0]==iu[1]);iu=(iu[0][keep],iu[1][keep]);P=len(iu[0])
Y={('long',3):X[:,2],('short',3):X[:,3],('long',1.5):X[:,4],('short',1.5):X[:,5]};W=len(wu);C=np.zeros((W,P),np.float32);S={y:np.zeros((W,P),np.float32) for y in Y}
for w in range(W):
    f=F[wi[w]:wi[w+1]];C[w]=(f.T@f)[iu]
    for y,r in Y.items():S[y][w]=(f.T@(f*r[wi[w]:wi[w+1],None]))[iu]
wy=yr[wi[:-1]];a=wy<=2024;H={}
def tt(s,c):m=s.sum(0)/np.maximum(1,c.sum(0));e=s-m*c;return m,m/np.maximum(1e-9,np.sqrt((e**2).sum(0))/np.maximum(1,c.sum(0))),e
big=(C[a].sum(0)>=1500)&((C[a]>0).sum(0)>=60);rg=np.random.default_rng(1);mx=np.zeros(200);out=[]
for y in Y:
    m,T,e=tt(S[y][a],C[a]);T[~big]=-9;out+=[(T[i],m[i],y,i) for i in np.argsort(-T)[:400]];E=e[:,big];sd=np.sqrt((E**2).sum(0));z=rg.choice([-1.,1.],(200,a.sum())).astype(np.float32)@E/sd;mx=np.maximum(mx,z.max(1))
    ok=big;print(y,'rules',ok.sum(),'plus in 2022-24',f'{100*(m[ok]>0).mean():.0f}%');m2,T2,_=tt(S[y][~a],C[~a]);q=np.argsort(-T)[:100];print('   the 100 best of 2022-24: average there %+.3f, in 2025-26 %+.3f; plus in 2025-26: %d of 100 | all rules in 2025-26 %+.3f'%(m[q].mean(),m2[q].mean(),(m2[q]>0).sum(),m2[ok].mean()))
print('best t by luck: middle %.1f, 95%% %.1f'%(np.median(mx),np.quantile(mx,.95)));out.sort(key=lambda x:-x[0]);used={};c=0
base={y:[Y[y][yr==v].mean() for v in range(2022,2027)] for y in Y}
for T,m,y,i in out:
    a1,b1=iu[0][i],iu[1][i];kk=(y[0],kind[a1]);k2=(y[0],kind[b1])
    if used.get(kk,0)>=3 or used.get(k2,0)>=3 or c>=24:continue
    used[kk]=used.get(kk,0)+1;used[k2]=used.get(k2,0)+(a1!=b1);c+=1;s=S[y][:,i];q=C[:,i]
    print(f'{T:.1f} {m:+.3f} {y[0]} stop {y[1]} | {nm[a1]} + {nm[b1]} |',' '.join(f'{s[wy==v].sum()/max(1,q[wy==v].sum()):+.3f}({q[wy==v].sum():.0f})' for v in range(2022,2027)))
np.savez(D+'/m15/pairs24.npz',nm=nm,i0=iu[0],i1=iu[1])
