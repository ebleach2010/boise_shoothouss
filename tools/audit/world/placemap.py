import json, collections, math
raw = json.load(open('/home/user/boise_shoothouss/tools/gis/cache/overture_raw.json'))
m = json.load(open('/home/user/boise_shoothouss/assets/maps/boise.json'))
LON0, LAT0 = raw['center']; KY=111132.0; KX = 111412.84*math.cos(math.radians(LAT0)) - 93.5*math.cos(math.radians(3*LAT0))
def proj(lon, lat): return ((lon-LON0)*KX, -(lat-LAT0)*KY)
B = m['buildings']
bb = []
for b in B:
    p = b['p']; xs = p[0::2]; zs = p[1::2]; bb.append((min(xs), max(xs), min(zs), max(zs)))
def pip(p, x, z):
    n = len(p)//2; inside = False; j = n-1
    for i in range(n):
        xi, zi, xj, zj = p[i*2], p[i*2+1], p[j*2], p[j*2+1]
        if (zi > z) != (zj > z) and x < (xj-xi)*(z-zi)/(zj-zi)+xi: inside = not inside
        j = i
    return inside
def dist_outline(p, x, z):
    n = len(p)//2; best = 1e18
    for i in range(n):
        ax, az, bx, bz = p[i*2], p[i*2+1], p[((i+1)%n)*2], p[((i+1)%n)*2+1]
        dx, dz = bx-ax, bz-az; l2 = dx*dx+dz*dz or 1e-9
        t = max(0, min(1, ((x-ax)*dx+(z-az)*dz)/l2)); d = math.hypot(x-ax-dx*t, z-az-dz*t)
        best = min(best, d)
    return best
def find(x, z):
    for j, (x0, x1, z0, z1) in enumerate(bb):
        if x0 <= x <= x1 and z0 <= z <= z1 and pip(B[j]['p'], x, z): return j
    return None
def nearest(x, z):
    best = (1e18, None)
    for j, (x0, x1, z0, z1) in enumerate(bb):
        if x < x0-60 or x > x1+60 or z < z0-60 or z > z1+60: continue
        d = dist_outline(B[j]['p'], x, z)
        if d < best[0]: best = (d, j)
    return best
for want in (('bar',), ('gas_station',), ('convenience_store',), ('brewery','lounge','nightlife_venue')):
    sel = [p for p in raw['layers']['places'] if (p.get('category') or '') in want and p.get('confidence',0) >= 0.5]
    inb = collections.Counter(); outside = 0; bids = set(); near = []
    for p in sel:
        x, z = proj(*p['geometry']['coordinates'][:2])
        if math.hypot(x, z) > raw['radius_m']: continue
        hit = find(x, z)
        if hit is None:
            outside += 1; d, j = nearest(x, z)
            near.append((p.get('name'), round(d,1), B[j]['c'] if j is not None else None, bool(B[j].get('d')) if j is not None else None, B[j].get('n') if j is not None else None))
            continue
        inb[B[hit]['c']] += 1; bids.add(hit)
    entb = sum(1 for j in bids if B[j].get('d'))
    print(want, 'places in radius conf>=.5:', sum(inb.values()) + outside, '| inside a map footprint:', sum(inb.values()), dict(inb), '| distinct buildings:', len(bids), 'of which enterable:', entb, '| not inside any footprint:', outside)
    if want[0] == 'gas_station':
        print('   unplaced -> nearest building (name, dist m, cat, enterable, bname):', near)
        print('   placed gas station buildings:', [(j, B[j]['c'], B[j].get('n'), bool(B[j].get('d')), B[j]['h']) for j in sorted(bids)])
