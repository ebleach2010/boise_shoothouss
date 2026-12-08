// Are shots at a MOVING taxi lag-compensated like shots at players on foot? (match.ts:227-237)
import { readFileSync } from 'node:fs';
import { World, MapData, emptyInput, fwdX, fwdZ, CONFIG } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const map = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData; const world = new World(map);
const roster = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
function openSpot(R = 45) { for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) { let ok = true; for (let k = 0; k < 8 && ok; k++) for (let d = 0; d <= R; d += 3) { const p = { x: x + Math.cos(k * 0.785) * d, z: z + Math.sin(k * 0.785) * d }; const q = { ...p }; if (world.collideCircle(q, 1, 1.5, { vehicle: true }) || world.buildingAt(p.x, p.z)) { ok = false; break; } } if (ok) return { x, z }; } throw new Error('no spot'); }
const spot = openSpot();
const rewind = (0.05 / 2 + CONFIG.interpDelayMs / 1000); // what room.ts passes for a 50 ms RTT client: rtt/2 + interp delay
for (const sp of [10, 22, 35, 53.64]) {
  // --- target = occupied taxi crossing left to right 20 m in front of the shooter
  const m = new Match(world, roster(2), { seed: 7 }); const ev: any[] = []; m.onEvent = (e) => ev.push(e);
  const drv = m.players.get(0)!, sh = m.players.get(1)!; const car = m.vehicles[drv.vehicle];
  m.action(1, 'exit'); sh.protectedUntil = 0; drv.protectedUntil = 0; sh.x = spot.x; sh.z = spot.z;
  car.yaw = Math.atan2(-1, 0); /* +x */ car.x = spot.x - 30; car.z = spot.z - 20; car.speed = sp; const th = Math.pow(sp / CONFIG.vehicle.maxSpeed, 1 / 1.6);
  const hist: { t: number; x: number; z: number }[] = []; let seq = 1;
  while (car.x < spot.x) { m.queueInput(0, { ...emptyInput(seq++), throttle: th, yaw: 0 }); m.queueInput(1, emptyInput(seq)); m.tick(); hist.push({ t: m.time, x: car.x, z: car.z }); }
  // the shooter's screen shows the taxi where it was `rewind` seconds ago (interpolation delay + half RTT). Aim at the centre of THAT image.
  const tt = m.time - rewind; let old = hist[0]; for (const h of hist) if (h.t <= tt) old = h;
  const oy = sh.h * CONFIG.player.muzzleHeight; const dx = old.x - sh.x, dy = 0.8 - oy, dz = old.z - sh.z; const l = Math.hypot(dx, dy, dz);
  const hp0 = drv.hp; ev.length = 0; m.fire(1, [dx / l, dy / l, dz / l], rewind); const shot = ev.find((e) => e.k === 'shot');
  console.log(`taxi at ${sp} m/s: drawn ${(car.x - old.x).toFixed(2)} m behind its server position (taxi is 4.6 m long); shot aimed at the drawn centre -> hit=${shot?.hit} driver hp ${hp0} -> ${drv.hp}`);
}
{
  // control: same geometry, target is a PLAYER ON FOOT who was moving; rewind is applied (match.ts:229)
  const m = new Match(world, roster(2), { seed: 7 }); const ev: any[] = []; m.onEvent = (e) => ev.push(e);
  const tg = m.players.get(0)!, sh = m.players.get(1)!; m.action(0, 'exit'); m.action(1, 'exit'); sh.protectedUntil = 0; tg.protectedUntil = 0;
  tg.h = 1.2192; tg.kills = 3; tg.maxHp = tg.hp = 800; sh.x = spot.x; sh.z = spot.z; tg.x = spot.x - 6; tg.z = spot.z - 20; const yaw = Math.atan2(-1, 0);
  const hist: { t: number; x: number; z: number }[] = []; let seq = 1;
  for (let i = 0; i < 40; i++) { m.queueInput(0, { ...emptyInput(seq++), my: 1, yaw }); m.tick(); hist.push({ t: m.time, x: tg.x, z: tg.z }); }
  const tt = m.time - rewind; let old = hist[0]; for (const h of hist) if (h.t <= tt) old = h;
  const oy = sh.h * CONFIG.player.muzzleHeight; const dx = old.x - sh.x, dy = tg.h * 0.5 - oy, dz = old.z - sh.z; const l = Math.hypot(dx, dy, dz);
  ev.length = 0; m.fire(1, [dx / l, dy / l, dz / l], rewind); const shot = ev.find((e) => e.k === 'shot');
  console.log(`control, 1.22 m player running at ${(Math.hypot(tg.x - hist[hist.length - 2].x, tg.z - hist[hist.length - 2].z) * 30).toFixed(1)} m/s: drawn ${(tg.x - old.x).toFixed(2)} m behind (radius ${(tg.h * 0.28).toFixed(2)} m); shot at the drawn position -> hit=${shot?.hit}`);
}
