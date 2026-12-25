# round 121 C, harder (seen after the pass, only to try to break it): order one step higher (at the ask), filled only if the price trades above THAT; bot 1 or 2 minutes late; python3 strict121.py <scratch> r117 0
from lim121 import *
if __name__=='__main__':
    P=[(g,q) for g,o in RW if g<2 for q in o if (q[8]+1)%D8<=D8-16*6e4];random.seed(121);P=random.sample(P,1500);print('\nHARDER FILLS: order one price step above the last price, filled only if the price trades above it')
    K=[day(q[2],dt.datetime.fromtimestamp((q[8]+1)/1000,dt.timezone.utc).strftime('%Y-%m-%d')) for g,q in P]
    for late in(0,1,2):
        for n in(1,3,5):
            y=[];G=[];W=[];h=0
            for(g,q),k in zip(P,K):
                st=max(.01,TK.get((q[2],q[8]),.01))/100;i=int(((q[8]+1)%D8)//60000)+late;p=k[i][1];L=p*(1+st);hit=any(r[2]>L*(1+1e-9) for r in k[i:i+n]);h+=hit;y.append((.0003+st*1.5 if hit else k[i+n-1][4]/p-1)*q[9]);G.append(g);W.append((q[8]+1)//(7*D8))
            y=np.array(y);G=np.array(G);W=np.array(W);W=(W-W.min()).astype(int);f=lambda m:(y[m].mean(),y[m].mean()*m.sum()/np.sqrt((np.bincount(W[m],y[m]-y[m].mean())**2).sum()));print('%d min late, wait %d min: filled %.0f%% | 2022-24 %+.4fR (t %.1f) | 2025-26 %+.4fR (t %.1f)'%((late,n,100*h/len(P))+f(G==0)+f(G==1)))
