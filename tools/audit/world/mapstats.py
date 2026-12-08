import json, sys, collections, math
m = json.load(open('/home/user/boise_shoothouss/assets/maps/boise.json'))
print('meta', json.dumps(m['meta']))
print('keys', {k: (len(v) if isinstance(v, list) else type(v).__name__) for k, v in m.items()})
B = m['buildings']
print('buildings', len(B))
print('est heights (he=1)', sum(1 for b in B if b.get('he')), 'real', sum(1 for b in B if not b.get('he')))
print('named', sum(1 for b in B if b.get('n')))
cats = collections.Counter(b['c'] for b in B)
print('cats', cats)
ent = [b for b in B if b.get('d')]
print('enterable (d)', len(ent), collections.Counter(b['c'] for b in ent))
print('keys used on buildings', collections.Counter(k for b in B for k in b.keys()))
import re
names = [(i, b['n'], b['c'], b['h'], bool(b.get('d'))) for i, b in enumerate(B) if b.get('n')]
pat = re.compile(r'bar|pub|tavern|saloon|brew|lounge|tap|cocktail|gas|fuel|chevron|shell|sinclair|maverik|stinker|conoco|exxon|76|texaco|jacksons|station|mart', re.I)
for t in names:
    if pat.search(t[1]): print('NAME MATCH', t)
print('tallest idx', m['meta']['tallest'], B[m['meta']['tallest']['i']])
print('roads', len(m['roads']), collections.Counter(r['c'] for r in m['roads']))
print('areas', collections.Counter(a['t'] for a in m['areas']))
print('cars', len(m['cars']), 'trees', len(m['trees']), 'spawns', len(m['spawns']))
hs = sorted((b['h'] for b in B), reverse=True)[:8]
print('top heights', hs)
print('max dist', max(math.hypot(b['p'][0], b['p'][1]) for b in B))
