import json, collections
raw = json.load(open('/home/user/boise_shoothouss/tools/gis/cache/overture_raw.json'))
FOOD = ("restaurant", "cafe", "bar", "food", "pizza", "coffee", "bakery", "brewery", "pub", "diner", "eat", "drink")
SHOP = ("shop", "store", "retail", "boutique", "market", "salon", "beauty", "clothing", "book", "gift", "jewel")
cc = collections.Counter((p.get('category') or '').lower() for p in raw['layers']['places'] if p.get('confidence', 0) >= 0.5)
food = {c: n for c, n in cc.items() if any(k in c for k in FOOD)}
print('categories counted as FOOD (-> building cat "restaurant"):')
for c, n in sorted(food.items(), key=lambda x: -x[1]): print('  ', n, c, [k for k in FOOD if k in c])
shop = {c: n for c, n in cc.items() if not any(k in c for k in FOOD) and any(k in c for k in SHOP)}
print('categories counted as SHOP:', sorted(shop.items(), key=lambda x: -x[1])[:25])
