// Skeptic checks for the vehicles area. Read-only against the repo.
import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, stepVehicle, emptyInput, DT, VehState, fwdX, fwdZ, heightForKills, playerRadius, maxHealthForKills } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match, vehBox } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';

const map = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData;
const world = new World(map);
const none = new Set<number>();
const roster = (n: number, ids?: number[]) => Array.from({ length: n }, (_, i) => ({ id: ids ? ids[i] : i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const BUMP = [-1.45, 0, 1.45];
const taxiCollides = (x: number, z: number, yaw: number) => { let n = 0; let maxPush = 0; for (const o of BUMP) { const p = { x: x + fwdX(yaw) * o, z: z + fwdZ(yaw) * o }; const s = { ...p }; if (world.collideCircle(p, 0.95, 1.5, { vehicle: true })) { n++; maxPush = Math.max(maxPush, Math.hypot(p.x - s.x, p.z - s.z)); } } return { n, maxPush }; };

function openSpot(R = 30) {
  for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) { let ok = true; for (let k = 0; k < 8 && ok; k++) for (let d = 0; d <= R; d += 3) { const p = { x: x + Math.cos(k * 0.785) * d, z: z + Math.sin(k * 0.785) * d }; const q = { ...p }; if (world.collideCircle(q, 1, 1.5, { vehicle: true }) || world.buildingAt(p.x, p.z)) { ok = false; break; } } if (ok) return { x, z }; }
  throw new Error('no open spot');
}
const spot = openSpot();

console.log('=== 1. spawn clearance of the 16 start points (taxi footprint vs static geometry) ===');
{
  let bad = 0; const rows: string[] = [];
  map.spawns.forEach((s, i) => {
    const yaw = Math.atan2(-Math.cos(s[2]), -Math.sin(s[2]));
    const c = taxiCollides(s[0], s[1], yaw); const inB = !!world.buildingAt(s[0], s[1]);
    // distance to nearest static thing along the heading (how soon a straight launch hits something)
    if (c.n || inB) { bad++; rows.push(`spawn#${i} (${s[0].toFixed(1)},${s[1].toFixed(1)}) collides: bumpers=${c.n} maxPush=${c.maxPush.toFixed(2)} inBuilding=${inB}`); }
  });
  console.log(`spawns=${map.spawns.length} colliding at spawn=${bad}`); rows.forEach((r) => console.log('  ' + r));
  // 4-player matches, many seeds: every taxi clear, min separation, one taxi per player
  let minSep = 1e9, worstSeed = -1, anyCollide = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const m = new Match(world, roster(4), { seed });
    for (const v of m.vehicles) if (taxiCollides(v.x, v.z, v.yaw).n) anyCollide++;
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) { const d = Math.hypot(m.vehicles[i].x - m.vehicles[j].x, m.vehicles[i].z - m.vehicles[j].z); if (d < minSep) { minSep = d; worstSeed = seed; } }
    if (m.vehicles.length !== 4 || [...m.players.values()].some((p) => p.vehicle < 0 || m.vehicles[p.vehicle].driver !== p.id)) console.log('  seed', seed, 'bad seating');
  }
  console.log(`300 seeds x 4 players: taxis colliding at start=${anyCollide}, min separation between any two start taxis=${minSep.toFixed(1)} m (seed ${worstSeed})`);
  // non-contiguous roster ids (someone left the lobby before start)
  const m = new Match(world, roster(3, [0, 2, 5]), { seed: 3 });
  const p5 = m.players.get(5)!; const v5 = m.vehicles[p5.vehicle];
  m.action(5, 'lights'); m.action(5, 'exit'); m.action(5, 'enter');
  console.log(`roster ids [0,2,5]: player5.vehicle=${p5.vehicle} veh.driver=${v5.driver} lights=${v5.lights} (ok if 2/5/true)`);
}

console.log('\n=== 2. exit / enter next to the wall of an ENTERABLE building (wall clip?) ===');
{
  let found = 0, clipped = 0, example = '';
  for (const b of world.buildings) {
    if (!b.doorEdges) continue;
    for (let e = 0; e < b.n && found < 400; e++) {
      if (b.doorEdges.includes(e)) continue; const ed = world.edge(b, e); if (ed.len < 8) continue;
      // taxi parallel to the wall, 1.0 m out (bumper radius 0.95), wall on the driver's (left) side
      const mx = ed.ax + ed.tx * ed.len / 2 + ed.nx * 1.0, mz = ed.az + ed.tz * ed.len / 2 + ed.nz * 1.0;
      for (const yaw of [Math.atan2(-ed.tx, -ed.tz), Math.atan2(ed.tx, ed.tz)]) {
        if (taxiCollides(mx, mz, yaw).n) continue; // not a legal resting pose
        const rx = Math.cos(yaw), rz = -Math.sin(yaw); // right vector; exit is to the left
        if (-(rx * ed.nx + rz * ed.nz) > -0.9) continue; // want left side pointing INTO the wall, i.e. -right . n = -1
        found++;
        const m = new Match(world, roster(2), { seed: 7 }); const p = m.players.get(0)!; const v = m.vehicles[p.vehicle];
        v.x = mx; v.z = mz; v.yaw = yaw; v.speed = 0; p.x = mx; p.z = mz;
        m.queueInput(0, emptyInput(1)); m.tick(); const moved = Math.hypot(v.x - mx, v.z - mz);
        m.action(0, 'exit');
        const inside = world.pointInBuilding(b, p.x, p.z);
        if (inside && moved < 1e-6) { clipped++; if (!example) { const beforeIn = world.pointInBuilding(b, mx, mz); m.action(0, 'enter'); example = `building #${b.id} '${b.name ?? b.cat}' edge ${e}: taxi at (${mx.toFixed(2)},${mz.toFixed(2)}) outside=${!beforeIn}, after 'exit' player at (${p.x.toFixed(2)},${p.z.toFixed(2)}) is ${(world.closestOnOutline(b, p.x, p.z, { e: 0, x: 0, z: 0, s: 0 })).toFixed(2)} m INSIDE the wall; pressing 'enter' again from inside -> vehicle=${p.vehicle} (re-entered through the wall)`; } }
      }
    }
  }
  console.log(`legal parked poses tested (wall on driver's side, enterable building): ${found}; exit put the six-inch player inside the building: ${clipped}`);
  console.log('  example:', example);
  // same for a NON-enterable building
  let f2 = 0, c2 = 0;
  for (const b of world.buildings) {
    if (b.doorEdges) continue;
    for (let e = 0; e < b.n && f2 < 400; e++) {
      const ed = world.edge(b, e); if (ed.len < 8) continue;
      const mx = ed.ax + ed.tx * ed.len / 2 + ed.nx * 1.0, mz = ed.az + ed.tz * ed.len / 2 + ed.nz * 1.0;
      for (const yaw of [Math.atan2(-ed.tx, -ed.tz), Math.atan2(ed.tx, ed.tz)]) {
        if (taxiCollides(mx, mz, yaw).n) continue; const rx = Math.cos(yaw), rz = -Math.sin(yaw); if (-(rx * ed.nx + rz * ed.nz) > -0.9) continue;
        f2++; const m = new Match(world, roster(2), { seed: 7 }); const p = m.players.get(0)!; const v = m.vehicles[p.vehicle];
        v.x = mx; v.z = mz; v.yaw = yaw; p.x = mx; p.z = mz; m.action(0, 'exit'); if (world.buildingAt(p.x, p.z)) c2++;
      }
    }
  }
  console.log(`non-enterable buildings: poses=${f2}, player ended inside any building=${c2}`);
}

console.log('\n=== 3. driver stops sending inputs while moving (tab hidden / stalled client) ===');
{
  const m = new Match(world, roster(2), { seed: 7 }); const ev: any[] = []; m.onEvent = (e) => ev.push(e);
  const drv = m.players.get(0)!, ped = m.players.get(1)!; const car = m.vehicles[drv.vehicle];
  m.action(1, 'exit'); ped.protectedUntil = 0; ped.x = spot.x + 25; ped.z = spot.z + 25;
  car.x = spot.x; car.z = spot.z - 25; car.yaw = Math.PI; car.speed = 0; let seq = 1;
  for (let i = 0; i < 90; i++) { m.queueInput(0, { ...emptyInput(seq++), throttle: 0.72 }); m.tick(); }
  const s0 = { x: car.x, z: car.z, sp: car.speed };
  for (let i = 0; i < 150; i++) m.tick(); // 5 s with NO inputs from a still-connected driver
  console.log(`after 3 s of throttle: speed=${s0.sp.toFixed(2)} m/s. Then 5 s without inputs (connected=${drv.connected}): moved ${Math.hypot(car.x - s0.x, car.z - s0.z).toFixed(3)} m, stored speed still ${car.speed.toFixed(2)} m/s, snapshot sp=${m.snapshot().v[0].sp}`);
  // a pedestrian now walks up to the frozen (not moving) car
  ped.x = car.x + 0.5; ped.z = car.z; ev.length = 0; m.tick();
  const d = ev.find((e) => e.k === 'dmg'); const k = ev.find((e) => e.k === 'kill');
  console.log(`pedestrian touches the stationary car: dmg event=${JSON.stringify(d)} kill=${JSON.stringify(k)} driver height now ${drv.h} (kills=${drv.kills})`);
  // compare: disconnected driver
  const m2 = new Match(world, roster(2), { seed: 7 }); const d2 = m2.players.get(0)!; const c2 = m2.vehicles[d2.vehicle];
  c2.x = spot.x; c2.z = spot.z - 25; c2.yaw = Math.PI; seq = 1; for (let i = 0; i < 90; i++) { m2.queueInput(0, { ...emptyInput(seq++), throttle: 0.72 }); m2.tick(); }
  d2.connected = false; const t0 = { x: c2.x, z: c2.z }; for (let i = 0; i < 150; i++) m2.tick();
  console.log(`for comparison a DISCONNECTED driver: car coasts ${Math.hypot(c2.x - t0.x, c2.z - t0.z).toFixed(1)} m and ends at speed ${c2.speed.toFixed(2)}`);
}

console.log('\n=== 4. tunnelling fuzz: full throttle into random walls / trees / parked cars at random angles ===');
{
  let runs = 0, centreIn = 0, bumperIn = 0, jumps = 0, crossed = 0; const ex: string[] = [];
  let rng = 12345; const rnd = () => { rng = (rng * 1664525 + 1013904223) >>> 0; return rng / 4294967296; };
  const inAny = (x: number, z: number) => world.buildingAt(x, z);
  for (let t = 0; t < 6000 && runs < 2500; t++) {
    const b = world.buildings[Math.floor(rnd() * world.buildings.length)]; if (Math.hypot(b.cx, b.cz) > world.radius - 120) continue;
    const e = Math.floor(rnd() * b.n); const ed = world.edge(b, e); if (ed.len < 0.5) continue;
    const s = rnd() * ed.len; const ang = (rnd() - 0.5) * 2.6; // incidence up to +-74 deg from the normal
    const hx = ed.ax + ed.tx * s, hz = ed.az + ed.tz * s;
    const dx = -(ed.nx * Math.cos(ang) - ed.nz * Math.sin(ang)), dz = -(ed.nx * Math.sin(ang) + ed.nz * Math.cos(ang)); // travel direction (into the wall)
    const start = 6 + rnd() * 14; const x0 = hx - dx * start, z0 = hz - dz * start; const yaw = Math.atan2(-dx, -dz);
    if (taxiCollides(x0, z0, yaw).n || inAny(x0, z0)) continue;
    runs++;
    const v: VehState = { x: x0, z: z0, yaw, speed: [53.64, 53.64, 30, 12][Math.floor(rnd() * 4)], engine: true };
    let px = v.x, pz = v.z; let flagged = false;
    for (let i = 0; i < 75; i++) {
      stepVehicle(v, { ...emptyInput(i + 1), throttle: 1, steer: i > 20 ? (rnd() - 0.5) * 2 : 0 }, DT, world, none);
      const step = Math.hypot(v.x - px, v.z - pz);
      if (step > 3 && !flagged) { jumps++; flagged = true; if (ex.length < 6) ex.push(`JUMP ${step.toFixed(2)} m in one tick near building #${b.id} at (${v.x.toFixed(1)},${v.z.toFixed(1)})`); }
      const cb = inAny(v.x, v.z);
      if (cb && !flagged) { centreIn++; flagged = true; if (ex.length < 6) ex.push(`CENTRE inside building #${cb.id} (h=${cb.h}, area=${cb.area.toFixed(0)}) at tick ${i} speed ${v.speed.toFixed(1)}`); }
      if (!flagged) for (const o of BUMP) { const bx = v.x + fwdX(v.yaw) * o, bz = v.z + fwdZ(v.yaw) * o; const bb = inAny(bx, bz); if (bb) { const tmp = { e: 0, x: 0, z: 0, s: 0 }; const depth = world.closestOnOutline(bb, bx, bz, tmp); if (depth > 0.5) { bumperIn++; flagged = true; if (ex.length < 6) ex.push(`BUMPER centre ${depth.toFixed(2)} m inside building #${bb.id} at tick ${i}`); break; } } }
      // did the path between ticks cross right through a building (entered and left in one tick)?
      if (!flagged) { const n = Math.ceil(step / 0.1); for (let k = 1; k < n; k++) { if (inAny(px + (v.x - px) * k / n, pz + (v.z - pz) * k / n)) { crossed++; flagged = true; if (ex.length < 6) ex.push(`PATH crossed a building within one tick (step ${step.toFixed(2)} m) near #${b.id}`); break; } } }
      px = v.x; pz = v.z;
    }
  }
  console.log(`runs=${runs}: centre-inside-building=${centreIn}, bumper>0.5m inside=${bumperIn}, >3 m single-tick jumps=${jumps}, path crossed building in one tick=${crossed}`);
  ex.forEach((e) => console.log('  ' + e));
}

console.log('\n=== 5. the repo regression test "taxis collide with buildings" ===');
{
  const b = world.buildings.find((x) => x.area > 600 && !x.doorEdges)!; const e = world.edge(b, 0);
  const x = e.ax + e.tx * e.len / 2 + e.nx * 8, z = e.az + e.tz * e.len / 2 + e.nz * 8;
  console.log(`building id ${b.id}; test start point is ${Math.hypot(x, z).toFixed(1)} m from origin; world radius ${world.radius}; start collides=${JSON.stringify(taxiCollides(x, z, Math.atan2(e.nx, e.nz)))}`);
  const m = new Match(world, roster(2)); const p = m.players.get(0)!; const v = m.vehicles[p.vehicle];
  v.x = x; v.z = z; v.yaw = Math.atan2(e.nx, e.nz); v.speed = 20; let maxStep = 0, minWall = 1e9;
  for (let i = 0; i < 60; i++) { const ox = v.x, oz = v.z; m.queueInput(0, { ...emptyInput(i + 1), throttle: 1 }); m.tick(); maxStep = Math.max(maxStep, Math.hypot(v.x - ox, v.z - oz)); minWall = Math.min(minWall, world.closestOnOutline(b, v.x, v.z, { e: 0, x: 0, z: 0, s: 0 })); }
  console.log(`largest single-tick displacement ${maxStep.toFixed(2)} m; closest the taxi centre ever got to that building's outline: ${minWall.toFixed(2)} m; final speed ${v.speed.toFixed(1)} m/s (a car stopped by a wall would be ~0.1)`);
}

console.log('\n=== 6. Space (brake bit) vs S (reverse throttle) ===');
{
  const flat = { collideCircle: () => false } as unknown as World;
  const a: VehState = { x: 0, z: 0, yaw: 0, speed: 30, engine: true }, b: VehState = { ...a };
  for (let i = 0; i < 15; i++) { stepVehicle(a, { ...emptyInput(), brake: true, steer: 1 }, DT, flat, none); stepVehicle(b, { ...emptyInput(), throttle: -1, steer: 1 }, DT, flat, none); }
  console.log(`0.5 s from 30 m/s full steer: Space -> speed ${a.speed.toFixed(3)} yaw ${a.yaw.toFixed(4)} pos (${a.x.toFixed(3)},${a.z.toFixed(3)}); S -> speed ${b.speed.toFixed(3)} yaw ${b.yaw.toFixed(4)} pos (${b.x.toFixed(3)},${b.z.toFixed(3)})`);
  const c: VehState = { x: 0, z: 0, yaw: 0, speed: 30, engine: false }, d: VehState = { ...c };
  for (let i = 0; i < 30; i++) { stepVehicle(c, { ...emptyInput(), brake: true }, DT, flat, none); stepVehicle(d, { ...emptyInput(), throttle: -1 }, DT, flat, none); }
  console.log(`engine OFF, 1 s from 30 m/s: Space -> ${c.speed.toFixed(2)} m/s ; S key -> ${d.speed.toFixed(2)} m/s (S does not brake with the engine off)`);
}

console.log('\n=== 7. giant vs occupied taxi ===');
{
  const m = new Match(world, roster(2), { seed: 7 }); const ev: any[] = []; m.onEvent = (e) => ev.push(e);
  const drv = m.players.get(0)!, g = m.players.get(1)!; const car = m.vehicles[drv.vehicle];
  m.action(1, 'exit'); g.kills = 8; g.h = heightForKills(8); g.maxHp = g.hp = maxHealthForKills(8); g.protectedUntil = 0; drv.protectedUntil = 0;
  car.x = spot.x; car.z = spot.z; car.yaw = 0; car.speed = 0; drv.x = car.x; drv.z = car.z;
  g.x = spot.x - 20; g.z = spot.z; const yaw = Math.atan2(-1, 0); let seq = 1; const c0 = { x: car.x, z: car.z };
  for (let i = 0; i < 90; i++) { m.queueInput(1, { ...emptyInput(seq++), my: 1, yaw, rampage: true }); m.tick(); }
  console.log(`a ${g.h.toFixed(1)} m giant (rampage on) walked from x-20 to x${(g.x - spot.x).toFixed(1)} straight over an occupied taxi: taxi moved ${Math.hypot(car.x - c0.x, car.z - c0.z).toFixed(3)} m, driver hp ${drv.hp}/${drv.maxHp}, driver still seated=${drv.vehicle >= 0}, events=${JSON.stringify(ev.map((e) => e.k))}`);
  // empty taxi too
  m.action(0, 'exit'); drv.x += 200; ev.length = 0; g.x = spot.x - 20; for (let i = 0; i < 90; i++) { m.queueInput(1, { ...emptyInput(seq++), my: 1, yaw, rampage: true }); m.tick(); }
  console.log(`same over the EMPTY taxi: moved ${Math.hypot(car.x - c0.x, car.z - c0.z).toFixed(3)} m, events=${JSON.stringify(ev.map((e) => e.k))}`);
  // taxi rams the giant's ankle at 120 mph
  const m2 = new Match(world, roster(2), { seed: 7 }); const d2 = m2.players.get(0)!, g2 = m2.players.get(1)!; const c2 = m2.vehicles[d2.vehicle]; const ev2: any[] = []; m2.onEvent = (e) => ev2.push(e);
  m2.action(1, 'exit'); g2.kills = 8; g2.h = heightForKills(8); g2.maxHp = g2.hp = maxHealthForKills(8); g2.protectedUntil = 0; g2.x = spot.x; g2.z = spot.z;
  c2.x = spot.x; c2.z = spot.z - 28; c2.yaw = Math.PI; c2.speed = 53.64; seq = 1; let through = false;
  for (let i = 0; i < 40; i++) { m2.queueInput(0, { ...emptyInput(seq++), throttle: 1 }); m2.tick(); if (c2.z > spot.z + playerRadius(g2.h)) through = true; }
  console.log(`taxi at 120 mph into a ${g2.h.toFixed(1)} m giant (leg radius ${playerRadius(g2.h).toFixed(1)} m): giant hp ${g2.hp}/${g2.maxHp}, taxi speed after ${c2.speed.toFixed(1)}, drove straight through=${through}, events=${JSON.stringify(ev2.map((e) => e.k))}`);
}

console.log('\n=== 8. explosion next to an occupied taxi; level shot from a six-inch player at a taxi ===');
{
  const m = new Match(world, roster(2), { seed: 7 }); const ev: any[] = []; m.onEvent = (e) => ev.push(e);
  const drv = m.players.get(0)!, sh = m.players.get(1)!; const car = m.vehicles[drv.vehicle];
  m.action(1, 'exit'); sh.protectedUntil = 0; drv.protectedUntil = 0;
  car.x = spot.x; car.z = spot.z; car.yaw = 0; car.speed = 0; drv.x = car.x; drv.z = car.z; sh.x = spot.x + 6; sh.z = spot.z; // side-on, 6 m away
  m.fire(1, [-1, 0, 0]); const shot = ev.find((e) => e.k === 'shot');
  console.log(`six-inch shooter fires level (muzzle y=${(sh.h * CONFIG.player.muzzleHeight).toFixed(3)} m, taxi box spans y ${vehBox(car).clear}..${vehBox(car).h}): shot end x=${shot.e[0]} (taxi at ${spot.x}), hit=${shot.hit}, driver hp=${drv.hp}`);
  for (let i = 0; i < 12; i++) m.tick(); ev.length = 0;
  const up = Math.atan2(0.75 - sh.h * 0.62, 6 - 0.95); m.fire(1, [-Math.cos(up), Math.sin(up), 0]); const s2 = ev.find((e) => e.k === 'shot');
  console.log(`aimed up at the body: hit=${s2.hit}, driver hp=${drv.hp} (pistol 20 x armor ${CONFIG.vehicle.armor})`);
  // grenade-like explosion: use the private explode through a rocket hit on the driver cylinder instead: simplest is to call it directly
  (m as any).explode(car.x + 3, 0.5, car.z, sh, 150, 6, 1, 1);
  console.log(`150-dmg / 6 m blast 3 m from an occupied taxi: driver hp=${drv.hp.toFixed(1)} alive=${drv.alive} (no armor / no shielding by the car body)`);
}

console.log('\n=== 9. reverse + steering sign, engine-off steering ===');
{
  const flat = { collideCircle: () => false } as unknown as World;
  const v: VehState = { x: 0, z: 0, yaw: 0, speed: 0, engine: true };
  for (let i = 0; i < 60; i++) stepVehicle(v, { ...emptyInput(), throttle: -1, steer: 1 }, DT, flat, none);
  console.log(`2 s reverse + right steer: speed ${v.speed.toFixed(2)} (cap -${CONFIG.vehicle.maxReverse}), yaw ${v.yaw.toFixed(3)} (positive = nose swings left, as a real car reversing with right lock), pos (${v.x.toFixed(2)},${v.z.toFixed(2)})`);
}
