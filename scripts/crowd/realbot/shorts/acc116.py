# PLAN116.md: python3 acc116.py <scratch>
import json,sys,glob,numpy as np
S=sys.argv[1]+'/';no=set(open(S+'notcoin.txt').read().split());E={}
for f in glob.glob(S+'r116/*.json'):
    k=f.split('/')[-1];K,p=k[:-5].split('-',1);e=None if K=='F' else int(''.join(c for c in p.split('-')[-1] if c.isdigit()));g=2 if K=='F' else 0 if p[:2] in('n1','n2') or e<=26 else 1
    for q in json.load(open(f))['every']:
        if q[0] not in no:E[(q[0],q[1],q[2])]=(g,*q[1:])
A=np.array(list(E.values()),float);g,t,k,m,v=A[:,0],A[:,1],A[:,2],A[:,3:8],A[:,9];m=m-np.where(v<3e7,.0006*A[:,8],0)[:,None];W=(t//6048e5).astype(int);W-=W.min();N=['live','h96','one target 2R','one target 2.5R','one target 3R']
def tt(s,d):
    y=d[s];return(y.mean(),y.mean()*len(y)/np.sqrt((np.bincount(W[s],y-y.mean())**2).sum())) if s.sum()>50 else(0,0)
for nm,z in(('$5-30M A DAY, not used before',v<3e7),('over $30M (the trades of round 114)',v>=3e7)):
    print('\n'+nm,'setups',z.sum(),'live 2022-24 %+.3f | 2025-26 %+.3f | 2020-22 %+.3f'%tuple(m[z&(g==i),0].mean() if (z&(g==i)).any() else 0 for i in(0,1,2)));print('against live, R a trade (t): 2022-24 | 2025-26 | 2020-22 || all | RETEST | SMA20 || own R a trade 2022-24 | 2025-26')
    for i in range(1,5):
        d=m[:,i]-m[:,0];x=[tt(z&(g==j),d) for j in(0,1,2)]+[tt(z,d),tt(z&(k==1),d),tt(z&(k==0),d)];print(N[i].ljust(16),' | '.join('%+.3f (%4.1f)'%y for y in x[:3]),'||',' | '.join('%+.3f (%4.1f)'%y for y in x[3:]),'|| %+.3f | %+.3f'%tuple(m[z&(g==j),i].mean() for j in(0,1)))
        if i==1 and '5-30' in nm:M=[x[0][0]>0 and x[1][0]>0,x[3][1]>=2,x[4][0]>0 and x[5][0]>0]
print('\nMARKS',*[bool(a) for a in M],'PASS' if all(M) else 'FAILED')
