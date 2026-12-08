/**
 * How dark is the night? Shares of the open ground that are bright, dim and dark, by what kind of ground it is.
 *   npx tsx tools/lighting/stats.ts [--radius=800] [--cx=0 --cz=0] [--seed=1] [--out=file.json]
 *                                   [--set=light.street.spacing=30,light.ambient=0.03]   (try tunables without editing config.ts)
 * One sample per square metre (cell centres) of illumination = ambient + luminance(LightField.sample), i.e. what a
 * character standing there reads with no dynamic light: bright > 0.3, dark < 0.05, dim in between; "unseen" is below
 * exposure.seeThreshold (not made out even from close by, beyond exposure.nearHeights body heights).
 *   street   open ground within half the road width + 3 m of the centre line of a lamp-lit road class
 *            (core = primary / secondary / tertiary, residential = the other light.street.classes)
 *   alley    open ground within the width of a `service` road and more than 10 m from every lamp-lit road centre line
 *   back     open ground more than 10 m from the centre line of EVERY road, path and footway of the map
 *   indoor   floor of enterable buildings
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CONFIG, World, type MapData, LightField, generateStaticLights, luminance, type RGB } from '@dr/shared';

const arg = (n: string, d: string) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const R = +arg('radius', '800'), cx = +arg('cx', '0'), cz = +arg('cz', '0'), seed = +arg('seed', '1');
for (const kv of arg('set', '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('='); const keys = k.split('.'); let o = CONFIG as unknown as Record<string, any>; for (const key of keys.slice(0, -1)) o = o[key]; o[keys[keys.length - 1]] = +v;
}
const world = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const lights = generateStaticLights(world, [], seed); const field = new LightField(world, lights); const none = new Set<number>();
const L = CONFIG.light, CORE = ['primary', 'secondary', 'tertiary'];

// road segments on a 40 m grid: [ax, az, bx, bz, half width, group] with group 0 core, 1 residential, 2 service, 3 anything else
const seg: number[] = []; const grid = new Map<number, number[]>(); const REACH = 14;
for (const r of world.map.roads) {
  const group = CORE.includes(r.c) ? 0 : L.street.classes.includes(r.c) ? 1 : r.c === 'service' ? 2 : 3;
  for (let i = 0; i + 3 < r.p.length; i += 2) {
    const s = seg.length; seg.push(r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3], r.w / 2, group);
    for (let ix = Math.floor((Math.min(r.p[i], r.p[i + 2]) - REACH) / 40); ix <= Math.floor((Math.max(r.p[i], r.p[i + 2]) + REACH) / 40); ix++)
      for (let iz = Math.floor((Math.min(r.p[i + 1], r.p[i + 3]) - REACH) / 40); iz <= Math.floor((Math.max(r.p[i + 1], r.p[i + 3]) + REACH) / 40); iz++) {
        const k = ix * 4096 + iz; const c = grid.get(k); if (c) c.push(s); else grid.set(k, [s]);
      }
  }
}
const names = ['street: core', 'street: residential', 'street: all', 'alley (service lane)', 'back (10 m from every way)', 'indoor floor', 'all open ground'];
const tally = names.map(() => ({ n: 0, bright: 0, dim: 0, dark: 0, unseen: 0, sum: 0 }));
const add = (k: number, il: number) => { const t = tally[k]; t.n++; t.sum += il; if (il > 0.3) t.bright++; else if (il < 0.05) t.dark++; else t.dim++; if (il < CONFIG.exposure.seeThreshold) t.unseen++; };
const s: RGB = { r: 0, g: 0, b: 0 }; const t0 = performance.now();
for (let z = Math.floor(cz - R); z < cz + R; z++) for (let x = Math.floor(cx - R); x < cx + R; x++) {
  const px = x + 0.5, pz = z + 0.5; if ((px - cx) * (px - cx) + (pz - cz) * (pz - cz) > R * R) continue;
  const b = world.buildingAt(px, pz); if (b && !b.doorEdges) continue;
  field.sample(px, pz, none, s); const il = Math.min(1, L.ambient + luminance(s.r, s.g, s.b));
  if (b) { add(5, il); continue; }
  let lit = 1e9, any = 1e9, street = -1, lane = false;   // distance to the nearest lamp-lit road, to the nearest way of any kind
  for (const i of grid.get(Math.floor(px / 40) * 4096 + Math.floor(pz / 40)) ?? []) {
    const ax = seg[i], az = seg[i + 1], dx = seg[i + 2] - ax, dz = seg[i + 3] - az, l2 = dx * dx + dz * dz; let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0; t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(px - ax - dx * t, pz - az - dz * t), g = seg[i + 5];
    if (d < any) any = d;
    if (g <= 1) { if (d < lit) lit = d; if (d <= seg[i + 4] + 3 && (street < 0 || g < street)) street = g; }
    else if (g === 2 && d <= seg[i + 4]) lane = true;
  }
  add(6, il);
  if (street >= 0) { add(street, il); add(2, il); } else if (lane && lit > 10) add(3, il);
  if (any > 10) add(4, il);
}
const pct = (a: number, n: number) => (n ? (100 * a / n).toFixed(1) : '-') + ' %';
const kinds: Record<string, number> = {}; for (const l of lights) kinds[l.kind] = (kinds[l.kind] ?? 0) + 1;
console.log(`lighting within ${R} m of (${cx}, ${cz}), world seed ${seed}: ${lights.length} static lights on the map ${JSON.stringify(kinds)}`);
console.log(`  ${'ground'.padEnd(28)} ${'cells'.padStart(8)} ${'bright>0.3'.padStart(11)} ${'dim'.padStart(8)} ${'dark<0.05'.padStart(10)} ${('unseen<' + CONFIG.exposure.seeThreshold).padStart(12)} ${'mean'.padStart(7)}`);
names.forEach((n, k) => { const t = tally[k]; console.log(`  ${n.padEnd(28)} ${String(t.n).padStart(8)} ${pct(t.bright, t.n).padStart(11)} ${pct(t.dim, t.n).padStart(8)} ${pct(t.dark, t.n).padStart(10)} ${pct(t.unseen, t.n).padStart(12)} ${(t.n ? t.sum / t.n : 0).toFixed(3).padStart(7)}`); });
console.log(`  ${field.rays} rays, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
const out = arg('out', ''); if (out) writeFileSync(path.resolve(out), JSON.stringify({ radius: R, cx, cz, seed, lights: kinds, ground: Object.fromEntries(names.map((n, k) => [n, tally[k]])) }, null, 1));
