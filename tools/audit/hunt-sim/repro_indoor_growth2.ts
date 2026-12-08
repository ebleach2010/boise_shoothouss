// After indoor growth leaves the player inside a solid footprint: how long until they are outdoors, per walking direction (fresh attempt each)?
import { arena, setKills, world, emptyInput, aim } from './common.ts';
const w = world(); const solid = (x: number, z: number, h: number) => { const b = w.buildingAt(x, z); return b && !w.isEnterable(b, h) ? b : null; };
let cases = 0, anyStuckAll = 0; const rows: string[] = [];
for (const b of w.buildings) { if (!b.doorEdges) continue; const it = w.getInterior(b); if (!it.spots.length) continue; const spot = it.spots[0];
  const res: (number | null)[] = []; let relevant = false;
  for (let d = -1; d < 8; d++) {
    const { m, ps } = arena(2); const [A, B] = ps; setKills(A, 3); A.x = spot[0]; A.z = spot[1]; B.x = spot[0] + 0.3; B.z = spot[1]; A.protectedUntil = B.protectedUntil = 0; let seq = 0;
    m.queueInput(A.id, emptyInput(++seq)); m.tick(); if (!w.pointInBuilding(b, A.x, A.z)) break;
    m.damage(B, A, 1e6, 0, 1); m.queueInput(A.id, emptyInput(++seq)); m.tick(); if (!solid(A.x, A.z, A.h)) break; relevant = true; if (d < 0) continue;
    let out: number | null = null; for (let t = 0; t < 300; t++) { const inp = emptyInput(++seq); inp.yaw = d * 0.785; inp.my = 1; m.queueInput(A.id, inp); m.tick(); if (!solid(A.x, A.z, A.h)) { out = (t + 1) / 30; break; } } res.push(out);
  }
  if (!relevant) continue; cases++; const fails = res.filter((r) => r === null).length; if (fails === 8) anyStuckAll++;
  if (rows.length < 6 || fails === 8) rows.push(`building ${b.id}: seconds until outdoors per heading (N,NW,W,SW,S,SE,E,NE), '-' = still inside a solid footprint after 10 s: ${res.map((r) => (r === null ? '-' : r.toFixed(1))).join(' ')}`);
}
console.log(`${cases} of 804 enterable buildings leave a 1.22->2.44 m grower inside a solid footprint; in ${anyStuckAll} of them NO single straight heading gets out within 10 s`); for (const r of rows) console.log('  ', r);
