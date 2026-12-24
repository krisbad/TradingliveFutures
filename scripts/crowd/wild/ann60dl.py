# PLAN60.md data: texts of more kinds of Binance announcements (after ann58dl.py)
import json,re,urllib.request,time,os
from concurrent.futures import ThreadPoolExecutor
S='/tmp/claude-0/s/494995305818/scratchpad/';A={}
for c in(161,49,48):
    for t,x,k in json.load(open(f'{S}ann/{c}.json')):
        if t<1640995200000 or re.search('TradFi|Options|Cancel',x):continue
        if c==161 and re.search(r'Removal of (Spot )?Trading Pairs',x):g='pairs'
        elif c==161 and re.search(r'Margin',x) and re.search('Delist|Removal',x) and not re.search('Futures|COIN-M|USD.?-M',x):g='margin'
        elif re.search('Leverage',x) and re.search('Tier',x) and re.search('USD.?-M|USD.?-Margined|Perpetual',x) and not re.search('Delist|COIN-M|Launch',x):g='tiers'
        elif re.search('Collateral Ratio',x):g='collat'
        elif re.search('Monitoring Tag',x):g='tag'
        elif re.search('Tick Size',x) and re.search('Perpetual',x):g='tick'
        elif re.search(r'Adds? .*(Cross Margin|Isolated Margin)|Margin Will Add New',x):g='addmargin'
        elif re.search(r'Token Swap|Rebrand|Network Upgrade|Contract Swap',x,re.I):g='swap'
        else:continue
        A[k]=(g,t,x)
def w(k):
    f=S+'ann60/'+k+'.json'
    if os.path.exists(f):return
    for i in range(6):
        try:
            r=urllib.request.Request('https://www.binance.com/bapi/composite/v1/public/cms/article/detail/query?articleCode='+k,headers={'User-Agent':'Mozilla/5.0'})
            d=json.load(urllib.request.urlopen(r,timeout=25))['data'];json.dump({'g':A[k][0],'t':A[k][1],'x':A[k][2],'b':d.get('body') or ''},open(f,'w'));return
        except Exception as e:time.sleep(1+2*i)
    print('no text',k)
os.makedirs(S+'ann60',exist_ok=True)
from collections import Counter;print(Counter(a[0] for a in A.values()))
with ThreadPoolExecutor(6) as ex:list(ex.map(w,A))
print(len(os.listdir(S+'ann60')),'of',len(A))
