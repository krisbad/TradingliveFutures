from wave2 import *
import json,collections
CN={}
for k in ks:
    ds=(('n1','n2') if k[0]==2 else ('rb','rbm','n3'));e=k[1]+100 if k[0]==2 else k[1];sy=collections.defaultdict(set)
    for d in ds:
        for s,l in json.load(open(f'nb-{d}-{e}.json')).items():
            for x in l:sy[x].add(s)
    CN[k]={x:len(v) for x,v in sy.items()}
OLD={k:WV[k,2].copy() for k in ks}
den={}
for k in ks:
    t0=A[k][0][0];last=np.median(list(CN[k].values()));d=[]
    for i in range(len(OLD[k])):last=CN[k].get(int((t0+i*Q)//144e5),last);d.append(max(5,last))
    den[k]=np.array(d)
print('coins over 30M, middle per stretch',[int(np.median(den[k])) for k in ks])
NEW={k:OLD[k]*NC[k]/den[k] for k in ks};CNT={k:OLD[k]*NC[k] for k in ks}
b=np.concatenate([run((1,0))[i][1] for i in range(18)]) if 0 else np.array([x[1] for x in run((1,0))])
import wave2
def show(n,src,th):
    for k in ks:WV[k,2]=src[k]/th*.15+1e-12
    fr=np.mean([v>=.15 for k in ks for v in wv(k,2)])
    for nm,a in(('both',(1.5,1)),):
        o=run(a);w=np.array([x[1] for x in o]);print(n,th,f'wave share of setups {100*fr:.0f}%',' | '.join(cell(o,g) for g in(0,1,2)),f'all {w.sum():+.0f}R same-spread {w.sum()/w.std()*b.std():+.0f}R stretches {((w.sum(1)/w.std())>(b.sum(1)/b.std())).sum()}/18')
show('old: all coins',OLD,.15)
for t in(.15,.2,.25,.3,.35):show('share of >30M coins',NEW,t)
for t in(6,8,10,12,15):show('plain count',CNT,t)
print();show('CHOSEN',NEW,.18)
n=0;W=0
for k in ks:
    v=np.array(wv(k,2))>=.15;K=sim2(A[k],v,1.5,1)
    m={(t[1],t[3]) for t,b in zip(A[k],v) if b};x=sum((e,r/1.5) in m or any(abs(e-a)<1 and abs(r/1.5-c)<1e-9 for a,c in ()) for e,r in K);n+=x;W+=80
print('wave trades taken',n,'in',W,'days =',round(n/W,2),'a day')
