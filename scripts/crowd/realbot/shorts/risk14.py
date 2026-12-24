import clean,clean11
from two11 import *
clean.drop();w=cut(clean11.cands2(0,40,1));Z=21
def two(i,drop=None,dropw=None): # side by side as built: the day stop belongs to the 15m bot alone
    t0=T0[i];end=t0+80*D8
    EV=[(q[0]+1,1,k,q) for k,q in enumerate(D[i]['LIVE NOW']) if q[6]>=3e7 and not(drop is not None and drop[k]<.1)]+[(c[0],0,k,c) for k,c in enumerate(w[i]) if not(dropw is not None and dropw[k]<.1)]
    EV.sort(key=lambda x:x[:3]);op=[];seen=set();last={};dr={};K=[]
    for now,kind,_,q in EV:
        n=[]
        for o in op:
            if o[0]>now:n.append(o)
            elif o[4]:dr[o[0]//D8]=dr.get(o[0]//D8,0)+o[3]
        op=n;d=now//D8;me=[o for o in op if o[4]==kind]
        if kind:
            e,s,r,b=q[1]+1,q[2],q[3],q[5]
            if dr.get(d,0)<=-2 or (s,d) in seen or len(me)>=6 or(me and sum(o[2] for o in me)+b>4.8+1e-9) or any(o[1]==s for o in op):continue
            seen.add((s,d));op.append((e,s,b,r,1));K.append((e,r,1,s))
        else:
            t,h,s,r=q
            if len(me)>=3 or last.get(s,0)>now or any(o[1]==s for o in op):continue
            last[s]=now+max(24,h)*H;e=now+h*H;op.append((e,s,0,r,0));K.append((e,r,0,s))
    return sorted(K)
KK=[]
for z in range(Z):
    rg=np.random.default_rng(100+z);L=[]
    for i in range(18):
        a,b=rg.random(len(D[i]['LIVE NOW'])),rg.random(len(w[i]));L.append(two(i,*((a,b) if z else (None,None))))
    KK.append(L)
json.dump({'live':[d['LIVE NOW'] for d in D],'wild':w},open('risk14.json','w'))
print('every trade:',{n:(sum(q[2]==v for L in KK[0] for q in L),round(sum(q[1] for L in KK[0] for q in L if q[2]==v),2)) for n,v in(('15m',1),('wild',0))})
order=sorted(range(18),key=lambda i:T0[i]);PER={'2022-24':[i for i in order if G[i]!=1],'2025-26':[i for i in order if G[i]==1],'all':order}
def tot(v,g):return np.mean([sum(q[1] for i in PER[g] for q in L[i] if q[2]==v) for L in KK])
print('average of 21 runs, R:',{g:('15m %+.0f'%tot(1,g),'wild %+.0f'%tot(0,g)) for g in PER})
def wf(L,g): # worst fall of wild in R
    c=np.cumsum([0]+[q[1] for i in PER[g] for q in L[i] if q[2]==0]);return (np.maximum.accumulate(c)-c).max()
print('wild alone part, worst fall in R (loss limit is 25): %.0f, most %.0f'%(np.mean([wf(L,'all') for L in KK]),max(wf(L,'all') for L in KK)))
def path(a,b,g):
    e=[];f=[]
    for L in KK:
        r=np.array([(a if q[2] else b)*q[1] for i in PER[g] for q in L[i]]);c=np.r_[0,np.cumsum(np.log1p(np.maximum(r,-.95)))];e.append(100*np.exp(c[-1]));f.append(100*(1-np.exp(c-np.maximum.accumulate(c))).max())
    return np.median(e),np.mean(f)
B={} # 4-week blocks: arrays of (R, is15)
def blocks(g):
    out=[]
    for L in KK:
        for i in PER[g]:
            P=[[],[],[]]
            for q in L[i]:P[min(2,int((q[0]-T0[i])//(4*W)))].append((q[1],q[2]))
            out+=[np.array(p).reshape(-1,2) for p in P]
    return out
def boot(g,edge,A,N=4000):
    if g not in B:B[g]=blocks(g)
    X=B[g];Y=np.concatenate(X);m=[Y[Y[:,1]==k,0].mean() for k in(0,1)];rg=np.random.default_rng(5);I=rg.integers(0,len(X),(N,13));o={}
    for a,b in A:
        S=np.zeros(len(X));M=np.zeros(len(X))
        for j,x in enumerate(X):
            if not len(x):continue
            k=x[:,1]==1;r=x[:,0]-(1-edge)*np.where(k,m[1],m[0]);c=np.cumsum(np.log1p(np.maximum(np.where(k,a,b)*r,-.95)));S[j]=c[-1];M[j]=min(0,c.min())
        s=S[I];c=np.cumsum(s,1);lo=(np.c_[np.zeros(N),c[:,:-1]]+M[I]).min(1);o[a,b]=(100*np.exp(np.median(c[:,-1])),100*(c[:,-1]<0).mean(),100*(lo<np.log(.5)).mean())
    return o
A=[(a/100,b/100) for a in(0,.25,.5,1,1.5,2.5) for b in(0,.5,1,2) if a or b]
F,Hf=boot('all',1,A),boot('all',.5,A);P=boot('2022-24',.5,A)
print('\n15m% wild% | $100 through 2022-24, fall | 2025-26, fall | next 12 months, all years: full edge middle, loss, halved | half edge middle, loss, halved | 2022-24 only, half edge: middle, halved')
for a,b in A:
    x,y=path(a,b,'2022-24'),path(a,b,'2025-26');print('%4.2f %4.1f | $%4.0f %3.0f%% | $%4.0f %3.0f%% | $%4.0f %3.0f%% %3.0f%% | $%4.0f %3.0f%% %3.0f%% | $%4.0f %3.0f%%'%(100*a,100*b,*x,*y,*F[a,b],*Hf[a,b],P[a,b][0],P[a,b][2]))
ok=[k for k in A if P[k][2]<=10];p=max(ok,key=lambda k:P[k][0]);x,y=path(*p,'2025-26'),path(.025,0,'2025-26')
print('\n1. PICK on 2022-24: 15m %.2f%%, wild %.1f%%. On 2025-26: $%.0f fall %.0f%% against 15m 2.5%% alone $%.0f fall %.0f%% -> %s'%(100*p[0],100*p[1],*x,*y,'PASS' if x[0]>y[0] and x[1]<y[1] else 'FAIL'))
print('2. mix against wild alone at the same worst fall (money at the end)');g2=np.arange(.001,.081,.0005);AL={g:[path(0,b,g) for b in g2] for g in('2022-24','2025-26')};win=0
for a,b in A:
    if not(a and b):continue
    o=[];
    for g in AL:
        m,f=path(a,b,g);j=np.argmin([abs(z[1]-f) for z in AL[g]]);o.append((m,AL[g][j][0],f,100*g2[j]))
    t=all(q[0]>q[1] for q in o);win+=t;print('  15m %.2f wild %.1f: '%(100*a,100*b)+' | '.join('$%.0f against $%.0f (fall %.0f%%, wild at %.1f%%)'%q for q in o),'BETTER in both' if t else '')
print('mixes better in both periods:',win,'of 15')
