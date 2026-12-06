import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, winHeight, killsToWin, LobbyPlayer } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const data = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData;
const w = new World(data);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
console.log('buildings', w.buildings.length, 'enterable(doorEdges)', w.buildings.filter(b => b.doorEdges).length, 'estimated', w.buildings.filter(b => b.est).length);
console.log('tallest', w.tallest, w.tallestName, 'winHeight', winHeight(w.tallest), 'killsToWin', killsToWin(w.tallest), 'radius', w.radius);
console.log('spawns', data.spawns.length, 'cars(parked decor)', data.cars.length, 'trees', data.trees.length);
for (const n of [2, 4]) { const m = new Match(w, roster(n), { seed: 7 }); console.log(`roster ${n}: vehicles=${m.vehicles.length} pickups=${m.pickups.length}`); }
// snapshot size
const m = new Match(w, roster(4), { seed: 7 }); for (let i = 0; i < 30; i++) m.tick();
const s = JSON.stringify(m.snapshot()); const init = JSON.stringify(m.init(0, roster(4)));
console.log('snapshot bytes (4 players, JSON)', s.length, '-> at', CONFIG.snapshotRate, 'Hz =', (s.length * CONFIG.snapshotRate / 1024).toFixed(1), 'KiB/s per client; init bytes', init.length);
console.log('snapshot sample', s.slice(0, 400));
// tick cost
const t0 = performance.now(); for (let i = 0; i < 3000; i++) m.tick(); console.log('idle tick cost ms', ((performance.now() - t0) / 3000).toFixed(4));
