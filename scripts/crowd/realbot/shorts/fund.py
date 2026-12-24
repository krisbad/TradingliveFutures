import json,re,glob,os,sys,bisect;import numpy as np;from multiprocessing import Pool
S='/tmp/claude-0/s/494995305818/scratchpad';ES=[5,8,11,14,17,20,23,26,29,32,35,38,41,44,47]
def one(a):
    d,e=a;p=f'{S}/flt2/{d}-{e}';D=json.load(open(p+'/bt-cache/15m-80d-top40.json'));Fd={};K={};out={};st=D['testStart'];bad=0
    for f in glob.glob(p+'/bt-out/.runs/*.json'):
        n=os.path.basename(f)[:-5];n=n[2:] if n[:2]=='q_' else 'LIVE'
        if n not in('LIVE','sretest=1'):continue
        L=[]
        for t in json.load(open(f)):
            if t['side']!='SHORT' or t['t']<st or t['r'] is None:continue
            s=t['sym']
            if s not in Fd:r=json.load(open(f'{S}/bt/bt-cache/slow/{s}-fund.json'));Fd[s]=([q[0] for q in r],[q[1] for q in r]);K[s]={q[0]:q for q in D['k'][s+':15m']}
            T,R=Fd[s];o=(t['t']+1)//900000*900000;sp=t['f'][1]/100;c=K[s].get(o-900000);en=c[4];tp=en*(1-sp);x=o;hit=9e15
            while x<=t['e']:
                q=K[s].get(x)
                if q and q[3]<=tp:hit=x+450000;break
                x+=900000
            i,j=bisect.bisect_right(T,t['t']+2000),bisect.bisect_right(T,t['e']+2000);t['fund']=sum(R[k]*(1 if T[k]<=hit else .4) for k in range(i,j))/sp
            t['nf']=j-i;t['last']=R[i-1]*8/min(8,max(1,round((T[i-1]-T[i-2])/36e5))) if i>1 else 0
            if i>1 and (T[min(i,len(T)-1)]-T[i-1])/36e5>9:bad+=1
            L.append(t)
        out[n]=L
    json.dump(out,open(f'{S}/flt/fund-{d}-{e}.json','w'));return d,e,len(out['sretest=1']),bad
if __name__=='__main__':
    with Pool(3) as P:
        z=P.map(one,[(d,e) for d in('rb','rbm','n3') for e in ES]+[(d,e) for d in('n1','n2') for e in(5,8,11)],chunksize=1)
    print('trades',sum(q[2] for q in z),'funding gap at entry',sum(q[3] for q in z))
