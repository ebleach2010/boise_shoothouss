// A 1.22 m player gets a kill while standing at an interior loot spot and doubles to 2.44 m (interiors only admit h < 2.3 m).
import { arena, setKills, world, playerRadius, emptyInput, aim, GameEvent } from './common.ts';
const w = world();
for (const [bid, label] of [[256, 'stuck case'], [1059, 'stuck case'], [-1, 'largest ejection']] as [number, string][]) {
  let b = w.buildings[bid]; let spot: [number, number];
  if (bid < 0) { let best = 0; for (const c of w.buildings) { if (!c.doorEdges) continue; const it = w.getInterior(c); if (!it.spots.length) continue; const tmp = { e: 0, x: 0, z: 0, s: 0 }; const d = w.closestOnOutline(c, it.spots[0][0], it.spots[0][1], tmp); if (d > best) { best = d; b = c; } } }
  spot = w.getInterior(b).spots[0];
  const { m, ps, events } = arena(2); const [A, B] = ps; setKills(A, 3); A.x = spot[0]; A.z = spot[1]; B.x = spot[0] + 0.5; B.z = spot[1]; A.protectedUntil = B.protectedUntil = 0;
  let seq = 0; m.queueInput(A.id, emptyInput(++seq)); m.tick(); const before = { x: A.x, z: A.z, inside: w.pointInBuilding(b, A.x, A.z) };
  for (let i = 0; i < 50 && B.alive; i++) { A.nextFireAt = 0; A.ammo.pistol.mag = 8; A.reloadUntil = 0; m.fire(A.id, aim(A, B)); } // legit kill with the starter pistol
  m.queueInput(A.id, emptyInput(++seq)); m.tick(); const after = { x: A.x, z: A.z };
  const at = w.buildingAt(A.x, A.z); let maxAway = 0; const base = { x: A.x, z: A.z };
  for (let d = 0; d < 8; d++) for (let t = 0; t < 150; t++) { const inp = emptyInput(++seq); inp.yaw = d * 0.785; inp.my = 1; m.queueInput(A.id, inp); m.tick(); maxAway = Math.max(maxAway, Math.hypot(A.x - base.x, A.z - base.z)); }
  const end = w.buildingAt(A.x, A.z);
  console.log(`[${label}] building ${b.id} (${b.cat}, ${b.h} m): 1.22 m player at loot spot (${before.x.toFixed(2)},${before.z.toFixed(2)}) inside=${before.inside}; kills B -> h=${A.h.toFixed(2)} m; next tick server moves them ${Math.hypot(after.x - before.x, after.z - before.z).toFixed(1)} m to (${after.x.toFixed(2)},${after.z.toFixed(2)}) ${at ? 'INSIDE the solid footprint of building ' + at.id : 'outdoors'}; then 40 s of walking in 8 directions: furthest they ever got = ${maxAway.toFixed(2)} m, ends ${end ? 'inside building ' + end.id : 'outdoors'}`);
}
