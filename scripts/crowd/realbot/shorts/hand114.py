# PLAN114: trades of rounds 114 (m48, h48) and 115 (a, b, d, e, f, g, h) in plain dollars, own code; and how trades that reach TP1 end today
import json,random
S='/tmp/claude-0/s/494995305818/scratchpad/';random.seed(114);ok=n=0;bad=[];end={'stopped before TP1':0,'TP1, then back to entry':0,'TP1 and TP3':0,'still open at the end':0}
SE=(('S','rb-41'),('S','rbm-20'),('S','n3-32'),('N','29a'),('F','f1a'))
for K,p in SE:
    dr={'S':f'flt2/{p}','N':f'sm/out/{p}','F':f'fr/out/{p}'}[K];D=json.load(open(f'{S}{dr}/bt-cache/15m-80d-top40.json'))['k'];z4={(q[0],q[1],q[2]):q for q in json.load(open(f'{S}r114/{K}-{p}.json'))['every']};z5=json.load(open(f'{S}r115/{K}-{p}.json'))['every'];A={(x['sym'],x['t'],x['k']=='RETEST'):x for x in json.load(open(f"{S}{'flt/x-'+p if K=='S' else dr}/all.json"))};C={}
    for q in random.sample([q for q in z5 if q[2]==1 and (q[0],q[1],1) in z4],120):
        s=q[0]
        if s not in C:C[s]=[tuple(float(v) for v in r[1:5]) for r in D[s+':15m']],[r[6] for r in D[s+':15m']]
        k,T=C[s];x=A[(s,q[1],True)];i=T.index(q[1]);en=k[i][3];atr=x['a'];dist=max(max(x['ref']-en+.1*atr if x['ref'] else 0,4*atr),en*.0144);stop0=en+dist;lv=[v for v in x['lv'] if v>en and stop0<v+.15*atr<=stop0+.5*dist+.15*atr]
        if lv and (max(lv)+.15*atr-en)/en*100<=4.8:stop0=max(lv)+.15*atr
        H=max(r[1] for r in k[i-48:i]);L=min(r[2] for r in k[i-48:i]);m=(en-L+(H-L)-.1*atr)/dist;hh=(en-L+(H-L)/2-.1*atr)/dist;fd=json.load(open(f"{S}{'fr/fund' if K=='F' else 'bt/bt-cache/slow'}/{s}-fund.json"))
        def run(r1,r3,w,mode=None):
            coins=1/dist;have=coins;cash=0;half=None;stop=stop0;best=en;newlow=i
            for j in range(i+1,len(k)):
                o,h,l,c=k[j]
                if h>=stop:return done(cash+have*(en-stop),half,j,w),('TP1, then back to entry' if half else 'stopped before TP1')
                if half is None and l<=en-r1*dist*(1-1e-12):
                    cash+=w*coins*r1*dist;have-=w*coins;half=j;stop=min(stop,en)
                    if have<1e-9*coins:return done(cash,half,j,w),''
                if l<=en-r3*dist*(1-1e-12):return done(cash+have*r3*dist,half,j,w),'TP1 and TP3'
                if l<best:best=l;newlow=j
                if half is not None and mode:
                    if mode=='a':stop=min(stop,en-dist/2)
                    if mode=='b':stop=min(stop,best+dist)
                    if mode=='e' and best<=en-2*dist:stop=min(stop,en-dist)
                    if mode=='d' and j-3>i and k[j-3][1]>max(r[1] for r in k[j-6:j-3]+k[j-2:j+1]):stop=min(stop,k[j-3][1]+.1*atr)
                    if (mode=='f' and j-max(newlow,half)>=8) or (mode=='g' and c>sum(r[3] for r in k[j-19:j+1])/20) or (stop<en and stop<=c):return done(cash+have*(en-c),half,j,w),''
            return None,'still open at the end'
        def done(cash,half,j,w):return cash-.0014*en/dist+sum(v*((1-w) if half is not None and T[half]<t else 1) for t,v in fd if q[1]+2000<t<=T[j]+2000)*en/dist
        end[run(1,3,.6)[1]]+=1;q4=z4[(s,q[1],1)]
        for want,a in((q4[3],(1,3,.6)),(q4[5],(1,m,.6) if 1.5<=m<=6 else (1,3,.6)),(q4[8],(hh,hh,1) if 1<=hh<=6 else (1,3,.6)),(q[4],(1,3,.6,'a')),(q[5],(1,3,.6,'b')),(q[7],(1,3,.6,'d')),(q[8],(1,3,.6,'e')),(q[9],(1,3,.6,'f')),(q[10],(1,3,.6,'g')),(q[11],(1,3,.8))):
            u=run(*a)[0];n+=1;g=u is not None and abs(u-want)<.01;ok+=g
            if not g:bad.append((K,p,s,q[1],a,u,want))
print(ok,'of',n,'equal in plain dollars',bad[:4]);print('retest shorts today, 600 at random:',end)
