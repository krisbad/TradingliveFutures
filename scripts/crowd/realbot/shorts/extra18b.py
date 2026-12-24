from acc18 import *
if __name__=='__main__':
    lv=acct(([[True]*len(l) for l in L],21))[0].sum(2).mean(1);p=Pool(4)
    for n,lo in(('only retests',-2),('only retests, top half',.5),('only retests, top 1/3',2/3),('only retests, top 1/4',.75),('only retests, top 1/5',.8)):
        ok=[[bool(q[7]) and c>=lo for q,c in zip(l,cc)] for l,cc in zip(L,C)];w,N,F=acct((ok,21));s=w.sum(2).mean(1);print(f"2020-22 {n:24s} {' '.join('%+4.0f'%x for x in s[::-1])} = {s.sum():+4.0f}R {N.sum(0).mean():5.0f} tr | t {tt(w):4.1f} | fall {F.mean():3.0f} | better {(s>lv+1e-9).sum()}/6")
