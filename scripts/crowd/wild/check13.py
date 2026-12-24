import json,os,zipfile,csv,io
P=json.load(open('s13/pick.json'));n=ok=0
for i,x in enumerate(P):
    z=f's13/z/{i}.zip'
    if not os.path.exists(z) or n>=40: continue
    o=json.load(open(f's13/o/{i}.json'))
    if 'f' not in o: continue
    f=zipfile.ZipFile(z);tr=None;b=[]
    for r in csv.reader(io.TextIOWrapper(f.open(f.namelist()[0]))):
        if not r[0].isdigit(): continue
        t=int(r[5])
        if t<x['bar']: continue
        if tr is None:
            if float(r[1])<x['stop']*(1-1e-9): continue
            tr=t
        if t>=tr+900001: break
        if r[6].lower()=='false' and t>=tr+300: b.append((t,float(r[1]),float(r[2])))
        if b and t>=tr+1300: break
    w=[k for k in b if k[0]<tr+1300] or b[:1];v=sum(k[1]*k[2] for k in w)/sum(k[2] for k in w);n+=1;ok+=tr==o['tr'] and abs(v/o['f'][0]-1)<1e-9
print(f'second count: {ok} of {n} equal')
