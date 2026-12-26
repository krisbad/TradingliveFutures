# PLAN133.md. python3 stake133.py <scratch dir>
import sys;from pause132 import *
import subprocess
st=[(0,[f'S-{d}-{e}' for d in('n1','n2')]) for e in(5,8,11)]+[(0 if e<=26 else 1,[f'S-{d}-{e}' for d in('rb','rbm','n3')]+[f'N-{e}{h}' for h in'ab']) for e in ES]+[(2,[f'F-f{i}{h}' for h in'ab']) for i in range(6)]
G=np.array([g for g,_ in st]);NM=['LIVE','slower','only smaller','only bigger','upside down','one kind'];c=lambda x,a,b:max(a,min(b,x))
def stakes(T): # history inside this group of files, all setups over $30M
    A=[(q[0],q[1],q[3],q[7]) for q in T];t=np.array([a[0] for a in A]);e=np.array([a[1] for a in A]);r=np.array([a[2] for a in A]);k=np.array([a[3] for a in A]);W=np.ones((len(A),6));m={}
    for i in range(len(A)):
        key=(t[i],k[i])
        if key not in m:
            kn=(e<=t[i])&(t<t[i])&(t>=t[i]-DAY90);o=[1]*6
            def av(z,h):
                x=r[z][::-1];w=.5**(np.arange(len(x))/h);return (x*w).sum()/w.sum()
            z=kn&(k==k[i])
            if z.sum()>=20:a=av(z,50);o[0]=c(1+2*a,.5,1.5);o[1]=c(1+2*av(z,200),.5,1.5);o[2]=min(1,o[0]);o[3]=max(1,o[0]);o[4]=c(1-2*a,.5,1.5)
            if kn.sum()>=20:o[5]=c(1+2*av(kn,50),.5,1.5)
            m[key]=o
        W[i]=m[key]
    return W
def job(i):
    T=[q for q in shorts(st[i][1]) if q[6]>=3e7];W=stakes(T);out=[];ix={(q[1]+1,q[2]):n for n,q in enumerate(T)}
    for z in range(21):
        rg=np.random.default_rng(100+z);d=rg.random(len(T)) if z else None;op=[];seen=set();dr={};K=[]
        for k,q in enumerate(T):
            if d is not None and d[k]<.1:continue
            now=q[0]+1;mm=[]
            for o in op:
                if o[0]>now:mm.append(o)
                else:dr[o[0]//D8]=dr.get(o[0]//D8,0)+o[3]
            op=mm;y=now//D8
            if dr.get(y,0)<=-2 or(q[2],y) in seen or len(op)>=6 or(op and sum(o[2] for o in op)+q[5]>4.8+1e-9) or any(o[1]==q[2] for o in op):continue
            seen.add((q[2],y));op.append((q[1]+1,q[2],q[5],q[3]));K.append(k)
        out.append(np.array([(T[k][1],T[k][3],*W[k]) for k in K]))
    smp=random.Random(i).sample(range(len(T)),21);chk=[]
    for n in smp:
        t=T[n][0];h=[{'side':'SHORT','k':'RETEST' if q[7] else 'SMA','t':q[0],'rr':q[3]} for q in T if q[1]<=t and q[0]<t and t-q[0]<=DAY90];chk.append((h,'RETEST SHORT' if T[n][7] else 'SMA SHORT',W[n][0]))
    return out,chk
if __name__=='__main__':
    X=Pool(4).map(job,range(len(st)),chunksize=1);PN=['2022-24','2025-26','2020-22'];R={}
    print('at the same average size: gain over flat (t by week), average stake, worst fall against flat');Z=21
    fl=lambda y:(lambda c:(np.maximum.accumulate(c)-c).max())(np.r_[0,np.cumsum(y)])
    print('flat'.ljust(14),' | '.join('%+.0fR'%np.mean([sum(X[i][0][z][:,1].sum() for i in np.flatnonzero(G==g)) for z in range(Z)]) for g in(0,1,2)))
    for v,n in enumerate(NM):
        P=[];ST_=np.zeros(len(st));wk={};s=n.ljust(14)
        for g in(0,1,2):
            a=[]
            for z in range(Z):
                K=[X[i][0][z] for i in np.flatnonzero(G==g)];w=np.concatenate([k[:,2+v] for k in K]).mean();f0=f1=0
                for i,k in zip(np.flatnonzero(G==g),K):
                    d=k[:,1]*(k[:,2+v]/w-1);ST_[i]+=d.sum()/Z
                    for tm,x in zip(k[:,0],d):u=int(tm//(7*D8));wk[g,u]=wk.get((g,u),0)+x/Z
                y=np.concatenate([k[np.argsort(k[:,0])][:,1] for k in K]);yy=np.concatenate([(k[:,1]*k[:,2+v]/w)[np.argsort(k[:,0])] for k in K]);a.append((yy.sum()-y.sum(),w,fl(yy),fl(y)))
            a=np.mean(a,0);h=np.array([x for (q,u),x in wk.items() if q==g]);P.append((*a,h.sum()/np.sqrt(((h-h.mean())**2).sum()+1e-9)));s+=' | %+4.0fR (%.1f) %.2fx fall %.0f/%.0f'%(a[0],P[-1][4],a[1],a[2],a[3])
        h=np.array([x for (q,u),x in wk.items() if q>0]);t2=h.sum()/np.sqrt(((h-h.mean())**2).sum()+1e-9);b=int((ST_[G>0]>1e-9).sum());N=(G>0).sum()
        M=[P[1][0]>0 and P[2][0]>0,t2>=2,b>=.6*N,all(P[g][2]<=P[g][3]+1e-9 for g in(1,2))];R[n]=(P[0][0],M);print(s,'| later t %.1f, better in %d of %d'%(t2,b,N))
    pk=max(R,key=lambda n:R[n][0])
    for n in dict.fromkeys([pk,'LIVE']):print('PICK' if n==pk else 'JUDGED',n,'MARKS',*[bool(m) for m in R[n][1]],'PASS' if all(R[n][1]) else 'FAILED')
    C=[c for _,q in X for c in q];json.dump([[h,a,float(w)] for h,a,w in C],open(S+'chk133.json','w'))
