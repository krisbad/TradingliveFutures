# checks of the triple rule (most longs + open interest up over the week + wildest coins, short). usage: python3 pairchk.py
exec(open('pairacc.py').read().split("if __name__")[0])
def rk(j):
    x=X[:,N.index(j)];ok=np.isfinite(x);o=np.lexsort((np.where(ok,x,np.inf),inv));cnt=np.add.reduceat(ok.astype(int),st);r=np.empty(len(t));r[o]=np.arange(len(t))-np.repeat(st,n);p=r/np.maximum(1,cnt[inv]-1);p[~ok]=np.nan;return p
c_,o_,a_=rk('crowd'),rk('oi7d'),rk('atr');mm=lambda a,b,c:(c_>=1-a)&(o_>=1-b)&(a_>=1-c)
print('cut-offs (share of coins kept by crowd / open interest / wildness)')
for a,b,c in((.25,.25,.25),(.2,.2,.2),(.3,.3,.3),(.35,.35,.35),(.5,.5,.5),(.15,.25,.25),(.35,.25,.25),(.25,.15,.25),(.25,.4,.25),(.25,.25,.15),(.25,.25,.4)):show(f'{a}/{b}/{c}',mm(a,b,c),3)
b=mm(.25,.25,.25);print('\nleave one clue out / turn one around');show('no crowd rule',(o_>=.75)&(a_>=.75),3);show('fewest longs instead',(c_<=.25)&(o_>=.75)&(a_>=.75),3,order=-crowd);show('open interest falling instead',(c_>=.75)&(o_<=.25)&(a_>=.75),3);show('calm coins instead',(c_>=.75)&(o_>=.75)&(a_<=.25),3)
print('\nother stop, 1.5 ATR');Y=X[:,5];show('1.5 ATR',b,3);Y=X[:,3]
print('\nonce a day only, entry hour UTC');[show(f'{h}:00',b&(t%24==h),3) for h in range(0,24,4)]
T,_=acct(b,3);r=Y[T];s=[];wild=a_>=.75;pool=[np.flatnonzero(wild[st[i]:st[i]+n[i]])+st[i] for i in range(len(u))]
for _ in range(400):s.append(sum(Y[rg.choice(pool[inv[j]])] for j in T))
s=np.array(s);print(f'\nrandom wild coins at the same moments: middle {np.median(s):+.0f}R, rule {r.sum():+.0f}R beats {100*(s<r.sum()).mean():.0f}%');print('held on average',f'{hS[T].mean():.0f} h; stop middle {100*np.median(3*at[T]):.1f}%; trades a week {len(T)/len(wu if "wu" in globals() else np.unique(wk)):.1f}')
q=(yr[T]*10+((t[T].astype("datetime64[h]").astype("datetime64[M]").astype(int)%12)//3));print('by quarter',' '.join(f'{r[q==v].sum():+.0f}' for v in np.unique(q)))
