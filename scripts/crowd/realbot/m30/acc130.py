import json,glob,os,sys,numpy as np
S='/tmp/claude-0/s/494995305818/scratchpad/';T=S+'t30/';ES=[5,8,11,14,17,20,23,26,29,32,35,38,41,44,47]
FC={}
def fund(s):
    if s not in FC:
        try:a=np.array(json.load(open(f'{S}bt/bt-cache/slow/{s}-fund.json')),float);FC[s]=(a[:,0],np.r_[0,np.cumsum(a[:,1])])
        except Exception:FC[s]=None
    return FC[s]
D={};nofund=set()
for g in(0,1):
    for e in ES:
        f=f'{T}{g}-{e}/out130.json'
        if not os.path.exists(f):continue
        c=json.load(open(f'{T}{g}-{e}/bt-cache/30m-80d-top40.json'))['k'];vol={}
        for k,a in c.items():
            if k.endswith(':30m'):
                a=np.array(a,float);vol[k[:-4]]=(a[:,6],np.r_[0,np.cumsum(a[:,5]*a[:,4])])
        for n,L in json.load(open(f)).items():
            for x in L:
                ct,cv=vol[x['sym']];i=np.searchsorted(ct,x['t'],side='right');j=max(0,i-240);x['dv']=(cv[i]-cv[j])/(i-j)*48
                x['fu']=0
                F=fund(x['sym'])
                if F is None:nofund.add(x['sym'])
                else:
                    a,b=np.searchsorted(F[0],[x['t']+2000,x['e']+2000],side='right');x['fu']=(F[1][b]-F[1][a])*x['en']/x['u'] # share left after TP1 is not in it: small
                x['m']=x['r']+x['fu'];x['g']=g;x['E']=e
                if x['dv']>=3e7:D.setdefault(n,[]).append(x)
def acct(L,lim=4,m='m'):
    op=[];out=[];ld=set()
    for x in sorted(L,key=lambda x:(x['t'],-x['dv'])):
        op=[o for o in op if o['e']>x['t']];d=(x['sym'],(x['t']+1)//864e5)
        if d in ld or len(op)>=lim or any(o['sym']==x['sym'] for o in op):continue
        ld.add(d);op.append(x);out.append(x)
    return out
def fall(L):
    c=np.r_[0,np.cumsum([x['m'] for x in sorted(L,key=lambda x:x['e'])])];return (np.maximum.accumulate(c)-c).max()
def tw(L,k='m'):
    if len(L)<3:return 0.0
    r=np.array([x[k] for x in L]);w=((np.array([x['t'] for x in L])/36e5+72)//168).astype(int);v=np.bincount(w-w.min(),r-r.mean());return r.mean()/(np.sqrt((v**2).sum())/len(r)+1e-9)
B='live' # volume 0.8x, as on the VPS
P={'1-40 23-24':lambda x:x['g']==0 and x['E']<=23,'1-40 25-26':lambda x:x['g']==0 and x['E']>23,'41-80':lambda x:x['g']==1}
if __name__=='__main__':
    names=[n for n in D];A={n:{p:acct([x for x in D[n] if q(x)]) for p,q in P.items()} for n in names}
    print('no funding file:',len(nofund),sorted(nofund)[:8]);print('every setup over $30M: R a trade (t) | account 4 open: R, won/lost, fall')
    for n in names:
        s=n.ljust(29)
        for p,q in P.items():
            L=[x for x in D[n] if q(x)];a=A[n][p];s+=f"| {len(L):4d} {np.mean([x['m'] for x in L] or [0]):+.3f} ({tw(L):+.1f}) acc {sum(x['m'] for x in a):+4.0f}R {sum(x['m']>0 for x in a)}/{sum(x['m']<=0 for x in a)} f{fall(a):.0f} "
        h=np.mean([(x['e']-x['t'])/36e5 for x in D[n]]);print(s,f'{h:.0f}h')
    b=max((n for n in names if n.startswith('warning')),key=lambda n:sum(x['m'] for x in A[n]['1-40 23-24']));print('\nPICK',b)
    R=lambda n,g,e:sum(x['m'] for x in A[n][['1-40 23-24','1-40 25-26'][e>23] if g==0 else '41-80'] if x['E']==e)
    un=[(0,e) for e in ES if e>23]+[(1,e) for e in ES];bt=sum(R(b,*u)>R(B,*u) for u in un);L=[x for x in D[b] if not P['1-40 23-24'](x)];m=np.mean([x['m'] for x in L]);dc=np.mean([x['m']-x['c'] for x in L])
    k1=all(sum(x['m'] for x in A[b][p])>sum(x['m'] for x in A[B][p]) for p in list(P)[1:]);print(f'(1) better in both unseen groups: {k1} (2) better in {bt} of {len(un)} (3) {m:+.3f}R t {tw(L):.1f} (4) double costs {dc:+.3f}R')
    print('PASS' if k1 and bt>=.6*len(un) and m>0 and tw(L)>=2 and dc>0 else 'FAILED')

    print('\nSAME SETUPS, only where the warning close changed the result: close minus hold, R a trade')
    for n in names:
        if not n.startswith('warning'):continue
        h=n.replace('warning close, ','') if ',' in n else 'live';H={(x['sym'],x['t']):x for x in D[h]};s=n.ljust(36)
        for p,q in P.items():
            d=[dict(x,z=x['m']-H[(x['sym'],x['t'])]['m']) for x in D[n] if q(x) and (x['sym'],x['t']) in H and x['e']!=H[(x['sym'],x['t'])]['e']]
            s+=f"| {len(d):4d} {np.mean([x['z'] for x in d] or [0]):+.3f} ({tw(d,'z'):+.1f}) "
        print(s)
