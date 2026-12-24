# losing streaks of Wild Coin Short: python3 streak.py <folder with m-*.json>
import json,glob,sys,numpy as np,datetime as d
D=864e5;A=d.datetime(2022,1,1,tzinfo=d.timezone.utc).timestamp()*1000;Z=d.datetime(2026,12,1,tzinfo=d.timezone.utc).timestamp()*1000
S=sorted((t,sorted((q for q in c if q['k']>=0),key=lambda q:q['k'])) for f in glob.glob(sys.argv[1]+'/m-*.json') for t,c in json.load(open(f))['steps'] if A<=t<Z);op=[];rest={};T=[]
for t,c in S:
    op=[x for x in op if x>t]
    for q in c:
        if len(op)>=3:break
        if rest.get(q['s'],0)>t:continue
        rest[q['s']]=t+D;op.append(q['e']);T.append((q['e'],q['g']-(.0014-q['f'])/q['R'],t))
T.sort()
def look(T,n):
    r=np.array([x[1] for x in T]);L=[];k=0
    for x in r:
        if x<=0:k+=1
        else:
            if k:L.append(k)
            k=0
    if k:L.append(k)
    L=np.array(L);print(f'\n{n}: {len(r)} trades, {(r>0).sum()} won ({100*(r>0).mean():.0f}%), {(r<=0).sum()} lost, {r.sum():+.0f}R; win {r[r>0].mean():+.2f}R, loss {r[r<=0].mean():+.2f}R; full stops (under -0.9R) {(r<-.9).sum()}')
    print(' losing streaks:',len(L),'average',round(L.mean(),1),'longest',L.max(),'| length: times',{int(i):int((L==i).sum()) for i in np.unique(L)});yrs=(T[-1][0]-T[0][0])/D/365.25;print(' a streak of at least n, per year:',{n:round((L>=n).sum()/yrs,1) for n in(2,3,4,5,6,8,10)})
    b=k=0;w=0;cost=[]
    s=0
    for x in r:
        if x<=0:s+=x
        else:
            if s:cost.append(s)
            s=0
    print(' R lost in the worst streaks:',[round(x,1) for x in sorted(cost)[:5]]);n20=[(r[i:i+20]<=0).sum() for i in range(len(r)-19)];print(' in any 20 trades in a row: lost middle',int(np.median(n20)),'worst',max(n20))
    f=1-r[r<=0].size/r.size;print(' chance the next trade loses',round(100*(1-f)),'%')
look(T,'2022 to Nov 2026');look([x for x in T if x[2]>=Z-560*D],'last 560 days');look(T[-300:],'last 300 trades')
