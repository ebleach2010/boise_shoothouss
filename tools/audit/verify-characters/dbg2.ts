import { readFileSync } from 'node:fs';
import { World, MapData, playerRadius, heightForKills, emptyInput, stepPlayer, DT, MoveState } from '/home/user/boise_shoothouss/shared/src/index.ts';
const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const b = w.buildings[1203]; console.log('b1203', { h: b.h, cat: b.cat, n: b.n, sign: b.sign, area: b.area, door: b.doorEdges, pts: b.pts.map((v) => +v.toFixed(2)).join(',') });
const h = heightForKills(4), r = playerRadius(h);
const p = { x: -515.43, z: -86.13 };
console.log('inside1203?', w.pointInBuilding(b, p.x, p.z), 'enterable at h?', w.isEnterable(b, h));
const others = w.buildings.filter((o) => o.id !== 1203 && w.pointInBuilding(o, p.x, p.z)).map((o) => o.id); console.log('also inside', others);
const tmp = { e: 0, x: 0, z: 0, s: 0 }; const d = w.closestOnOutline(b, p.x, p.z, tmp); const e = w.edge(b, tmp.e);
console.log('closest', d, tmp, 'edge normal', e.nx, e.nz, 'r', r);
const q = { ...p }; const mv = w.collideCircle(q, r, h, {}); console.log('collideCircle ->', mv, q, 'moved', Math.hypot(q.x - p.x, q.z - p.z));
// trace from the spot
const m: MoveState = { x: -517.75, z: -87.76, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 };
for (let i = 0; i < 6; i++) { stepPlayer(m, emptyInput(1), DT, w, new Set()); const ins = w.buildings.filter((o) => w.pointInBuilding(o, m.x, m.z)).map((o) => `${o.id}${w.isEnterable(o, h) ? 'E' : 'S'}`); console.log('tick', i, +m.x.toFixed(3), +m.z.toFixed(3), 'inside', ins.join(' ')); }
// how many building footprints overlap each other? sample building centroids
let nested = 0; const pairs: string[] = [];
for (const a of w.buildings) { for (const o of w.buildings) { if (o.id === a.id || o.maxX < a.minX || o.minX > a.maxX || o.maxZ < a.minZ || o.minZ > a.maxZ) continue; if (w.pointInBuilding(o, a.cx, a.cz) && w.pointInBuilding(a, a.cx, a.cz)) { nested++; if (pairs.length < 12) pairs.push(`${a.id}(h${a.h},${a.doorEdges ? 'E' : 'S'}) centroid inside ${o.id}(h${o.h},${o.doorEdges ? 'E' : 'S'})`); } } }
console.log('buildings whose centroid lies inside ANOTHER building footprint:', nested, pairs);
