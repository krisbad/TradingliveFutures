# 15m shorts: every trigger x exit x one market clue. Picked on 2022-24, then 2025 and 2026. usage: python3 shsearch.py
import json,os,re,numpy as np
N=json.load(open('m15/ml.names.json'));K=len(N);E=[];XX=[];off=0
MK={'btc4h','btc24h','btc7d','btcTrend','btcVol','btcVolRatio','hour','dow'};AV=['crowd','funding','ret24h','ret7d','oi24h','oi7d','atrRatio','buy24h','vol24h']
for d in('y22/m15','m15'):
    seen=[]
    for f in json.loads(os.popen(f"node -e \"console.log(JSON.stringify(require('fs').readdirSync('{d}')))\"").read()):
        if f.endswith('.bin'):
            s=re.sub(r'-\d+\.bin$','',f)
            if s not in seen:seen.append(s)
    seen=[s for s in seen if s!='BTCUSDT'];X=np.concatenate([np.fromfile(f'{d}/ml-{p}.f32',np.float32).reshape(-1,K) for p in range(4)]);X=X[np.argsort(X[:,0],kind='stable')];t=X[:,0].astype(int);u,st=np.unique(t,return_index=True);en=np.r_[st[1:],len(t)]
    R=np.full((len(X),K-8),np.nan,np.float32);M=np.full((len(u),len(AV)),np.nan)
    for i,(a,b) in enumerate(zip(st,en)):
        if b-a<20:continue
        x=X[a:b,8:];ok=np.isfinite(x);z=np.where(ok,x,np.inf).argsort(0).argsort(0)/np.maximum(1,ok.sum(0)-1);R[a:b]=np.where(ok,z,np.nan);M[i]=[np.nanmean(X[a:b,N.index(k)]) for k in AV]
    ix={(h,seen[int(s)]):i for i,(h,s) in enumerate(zip(t,X[:,1]))};ui={h:i for i,h in enumerate(u)};mk=[N.index(k) for k in N if k in MK]
    lo,hi=(455832,464592) if d[0]=='y' else (464592,10**9)
    for p in range(4):
        for e in json.load(open(f'{d}/sh-{p}.json')):
            h=e[2]/36e5
            if not lo<=h<hi:continue
            k=ix.get((int(h//4*4),e[3]))
            if k is None:continue
            E.append((h,e[0],e[3],e[4] if e[4] is not None else np.nan,e[5] if e[5] is not None else np.nan,e[6] or 0,e[7] or 0));XX.append(np.r_[R[k],X[k,mk],M[ui[int(h//4*4)]]])
h=np.array([e[0] for e in E]);tr=np.array([e[1] for e in E]);sy=np.array([e[2] for e in E]);Y=np.array([[e[3],e[4]] for e in E]);H=np.array([[e[5],e[6]] for e in E]);XX=np.array(XX,np.float32);yr=h.astype('datetime64[h]').astype('datetime64[Y]').astype(int)+1970
np.savez('sh15/ev.npz',h=h,tr=tr,sy=sy,Y=Y,H=H,XX=XX,yr=yr);A=yr<=2024;F=[('no clue',np.ones(len(h),bool))];nr=K-8;mkn=[N[i] for i in range(K) if N[i] in MK]
for j in range(nr):
    if N[j+8] in MK:continue
    F+=[(N[j+8]+' lowest',XX[:,j]<=.25),(N[j+8]+' highest',XX[:,j]>=.75)]
for q,n in enumerate(mkn+['market '+a for a in AV]):
    x=XX[:,nr+q]
    if n=='hour':F+=[(f'{a}:00-{a+4}:00 UTC',x==a) for a in range(0,24,4)];continue
    if n=='dow':F.append(('weekend',(x==0)|(x==6)));continue
    a,b=np.nanquantile(x[A],[1/3,2/3]);F+=[(n+' low',x<a),(n+' high',x>=b)]
c=N.index('crowd')-8;w=N.index('atr')-8;F+=[('WILD + CROWD LONG',(XX[:,c]>=.8)&(XX[:,w]>=.75)),('crowd long + weak week',(XX[:,c]>=.75)&(XX[:,N.index('ret7d')-8]<=.25)),('crowd long + funding high',(XX[:,c]>=.75)&(XX[:,N.index('funding')-8]>=.75))]
wk=((h+72)//168).astype(int);wk-=wk.min();W=wk.max()+1;T=sorted(set(tr),key=lambda s:int(s.split()[0]));rows=[];Z=[]
def st_(m,e):
    r=Y[m,e];k=np.isfinite(r);r=r[k];w=wk[m][k]
    if len(r)<30:return None
    z=np.bincount(w,r-r.mean(),W);return len(r),r.mean(),r.mean()/(np.sqrt((z**2).sum())/len(r)),z/np.sqrt((z**2).sum())
print('trades',len(h),'versions',len(T)*2*len(F));print('\nEACH SHORT SETUP, no clue: average R per year 2022..26 (2.5 ATR stop | 5 ATR stop), trades, hours held')
for t in T:
    m=tr==t;print(f'{t:34s}'+' | '.join(' '.join(f'{np.nanmean(Y[m&(yr==y),e]):+.2f}' for y in range(2022,2027)) for e in(0,1)),m.sum(),'%.0f/%.0f h'%tuple(H[m].mean(0)))
for t in T:
    for n,f in F:
        m=(tr==t)&f&A
        for e in(0,1):
            s=st_(m,e)
            if s is None or s[0]<250:continue
            ys=[np.nanmean(Y[m&(yr==y),e]) if (m&(yr==y)).any() else -9 for y in(2022,2023,2024)];rows.append((s[2],s[1],s[0],t,n,e,ys));Z.append(s[3])
Z=np.array(Z);rg=np.random.default_rng(1);mx=np.sort((rg.choice([-1.,1.],(400,W))@Z.T).max(1));print(f'\ntried {len(rows)}; best t by pure luck: middle {mx[200]:.1f}, 1 in 20 {mx[380]:.1f}')
rows.sort(reverse=True,key=lambda r:r[0]);good=[r for r in rows if min(r[6])>0]
def late(t,n,e):
    f=dict(F)[n];m=(tr==t)&f&~A;s=st_(m,e);a=[(np.nanmean(Y[m&(yr==y),e]),(m&(yr==y)).sum()) if (m&(yr==y)).any() else (0,0) for y in(2025,2026)];return s,a
print('\nBEST 15 of 2022-24 with every year plus -> 2025 | 2026 (not used to pick)')
for r in good[:15]:
    s,a=late(*r[3:6]);print(f'{r[3][:30]:31s}{r[4][:32]:33s}{"AB"[r[5]]} {r[2]:5d} tr {r[1]:+.3f} t {r[0]:.1f} ['+' '.join(f'{x:+.2f}' for x in r[6])+'] -> '+' '.join(f'{x:+.3f}/{k}' for x,k in a))
k=good[:100];l=[late(*r[3:6])[0] for r in k];l=[x[1] for x in l if x];print(f'best {len(l)}: average 2022-24 {np.mean([r[1] for r in k]):+.3f}, 2025-26 {np.mean(l):+.3f}, plus in {sum(x>0 for x in l)}')
m=[late(*r[3:6])[0] for r in rows];m=[x[1] for x in m if x];print(f'all versions in 2025-26: {np.mean(m):+.3f}, plus {np.mean(np.array(m)>0)*100:.0f}%')
print('\nWILD + CROWD LONG at each trigger, A | B: R per trade, trades, 2022..26')
f=dict(F)['WILD + CROWD LONG']
for t in T:
    g=(tr==t)&f;print(f'{t:34s}{g.sum():5d} tr '+' | '.join(f'{np.nanmean(Y[g,e]):+.3f} ['+' '.join(f'{np.nanmean(Y[g&(yr==y),e]):+.2f}' if (g&(yr==y)).any() else '-' for y in range(2022,2027))+']' for e in(0,1)))
