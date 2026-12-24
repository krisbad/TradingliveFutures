import json,numpy as np
N=['2.5 60/40 none (NOW)','2.5 thirds none','2.5 60/40 24h','2.5 thirds 24h','5 60/40 none','5 thirds none','5 60/40 24h','5 thirds 24h (tested)','5 thirds, 24h only if no TP1','3.75 thirds 24h','3.75 60/40 none']
def load(ds):
    E={}
    for d,p,lo,hi in ds:
        for k in range(p):
            for e in json.load(open(f'{d}/m15/va-{k}.json')):
                h=e[0]/36e5
                if lo<=h<hi:E[(e[0],e[1])]=e
    return list(E.values())
for nm,ds in(('40 biggest + others in that file',[('y22',4,455832,464592),('.',4,464592,1e9)]),('ranked 1-120',[('mid',8,455832,1e9)])):
    E=load(ds);t=np.array([e[0] for e in E]);y=t.astype('datetime64[ms]').astype('datetime64[Y]').astype(int)+1970;Z=np.array([e[2:] for e in E]);w=(t/36e5+72)//168;w=(w-w.min()).astype(int);print('\n',nm,len(E),'trades')
    for i,n in enumerate(N):
        r=Z[:,2*i];H=Z[:,2*i+1];d=r-Z[:,0];v=np.bincount(w,d-d.mean());print(f'{n:30s}{r.mean():+.3f} ['+' '.join(f'{r[y==q].mean():+.2f}' for q in range(2022,2027))+f'] won {100*(r>0).mean():.0f}% held {H.mean():.0f}h, over 24h {100*(H>24).mean():.0f}% | vs now {d.mean():+.3f} t {d.mean()/(np.sqrt((v**2).sum())/len(d)+1e-9):.1f}')
