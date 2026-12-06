// Skeptic repros through the real Match (server authority path). Run: cd /home/user/boise_shoothouss && npx tsx /tmp/claude-0/s/403591834359/scratchpad/audit/verify-characters/fuzz2.ts
import { readFileSync } from 'node:fs';
import {
  World, MapData, LobbyPlayer, GameEvent, emptyInput, CONFIG, stepPlayer, MoveState, DT, playerSpeed, playerRadius, heightForKills, InputCmd, mulberry32, F,
} from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match, Player } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';

const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const inp = (o: Partial<InputCmd>): InputCmd => ({ ...emptyInput(1), ...o });
const log = (...a: unknown[]) => console.log(...a);
const f = (v: number, d = 3) => +v.toFixed(d);
const tmp = { e: 0, x: 0, z: 0, s: 0 };
const aim = (a: Player, b: Player) => { const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz); return [dx / d, dy / d, dz / d]; };
const where = (x: number, z: number, h: number) => { const bs = w.buildings.filter((b) => w.pointInBuilding(b, x, z)); return bs.length ? bs.map((b) => `inside b#${b.id}(${w.isEnterable(b, h) ? 'enterable for this height' : 'SOLID for this height'})`).join('+') : 'outdoors'; };
const idle = (m: Match, p: Player, o: Partial<InputCmd> = {}) => m.queueInput(p.id, inp({ seq: p.lastSeq + 1, yaw: p.yaw, ...o }));

log(`enterable buildings: ${w.buildings.filter((b) => b.doorEdges).length} of ${w.buildings.length}; within 450 m of the centre: ${w.buildings.filter((b) => b.doorEdges && Math.hypot(b.cx, b.cz) < 450).length} of ${w.buildings.filter((b) => Math.hypot(b.cx, b.cz) < 450).length}`);

// ------------------------------------------------------------ R1 the 4th kill indoors, real kill path
log('\n=== R1. real kill path: A has 3 kills (1.22 m) and stands at an interior pickup spot; B stands 1.5 m away in the same room; A shoots B with the pistol until B dies -> A becomes 2.44 m. Zero movement input throughout.');
{
  let n = 0, thrown = 0, endSolid = 0, sum = 0, max = 0; const ex: string[] = [];
  for (const b of w.buildings) {
    if (!b.doorEdges || Math.hypot(b.cx, b.cz) > 450) continue; const it = w.getInterior(b); if (it.spots.length < 2) continue;
    const m = new Match(w, roster(2), { seed: 3 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
    const [A, B] = [...m.players.values()]; m.action(A.id, 'exit'); m.action(B.id, 'exit'); m.debug(A.id, 'grow', 3, 0);
    A.x = it.spots[0][0]; A.z = it.spots[0][1]; B.x = it.spots[1][0]; B.z = it.spots[1][1]; A.protectedUntil = B.protectedUntil = 0;
    for (let i = 0; i < 5; i++) { idle(m, A); idle(m, B); m.tick(); }
    if (!w.pointInBuilding(b, A.x, A.z) || !w.pointInBuilding(b, B.x, B.z)) continue;
    if (!w.lineOfSight(A.x, A.h * 0.62, A.z, B.x, B.h * 0.5, B.z)) continue;
    const sx = A.x, sz = A.z; let killed = false;
    for (let i = 0; i < 400 && !killed; i++) { A.ammo.pistol.mag = 8; A.reloadUntil = 0; B.protectedUntil = 0; m.fire(A.id, aim(A, B)); idle(m, A); m.tick(); killed = !B.alive; }
    if (!killed || A.kills !== 4) continue; n++;
    const kx = A.x, kz = A.z; // position on the tick of the kill
    for (let i = 0; i < 30; i++) { idle(m, A); m.tick(); }
    const d = Math.hypot(A.x - sx, A.z - sz); sum += d; if (d > max) max = d; const out = !w.pointInBuilding(b, A.x, A.z); if (out) thrown++;
    const ws = where(A.x, A.z, A.h); if (ws.includes('SOLID')) endSolid++;
    if (ex.length < 6 && (d > 6 || ws.includes('SOLID'))) ex.push(`b#${b.id} ${b.cat} "${b.name ?? ''}": A at (${f(sx, 2)},${f(sz, 2)}) h 1.22 -> kill -> h ${f(A.h, 2)}; 1 s later at (${f(A.x, 2)},${f(A.z, 2)}) = ${f(d, 2)} m away with zero input, now ${ws} (pos on kill tick (${f(kx, 2)},${f(kz, 2)}))`);
  }
  log(`rooms tested ${n}: A left the room through a wall in ${thrown}; mean displacement ${f(sum / n, 2)} m, max ${f(max, 2)} m; A rests with its centre inside a building that is solid for its new height in ${endSolid}`);
  for (const s of ex) log('    ', s);
}

// ------------------------------------------------------------ R2 cover snap through an interior wall at spawn size
log('\n=== R2. cover button from inside a room at six inches (spawn size), real Match path. Search: interior positions within reach of a NEIGHBOURING building wall.');
{
  const h = heightForKills(0), r = playerRadius(h), reach = Math.max(0.5, h * 1.6) + r; const rng = mulberry32(4242);
  let tried = 0, escaped = 0; const ex: string[] = [];
  const m = new Match(w, roster(2), { seed: 3 }); const [A] = [...m.players.values()]; m.action(A.id, 'exit'); A.protectedUntil = 0;
  for (const b of w.buildings) {
    if (!b.doorEdges || Math.hypot(b.cx, b.cz) > 600) continue;
    for (let e = 0; e < b.n; e++) {
      const ed = w.edge(b, e); if (ed.len < 1) continue;
      for (let k = 0; k < 6; k++) {
        const s = ed.len * rng(); const x = ed.ax + ed.tx * s - ed.nx * (0.1 + r + 0.02), z = ed.az + ed.tz * s - ed.nz * (0.1 + r + 0.02); // just inside the wall
        if (!w.pointInBuilding(b, x, z)) continue; const chk = { x, z }; if (w.collideCircle(chk, r, h, {})) continue;
        const near = w.nearestWall(x, z, reach, h); if (!near || near.b === b.id) continue;
        tried++; A.x = x; A.z = z; A.cover = null; A.yaw = 0;
        idle(m, A, { cover: true }); m.tick();
        if (A.cover && !w.pointInBuilding(b, A.x, A.z)) { escaped++; if (ex.length < 5) ex.push(`inside b#${b.id} ${b.cat} at (${f(x, 3)},${f(z, 3)}) -> one tick with cover -> (${f(A.x, 3)},${f(A.z, 3)}) ${where(A.x, A.z, h)}, in cover on b#${A.cover.b}; moved ${f(Math.hypot(A.x - x, A.z - z), 3)} m; wall of b#${b.id} is ${f(w.closestOnOutline(b, x, z, tmp), 3)} m away, nearest door of b#${b.id} is ${f(Math.min(...w.getInterior(b).doors.map((d) => Math.hypot(d.x - x, d.z - z))), 1)} m away`); }
      }
    }
  }
  log(`positions hugging the inside of an exterior wall with a neighbour wall in reach: ${tried}; left the building through the wall: ${escaped}`);
  for (const s of ex) log('    ', s);
}

// ------------------------------------------------------------ R3 peek by size and building type
log('\n=== R3. corner peek at each size on SOLID vs ENTERABLE buildings (real Match path): take cover near a corner, slide past the end for 2 s, is peek ever non-zero?');
for (const k of [0, 1, 2, 3]) {
  const h = heightForKills(k), r = playerRadius(h); const rng = mulberry32(31 + k);
  for (const kind of ['solid', 'enterable'] as const) {
    let tried = 0, cover = 0, peeked = 0, exposed = 0;
    const cands = w.buildings.filter((b) => Math.hypot(b.cx, b.cz) < 450 && b.area > 60 && b.h >= h && (kind === 'enterable' ? !!b.doorEdges : !b.doorEdges));
    const m = new Match(w, roster(2), { seed: 3 }); const [A] = [...m.players.values()]; m.action(A.id, 'exit'); m.debug(A.id, 'grow', k, 0); A.protectedUntil = 0;
    for (let t = 0; t < 3000 && tried < 300; t++) {
      const b = cands[Math.floor(rng() * cands.length)]; const ei = Math.floor(rng() * b.n); const e = w.edge(b, ei); if (e.len < Math.max(1.5, r * 4)) continue;
      // convex corner at the start of this edge with open ground beyond it?
      const beyond = { x: e.ax - e.tx * r * 3 + e.nx * (r + 0.05), z: e.az - e.tz * r * 3 + e.nz * (r + 0.05) }; const c2 = { ...beyond }; if (w.buildingAt(beyond.x, beyond.z) || w.collideCircle(c2, r, h, {})) continue;
      const s0 = Math.min(e.len * 0.5, r * 3 + 0.3); const x = e.ax + e.tx * s0 + e.nx * (r + 0.05), z = e.az + e.tz * s0 + e.nz * (r + 0.05); const c3 = { x, z }; if (w.buildingAt(x, z)) continue; w.collideCircle(c3, r, h, {}); if (Math.hypot(c3.x - x, c3.z - z) > r) continue;
      tried++; A.x = c3.x; A.z = c3.z; A.cover = null; A.peek = 0;
      idle(m, A, { cover: true }); m.tick(); if (!A.cover || A.cover.b !== b.id) continue; cover++;
      const yaw = Math.atan2(e.tx, e.tz); // forward = -tangent (toward the edge start)
      let pk = false; for (let i = 0; i < 60; i++) { idle(m, A, { cover: true, my: 1, yaw }); m.tick(); if (!A.cover) break; if (A.peek) pk = true; }
      if (pk) { peeked++; if ((m.snapshot().p[0].f & F.peek) !== 0) exposed++; }
    }
    log(`kills=${k} h=${f(h, 2)} r=${f(r, 3)} ${kind} buildings: corners tried ${tried}, took cover ${cover}, reached peek ${peeked} (${cover ? f(100 * peeked / cover, 0) : 0}%), F.peek in snapshot ${exposed}`);
  }
}

// ------------------------------------------------------------ R4 cover as a dash
log('\n=== R4. cover as a dash (real Match path): distance covered by ONE tick of "cover" at each size from the far end of the snap range, vs one tick of running. Then: is the snapped body overlapping a parked car / tree?');
for (const k of [0, 3, 4, 6, 8]) {
  const h = heightForKills(k), r = playerRadius(h), reach = Math.max(0.5, h * 1.6) + r; const rng = mulberry32(77 + k);
  const m = new Match(w, roster(2), { seed: 3 }); const [A] = [...m.players.values()]; m.action(A.id, 'exit'); m.debug(A.id, 'grow', k, 0); A.protectedUntil = 0;
  let n = 0, max = 0, sum = 0, inCar = 0, inTree = 0, carBetween = 0;
  const cands = w.buildings.filter((b) => Math.hypot(b.cx, b.cz) < 450 && b.area > 60 && b.h >= h);
  for (let t = 0; t < 4000 && n < 400; t++) {
    const b = cands[Math.floor(rng() * cands.length)]; const ei = Math.floor(rng() * b.n); const e = w.edge(b, ei); if (e.len < r * 2 + 1) continue;
    const s = e.len * (0.2 + 0.6 * rng()); const off = reach * (0.7 + 0.28 * rng()); const x = e.ax + e.tx * s + e.nx * off, z = e.az + e.tz * s + e.nz * off;
    if (w.buildingAt(x, z)) continue; const c = { x, z }; if (w.collideCircle(c, r, h, {})) continue;
    A.x = x; A.z = z; A.cover = null; idle(m, A, { cover: true }); m.tick(); if (!A.cover) continue; n++;
    const d = Math.hypot(A.x - x, A.z - z); sum += d; if (d > max) max = d;
    for (const car of w.cars) { if (Math.abs(car.x - A.x) > 4 || Math.abs(car.z - A.z) > 4) continue; const dx = A.x - car.x, dz = A.z - car.z; const lu = dx * car.ux + dz * car.uz, lv = -dx * car.uz + dz * car.ux; if (h > car.clear && h <= 5 && h >= 0.19 && Math.abs(lu) < car.hu + r * 0.5 && Math.abs(lv) < car.hv + r * 0.5) { inCar++; break; } }
    for (const tr of w.trees) if (h <= 8 && Math.hypot(tr.x - A.x, tr.z - A.z) < 0.3 + r * 0.5) { inTree++; break; }
  }
  log(`kills=${k} h=${f(h, 2)}: ${n} snaps; mean ${f(sum / n, 2)} m, max ${f(max, 2)} m in one tick (running covers ${f(playerSpeed(h) * DT, 3)} m per tick -> max snap = ${f(max / playerSpeed(h), 2)} s of running); resting more than half a radius inside a parked car: ${inCar}; inside a tree trunk: ${inTree}`);
}
