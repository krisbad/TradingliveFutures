import clean,clean11
from two11 import *
F='/tmp/claude-0/s/494995305818/scratchpad/flt/';M='/tmp/claude-0/s/494995305818/scratchpad/m15/';no=clean.no
M2=M.replace('/m15/','/y22/m15/');cr={**json.load(open(M2+'crowdrank.json')),**json.load(open(M+'crowdrank.json'))};rk={}
def rank(t,s):
    g=int(t//144e5*144e5)
    if g not in rk:
        d=cr.get(str(g)) or {};a=sorted((v,k) for k,v in d.items() if k not in no and v is not None);rk[g]={k:i/(len(a)-1) for i,(v,k) in enumerate(a)} if len(a)>=20 else {}
    return rk[g].get(s)
ev=[]
EV={}
for d in(M2,M):
    for p in range(4):
        for e in json.load(open(d+f'dy-{p}.json')):
            if e[1]==1 and e[3] not in no and e[0] in('6 very big candle 4h','0 random 4h'):EV[e[0],e[2],e[3]]=e
ev=[e for e in EV.values() if e[0][0]=='6'];ys=lambda e:1970+int(np.datetime64(int(e[2]),'ms').astype('datetime64[Y]').astype(int));print('all big candles by year',{v:sum(ys(e)==v for e in ev) for v in range(2021,2027)})
raw=[e for e in ev if e[4] is not None and e[4]<=.25];print('old ranks, stocks out:',len(raw),'trades %+.1fR'%sum(e[7][1][0] for e in raw))
BIG=[(x[0],)+x[3:] for x in sorted((int(e[2]),rank(e[2],e[3]),int(e[2]),e[7][1][1]*.25,e[3],e[7][1][0]) for e in ev if (lambda r:r is not None and r<=.25)(rank(e[2],e[3])) and e[2]>=1640995200000)] # fewest longs first, as live
BIG.sort(key=lambda c:c[0])
print('ranks worked out again:',len(BIG),'trades %+.1fR, no limit on open trades'%sum(e[3] for e in BIG))
WILD=clean11.cands2(0,40,1);json.dump({'wild':WILD,'big':BIG},open(F+'pair16.json','w'))
def acct(sw,sb):
    E=([(c[0],0,k,c) for k,c in enumerate(WILD)] if sw else [])+([(c[0],1,k,c) for k,c in enumerate(BIG)] if sb else []);E.sort(key=lambda x:x[:3]);op=[];last={};T=[]
    for t,k,_,(_,h,s,r) in E:
        op=[o for o in op if o[0]>t]
        if sum(o[2]==k for o in op)>=3 or any(o[1]==s for o in op) or last.get((k,s),0)>t:continue
        op.append((t+h*H,s,k));last[k,s]=t+max(24,h)*H;T.append((t+h*H,r*(sb if k else sw),k))
    return sorted(T)
t0=min(c[0] for c in WILD);w0=int(t0//W);nw=int(max(c[0]+c[1]*H for c in WILD+BIG)//W)-w0+1
def wk(T):
    x=np.zeros(nw)
    for e,r,_ in T:x[int(e//W)-w0]+=r
    return x
D8s=[np.datetime64(int((w0+i)*W+W/2),'ms') for i in range(nw)];YR=np.array([1970+int(d.astype('datetime64[Y]').astype(int)) for d in D8s]);MO=np.array([int(d.astype('datetime64[M]').astype(int))%12 for d in D8s]);P=YR<=2024;Q=YR>=2025;HY=(YR-2022)*2+(MO>=6);ts=lambda x:x.mean()/x.std()*len(x)**.5
A={'wild alone':(1,0),'big candle alone':(0,1),'wild + big half (the mark)':(1,.5),'both full':(1,1),'both half':(.5,.5)};R={n:acct(*v) for n,v in A.items()};X={n:wk(T) for n,T in R.items()};b=X['wild alone'];o={}
def money(T,k):
    c=np.r_[0,np.cumsum([np.log1p(max(k*q[1],-.95)) for q in T])];return 100*np.exp(c[-1]),100*(1-np.exp(c-np.maximum.accumulate(c)).min())
m0,f0=money(R['wild alone'],.01)
print('\nversion | trades | R 2022..26 = total, fall | weekly t 2022-24, 2025-26, all | equal ups/downs: 2022-24, 2025-26, half-years better | $100 over 5 years at the fall of wild alone at 1% risk')
for n,x in X.items():
    T=R[n];f=b.std()/x.std();d=x*f-b;hy=sum(d[HY==h].sum()>1e-9 for h in range(10));o[n]=(ts(x[P]),ts(x[Q]),hy);g=[(money(T,k),k) for k in np.arange(.001,.06,.0005)];(m,ff),k=min(g,key=lambda z:abs(z[0][1]-f0))
    print(f"{n:27s} {len(T):5d} | "+' '.join('%+4.0f'%x[YR==y].sum() for y in range(2022,2027))+f" = {x.sum():+5.0f}R {fall([q[:2] for q in T]):3.0f} | {ts(x[P]):4.1f} {ts(x[Q]):4.1f} {ts(x):4.1f} | {(x*f)[P].sum():+4.0f} {(x*f)[Q].sum():+4.0f} {hy:2d}/10 | ${m:.0f} at {100*k:.2f}% (fall {ff:.0f}%)")
w,g=b,X['big candle alone'];lo=w<0;top=np.argsort(w)[:26]
print('\nlink of the weeks %.2f (2022-24 %.2f, 2025-26 %.2f) | in the %d weeks wild lost: big %+.2fR a week, won %d%% of them; in weeks wild won %+.2fR | wild\'s 26 worst weeks %+.0fR, big then %+.0fR'%(np.corrcoef(w,g)[0,1],np.corrcoef(w[P],g[P])[0,1],np.corrcoef(w[Q],g[Q])[0,1],lo.sum(),g[lo].mean(),100*(g[lo]>0).mean(),g[w>0].mean(),w[top].sum(),g[top].sum()))
a,c=o['wild + big half (the mark)'],o['wild alone'];print('MARK: t %.2f against %.2f | %.2f against %.2f | half-years %d ->'%(a[0],c[0],a[1],c[1],a[2]),'PASS' if a[0]>c[0] and a[1]>c[1] and a[2]>=6 else 'FAIL')
for q in(0,1):print('count',['wild','big'][q],sum(z[2]==q for z in R['both full']),'%.2f'%sum(z[1] for z in R['both full'] if z[2]==q))
