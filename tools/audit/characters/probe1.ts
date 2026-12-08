// Read-only probe of the character controller. Run: cd /home/user/boise_shoothouss && npx tsx <this file>
import { readFileSync } from 'node:fs';
import {
  World, MapData, LobbyPlayer, GameEvent, emptyInput, CONFIG, stepPlayer, MoveState, DT, playerSpeed, playerRadius, heightForKills, killsToWin, winHeight, InputCmd,
} from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match, Player } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';

const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
function openSpot(world: World, clear = 12) {
  for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) {
    let ok = true;
    for (let a = 0; a < 8 && ok; a++) for (const d of [0, 3, 6, 9, clear]) { const p = { x: x + Math.cos(a * 0.785) * d, z: z + Math.sin(a * 0.785) * d }; const q = { ...p }; if (world.collideCircle(q, 0.5, 1.2) || world.buildingAt(p.x, p.z)) { ok = false; break; } }
    if (ok) return { x, z };
  }
  throw new Error('no open spot');
}
function arena(n = 2) {
  const m = new Match(w, roster(n), { seed: 7 }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  const ps = [...m.players.values()]; const spot = openSpot(w);
  ps.forEach((p, i) => { m.action(p.id, 'exit'); p.x = spot.x + i * 0.5; p.z = spot.z; p.protectedUntil = 0; });
  events.length = 0; return { m, ps, events, spot };
}
const none = new Set<number>();
const all = new Set<number>(w.buildings.map((b) => b.id));
const ms = (h: number, x = 0, z = 0): MoveState => ({ x, z, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 });
const inp = (o: Partial<InputCmd>): InputCmd => ({ ...emptyInput(1), ...o });
const log = (...a: unknown[]) => console.log(...a);
const f = (v: number, d = 3) => +v.toFixed(d);

log('=== world: radius', w.radius, 'tallest', w.tallest, w.tallestName, 'winH', winHeight(w.tallest), 'killsToWin', killsToWin(w.tallest), 'buildings', w.buildings.length, 'cars', w.cars.length, 'trees', w.trees.length);

// ---------------------------------------------------------------- A. movement kinematics
log('\n=== A1. speed vs height (open ground, all buildings removed), run and sneak, measured over 1 s');
const spot = openSpot(w);
for (const k of [0, 1, 2, 3, 4, 6, 8, 10, 11, 12]) {
  const h = heightForKills(k); const p = ms(h, spot.x, spot.z); const x0 = p.x, z0 = p.z;
  for (let i = 0; i < 30; i++) stepPlayer(p, inp({ my: 1 }), DT, w, all);
  const run = Math.hypot(p.x - x0, p.z - z0);
  const q = ms(h, spot.x, spot.z); for (let i = 0; i < 30; i++) stepPlayer(q, inp({ my: 1, sneak: true }), DT, w, all);
  const sn = Math.hypot(q.x - x0, q.z - z0);
  log(`kills=${k} h=${f(h, 4)}m r=${f(playerRadius(h), 4)} run=${f(run)} m/s (formula ${f(playerSpeed(h))}) = ${f(run / h, 2)} body-heights/s  sneak=${f(sn)} ratio=${f(sn / run, 3)}`);
}
log('\n=== A2. inertia: displacement per tick for [tick1 with input, tick2 with input, tick3 no input, tick4 no input] at h=1.7');
{
  const p = ms(1.7, spot.x, spot.z); const d: number[] = []; let px = p.x, pz = p.z;
  for (const my of [1, 1, 0, 0]) { stepPlayer(p, inp({ my }), DT, w, all); d.push(f(Math.hypot(p.x - px, p.z - pz) / DT)); px = p.x; pz = p.z; }
  log('speeds m/s per tick:', d, ' -> instant start/stop means NO acceleration / inertia state. MoveState keys:', Object.keys(p).join(','));
  // instant 180 reversal
  const q = ms(1.7, spot.x, spot.z); stepPlayer(q, inp({ my: 1 }), DT, w, all); const a = q.z; stepPlayer(q, inp({ my: -1 }), DT, w, all); log('instant reversal: dz tick1', f(a - spot.z, 4), 'dz tick2', f(q.z - a, 4));
}
log('\n=== A3. diagonal + strafe + backward speed at h=1.7');
for (const [mx, my] of [[1, 1], [1, 0], [0, -1], [0.5, 0], [5, 5]]) { const p = ms(1.7, spot.x, spot.z); for (let i = 0; i < 30; i++) stepPlayer(p, inp({ mx, my }), DT, w, all); log(`mx=${mx} my=${my} -> ${f(Math.hypot(p.x - spot.x, p.z - spot.z))} m/s`); }

// ---------------------------------------------------------------- B. collision
log('\n=== B1. wall: walk straight into a solid building for 3 s at several sizes');
{
  const b = w.buildings.find((x) => !x.doorEdges && x.area > 200 && x.h > 30 && Math.hypot(x.cx, x.cz) < 500)!; const e = w.edge(b, 0);
  for (const h of [0.1524, 0.6096, 1.7, 4.8768, 19.5]) {
    const r = playerRadius(h); const p = ms(h, e.ax + e.tx * e.len / 2 + e.nx * (r + 2), e.az + e.tz * e.len / 2 + e.nz * (r + 2));
    const yaw = Math.atan2(e.nx, e.nz); let inside = false; let minD = 1e9; const tmp = { e: 0, x: 0, z: 0, s: 0 };
    for (let i = 0; i < 90; i++) { stepPlayer(p, inp({ my: 1, yaw }), DT, w, none); if (w.pointInBuilding(b, p.x, p.z)) inside = true; minD = Math.min(minD, w.closestOnOutline(b, p.x, p.z, tmp)); }
    log(`h=${h} r=${f(r)} building#${b.id} h=${b.h}: everInside=${inside} minDistToOutline=${f(minD, 4)} (>= r expected) finalMoving=${f(p.moving, 3)}`);
  }
}
log('\n=== B2. parked car: walk into the side of a parked car');
{
  // choose a parked car with free space on its side
  let car = w.cars[0]; let found = false;
  for (const c of w.cars) { const sx = c.x - c.uz * 4, sz = c.z + c.ux * 4; const q = { x: sx, z: sz }; if (!w.collideCircle(q, 1.6, 6) && !w.buildingAt(sx, sz)) { car = c; found = true; break; } }
  log('car', found, f(car.x), f(car.z), 'box hu,hv,h,clear', car.hu, car.hv, car.h, car.clear);
  for (const h of [0.1524, 0.19, 0.3048, 1.7, 4.8768, 5.01, 9.7536]) {
    const r = playerRadius(h); const sx = car.x - car.uz * (car.hv + r + 1.5), sz = car.z + car.ux * (car.hv + r + 1.5);
    const p = ms(h, sx, sz); const yaw = Math.atan2(-(car.x - sx), -(car.z - sz));
    let minLv = 1e9;
    for (let i = 0; i < 240; i++) { stepPlayer(p, inp({ my: 1, yaw }), DT, w, none); const dx = p.x - car.x, dz = p.z - car.z; const lv = Math.abs(-dx * car.uz + dz * car.ux), lu = Math.abs(dx * car.ux + dz * car.uz); if (lu < car.hu) minLv = Math.min(minLv, lv); }
    log(`h=${h}: closest lateral distance of centre to car axis=${f(minLv, 3)} (car half-width ${car.hv}; blocked if >= ${f(car.hv + r, 3)}) -> ${minLv >= car.hv + r - 1e-3 ? 'BLOCKED' : 'PASSED THROUGH/UNDER'}`);
  }
}
log('\n=== B3. tree trunk');
{
  let tr = w.trees[0];
  for (const t of w.trees) { const q = { x: t.x + 3, z: t.z }; if (!w.collideCircle(q, 1.5, 9) && !w.buildingAt(q.x, q.z)) { tr = t; break; } }
  for (const h of [0.1524, 1.7, 8, 8.01, 19.5]) {
    const r = playerRadius(h); const p = ms(h, tr.x + r + 3, tr.z); const yaw = Math.atan2(1, 0); let minD = 1e9; // face -x
    for (let i = 0; i < 240; i++) { stepPlayer(p, inp({ my: 1, yaw }), DT, w, all); minD = Math.min(minD, Math.hypot(p.x - tr.x, p.z - tr.z)); }
    log(`h=${h}: min centre distance to trunk=${f(minD, 3)} (blocked if >= ${f(r + 0.3, 3)}) -> ${minD >= r + 0.3 - 1e-3 ? 'BLOCKED/DEFLECTED' : 'PASSED THROUGH'}`);
  }
}
log('\n=== B4. furniture inside an enterable restaurant');
{
  const b = w.buildings.find((x) => x.doorEdges && x.cat === 'restaurant' && w.getInterior(x).boxes.some((q) => q.kind === 'table') && w.getInterior(x).boxes.some((q) => q.kind === 'counter'))!; const it = w.getInterior(b);
  const kinds: Record<string, number> = {}; for (const q of it.boxes) kinds[q.kind] = (kinds[q.kind] ?? 0) + 1; log('building', b.id, b.name, 'boxes', JSON.stringify(kinds));
  for (const kind of ['table', 'counter', 'chair']) {
    const bx = it.boxes.find((q) => q.kind === kind)!;
    for (const h of [0.1524, 0.6096, 1.2192]) {
      const r = playerRadius(h); const p = ms(h, bx.x - bx.uz * (bx.hv + r + 0.25), bx.z + bx.ux * (bx.hv + r + 0.25)); const yaw = Math.atan2(-(bx.x - p.x), -(bx.z - p.z)); let minD = 1e9;
      for (let i = 0; i < 90; i++) { stepPlayer(p, inp({ my: 1, yaw }), DT, w, none); minD = Math.min(minD, Math.hypot(p.x - bx.x, p.z - bx.z)); }
      log(`${kind} (h=${bx.h}, clear=${bx.clear}) vs player h=${h}: min centre dist=${f(minD, 3)} -> ${minD < Math.min(bx.hu, bx.hv) ? 'WALKED UNDER/THROUGH' : 'BLOCKED'}`);
    }
  }
}
log('\n=== B5. player vs player and player vs taxi (dynamic bodies)');
{
  const { m, ps: [a, b], spot: s } = arena(2); for (const bl of w.buildings) m.destroyedSet.add(bl.id);
  a.h = b.h = 1.2192; a.x = s.x; a.z = s.z; b.x = s.x + 2; b.z = s.z; const yaw = Math.atan2(-1, 0); // +x
  const bx0 = b.x; let minD = 1e9;
  for (let i = 0; i < 60; i++) { m.queueInput(a.id, inp({ seq: i + 1, my: 1, yaw })); m.tick(); minD = Math.min(minD, Math.hypot(a.x - b.x, a.z - b.z)); }
  log(`A (h=1.22, r=${f(playerRadius(1.2192))}) walked through B: min centre distance=${f(minD, 3)}; B displaced by ${f(b.x - bx0, 4)}; A ended at dx=${f(a.x - s.x)} (B was at +2)`);
  // taxi: park vehicle 0 in the way
  const v = m.vehicles[0]; v.x = s.x + 2; v.z = s.z + 5; v.yaw = 0; v.speed = 0; a.x = s.x; a.z = s.z + 5; const vx0 = v.x; let minT = 1e9;
  for (let i = 0; i < 90; i++) { m.queueInput(a.id, inp({ seq: 100 + i, my: 1, yaw })); m.tick(); minT = Math.min(minT, Math.hypot(a.x - v.x, a.z - v.z)); }
  log(`A walked at an empty taxi: min centre distance to taxi centre=${f(minT, 3)} (taxi half-width 0.95) taxi moved ${f(v.x - vx0, 4)} -> ${minT < 0.5 ? 'NO COLLISION with taxis' : 'blocked'}`);
}

// ---------------------------------------------------------------- C. impacts
log('\n=== C1. running into a wall at full speed: any stun / damage / event?');
{
  const { m, ps: [a], events } = arena(2); const b = w.buildings.find((x) => !x.doorEdges && x.area > 200 && x.h > 30 && Math.hypot(x.cx, x.cz) < 500)!; const e = w.edge(b, 0);
  a.h = 1.2192; const r = playerRadius(a.h); a.x = e.ax + e.tx * e.len / 2 + e.nx * (r + 3); a.z = e.az + e.tz * e.len / 2 + e.nz * (r + 3); const yaw = Math.atan2(e.nx, e.nz);
  const hp0 = a.hp; events.length = 0;
  for (let i = 0; i < 60; i++) { m.queueInput(a.id, inp({ seq: i + 1, my: 1, yaw })); m.tick(); }
  const afterHit = { x: a.x, z: a.z };
  // can the player move away immediately on the very next tick?
  m.queueInput(a.id, inp({ seq: 999, my: -1, yaw })); m.tick();
  log(`hp ${hp0} -> ${a.hp}; events during impact: ${JSON.stringify(events.map((x) => x.k))}; moved away next tick by ${f(Math.hypot(a.x - afterHit.x, a.z - afterHit.z), 4)} m (full speed/tick = ${f(playerSpeed(a.h) * DT, 4)})`);
  log('Player state keys:', Object.keys(a).join(','));
}
log('\n=== C2. taxi strike: victim displacement, damage, lethality');
{
  for (const sp of [2.9, 3.1, 8, 16, 17, 30, 53.64]) {
    const { m, ps: [a, b], events, spot: s } = arena(2); for (const bl of w.buildings) m.destroyedSet.add(bl.id);
    const v = m.vehicles[0]; m.action(a.id, 'enter'); // a re-enters? place vehicle first
    v.x = s.x - 6; v.z = s.z + 20; v.yaw = Math.atan2(-1, 0); v.speed = sp; v.driver = a.id; a.vehicle = v.id; a.x = v.x; a.z = v.z;
    b.x = s.x + 0; b.z = s.z + 20; b.h = 1.2192; b.maxHp = b.hp = 100; const bx0 = b.x, bz0 = b.z; events.length = 0;
    const thr = Math.pow(sp / CONFIG.vehicle.maxSpeed, 1 / 1.6);
    for (let i = 0; i < 45; i++) { m.queueInput(a.id, inp({ seq: i + 1, throttle: thr, yaw: v.yaw })); m.tick(); }
    const dm = events.filter((x) => x.k === 'dmg' && x.i === b.id).map((x) => (x as { a: number }).a);
    log(`taxi ${sp} m/s (${f(sp * 2.237, 0)} mph) vs standing 100hp player: dmg events=${JSON.stringify(dm)} alive=${b.alive} victim displaced=${f(Math.hypot(b.x - bx0, b.z - bz0), 4)} m; taxi passed through victim (taxi x now ${f(v.x - bx0, 1)} m past)`);
  }
  // giant immunity + repeated hits
  const { m, ps: [a, b], events, spot: s } = arena(2); for (const bl of w.buildings) m.destroyedSet.add(bl.id);
  const v = m.vehicles[0]; v.x = s.x - 6; v.z = s.z + 20; v.yaw = Math.atan2(-1, 0); v.speed = 30; v.driver = a.id; a.vehicle = v.id;
  b.x = s.x; b.z = s.z + 20; b.h = 3.01; b.hp = b.maxHp = 100; events.length = 0;
  for (let i = 0; i < 30; i++) { m.queueInput(a.id, inp({ seq: i + 1, throttle: 0.7, yaw: v.yaw })); m.tick(); }
  log(`taxi 30 m/s vs h=3.01 player: dmg=${JSON.stringify(events.filter((x) => x.k === 'dmg'))} (h>3 are immune), taxi slowed? speed=${f(v.speed)}`);
}
log('\n=== C3. stomp: damage amount and victim displacement');
{
  for (const k of [3, 6]) {
    const { m, ps: [a, b], events, spot: s } = arena(2); for (const bl of w.buildings) m.destroyedSet.add(bl.id);
    a.kills = k; a.h = heightForKills(k); a.maxHp = a.hp = 100 * 2 ** k; b.x = a.x + playerRadius(a.h) * 0.5; b.z = a.z; b.hp = b.maxHp = 1e9; const bx0 = b.x; const yaw = Math.atan2(-1, 0);
    events.length = 0; for (let i = 0; i < 16; i++) { m.queueInput(a.id, inp({ seq: i + 1, my: 0.3, yaw })); m.tick(); }
    const dm = events.filter((x) => x.k === 'dmg').map((x) => (x as { a: number }).a);
    log(`giant kills=${k} h=${f(a.h)} stomping h=0.1524: dmg events over 0.53 s=${JSON.stringify(dm)} (CONFIG.stomp.damage=${CONFIG.stomp.damage}; attackScale=${m.attackScale(a)}), victim displaced ${f(b.x - bx0, 4)} m`);
    // standing still giant
    const t = arena(2); for (const bl of w.buildings) t.m.destroyedSet.add(bl.id); const [c, d] = t.ps; c.kills = k; c.h = heightForKills(k); d.x = c.x; d.z = c.z; t.events.length = 0;
    for (let i = 0; i < 60; i++) { t.m.queueInput(d.id, inp({ seq: i + 1, my: 1, yaw })); t.m.tick(); }
    log(`  stationary giant, tiny player walks under/through it for 2 s: dmg events=${t.events.filter((x) => x.k === 'dmg').length} (stomp requires giant moving>0.2)`);
  }
}
