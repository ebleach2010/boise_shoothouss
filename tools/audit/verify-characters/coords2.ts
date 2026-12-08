import { readFileSync, writeFileSync } from 'node:fs';
import { World, MapData, playerRadius, heightForKills } from '/home/user/boise_shoothouss/shared/src/index.ts';
const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const out = JSON.parse(readFileSync('/tmp/claude-0/s/403591834359/scratchpad/audit/verify-characters/coords.json', 'utf8'));
const b = w.buildings[1572]; const h = heightForKills(0), r = playerRadius(h);
for (let e = 0; e < b.n; e++) { const ed = w.edge(b, e); if (ed.len < 4) continue; const x = ed.ax + ed.tx * ed.len / 2 + ed.nx * (r + 0.3), z = ed.az + ed.tz * ed.len / 2 + ed.nz * (r + 0.3); const c = { x, z }; const moved = w.collideCircle(c, r, h, {}); const nw = w.nearestWall(x, z, 0.5 + r, h);
  console.log('b1572', { enterable: !!b.doorEdges, h: b.h, e, len: +ed.len.toFixed(2), x: +x.toFixed(3), z: +z.toFixed(3), moved, inB: !!w.buildingAt(x, z), nw });
  if (!moved && !w.buildingAt(x, z) && nw && nw.b === 1572 && !out.cover) out.cover = { b: 1572, e, x, z, nx: ed.nx, nz: ed.nz, tx: ed.tx, tz: ed.tz, len: ed.len }; }
writeFileSync('/tmp/claude-0/s/403591834359/scratchpad/audit/verify-characters/coords.json', JSON.stringify(out)); console.log(JSON.stringify(out.cover));
