import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, stepVehicle, stepPlayer, emptyInput, DT, VehState, fwdX, fwdZ, heightForKills, MoveState } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';

const map = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData;
const world = new World(map);
const none = new Set<number>();
const roster = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
function openSpot(R: number) {
  for (let x = -400; x < 400; x += 7) for (let z = -400; z < 400; z += 7) {
    let ok = true;
    for (let k = 0; k < 16 && ok; k++) for (let d = 0; d <= R; d += 3) { const p = { x: x + Math.cos(k * 0.3927) * d, z: z + Math.sin(k * 0.3927) * d }; const q = { ...p }; if (world.collideCircle(q, 1, 1.5, { vehicle: true }) || world.buildingAt(p.x, p.z)) { ok = false; break; } }
    if (ok) return { x, z };
  }
  throw new Error('no open spot');
}

console.log('=== F. head-on wall impact, per speed ===');
{
  const b = world.buildings.find((x) => x.area > 600 && !x.doorEdges)!; const e = world.edge(b, 0);
  for (const sp of [5, 20, 53.64]) {
    const v: VehState = { x: e.ax + (e.tx * e.len) / 2 + e.nx * 8, z: e.az + (e.tz * e.len) / 2 + e.nz * 8, yaw: Math.atan2(e.nx, e.nz), speed: sp, engine: true };
    const log: string[] = []; let maxPen = 0;
    for (let i = 0; i < 30; i++) {
      const s0 = v.speed, y0 = v.yaw; stepVehicle(v, { ...emptyInput(i + 1), throttle: 0 }, DT, world, none);
      if (Math.abs(v.speed - s0) > 0.6) log.push(`t${i}:${s0.toFixed(1)}->${v.speed.toFixed(1)}`);
      // signed distance of the nose from the wall line (positive = outside)
      const nx = v.x + fwdX(v.yaw) * 2.3, nz = v.z + fwdZ(v.yaw) * 2.3; const sd = (nx - e.ax) * e.nx + (nz - e.az) * e.nz; maxPen = Math.min(maxPen, sd);
      if (y0 !== v.yaw) log.push('yaw changed');
    }
    console.log(`impact speed ${sp} m/s: speed steps ${log.join(' ')} ; final speed ${v.speed.toFixed(2)} ; nose max penetration past wall line ${(-maxPen).toFixed(2)} m ; centre inside building ${world.pointInBuilding(b, v.x, v.z)} ; yaw unchanged (no spin/bounce) `);
  }
  // glancing 30 degree hit
  const v: VehState = { x: e.ax + (e.tx * e.len) / 2 + e.nx * 6, z: e.az + (e.tz * e.len) / 2 + e.nz * 6, yaw: Math.atan2(e.nx, e.nz) + 1.1, speed: 20, engine: true };
  const y0 = v.yaw; const s: string[] = [];
  for (let i = 0; i < 45; i++) { stepVehicle(v, { ...emptyInput(i + 1), throttle: 0.55 }, DT, world, none); if (i % 9 === 0) s.push(v.speed.toFixed(1)); }
  console.log(`glancing hit (63 deg off normal) at 20 m/s: speed samples ${s.join(',')} ; yaw change ${(v.yaw - y0).toFixed(4)} rad (heading is never deflected by contact)`);
}

console.log('\n=== G. two driven taxis head-on ===');
{
  const m = new Match(world, roster(2), { seed: 7 }); const a = m.vehicles[0], b = m.vehicles[1]; const spot = openSpot(40);
  a.x = spot.x; a.z = spot.z - 20; a.yaw = Math.PI; a.speed = 0; b.x = spot.x; b.z = spot.z + 20; b.yaw = 0; b.speed = 0;
  let minGap = 1e9, crossedAt = -1, sa = 0, sb = 0; let seq = 1;
  for (let i = 0; i < 75; i++) {
    m.queueInput(0, { ...emptyInput(seq), throttle: 1 }); m.queueInput(1, { ...emptyInput(seq), throttle: 1 }); seq++; m.tick();
    const g = Math.hypot(a.x - b.x, a.z - b.z); if (g < minGap) { minGap = g; sa = a.speed; sb = b.speed; }
    if (crossedAt < 0 && a.z > b.z) crossedAt = m.time;
  }
  console.log(`spot ${JSON.stringify(spot)}: min centre distance ${minGap.toFixed(2)} m, speeds at closest approach ${sa.toFixed(1)} / ${sb.toFixed(1)} m/s (closing ${(sa + sb).toFixed(1)}), crossed at t=${crossedAt.toFixed(2)} s, driver hp ${m.players.get(0)!.hp}/${m.players.get(1)!.hp}`);
}

console.log('\n=== G2. driven taxi into a parked (driverless) player taxi and into a static map car ===');
{
  const m = new Match(world, roster(2), { seed: 7 }); const a = m.vehicles[0], b = m.vehicles[1]; const spot = openSpot(40);
  m.action(1, 'exit'); m.players.get(1)!.x = spot.x + 30; // out of the way
  a.x = spot.x; a.z = spot.z - 20; a.yaw = Math.PI; a.speed = 15; b.x = spot.x; b.z = spot.z; b.yaw = 1.57; b.speed = 0;
  let seq = 1; for (let i = 0; i < 60; i++) { m.queueInput(0, { ...emptyInput(seq++), throttle: 0.45 }); m.tick(); }
  console.log(`driven taxi through a driverless taxi: a.z went from ${(spot.z - 20).toFixed(0)} to ${a.z.toFixed(1)} (target at ${spot.z}), a.speed ${a.speed.toFixed(1)}, parked taxi moved ${Math.hypot(b.x - spot.x, b.z - spot.z).toFixed(3)} m`);
  // static map car
  const c = world.cars[0]; const v: VehState = { x: c.x - c.uz * 10, z: c.z + c.ux * 10, yaw: 0, speed: 15, engine: true };
  // aim at car centre
  v.yaw = Math.atan2(-(c.x - v.x), -(c.z - v.z)); const d0 = Math.hypot(c.x - v.x, c.z - v.z); let dmin = d0; const sp: string[] = [];
  for (let i = 0; i < 40; i++) { const s0 = v.speed; stepVehicle(v, { ...emptyInput(i + 1), throttle: 0.45 }, DT, world, none); dmin = Math.min(dmin, Math.hypot(c.x - v.x, c.z - v.z)); if (Math.abs(v.speed - s0) > 0.6) sp.push(`${s0.toFixed(1)}->${v.speed.toFixed(1)}`); }
  console.log(`taxi into a static map-parked car at 15 m/s: closest centre distance ${dmin.toFixed(2)} m, speed steps ${sp.slice(0, 4).join(' ')} (static cars are solid boxes; they never move or take damage)`);
}

console.log('\n=== J. pedestrian vs taxi body: do players collide with taxis? ===');
{
  const m = new Match(world, roster(2), { seed: 7 }); const spot = openSpot(20); const p = m.players.get(0)!; const car = m.vehicles[1];
  m.action(0, 'exit'); m.action(1, 'exit'); m.players.get(1)!.x = spot.x + 15; m.players.get(1)!.z = spot.z + 15;
  for (const h of [heightForKills(0), 1.2192]) {
    p.h = h; car.x = spot.x; car.z = spot.z; car.yaw = 1.5708; car.speed = 0; p.x = spot.x; p.z = spot.z - 4; p.protectedUntil = 0;
    let seq = p.lastSeq + 1; let minD = 1e9; const yaw = Math.PI; // walk +z
    for (let i = 0; i < 30 * 8; i++) { m.queueInput(0, { ...emptyInput(seq++), my: 1, yaw }); m.tick(); minD = Math.min(minD, Math.hypot(p.x - car.x, p.z - car.z)); if (p.z > spot.z + 2) break; }
    console.log(`walker h=${h.toFixed(3)} m: closest distance to taxi centre ${minD.toFixed(2)} m, ended at z offset ${(p.z - spot.z).toFixed(2)} (taxi half-width 0.95) -> ${minD < 0.5 ? 'walked straight through the taxi body' : 'blocked'}`);
  }
}

console.log('\n=== K. tunnelling check at 120 mph vs a thin obstacle (tree trunk r=0.3) and vs world edge ===');
{
  const t = world.trees[100]; const v: VehState = { x: t.x, z: t.z + 12, yaw: 0, speed: 53.64, engine: true }; // heading -z toward tree
  let passed = false; const sp: string[] = [];
  for (let i = 0; i < 15; i++) { const s0 = v.speed; stepVehicle(v, { ...emptyInput(i + 1), throttle: 1 }, DT, world, none); if (Math.abs(v.speed - s0) > 3) sp.push(`${s0.toFixed(1)}->${v.speed.toFixed(1)}`); if (v.z < t.z - 3) passed = true; }
  console.log(`tree dead ahead at 53.64 m/s: speed steps ${sp.join(' ') || 'none'}; ended beyond the tree: ${passed}; lateral offset from tree line ${(v.x - t.x).toFixed(2)} m`);
}

console.log('\n=== L. reverse, engine-off coasting, brake vs S key ===');
{
  const flat = { collideCircle: () => false } as unknown as World;
  const v: VehState = { x: 0, z: 0, yaw: 0, speed: 0, engine: true };
  for (let i = 0; i < 150; i++) stepVehicle(v, { ...emptyInput(), throttle: -1 }, DT, flat, none);
  console.log(`full reverse 5 s: speed ${v.speed.toFixed(2)} m/s (cap ${-CONFIG.vehicle.maxReverse})`);
  v.speed = 20; v.engine = false; for (let i = 0; i < 30; i++) stepVehicle(v, { ...emptyInput(), throttle: 1 }, DT, flat, none);
  console.log(`engine off, throttle 1, from 20 m/s after 1 s: ${v.speed.toFixed(2)} m/s (coasts; steering still works: ${(() => { const y = v.yaw; stepVehicle(v, { ...emptyInput(), steer: 1 }, DT, flat, none); return v.yaw !== y; })()})`);
  const a: VehState = { x: 0, z: 0, yaw: 0, speed: 30, engine: true }, b: VehState = { x: 0, z: 0, yaw: 0, speed: 30, engine: true };
  for (let i = 0; i < 15; i++) { stepVehicle(a, { ...emptyInput(), brake: true, steer: 1 }, DT, flat, none); stepVehicle(b, { ...emptyInput(), throttle: -1, steer: 1 }, DT, flat, none); }
  console.log(`0.5 s of Space-brake+full steer: speed ${a.speed.toFixed(2)}, yaw ${a.yaw.toFixed(3)} ; 0.5 s of S-key(throttle -1)+full steer: speed ${b.speed.toFixed(2)}, yaw ${b.yaw.toFixed(3)} -> identical: ${a.speed === b.speed && a.yaw === b.yaw && a.x === b.x}`);
  // standing still steering: does the car rotate in place?
  const c: VehState = { x: 0, z: 0, yaw: 0, speed: 0, engine: true }; stepVehicle(c, { ...emptyInput(), steer: 1 }, DT, flat, none); console.log('steer at standstill changes yaw:', c.yaw !== 0);
}
