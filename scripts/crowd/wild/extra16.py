import io,contextlib
with contextlib.redirect_stdout(io.StringIO()):
    from pair16 import *
bt=[t for t in R['wild + big half (the mark)']];m=np.mean([t[1] for t in bt if t[2]])
print('\nif big candle has less edge than tested (wild as tested, big at half stake): total R | fall | t 2022-24, 2025-26, all; wild alone +143R 26 | %.1f %.1f %.1f'%(ts(b[P]),ts(b[Q]),ts(b)))
for g in(1,.5,0,-.5):
    T=[(e,r-(1-g)*m if k else r,k) for e,r,k in bt];x=wk(T);print(f'  edge x {g:4.1f}: {x.sum():+5.0f}R {fall([a[:2] for a in T]):3.0f} | {ts(x[P]):.1f} {ts(x[Q]):.1f} {ts(x):.1f}')
# is it only "any long at all"? random buying moments in the same kind of coin
rnd=sorted((int(e[2]),e[7][1][1]*.25,e[3],e[7][1][0]) for e in EV.values() if e[0][0]=='0' and (rank(e[2],e[3]) or 9)<=.25 and e[2]>=1640995200000)
import pair16;pair16.BIG=rnd;T=pair16.acct(1,.5);x=wk(T);g=wk([t for t in T if t[2]]);print('\nrandom buys in coins with few longs: %d trades %+.0fR a full stake; with wild at half stake %+.0fR fall %.0f t %.1f %.1f %.1f; link %.2f'%(sum(t[2] for t in T),2*g.sum(),x.sum(),fall([a[:2] for a in T]),ts(x[P]),ts(x[Q]),ts(x),np.corrcoef(b,g)[0,1]))
