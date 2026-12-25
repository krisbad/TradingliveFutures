# PLAN110.md. python3 new110.py
import json,os,numpy as np
M='/tmp/claude-0/s/494995305818/scratchpad/mid/';D=json.load(open(M+'w80.json'));MS=json.load(open(M+'m15/uni.json'))['M'];F={}
def rows(s,a,b): # rows of the 15m file from time a to b (start of candle, b not included)
    o=[]
    while a<b:
        i=int(np.searchsorted(MS,a,'right'))-1;f=f'{M}m15/{s}-{i}.bin'
        if f not in F:F[f]=np.fromfile(f,np.float32).reshape(-1,11)[:,[1,2,3,10]] if os.path.exists(f) else None
        A=F[f];k=(a-MS[i])//900000;e=min(b,MS[i+1] if i+1<len(MS) else 1<<60);n=(e-a)//900000
        if A is None or k+n>len(A):return None
        o.append(A[k:k+n]);a=e
    return np.concatenate(o)
n=len(D);A=np.zeros(n,bool);B=np.zeros(n,bool);ok=np.zeros(n,bool)
for q,d in enumerate(D):
    x=rows(d['s'],d['t']-98*900000,d['t'])
    if x is None:continue
    a,b=float(x[-2,3]),float(x[-98,3]);h,l,c=x[-96:,0].max(),x[-96:,1].min(),x[-1,2]
    if a>0 and b>0 and h>l:ok[q]=1;A[q]=a/b>=1.05;B[q]=(c-l)/(h-l)<=.25
json.dump({f"{d['s']}|{d['t']}":[bool(A[q]),bool(B[q])] for q,d in enumerate(D) if ok[q]},open(M+'c110.json','w'))
t=np.array([d['t'] for d in D]);g=np.array([d['g'] for d in D]);r=np.array([d['r'] for d in D]);W=(t//6048e5).astype(int);W-=W.min();L=t>=1735689600000
def df(m,h):
    a,b=m&h&ok,m&~h&ok;z=np.zeros(n);z[a]=(r[a]-r[a].mean())/a.sum();z[b]=-(r[b]-r[b].mean())/b.sum();d=r[a].mean()-r[b].mean();return a.sum(),r[a].mean(),d,d/np.sqrt((np.bincount(W,z)**2).sum())
def acc(m):
    op=[];ld={};K=[]
    for i in sorted(np.flatnonzero(m),key=lambda i:(t[i],-D[i]['cr'])):
        op=[q for q in op if q>t[i]]
        if len(op)>=3 or t[i]-ld.get(D[i]['s'],0)<864e5:continue
        ld[D[i]['s']]=t[i];op.append(D[i]['end']);K.append(r[i])
    K=np.array(K);c=np.r_[0,np.cumsum(K)];return K.sum(),(K>0).sum(),(K<=0).sum(),(np.maximum.accumulate(c)-c).max()
P=[('1-40 2022-24',(g==0)&~L),('1-40 2025-26',(g==0)&L),('41-80',g==1),('81-120',g==2)];un=~P[0][1];V={'a new money':A,'b near the low':B,'c both':A&B}
print('setups',n,'without the numbers',(~ok).sum());R={}
for k,h in V.items():
    x=[df(m,h) for _,m in P];R[k]=x;print(k.ljust(15),' | '.join('%5d %+.3f, better by %+.3f (%.1f)'%y for y in x))
print('account 3 open, 1-40: 2022-24 | 2025-26');s=lambda a:'%+.0fR %d won %d lost, fall %.0f'%a
print('live'.ljust(15),' | '.join(s(acc(m)) for _,m in P[:2]))
for k,h in V.items():print(k.ljust(15),' | '.join(s(acc(m&(h|~ok))) for _,m in P[:2]))
k=max(V,key=lambda k:R[k][0][3]);u=df(un,V[k]);a,b=acc(P[1][1]),acc(P[1][1]&(V[k]|~ok));K=[all(x[2]>0 for x in R[k][1:]),u[3]>=2,(b[0]>a[0] and b[3]<=a[3]) or (b[0]>=.9*a[0] and b[3]<=a[3]*2/3)];print('PICK',k,'unseen together better by %+.3f t %.1f'%u[2:],'\nMARKS',*[bool(x) for x in K],'PASS' if all(K) else 'FAILED')
