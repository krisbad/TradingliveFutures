# PLAN118.md: signals of five coins written again in Python with other formulas (whole arrays), against ind118.js; and the future cut off
import json,subprocess,numpy as np
js='''const M='/tmp/claude-0/s/494995305818/scratchpad/mid/',L=require(M+'lib15.js'),{signals}=require('./ind118.js');const o=[];let same=0,cuts=0;for(const s of['SOLUSDT','LINKUSDT','1000PEPEUSDT','GALAUSDT','SUIUSDT']){const r=L.series(s,L.all).find(r=>r.n>=8000);const cut=m=>({n:m,t0:r.t0,...Object.fromEntries(['o','h','l','c','v'].map(k=>[k,r[k].slice(0,m)]))});const a=signals(cut(8000));for(const m of[3000,6001]){const b=signals(cut(m));for(let k=0;k<8;k++){cuts++;same+=JSON.stringify(b[k])===JSON.stringify(a[k].filter(x=>x[0]<m));}}o.push({t0:r.t0,x:['o','h','l','c','v'].map(k=>[...r[k].slice(0,8000)]),a});}console.log(JSON.stringify({o,same,cuts}));'''
Z=json.loads(subprocess.run(['node','-e',js],capture_output=True,text=True).stdout);eq=al=0
from numpy.lib.stride_tricks import sliding_window_view as sw
pad=lambda x,n:np.r_[np.full(n,np.nan),x]
for q in Z['o']:
    o,h,l,c,v=(np.array(x) for x in q['x']);n=len(c);H=pad(sw(h,14).max(1),13);L=pad(sw(l,14).min(1),13)
    with np.errstate(all='ignore'):raw=np.where(H>L,100*(c-L)/(H-L),50)
    raw[:19]=np.nan;ma=lambda x,k:pad(sw(x,k).mean(1),k-1);K=ma(raw,3);D=ma(K,3);tp=(h+l+c)/3;w=sw(tp,20);m=w.mean(1);md=np.abs(w-m[:,None]).mean(1);cci=pad((tp[19:]-m)/(.015*np.where(md>0,md,np.nan)),19);cci=np.nan_to_num(cci);b=sw(c,20);mid=pad(b.mean(1),19);sd=pad(b.std(1),19);bw=sd/mid;t8=pad(sw(c,800).mean(1),799);day=((q['t0']//900000+np.arange(n))//96);B=[set() for _ in range(8)];ls={-1:[-99,-99],1:[-99,-99]}
    for i in range(820,n):
        k=int((q['t0']//900000+i)%96);s0=max(0,i-k);W=v[s0:i+1]/tp[s0:i+1];vw=(W*tp[s0:i+1]).sum()/W.sum() if W.sum()>0 else np.nan;sp=np.sqrt((W*(tp[s0:i+1]-vw)**2).sum()/W.sum()) if W.sum()>0 else 0
        for d in(-1,1):
            T=(c[i]>t8[i])==(d>0);body=(c[i]-o[i])*d>0;hi,lo=(h,l) if d<0 else(-l,-h);C=c*-d;s=-d
            st=(K[i-1]>80 and K[i-1]>=D[i-1] and K[i]<D[i]) if d<0 else(K[i-1]<20 and K[i-1]<=D[i-1] and K[i]>D[i]);cc=s*cci[i-1]>100 and s*cci[i]<=100
            if st:ls[d][0]=i
            if cc:ls[d][1]=i
            if st and T:B[0].add((i,d))
            if cc and T:B[1].add((i,d))
            if (st or cc) and T and i-min(ls[d])<=3:B[2].add((i,d))
            U=s*mid[i]+2*sd[i]
            if hi[i]>U and C[i]<U and body:
                B[3].add((i,d))
                if T:B[4].add((i,d))
            if C[i]<s*mid[i]-2*sd[i] and (bw[i-96:i]<bw[i-1]).sum()<=19:B[5].add((i,d))
            if k>=16 and T and body and hi[i]>=s*vw and C[i]<s*vw and C[i-1]<s*vw:B[6].add((i,d))
            if k>=16 and body and sp>0 and s*(c[i]-vw)>2*sp:B[7].add((i,d))
    for k in range(8):a={tuple(x) for x in q['a'][k]};eq+=len(a&B[k]);al+=len(a|B[k])
print('signals found by both programs:',eq,'of',al,'| no future data:',Z['same'],'of',Z['cuts'])
