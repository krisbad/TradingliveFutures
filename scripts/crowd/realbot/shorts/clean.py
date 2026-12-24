import sys;no=set(open('/tmp/claude-0/s/494995305818/scratchpad/notcoin.txt').read().split())
import acc8,numpy as np
from acc8 import *
def drop():
    for d in D:
        for n in d:d[n]=[q for q in d[n] if q[2] not in no]
if __name__=='__main__':
    names=['LIVE NOW','before Dec 24','SMA stop 4','retest 30% TP1','no SMA shorts','no retests']
    def go(t):
        print(t);X={n:job((n,None,21)) for n in names};b=X['LIVE NOW'][0]
        for n in names:line(n,X[n],b)
        s=X['LIVE NOW'][0].sum(2).mean(1);print('live, 2025-26 stretch by stretch',' '.join('%+.0f'%x for x in s[G==1]))
    go('WITH stocks and gold (as reported)');drop();go('\nONLY CRYPTO')
