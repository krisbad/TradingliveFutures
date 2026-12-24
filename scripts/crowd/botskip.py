# Does the 15m bot do better if it never buys a wild coin the crowd is long on? Bot-like trades of ideas.js (live targets, after costs), 2022-26. usage: python3 botskip.py
# Fixed first: skip a LONG if at the last 4-hour mark the coin was in the top fifth by accounts long AND the top quarter by hourly ATR % (the wild-coin rule).
# PASS = the skipped longs are worse than the others in 4 of 5 years, the account (max 4 a side) is better, and it beats 95% of random skips of the same size.
import json,os,re,numpy as np
N=json.load(open('m15/ml.names.json'));K=len(N);ic,ia=N.index('crowd'),N.index('atr');rng=np.random.default_rng(3);E=[]
for d in('y22/m15','m15'):
    seen=[];ss=set()
    for f in json.loads(os.popen(f"node -e \"console.log(JSON.stringify(require('fs').readdirSync('{d}')))\"").read()):
        if f.endswith('.bin'):
            s=re.sub(r'-\d+\.bin$','',f)
            if s not in ss:ss.add(s);seen.append(s)
    seen=[s for s in seen if s!='BTCUSDT']
    X=np.concatenate([np.fromfile(f'{d}/ml-{p}.f32',np.float32).reshape(-1,K)[:,[0,1,ic,ia]] for p in range(4)]);t=X[:,0].astype(int);o=np.argsort(t,kind='stable');X,t=X[o],t[o];u,st=np.unique(t,return_index=True);en=np.r_[st[1:],len(t)];rk={}
    for a,b,h in zip(st,en,u):
        x=X[a:b];ok=np.isfinite(x[:,2])&np.isfinite(x[:,3]);x=x[ok]
        if len(x)<20:continue
        c=x[:,2].argsort().argsort()/(len(x)-1);w=x[:,3].argsort().argsort()/(len(x)-1)
        for r,p,q in zip(x,c,w):rk[(h,seen[int(r[1])])]=(p,q)
    lo,hi=((455832,464592) if d[0]=='y' else (464592,10**9));raw=0
    for p in range(4):
        for e in json.load(open(f'{d}/id-{p}.json')):
            if e[0]!='1 bot-like' or e[4] is None:continue
            h=e[2]/36e5
            if not lo<=h<hi:continue
            raw+=1;k=rk.get((int(h//4*4),e[3]));E.append((h,e[1],e[3],e[4],*(k or (np.nan,np.nan)),e[6] if e[6] is not None else np.nan))
    print(d,'bot-like trades',raw,'coins',len(seen))
E.sort(key=lambda e:e[0]);h=np.array([e[0] for e in E]);sd=np.array([e[1] for e in E]);sy=np.array([e[2] for e in E]);r=np.array([e[3] for e in E]);c=np.array([e[4] for e in E]);w=np.array([e[5] for e in E]);c0=np.array([e[6] for e in E]);yr=(h.astype('datetime64[h]').astype('datetime64[Y]').astype(int)+1970)
g=np.isfinite(c)&np.isfinite(c0);print('with a rank',np.isfinite(c).sum(),'of',len(c),'; crowd rank against the older file: link',round(np.corrcoef(c[g],c0[g])[0,1],3))
def T(l,m):
    x=r[m];d=(h[m]//24).astype(int);z=np.bincount(d-d.min(),x-x.mean());print(f'{l:44s}'+' '.join(f'{r[m&(yr==y)].mean() if (m&(yr==y)).any() else 0:+.2f}/{(m&(yr==y)).sum()}' for y in range(2022,2027)),f'| {x.sum():+.0f}R {len(x)} tr {x.mean():+.3f} t {x.mean()/(np.sqrt((z**2).sum())/len(x)):.1f}')
for nm,s in(('LONG',1),('SHORT',-1)):
    a=(sd==s)&np.isfinite(c);p=c>=.8;v=w>=.75;print('\n'+nm+'  average R / trades per year');T('all',a);T('THE RULE: crowd long + wild',a&p&v);T('the others',a&~(p&v));T('crowd long, not wild',a&p&~v);T('wild, crowd not long',a&v&~p);T('neither',a&~v&~p);T('crowd top quarter (paper test today)',a&(c>=.75))
L=(sd==1)&np.isfinite(c);b=L&(c>=.8)&(w>=.75);x=np.flatnonzero(L);n=b.sum();q=np.array([r[rng.choice(x,n,False)].sum() for _ in range(5000)]);print(f'\nskip saves {-r[b].sum():+.1f}R; random skips of {n}: middle {-np.median(q):+.1f}R; rule beats {100*(q>r[b].sum()).mean():.1f}%')
b2=L&(c>=.75);n=b2.sum();q=np.array([r[rng.choice(x,n,False)].sum() for _ in range(5000)]);print(f'crowd top quarter: saves {-r[b2].sum():+.1f}R; random {-np.median(q):+.1f}R; beats {100*(q>r[b2].sum()).mean():.1f}%')
