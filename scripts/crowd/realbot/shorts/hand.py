# separate check, straight from candles: plain dollars per trade, $1 at the old stop, one trade at a time, live rules, random 300 trades with a moved stop
import json,random;S='/tmp/claude-0/s/494995305818/scratchpad/';random.seed(4);A=B=n=0
for p in('rb-26','rbm-35','n1-8'):
    K=json.load(open(S+f'flt2/{p}/bt-cache/15m-80d-top40.json'))['k'];L=[x for x in json.load(open(S+f'flt/x-{p}/all.json')) if x['r'] is not None and x['rk']>x['r0']*1.001 and x['z'] and abs(x['z']-x['r0'])<1e-9*x['en']]
    for x in random.sample(L,100):
        q=1/x['z'];cash=0;left=q;stop=x['st'];hit=0
        for c in K[x['sym']+':15m']:
            if c[6]<=x['t']:continue
            if float(c[2])>=stop:cash-=left*(stop-x['en']);break
            if not hit and float(c[3])<=x['en']-x['r0']:hit=1;cash+=.6*q*x['r0'];left=.4*q;stop=x['en']
            if float(c[3])<=x['en']-3*x['r0']:cash+=left*3*x['r0'];break
        A+=cash-.0014*x['en']*q;B+=x['r'];n+=1
print('moved-stop trades',n,'| the bot counted %+.1fR, real dollars at $1 risk %+.1f'%(B,A))
