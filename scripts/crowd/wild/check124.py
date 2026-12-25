# PLAN123.md: signals of five coins again in Python, against doji124.js; and the future cut off
import json,subprocess,numpy as np
js=open('check118.py').read().split("js='''")[1].split("'''")[0].replace('ind118','doji124').replace('k<8','k<4');Z=json.loads(subprocess.run(['node','-e',js],capture_output=True,text=True).stdout);eq=al=0
for q in Z['o']:
    o,h,l,c,v=(np.array(x) for x in q['x']);n=len(c);pc=np.r_[np.nan,c[:-1]];tr=np.fmax(h-l,np.fmax(abs(h-pc),abs(l-pc)));B=[set() for _ in range(4)]
    for i in range(820,n):
        up=c[i]>c[i-799:i+1].mean();rng=h-l
        def dj(j):return rng[j]>0 and rng[j]>=.5*tr[j-13:j+1].mean() and abs(c[j]-o[j])/rng[j]<=.1*(1+1e-12)
        for d in(-1,1):
            T=up==(d>0);H=h if d<0 else -l;body=max(-d*o[i],-d*c[i])
            if dj(i) and (H[i]-body)/rng[i]>=.7:
                if T:B[0].add((i,d))
                if H[i]>H[i-95:i].max():B[1].add((i,d))
            if dj(i-1) and (c[i]<l[i-1] if d<0 else c[i]>h[i-1]) and all((c[i-k]-o[i-k])*d<0 for k in(2,3,4)):
                B[2].add((i,d))
                if T:B[3].add((i,d))
    for k in range(4):a={tuple(x) for x in q['a'][k]};eq+=len(a&B[k]);al+=len(a|B[k])
print('signals found by both programs:',eq,'of',al,'| no future data:',Z['same'],'of',Z['cuts'])
