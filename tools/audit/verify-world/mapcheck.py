import json, sys, collections, math, hashlib
p='/home/user/boise_shoothouss/assets/maps/boise.json'
raw=open(p,'rb').read()
print('sha256', hashlib.sha256(raw).hexdigest(), 'bytes', len(raw))
m=json.loads(raw)
print('top keys', list(m.keys()))
print('meta', json.dumps(m['meta'])[:600])
bk=collections.Counter(); cats=collections.Counter(); ent=collections.Counter()
for b in m['buildings']:
    for k in b: bk[k]+=1
    cats[b['c']]+=1
    if 'd' in b: ent[b['c']]+=1
print('building keys', dict(bk)); print('cats', dict(cats)); print('enterable', dict(ent), sum(ent.values()))
print('area types', dict(collections.Counter(a['t'] for a in m['areas'])))
print('road classes', dict(collections.Counter(r['c'] for r in m['roads'])))
print('road keys', dict(collections.Counter(k for r in m['roads'] for k in r)))
hs=[b['h'] for b in m['buildings']]
print('h min/max', min(hs), max(hs), 'h<3:', sum(1 for h in hs if h<3), 'h<=0:', sum(1 for h in hs if h<=0))
# max radius of any building vertex / spawn
mx=0
for b in m['buildings']:
    for i in range(0,len(b['p']),2): mx=max(mx, math.hypot(b['p'][i], b['p'][i+1]))
print('max building vertex radius', round(mx,1), 'radius', m['meta']['radius'])
print('spawns', len(m['spawns']), 'max spawn r', round(max(math.hypot(s[0],s[1]) for s in m['spawns']),1))
# enterable buildings shorter than ceiling / door height
low=[(i,b['h'],b['c'],b.get('n')) for i,b in enumerate(m['buildings']) if 'd' in b and b['h']<3.2]
print('enterable with h<3.2 (ceiling):', len(low), low[:8])
low2=[(i,b['h'],b['c']) for i,b in enumerate(m['buildings']) if 'd' in b and b['h']<3.0]
print('enterable with h<3.0 (rampage min):', len(low2))
# door edges count distribution and short door edges
dc=collections.Counter(); short=0; tot=0
for b in m['buildings']:
    if 'd' not in b: continue
    dc[len(b['d'])]+=1
    n=len(b['p'])//2
    for e in b['d']:
        ax,az=b['p'][e*2],b['p'][e*2+1]; bx,bz=b['p'][((e+1)%n)*2],b['p'][((e+1)%n)*2+1]
        L=math.hypot(bx-ax,bz-az); tot+=1
        if L-0.8 < 1.7: short+=1
print('doors per building', dict(dc), 'door edges shorter than 2.5m (door narrower than 1.7):', short, 'of', tot)
names=[b['n'] for b in m['buildings'] if 'n' in b]
print('names', len(names))
import re
for kw in ['Capitol','Zions','Eighth','Boise Centre','JUMP','City Hall','Egyptian','Basque','Grove','US Bank','Idaho']:
    print(kw, [n for n in names if kw.lower() in n.lower()][:5])
