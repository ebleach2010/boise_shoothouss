import json, collections
r=json.load(open('/home/user/boise_shoothouss/tools/gis/cache/overture_raw.json'))
print({k:(v if not isinstance(v,(dict,list)) else type(v).__name__) for k,v in r.items() if k!='layers'})
L=r['layers']; print({k:len(v) for k,v in L.items()})
c=collections.Counter(p.get('category') for p in L['places'])
print('places categories of interest', {k:c[k] for k in c if k and any(s in k for s in ('bar','pub','brew','gas','fuel','convenience','liquor','night'))})
print('building sources', collections.Counter('+'.join(b.get('sources',[])) for b in L['buildings']).most_common(5))
