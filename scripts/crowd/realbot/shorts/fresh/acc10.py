import json,sys,os,bisect,datetime,numpy as np
S='/tmp/claude-0/s/494995305818/scratchpad/';sys.path.insert(0,S+'flt')
D8=864e5;W=7*D8;Q=900000
P=json.load(open(S+'fr/plan.json'));D=[];AR=[];EV=[];LV=[]
for i,p in enumerate(P):
    o={};a={};ev={};lv={}
    for h in'ab':
        f=f'{S}fr/s10-f{i}{h}.json'
        if not os.path.exists(f):continue
        z=json.load(open(f))
        for n,l in z['out'].items():o.setdefault(n,{}).update({(q[2],q[0]):q for q in l})
        for n,l in z['allr'].items():a.setdefault(n,[]).extend(l)
        for q in z['every']:ev[(q[0],q[1])]=q
        k=json.load(open(f'{S}fr/out/f{i}{h}/bt-cache/15m-80d-top40.json'))['k']
        for s,r in k.items():
            if s[-4:]!=':15m' or(s[:7]=='BTCUSDT' and h=='b'):continue
            v=np.array([x[4]*x[5] for x in r]);c=np.cumsum(v);d=c[95:]-np.r_[0,c[:-96]];lv[s[:-4]]={int((r[j+95][6]+1)//Q) for j in np.flatnonzero(d>=3e7)}
    D.append({n:sorted(x.values(),key=lambda q:(q[0],-q[6])) for n,x in o.items()});AR.append(a);EV.append(ev);LV.append(lv)
SH=[]
for lv,ev in zip(LV,EV):
    n={};b={}
    for l in lv.values():
        for x in l:n[x]=n.get(x,0)+1
    for s,t in ev:
        for x in range(int((t+1)//Q),int((t+1)//Q)+8):b.setdefault(x,set()).add(s)
    SH.append({x:len([s for s in b.get(x,()) if x in lv.get(s,())])/c if c>=20 else 0 for x,c in n.items()})
def sim(T,drop=None,sh=None):
    op=[];seen=set();K=[];dr={}
    for i,q in enumerate(T):
        if q[6]<3e7 or(drop is not None and drop[i]<.1) or(sh is not None and sh.get((q[0]+1)//Q,0)<.05):continue
        t,e,s,r,w=q[0],q[1],q[2],q[3],q[5];n=[]
        for o in op:
            if o[0]>t:n.append(o)
            else:dr[o[0]//D8]=dr.get(o[0]//D8,0)+o[3]
        op=n;d=t//D8
        if dr.get(d,0)<=-2 or(s,d) in seen or len(op)>=6 or(op and sum(o[2] for o in op)+w>4.8+1e-9) or any(o[1]==s for o in op):continue
        seen.add((s,d));op.append((e,s,w,r));K.append((e,r,t,s))
    return K
def fall(K):
    c=np.r_[0,np.cumsum([q[1] for q in sorted(K)])];return(np.maximum.accumulate(c)-c).max()
Z=21;X={}
for v in list(D[0])+['none under 5%']:
    n=v if v in D[0] else 'LIVE NOW';wk=np.zeros((6,Z,12));N=np.zeros((6,Z));F=np.zeros((6,Z))
    for z in range(Z):
        rg=np.random.default_rng(100+z);al=[]
        for i in range(6):
            T=D[i][n];K=sim(T,None if z==0 else rg.random(len(T)),SH[i] if n!=v else None);al+=K;N[i,z]=len(K)
            for q in K:wk[i,z,min(11,max(0,int((q[0]-P[i]['start'])//W)))]+=q[1]
        F[0,z]=fall(al)
    X[v]=(wk,N,F[0])
if __name__=='__main__':
    b=X['LIVE NOW'][0].sum(2);tt=lambda w:w.mean((0,2)).mean()/w.std((0,2)).mean()*72**.5
    print('coins over $30M per stretch',[len(l)-1 for l in LV],'setups over $30M',sum(sum(1 for _ in e) for e in EV))
    print(' '*20,*[datetime.datetime.utcfromtimestamp(p['start']/1e3).strftime('%b%y') for p in P[::-1]],'  average of 21 runs (10% missed), R, every trade, trades, weekly t, worst fall')
    for v,(w,N,F) in X.items():
        s=w.sum(2);m=s.mean(1);print(f"{v:18s} {' '.join('%+5.0f'%x for x in m[::-1])} = {m.sum():+5.0f}R all {s[:,0].sum():+5.0f}R {N.sum(0).mean():5.0f}tr t {tt(w):4.1f} fall {F.mean():3.0f} better {(m>b.mean(1)+1e-9).sum()}/6")
    print('\nSAME RETEST SETUPS, every one, no limits: live, version, gain, t per day, hours')
    for v in AR[0]:
        L=[x for a in AR for x in a[v]];d={}
        for x in L:d[x[0]//D8]=d.get(x[0]//D8,0)+x[1]-x[2]
        z=np.array(list(d.values()));print(f"{v:18s} {len(L)} {np.mean([x[2] for x in L]):+.3f} {np.mean([x[1] for x in L]):+.3f} {np.mean([x[1]-x[2] for x in L]):+.3f} t {z.sum()/np.sqrt((z**2).sum()):.1f} {np.mean([x[3] for x in L])/4:.0f}h")
    for k in(0,1):
        l=[q[2] for e in EV for q in e.values() if q[4]==k];print(['SMA','RETEST'][k],'every setup',len(l),'%+.3f'%np.mean(l),'per stretch',*['%+.3f'%np.mean([q[2] for q in e.values() if q[4]==k]) for e in EV[::-1]])
