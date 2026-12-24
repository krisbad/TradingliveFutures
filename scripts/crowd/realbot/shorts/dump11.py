from two11 import *
w=cut(cands(0,40));json.dump({'live':[d['LIVE NOW'] for d in D],'wild':w,'T0':T0},open(S+'flt/two11.json','w'))
for n,a,b in(('live',1,0),('wild',0,1),('half',.5,.5),('full',1,1)):
    K=[q for i in range(18) for q in joint(i,w,a,b)];print(n,len(K),'%.2f'%sum(q[1] for q in K))
