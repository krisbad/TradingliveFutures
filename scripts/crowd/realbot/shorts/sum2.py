import json,glob,re,os,numpy as np
from urllib.parse import unquote
S='/tmp/claude-0/s/494995305818/scratchpad';ES=[5,8,11,14,17,20,23,26,29,32,35,38,41,44,47];V={}
for D in glob.glob(S+'/flt2/*'):
    d,e=os.path.basename(D).split('-');st=int(re.search(r'"testStart":(\d+)',open(D+'/bt-cache/15m-80d-top40.json').read(400))[1])
    for f in glob.glob(D+'/bt-out/.runs/*.json'):
        n=os.path.basename(f)[:-5];V.setdefault(n[2:] if n[:2]=='q_' else 'LIVE',{})[d,int(e)]=[t for t in json.load(open(f)) if t['side']=='SHORT' and t['t']>=st and t['r'] is not None]
print({k:len(v) for k,v in V.items()})
def acct(T,cap=4):
    op=[];ld={};K=[]
    for x in sorted(T,key=lambda x:x['t']):
        op=[q for q in op if q[0]>x['t']]
        if len(op)>=cap or ld.get(x['sym'])==x['t']//864e5 or any(q[1]==x['sym'] for q in op):continue
        op.append((x['e'],x['sym']));ld[x['sym']]=x['t']//864e5;K.append((x['e'],x['r'],x['kind']))
    return sum(k[1] for k in K),K
def fall(L):
    c=np.r_[0,np.cumsum([k[1] for k in sorted(L)])];return (np.maximum.accumulate(c)-c).max()
G=(('top40 23-24',[('rb',e) for e in ES[:8]]),('top40 25-26',[('rb',e) for e in ES[8:]]),('41-80',[('rbm',e) for e in ES]),('FRESH 2022',[(d,e) for d in('n1','n2') for e in(5,8,11)]),('FRESH 81-120',[('n3',e) for e in ES]))
def row(n,g,B):
    print(f'{n:24s}',' | '.join(f"{sum(g(k)[0] for k in ks):+5.0f}R {sum(len(g(k)[1]) for k in ks):4d}tr f{fall([q for k in ks for q in g(k)[1]]):3.0f} b{sum(g(k)[0]>B[k][0]+.01 for k in ks):2d}/{len(ks)}" for nm,ks in G))
print(' '*24,' | '.join(n.ljust(23) for n,_ in G))
B={k:acct(v) for k,v in V['LIVE'].items()};row('LIVE',lambda k:B[k],B)
for n in V:
    if n!='LIVE':A={k:acct(v) for k,v in V[n].items()};row(n,lambda k:A[k],B)
print('SLOTS')
for c in(1,2,3,6,9,999):A={k:acct(v,c) for k,v in V['LIVE'].items()};row(f'live, max {c}',lambda k:A[k],B)
print('\nRETEST shorts alone, all, no limits; live SMA shorts beside it')
for nm,ks in G:
    a=np.array([(t['r'],t['t']) for k in ks for t in V['sretest=1'][k] if t['kind']=='RETEST']);b=np.array([t['r'] for k in ks for t in V['sretest=1'][k] if t['kind']!='RETEST']);w=((a[:,1]/36e5+72)//168).astype(int);r=a[:,0];v=np.bincount(w-w.min(),r-r.mean());print(f'{nm:14s}retest {len(r)} tr {r.mean():+.3f} t {r.mean()/(np.sqrt((v**2).sum())/len(r)):.1f} | other {len(b)} tr {b.mean():+.3f}')
