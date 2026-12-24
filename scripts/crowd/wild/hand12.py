# all-bad version in plain dollars: $1 meant to be lost at the stop, own code
import json
ok=n=0;tot=tr=0
for z in json.load(open('/tmp/claude-0/s/494995305818/scratchpad/bad12.json')):
    q=z['q'];bars=[b for b in q['b'] if b[0]>=1];sold=bars[0][1]*.999;coins=1/(sold*q['R']);stop=sold*(1+q['R']);have=coins;cash=0;k=0;end=0
    for j,o,h,l,c in bars:
        end=(j+1)*900000
        if h>=stop*(1-1e-12):cash+=have*(sold-max(stop,o)*1.003);have=0;break
        while k<3 and l<=sold*(1-(k+1)*q['R'])*.999*(1+1e-12):
            cash+=coins/3*(k+1)*q['R']*sold;have-=coins/3;k+=1
        if k==3:have=0;break
        if k:stop=sold*(1-(k-1)*q['R'])
    if have>0:cash+=have*(sold-bars[-1][4])
    usd=cash-.0014*coins*sold+sum(f for t,f in q['fl'] if 960000<t<=end)*coins*sold;n+=1;ok+=abs(usd-z['r'])<1e-6;tot+=usd;tr+=z['r']
print(f'{ok} of {n} equal; by hand ${tot:.2f}, test {tr:.2f}R')
