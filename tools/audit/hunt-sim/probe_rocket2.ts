// Mechanism check for "rocket explodes on a wall, nearby player in the open takes no damage".
import { arena, setKills, world, playerRadius, GameEvent } from './common.ts';
const w = world(); let shown = 0, n = 0, noDmg = 0, blockedBySameWallAtT0 = 0;
for (const b of w.buildings) {
  if (n >= 300) break; if (b.doorEdges || b.h < 6 || Math.hypot(b.cx, b.cz) > 900) continue;
  for (let e = 0; e < b.n && n < 300; e++) {
    const ed = w.edge(b, e); if (ed.len < 8) continue; const mx = ed.ax + ed.tx * ed.len / 2, mz = ed.az + ed.tz * ed.len / 2;
    let ok = true; for (let d = 0.5; d <= 11 && ok; d += 0.5) for (const s of [-2.5, 0, 2.5]) { const q = { x: mx + ed.nx * d + ed.tx * s, z: mz + ed.nz * d + ed.tz * s }; if (w.buildingAt(q.x, q.z) || w.collideCircle({ ...q }, 0.4, 1.2, {})) ok = false; }
    if (!ok) continue;
    const { m, ps } = arena(2); const [A, B] = ps; setKills(A, 3); setKills(B, 3); A.protectedUntil = B.protectedUntil = 0; A.owned.add('rocket'); A.ammo.rocket = { mag: 1, reserve: 0 }; A.weapon = 'rocket';
    const r = playerRadius(A.h); A.x = mx + ed.nx * 10; A.z = mz + ed.nz * 10; B.x = mx + ed.nx * (r + 0.3) + ed.tx * 2; B.z = mz + ed.nz * (r + 0.3) + ed.tz * 2;
    // capture the exact (unrounded) explosion point by wrapping explode
    let bp: number[] | null = null; const orig = (m as any).explode.bind(m); (m as any).explode = (x: number, y: number, z: number, ...rest: unknown[]) => { bp = [x, y, z]; return orig(x, y, z, ...rest); };
    const hp0 = B.hp; m.fire(A.id, [-ed.nx, 0, -ed.nz]); for (let i = 0; i < 40; i++) m.tick(); n++;
    if (B.hp === hp0 && B.alive && bp) {
      noDmg++; const [x, y, z] = bp as number[]; const tx = B.x, ty = Math.max(B.h * 0.6, 0.03), tz = B.z; const dx = tx - x, dy = ty - y, dz = tz - z; const d = Math.hypot(dx, dy, dz);
      const h = w.raycast(x, Math.max(0.03, y), z, dx / d, dy / d, dz / d, d);
      if (h.kind === 'building' && h.id === b.id && h.t < 1e-6) blockedBySameWallAtT0++;
      if (shown++ < 3) console.log(`  example: building ${b.id} edge ${e}: blast (${x},${y.toFixed(3)},${z}) -> victim dist ${d.toFixed(3)} m; raycast says kind=${h.kind} id=${h.id} t=${h.t.toExponential(2)} (wall it just hit: ${b.id})`);
    }
  }
}
console.log(`walls tested=${n}; victim (in the open, 2 m along the wall from the impact, blast radius 8 m) took no damage=${noDmg}; of those, line-of-sight was blocked at t<1e-6 by the very wall the rocket hit=${blockedBySameWallAtT0}`);
