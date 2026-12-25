# PLAN122.md: python3 acc122.py <scratch>
import json,sys,glob,random,numpy as np
from fractions import Fraction;from math import gcd
S=sys.argv[1]+'/';no=set(open(S+'notcoin.txt').read().split());E={}
for f in glob.glob(S+'r122/*.json'):
    K,p=f.split('/')[-1][:-5].split('-',1);e=None if K=='F' else int(''.join(c for c in p.split('-')[-1] if c.isdigit()));g=2 if K=='F' else 0 if p[:2] in('n1','n2') or e<=26 else 1
    for s,t,k,px,r,kd,ez in json.load(open(f)):
        if s not in no:E[(s,t,kd)]=(g,t,k,r+.0014*ez,ez)
A=np.array(list(E.values()),float);g,t,k,gr,ez=A.T;net=gr-(.10+np.maximum(.05,k))/100*ez;W=(t//6048e5).astype(int);W-=W.min();c=k>.05
def diff(m,y):
    a=y[m&c].mean();b=y[m&~c].mean();u=np.where(c,(y-a)/(m&c).sum(),-(y-b)/(m&~c).sum())[m];return a,b,a-b,(a-b)/np.sqrt((np.bincount(W[m],u)**2).sum())
print('setups',len(A),'step over 0.05%%: %d'%c.sum());o=[]
for n,y in(('after costs',net),('before costs',gr)):
    for v,m in(('2022-24',g==0),('2025-26',g==1),('both',g<2)):
        x=diff(m,y);print(f'{n:13s}{v:8s} coarse %+.3fR ({(m&c).sum()}) | others %+.3fR ({(m&~c).sum()}) | difference %+.3fR (t %.1f)'%x);o.append(x)
print('PASS' if o[0][2]<0 and o[1][2]<0 and o[2][3]<=-2 else 'FAILED')
# second count of the steps, own code
random.seed(122);ok=n=0
for q in('r121/S-rb-44','r121/N-38b','r122/N-20a'):
    K,p=q.split('/')[1].split('-',1);D=json.load(open(S+{'S':f'flt2/{p}','N':f'sm/out/{p}'}[K]+'/bt-cache/15m-80d-top40.json'))['k'];R=json.load(open(S+q+'.json'))
    for x in random.sample(R,min(100,len(R))):
        kk=D[x[0]+':15m'];i=[r[6] for r in kk].index(x[1]);v=[Fraction('%.7g'%float(z)) for r in kk[max(0,i-199):i+1] for z in r[1:5]];d=1
        for z in v:d=d*z.denominator//gcd(d,z.denominator)
        s=0
        for z in v:s=gcd(s,int(z*d))
        n+=1;ok+=abs(100*s/d/float(kk[i][4])/x[2]-1)<1e-6
print('price steps by second code',ok,'of',n,'equal')
