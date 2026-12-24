import json,glob,os,re,numpy as np
from urllib.parse import unquote
S='/tmp/claude-0/s/494995305818/scratchpad';ES=[5,8,11,14,17,20,23,26,29,32,35,38,41,44,47]
st={(d,e):json.loads(re.search(r'"testStart":(\d+)',open(f'{S}/{d}/{e}/bt-cache/15m-80d-top40.json').read(400))[1]) for d in('rb','rbm') for e in ES}
V={}
for d in('rb','rbm'):
    for e in ES:
        for c in(1,2):
            for f in glob.glob(f'{S}/flt/{d}-{e}-{c}/bt-out/.runs/*.json'):
                n=os.path.basename(f)[:-5];n=n[2:] if n.startswith('q_') else 'BASE'
                V.setdefault(n,{})[d,e]=[t for t in json.load(open(f)) if t['side']=='SHORT' and t['t']>=st[d,e] and t['r'] is not None]
def acct(T,cap=4):
    op=[];s=0;ld={};n=0;K=[]
    for x in sorted(T,key=lambda x:x['t']):
        op=[q for q in op if q>x['t']]
        if len(op)>=cap or ld.get(x['sym'])==x['t']//864e5:continue
        op.append(x['e']);ld[x['sym']]=x['t']//864e5;K.append((x['e'],x['r']))
    return sum(k[1] for k in K),len(K),K
def fall(L):
    c=np.r_[0,np.cumsum([k[1] for k in sorted(L)])];return (np.maximum.accumulate(c)-c).max()
G=(('2023-24 pick',[('rb',e) for e in ES[:8]]),('2025-26',[('rb',e) for e in ES[8:]]),('coins 41-80',[('rbm',e) for e in ES]))
def row(n,g):
    o=[]
    for nm,ks in G:
        a=[g(k) for k in ks];b=[B[k] for k in ks];o.append(f"{sum(x[0] for x in a):+5.0f}R {sum(x[1] for x in a):4d}tr fall{fall([q for x in a for q in x[2]]):3.0f} better {sum(x[0]>y[0]+.01 for x,y in zip(a,b)):2d}/{len(ks)}")
    print(f'{n:14s}',' | '.join(o))
if __name__=='__main__':
    print({k:len(v) for k,v in V.items() if len(v)!=30})
    B={k:acct(v) for k,v in V['BASE'].items()};print(' '*14,' | '.join(n.ljust(34) for n,_ in G));row('LIVE',lambda k:B[k])
    for n in V:
        if n!='BASE':row(n,lambda k:acct(V[n][k]))
    print('\nSLOTS')
    for c in(2,3,4,6,9,999):row(f'max {c} open',lambda k:acct(V['BASE'][k],c))
