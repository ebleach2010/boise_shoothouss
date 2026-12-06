import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, emptyInput, fwdX, fwdZ } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const map = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData;
const world = new World(map);
const roster = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const clear = (ax: number, az: number, nx: number, nz: number, L: number) => { for (let d = 3; d <= L; d += 1.5) { const p = { x: ax + nx * d, z: az + nz * d }; const q = { ...p }; if (world.buildingAt(p.x, p.z) || world.collideCircle(q, 1.6, 1.5, { vehicle: true })) return false; } return true; };
let wall: any = null;
for (const b of world.buildings) { if (b.area < 400) continue; for (let i = 0; i < b.n && !wall; i++) { const e = world.edge(b, i); if (e.len < 14) continue; const mx = e.ax + (e.tx * e.len) / 2, mz = e.az + (e.tz * e.len) / 2; if (clear(mx, mz, e.nx, e.nz, 45)) wall = { b, e, mx, mz }; } if (wall) break; }

// 1. input flooding: can a client drive faster by sending more inputs per tick?
{
  const dist = (perTick: number) => { const m = new Match(world, roster(2), { seed: 7 }); const v = m.vehicles[0]; v.x = wall.mx + wall.e.nx * 6; v.z = wall.mz + wall.e.nz * 6; v.yaw = Math.atan2(-wall.e.nx, -wall.e.nz); const x0 = v.x, z0 = v.z; let seq = 1; for (let i = 0; i < 45; i++) { for (let k = 0; k < perTick; k++) m.queueInput(0, { ...emptyInput(seq++), throttle: 1 }); m.tick(); } return { d: Math.hypot(v.x - x0, v.z - z0), sp: v.speed }; };
  const a = dist(1), b = dist(4), c = dist(0.34 as any);
  console.log(`1. input rate vs distance in 1.5 s: 1 input/tick -> ${a.d.toFixed(2)} m (${a.sp.toFixed(2)} m/s); 4 inputs/tick (flood) -> ${b.d.toFixed(2)} m (${b.sp.toFixed(2)} m/s)`);
  // slow client: one input every 2nd tick (15 Hz, e.g. a 5 fps browser)
  const m = new Match(world, roster(2), { seed: 7 }); const v = m.vehicles[0]; v.x = wall.mx + wall.e.nx * 6; v.z = wall.mz + wall.e.nz * 6; v.yaw = Math.atan2(-wall.e.nx, -wall.e.nz); const x0 = v.x, z0 = v.z; let seq = 1;
  for (let i = 0; i < 45; i++) { if (i % 2 === 0) m.queueInput(0, { ...emptyInput(seq++), throttle: 1 }); m.tick(); }
  console.log(`   15 inputs/s (client below 10 fps) -> ${Math.hypot(v.x - x0, v.z - z0).toFixed(2)} m (${v.speed.toFixed(2)} m/s): the car is stepped once per received input, so a slow client drives in slow motion`);
  void c;
}
// 2. crash at 120 mph into a wall: any damage to driver or car?
{
  const m = new Match(world, roster(2), { seed: 7 }); const ev: any[] = []; m.onEvent = (e) => ev.push(e); const v = m.vehicles[0]; const p = m.players.get(0)!;
  v.x = wall.mx + wall.e.nx * 30; v.z = wall.mz + wall.e.nz * 30; v.yaw = Math.atan2(wall.e.nx, wall.e.nz); v.speed = 53.64; let seq = 1; let minSp = 99;
  for (let i = 0; i < 45; i++) { m.queueInput(0, { ...emptyInput(seq++), throttle: 1 }); m.tick(); minSp = Math.min(minSp, v.speed); }
  console.log(`2. 120 mph head-on into building ${wall.b.id}: speed fell to ${minSp.toFixed(2)} m/s; driver hp ${p.hp}/${p.maxHp}; events emitted: ${JSON.stringify(ev.map((e) => e.k))}; vehicle object keys: ${Object.keys(v).join(',')}`);
}
// 3. bail out at 120 mph
{
  const m = new Match(world, roster(2), { seed: 7 }); const ev: any[] = []; m.onEvent = (e) => ev.push(e); const v = m.vehicles[0]; const p = m.players.get(0)!;
  v.x = wall.mx + wall.e.nx * 40; v.z = wall.mz + wall.e.nz * 40; v.yaw = Math.atan2(-wall.e.nx, -wall.e.nz) + Math.PI; v.yaw = Math.atan2(wall.e.nx, wall.e.nz); v.speed = 53.64;
  m.action(0, 'exit'); const d = Math.hypot(p.x - v.x, p.z - v.z); for (let i = 0; i < 10; i++) m.tick();
  console.log(`3. exit at 53.64 m/s: allowed=${p.vehicle < 0}, player placed ${d.toFixed(2)} m from the car, hp ${p.hp}, events ${JSON.stringify(ev.map((e) => e.k + (e.s ? ':' + e.s : '')))}; driverless car still rolling at ${v.speed.toFixed(1)} m/s`);
}
// 4. bullets vs taxi
{
  const m = new Match(world, roster(2), { seed: 7 }); const ev: any[] = []; m.onEvent = (e) => ev.push(e); const v = m.vehicles[0]; const drv = m.players.get(0)!, sh = m.players.get(1)!;
  v.x = wall.mx + wall.e.nx * 20; v.z = wall.mz + wall.e.nz * 20; drv.x = v.x; drv.z = v.z; m.action(1, 'exit'); sh.x = v.x + wall.e.nx * 10; sh.z = v.z + wall.e.nz * 10; sh.protectedUntil = 0; drv.protectedUntil = 0;
  const dir = [-wall.e.nx, 0.0, -wall.e.nz]; const oy = sh.h * 0.62; void oy;
  // aim slightly upward at the body (box spans y 0.2..1.5)
  m.fire(1, [dir[0], 0.03, dir[2]]); const d1 = ev.filter((e) => e.k === 'dmg'); const shot = ev.find((e) => e.k === 'shot');
  console.log(`4. pistol (20 dmg) into an occupied taxi: shot.hit=${shot?.hit}, damage to driver=${d1.map((e) => e.a).join(',') || 'none'} (armor ${CONFIG.vehicle.armor}); taxi has no hp field`);
  ev.length = 0; m.action(0, 'exit'); drv.x = v.x + 30; for (let i = 0; i < 12; i++) m.tick(); m.fire(1, [dir[0], 0.03, dir[2]]); const shot2 = ev.find((e) => e.k === 'shot');
  console.log(`   into an EMPTY taxi: shot.hit=${shot2?.hit}, dmg events=${ev.filter((e) => e.k === 'dmg').length}; bullet stopped by the body at ${shot2 ? Math.hypot(shot2.e[0] - shot2.o[0], shot2.e[2] - shot2.o[2]).toFixed(2) : '?'} m (taxi centre 10 m away)`);
}
// 5. respawn: on foot or in a taxi?
{
  const m = new Match(world, roster(2), { seed: 7 }); const p = m.players.get(0)!; const q = m.players.get(1)!;
  p.protectedUntil = 0; m.damage(p, q, 1000, 0, 1); for (let i = 0; i < 30 * 4; i++) m.tick();
  console.log(`5. after death+respawn: alive=${p.alive}, vehicle=${p.vehicle} (-1 = on foot), taxis in match=${m.vehicles.length} for ${m.players.size} players, own old taxi driver=${m.vehicles[0].driver}, distance to it ${Math.hypot(p.x - m.vehicles[0].x, p.z - m.vehicles[0].z).toFixed(0)} m`);
}
// 6. giant stomping a driver / walking over a taxi
{
  const m = new Match(world, roster(2), { seed: 7 }); const ev: any[] = []; m.onEvent = (e) => ev.push(e); const drv = m.players.get(0)!, g = m.players.get(1)!; const v = m.vehicles[0];
  v.x = wall.mx + wall.e.nx * 25; v.z = wall.mz + wall.e.nz * 25; drv.x = v.x; drv.z = v.z; m.action(1, 'exit'); g.h = 40; g.maxHp = 1e5; g.hp = 1e5; g.x = v.x - 30 * wall.e.tx; g.z = v.z - 30 * wall.e.tz; drv.protectedUntil = 0; const v0 = { x: v.x, z: v.z };
  let seq = 1; const yaw = Math.atan2(-wall.e.tx, -wall.e.tz); for (let i = 0; i < 60; i++) { m.queueInput(1, { ...emptyInput(seq++), my: 1, yaw }); m.tick(); }
  console.log(`6. 40 m giant walks over an occupied taxi: giant travelled ${Math.hypot(g.x - (v0.x - 30 * wall.e.tx), g.z - (v0.z - 30 * wall.e.tz)).toFixed(0)} m straight through; taxi moved ${Math.hypot(v.x - v0.x, v.z - v0.z).toFixed(3)} m; driver hp ${drv.hp}; dmg events ${ev.filter((e) => e.k === 'dmg').length} (stomp skips players inside vehicles)`);
}
