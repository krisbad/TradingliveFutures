# shared by PLAN113 and later exit rounds: versions of the exits on the bot's real shorts, same setups and exact live account.  python3 acct_v.py <scratch> <folder> <live + tolerance R>
import json,sys,os,numpy as np
from multiprocessing import Pool
S=sys.argv[1]+'/';DR=sys.argv[2];TOL=float(sys.argv[3]);D8=864e5;no=set(open(S+'notcoin.txt').read().split());ks=[(0,[f'S-{d}-{e}' for d in('n1','n2')]) for e in(5,8,11)]+[(0 if e<=26 else 1,[f'S-{d}-{e}' for d in('rb','rbm','n3')]+[f'N-{e}{h}' for h in'ab']) for e in range(5,48,3)]+[(2,[f'F-f{i}{h}' for h in'ab']) for i in range(6)]
O=[];E={}
for n,(g,fs) in enumerate(ks):
    o={}
    for f in fs:
        p=f'{S}{DR}/{f}.json'
        if not os.path.exists(p):continue
        z=json.load(open(p))
        for v,l in z['out'].items():o.setdefault(v,{}).update({(q[2],q[8]):q for q in l if q[2] not in no and q[6]>=3e7})
        for q in z['every']:
            if q[0] not in no:E[(q[0],q[1])]=(g,*q[1:])
    O.append((g,{v:sorted(x.values(),key=lambda q:(q[0],-q[6])) for v,x in o.items()}))
VN=list(O[0][1]);PN=['2022-24','2025-26','2020-22']
def sim(T,drop):
    op=[];seen=set();dr={};out=[]
    for k,q in enumerate(T):
        if drop is not None and drop[k]<.1:continue
        now=q[0]+1;k2=[]
        for o in op:
            if o[0]>now:k2.append(o)
            else:dr[o[0]//D8]=dr.get(o[0]//D8,0)+o[3]
        op=k2;d=now//D8;e,s,r,w=q[1]+1,q[2],q[3],q[5]
        if dr.get(d,0)<=-2 or(s,d) in seen or len(op)>=6 or(op and sum(o[2] for o in op)+w>4.8+1e-9) or any(o[1]==s for o in op):continue
        seen.add((s,d));op.append((e,s,w,r));out.append((e,r))
    return out
def acct(v,Z=21):
    X=np.zeros((Z,3,4))
    for z in range(Z):
        rg=np.random.default_rng(100+z);al=[[],[],[]]
        for g,o in O:al[g]+=sim(o[v],rg.random(len(o[v])) if z else None)
        for g,x in enumerate(al):
            r=np.array([y[1] for y in sorted(x)]);c=np.r_[0,np.cumsum(r)];X[z,g]=r.sum(),(np.maximum.accumulate(c)-c).max(),(r>0).sum(),(r<=0).sum()
    return X.mean(0)
if __name__=='__main__':
    A=np.array(list(E.values()),float);g,t,k,m=A[:,0],A[:,1],A[:,2],A[:,3:];W=(t//(7*D8)).astype(int);W-=W.min()
    def tt(y):w=W[y[0]];y=y[1];return y.mean(),y.mean()*len(y)/max(1e-9,np.sqrt((np.bincount(w,y-y.mean())**2).sum()))
    print('setups',len(A),'live',' | '.join('%s %+.3fR'%(PN[i],m[g==i,0].mean()) for i in(0,1,2)));print('version: how many change | R a trade against live (t) || 2025-26 and 2020-22 together | SMA20, RETEST alone, all periods');R={}
    for i,v in enumerate(VN[1:],1):
        d=m[:,i]-m[:,0];x=[tt((g==j,d[g==j])) for j in(0,1,2)]+[tt((g>0,d[g>0]))];R[v]=x;print(f"{v:14s}{100*np.mean(abs(d)>1e-9):3.0f}% | "+' | '.join('%+.3f (%4.1f)'%y for y in x[:3])+' || %+.3f (t %.1f)'%x[3]+' | %+.3f, %+.3f'%(d[k==0].mean(),d[k==1].mean()))
    with Pool(4) as p:B=dict(zip(VN,p.map(acct,VN,chunksize=1)))
    print('ACCOUNT, exact live limits, average of 21 runs:',' | '.join(PN));[print(f'{v:14s}',' | '.join('%+4.0fR %4.0f won %4.0f lost, fall %3.0f'%(x[0],x[2],x[3],x[1]) for x in b)) for v,b in B.items()]
    pk=max(VN[1:],key=lambda v:R[v][0][1]);b,l=B[pk],B[VN[0]];M=[R[pk][1][0]>0 and R[pk][2][0]>0,R[pk][3][1]>=2,all(b[i][0]>l[i][0] and b[i][0]>0 and b[i][1]<=l[i][1]+TOL for i in(1,2))];print('PICK',pk,'MARKS',*[bool(x) for x in M],'PASS' if all(M) else 'FAILED')
