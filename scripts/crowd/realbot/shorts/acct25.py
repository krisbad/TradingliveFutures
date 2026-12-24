# PLAN25.md. python3 acct25.py
import time;t_0=time.time()
import acc8,clean,json,numpy as np;from two11 import *;from multiprocessing import Pool
no=clean.no;D=[]
for (g,e,ds),old in zip(acc8.ks,acc8.D):
    o={}
    for d in ds:o.update({(q[2],q[0]):q for q in json.load(open(f'{acc8.S}z25-{d}-{e}.json'))['out']['LIVE NOW']})
    l=sorted(o.values(),key=lambda q:(q[0],-q[6]));assert [q[:4] for q in l]==[q[:4] for q in old['LIVE NOW']];D.append([q for q in l if q[2] not in no and q[6]>=3e7])
X=np.concatenate([np.fromfile(f'g-{p}.f32',np.float32).reshape(-1,10) for p in range(4)]);X=X[X[:,0]>=455832];X=X[~np.array([s in no for s in syms])[X[:,1].astype(int)]];X=X[np.lexsort((X[:,2],X[:,0]))];u,st=np.unique(X[:,0].astype(np.int64),return_index=True);C=[]
for a,x in zip(u,np.split(X,st[1:])):
    x=x[:40];x=x[np.isfinite(x[:,8])&np.isfinite(x[:,9])]
    if len(x)<20:continue
    c,w=[x[:,k].argsort(kind='stable').argsort()/(len(x)-1) for k in(8,9)]
    for j in sorted(np.flatnonzero((c>=.8)&(w>=.75)),key=lambda j:-x[j,8]):
        if np.isfinite(x[j,4]):C.append((int(a)*3600000,int(np.ceil(x[j,7])),syms[int(x[j,1])],float(x[j,4]),max(.006,3*float(x[j,9]))))
import clean11;assert [c[:4] for c in C]==clean11.cands2(0,40,1)
wild=cut(C);EV=[]
for i in range(18):EV.append(sorted([(q[0]+1,1,k,q) for k,q in enumerate(D[i])]+[(c[0],0,k,c) for k,c in enumerate(wild[i])],key=lambda x:x[:3]))
lev=lambda r,m:max(1,min(m,int(1/(1.4*r+.05))));MN={'ETHUSDT':20,'BTCUSDT':50}
def year(seed,eq0,a,wd,cut15,cutw,full=False):
    rg=np.random.default_rng(seed);eq=low=eq0;n=[0,0];sk=[0,0];pk=rg.integers(0,18,5);dead=False
    for m,i in enumerate(pk):
        ev=EV[i];lim=T0[i]+(40 if m==4 else 80)*D8;ms=rg.random(len(ev));op=[];seen=set();last={};dr={}
        for (now,kind,_,q),z in zip(ev,ms):
            if now>lim:break
            if z<.1 or(kind and not a)or(not kind and not wd):continue
            if op:
                k=[]
                for o in sorted(op):
                    if o[0]>now:k.append(o)
                    else:
                        eq+=o[5];low=min(low,eq)
                        if o[4]:dr[o[0]//D8]=dr.get(o[0]//D8,0)+o[3]
                op=k
            if eq<=0.5:break
            s=q[2]
            if any(o[1]==s for o in op):continue
            if kind:
                d=now//D8;me=[o for o in op if o[4]];b=q[5]
                if dr.get(d,0)<=-2 or(s,d) in seen or len(me)>=6 or(me and sum(o[2] for o in me)+b>4.8+1e-9):continue
                R=q[8];L=lev(R,25);p=min(eq*a*1.3/(R+.001),eq*.2*L)
                if p<MN.get(s,5):sk[1]+=1;continue
                r=q[3]-cut15;e=q[1]+1
            else:
                me=[o for o in op if not o[4]]
                if len(me)>=3 or last.get(s,0)>now:continue
                R=q[4];L=lev(R,5);p=min(eq*.01/R,eq);b=0
                if p<5.5:p=5.5 if 5.5*R<=.05*eq and 5.5<=eq else 0
                if not p:sk[0]+=1;continue
                r=q[3]-cutw;e=now+q[1]*H
            if p/L>.95*(eq-sum(o[6] for o in op)):sk[kind]+=1;continue
            if kind:seen.add((s,d))
            else:last[s]=now+max(24,q[1])*H
            op.append((e,s,b,r,kind,p*R*r,p/L));n[kind]+=1
        for o in sorted(op):eq+=o[5];low=min(low,eq)
        if eq<=0.5:eq=max(eq,0);break
    return eq,low,n[1],n[0],sk[1],sk[0]
a15=np.mean([q[3] for d in D for q in d]);aw=np.mean([c[3] for i in wild for c in i])
def job(j):return j,[year(s,*j) for s in range(400)]
SET=[(0,1),(.005,1),(.01,1),(.015,1),(.025,1),(.025,0)]
if __name__=='__main__':
    # size of the edge of the trades the limits really take, in R, without money: used to shift to the realistic world
    k15=json.load(open('../flt/risk14.json')) and None
    import io,contextlib
    def taken():
        P=[[],[]]
        for i in range(18):
            for z in range(4):
                rg=np.random.default_rng(z);op=[];seen=set();last={};dr={}
                for (now,kind,_,q),m in zip(EV[i],rg.random(len(EV[i]))):
                    if m<.1:continue
                    for o in [o for o in op if o[0]<=now]:
                        op.remove(o)
                        if o[4]:dr[o[0]//D8]=dr.get(o[0]//D8,0)+o[3]
                    s=q[2];me=[o for o in op if o[4]==kind]
                    if any(o[1]==s for o in op):continue
                    if kind:
                        d=now//D8
                        if dr.get(d,0)<=-2 or(s,d) in seen or len(me)>=6 or(me and sum(o[2] for o in me)+q[5]>4.8+1e-9):continue
                        seen.add((s,d));op.append((q[1]+1,s,q[5],q[3],1))
                    else:
                        if len(me)>=3 or last.get(s,0)>now:continue
                        last[s]=now+max(24,q[1])*H;op.append((now+q[1]*H,s,0,q[3],0))
                    P[kind].append(q[3])
        return np.mean(P[1]),np.mean(P[0]),len(P[1])/4,len(P[0])/4
    m15,mw,c1,c0=taken();print(f'taken by the limits: 15m {m15:+.3f}R x {c1:.0f}, wild {mw:+.3f}R x {c0:.0f}; size stop of 15m trades: middle {100*np.median([q[8] for d in D for q in d]):.2f}%, so $5 needs a risk of about {5*(np.median([q[8] for d in D for q in d])+.001)/1.3/12*100:.1f}% of $12')
    J=[(e0,a,w,*c) for e0 in(12,50,100) for a,w in SET for c in((0,0),(m15,mw-.035))]
    with Pool(4) as p:Z=dict(p.map(job,J,chunksize=1))
    for e0 in(12,50,100):
        print(f'\nSTART ${e0}          as in the backtest: middle, ends lower, half gone | realistic: middle, ends lower, half gone | trades a year 15m (too small), wild (too small)')
        for a,w in SET:
            o=[]
            for c in((0,0),(m15,mw-.035)):
                z=np.array(Z[(e0,a,w,*c)]);o.append((np.median(z[:,0]),100*(z[:,0]<e0).mean(),100*(z[:,1]<=e0/2).mean()));
            print(f"15m {('%.1f%%'%(100*a)) if a else 'off ':5s} {'+ Wild' if w else 'alone '}  ${o[0][0]:6.0f} {o[0][1]:3.0f}% {o[0][2]:3.0f}% | ${o[1][0]:6.0f} {o[1][1]:3.0f}% {o[1][2]:3.0f}% | {z[:,2].mean():.0f} ({z[:,4].mean():.0f}), {z[:,3].mean():.0f} ({z[:,5].mean():.0f})")
    g=lambda s,c:np.array(Z[(12,*s,*c)]);rl=(m15,mw-.035);ok=[s for s in SET if (g(s,rl)[:,1]<=6).mean()<=.10] or [(0,1)];b=max(ok,key=lambda s:np.median(g(s,rl)[:,0]));print('\nBEST IN THE REALISTIC WORLD ($12):',b,'| beats "off" in the backtest world:',bool(np.median(g(b,(0,0))[:,0])>np.median(g((0,1),(0,0))[:,0])))
    json.dump({'ev':[[(x[0],x[1],*x[3]) for x in e] for e in EV],'T0':T0,'pk':[[int(v) for v in np.random.default_rng(0).integers(0,18,5)]],'ms':[[float(v) for v in y] for y in (lambda rg,pk:[rg.random(len(EV[i])) for i in pk])(*(lambda rg:(rg,rg.integers(0,18,5)))(np.random.default_rng(0)))],'first':{f'{a}|{w}|{c}':Z[(12,a,w,*k)][0] for a,w in SET for c,k in(('b',(0,0)),('r',rl))},'cut':rl},open('../flt/z25.json','w'));print(round(time.time()-t_0),'s')
