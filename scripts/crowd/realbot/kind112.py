# PLAN112.md, shown only: MACD agrees, by kind of short. python3 kind112.py <scratch>
import sys,numpy as np
from rsi112 import *
l=[q+(g,) for g,x in SH for q in x];V=vers(l,-1)['B MACD agrees'];r=np.array([q[3] for q in l]);k=np.array([q[7] for q in l]);g=np.array([q[8] for q in l])
print('\nSHOWN ONLY, by kind of short: share MACD agrees | R agrees, R does not, 2022-24 | 2025-26 | 2020-22')
for t,n in((0,'SMA20'),(1,'RETEST')):print(n,'%d%%'%(100*V[k==t].mean()),' | '.join('%+.3f (%d), %+.3f (%d)'%(r[(k==t)&V&(g==i)].mean(),((k==t)&V&(g==i)).sum(),r[(k==t)&~V&(g==i)].mean(),((k==t)&~V&(g==i)).sum()) for i in(0,1,2)))
