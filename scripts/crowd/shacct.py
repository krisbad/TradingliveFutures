import numpy as np,json
z=np.load('sh15/ev.npz');h,tr,sy,Y,H,XX,yr=[z[k] for k in('h','tr','sy','Y','H','XX','yr')]
N=json.load(open('m15/ml.names.json'));c=XX[:,N.index('crowd')-8];w=XX[:,N.index('atr')-8];f=(c>=.8)&(w>=.75);T=sorted(set(tr),key=lambda s:int(s.split()[0]));mc=XX[:,-9];hi=mc>=np.nanquantile(mc[yr<=2024],2/3);Y5=range(2022,2027)
P=lambda g,e:f'{np.nanmean(Y[g,e]):+.3f} ['+' '.join(f'{np.nanmean(Y[g&(yr==y),e]):+.2f}' if (g&(yr==y)).any() else '-' for y in Y5)+']'
print('WILD + CROWD LONG at each trigger, A | B')
for t in T:g=(tr==t)&f;print(f'{t:34s}{g.sum():5d} {P(g,0)} | {P(g,1)}')
print('\nBOT-LIKE shorts, SAME trades: tight | wide stop');g=(tr=='1 bot-like');b=g&np.isfinite(Y).all(1);print(g.sum(),b.sum(),P(b,0),'|',P(b,1));d=Y[b,1]-Y[b,0];wk=((h[b]+72)//168).astype(int);v=np.bincount(wk-wk.min(),d-d.mean());print('gain %.3f t %.1f'%(d.mean(),d.mean()/(np.sqrt((v**2).sum())/len(d))));only=g&~np.isfinite(Y[:,0]);print('only possible with wide stop',only.sum(),P(only,1));only=g&~np.isfinite(Y[:,1]);print('only possible with tight stop',only.sum(),P(only,0))
def acct(m,e,cap=3,hrs=24):
    i=np.flatnonzero(m&np.isfinite(Y[:,e]));i=i[np.argsort(h[i],kind='stable')];op=[];last={};K=[]
    for j in i:
        op=[x for x in op if x>h[j]]
        if len(op)>=cap or last.get(sy[j],-1)>h[j]:continue
        op.append(h[j]+H[j,e]);last[sy[j]]=h[j]+hrs;K.append(j)
    K=np.array(K);r=Y[K,e];cu=np.r_[0,np.cumsum(r[np.argsort(h[K]+H[K,e])])];w=((h[K]+72)//168).astype(int);v=np.bincount(w-w.min(),r-r.mean())
    return ' '.join(f'{r[yr[K]==y].sum():+.0f}/{(yr[K]==y).sum()}' for y in Y5)+f' | {r.sum():+.0f}R {len(r)} tr {r.mean():+.3f} t {r.mean()/(np.sqrt((v**2).sum())/len(r)):.1f} won {100*(r>0).mean():.0f}% fall {(np.maximum.accumulate(cu)-cu).max():.0f}R'
tri=tr=='4 triangle';us=tr=='9 US open range break'
print('\nAS AN ACCOUNT, at most 3 open, one per coin per 24 h')
for n,m,e in(('bot-like tight',g,0),('bot-like wide',g,1),('triangle + wild crowd long, wide',tri&f,1),('any 15m short trigger + wild crowd long, wide',f&~np.isin(tr,['0 random entry']),1),('random time + wild crowd long, wide',f&(tr=='0 random entry'),1),('US open break, market crowd high, wide',us&hi,1),('US open break, wide',us,1)):print(f'{n:48s}',acct(m,e))
