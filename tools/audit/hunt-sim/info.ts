import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, heightForKills, winHeight, killsToWin, playerSpeed, playerRadius } from '/home/user/boise_shoothouss/shared/src/index.ts';
const map = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData;
const w = new World(map);
console.log('meta', map.meta);
console.log('buildings', w.buildings.length, 'enterable', w.buildings.filter(b => b.doorEdges).length, 'cars', w.cars.length, 'trees', w.trees.length, 'spawns', map.spawns.length, 'roads', map.roads.length);
console.log('winH', winHeight(w.tallest), 'killsToWin', killsToWin(w.tallest));
for (let k = 0; k <= 12; k++) console.log(k, heightForKills(k).toFixed(3), 'r', playerRadius(heightForKills(k)).toFixed(3), 'speed', playerSpeed(heightForKills(k)).toFixed(2));
const hs = w.buildings.map(b => b.h).sort((a, b) => a - b);
console.log('h quantiles', hs[0], hs[Math.floor(hs.length / 2)], hs[Math.floor(hs.length * 0.9)], hs[hs.length - 1]);
let small = 0, degenerate = 0, minEdge = 1e9; for (const b of w.buildings) { if (b.area < 4) small++; for (let e = 0; e < b.n; e++) { const l = w.edge(b, e).len; if (l < 1e-3) degenerate++; if (l < minEdge) minEdge = l; } }
console.log('tiny-area buildings', small, 'degenerate edges', degenerate, 'minEdge', minEdge);
// overlapping / abutting buildings
let overlap = 0; const tmp = { e: 0, x: 0, z: 0, s: 0 };
for (const b of w.buildings) { for (let i = 0; i < b.n; i++) { const x = b.pts[i * 2], z = b.pts[i * 2 + 1]; for (const c of w.buildings) { if (c === b) continue; if (x < c.minX - 0.5 || x > c.maxX + 0.5 || z < c.minZ - 0.5 || z > c.maxZ + 0.5) continue; if (w.pointInBuilding(c, x, z) || w.closestOnOutline(c, x, z, tmp) < 0.3) { overlap++; break; } } } }
console.log('building vertices within 0.3 m of / inside another building:', overlap);
