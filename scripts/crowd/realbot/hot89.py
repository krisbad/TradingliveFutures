# PLAN89.md. python3 hot89.py <scratch dir> <notcoin.txt>
import json,sys,re,glob,bisect,numpy as np
S,N=sys.argv[1:3];bad=set(re.findall(r'[A-Z0-9]+',open(N).read()));ST=[5,8,11,14,17,20,23,26,29,32,35,38,41,44,47];T={}
for g,d in((0,'rb'),(1,'rbm')):
    for e in ST:
        st=json.load(open(glob.glob(f'{S}/{d}/{e}/bt-cache/15m-80d-*.json')[0]))['testStart']
        for x in json.load(open(f'{S}/{d}/{e}/w/0.json')):
            if x['side']=='LONG' and x['r'] is not None and x['t']>=st and x['sym'] not in bad:T.setdefault((x['t'],x['sym']),(x['t'],x['e'],x['r'],g,x['sym']))
T=sorted(T.values());t=np.array([x[0] for x in T]);e=np.array([x[1] for x in T]);r=np.array([x[2] for x in T]);G=np.array([x[3] for x in T]);n=len(T)
o=np.argsort(e,kind='stable');E=e[o];RR=r[o];TT=t[o];cs=np.r_[0,np.cumsum(RR)];k=np.searchsorted(E,t,'right')# finished at or before the entry
def last(m):return np.where(k>=m,(cs[k]-cs[np.maximum(k-m,0)])/m,np.nan)
def days(d,mn):
    a=np.searchsorted(E,t-d*864e5,'right');c=k-a;return np.where(c>=mn,(cs[k]-cs[a])/np.maximum(c,1),np.nan)
def pause():
    out=np.zeros(n,bool)
    for i in range(n):
        q=o[max(0,k[i]-600):k[i]]
        if len(q)<300:continue
        q=q[np.argsort(t[q],kind='stable')][-300:];m=r[q].mean();b=(t[q]//(4*36e5)).astype(int);se=np.sqrt((np.bincount(b-b.min(),r[q]-m)**2).sum())/len(q);out[i]=m<0 and m+se<0
    return out
V={'A live pause off':~pause()&(k>=300),'B last 300 plus':last(300)>0,'C last 100 plus':last(100)>0,'D last 50 plus':last(50)>0,'E last 3 days plus':days(3,10)>0,'F last 24 h plus':days(1,5)>0}
known={'A':k>=300,'B':k>=300,'C':k>=100,'D':k>=50,'E':~np.isnan(days(3,10)),'F':~np.isnan(days(1,5))}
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
_,nm,m,s=max(R,key=lambda x:x[0]);a=m&L;b=s&L;M=[r[a].mean()>0 and tt(a)>=2,td(a,b)>=2,acc(a)[1]>0,all(r[a&(G==g)].mean()>0 for g in(0,1))]
print('PICK',nm,'better than skipped %+.3f t %.1f, groups %+.3f %+.3f'%(r[a].mean()-r[b].mean(),td(a,b),r[a&(G==0)].mean(),r[a&(G==1)].mean()),'\nMARKS',*M,'PASS' if all(M) else 'FAILED')
json.dump([[int(x[0]),int(x[1]),x[2]] for x in T],open(S+'/h89.json','w'))
