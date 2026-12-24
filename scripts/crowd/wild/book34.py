# PLAN34.md. python3 book34.py
import sys;sys.path.insert(0,__file__.rsplit('/',1)[0])
import json,numpy as np,prem21 as p
al,X=p.table();X=X[np.argsort(X[:,0],kind='stable')];t=X[:,0].astype(int);N=p.N;ix={s:i for i,s in enumerate(al)};B={};miss=files=thin=0
for k in range(4):
    for l in open(p.S+f'book/b-{k}.jsonl'):
        s,d,a=json.loads(l);files+=1
        if a is None:miss+=1;continue
        if s not in ix:continue
        h=int(np.datetime64(d+'T00','h').astype(int))
        for j in range(5):
            if a[j][0]>=60 and a[j][2]>=60:B[(h+4*j+4,ix[s])]=(a[j][1],a[j][3],a[j][4])
            else:thin+=1
m=np.array([(int(h),int(s)) in B for h,s in zip(t,X[:,1])]);X=X[m];t=t[m];b=np.array([B[(int(h),int(s))] for h,s in zip(t,X[:,1])]);n=len(X);print(files,'files,',miss,'missing,',thin,'thin 4-hour blocks left out;',n,'coin moments used')
u,f=np.unique(t,return_index=True);f=np.r_[f,n];gs=[(a,z) for a,z in zip(f[:-1],f[1:]) if z-a>=20];D=lambda s:int(np.datetime64(s+'T00','h').astype(int));Y0,Y1,Y2=D('2023-01-01'),D('2025-01-01'),D('2026-12-01');at=X[:,N.index('atr')];cost=.0014/np.maximum(3*at,.006)
def rank(x):
    o=np.full(n,np.nan)
    for a,z in gs:o[a:z]=np.argsort(np.argsort(x[a:z],kind='stable'))/(z-a-1)
    return o
R=[rank(b[:,0]),rank(b[:,1])];C=rank(X[:,N.index('crowd')]);V=rank(at);print('buy share middle, 1%% %.3f, 5%% %.3f; steps %d, coins a step %.0f'%(*np.median(b[:,:2],0),len(gs),n/len(gs)))
def tt(v,h): # mean and t, grouped in 8-day blocks (two sampled days)
    k=(h-Y0)//192;mm=v.mean();w=np.bincount(k,v-mm);return mm,mm*len(v)/np.sqrt((w**2).sum()),len(v)
def rel(sel,r): # against the other coins of the same moment
    o=np.full(n,np.nan)
    for a,z in gs:
        q=sel[a:z]
        if q.any() and (~q).any():o[a:z][q]=r[a:z][q]-r[a:z][~q].mean()
    k=np.isfinite(o);return o,k
E=(t>=Y0)&(t<Y1);L=(t>=Y1)&(t<Y2);out=[]
for w in(0,1):
    for hi in(0,1):
        sel=(R[w]>=.8) if hi else (R[w]<=.2)
        for side,col in(('short',3),('buy',2)):
            r=X[:,col];o,k=rel(sel,r);out.append((f"{('1%','5%')[w]} {'most' if hi else 'fewest'} buy orders, {side}",tt(r[sel&E],t[sel&E]),tt(r[sel&L],t[sel&L]),tt(o[k&E],t[k&E]),tt(o[k&L],t[k&L]),tt((r-cost)[sel&L],t[sel&L])))
out.sort(key=lambda x:-x[1][1]);print('\nversion                          2023-24: R each, t, setups | against other coins, t || 2025-26 | against other coins, t')
for x in out:print(f'{x[0]:32s} {x[1][0]:+.3f} {x[1][1]:5.1f} {x[1][2]:6d} | {x[3][0]:+.3f} {x[3][1]:5.1f} || {x[2][0]:+.3f} {x[2][1]:5.1f} {x[2][2]:6d} | {x[4][0]:+.3f} {x[4][1]:5.1f}')
q=[x for x in out if x[1][2]>=300 and x[1][0]>0]
if q:
    x=q[0];k=[x[2][0]>0 and x[2][1]>=2,x[5][0]>0,x[4][0]>0 and x[4][1]>=2];print(f'\nPICK {x[0]}; double costs {x[5][0]:+.3f}R\nMARKS',[bool(y) for y in k],'PASS' if all(k) else 'FAILED')
else:print('\nNONE plus on 2023-24: FAILED')
W=(C>=.8)&(V>=.75);r=X[:,3];print('\nWild Coin Short setups by the 5% clue: over the middle | under it')
for nm,e in(('2023-24',E),('2025-26',L),('both',E|L)):
    a,z=W&e&(R[1]>.5),W&e&(R[1]<=.5);A,Z=tt(r[a],t[a]),tt(r[z],t[z]);s=np.where(a,1,-1)[a|z];h=t[a|z];y=r[a|z];d=np.where(s>0,(y-A[0])/A[2],-(y-Z[0])/Z[2]);se=np.sqrt((np.bincount((h-Y0)//192,d)**2).sum());print(f'  {nm}: {A[0]:+.3f}R x {A[2]} | {Z[0]:+.3f}R x {Z[2]} | difference {A[0]-Z[0]:+.3f}, t {(A[0]-Z[0])/se:.1f}')
# second count of the first row, plain loops
nm=out[0][0];w=0 if nm[0]=='1' else 1;hi='most' in nm;col=3 if 'short' in nm else 2;tot=cnt=0;by={}
for i in range(n):by.setdefault(int(t[i]),[]).append(i)
for h,l in by.items():
    if not(Y0<=h<Y1) or len(l)<20:continue
    s=sorted(l,key=lambda i:b[i,w])
    for j,i in enumerate(s):
        if (j/(len(l)-1)>=.8) if hi else (j/(len(l)-1)<=.2):tot+=X[i,col];cnt+=1
print('second count',cnt,round(tot/cnt,6),'first',out[0][1][2],round(float(out[0][1][0]),6))
