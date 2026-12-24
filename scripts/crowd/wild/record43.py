# PLAN43.md. python3 record43.py
import numpy as np,json
M='/tmp/claude-0/s/494995305818/scratchpad/mid/';no=set(open(M+'../notcoin.txt').read().split());sy=json.load(open(M+'syms.json'));bad=np.array([s in no for s in sy])
X=np.concatenate([np.c_[np.fromfile(f'{M}g-{p}.f32',np.float32).reshape(-1,10),np.fromfile(f'{M}top-{p}.f32',np.float32).reshape(-1,2)[:,0]] for p in range(4)]).astype(float);X=X[(X[:,0]>=455832)&~bad[X[:,1].astype(int)]];X=X[np.lexsort((X[:,2],X[:,0]))];Y=int(np.datetime64('2025-01-01T00','h').astype(int))
u,s=np.unique(X[:,0],return_index=True);G=np.split(X,s[1:]);pl=lambda v:v.argsort(kind='stable').argsort()/(len(v)-1)
def acct(Z,keep):
    op=[];rest={};T=[]
    for (t,c,r,h,_),k in zip(Z,keep):
        op=[e for e in op if e>t]
        if not k or len(op)>=3 or rest.get(c,0)>t:continue
        rest[c]=t+max(24,h);op.append(t+h);T.append((t,t+h,r))
    return T
def wk(t,r,a,b):w=np.zeros(int((b-a)//168)+1);np.add.at(w,((np.asarray(t)-a)//168).astype(int),r);return w
tt=lambda w:w.mean()/w.std()*len(w)**.5
def fall(T):c=np.cumsum([x[2] for x in sorted(T,key=lambda x:x[1])]);return (np.maximum.accumulate(np.r_[0,c])-np.r_[0,c]).max()

SL='/tmp/claude-0/s/494995305818/scratchpad/bt/bt-cache/slow/';t=X[:,0].astype(int);si=X[:,1].astype(int);D0=int(t.min())//24-900;ND=int(t.max())//24-D0+2;K=np.full((len(sy),ND),np.nan);miss=0
for i in np.unique(si):
    try:d=json.load(open(f'{SL}{sy[i]}-1d.json'))
    except FileNotFoundError:miss+=1;continue
    for r in d.get('k',d) if isinstance(d,dict) else d:
        k=r[0]//86400000-D0
        if 0<=k<ND:K[i,k]=r[4]
q=t//24-D0-1;lo=np.fmin.accumulate(K,1);cnt=np.isfinite(K).cumsum(1);old=cnt[si,q-1]>=60;nl=old&(K[si,q]<lo[si,q-1]);print('coins without daily file',miss,'| new record low in %.3f of the moments'%nl.mean())
ys=[int(np.datetime64(f'{y}-01-01T00','h').astype(int)) for y in range(2022,2027)]+[10**9];T0,T1=t.min(),t.max();S={};EX=0
# cost of a trade in R is not in the file: double costs from the stop distance, 3 hourly ATR
def grp(lo_,hi_,show):
    P=[];ex=0;NN=0
    for g in np.split(np.arange(len(X)),s_[1:]):
        g=g[lo_:hi_];g=g[np.isfinite(X[g,8])&np.isfinite(X[g,4])]
        w=g[nl[g]];o=g[old[g]&~nl[g]]
        for j in sorted(w,key=lambda j:-X[j,8]):P.append((X[j,0],X[j,1],X[j,4],np.ceil(X[j,7]),.0014/max(3*X[j,9],.006)));
        if len(w) and len(o):D.append((X[g[0],0],(X[w,4]-X[o,4].mean()).sum(),len(w)))
    return np.array(P)
s_=np.unique(X[:,0],return_index=True)[1]
for n,lo_,hi_ in(('1-40 (seen)',0,40),('41-80',40,80),('81-120',80,120)):
    D=[];z=grp(lo_,hi_,1);A=acct(z,np.ones(len(z),bool));C2=acct(np.c_[z[:,:2],z[:,2]-z[:,4],z[:,3:]],np.ones(len(z),bool));S[n]=(z,A,C2,D);r=sum(x[2] for x in A)
    age=z[:,0]%24;print(f'\n{n}: every setup {z[:,2].mean():+.3f}R ({len(z)}), first look {z[age==0,2].mean():+.3f}, later {z[age>0,2].mean():+.3f}, against other coins {sum(x[1] for x in D)/sum(x[2] for x in D):+.3f}R\n   account {r:+.0f}R {len(A)} tr {r/len(A):+.3f}R won {100*np.mean([x[2]>0 for x in A]):.0f}% t {tt(wk([x[0] for x in A],[x[2] for x in A],T0,T1)):.1f} fall {fall(A):.0f} double costs {sum(x[2] for x in C2):+.0f}R | by year '+' '.join('%+4.0f'%sum(x[2] for x in A if u<=x[0]<v) for u,v in zip(ys,ys[1:])))
    L={};H=[];s=0;c=0
    for t_,co,r_,h_,_ in z:
        if sum(e>t_ for e in H)<3 and not(co in L and (t_-L[co][0]<24 or L[co][1]>t_)):L[co]=(t_,t_+h_);H=[e for e in H if e>t_]+[t_+h_];s+=r_;c+=1
    assert c==len(A) and abs(s-r)<1e-6
a,b=S['41-80'],S['81-120'];J=a[1]+b[1];w=wk([x[0] for x in J],[x[2] for x in J],T0,T1);DD=a[3]+b[3];m=sum(x[1] for x in DD)/sum(x[2] for x in DD);e=wk([x[0] for x in DD],[x[1]-m*x[2] for x in DD],T0,T1);te=m*sum(x[2] for x in DD)/np.sqrt((e**2).sum());dc=sum(x[2] for x in a[2]+b[2]);h1=sum(x[2] for x in J if x[0]<Y);h2=sum(x[2] for x in J if x[0]>=Y);O=wk([x[0] for x in S['1-40 (seen)'][1]],[x[2] for x in S['1-40 (seen)'][1]],T0,T1)
M_=[all(sum(x[2] for x in g[1])>0 for g in(a,b)),tt(w)>=2,dc>0,te>=2,h1>0 and h2>0]
print(f'\n41-120 together: {sum(x[2] for x in J):+.0f}R {len(J)} tr t {tt(w):.1f}; double costs {dc:+.0f}R; against other coins of the moment {m:+.3f}R t {te:.1f}; 2022-24 {h1:+.0f}R, 2025-26 {h2:+.0f}R; link with coins 1-40 {np.corrcoef(w,O)[0,1]:+.2f}\nMARKS',[bool(x) for x in M_],'PASS' if all(M_) else 'FAILED','| second count equal')
