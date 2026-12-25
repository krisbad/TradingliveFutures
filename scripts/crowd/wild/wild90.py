# PLAN90.md. python3 wild90.py
import json,numpy as np
M='/tmp/claude-0/s/494995305818/scratchpad/mid/';import os,re
no=set(open(M+'../notcoin.txt').read().split());S=sorted({re.sub(r'-\d+\.bin$','',f) for f in os.listdir(M+'m15') if f.endswith('.bin')});S=[s for s in S if s not in no]
A=np.concatenate([np.fromfile(M+f'mv-{p}.f64').reshape(-1,11) for p in range(4)]);D=json.load(open(M+'w80.json'))
by={}
for x in A:by.setdefault((int(x[0]),int(x[2])),{})[S[int(x[1])]]=x[9]
Z=[];miss=0;bad=0
for d in D:
    q=by.get((d['t'],d['g']),{});v=q.get(d['s'])
    if v is None:miss+=1;continue
    vals=sorted(q.values());hi=v>np.median(vals);hi2=sum(u<v for u in vals)>=len(vals)/2 if len(vals)%2==0 else sum(u<v for u in vals)>len(vals)//2;bad+=hi!=hi2 and vals.count(v)==1
    Z.append((d['t'],d['s'],d['g'],d['r'],d['end'],d['cr'],bool(hi)))
print('setups',len(Z),'without the clue',miss,'half decided differently by second code',bad)
t=np.array([z[0] for z in Z]);g=np.array([z[2] for z in Z]);r=np.array([z[3] for z in Z]);h=np.array([z[6] for z in Z]);W=(t//6048e5).astype(int);W-=W.min();L=t>=1735689600000
def df(m):
    a,b=m&h,m&~h;z=np.zeros(len(r));z[a]=(r[a]-r[a].mean())/a.sum();z[b]=-(r[b]-r[b].mean())/b.sum();d=r[a].mean()-r[b].mean();return a.sum(),r[a].mean(),b.sum(),r[b].mean(),d,d/np.sqrt((np.bincount(W,z)**2).sum())
P=[('1-40 2022-24',(g==0)&~L),('1-40 2025-26',(g==0)&L),('41-80',g==1),('81-120',g==2),('all',g>=0)];X=[]
for n,m in P:
    x=df(m);X.append(x);print('%-13s jump %5d %+.3fR | rest %5d %+.3fR | better by %+.3f t %.1f'%(n,*x))
def acc(m):
    op=[];ld={};K=[]
    for i in sorted(np.flatnonzero(m),key=lambda i:(t[i],-Z[i][5])):
        op=[q for q in op if q>t[i]]
        if len(op)>=3 or t[i]-ld.get(Z[i][1],0)<864e5:continue
        ld[Z[i][1]]=t[i];op.append(Z[i][4]);K.append(r[i])
    K=np.array(K);c=np.r_[0,np.cumsum(K)];return K.sum(),(K>0).sum(),(K<=0).sum(),(np.maximum.accumulate(c)-c).max()
ok=[]
for n,m in P[:2]:
    a,b=acc(m),acc(m&h);print(n,'account live %+.0fR %d won %d lost fall %.0f | only jump %+.0fR %d won %d lost fall %.0f'%(*a,*b));ok.append((b[0]>=.9*a[0] and b[3]<=a[3]*2/3) or (b[0]>a[0] and b[3]<=a[3]))
M_=[all(x[4]>0 for x in X[:4]),X[4][5]>=2,all(ok)];print('MARKS',*M_,'PASS' if all(M_) else 'FAILED')
# plain second count of the group averages
s={}
for z in Z:
    k=(z[2],z[0]>=1735689600000 if z[2]==0 else 0,z[6]);a=s.setdefault(k,[0,0.]);a[0]+=1;a[1]+=z[3]
print('second count',{str(k):(v[0],round(v[1]/v[0],3)) for k,v in sorted(s.items())})
