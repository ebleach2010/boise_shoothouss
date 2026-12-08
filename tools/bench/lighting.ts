/**
 * Lighting benchmark: what the shared lighting model costs on the real map, against the budgets in CONFIG.light.field
 * (server prefetch serverMsPerTick of a 33.3 ms tick, client clientMsPerFrame).
 *   npx tsx tools/bench/lighting.ts [--seed=1] [--out=file.json]
 * Prints, for a downtown and a residential block: ms and rays per tile bake at each level of detail, bytes per tile,
 * the time to bake everything within 300 m of a point in one go and in per-tick slices, and the cost of an
 * illumination query (warm field) with 0, 4 and 16 dynamic lights in range, plus a whole evaluation of 4 players.
 * Then every tile of the map at LOD 0, each baked cold in a field of its own: the worst case of LightField.tile
 * (the 5 x 5 samples above are two neighbourhoods, not the worst of the map). --no-map skips that scan.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CONFIG, World, type MapData, mulberry32, LightField, type LightTile, generateStaticLights, collectDynamicLights, illuminationAt, actorIllumination, beamHits, canSeeTarget,
  type DynLight, type LightActor, type RGB, type Seen,
} from '@dr/shared';

const arg = (n: string, d: string) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const seed = +arg('seed', '1'), none = new Set<number>(), F = CONFIG.light.field, T = F.tile;
const world = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
let t0 = performance.now(); const lights = generateStaticLights(world, [], seed); const genMs = performance.now() - t0;
const SPOTS = [{ name: 'downtown', x: 0, z: 0 }, { name: 'residential', x: 60, z: -1050 }];
const r1 = (v: number) => +v.toFixed(1), r3 = (v: number) => +v.toFixed(3);
const quant = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
const heldBytes = (t: LightTile) => { let n = 0; for (const v of Object.values(t)) if (ArrayBuffer.isView(v)) n += v.byteLength; return n; };   // every typed array the tile holds, bookkeeping included

// ---- one tile at a time: 5 x 5 tiles around each spot, per level of detail ----
const tiles = SPOTS.map((spot) => [0, 1, 2].map((lod) => {
  const f = new LightField(world, lights), ms: number[] = [], rays: number[] = []; let pub = 0, held = 0, inner = 0;
  for (let ix = -2; ix <= 2; ix++) for (let iz = -2; iz <= 2; iz++) {
    const r = f.rays; t0 = performance.now(); const t = f.tile(Math.floor(spot.x / T) + ix, Math.floor(spot.z / T) + iz, lod as 0 | 1 | 2, none);
    ms.push(performance.now() - t0); rays.push(f.rays - r); pub += t.data.length + (t.inner ? t.inner.length : 0); held += heldBytes(t); if (t.inner) inner++;
  }
  const total = ms.reduce((a, b) => a + b, 0), all = rays.reduce((a, b) => a + b, 0); ms.sort((a, b) => a - b); rays.sort((a, b) => a - b);
  return { spot: spot.name, lod, cells: F.cells[lod], tiles: ms.length, msAvg: r3(total / ms.length), msP50: r3(quant(ms, 0.5)), msMax: r3(ms[ms.length - 1]), raysAvg: Math.round(all / rays.length), raysMax: rays[rays.length - 1],
           usPerRay: all ? r3(total * 1000 / all) : 0, bytesData: Math.round(pub / ms.length), bytesHeld: Math.round(held / ms.length), tilesWithInner: inner };
}));

// ---- every tile of the map at LOD 0, cold: a fresh field per tile, so nothing is shared with a neighbour baked before it ----
const scan = () => {
  const R = world.radius, rays: number[] = []; let worst = { ix: 0, iz: 0, rays: 0, ms: 0 }, ms = 0, bytes = 0;
  for (let ix = Math.floor(-R / T); ix <= Math.floor(R / T); ix++) for (let iz = Math.floor(-R / T); iz <= Math.floor(R / T); iz++) {
    const nx = Math.max(ix * T, -ix * T - T, 0), nz = Math.max(iz * T, -iz * T - T, 0); if (nx * nx + nz * nz > R * R) continue;   // the tile does not reach into the world
    const f = new LightField(world, lights); t0 = performance.now(); const t = f.tile(ix, iz, 0, none); const dt = performance.now() - t0;
    rays.push(f.rays); ms += dt; bytes += heldBytes(t); if (f.rays > worst.rays) worst = { ix, iz, rays: f.rays, ms: r1(dt) };
  }
  const all = rays.reduce((a, b) => a + b, 0); rays.sort((a, b) => a - b);
  return { lod: 0, tiles: rays.length, rays: all, raysAvg: Math.round(all / rays.length), raysP50: quant(rays, 0.5), raysP99: quant(rays, 0.99), raysMax: worst.rays, worstTile: [worst.ix, worst.iz], worstMs: worst.ms,
           worstMsAtRayCost: r1(worst.rays * F.rayCostUs / 1000), over5000: rays.filter((v) => v >= 5000).length, seconds: r1(ms / 1000), usPerRay: r3(ms * 1000 / all), mbHeld: r1(bytes / 1048576) };
};
const wholeMap = process.argv.includes('--no-map') ? null : scan();

// ---- everything within 300 m: in one go, then in slices of the server's per-tick budget ----
const sliceRays = Math.round(F.serverMsPerTick * 1000 / F.rayCostUs);
const area = SPOTS.map((spot) => {
  const f = new LightField(world, lights); t0 = performance.now(); let charged = 0; for (let u = f.bake(spot.x, spot.z, 300, 0, none, 1e9); u; u = f.bake(spot.x, spot.z, 300, 0, none, 1e9)) charged += u;
  const ms = performance.now() - t0; let n = 0; for (let ix = -9; ix <= 9; ix++) for (let iz = -9; iz <= 9; iz++) if (f.peek(Math.floor(spot.x / T) + ix, Math.floor(spot.z / T) + iz, 0)?.left === 0) n++;
  const g = new LightField(world, lights), call: number[] = [];
  for (;;) { t0 = performance.now(); const u = g.bake(spot.x, spot.z, 300, 0, none, sliceRays); if (!u) break; call.push(performance.now() - t0); }
  call.sort((a, b) => a - b);
  return { spot: spot.name, tiles: n, rays: f.rays, charged, ms: r1(ms), sliced: { budgetRays: sliceRays, calls: call.length, seconds: r1(call.length / CONFIG.tickRate), msAvg: r3(call.reduce((a, b) => a + b, 0) / call.length), msP99: r3(quant(call, 0.99)), msMax: r3(call[call.length - 1]) } };
});

// ---- queries on a warm field: N dynamic lights in range of every query point ----
const hub = lights.filter((l) => l.kind === 'street').reduce((a, b) => (b.x * b.x + b.z * b.z < a.x * a.x + a.z * a.z ? b : a));   // the street lamp nearest the centre: open ground, lit and shadowed
const rng = mulberry32(7); const field = new LightField(world, lights); while (field.bake(hub.x, hub.z, 80, 0, none, 1e9)) { /* warm */ }
const openPoint = (cx: number, cz: number, r: number): [number, number] => {
  for (let tries = 0; tries < 100000; tries++) { const x = cx + (rng() * 2 - 1) * r, z = cz + (rng() * 2 - 1) * r; if (!world.buildingAt(x, z)) return [x, z]; }
  throw new Error(`no open ground within ${r} m of (${cx}, ${cz})`);
};
const person = (id: number, x: number, z: number, o: Partial<LightActor> = {}): LightActor => ({ id, x, z, y: 0, h: CONFIG.player.refHeight, yaw: Math.atan2(x - hub.x, z - hub.z), pitch: 0, flash: false, firearm: false, muzzleTick: -1, ember: false, hidden: false, ...o });   // facing the hub
const pts: [number, number][] = []; for (let i = 0; i < 4000; i++) pts.push(openPoint(hub.x, hub.z, 12));
const dyn: DynLight[] = [];
const queries = [0, 4, 16].map((want) => {
  const actors: LightActor[] = []; for (let i = 0; i < want / 2; i++) { const [x, z] = openPoint(hub.x, hub.z, 14); actors.push(person(i, x, z, { flash: true, firearm: true })); }   // a flashlight cone and a bulb each
  const n = collectDynamicLights(actors, [], 0, dyn); let sum = 0; const rays = field.rays;
  for (const [x, z] of pts) sum += illuminationAt(x, 1, z, field, dyn, n, world, none, CONFIG.light.ambient);   // warm up the JIT
  t0 = performance.now(); for (let k = 0; k < 5; k++) for (const [x, z] of pts) sum += illuminationAt(x, 1, z, field, dyn, n, world, none, CONFIG.light.ambient);
  const point = (performance.now() - t0) * 1000 / (5 * pts.length);
  t0 = performance.now(); for (let k = 0; k < 5; k++) for (const [x, z] of pts) sum += actorIllumination(-1, x, 0, z, CONFIG.player.refHeight, false, field, dyn, n, world, none, CONFIG.light.ambient);
  const actor = (performance.now() - t0) * 1000 / (5 * pts.length);
  return { dynLights: n, usPerPoint: r3(point), usPerActor: r3(actor), meanIllumination: r3(sum / (11 * pts.length)), staticRays: field.rays - rays };
});

// ---- cold samples: the first touch of ground nobody has baked (4 corners and their neighbours per sample) ----
const coldField = new LightField(world, lights), s: RGB = { r: 0, g: 0, b: 0 }, coldPts: [number, number][] = []; for (let i = 0; i < 2000; i++) coldPts.push(openPoint(hub.x, hub.z, 400));
const coldMs: number[] = []; for (const [x, z] of coldPts) { t0 = performance.now(); coldField.sample(x, z, none, s); coldMs.push(performance.now() - t0); }
coldMs.sort((a, b) => a - b);
const cold = { samples: coldPts.length, usAvg: r1(coldMs.reduce((a, b) => a + b, 0) * 1000 / coldMs.length), usP99: r1(quant(coldMs, 0.99) * 1000), usMax: r1(coldMs[coldMs.length - 1] * 1000), raysAvg: r1(coldField.rays / coldPts.length) };

// ---- a whole evaluation as the server light system runs it every exposure.evalTicks: 4 players in one block, all with firearm and flashlight ----
const squad: LightActor[] = []; for (let i = 0; i < 4; i++) { const [x, z] = openPoint(hub.x, hub.z, 25); squad.push(person(i, x, z, { flash: true, firearm: true, muzzleTick: 0 })); }
const seen: Seen[] = squad.map((a) => ({ x: a.x, y: 0, z: a.z, h: a.h, il: 0 })); let hits = 0, sees = 0;
const evaluate = () => {
  const n = collectDynamicLights(squad, [], 0, dyn);
  squad.forEach((a, i) => { seen[i].il = actorIllumination(a.id, a.x, a.y, a.z, a.h, a.firearm, field, dyn, n, world, none, CONFIG.light.ambient); });
  for (let i = 0; i < n; i++) if (dyn[i].exposes) for (const a of squad) if (a.id !== dyn[i].owner && beamHits(dyn[i], a.x, a.y, a.z, a.h, world, none)) hits++;
  for (const a of seen) for (const b of seen) if (a !== b && canSeeTarget(a, b, world, none)) sees++;
};
for (let k = 0; k < 2000; k++) evaluate();
t0 = performance.now(); for (let k = 0; k < 20000; k++) evaluate(); const evalUs = (performance.now() - t0) * 1000 / 20000;

const result = {
  when: new Date().toISOString(), seed, staticLights: lights.length, queryHub: [r1(hub.x), r1(hub.z)], generateMs: r1(genMs), tiles: tiles.flat(), wholeMap, within300m: area, queries, cold,
  evaluation: { players: 4, usPerEvaluation: r1(evalUs), msPerTickAtEvalTicks: r3(evalUs / 1000 / CONFIG.exposure.evalTicks), beamHits: hits, sightings: sees },
  budget: { tickMs: r1(1000 / CONFIG.tickRate), serverMsPerTick: F.serverMsPerTick, clientMsPerFrame: F.clientMsPerFrame, rayCostUs: F.rayCostUs },
  machine: { cpu: os.cpus()[0]?.model, cores: os.cpus().length, node: process.version },
};
console.log(`lighting on Boise, world seed ${seed}: ${lights.length} static lights generated in ${result.generateMs} ms`);
console.log(`  one tile (5 x 5 tiles around each spot)   ms avg / p50 / max      rays avg / max (of these 25)   us/ray   bytes data+inner / held`);
for (const t of result.tiles) console.log(`    ${t.spot.padEnd(12)} lod ${t.lod} (${String(t.cells).padStart(2)} cells)   ${String(t.msAvg).padStart(7)} ${String(t.msP50).padStart(7)} ${String(t.msMax).padStart(8)}   ${String(t.raysAvg).padStart(7)} ${String(t.raysMax).padStart(7)}   ${String(t.usPerRay).padStart(6)}   ${String(t.bytesData).padStart(6)} / ${t.bytesHeld}`);
if (wholeMap) console.log(`  every tile of the map at lod 0, each cold: ${wholeMap.tiles} tiles, ${wholeMap.rays} rays in ${wholeMap.seconds} s (${wholeMap.usPerRay} us/ray), ${wholeMap.mbHeld} MB if all were held; rays per tile avg ${wholeMap.raysAvg} p50 ${wholeMap.raysP50} p99 ${wholeMap.raysP99}; ${wholeMap.over5000} tiles of 5000 rays or more; WORST tile (${wholeMap.worstTile}) ${wholeMap.raysMax} rays = ${wholeMap.worstMsAtRayCost} ms at ${F.rayCostUs} us/ray (measured ${wholeMap.worstMs} ms): what one LightField.tile call can stall`);
for (const a of area) console.log(`  everything within 300 m of ${a.spot}: ${a.tiles} tiles, ${a.rays} rays, ${a.ms} ms in one go; in slices of ${a.sliced.budgetRays} rays (${F.serverMsPerTick} ms at ${F.rayCostUs} us/ray): ${a.sliced.calls} ticks = ${a.sliced.seconds} s, ms per slice avg ${a.sliced.msAvg} p99 ${a.sliced.msP99} max ${a.sliced.msMax}`);
for (const q of queries) console.log(`  query with ${String(q.dynLights).padStart(2)} dynamic lights in range: ${q.usPerPoint} us per illuminationAt, ${q.usPerActor} us per actorIllumination (mean illumination ${q.meanIllumination})`);
console.log(`  cold sample (unbaked ground, anywhere within 400 m): avg ${cold.usAvg} us, p99 ${cold.usP99} us, max ${cold.usMax} us, ${cold.raysAvg} rays`);
console.log(`  one evaluation of 4 armed players with flashlights (lights, illumination, beams, 12 sight tests): ${result.evaluation.usPerEvaluation} us = ${result.evaluation.msPerTickAtEvalTicks} ms per tick at evalTicks ${CONFIG.exposure.evalTicks} (tick ${result.budget.tickMs} ms)`);
console.log(`  ${result.machine.cpu} (${result.machine.cores} cores), node ${result.machine.node}`);
const out = arg('out', ''); if (out) { mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); writeFileSync(out, JSON.stringify(result, null, 1)); }
