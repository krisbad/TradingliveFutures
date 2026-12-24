from wave9 import *
for v in('LIVE NOW','D quiet 2.4/3, wave 7.2/9'):
    K=[q for i in range(18) for q in sim(i,v,None)];print(v,len(K),'trades %.2fR'%sum(q[1] for q in K))
