import json, collections, math
raw = json.load(open('/home/user/boise_shoothouss/tools/gis/cache/overture_raw.json'))
print({k: (v if not isinstance(v, (list, dict)) else '...') for k, v in raw.items()})
L = raw['layers']
print({k: len(v) for k, v in L.items()})
pl = L['places']
print('place keys', collections.Counter(k for p in pl for k in p.keys()))
cc = collections.Counter((p.get('category') or '') for p in pl)
print('n categories', len(cc))
import re
pat = re.compile(r'bar|pub|brew|lounge|night|liquor|gas|fuel|convenience|wine|beer|cocktail', re.I)
for c, n in cc.most_common():
    if pat.search(c): print('  ', c, n)
print('top20', cc.most_common(25))
bl = L['buildings']
print('building classes', collections.Counter(b.get('class') for b in bl).most_common(40))
print('building subtype', collections.Counter(b.get('subtype') for b in bl).most_common(20))
print('with height', sum(1 for b in bl if b.get('height')), 'floors only', sum(1 for b in bl if not b.get('height') and b.get('num_floors')), 'neither', sum(1 for b in bl if not b.get('height') and not b.get('num_floors')))
print('sources', collections.Counter(tuple(b.get('sources', [])) for b in bl))
lu = L['land_use']
print('land_use classes', collections.Counter(a.get('class') for a in lu).most_common(40))
# confident bar / gas places within radius
LON0, LAT0 = raw['center']; KY=111132.0; KX = 111412.84*math.cos(math.radians(LAT0)) - 93.5*math.cos(math.radians(3*LAT0))
def proj(lon, lat): return ((lon-LON0)*KX, -(lat-LAT0)*KY)
for want in ('bar', 'gas_station', 'pub', 'brewery', 'convenience_store', 'liquor_store', 'nightclub', 'lounge', 'cocktail_bar', 'sports_bar', 'wine_bar', 'beer_bar', 'dive_bar'):
    sel = [p for p in pl if (p.get('category') or '') == want]
    inr = [p for p in sel if p['geometry']['type']=='Point' and math.hypot(*proj(*p['geometry']['coordinates'][:2])) <= raw['radius_m']]
    conf = [p for p in inr if p.get('confidence',0) >= 0.5]
    print(want, 'total', len(sel), 'in radius', len(inr), 'conf>=0.5', len(conf), [p.get('name') for p in conf][:12])
