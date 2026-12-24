# PLAN58.md data: titles and release times of Binance's announcements (delisting 161, news 49, listing 48)
import json,urllib.request,time
from concurrent.futures import ThreadPoolExecutor
S='/tmp/claude-0/s/494995305818/scratchpad/ann/'
def g(c,p):
    for k in range(6):
        try:
            r=urllib.request.Request(f'https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId={c}&pageNo={p}&pageSize=50',headers={'User-Agent':'Mozilla/5.0'})
            d=json.load(urllib.request.urlopen(r,timeout=25))['data']['catalogs'][0];return d['total'],[(a['releaseDate'],a['title'],a['code']) for a in d['articles']]
        except Exception as e:x=e;time.sleep(1+2*k)
    raise SystemExit(f'no answer {c} {p} {x}')
for c in(161,49,48):
    n,a=g(c,1)
    with ThreadPoolExecutor(4) as ex:
        for _,b in ex.map(lambda p:g(c,p),range(2,(n+49)//50+1)):a+=b
    a=sorted(set(map(tuple,a)));json.dump(a,open(f'{S}{c}.json','w'));print(c,n,len(a),time.strftime('%Y-%m-%d',time.gmtime(a[0][0]/1e3)))
