import json,numpy as np,glob,re
S='/tmp/claude-0/s/494995305818/scratchpad/';src=open('/home/user/TradingliveFutures/scripts/crowd/wild/record43.py').read()
exec(src[:src.index("# cost of a trade")])
S='/tmp/claude-0/s/494995305818/scratchpad/';J=json.load(open(S+'lowrun/bt-out/low-vps/days.json'));low={k:set(v) for k,v in J['low'].items()};D=J['D']
new={}
for f in glob.glob(S+'lowrun/bt-out/low-vps/m-*.json'):
    for t_,c in json.load(open(f))['steps']:
        for q in c:
            if q['k']:new[(t_//3600000,q['s'])]=(q['g'],q['g0']-(.0014-q['f'])/q['R'])
s_=np.unique(X[:,0],return_index=True)[1];old={}
for g in np.split(np.arange(len(X)),s_[1:]):
    for r,j in enumerate(g):
        if nl[j] and np.isfinite(X[j,8]) and np.isfinite(X[j,4]):old[(int(X[j,0]),sy[int(X[j,1])])]=(0 if r<40 else 1,X[j,4])
both=[k for k in old if k in new];d=np.array([old[k][1]-new[k][1] for k in both]);print('old',len(old),'new',len(new),'in both',len(both),'same result within 0.02R: %.3f'%(abs(d)<.02).mean(),'mean',np.mean([old[k][1] for k in both]))
for g in(0,1):
    a=[k for k in old if k not in new and old[k][0]==g];tl=[old[k][1] for k in a if k[0]*3600000//86400000*86400000-86400000 in low.get(k[1],())];nt=[old[k][1] for k in a if not k[0]*3600000//86400000*86400000-86400000 in low.get(k[1],())]
    b=[new[k][1] for k in new if k not in old and new[k][0]==g];print('group',g,'| only old: real record low, not in list of day',len(tl),'%.3f'%np.mean(tl),'| not a real record low (older history)',len(nt),'%.3f'%np.mean(nt),'| only new',len(b),'%.3f'%np.mean(b))
for n,o in(('old',old),('new',new)):print(n,'all 40-group',len([1 for v in o.values() if v[0]==0]),np.mean([v[1] for v in o.values() if v[0]==0]))
