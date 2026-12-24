import json,bisect,numpy as np;from multiprocessing import Pool
from acc8 import D,E,G,T0,ks,D8,W,tt;from lim import fall
S='/tmp/claude-0/s/494995305818/scratchpad/flt/';Q=900000
SH=[]
for i,(g,e,ds) in enumerate(ks): # share of coins with a short in the last 2 h, for every 15m step
    live={}
    for d in ds:
        for s,l in json.load(open(f'{S}dv9-{d}-{e}.json')).items():live.setdefault(s,set()).update(l)
    n={}
    for s,l in live.items():
        for x in l:n[x]=n.get(x,0)+1
    b={}
    for (s,t) in E[i]:
        c=(t+1)//Q
        for x in range(c,c+8):b.setdefault(x,set()).add(s) # seen from its own candle for 2 hours
    SH.append({x:(len([s for s in b.get(x,()) if x in live[s]])/c if c>=20 else 0) for x,c in n.items()})
V={'LIVE NOW':(4.8,6,4.8,6,1,1),'A wave 1.5x stake':(4.8,6,4.8,6,1,1.5),'B wave 7.2/9':(4.8,6,7.2,9,1,1),'C both (paper test)':(4.8,6,7.2,9,1,1.5),'D quiet 2.4/3, wave 7.2/9':(2.4,3,7.2,9,1,1),'E quiet 3.6/4, wave 7.2/9':(3.6,4,7.2,9,1,1),'F quiet 0.5x, wave 1.5x':(4.8,6,4.8,6,.5,1.5),'G none under 5%':(4.8,6,4.8,6,1,1),'H as C, over 50% = quiet':(4.8,6,7.2,9,1,1.5)}
def sim(i,v,drop,shift=0):
    q0,m0,q1,m1,s0,s1=V[v];op=[];seen=set();K=[];dr={};sh=SH[i];nw=0
    for j,q in enumerate(D[i]['LIVE NOW']):
        if q[6]<3e7 or(drop is not None and drop[j]<.1):continue
        t,e,s,r,w=q[0],q[1],q[2],q[3],q[5];n=[]
        for o in op:
            if o[0]>t:n.append(o)
            else:dr[o[0]//D8]=dr.get(o[0]//D8,0)+o[3]
        op=n;d=t//D8;x=(t+1)//Q
        if shift:
            a=(T0[i]+1)//Q;x=a+(x-a+shift*96)%7680
        x=sh.get(x,0)
        if v[0]=='G' and x<.05:continue
        wv=x>=.18 and not(v[0]=='H' and x>.5);cap,mx,st=(q1,m1,s1) if wv else (q0,m0,s0)
        if dr.get(d,0)<=-2 or(s,d) in seen or len(op)>=mx or(op and sum(o[2] for o in op)+w>cap+1e-9) or any(o[1]==s for o in op):continue
        seen.add((s,d));op.append((e,s,w,r*st));K.append((e,r*st,wv,t,s))
    return K
def job(a):
    v,Z,sf=a;WK=np.zeros((18,Z,12));N=np.zeros((18,Z,2));F=np.zeros((18,Z));RW=np.zeros(2)
    rs=np.random.default_rng(900+sf)
    for z in range(Z):
        rg=np.random.default_rng(100+z)
        for i in range(18):
            K=sim(i,v,None if z==0 else rg.random(len(D[i]['LIVE NOW'])),int(rs.integers(5,75)) if sf else 0)
            for q in K:WK[i,z,min(11,max(0,int((q[0]-T0[i])//W)))]+=q[1];N[i,z,int(q[2])]+=1
            F[i,z]=fall([q[:2] for q in K]) if K else 0
            if z==0:
                for q in K:RW[int(q[2])]+=q[1]
    return WK,N,F,RW
if __name__=='__main__':
    a=np.concatenate([[x for x in h.values()] for h in SH]);print(f'candles in a wave {100*(a>=.18).mean():.0f}%, over 50% {100*(a>.5).mean():.1f}%')
    p=Pool(3);J=[(v,21,0) for v in V];X={j[0]:x for j,x in zip(J,p.map(job,J,chunksize=1))};b=X['LIVE NOW'][0];bs=b.std((0,2)).mean()
    print('2023-24 | 2025-26 | 2022, real money R; t each; at equal ups and downs; R of quiet / wave trades')
    for v in V:
        w,N,F,RW=X[v];s=w.sum(2).mean(1);o=[s[G==q].sum() for q in(0,1,2)];T=[tt(w[G==q]) for q in(0,1,2)];k=bs/w.std((0,2)).mean()
        print(f"{v:28s} {o[0]:+5.0f} {o[1]:+5.0f} {o[2]:+5.0f} = {sum(o):+5.0f}R  t {T[0]:4.1f} {T[1]:4.1f} {T[2]:4.1f} all {tt(w):4.1f}  fall {F.max(0).mean():3.0f}  equal {sum(o)*k:+5.0f}  better {(s*k>b.sum(2).mean(1)+1e-9).sum():2d}/18  quiet {RW[0]:+.0f} ({N[:,0,0].sum():.0f}) wave {RW[1]:+.0f} ({N[:,0,1].sum():.0f})",flush=True)
    b0=job(('LIVE NOW',6,0))[0];print('\nmoved waves, t of all periods:')
    M=p.map(job,[(v,6,1+z) for v in list(V)[1:] for z in range(40)],chunksize=10)
    for i,v in enumerate(list(V)[1:]):
        me=tt(X[v][0]);y=[tt(m[0]) for m in M[i*40:i*40+40]];print(f'{v:28s} {me:.2f} against {np.mean(y):.2f}, beats {100*np.mean([me>q for q in y]):.0f}%')
