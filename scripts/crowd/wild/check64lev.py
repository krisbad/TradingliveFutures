# second count of LEV2-PLAN.md, own code: python3 check64lev.py <folder with m-*.json> [balance]; the 48 real start months, x25 with the limit
import json,glob,sys,datetime as d
D=864e5;B=float(sys.argv[2]) if len(sys.argv)>2 else 15.;ms=lambda y,m:d.datetime(y+(m-1)//12,(m-1)%12+1,1,tzinfo=d.timezone.utc).timestamp()*1000
S=sorted((t,sorted((q for q in c if q['k']>=0),key=lambda q:q['k'])) for f in glob.glob(sys.argv[1]+'/m-*.json') for t,c in json.load(open(f))['steps'])
for lev in(10,25):
    E=[];low=0
    for m in range(1,49):
        a,b=ms(2022,m),ms(2022,m+12);eq=lo=B;o=[];seen={}
        def settle(t):
            global eq,lo,o
            for x in sorted([x for x in o if x[0]<=t],key=lambda x:x[0]):eq=max(0,eq+x[1]);lo=min(lo,eq)
            o=[x for x in o if x[0]>t]
        for t,c in S:
            if not a<=t<b:continue
            settle(t)
            for q in c:
                if len(o)==3:break
                loss=2*lev*q['R']
                if t<seen.get(q['s'],0) or eq<=0 or loss+sum(x[2] for x in o)>.8*eq+1e-9 or 2>.95*(eq-2*len(o)):continue
                seen[q['s']]=t+D;o.append((q['e'],2*lev*(q['R']*q['g']-.0014+q['f']),loss))
        settle(9e99);E.append(eq);low+=lo<3
    E.sort();print(f'x{lev}: {len(E)} months, middle ${E[24]:.0f}, nearly all gone {100*low/len(E):.0f}%, ends lower {100*sum(e<B for e in E)/len(E):.0f}%')
