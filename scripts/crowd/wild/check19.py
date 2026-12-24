# second count of version A of scripts/vps/wildsmall.js over the 48 real start months: python3 check19.py <folder with m-*.json>
import json,glob,sys,math,datetime as d
D=86400000;ms=lambda y,m:int(d.datetime(y+(m-1)//12,(m-1)%12+1,1,tzinfo=d.timezone.utc).timestamp()*1000);S=[x for f in sorted(glob.glob(sys.argv[1]+'/m-*.json')) for x in json.load(open(f))['steps']]
E=[];H=T=0
for k in range(48):
    a,b=ms(2022,1+k),ms(2023,1+k);bal=low=12.;live=[];last={}
    for t,c in S:
        if not a<=t<b:continue
        for x in sorted(z for z in live if z[0]<=t):bal+=x[1];low=min(low,bal)
        live=[z for z in live if z[0]>t]
        for q in sorted((q for q in c if q['k']>=0),key=lambda q:q['k']):
            if len(live)==3:break
            if t-last.get(q['s'],-9*D)<D or bal<=0:continue
            pos=min(bal,bal*.01/q['R'])
            if pos<5.5:
                pos=5.5
                if pos*q['R']>bal*.05:continue
            m=pos/max(1,min(5,math.floor(1/(1.4*q['R']+.05))))
            if m>.95*(bal-sum(z[2] for z in live)):continue
            last[q['s']]=t;live.append((q['e'],pos*(q['g']*q['R']-.0014+q['f']),m));T+=1
    for x in live:bal+=x[1];low=min(low,bal)
    E.append(bal);H+=low<6
print('second count: middle $%.2f, half gone %d of 48, lower %d of 48, %d trades'%(sorted(E)[24],H,sum(e<12 for e in E),T))
