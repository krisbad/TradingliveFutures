import json,numpy as np;from multiprocessing import Pool
S='/tmp/claude-0/s/494995305818/scratchpad/flt/';ES=[5,8,11,14,17,20,23,26,29,32,35,38,41,44,47];D8=864e5;W=7*D8
def l(d,e,f=True):
    T=json.load(open(f'{S}fund-{d}-{e}.json'))['sretest=1'];w=json.load(open(f'{S}wt-{d}-{e}.json'))
    return {(t['sym'],t['t']):(t['t'],t['e'],t['sym'],t['r']+t['fund'],max(.2,q[0]) if q[0] is not None else 1.2,q[1] or 0,t['kind']) for t,q in zip(T,w) if (q[1] or 0)>=3e7}
def build():
    o={}
    for e in ES:
        x={};[x.update(l(d,e)) for d in('rb','rbm','n3')];o[(0 if e<=26 else 1,e)]=x
    for e in(5,8,11):
        x={};[x.update(l(d,e)) for d in('n1','n2')];o[(2,e-100)]=x
    return {k:sorted(v.values(),key=lambda t:(t[0],-t[5])) for k,v in o.items()}
A=build();ks=sorted(A);INF=1e9
P={'LIVE 4.8 / 6':(4.8,6),'2.4 / 3':(2.4,3),'3.6 / 4':(3.6,4),'6 / 8':(6,8),'7.2 / 9':(7.2,9),'9.6 / 12':(9.6,12),'no limit':(INF,INF),'count 3':(INF,3),'count 4':(INF,4),'count 5':(INF,5),'count 6':(INF,6),'count 8':(INF,8),'weight 4.8 only':(4.8,INF)}
def sim(T,cap,mx,ds=2):
    op=[];seen=set();K=[];day=None;dr={}
    mo=0
    for t,e,s,r,w,_,kd in T:
        if op:
            n=[]
            for q in op:
                if q[0]>t:n.append(q)
                else:dr[q[0]//D8]=dr.get(q[0]//D8,0)+q[3]
            op=n
        d=t//D8
        if ds and dr.get(d,0)<=-ds or (s,d) in seen or len(op)>=mx or(op and sum(q[2] for q in op)+w>cap+1e-9) or any(q[1]==s for q in op):continue
        seen.add((s,d));op.append((e,s,w,r));K.append((e,r));mo=max(mo,len(op))
    return K,mo
def fall(K):
    c=np.r_[0,np.cumsum([q[1] for q in sorted(K)])];return (np.maximum.accumulate(c)-c).max()
def job(n):
    c,m=P[n];rg=np.random.default_rng(11);R=np.zeros((18,31));N=np.zeros((18,31));WK=np.zeros((18,31,12));F=np.zeros((3,31));full={};mo=0;wd=0
    for z in range(31):
        KK={0:[],1:[],2:[]}
        for i,k in enumerate(ks):
            T=A[k] if z==0 else [t for t,u in zip(A[k],rg.random(len(A[k]))) if u>.1]
            K,o=sim(T,c,m);a=A[k][0][0];KK[k[0]]+=K;R[i,z]=sum(q[1] for q in K);N[i,z]=len(K)
            for q in K:WK[i,z,min(11,int((q[0]-a)//W))]+=q[1]
            if z==0:
                full[k]=sorted(K);mo=max(mo,o);dd={}
                for q in K:dd[q[0]//D8]=dd.get(q[0]//D8,0)+q[1]
                wd=min(wd,min(dd.values()))
        for g in KK:F[g,z]=fall(KK[g])
    return n,R,N,WK,F,full,mo,wd
if __name__=='__main__':
    print('setups over $30M',sum(map(len,A.values())),'avg weight %.2f'%np.mean([t[4] for T in A.values() for t in T]))
    with Pool(4) as p:J={x[0]:x for x in p.imap_unordered(job,P)}
    G=np.array([k[0] for k in ks]);b=J['LIVE 4.8 / 6'][3][:,1:].mean(1);rg=np.random.default_rng(1)
    print('average of 30 runs: R, trades, worst fall, weekly t:  2023-24 | 2025-26 | 2022 | total R, R a trade, most open, worst day || gain at equal weekly spread, luck, better')
    for n in P:
        _,R,N,WK,F,full,mo,wd=J[n];o=[]
        for g in(0,1,2):
            v=WK[G==g][:,1:];t=np.mean([v[:,z].mean()/v[:,z].std()*v[:,z].size**.5 for z in range(30)]);o.append(f"{R[G==g][:,1:].sum(0).mean():+5.0f}R {N[G==g][:,1:].sum(0).mean():4.0f}tr f{F[g,1:].mean():3.0f} t{t:4.1f}")
        a=WK[:,1:].mean(1);d=(a/a.std()-b/b.std()).ravel();bs=d[rg.integers(0,len(d),(4000,len(d)))].mean(1)
        print(f'{n:16s}',' | '.join(o),f"| {R[:,1:].sum(0).mean():+5.0f}R ({R[:,0].sum():+.0f} all) {R.sum()/N.sum():+.3f} open {mo} day {wd:.1f} || {d.sum()*b.std():+4.0f}R {100*(bs<=0).mean():3.0f}% {((a.sum(1)/a.std()-b.sum(1)/b.std())>0).sum()}/18")
    print('\n12 months, $100: middle, chance to halve (full edge | half)')
    for n in P:
        f=J[n][5];wl=[]
        for k in ks:
            L=[[] for _ in range(12)]
            for q in f[k]:L[min(11,int((q[0]-A[k][0][0])//W))].append(q[1])
            wl+=L
        mean=np.mean([x for w in wl for x in w]);o=[]
        for rk in(.015,.025):
            for ed in(1,.5):
                g=[np.log1p(np.maximum(rk*(np.array(w)-(1-ed)*mean),-.99)) if w else np.zeros(1) for w in wl];e=[];h=0
                for _ in range(1500):
                    c=np.cumsum(np.concatenate([g[i] for i in rg.integers(0,len(g),52)]));e.append(c[-1]);h+=c.min()<np.log(.5)
                o.append(f'${100*np.exp(np.median(e)):5.0f} {h/15:3.0f}%')
        print(f'{n:16s} 1.5%: {o[0]} | {o[1]}   2.5%: {o[2]} | {o[3]}')
