# PLAN24.md. python3 rise24.py
import numpy as np,sys,time,os,json
sys.argv=[sys.argv[0],'x'];import prem21 as P;from prem21 import *
al,X=table();X=X[np.argsort(X[:,0],kind='stable')];t=X[:,0].astype(int);h=lambda s:int(np.datetime64(s+'T00','h').astype(int));Y0,Y1,Y2=W0,h('2025-01-01'),h('2026-12-01');k=t<Y2;X=X[k];t=t[k];n=len(X);P.AT=AT=N.index('atr');c=lambda s:X[:,N.index(s)]
u,f=np.unique(t,return_index=True);cnt=np.diff(np.r_[f,n]);gs=list(zip(f,np.r_[f[1:],n]));inv=np.repeat(np.arange(len(u)),cnt)
def rank(x):
    ok=np.isfinite(x);o=np.lexsort((np.where(ok,x,np.inf),inv));r=np.empty(n);r[o]=np.arange(n)-np.repeat(f,cnt);q=np.add.reduceat(ok.astype(int),f)[inv];r=r/np.maximum(1,q-1);r[~ok|(q<20)]=np.nan;return r
r7,r1,r4,cr,vo=rank(c('ret7d')),rank(c('ret24h')),rank(c('ret4h')),rank(c('crowd')),rank(c('atr'));br=(np.add.reduceat((c('ret7d')>0).astype(float),f)/cnt)[inv]
ST={'BTC over 200 h':c('btcTrend')>0,'BTC up 7 days':c('btc7d')>0,'60% of coins up':br>.6};ST['all three']=ST['BTC over 200 h']&ST['BTC up 7 days']&ST['60% of coins up']
nan=np.nan;rg=np.random.default_rng(2);SE={'strongest 7 days':np.where(r7>=.8,-r7,nan),'strongest 24 h':np.where(r1>=.8,-r1,nan),'strong, dipped':np.where((r7>=.8)&(r4<=1/3),r4,nan),'fewest long':np.where(cr<=.2,cr,nan)}
wild=acct(X,t,gs,np.where((cr>=.8)&(vo>=.75),-cr,nan),3,H=7)
# Bitcoin from its own 15m candles, same exits
bt={}
for d in('y22/',''):
    U=json.load(open(S+d+'m15/uni.json'))['M'];q=[]
    for i,m in enumerate(U):
        p=f'{S}{d}m15/BTCUSDT-{i}.bin'
        if os.path.exists(p):a=np.fromfile(p,np.float32).reshape(-1,11).astype(float);[bt.__setitem__(int(m//900000)+j,a[j,:4]) for j in range(len(a)) if a[j,3]>0]
fu=[]
for p in('fut/BTCUSDT.fund',):
    if os.path.exists(S+p):fu=json.load(open(S+p))
ft=np.array([x[0]/3.6e6 for x in fu]) if fu else np.zeros(0);fr=np.r_[0,np.cumsum([x[1] for x in fu])]
kb=sorted(bt);hb={}
for q in kb:
    b=bt[q];z=hb.get(q//4)
    if z is None:hb[q//4]=[b[0],b[1],b[2],b[3]]
    else:z[1]=max(z[1],b[1]);z[2]=min(z[2],b[2]);z[3]=b[3]
at={};a=0;pc=None
for i,q in enumerate(sorted(hb)):
    o,H_,L_,C_=hb[q];tr=H_-L_ if pc is None else max(H_-L_,abs(H_-pc),abs(L_-pc));a=(a*i+tr)/(i+1) if i<24 else a+(tr-a)/24;pc=C_;at[q]=a
def btc(q):
    if q-1 not in at or q*4 not in bt:return None
    e=bt[q*4][0];R=max(3*at[q-1]/e,.006);st=-1;tp=0;got=0;left=1
    for j in range(96):
        b=bt.get(q*4+j)
        if b is None:continue
        g=lambda x:(x/e-1)/R
        if g(b[2])<=st:got+=left*min(st,g(b[0]));left=0;break
        while tp<3 and g(b[1])>=tp+1:tp+=1;got+=tp/3;left-=1/3
        if tp==3:break
        st=tp-1
        if j==95:got+=left*g(b[3])
    e1=q+(j+1)/4;F=fr[np.searchsorted(ft,e1,'right')]-fr[np.searchsorted(ft,q+.02)];return got-(.0014+F)/R,(j+1)/4,R
def btcrun(m,cost=1):
    T=[];free=-1
    for x,(a,b) in enumerate(gs):
        if m[a] and u[x]>=free:
            z=btc(int(u[x]))
            if z:T.append((a,int(u[x]),u[x]+z[1],z[0]-(cost-1)*.0014/z[2]));free=u[x]+24
    return T
D=[]
for sn,m in ST.items():
    for en,o in SE.items():oo=np.where(m,o,nan);D.append((en,sn,acct(X,t,gs,oo,2,H=6),oo))
    TS=[acct(X,t,gs,np.where(m,rg.random(n),nan),2,H=6) for _ in range(5)];D.append(('any coin',sn,TS,None));D.append(('Bitcoin',sn,btcrun(m),m))
def S2(T,a,b):
    if isinstance(T[0],list):z=[st(q,a,b) for q in T];return tuple(np.mean([x[i] for x in z],0) for i in range(5))
    return st(T,a,b)
D.sort(key=lambda d:-S2(d[2],Y0,Y1)[1] if S2(d[2],Y0,Y1)[2]>=200 else 99);ys=[h(f'{y}-01-01') for y in range(2022,2027)]+[Y2]
print(n,'setups; share of time rising:',{k:round(float(np.mean(m[f])),2) for k,m in ST.items()},'| BTC funding records',len(fu));print('buy what          while             2022-24            | by year 2022..26')
for d in D:x=S2(d[2],Y0,Y1);print(f'{d[0]:17s} {d[1]:16s} {x[0]:+5.0f}R {x[2]:5.0f} tr t {x[1]:4.1f} | '+' '.join('%+4.0f'%S2(d[2],a,b)[0] for a,b in zip(ys,ys[1:])))
d=D[0];p=S2(d[2],Y1,Y2);g2=[g for g in gs if t[g[0]]>=Y1]
if d[0]=='Bitcoin':dc=st(btcrun(d[3],2),Y1,Y2)[0];bt_=100.;z=[0]
elif d[0]=='any coin':dc=nan;bt_=0;z=[0]
else:
    dc=st(acct(X,t,gs,d[3],2,2,H=6),Y1,Y2)[0];pool=np.isfinite(r7);z=np.array([st(acct(X,t,g2,d[3],2,1,rg,pool,6),Y1,Y2)[0] for _ in range(200)]);bt_=100*np.mean(z<p[0])
T=d[2] if not isinstance(d[2][0],list) else d[2][0];both=[(a,b,c_,r) for a,b,c_,r in wild]+[(a,b,c_,r/2) for a,b,c_,r in T];w1,w2=st(wild,Y1,Y2),st(both,Y1,Y2);w01,w02=st(wild,Y0,Y1),st(both,Y0,Y1)
print(f'\nPICK buy {d[0]} while {d[1]}: 2025-26 {p[0]:+.0f}R {p[2]:.0f} tr t {p[1]:.1f} fall {p[3]:.0f}; double costs {dc:+.0f}R; random coins middle {np.median(z):+.0f}R, beats {bt_:.0f}%; link with Wild {np.corrcoef(p[4],w1[4])[0,1]:.2f}')
print(f'Wild alone | with half: 2022-24 {w01[0]:+.0f}R t {w01[1]:.1f} fall {w01[3]:.0f} | {w02[0]:+.0f}R t {w02[1]:.1f} fall {w02[3]:.0f}; 2025-26 {w1[0]:+.0f}R t {w1[1]:.1f} fall {w1[3]:.0f} | {w2[0]:+.0f}R t {w2[1]:.1f} fall {w2[3]:.0f}')
m=[p[0]>0 and p[1]>=1.5,dc>0,bt_>=95,w2[1]>w1[1] and w2[3]<=w1[3]];print('MARKS',[bool(x) for x in m],'PASS' if all(m) else 'FAILED')
# second count of the pick
if d[3] is not None and d[0]!='Bitcoin':
    L=[];n2=0;s2=0.
    for x,(a,b) in enumerate(gs):
        for i in sorted((i for i in range(a,b) if d[3][i]==d[3][i]),key=lambda i:d[3][i]):
            if len([1 for y in L if y[1]>u[x]])>=3:break
            if any(y[2]==X[i,1] and u[x]-y[0]<24 for y in L):continue
            L=[y for y in L if u[x]-y[0]<48];L.append((u[x],u[x]+X[i,6],X[i,1]));n2+=1;s2+=X[i,2]
    print('second count',n2,round(s2,3),'first',len(d[2]),round(sum(y[3] for y in d[2]),3))
