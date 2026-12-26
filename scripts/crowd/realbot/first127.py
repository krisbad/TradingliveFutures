# PLAN127.md. python3 first127.py <scratch dir> <notcoin.txt>
import json,sys,re,glob,bisect,numpy as np
S,N=sys.argv[1:3];bad=set(re.findall(r'[A-Z0-9]+',open(N).read()));ST=[5,8,11,14,17,20,23,26,29,32,35,38,41,44,47];T={}
def know(x,D,C):# (time the result is known, won)
    if x['sym'] not in C:k=D['k'][x['sym']+':15m'];C[x['sym']]=(np.array([z[6] for z in k]),np.array([z[2] for z in k]),np.array([z[4] for z in k]))
    c,h,cl=C[x['sym']];i=np.searchsorted(c,x['t']);j=np.searchsorted(c,x['e']);w=np.flatnonzero(h[i+1:j+1]>=cl[i]*(1+x['f'][1]/100)*(1-1e-7))
    if len(w) and x['r']>0:return int(c[i+1+w[0]]),1
    return x['e'],int(x['r']>0)
for g,d in((0,'rb'),(1,'rbm')):
    for e in ST:
        D=json.load(open(glob.glob(f'{S}/{d}/{e}/bt-cache/15m-80d-*.json')[0]));st=D['testStart'];C={}
        for x in json.load(open(f'{S}/{d}/{e}/w/0.json')):
            if x['side']=='LONG' and x['r'] is not None and x['t']>=st and x['sym'] not in bad:T.setdefault((x['t'],x['sym']),(x['t'],x['e'],x['r'],g,x['sym'],know(x,D,C)))
T=sorted(T.values());t=np.array([x[0] for x in T]);e=np.array([x[1] for x in T]);r=np.array([x[2] for x in T]);G=np.array([x[3] for x in T]);n=len(T)
KT=np.array([x[5][0] for x in T]);KW=np.array([x[5][1] for x in T]);DAY=(t+1)//86400000;first={}
for i in range(n):first.setdefault(DAY[i],[]).append(i)
V={k:np.zeros(n,bool) for k in('A first 2 both won','B first 3 all won','C 2 of the first 3 won','D latest 2 today won','E latest 3 today won')};vk=list(V)
for l in first.values():
    for i in l:
        q=l.index(i);w=lambda m:[j for j in l[:m] if KT[j]<=t[i] and KW[j]]
        if q>=2 and len(w(2))==2:V[vk[0]][i]=1
        if q>=3 and len(w(3))==3:V[vk[1]][i]=1
        if q>=3 and len(w(3))>=2:V[vk[2]][i]=1
        z=sorted((KT[j],j) for j in l[:q] if KT[j]<=t[i]);z=[KW[j] for _,j in z]
        if len(z)>=2 and all(z[-2:]):V[vk[3]][i]=1
        if len(z)>=3 and all(z[-3:]):V[vk[4]][i]=1
known={k[0]:np.ones(n,bool) for k in V}
W=((t/36e5+72)//168).astype(int);W-=W.min();L=t>=1735689600000
def tt(m):
    v=r[m];return v.mean()/np.sqrt((np.bincount(W[m],v-v.mean())**2).sum())*len(v) if len(v) else 0
def td(a,b):
    z=np.zeros(n);z[a]=(r[a]-r[a].mean())/a.sum();z[b]=-(r[b]-r[b].mean())/b.sum();return (r[a].mean()-r[b].mean())/np.sqrt((np.bincount(W,z)**2).sum())
def acc(m):
    op=[];ld={};K=[]
    for i in np.flatnonzero(m):
        op=[q for q in op if q>t[i]];D=(t[i]+1)//86400000
        if len(op)>=4 or ld.get(T[i][4])==D:continue
        op.append(e[i]);ld[T[i][4]]=D;K.append(r[i])
    K=np.array(K);c=np.r_[0,np.cumsum(K)];return '%+.0fR %d won %d lost fall %.0f'%(K.sum(),(K>0).sum(),(K<=0).sum(),(np.maximum.accumulate(c)-c).max()),K.sum()
print('all longs',n,'| 2023-24 %+.3f | 2025-26 %+.3f | account'%(r[~L].mean(),r[L].mean()),acc(~L)[0],'|',acc(L)[0]);R=[]
print('version: taken setups R each (t), skipped | 2023-24 || 2025-26 || account 2023-24 | 2025-26')
for nm,m in V.items():
    q=known[nm[0]];s=q&~m;R.append((tt(m&~L),nm,m,s));print(nm.ljust(20),' || '.join('%5d %+.3f (%.1f), skipped %5d %+.3f'%((m&p).sum(),r[m&p].mean(),tt(m&p),(s&p).sum(),r[s&p].mean()) for p in(~L,L)),'||',acc(m&~L)[0],'|',acc(m&L)[0])
Q=t>=t.max()-560*864e5
print('last 560 days, account: every long',acc(Q)[0],*['\n   '+k+': '+acc(m&Q)[0] for k,m in V.items()])
hh=((t/36e5+3)%24).astype(int);print('days with 2+ longs',sum(len(l)>1 for l in first.values()),', first 2 both won on',sum(len(l)>1 and KW[l[0]]+KW[l[1]]==2 for l in first.values()))
_,nm,m,s=max(R,key=lambda x:x[0]);a=m&L;b=s&L;M=[r[a].mean()>0 and tt(a)>=2,td(a,b)>=2,acc(a)[1]>0,all(r[a&(G==g)].mean()>0 for g in(0,1))]
print('PICK',nm,'better than skipped %+.3f t %.1f, groups %+.3f %+.3f'%(r[a].mean()-r[b].mean(),td(a,b),r[a&(G==0)].mean(),r[a&(G==1)].mean()),'\nMARKS',*M,'PASS' if all(M) else 'FAILED')
json.dump([[int(x[0]),int(x[1]),x[2],x[4],x[5][0].item() if hasattr(x[5][0],'item') else x[5][0],[bool(V[k][i]) for k in V]] for i,x in enumerate(T)],open(S+'/h127.json','w'))
