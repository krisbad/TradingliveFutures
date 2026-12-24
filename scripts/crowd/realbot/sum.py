import json,glob,re,numpy as np
A={0:[],1:[]}
for e in [5,8,11,14,17,20,23,26,29,32,35,38,41,44,47]:
    L=open(f'{e}/log.txt').read();d=json.load(open(f'{e}/bt-cache/15m-80d-top40.json'));st=d['testStart'];o=[]
    fs=[json.load(open(f)) for f in glob.glob(f'{e}/bt-out/.runs/*.json')]
    def tot(ts):return round(sum(t['r'] for t in ts if t['t']>=st and t['side']=='SHORT' and t['r'] is not None),0)
    got={}
    for k in(0,1):
        m=re.search(rf'^wshort={k} .*S A ([-\d.]+) B ([-\d.]+)\]',L,re.M);got[k]=float(m[1])+float(m[2])
    for k in(0,1):
        c=[f for f in fs if abs(sum(t['r'] for t in f if t['t']>=st and t['side']=='SHORT' and t['r'] is not None)-got[k])<.3];T=[t for t in c[0] if t['t']>=st and t['side']=='SHORT' and t['r'] is not None];A[k]+=T;o+=[len(T),got[k]]
    print(np.datetime64(st,'ms').astype('datetime64[D]'),'now %4d tr %+7.1fR | wide %4d tr %+7.1fR'%tuple(o))
for k in(0,1):
    T=sorted(A[k],key=lambda t:t['t']);r=np.array([t['r'] for t in T]);t=np.array([x['t'] for x in T]);w=((t/36e5+72)//168).astype(int);v=np.bincount(w-w.min(),r-r.mean());op=[];K=[];ld={}
    for x in T:
        op=[q for q in op if q>x['t']]
        if len(op)>=4 or ld.get(x['sym'])==x['t']//864e5:continue
        op.append(x['e']);ld[x['sym']]=x['t']//864e5;K.append((x['e'],x['r']))
    c=np.r_[0,np.cumsum([b for a,b in sorted(K)])];h=np.array([(x['e']-x['t'])/36e5 for x in T])
    print(['NOW ','WIDE'][k],len(r),'tr %+.3fR t %.1f won %.0f%% held %.0fh over 24h %.0f%%'%(r.mean(),r.mean()/(np.sqrt((v**2).sum())/len(r)),100*(r>0).mean(),h.mean(),100*(h>24.3).mean()),'| 4 open at most: %+.0fR %d tr fall %.0fR'%(c[-1],len(K),(np.maximum.accumulate(c)-c).max()))
M={}
for k in(0,1):
    for x in A[k]:M.setdefault((x['sym'],x['t']),{})[k]=x['r']
s=[v for v in M.values() if len(v)==2];print('same trades',len(s),'now %+.3f wide %+.3f'%tuple(np.mean([[v[0],v[1]] for v in s],0)))
