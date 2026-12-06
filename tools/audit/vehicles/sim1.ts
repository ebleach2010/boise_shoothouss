// Vehicle model measurements. Read-only against the repo.
import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, stepVehicle, emptyInput, DT, VehState, audibleRadiusForSpeed, fwdX, fwdZ, heightForKills } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';

const map = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData;
const world = new World(map);
const MPH = 2.23694;
const none = new Set<number>();
// An obstacle-free world: same class, but collideCircle never moves anything.
const flat = { collideCircle: () => false } as unknown as World;

console.log('=== A. state carried by a vehicle ===');
const v0: VehState = { x: 0, z: 0, yaw: 0, speed: 0, engine: true };
console.log('VehState keys:', Object.keys(v0).join(','));

console.log('\n=== B. 0 -> 120 mph on an obstacle-free plane, full throttle, 30 Hz ===');
{
  const v: VehState = { x: 0, z: 0, yaw: 0, speed: 0, engine: true };
  let t = 0, t60 = -1, d60 = -1, t100 = -1, t120 = -1, d120 = -1;
  for (let i = 0; i < 30 * 60; i++) {
    stepVehicle(v, { ...emptyInput(i + 1), throttle: 1 }, DT, flat, none); t += DT;
    const d = Math.hypot(v.x, v.z);
    if (t60 < 0 && v.speed * MPH >= 60) { t60 = t; d60 = d; }
    if (t100 < 0 && v.speed * MPH >= 100) { t100 = t; }
    if (t120 < 0 && v.speed >= CONFIG.vehicle.maxSpeed - 1e-9) { t120 = t; d120 = d; break; }
  }
  console.log(`0-60 mph: ${t60.toFixed(2)} s over ${d60.toFixed(1)} m ; 0-100 mph: ${t100.toFixed(2)} s ; 0-120 mph (53.64 m/s): ${t120.toFixed(2)} s over ${d120.toFixed(1)} m ; final speed ${(v.speed * MPH).toFixed(2)} mph`);
  // braking from top speed
  let bt = 0; const bx = v.x, bz = v.z;
  while (Math.abs(v.speed) > 1e-6 && bt < 60) { stepVehicle(v, { ...emptyInput(), brake: true }, DT, flat, none); bt += DT; }
  console.log(`brake 120 -> 0: ${bt.toFixed(2)} s over ${Math.hypot(v.x - bx, v.z - bz).toFixed(1)} m (= ${(CONFIG.vehicle.brake / 9.81).toFixed(2)} g constant, no lock-up/slip state)`);
  // coasting from top speed
  v.speed = CONFIG.vehicle.maxSpeed; let ct = 0; const cx = v.x, cz = v.z;
  while (Math.abs(v.speed) > 1e-6 && ct < 120) { stepVehicle(v, emptyInput(), DT, flat, none); ct += DT; }
  console.log(`coast 120 -> 0: ${ct.toFixed(2)} s over ${Math.hypot(v.x - cx, v.z - cz).toFixed(1)} m`);
}

console.log('\n=== C. throttle -> steady speed (analog curve) and audibility ===');
for (const th of [0.001, 0.002, 0.0048, 0.01, 0.04, 0.08, 0.12, 0.25, 0.5, 0.75, 1]) {
  const v: VehState = { x: 0, z: 0, yaw: 0, speed: 0, engine: true };
  for (let i = 0; i < 30 * 40; i++) stepVehicle(v, { ...emptyInput(i + 1), throttle: th }, DT, flat, none);
  const r = Math.max(CONFIG.vehicle.idleAudibleRadius, audibleRadiusForSpeed(v.speed));
  console.log(`throttle ${th.toFixed(4)} -> ${v.speed.toFixed(4)} m/s (${(v.speed * MPH).toFixed(3)} mph) curveRadius=${audibleRadiusForSpeed(v.speed).toFixed(2)} m  radiusUsedByClient(engine on)=${r.toFixed(2)} m`);
}
console.log('audibility curve points:', JSON.stringify(CONFIG.vehicle.audibility), 'idleAudibleRadius', CONFIG.vehicle.idleAudibleRadius);

console.log('\n=== D. cornering: is there any lateral slip / grip limit? ===');
for (const sp of [5, 15, 30, 53.64]) {
  const v: VehState = { x: 0, z: 0, yaw: 0, speed: sp, engine: true };
  // hold speed with matching throttle, full steer, 1 s
  const th = Math.pow(sp / CONFIG.vehicle.maxSpeed, 1 / 1.6);
  let maxSlip = 0; let px = v.x, pz = v.z; let yawRate = 0;
  for (let i = 0; i < 30; i++) {
    const y0 = v.yaw; stepVehicle(v, { ...emptyInput(i + 1), throttle: th, steer: 1 }, DT, flat, none);
    const dx = v.x - px, dz = v.z - pz; px = v.x; pz = v.z;
    // angle between travel direction and heading
    const lat = Math.abs(dx * Math.cos(v.yaw) + dz * -Math.sin(v.yaw)); maxSlip = Math.max(maxSlip, lat);
    yawRate = (v.yaw - y0) / DT;
  }
  const latG = Math.abs(v.speed * yawRate) / 9.81;
  console.log(`speed ${sp} m/s full lock: yawRate=${yawRate.toFixed(3)} rad/s, lateral accel=${latG.toFixed(2)} g, max sideways displacement per tick relative to heading=${maxSlip.toExponential(2)} m, speed after=${v.speed.toFixed(2)}`);
}

console.log('\n=== E. real map: max speed reached from each spawn driving straight, full throttle ===');
{
  let best = { mph: 0, t: 0, d: 0, i: -1 }; const res: string[] = [];
  map.spawns.forEach((s, i) => {
    const yaw = Math.atan2(-Math.cos(s[2]), -Math.sin(s[2]));
    for (const y of [yaw, yaw + Math.PI]) {
      const v: VehState = { x: s[0], z: s[1], yaw: y, speed: 0, engine: true };
      let peak = 0, tp = 0, dp = 0, t = 0; const x0 = v.x, z0 = v.z;
      for (let k = 0; k < 30 * 30; k++) { stepVehicle(v, { ...emptyInput(k + 1), throttle: 1 }, DT, world, none); t += DT; if (v.speed > peak) { peak = v.speed; tp = t; dp = Math.hypot(v.x - x0, v.z - z0); } }
      if (peak * MPH > best.mph) best = { mph: peak * MPH, t: tp, d: dp, i };
      res.push((peak * MPH).toFixed(0));
    }
  });
  console.log(`spawns=${map.spawns.length}; peak mph per spawn/direction (straight line, no steering): ${res.join(' ')}`);
  console.log(`best straight run: ${best.mph.toFixed(1)} mph after ${best.t.toFixed(2)} s / ${best.d.toFixed(0)} m from spawn #${best.i}; map radius ${world.radius} m`);
}

console.log('\n=== F. head-on wall impact at 120 mph: response ===');
{
  const b = world.buildings.find((x) => x.area > 600 && !x.doorEdges)!; const e = world.edge(b, 0);
  const v: VehState = { x: e.ax + (e.tx * e.len) / 2 + e.nx * 30, z: e.az + (e.tz * e.len) / 2 + e.nz * 30, yaw: Math.atan2(e.nx, e.nz), speed: 53.64, engine: true };
  const log: string[] = [];
  for (let i = 0; i < 45; i++) { const s0 = v.speed; stepVehicle(v, { ...emptyInput(i + 1), throttle: 1 }, DT, world, none); if (Math.abs(v.speed - s0) > 3) log.push(`tick ${i}: ${s0.toFixed(1)} -> ${v.speed.toFixed(1)} m/s`); }
  console.log('speed discontinuities:', log.slice(0, 6).join(' | '));
  console.log('inside building after impact?', world.pointInBuilding(b, v.x, v.z), ' final speed', v.speed.toFixed(2), '(vehicle state has no hp/damage field:', !('hp' in v), ')');
}

console.log('\n=== G. vehicle vs vehicle: two taxis driven straight at each other ===');
{
  const m = new Match(world, [0, 1].map((i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false })), { seed: 7 });
  const a = m.vehicles[0], b = m.vehicles[1];
  // find an open spot like the tests do
  let spot = { x: 0, z: 0 }; outer: for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) { let ok = true; for (let k = 0; k < 8 && ok; k++) for (const d of [0, 5, 10, 15, 20, 25, 30]) { const p = { x: x + Math.cos(k * 0.785) * d, z: z + Math.sin(k * 0.785) * d }; const q = { ...p }; if (world.collideCircle(q, 1, 1.5, { vehicle: true }) || world.buildingAt(p.x, p.z)) { ok = false; break; } } if (ok) { spot = { x, z }; break outer; } }
  a.x = spot.x; a.z = spot.z - 20; a.yaw = Math.PI; a.speed = 0; // faces +z
  b.x = spot.x; b.z = spot.z + 20; b.yaw = 0; b.speed = 0; // faces -z
  console.log('open spot', spot, 'a fwd', fwdX(a.yaw).toFixed(2), fwdZ(a.yaw).toFixed(2), 'b fwd', fwdX(b.yaw).toFixed(2), fwdZ(b.yaw).toFixed(2));
  let minGap = 1e9, crossed = false; let seq = 1;
  for (let i = 0; i < 30 * 4; i++) {
    m.queueInput(0, { ...emptyInput(seq), throttle: 1 }); m.queueInput(1, { ...emptyInput(seq), throttle: 1 }); seq++; m.tick();
    minGap = Math.min(minGap, Math.hypot(a.x - b.x, a.z - b.z)); if (a.z > b.z) crossed = true;
  }
  console.log(`min centre distance ${minGap.toFixed(2)} m (cars are ${CONFIG.vehicle.length} m long); passed through each other: ${crossed}; speeds after: ${a.speed.toFixed(1)}, ${b.speed.toFixed(1)}; both drivers hp: ${m.players.get(0)!.hp}, ${m.players.get(1)!.hp}`);
}

console.log('\n=== H. car hits a pedestrian ===');
{
  const mk = () => { const m = new Match(world, [0, 1].map((i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false })), { seed: 7 }); const ev: any[] = []; m.onEvent = (e) => ev.push(e); return { m, ev }; };
  let spot = { x: 0, z: 0 }; outer: for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) { let ok = true; for (let k = 0; k < 8 && ok; k++) for (const d of [0, 5, 10, 15, 20, 25, 30]) { const p = { x: x + Math.cos(k * 0.785) * d, z: z + Math.sin(k * 0.785) * d }; const q = { ...p }; if (world.collideCircle(q, 1, 1.5, { vehicle: true }) || world.buildingAt(p.x, p.z)) { ok = false; break; } } if (ok) { spot = { x, z }; break outer; } }
  for (const sp of [2.9, 3.1, 5, 10, 16.6, 16.7, 25, 53.64]) {
    const { m, ev } = mk(); const drv = m.players.get(0)!, ped = m.players.get(1)!; const car = m.vehicles[drv.vehicle];
    m.action(1, 'exit'); ped.protectedUntil = 0;
    car.x = spot.x; car.z = spot.z - 6; car.yaw = Math.PI; car.speed = sp; ped.x = spot.x; ped.z = spot.z; const p0 = { x: ped.x, z: ped.z };
    const th = Math.pow(sp / CONFIG.vehicle.maxSpeed, 1 / 1.6);
    let seq = 1; let firstDmg: any = null; let hits = 0;
    for (let i = 0; i < 30 * 3; i++) { m.queueInput(0, { ...emptyInput(seq++), throttle: th }); m.tick(); for (const e of ev) if (e.k === 'dmg' && e.i === 1) { hits++; if (!firstDmg) firstDmg = e; } ev.length = 0; if (!ped.alive) break; }
    console.log(`car ${sp} m/s (${(sp * MPH).toFixed(0)} mph) -> ped: firstHitDamage=${firstDmg ? firstDmg.a : 0} hits=${hits} pedAlive=${ped.alive} pedHp=${ped.hp.toFixed(1)} pedMoved=${Math.hypot(ped.x - p0.x, ped.z - p0.z).toFixed(3)} m driverHeight=${drv.h.toFixed(4)} driverKills=${drv.kills} carSpeedAfter=${car.speed.toFixed(2)}`);
  }
  // sitting on a ped: repeated hits cadence
  {
    const { m, ev } = mk(); const drv = m.players.get(0)!, ped = m.players.get(1)!; const car = m.vehicles[drv.vehicle];
    m.action(1, 'exit'); ped.protectedUntil = 0; ped.maxHp = 1e6; ped.hp = 1e6;
    car.x = spot.x; car.z = spot.z; car.yaw = Math.PI; ped.x = spot.x; ped.z = spot.z; let seq = 1; const times: number[] = [];
    for (let i = 0; i < 90; i++) { car.x = spot.x; car.z = spot.z; car.speed = 5; m.queueInput(0, { ...emptyInput(seq++), throttle: 0 }); m.tick(); for (const e of ev) if (e.k === 'dmg') times.push(+m.time.toFixed(2)); ev.length = 0; }
    console.log('repeat-hit times while overlapping at 5 m/s:', times.join(', '));
  }
  // immunity of tall players, driverless car, 4-kill eject
  {
    const { m, ev } = mk(); const drv = m.players.get(0)!, ped = m.players.get(1)!; const car = m.vehicles[drv.vehicle];
    m.action(1, 'exit'); ped.protectedUntil = 0; ped.h = 3.01; ped.x = spot.x; ped.z = spot.z; car.x = spot.x; car.z = spot.z - 6; car.yaw = Math.PI; car.speed = 30; let seq = 1; let dmg = 0;
    for (let i = 0; i < 30; i++) { m.queueInput(0, { ...emptyInput(seq++), throttle: 0.7 }); m.tick(); for (const e of ev) if (e.k === 'dmg') dmg += e.a; ev.length = 0; }
    console.log(`ped 3.01 m tall hit at 30 m/s: damage=${dmg} (q.h > 3 is immune)`);
  }
  {
    const { m, ev } = mk(); const drv = m.players.get(0)!, ped = m.players.get(1)!; const car = m.vehicles[drv.vehicle];
    m.action(1, 'exit'); ped.protectedUntil = 0; ped.x = spot.x; ped.z = spot.z; car.x = spot.x; car.z = spot.z - 6; car.yaw = Math.PI; car.speed = 30; m.action(0, 'exit'); let dmg = 0;
    for (let i = 0; i < 30; i++) { m.tick(); for (const e of ev) if (e.k === 'dmg') dmg += e.a; ev.length = 0; }
    console.log(`driverless taxi rolling at 30 m/s over a ped: damage=${dmg}, car moved to z offset ${(car.z - (spot.z - 6)).toFixed(1)} m`);
  }
  {
    const { m, ev } = mk(); const drv = m.players.get(0)!, ped = m.players.get(1)!; const car = m.vehicles[drv.vehicle];
    m.action(1, 'exit'); let seq = 1; let ejects = 0;
    for (let n = 0; n < 5; n++) {
      // wait for respawn then run over again
      for (let i = 0; i < 400 && !ped.alive; i++) { m.tick(); }
      ped.protectedUntil = 0; if (drv.vehicle < 0) break;
      car.x = spot.x; car.z = spot.z - 6; car.yaw = Math.PI; car.speed = 30; ped.x = spot.x; ped.z = spot.z; ped.ramUntil = 0;
      for (let i = 0; i < 20 && ped.alive; i++) { m.queueInput(0, { ...emptyInput(seq++), throttle: 0.7 }); m.tick(); }
      for (const e of ev) if (e.k === 'eject') ejects++; ev.length = 0;
      console.log(`  ram kill #${n + 1}: driver h=${drv.h.toFixed(4)} m kills=${drv.kills} inVehicle=${drv.vehicle >= 0} ejectEvents=${ejects}`);
    }
  }
}

console.log('\n=== I. enter / exit / too big ===');
{
  const m = new Match(world, [0, 1].map((i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false })), { seed: 7 });
  const p = m.players.get(0)!; const v = m.vehicles[p.vehicle];
  console.log('start: in vehicle', p.vehicle, 'engine', v.engine, 'lights', v.lights, 'height', p.h, 'vehicles', m.vehicles.length, 'kinds in Vehicle obj:', Object.keys(v).join(','));
  m.action(0, 'exit'); console.log('after exit: vehicle', p.vehicle, 'driver', v.driver, 'dist', Math.hypot(p.x - v.x, p.z - v.z).toFixed(2));
  m.action(0, 'enter'); console.log('after enter: vehicle', p.vehicle);
  m.action(0, 'exit'); p.h = 1.4; m.action(0, 'enter'); console.log('h=1.40 enter ->', p.vehicle); m.action(0, 'exit'); p.h = 1.41; m.action(0, 'enter'); console.log('h=1.41 enter ->', p.vehicle);
  // can a second player take a seat in an occupied taxi?
  p.h = heightForKills(0); m.action(0, 'enter'); const q = m.players.get(1)!; m.action(1, 'exit'); q.x = v.x + 1; q.z = v.z; m.action(1, 'enter'); console.log('2nd player entering occupied taxi ->', q.vehicle, '(no passenger seat)');
  // steal: other player's empty taxi
  m.action(0, 'exit'); m.action(1, 'enter'); console.log('2nd player entering the now-empty taxi of P0 ->', q.vehicle);
}
