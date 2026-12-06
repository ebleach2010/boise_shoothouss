// Offline scan: replicate CityRenderer.update()'s interior selection (client/src/world/CityRenderer.ts:302-312) for points INSIDE enterable buildings.
import { readFileSync } from 'node:fs';
import { World, MapData } from '/home/user/boise_shoothouss/shared/src/index.ts';
const world = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const CHUNK = 160; const ckey = (ix: number, iz: number) => ix * 1000 + iz;
const chunks = new Map<number, number[]>();
for (const b of world.buildings) { const k = ckey(Math.floor(b.cx / CHUNK), Math.floor(b.cz / CHUNK)); if (!chunks.has(k)) chunks.set(k, []); chunks.get(k)!.push(b.id); }
function wanted(px: number, pz: number, n: number): number[] {
  const want: { id: number; d: number }[] = []; const R = 55;
  for (let ix = Math.floor((px - R) / CHUNK); ix <= Math.floor((px + R) / CHUNK); ix++) for (let iz = Math.floor((pz - R) / CHUNK); iz <= Math.floor((pz + R) / CHUNK); iz++) {
    const c = chunks.get(ckey(ix, iz)); if (!c) continue;
    for (const id of c) { const b = world.buildings[id]; if (!b.doorEdges) continue; const d = Math.max(0, Math.hypot(b.cx - px, b.cz - pz) - Math.sqrt(b.area) * 0.6); if (d < R) want.push({ id, d }); }
  }
  want.sort((a, b) => a.d - b.d); want.length = Math.min(want.length, n); return want.map((w) => w.id);
}
const ent = world.buildings.filter((b) => b.doorEdges);
console.log('enterable buildings:', ent.length, 'of', world.buildings.length);
const fails: Record<string, { id: number; name?: string; cat: string; area: number; x: number; z: number; why: string }[]> = { low: [], medium: [], high: [] };
const N = { low: 2, medium: 3, high: 5 } as const;
let pts = 0;
for (const b of ent) {
  const it = world.getInterior(b);
  // sample points: 1 m inside every door + a grid over the bbox (points that are inside the polygon)
  const samples: [number, number][] = it.doors.map((d) => [d.x - d.nx * 1.0, d.z - d.nz * 1.0]);
  const step = Math.max(2, Math.sqrt(b.area) / 6);
  for (let x = b.minX + 0.5; x < b.maxX; x += step) for (let z = b.minZ + 0.5; z < b.maxZ; z += step) if (world.pointInBuilding(b, x, z)) samples.push([x, z]);
  for (const q of ['low', 'medium', 'high'] as const) {
    let bad: [number, number, string] | null = null;
    for (const [x, z] of samples) {
      if (!world.pointInBuilding(b, x, z)) continue; pts++;
      const far = wanted(x, z, 99); if (!far.includes(b.id)) { bad = [x, z, 'beyond R=55 of own centre metric']; break; }
      if (!wanted(x, z, N[q]).includes(b.id)) { bad = [x, z, `crowded out by ${N[q]} other interiors`]; break; }
    }
    if (bad) fails[q].push({ id: b.id, name: b.name, cat: b.cat, area: Math.round(b.area), x: +bad[0].toFixed(1), z: +bad[1].toFixed(1), why: bad[2] });
  }
}
for (const q of ['low', 'medium', 'high'] as const) {
  console.log(`quality=${q} (interiors=${N[q]}): ${fails[q].length}/${ent.length} enterable buildings have at least one INSIDE point where the building's own interior mesh is NOT selected`);
  const by: Record<string, number> = {}; for (const f of fails[q]) by[f.why] = (by[f.why] ?? 0) + 1; console.log('   reasons', by);
  console.log('   examples', JSON.stringify(fails[q].sort((a, b) => b.area - a.area).slice(0, 4)));
}
// interior lights: only 2 point lights -> how often is the building you are inside not one of the 2 nearest?
