import clean,two11
from two11 import *
no=clean.no
def cands2(lo,hi,only):
    X=np.concatenate([np.fromfile(f'g-{p}.f32',np.float32).reshape(-1,10) for p in range(4)]);X=X[X[:,0]>=455832]
    if only:X=X[~np.array([s in no for s in syms])[X[:,1].astype(int)]]
    X=X[np.lexsort((X[:,2],X[:,0]))];t=X[:,0].astype(np.int64);u,st,n=np.unique(t,return_index=True,return_counts=True);C=[]
    for a,s,k in zip(u,st,n):
        x=X[s:s+k];x=x[lo:hi] if only else x[(x[:,2]>=lo)&(x[:,2]<hi)];x=x[np.isfinite(x[:,8])&np.isfinite(x[:,9])]
        if len(x)<20:continue
        c=x[:,8].argsort(kind='stable').argsort()/(len(x)-1);w=x[:,9].argsort(kind='stable').argsort()/(len(x)-1)
        for j in sorted(np.flatnonzero((c>=.8)&(w>=.75)),key=lambda j:-x[j,8]):
            if np.isfinite(x[j,4]):C.append((int(a)*3600000,int(np.ceil(x[j,7])),syms[int(x[j,1])],float(x[j,4])))
    return C
def alone(C): # the whole time, 3 open
    op=[];last={};T=[]
    for t,h,s,r in C:
        op=[e for e in op if e>t]
        if len(op)>=3 or last.get(s,0)>t:continue
        op.append(t+h*H);last[s]=t+max(24,h)*H;T.append((t,t+h*H,r))
    y=[1970+int(np.datetime64(t,'ms').astype('datetime64[Y]').astype(int)) for t,_,_ in T];wk={}
    for t,_,r in T:wk[t//int(W)]=wk.get(t//int(W),0)+r
    w=np.array(list(wk.values()));return ' '.join('%+.0f'%sum(r for (a,b,r),q in zip(T,y) if q==v) for v in range(2022,2027))+' = %+.0fR %d tr t %.1f fall %.0f'%(sum(x[2] for x in T),len(T),w.mean()/w.std()*len(w)**.5,fall([(e,r) for _,e,r in T]))
if __name__=='__main__':
    for lo,hi in((0,40),(40,80)):
        print(f'WILD {lo+1}-{hi}: with stocks',alone(cands2(lo,hi,0)));print('   only crypto       ',alone(cands2(lo,hi,1)))
    clean.drop()
    for lo,hi in((0,40),(40,80)):
        w=cut(cands2(lo,hi,1));b=run(w,1,0)[0]
        for n,v in(('live alone',(1,0)),('wild alone',(0,1)),('both half',(.5,.5))):
            k,F,N,RR=run(w,*v);s=k.sum(2).mean(1);o=[s[G==q].sum() for q in(0,1,2)];print(f"  only crypto, {n:11s} {o[0]:+5.0f} {o[1]:+5.0f} {o[2]:+5.0f} = {sum(o):+5.0f}R t {tt(k):4.1f} fall {F.max(0).mean():3.0f}")
        x,y=b.mean(1).ravel(),run(w,0,1)[0].mean(1).ravel();print('  link %.2f'%np.corrcoef(x,y)[0,1])
