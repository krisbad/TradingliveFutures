import json,numpy as np
S=json.load(open('syms.json'));X=np.concatenate([np.fromfile(f'g-{p}.f32',np.float32).reshape(-1,10) for p in range(4)]);X=X[X[:,0]>=455832];t=X[:,0].astype(int);grp=(X[:,2]//40).astype(int);R={};mkt={}
o=np.lexsort((grp,t));X,t,grp=X[o],t[o],grp[o];key=t*10+grp;u,st=np.unique(key,return_index=True);en=np.r_[st[1:],len(t)]
for k,a,b in zip(u,st,en):
    x=X[a:b];ok=np.isfinite(x[:,8]);x=x[ok]
    if len(x)<20:continue
    if k%10==0:mkt[k//10]=x[:,8].mean()
    c=x[:,8].argsort().argsort()/(len(x)-1);w=x[:,9].argsort().argsort()/(len(x)-1)
    for r,p,q in zip(x,c,w):R[(k//10,S[int(r[1])])]=(k%10,p,q)
E=[]
for p in range(12):
    for e in json.load(open(f'm15/sh-{p}.json')):
        h=e[2]/36e5;k=int(h//4*4);g=R.get((k,e[3]))
        if g is None:continue
        E.append((h,int(e[0].split()[0]),S.index(e[3]),e[4] if e[4] is not None else np.nan,e[5] if e[5] is not None else np.nan,e[6] or 0,e[7] or 0,*g,mkt.get(k,np.nan)))
E=np.array(E);np.save('fresh.npy',E);h,tr,sy=E[:,0],E[:,1].astype(int),E[:,2].astype(int);Y,H=E[:,3:5],E[:,5:7];g,c,w,mc=E[:,7],E[:,8],E[:,9],E[:,10];yr=h.astype('datetime64[h]').astype('datetime64[Y]').astype(int)+1970;Y5=range(2022,2027)
mv=np.array(list(mkt.values()));mk=np.array(list(mkt.keys()));q=np.quantile(mv[mk<482136],2/3);print('crowd level (ratio)',round(float(np.exp(q)),2))
f=(c>=.8)&(w>=.75);hi=mc>=q;P=lambda m,e:f'{m.sum():5d} tr {np.nanmean(Y[m,e]):+.3f} ['+' '.join(f'{np.nanmean(Y[m&(yr==y),e]):+.2f}' if (m&(yr==y)).any() else '-' for y in Y5)+']'
def acct(m,e,cap=3,cost=0):
    i=np.flatnonzero(m&np.isfinite(Y[:,e]));i=i[np.argsort(h[i],kind='stable')];op=[];last={};K=[]
    for j in i:
        op=[x for x in op if x>h[j]]
        if len(op)>=cap or last.get(sy[j],-1)>h[j]:continue
        op.append(h[j]+H[j,e]);last[sy[j]]=h[j]+24;K.append(j)
    K=np.array(K);r=Y[K,e];cu=np.r_[0,np.cumsum(r[np.argsort(h[K]+H[K,e])])];v=np.bincount(((h[K]+72)//168).astype(int),r-r.mean());co=np.bincount(sy[K],r)
    return ' '.join(f'{r[yr[K]==y].sum():+.0f}/{(yr[K]==y).sum()}' for y in Y5)+f' | {r.sum():+.0f}R {len(r)} tr {r.mean():+.3f} t {r.mean()/(np.sqrt((v**2).sum())/len(r)):.1f} won {100*(r>0).mean():.0f}% fall {(np.maximum.accumulate(cu)-cu).max():.0f}R, no best 10 coins {r.sum()-np.sort(co)[-10:].sum():+.0f}R'
for n,G in(('1-40 (known, check)',g==0),('41-80 FRESH',g==1),('81-120 FRESH',g==2),('41-120 FRESH, one account',g>0)):
    print('\n== '+n)
    for l,m in(('1 triangle + wild crowd long',(tr==4)&f),('  random time, wild crowd long',(tr==0)&f),('  triangle, no clue',tr==4),('2 US open break, crowd high',(tr==9)&hi),('  random time, crowd high',(tr==0)&hi)):
        m=m&G;print(f'{l:32s}{P(m,1)} || account {acct(m,1)}')
    b=(tr==1)&G&np.isfinite(Y).all(1);d=Y[b,1]-Y[b,0];v=np.bincount(((h[b]+72)//168).astype(int),d-d.mean());print('3 bot-like tight',P(b,0),'| wide',P(b,1),'| gain %+.3f t %.1f'%(d.mean(),d.mean()/(np.sqrt((v**2).sum())/len(d))))
