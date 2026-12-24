# the live short filters one by one: python3 filt69.py (after filt69.sh and filt69v.js)
import json,os,glob,numpy as np
S='/tmp/claude-0/s/494995305818/scratchpad/';no=set(open(S+'notcoin.txt').read().split());N={'rally':'no short after a 3 hour rise','badpat':'bad patterns','btcbounce':'Bitcoin bounce and green candle','nocrt4h':'not after a 4h CRT sweep','cooldown':'4 hours rest per coin','btcvol':'wild Bitcoin','adxmin':'weak trend (ADX)','htf':'1 hour trend','volx':'volume 0.5x'}
VOL={}
for f in glob.glob(S+'filt/v-*.json'):VOL.update(json.load(open(f)))
B={};V={k:{} for k in N};sets={}
for d in glob.glob(S+'filt/*-*-*/bt-out/.runs'):
    key='-'.join(d.split('/')[-3].split('-')[:2])
    for f in glob.glob(d+'/*.json'):
        a=json.load(open(f));a=a.get('trades',a) if isinstance(a,dict) else a;n=os.path.basename(f);k=n[2:-5].split('=')[0] if n[:2]=='q_' else None;sets.setdefault(k,set()).add(key)
        for t in a:
            if t['side']=='SHORT' and t['r'] is not None and t['sym'] not in no and VOL.get(t['sym']+'|'+str(int(t['t'])),0)>=3e7:(B if k is None else V[k])[(t['sym'],t['t'])]=t
print('sets',{k:len(v) for k,v in sets.items()});D=lambda t:str(np.datetime64(int(t),'ms'))[:10]
def st(l,n=None):
    l=sorted(l,key=lambda t:t['t']);l=l[-n:] if n else l;r=np.array([t['r'] for t in l])
    if not len(r):return 'none'
    return f"{len(r)} trades from {D(l[0]['t'])}: {(r>0).sum()} won, {(r<=0).sum()} lost, {r.sum():+.0f}R ({r.mean():+.3f})"
print('PASSED all filters, every setup:',st(B.values()),'| last 300:',st(B.values(),300))
for k in N:
    X=[t for q,t in V[k].items() if q not in B];r=np.array([t['r'] for t in X]);w=np.array([int(t['t']//6048e5) for t in X])
    if len(r)>1:
        w-=w.min();T=r.mean()*len(r)/np.sqrt((np.bincount(w,r-r.mean())**2).sum())
    print(f'{N[k]:34s} BLOCKED {st(X)} t {T if len(r)>1 else 0:.1f} | last 300 blocked: {st(X,300)}')
