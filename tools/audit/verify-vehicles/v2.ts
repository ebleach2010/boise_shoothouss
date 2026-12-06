// Skeptic checks part 2: exit/enter through walls reached by real driving inputs; misc.
import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, emptyInput, fwdX, fwdZ, playerRadius, heightForKills, maxHealthForKills } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';

const map = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData;
const world = new World(map);
const roster = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const BUMP = [-1.45, 0, 1.45];
const taxiCollides = (x: number, z: number, yaw: number) => { for (const o of BUMP) { const p = { x: x + fwdX(yaw) * o, z: z + fwdZ(yaw) * o }; if (world.collideCircle(p, 0.95, 1.5, { vehicle: true })) return true; } return false; };
const tmp = { e: 0, x: 0, z: 0, s: 0 };

console.log('=== A. drive up alongside an enterable building with real inputs, stop, press exit ===');
{
  let tried = 0, clipped = 0; const ex: string[] = [];
  for (const b of world.buildings) {
    if (!b.doorEdges || Math.hypot(b.cx, b.cz) > 900) continue;
    for (let e = 0; e < b.n && tried < 60; e++) {
      if (b.doorEdges.includes(e)) continue; const ed = world.edge(b, e); if (ed.len < 22) continue;
      // travel along +t or -t so that the wall is on the driver's (left) side: left = -right = -(cos yaw, -sin yaw)
      for (const dir of [1, -1]) {
        const tx = ed.tx * dir, tz = ed.tz * dir; const yaw0 = Math.atan2(-tx, -tz);
        const lx = -Math.cos(yaw0), lz = Math.sin(yaw0); if (lx * ed.nx + lz * ed.nz > -0.9) continue; // left must point into the wall
        // start 3 m off the wall near the beginning of the edge, lane must be clear for the run
        const s0 = dir > 0 ? 3 : ed.len - 3; const x0 = ed.ax + ed.tx * s0 + ed.nx * 3, z0 = ed.az + ed.tz * s0 + ed.nz * 3;
        let clear = true; for (let d = 0; d <= 16 && clear; d += 1) if (taxiCollides(x0 + tx * d, z0 + tz * d, yaw0)) clear = false; if (!clear) continue;
        tried++;
        const m = new Match(world, roster(2), { seed: 7 }); const p = m.players.get(0)!; const v = m.vehicles[p.vehicle];
        v.x = x0; v.z = z0; v.yaw = yaw0; v.speed = 0; p.x = x0; p.z = z0; let seq = 1;
        // steer gently LEFT (towards the wall) at low throttle, then straighten and brake: plain driving inputs through the normal queue
        for (let i = 0; i < 45; i++) { m.queueInput(0, { ...emptyInput(seq++), throttle: 0.2, steer: -0.35 }); m.tick(); }
        for (let i = 0; i < 30; i++) { m.queueInput(0, { ...emptyInput(seq++), throttle: 0.15, steer: 0.5 }); m.tick(); }
        for (let i = 0; i < 30; i++) { m.queueInput(0, { ...emptyInput(seq++), brake: true }); m.tick(); }
        const carOutside = !world.buildingAt(v.x, v.z); const dWall = world.closestOnOutline(b, v.x, v.z, tmp);
        m.action(0, 'exit'); const inside = world.pointInBuilding(b, p.x, p.z); const depth = world.closestOnOutline(b, p.x, p.z, tmp);
        if (inside) { clipped++; if (ex.length < 3) { const px = p.x, pz = p.z; m.action(0, 'enter'); const back = p.vehicle; ex.push(`building #${b.id} '${b.name ?? b.cat}' (${b.cat}) edge ${e}: taxi stopped at (${v.x.toFixed(2)},${v.z.toFixed(2)}), outside=${carOutside}, centre ${dWall.toFixed(2)} m from the wall, speed ${v.speed.toFixed(2)}; after E the player is at (${px.toFixed(2)},${pz.toFixed(2)}) = ${depth.toFixed(2)} m INSIDE the building; E again from inside -> vehicle=${back} (back through the wall)`); } }
      }
    }
  }
  console.log(`approaches driven: ${tried}; exits that put the player inside the building through a solid wall: ${clipped}`); ex.forEach((e) => console.log('  ' + e));
}

console.log('\n=== B. how close must the wall be? (enterable building, wall on driver side) ===');
{
  const b = world.buildings.find((x) => x.doorEdges && Math.hypot(x.cx, x.cz) < 900 && (() => { for (let e = 0; e < x.n; e++) if (!x.doorEdges!.includes(e) && world.edge(x, e).len > 14) return true; return false; })())!;
  let e = 0; for (; e < b.n; e++) if (!b.doorEdges!.includes(e) && world.edge(b, e).len > 14) break; const ed = world.edge(b, e);
  for (const yaw of [Math.atan2(-ed.tx, -ed.tz), Math.atan2(ed.tx, ed.tz)]) {
    const lx = -Math.cos(yaw), lz = Math.sin(yaw); if (lx * ed.nx + lz * ed.nz > -0.9) continue;
    const res: string[] = [];
    for (const d of [0.96, 1.05, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5]) {
      const x = ed.ax + ed.tx * ed.len / 2 + ed.nx * d, z = ed.az + ed.tz * ed.len / 2 + ed.nz * d; if (taxiCollides(x, z, yaw)) { res.push(`${d}: n/a`); continue; }
      const m = new Match(world, roster(2), { seed: 7 }); const p = m.players.get(0)!; const v = m.vehicles[p.vehicle]; v.x = x; v.z = z; v.yaw = yaw; p.x = x; p.z = z; m.action(0, 'exit');
      res.push(`${d} m -> ${world.pointInBuilding(b, p.x, p.z) ? 'INSIDE' : 'outside'}`);
    }
    console.log(`building #${b.id} edge ${e}; taxi centre distance from wall -> where the exiting six-inch player lands: ${res.join(' | ')}  (taxi body half-width 0.95 m, so its flank is 0.01..0.3 m from the wall)`);
  }
}

console.log('\n=== C. enter through a wall: player inside an enterable building, empty taxi parked outside ===');
{
  const m = new Match(world, roster(2), { seed: 7 }); const p = m.players.get(0)!; const v = m.vehicles[p.vehicle];
  const b = world.buildings.find((x) => x.doorEdges && Math.hypot(x.cx, x.cz) < 900 && (() => { for (let e = 0; e < x.n; e++) if (!x.doorEdges!.includes(e) && world.edge(x, e).len > 14) return true; return false; })())!;
  let e = 0; for (; e < b.n; e++) if (!b.doorEdges!.includes(e) && world.edge(b, e).len > 14) break; const ed = world.edge(b, e);
  const yaw = Math.atan2(-ed.tx, -ed.tz); const cx = ed.ax + ed.tx * ed.len / 2, cz = ed.az + ed.tz * ed.len / 2;
  m.action(0, 'exit'); v.x = cx + ed.nx * 1.0; v.z = cz + ed.nz * 1.0; v.yaw = yaw; v.speed = 0;
  p.x = cx - ed.nx * 1.4; p.z = cz - ed.nz * 1.4; // 1.4 m inside the wall
  const inside = world.pointInBuilding(b, p.x, p.z); const los = world.lineOfSight(p.x, 0.09, p.z, v.x, 0.5, v.z);
  m.action(0, 'enter');
  console.log(`player ${inside ? 'inside' : 'outside'} building #${b.id}, 1.4 m behind a solid wall segment; line of sight to the taxi=${los}; 'enter' -> vehicle=${p.vehicle} (reach ${CONFIG.vehicle.enterReach} m + radius, no wall test at match.ts:140-146)`);
}

console.log('\n=== D. respawn: is there a taxi for a respawned player? ===');
{
  const m = new Match(world, roster(2), { seed: 7 }); const ev: any[] = []; m.onEvent = (e) => ev.push(e);
  const a = m.players.get(0)!, b = m.players.get(1)!; const vb = m.vehicles[b.vehicle];
  b.protectedUntil = 0; (m as any).kill(b, a, 0); for (let i = 0; i < 100; i++) m.tick();
  let nearest = 1e9; for (const v of m.vehicles) if (v.driver < 0) nearest = Math.min(nearest, Math.hypot(v.x - b.x, v.z - b.z));
  console.log(`victim killed in its taxi: respawned alive=${b.alive} vehicle=${b.vehicle} (on foot); nearest empty taxi is ${nearest.toFixed(0)} m away; old taxi driver=${vb.driver}; vehicles total=${m.vehicles.length} for ${m.players.size} players`);
}

console.log('\n=== E. a 1.22 m (3-kill) driver: still fits; seat geometry numbers from Taxi.ts ===');
{
  const seatTop = 0.9 + 0.2; const roof = 1.52 + 0.035;
  for (const k of [0, 1, 2, 3]) { const h = heightForKills(k); console.log(`kills=${k} h=${h.toFixed(4)} m fits=${h <= CONFIG.vehicle.maxDriverHeight} head top at y=${(seatTop + h).toFixed(2)} m vs roof ${roof.toFixed(3)} m -> ${seatTop + h > roof ? 'pokes ' + (seatTop + h - roof).toFixed(2) + ' m THROUGH the roof (if the model stands on the seat at full height)' : 'under the roof'}`); }
  void maxHealthForKills; void playerRadius;
}
