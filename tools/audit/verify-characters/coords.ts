import { readFileSync, writeFileSync } from 'node:fs';
import { World, MapData, playerRadius, heightForKills } from '/home/user/boise_shoothouss/shared/src/index.ts';
const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const out: Record<string, unknown> = {};
{ const b = w.buildings[1353]; const it = w.getInterior(b); out.room = { b: 1353, name: b.name, cat: b.cat, a: it.spots[0], bb: it.spots[1], los: w.lineOfSight(it.spots[0][0], 0.75, it.spots[0][1], it.spots[1][0], 0.07, it.spots[1][1]), doors: it.doors.map((d) => [d.x, d.z]) }; }
{ // cover spot: solid building near the open spot
  const h = heightForKills(0), r = playerRadius(h); let best: unknown = null, bd = 1e9;
  for (const b of w.buildings) { if (b.doorEdges || b.h < 3) continue; const d = Math.hypot(b.cx + 300, b.cz + 223); if (d > 900) continue;
    for (let e = 0; e < b.n; e++) { const ed = w.edge(b, e); if (ed.len < 6) continue; const x = ed.ax + ed.tx * ed.len / 2 + ed.nx * (r + 0.3), z = ed.az + ed.tz * ed.len / 2 + ed.nz * (r + 0.3); if (w.buildingAt(x, z)) continue; const c = { x, z }; if (w.collideCircle(c, 0.6, 1.2, {})) continue; // generous clearance
      let clear = true; for (const q of [1, 2, 3, 4]) { const c2 = { x: x + ed.nx * q, z: z + ed.nz * q }; if (w.buildingAt(c2.x, c2.z) || w.collideCircle({ ...c2 }, 0.6, 1.2, {})) clear = false; } if (!clear) continue;
      if (d < bd) { bd = d; best = { b: b.id, e, x, z, nx: ed.nx, nz: ed.nz, tx: ed.tx, tz: ed.tz, len: ed.len, away: [x + ed.nx * 0.35, z + ed.nz * 0.35] }; } } }
  out.cover = best; }
out.exit = { b: 1345, x: -406.936, z: 88.807 };
out.open = { x: -300, z: -223 };
console.log(JSON.stringify(out, null, 1)); writeFileSync('/tmp/claude-0/s/403591834359/scratchpad/audit/verify-characters/coords.json', JSON.stringify(out));
