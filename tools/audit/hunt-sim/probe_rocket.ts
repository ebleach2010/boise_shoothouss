// Rockets and grenades against walls.
import { arena, mk, setKills, world, CONFIG, WEAPONS, playerRadius, DT, emptyInput, heightForKills, GameEvent } from './common.ts';
const w = world();
// find a long straight wall of a SOLID (non-enterable) building with open ground in front of it
function findWall(minLen: number, minH: number, clear: number, wantThin = false) {
  for (const b of w.buildings) {
    if (b.doorEdges || b.h < minH || Math.hypot(b.cx, b.cz) > 900) continue;
    for (let e = 0; e < b.n; e++) {
      const ed = w.edge(b, e); if (ed.len < minLen) continue;
      const mx = ed.ax + ed.tx * ed.len / 2, mz = ed.az + ed.tz * ed.len / 2; let ok = true;
      for (let d = 0.5; d <= clear && ok; d += 0.5) for (const s of [-3, 0, 3]) { const q = { x: mx + ed.nx * d + ed.tx * s, z: mz + ed.nz * d + ed.tz * s }; const q0 = { ...q }; if (w.buildingAt(q.x, q.z) || w.collideCircle(q, 0.3, 1.2, {})) ok = false; void q0; }
      if (!ok) continue;
      // thickness of the building behind the wall midpoint, and whether the far side is open
      let thick = 0; for (let d = 0.2; d < 200; d += 0.2) { if (!w.pointInBuilding(b, mx - ed.nx * d, mz - ed.nz * d)) { thick = d; break; } }
      const far = { x: mx - ed.nx * (thick + 3), z: mz - ed.nz * (thick + 3) }; const farOpen = !w.buildingAt(far.x, far.z);
      if (wantThin && (!farOpen || thick > 25)) continue;
      return { b, e, ed, mx, mz, thick, farOpen };
    }
  }
  throw new Error('no wall');
}
const W = findWall(10, 6, 14, true);
console.log(`wall: building ${W.b.id} (h=${W.b.h}, solid) edge ${W.e} len=${W.ed.len.toFixed(1)} thickness behind=${W.thick.toFixed(1)} m farSideOpen=${W.farOpen}`);

function setup(k: number) {
  const a = arena(2); const [A, B] = a.ps; setKills(A, k); setKills(B, k); A.protectedUntil = 0; B.protectedUntil = 0;
  for (const p of a.ps) { p.owned.add('rocket'); p.ammo.rocket = { mag: 1, reserve: 3 }; p.weapon = 'rocket'; p.grenades = 4; }
  return a;
}
// --- 1. rocket fired at a wall 10 m away, victim standing 2 m to the side of the impact point, in the open, in front of the wall
{
  const { m, ps, events } = setup(3); const [A, B] = ps; const r = playerRadius(A.h);
  A.x = W.mx + W.ed.nx * 10; A.z = W.mz + W.ed.nz * 10; B.x = W.mx + W.ed.nx * (r + 0.3) + W.ed.tx * 2; B.z = W.mz + W.ed.nz * (r + 0.3) + W.ed.tz * 2;
  const hp0 = B.hp; m.fire(A.id, [-W.ed.nx, 0, -W.ed.nz]); for (let i = 0; i < 60; i++) m.tick();
  const boom = events.find((e) => e.k === 'boom') as Extract<GameEvent, { k: 'boom' }>;
  const dist = Math.hypot(boom.x - B.x, boom.z - B.z);
  console.log(`1. rocket -> wall 10 m away. boom at (${boom.x},${boom.y},${boom.z}) r=${boom.r}; victim ${dist.toFixed(2)} m from the blast in the open: hp ${hp0} -> ${B.hp.toFixed(1)}  ${B.hp < hp0 ? 'damaged (ok)' : 'NO DAMAGE  <-- defect'}`);
}
// --- 1b. repeat over many walls/angles to get a rate
{
  let n = 0, noDmg = 0;
  for (const b of w.buildings) {
    if (n >= 300) break; if (b.doorEdges || b.h < 6 || Math.hypot(b.cx, b.cz) > 900) continue;
    for (let e = 0; e < b.n && n < 300; e++) {
      const ed = w.edge(b, e); if (ed.len < 8) continue; const mx = ed.ax + ed.tx * ed.len / 2, mz = ed.az + ed.tz * ed.len / 2;
      let ok = true; for (let d = 0.5; d <= 11 && ok; d += 0.5) for (const s of [-2.5, 0, 2.5]) { const q = { x: mx + ed.nx * d + ed.tx * s, z: mz + ed.nz * d + ed.tz * s }; if (w.buildingAt(q.x, q.z) || w.collideCircle({ ...q }, 0.4, 1.2, {})) ok = false; }
      if (!ok) continue;
      const { m, ps } = setup(3); const [A, B] = ps; const r = playerRadius(A.h);
      A.x = mx + ed.nx * 10; A.z = mz + ed.nz * 10; B.x = mx + ed.nx * (r + 0.3) + ed.tx * 2; B.z = mz + ed.nz * (r + 0.3) + ed.tz * 2;
      const hp0 = B.hp; m.fire(A.id, [-ed.nx, 0, -ed.nz]); for (let i = 0; i < 40; i++) m.tick(); n++; if (B.hp === hp0 && B.alive) noDmg++;
    }
  }
  console.log(`1b. same test on ${n} different solid walls: victim 2 m from the impact took NO damage in ${noDmg}/${n}`);
}
// --- 2. rocket fired while touching the wall (collision leaves the player exactly r from it)
for (const k of [3, 7]) {
  const { m, ps, events } = setup(k); const [A, B] = ps; const r = playerRadius(A.h);
  A.x = W.mx + W.ed.nx * (r + 3); A.z = W.mz + W.ed.nz * (r + 3);
  B.x = W.mx - W.ed.nx * (W.thick + playerRadius(B.h) + 1.5); B.z = W.mz - W.ed.nz * (W.thick + playerRadius(B.h) + 1.5); // victim on the far side of the building
  const yaw = Math.atan2(W.ed.nx, W.ed.nz); // face the wall
  let seq = 0; for (let i = 0; i < 90; i++) { const inp = emptyInput(++seq); inp.yaw = yaw; inp.my = 1; m.queueInput(A.id, inp); m.tick(); }
  const tmp = { e: 0, x: 0, z: 0, s: 0 }; const gap = w.closestOnOutline(W.b, A.x, A.z, tmp);
  const hp0 = B.hp; const los = w.lineOfSight(A.x, A.h * 0.62, A.z, B.x, B.h * 0.5, B.z);
  events.length = 0; m.fire(A.id, [-W.ed.nx, 0, -W.ed.nz]); const pr = m.projectiles[0];
  const spawnInside = pr ? w.pointInBuilding(W.b, pr.x, pr.z) : false;
  for (let i = 0; i < 200 && m.projectiles.length; i++) m.tick();
  const boom = events.find((e) => e.k === 'boom') as Extract<GameEvent, { k: 'boom' }> | undefined;
  console.log(`2. h=${A.h.toFixed(2)} walked into wall: gap to wall=${gap.toFixed(3)} (r=${r.toFixed(3)}), line of sight to victim behind the building=${los}. Rocket spawned ${spawnInside ? 'INSIDE the building footprint' : 'outside'}; boom at ${boom ? `(${boom.x},${boom.z})` : 'none'} = ${boom ? Math.hypot(boom.x - A.x, boom.z - A.z).toFixed(1) : '-'} m from shooter; shooter hp ${A.hp.toFixed(0)}/${A.maxHp}; victim behind ${W.thick.toFixed(1)} m of building hp ${hp0} -> ${B.hp.toFixed(0)} alive=${B.alive}`);
}
// --- 3. grenade thrown at a wall from 4 m: does it end up on the thrower's side?
{
  const { m, ps, events } = setup(3); const [A, B] = ps; B.x = 1400; B.z = 0;
  A.x = W.mx + W.ed.nx * 4; A.z = W.mz + W.ed.nz * 4; A.weapon = 'grenade';
  m.fire(A.id, [-W.ed.nx, 0.1, -W.ed.nz]); let through = false, maxIn = 0;
  for (let i = 0; i < 80 && m.projectiles.length; i++) { m.tick(); const g = m.projectiles[0]; if (g && w.pointInBuilding(W.b, g.x, g.z) && g.y < W.b.h) { through = true; const tmp = { e: 0, x: 0, z: 0, s: 0 }; maxIn = Math.max(maxIn, w.closestOnOutline(W.b, g.x, g.z, tmp)); } }
  const boom = events.find((e) => e.k === 'boom') as Extract<GameEvent, { k: 'boom' }>;
  console.log(`3. grenade at wall from 4 m: entered footprint below roof=${through} (max depth ${maxIn.toFixed(2)} m); boom at (${boom.x},${boom.y},${boom.z}), side of wall: ${((boom.x - W.mx) * W.ed.nx + (boom.z - W.mz) * W.ed.nz).toFixed(2)} m (positive = thrower's side)`);
}
// --- 4. grenade thrown while hugging the wall
{
  const { m, ps, events } = setup(3); const [A, B] = ps; B.x = 1400; B.z = 0; const r = playerRadius(A.h);
  A.x = W.mx + W.ed.nx * r; A.z = W.mz + W.ed.nz * r; A.weapon = 'grenade';
  m.fire(A.id, [-W.ed.nx, 0.1, -W.ed.nz]); const g0 = m.projectiles[0]; const inside0 = w.pointInBuilding(W.b, g0.x, g0.z);
  for (let i = 0; i < 80 && m.projectiles.length; i++) m.tick();
  const boom = events.find((e) => e.k === 'boom') as Extract<GameEvent, { k: 'boom' }>;
  console.log(`4. grenade thrown while touching the wall: spawn inside footprint=${inside0}; boom side of wall ${((boom.x - W.mx) * W.ed.nx + (boom.z - W.mz) * W.ed.nz).toFixed(2)} m; thrower hp ${A.hp.toFixed(0)}/${A.maxHp}`);
}
