import io,contextlib,sys
with contextlib.redirect_stdout(io.StringIO()):
    from acc130 import *
M=S+'mid/';sy=json.load(open(M+'syms.json'));no=set(open('../shorts/notcoin.txt').read().split())
X=np.concatenate([np.fromfile(M+f'g-{p}.f32',np.float32).reshape(-1,10) for p in range(4)]);bad=np.array([s in no or s.replace('USDT','') in no for s in sy])
X=X[~bad[X[:,1].astype(int)]&(X[:,2]<120)&np.isfinite(X[:,8])&np.isfinite(X[:,9])];X=X[np.lexsort((X[:,1],X[:,0]))];CL={};u,st,n=np.unique(X[:,0],return_index=True,return_counts=True)
rk=lambda y:y.argsort(kind='stable').argsort()/(len(y)-1)
for a,s,k in zip(u,st,n):
    if k<20:continue
    x=X[s:s+k];CL[int(a)]={sy[int(j)]:(c,v) for j,c,v in zip(x[:,1],rk(x[:,8]),rk(x[:,9]))}
clue=lambda x:CL.get(int((x['t']+1)//144e5*4),{}).get(x['sym'])
GT={'C>=1/2':(.5,0),'C>=2/3':(2/3,0),'C>=0.8':(.8,0),'V>=1/2':(0,.5),'V>=3/4':(0,.75),'C,V>=1/2':(.5,.5),'C>=2/3 V>=1/2':(2/3,.5)}
for ex in('live','stop 4'):
    for x in D[ex]:x['cl']=clue(x)
    for g,(a,b) in GT.items():D[ex+' '+g]=[x for x in D[ex] if x['cl'] and x['cl'][0]>=a and x['cl'][1]>=b]
if __name__=='__main__':
    names=['live','stop 4']+[e+' '+g for e in('live','stop 4') for g in GT];A={n:{p:acct([x for x in D[n] if q(x)]) for p,q in P.items()} for n in names}
    print('setups with clue numbers',sum(x['cl'] is not None for x in D['live']),'of',len(D['live']));print('every setup over $30M: R a trade (t) | account 4 open: R, won/lost, fall')
    for n in names:
        s=n.ljust(22)
        for p,q in P.items():
            L=[x for x in D[n] if q(x)];a=A[n][p];s+=f"| {len(L):4d} {np.mean([x['m'] for x in L] or [0]):+.3f} ({tw(L):+.1f}) acc {sum(x['m'] for x in a):+4.0f}R {sum(x['m']>0 for x in a)}/{sum(x['m']<=0 for x in a)} f{fall(a):.0f} "
        print(s)
    b=max(names[2:],key=lambda n:sum(x['m'] for x in A[n]['1-40 23-24']));print('\nPICK',b)
    R=lambda n,g,e:sum(x['m'] for x in A[n][['1-40 23-24','1-40 25-26'][e>23] if g==0 else '41-80'] if x['E']==e);un=[(0,e) for e in ES if e>23]+[(1,e) for e in ES];nw=P['1-40 23-24']
    bt=sum(R(b,*u)>R('live',*u) for u in un);L=[x for x in D[b] if not nw(x)];m=np.mean([x['m'] for x in L]);dc=np.mean([x['m']-x['c'] for x in L]);pool=np.array([x['m'] for x in D['stop 4' if b[:4]=='stop' else 'live'] if not nw(x) and x['cl']]);rg=np.random.default_rng(1)
    pc=100*np.mean([rg.choice(pool,len(L),False).mean()<m for _ in range(4000)]);k1=all(sum(x['m'] for x in A[b][p])>sum(x['m'] for x in A['live'][p]) for p in list(P)[1:])
    print(f'(1) {k1} (2) better in {bt} of {len(un)} (3) {m:+.3f}R t {tw(L):.1f} (4) double costs {dc:+.3f}R (5) beats {pc:.0f}% of random picks')
    print('PASS' if k1 and bt>=.6*len(un) and m>0 and tw(L)>=2 and dc>0 and pc>=95 else 'FAILED')
    # second count of the clues: plain loops
    import random;random.seed(3);c=[x for x in D['live'] if x['cl']];ok=0;Y={}
    ser=set(int((x['t']+1)//144e5*4) for x in c)
    for r in X[np.isin(X[:,0],list(ser))]:Y.setdefault(int(r[0]),[]).append((sy[int(r[1])],float(r[8]),float(r[9])))
    smp=random.sample(c,500)
    for x in smp:
        z=Y[int((x['t']+1)//144e5*4)];me=[q for q in z if q[0]==x['sym']][0];lo=[sum(q[i]<me[i] for q in z)/(len(z)-1) for i in(1,2)];hi=[(sum(q[i]<=me[i] for q in z)-1)/(len(z)-1) for i in(1,2)];ok+=all(lo[i]-1e-9<=x['cl'][i]<=hi[i]+1e-9 for i in(0,1))
    print('clues counted twice:',ok,'of 500 equal')
