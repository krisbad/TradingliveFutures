from acc7 import *
for n in('live','ALL stop 4','ALL stop 4, 30% TP1'):
    w=job((n,3))[0][:,1:,:].transpose(1,0,2).reshape(20,-1).ravel();rg=np.random.default_rng(3);X=rg.choice(w,(20000,52))
    for r in(.01,.015,.025):
        e=np.cumprod(np.maximum(1+r*X,.01),1);print(n.ljust(20),f'{100*r:.1f}% $100 -> middle ${100*np.median(e[:,-1]):.0f}, chance to halve {100*(e.min(1)<.5).mean():.0f}%, chance of a losing year {100*(e[:,-1]<1).mean():.0f}%')
