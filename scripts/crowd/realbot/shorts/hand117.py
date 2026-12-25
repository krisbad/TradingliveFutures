# PLAN117: trades of the four versions in plain dollars, own code
import json,random
S='/tmp/claude-0/s/494995305818/scratchpad/';random.seed(117);ok=n=0;bad=[]
for K,p in(('S','rb-44'),('S','rbm-23'),('S','n3-35'),('N','38b'),('F','f3a')):
    dr={'S':f'flt2/{p}','N':f'sm/out/{p}','F':f'fr/out/{p}'}[K];D=json.load(open(f'{S}{dr}/bt-cache/15m-80d-top40.json'))['k'];z=[q for q in json.load(open(f'{S}r117/{K}-{p}.json'))['every'] if q[2]==1];A={(x['sym'],x['t'],x['k']=='RETEST'):x for x in json.load(open(f"{S}{'flt/x-'+p if K=='S' else dr}/all.json"))};C={}
    for q in random.sample(z,min(60,len(z))):
        s=q[0]
        if s not in C:C[s]=[tuple(float(v) for v in r[1:5]) for r in D[s+':15m']],[r[6] for r in D[s+':15m']]
        k,T=C[s];x=A[(s,q[1],True)];i=T.index(q[1]);en=k[i][3];atr=x['a'];dist=max(max(x['ref']-en+.1*atr if x['ref'] else 0,4*atr),en*.0144);stop=en+dist;lv=[v for v in x['lv'] if v>en and stop<v+.15*atr<=stop+.5*dist+.15*atr]
        if lv and (max(lv)+.15*atr-en)/en*100<=4.8:stop=max(lv)+.15*atr
        fd=json.load(open(f"{S}{'fr/fund' if K=='F' else 'bt/bt-cache/slow'}/{s}-fund.json"))
        for col,R,lim,sp in((4,3,None,0),(5,2.5,None,0),(6,3,96,0),(7,3,None,1)):
            have=coins=1/dist;cash=0;half=None
            for j in range(i+1,len(k)):
                o,h,l,c=k[j]
                if lim and j-i>lim:j-=1;cash+=have*(en-k[j][3]);break
                if h>=stop:cash+=have*(en-stop);break
                if sp and half is None and l<=en-dist*(1-1e-12):cash+=.6*coins*dist;have-=.6*coins;half=j
                if l<=en-R*dist*(1-1e-12):cash+=have*R*dist;break
            u=cash-.0014*en/dist+sum(v*(.4 if half is not None and T[half]<t else 1) for t,v in fd if q[1]+2000<t<=T[j]+2000)*en/dist;n+=1;g=abs(u-q[col])<.01;ok+=g
            if not g:bad.append((K,p,s,q[1],col,u,q[col]))
print(ok,'of',n,'equal in plain dollars',bad[:4])
