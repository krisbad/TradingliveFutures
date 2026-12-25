# second count of PLAN112: RSI and MACD of 1,000 random trades with pandas-free own code from the candle files
import json,sys,random,glob,numpy as np
S=sys.argv[1]+'/';random.seed(12);F=sorted(glob.glob(S+'r112/*.json'));ok=n=0;bad=[]
def ema(c,k):
    w=2/(k+1);o=[c[0]]
    for x in c[1:]:o.append(o[-1]*(1-w)+x*w)
    return np.array(o)
def f(c):
    d=np.diff(c);up=np.where(d>0,d,0);dn=np.where(d<0,-d,0);a,b=up[:14].mean(),dn[:14].mean()
    for x,y in zip(up[14:],dn[14:]):a+=(x-a)/14;b+=(y-b)/14
    m=ema(c,12)-ema(c,26);s=ema(np.r_[0,m[1:]],9);return 100-100/(1+a/b) if b else 100,m[-1],s[-1]
for i in random.sample([i for i in range(len(F)) if len(json.load(open(F[i])))>=50],20):
    k,p=F[i].split('/')[-1][:-5].split('_',1);p=p.replace('_','/') if k=='L' else p;cf={'S':f'flt2/{p}','N':f'sm/out/{p}','F':f'fr/out/{p}','L':p}[k];D=json.load(open(f'{S}{cf}/bt-cache/15m-80d-top40.json'))['k'];C=json.load(open(F[i]))
    for z in random.sample(sorted(C),50):
        s,t=z.split('|');t=int(t);a=[r for r in D[s+':15m'] if r[6]<=t];b=[r for r in D[s+':1h'] if r[6]<=t];q=float(a[-1][4]);x=f(np.array([float(r[4]) for r in a]));y=f(np.array([float(r[4]) for r in b]));u=[x[0],x[1]/q*1e4,x[2]/q*1e4,y[0],y[1]/q*1e4,y[2]/q*1e4];g=np.allclose(u,C[z],atol=2e-3,rtol=1e-4);n+=1;ok+=g
        if not g:bad.append((z,np.round(u,3).tolist(),C[z]))
print('RSI and MACD equal in',ok,'of',n,bad[:2])
