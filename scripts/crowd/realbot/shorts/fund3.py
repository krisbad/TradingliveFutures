import io,contextlib
with contextlib.redirect_stdout(io.StringIO()):
    from fund2 import *
T=V['sretest=1'];rg=np.random.default_rng(5)
for a in T.values():
    for t in a:t['q']=t['r']+t['fund'];t['r']=t['q']
def run(keep):return {k:acct([t for t in T[k] if keep(t)]) for k in ks}
def show(n,R):
    o=[]
    for G in(0,1,2,9):
        K=[q for k in ks if G in(k[0],9) for q in R[k]];o.append(f"{sum(q[1] for q in K):+5.0f}R {len(K):4d}tr {sum(q[1] for q in K)/len(K):+.3f} f{fall(K):3.0f}")
    print(n.ljust(22),' | '.join(o));return np.array([sum(q[1] for q in R[k]) for k in ks])
b=show('live',run(lambda t:1));z=show('skip funding < 0',run(lambda t:t['last']>=0));print('better',(z>b).sum(),'/18')
show('only funding < 0',run(lambda t:t['last']<0))
# random skip of the same share: whole coin-days
al=[t for a in T.values() for t in a];p=np.mean([t['last']<0 for t in al]);x=[]
for i in range(100):
    d={};x.append(sum(sum(q[1] for q in v) for v in run(lambda t:d.setdefault((t['sym'],t['t']//864e5),rg.random())>p).values()))
print('share skipped %.0f%%'%(100*p),'beats random skips %.0f%%'%(100*np.mean(np.array(x)<z.sum())),'random middle %+.0f 95%% %+.0f'%(np.median(x),np.percentile(x,95)))
for kd in('SMA','RETEST'):print(kd,[(round(float(np.mean([t['r'] for t in al if t['kind']==kd and (t['last']<0)==n])),3),sum(t['kind']==kd and (t['last']<0)==n for t in al)) for n in(True,False)])
# weekly-clustered t of the gap per setup, and is it the market or the coin?
w=np.array([t['t']//6048e5 for t in al]).astype(int);r=np.array([t['r'] for t in al]);n=np.array([t['last']<0 for t in al])
u,wi=np.unique(w,return_inverse=True);d=r[~n].mean()-r[n].mean();s=np.bincount(wi,np.where(n,-(r-r[n].mean())/n.sum(),(r-r[~n].mean())/(~n).sum()));print('gap %.3f t %.1f'%(d,d/np.sqrt((s**2).sum())))
s=np.bincount(wi,r)/np.bincount(wi);print('gap within the same week %.3f'%((r-s[wi])[~n].mean()-(r-s[wi])[n].mean()))
for y in range(2022,2027):
    m=np.array([np.datetime64(int(t['t']),'ms').astype('datetime64[Y]').astype(int)+1970==y for t in al]);print(y,'neg %+.3f (%d) other %+.3f (%d)'%(r[m&n].mean(),(m&n).sum(),r[m&~n].mean(),(m&~n).sum()))
