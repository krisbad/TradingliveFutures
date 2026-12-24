import json,glob,re,os,numpy as np
S='/tmp/claude-0/s/494995305818/scratchpad';ES=[5,8,11,14,17,20,23,26,29,32,35,38,41,44,47];D8=864e5
def ld(d,e):
    p=f'{S}/flt2/{d}-{e}';st=int(re.search(r'"testStart":(\d+)',open(p+'/bt-cache/15m-80d-top40.json').read(400))[1])
    return [t for t in json.load(open(p+'/bt-out/.runs/q_sretest=1.json')) if t['side']=='SHORT' and t['t']>=st and t['r'] is not None]
A={(0 if e<=26 else 1,e):[t for d in('rb','rbm','n3') for t in ld(d,e)] for e in ES}
A|={(2,e-100):[t for d in('n1','n2') for t in ld(d,e)] for e in(5,8,11)}
for k,T in A.items():
    s={};A[k]=sorted([t for t in T if s.setdefault((t['sym'],t['t']),id(t))==id(t)],key=lambda t:t['t'])
def acct(T,cap=4,ds=2,stake=None,keep=None,again=False,size=1):
    op=[];ld={};K=[]
    for x in T:
        if keep and not keep(x):continue
        t=x['t'];op=[q for q in op if q[0]>t];d=t//D8
        if len(op)>=cap or any(q[1]==x['sym'] for q in op) or(not again and ld.get(x['sym'])==d):continue
        w=stake(x) if stake else 1
        if ds and sum(k[1] for k in K if d*D8<=k[0]<=t)<=-ds:continue
        op.append((x['e'],x['sym']));ld[x['sym']]=d;K.append((x['e'],x['r']*w,t,w*size))
    return K
h=lambda x:(x['t']//36e5)%24
C={'BASE 4 open':{}}
for n in(2,3,6,8,10,15,999):C[f'{n} open']=dict(cap=n,size=4/min(n,25))
for n in(6,8,10,15):C[f'{n} open, day stop {n/2:.0f}']=dict(cap=n,ds=n/2,size=4/n) # same share of money as 2 of 4
C|={'day stop off':dict(ds=0),'day stop -3':dict(ds=3),'day stop -4':dict(ds=4),'retest 1.5x rest .75x':dict(stake=lambda x:1.5 if x['kind']=='RETEST' else .75),'retest .75x rest 1.5x':dict(stake=lambda x:.75 if x['kind']=='RETEST' else 1.5),'08-16 UTC 1.5x rest .75x':dict(stake=lambda x:1.5 if 8<=h(x)<16 else .75),'only retest':dict(keep=lambda x:x['kind']=='RETEST'),'no 20-24 UTC':dict(keep=lambda x:h(x)<20),'coin again same day':dict(again=True)}
W=7*D8
def wk(K,k):
    T=A[k];a=T[0]['t'];n=12;v=np.zeros(n)
    for q in K:v[min(n-1,int((q[0]-a)//W))]+=q[1]
    return v
def fall(K):
    c=np.r_[0,np.cumsum([q[1] for q in sorted(K)])];return (np.maximum.accumulate(c)-c).max()
R={n:{k:acct(A[k],**c) for k in sorted(A)} for n,c in C.items()};WK={n:{k:wk(R[n][k],k) for k in A} for n in C}
if __name__=='__main__':
    print('PICK 23-24 | CHECK 25-26 | OLD 2022:  R at 1x, trades, worst fall, R/fall, weekly t || best at equal weekly spread: gain, luck %, stretches better')
    def cell(n,g):
        ks=[k for k in sorted(A) if k[0]==g];K=[q for k in ks for q in R[n][k]];v=np.concatenate([WK[n][k] for k in ks]);f=fall(K);return f"{sum(q[1] for q in K):+5.0f}R {len(K):4d}tr f{f:4.0f} {sum(q[1] for q in K)/f:5.1f} t{v.mean()/v.std()*len(v)**.5:4.1f}"
    ks=sorted(A);b=np.array([WK['BASE 4 open'][k] for k in ks]);rg=np.random.default_rng(2)
    for n in C:
        a=np.array([WK[n][k] for k in ks]);z=a/a.std()-b/b.std();dd=z.ravel();bs=dd[rg.integers(0,len(dd),(4000,len(dd)))].mean(1)
        print(f'{n:26s}',' | '.join(cell(n,g) for g in(0,1,2)),f"|| {dd.sum()*b.std():+5.0f}R {100*(bs<=0).mean():3.0f}% {(z.sum(1)>0).sum()}/18")
