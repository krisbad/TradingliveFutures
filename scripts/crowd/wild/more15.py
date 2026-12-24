import clean,clean11
from two11 import *
F='/tmp/claude-0/s/494995305818/scratchpad/flt/'
A,B,AB=clean11.cands2(0,40,1),clean11.cands2(40,80,1),clean11.cands2(0,80,1)
TWO=sorted(A+B,key=lambda c:c[0]) # stable: at one moment the big coins first
U={'1-40':A,'1-80 one list':AB,'1-40 + 41-80':TWO};OP=[2,3,4,6,8,999]
json.dump(U,open(F+'more15.json','w'))
def acct(C,n):
    op=[];last={};T=[];mx=0
    for t,h,s,r in C:
        op=[e for e in op if e>t]
        if len(op)>=n or last.get(s,0)>t:continue
        op.append(t+h*H);last[s]=t+max(24,h)*H;T.append((t+h*H,r,s));mx=max(mx,len(op))
    return sorted(T),mx
t0=min(c[0] for c in TWO);w0=int(t0//W);nw=int(max(c[0]+c[1]*H for c in TWO)//W)-w0+1
def weeks(T):
    x=np.zeros(nw)
    for e,r,_ in T:x[int(e//W)-w0]+=r
    return x
YR=np.array([1970+int(np.datetime64(int((w0+i)*W+W/2),'ms').astype('datetime64[Y]').astype(int)) for i in range(nw)]);MO=np.array([int(np.datetime64(int((w0+i)*W+W/2),'ms').astype('datetime64[M]').astype(int))%12 for i in range(nw)])
P=YR<=2024;Q=YR>=2025;HY=(YR-2022)*2+(MO>=6);ts=lambda x:x.mean()/x.std()*len(x)**.5
R={(u,n):acct(C,n) for u,C in U.items() for n in OP};WK={k:weeks(v[0]) for k,v in R.items()};L=('1-40',3);b=WK[L];rg=np.random.default_rng(5)
nb=nw//4;I=rg.integers(0,nb,(4000,nb))
print('version, most open | trades | R by year 2022..26 = total, fall | t 2022-24, 2025-26 | at equal ups/downs: stake x, 2022-24, 2025-26, fall | half-years better, luck | balance at 1% live risk')
O={}
for k,(T,mx) in R.items():
    x=WK[k];f=b.std()/x.std();d=x*f-b;bl=d[:nb*4].reshape(nb,4).sum(1);hy=sum(d[HY==h].sum()>1e-9 for h in range(10));O[k]=(ts(x[P]),ts(x[Q]),(x*f)[Q].sum(),hy)
    print(f"{k[0]:14s} {str(k[1]).replace('999','any'):>3s} {mx:3d} | {len(T):5d} | "+' '.join('%+4.0f'%x[YR==y].sum() for y in range(2022,2027))+f" = {x.sum():+5.0f}R {fall([q[:2] for q in T]):3.0f} | {ts(x[P]):4.1f} {ts(x[Q]):4.1f} | {f:4.2f} {(x*f)[P].sum():+4.0f} {(x*f)[Q].sum():+4.0f} {f*fall([q[:2] for q in T]):3.0f} | {hy:2d}/10 {100*(bl[I].sum(1)<=0).mean():3.0f}% | ${64/f:.0f}")
p=max(O,key=lambda k:O[k][0]);o,l=O[p],O[L]
print('PICK on 2022-24:',p,'| 2025-26 t %.1f against %.1f, R %+.0f against %+.0f, half-years %d ->'%(o[1],l[1],o[2],l[2],o[3]),'the live version itself' if p==L else 'PASS' if o[1]>l[1] and o[2]>l[2] and o[3]>=6 else 'FAIL')
# part 2
T=R[L][0];nb=nw//4;BL=[[] for _ in range(nb+1)]
for e,r,_ in T:BL[(int(e//W)-w0)//4].append(r)
BL=[np.array(x) for x in BL[:nb]];m=np.mean([q[1] for q in T]);J=rg.integers(0,nb,(4000,13));LIM=[15,20,25,30,35,40,50]
print('\nLOSS LIMIT, live version, %d trades, %+.3fR a trade, real fall %.0fR. Chance to hit it within 12 months, and average R at the end of the year with the limit | without'%(len(T),m,fall([q[:2] for q in T])))
for nm,g in(('full edge',1),('half edge',.5),('no edge',0),('turned around',-1)):
    hit={l:0 for l in LIM};end={l:0. for l in LIM};fr=0.
    for j in J:
        c=np.cumsum(np.concatenate([BL[i] for i in j])-(1-g)*m);dd=np.maximum.accumulate(np.r_[0,c])[1:]-c;fr+=c[-1]
        for l in LIM:
            z=np.flatnonzero(dd>=l)
            if len(z):hit[l]+=1;end[l]+=c[z[0]]
            else:end[l]+=c[-1]
    print(f'{nm:14s}',' '.join(f'{l}R {100*hit[l]/4000:3.0f}% {end[l]/4000:+4.0f}R;' for l in LIM),'| %+.0fR'%(fr/4000))
