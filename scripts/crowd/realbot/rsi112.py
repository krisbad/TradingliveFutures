# PLAN112.md: python3 rsi112.py <scratch>   (after rsi112.js)
import json,sys,os,glob,numpy as np
from multiprocessing import Pool
S=sys.argv[1]+'/';D8=864e5;no=set(open(S+'notcoin.txt').read().split());ES=range(5,48,3);X={}
def clue(f):return json.load(open(S+'r112/'+f+'.json'))
SH=[];LO=[]
def add(per,fs):
    a={}
    for f,c in fs:
        if not os.path.exists(S+f):continue
        q=json.load(open(S+f))['out']['LIVE NOW'];k=clue(c)
        for x in q:
            if x[2] not in no and x[6]>=3e7 and x[2]+'|'+str(x[8]) in k:a[(x[2],x[8])]=(x[0],x[1],x[2],x[3],x[5],x[6],k[x[2]+'|'+str(x[8])],x[7])
    SH.append((per,sorted(a.values(),key=lambda q:(q[0],-q[5]))))
for e in(5,8,11):add(0,[(f'sm/r/s-{d}-{e}.json',f'S_{d}-{e}') for d in('n1','n2')])
for e in ES:add(0 if e<=26 else 1,[(f'sm/r/s-{d}-{e}.json',f'S_{d}-{e}') for d in('rb','rbm','n3')]+[(f'sm/r/n-{e}{h}.json',f'N_{e}{h}') for h in'ab'])
for i in range(6):add(2,[(f'e68/f-f{i}{h}.json',f'F_f{i}{h}') for h in'ab'])
for e in ES:
    a={}
    for d in('rb','rbm'):
        k=clue(f'L_{d}_{e}')
        for x in json.load(open(f'{S}{d}/{e}/w/0.json')):
            z=f"{x['sym']}|{x['t']}"
            if x['side']=='LONG' and z in k and x['sym'] not in no:a[(x['sym'],x['t'])]=(x['t'],x['e'],x['sym'],x['r'],1,0,k[z],0)
    LO.append((0 if e<=26 else 1,sorted(a.values(),key=lambda q:q[0])))
def vers(l,sd): # sd -1 short, 1 long
    v=np.array([q[6] for q in l]);R,M,G,HR,HM,HG=v.T;A=sd*(R-50)>0;B=sd*(M-G)>0;C=A&B
    return{'A RSI agrees':A,'B MACD agrees':B,'C both':C,'D both, RSI not stretched':C&(sd*(R-50)<20),'E both, MACD past zero':C&(sd*M>0),'F both on the 1 hour':(sd*(HR-50)>0)&(sd*(HM-HG)>0)}
def sim(T,sd,ok,drop):
    op=[];seen=set();dr={};out=[]
    for k,q in enumerate(T):
        if not ok[k] or drop is not None and drop[k]<.1:continue
        now=q[0]+1;k2=[]
        for o in op:
            if o[0]>now:k2.append(o)
            else:dr[o[0]//D8]=dr.get(o[0]//D8,0)+o[3]
        op=k2;d=now//D8;e,s,r,w=q[1]+1,q[2],q[3],q[4]
        if(s,d) in seen or any(o[1]==s for o in op):continue
        if sd<0 and(dr.get(d,0)<=-2 or len(op)>=6 or(op and sum(o[2] for o in op)+w>4.8+1e-9)) or sd>0 and len(op)>=4:continue
        seen.add((s,d));op.append((e,s,w,r));out.append((e,r))
    return out
def acct(a):
    sd,name,Z,seed=a;L=SH if sd<0 else LO;np_=3 if sd<0 else 2;tot=np.zeros((Z,np_));F=tot.copy();N=tot.copy();Wn=tot.copy()
    for z in range(Z):
        rg=np.random.default_rng(100+z);al=[[] for _ in range(np_)];rs=np.random.default_rng(seed) if seed is not None else None
        for g,l in L:
            ok=np.ones(len(l),bool) if name is None else (rs.random(len(l))<name) if rs is not None else vers(l,sd)[name];al[g]+=sim(l,sd,ok,rg.random(len(l)) if z else None)
        for g,x in enumerate(al):
            r=np.array([y[1] for y in sorted(x)]);c=np.r_[0,np.cumsum(r)];tot[z,g]=r.sum();F[z,g]=(np.maximum.accumulate(c)-c).max();N[z,g]=len(r);Wn[z,g]=(r>0).sum()
    return tot.mean(0),F.mean(0),N.mean(0),Wn.mean(0)
if __name__=='__main__':
    p=Pool(4)
    for sd,L,PN in((-1,SH,['2022-24','2025-26','2020-22']),(1,LO,['2023-24','2025-26'])):
        l=[q for _,x in L for q in x];g=np.array([g for g,x in L for _ in x]);r=np.array([q[3] for q in l]);W=(np.array([q[0] for q in l])//(7*D8)).astype(int);W-=W.min();V=vers(l,sd);n=len(l)
        def df(k,m):
            a,b=k&m,~k&m;z=np.zeros(n);z[a]=(r[a]-r[a].mean())/a.sum();z[b]=-(r[b]-r[b].mean())/b.sum();d=r[a].mean()-r[b].mean();return d,d/np.sqrt((np.bincount(W,z)**2).sum())
        print('\n'+('SHORTS' if sd<0 else 'LONGS'),n,'trades, every setup:',' | '.join(f'{PN[i]} {(g==i).sum()} {r[g==i].mean():+.3f}R' for i in range(len(PN))));print('version: kept share | R kept, R skipped (t) per period || the later periods together');res={}
        for nm,k in V.items():
            x=[df(k,g==i) for i in range(len(PN))]+[df(k,g>0)];res[nm]=x;print(f'{nm:27s}{100*k[g==0].mean():3.0f}% | '+' | '.join(f'{r[k&(g==i)].mean():+.3f}, {r[~k&(g==i)].mean():+.3f} ({x[i][1]:4.1f})' for i in range(len(PN)))+f' || {x[-1][0]:+.3f} (t {x[-1][1]:.1f})')
        Z=11;A=dict(zip([None]+list(V),p.map(acct,[(sd,None,Z,None)]+[(sd,nm,Z,None) for nm in V],chunksize=1)));sh=lambda a:' | '.join(f'{a[0][i]:+4.0f}R {a[3][i]:4.0f} won {a[2][i]-a[3][i]:4.0f} lost, fall {a[1][i]:3.0f}' for i in range(len(PN)))
        print('ACCOUNT',' | '.join(PN));[print(f"{nm or 'now, no confirmation':27s}",sh(a)) for nm,a in A.items()]
        c=[nm for nm,k in V.items() if .2<=k[g==0].mean()<=.95];pk=max(c,key=lambda nm:res[nm][0][1]);k=V[pk];o=range(1,len(PN));B=A[None];a=A[pk]
        x=acct((sd,pk,1,None))[0][1:].sum();q=[y[0][1:].sum() for y in p.map(acct,[(sd,float(k[g>0].mean()),1,s) for s in range(200)],chunksize=5)];bt=100*np.mean(np.array(q)<x)
        m=[all(res[pk][i][0]>0 for i in o),res[pk][-1][1]>=2,all(a[0][i]>B[0][i] and a[0][i]>0 and a[1][i]<=B[1][i] for i in o),bt>=95];print('PICK',pk,f'| beats {bt:.0f}% of random skips | marks',*[bool(y) for y in m],'PASS' if all(m) else 'FAILED')
