import json,glob,numpy as np
ES=[5,8,11,14,17,20,23,26,29,32,35,38,41,44,47];N={}
def S(ts,st):return [t for t in ts if t['t']>=st and t['side']=='SHORT' and t['r'] is not None]
B=[];V={i:[] for i in range(1,5)};W=[];import re
for e in ES:
    st=json.load(open(f'{e}/bt-cache/15m-80d-top40.json'))['testStart'];L=open(f'{e}/log.txt').read();fs=[S(json.load(open(f)),st) for f in glob.glob(f'../rb0/{e}/bt-out/.runs/*.json')]
    for k,D in((0,B),(1,W)):
        m=re.search(rf'^wshort={k} .*S A ([-\d.]+) B ([-\d.]+)\]',L,re.M);g=float(m[1])+float(m[2]);D+=[(e,t) for t in min(fs,key=lambda f:abs(sum(t['r'] for t in f)-g))]
    for i in V:V[i]+=[(e,t) for t in S(json.load(open(f'{e}/v/{i}.json')),st)]
base={(t['sym'],t['t']):t['r'] for e,t in B}
for n,T in(('NOW',B),('wide 5 ATR, thirds, 24h',W),('wide, thirds, no time limit',V[1]),('wide, 60/40, no time limit',V[2]),('3.75 ATR, thirds, no limit',V[3]),('2.5 ATR, thirds, no limit',V[4])):
    r=np.array([t['r'] for e,t in T]);ee=np.array([e for e,t in T]);p=[(t['t'],t['r']-base[(t['sym'],t['t'])]) for e,t in T if (t['sym'],t['t']) in base];d=np.array([x[1] for x in p]);w=np.array([(x[0]/36e5+72)//168 for x in p]).astype(int);v=np.bincount(w-w.min(),d-d.mean())
    op=[];K=[];ld={}
    for e,x in sorted(T,key=lambda z:z[1]['t']):
        op=[q for q in op if q>x['t']]
        if len(op)>=4 or ld.get(x['sym'])==x['t']//864e5:continue
        op.append(x['e']);ld[x['sym']]=x['t']//864e5;K.append((x['e'],x['r'],e))
    c=np.r_[0,np.cumsum([k[1] for k in sorted(K)])]
    print(f'{n:28s}{len(r)} tr {r.sum():+.0f}R {r.mean():+.3f} | same trades vs now {d.mean():+.3f} t {d.mean()/(np.sqrt((v**2).sum())/len(d)+1e-9):.1f} | better in {sum(r[ee==e].mean()>np.mean([t["r"] for q,t in B if q==e]) for e in ES)}/15 | account {c[-1]:+.0f}R fall {(np.maximum.accumulate(c)-c).max():.0f}R')
