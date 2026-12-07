/**
 * Audit 08 (browser client), "interior mesh is not drawn while standing inside some enterable buildings": the
 * selection ranked buildings by centre distance minus a share of their size within 55 m and kept the nearest 2 / 3 / 5,
 * so large or long buildings and crowded blocks lost their own interior while the player stood in it. The audit's
 * offline scan, every enterable building, door points and a grid of points inside, at every quality's count.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { World, type MapData } from '@dr/shared';
import { interiorsWanted, buildingChunks } from '../src/world/CityRenderer';
import { QUALITY } from '../src/config/settings';

const w = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const chunks = buildingChunks(w); const none = new Set<number>();

describe('the interior of the building I stand in is always drawn', () => {
  it('every enterable building, every inside point, at low / medium / high', () => {
    const counts = (['low', 'medium', 'high'] as const).map((q) => QUALITY[q].interiors);
    expect(counts).toEqual([2, 3, 5]); // the numbers the audit scanned with
    const missing: string[] = []; let points = 0;
    for (const b of w.buildings) {
      if (!b.doorEdges) continue;
      const it = w.getInterior(b); const pts: [number, number][] = it.doors.map((d) => [d.x - d.nx, d.z - d.nz]);
      const step = Math.max(2, Math.sqrt(b.area) / 6);
      for (let x = b.minX + 0.5; x < b.maxX; x += step) for (let z = b.minZ + 0.5; z < b.maxZ; z += step) pts.push([x, z]);
      for (const n of counts) for (const [x, z] of pts) {
        if (!w.pointInBuilding(b, x, z) || w.buildingAt(x, z) !== b) continue; points++;
        if (!interiorsWanted(w, none, chunks, x, z, 0.1524, n).some((e) => e.b === b)) { missing.push(`${b.id}@${n}`); break; }
      }
    }
    expect(points).toBeGreaterThan(5000); expect(missing).toEqual([]);
  });
  it('still the nearest few and nothing for giants', () => {
    const b = w.buildings.find((x) => x.doorEdges)!;
    expect(interiorsWanted(w, none, chunks, b.cx, b.cz, 20, 5)).toEqual([]);
    const near = interiorsWanted(w, none, chunks, b.cx + 300, b.cz + 300, 1, 3); expect(near.length).toBeLessThanOrEqual(3);
    for (let i = 1; i < near.length; i++) expect(near[i].d).toBeGreaterThanOrEqual(near[i - 1].d);
  });
});
