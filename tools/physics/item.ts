/**
 * Physical items (shared/src/physics/item.ts, stepItem) measured. Three reports:
 *   npx tsx tools/physics/item.ts [--batches=15]
 *       COST: microseconds per stepItem call, awake (indoors in a Boise shop, outdoors downtown, at the four sizes) and
 *       asleep, and the whole item load of a busy tick: 64 awake items spread over downtown, each one stepped once.
 *       Every row replays the same calls in every batch and reports the FASTEST batch (the machine is shared; the least
 *       disturbed run is the closest to what the code costs).
 *   npx tsx --expose-gc tools/physics/item.ts --alloc [--steps=200000]
 *       ALLOCATION over that many calls: `kept` survives a full collection (the step makes no object: near zero),
 *       `made` is short-lived garbage per call (boxed doubles V8 makes around calls it did not inline, and
 *       World.gather refilling its lists when an item leaves the kept candidate rectangle).
 *   npx tsx tools/physics/item.ts --plots --out=<dir>
 *       DATA for two pictures, written as SVG into <dir>: side.svg, a can thrown on open ground with its bounces
 *       (height against distance, one dot per tick), and room.svg, 200 random throws inside the Boise shop seen from
 *       above, with its outer walls, door openings, partitions and furniture.
 * The throws come from a fixed generator: equal output on every run.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  World, CONFIG, itemDef, newItemBody, newItemHit, stepItem, throwVelocity, sizeScale, sprintSpeed, ITEM_PATH,
  type MapData, type ItemBody, type ItemDef, type ItemTarget, type PhysEnv,
} from '@dr/shared';

const arg = (n: string, d: string) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const flag = (n: string) => process.argv.includes('--' + n);
const HEIGHTS = [0.1524, 2.4, 39, 392];
const boise = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
for (const b of boise.buildings) if (b.doorEdges) boise.getInterior(b); // rooms are generated on first use and kept: not a cost of a step
const open = new World({ meta: { name: 'open', radius: 1e5, source: '', license: '', seed: 0, tallest: { i: 0, h: 0, n: '' }, center: { lon: 0, lat: 0, label: '' } }, buildings: [], roads: [], areas: [], waterways: [], cars: [], trees: [], spawns: [[0, 0, 0]] });
const NO_TARGETS: ItemTarget[] = [];   // one empty list: a literal per call would be the driver's allocation, not the step's
const SHOP = 1311;   // an enterable retail building with three partitions and 41 furniture boxes, no other footprint overlapping it
const env = (world: World): PhysEnv => ({ world, destroyed: new Set(), others: [], actors: [] });
const def = (kind: string, scale = 1): ItemDef => itemDef(CONFIG.items.defs[kind], scale, { r: 0, mass: 0, bounce: 0, friction: 0, drag: 0, stick: false });
let seed = 1; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

/** A thrower that picks its item up and throws it again whenever it rests: a can, a knife or a weapon, at a size, from a spot. */
interface Juggler { b: ItemBody; d: ItemDef; h: number; x: number; z: number; speed: number }
function juggler(kind: string, h: number, x: number, z: number): Juggler {
  return { b: newItemBody(), d: def(kind, sizeScale(h)), h, x, z, speed: kind === 'knife' ? CONFIG.knife.speed : CONFIG.items.throw.speed };
}
function rethrow(j: Juggler) {
  const b = j.b; b.x = j.x; b.y = Math.min(j.h * 0.8, 1.5) + j.d.r; b.z = j.z; b.rest = false; b.restT = 0; b.age = 0;
  const yaw = rnd() * 6.3, run = sprintSpeed(j.h) * rnd() * 0.5;
  throwVelocity(j.h, yaw, rnd() * 1.2 - 0.4, j.speed, -Math.sin(yaw) * run, -Math.cos(yaw) * run, b);
}
function shopSpot(): [number, number] {
  const bd = boise.buildings[SHOP]; const it = boise.getInterior(bd);
  for (;;) {
    const x = bd.minX + rnd() * (bd.maxX - bd.minX), z = bd.minZ + rnd() * (bd.maxZ - bd.minZ);
    if (!boise.pointInBuilding(bd, x, z)) continue;
    if (it.boxes.some((o) => Math.abs((x - o.x) * o.ux + (z - o.z) * o.uz) < o.hu + 0.3 && Math.abs(-(x - o.x) * o.uz + (z - o.z) * o.ux) < o.hv + 0.3)) continue;
    return [x, z];
  }
}
function streetSpot(): [number, number] {
  for (;;) { const x = (rnd() - 0.5) * 900, z = (rnd() - 0.5) * 900; if (!boise.buildingAt(x, z) && !boise.collideCircle({ x, z }, 0.5, 1.7)) return [x, z]; }
}

// ---- cost
function cost() {
  const batches = Number(arg('batches', '15')); const hit = newItemHit();
  /** Microseconds per call of `fn` over `calls` calls, fastest of the batches; `reset` restores the start state before each batch. */
  const time = (calls: number, reset: () => void, fn: () => void) => {
    let best = Infinity;
    for (let k = 0; k < batches; k++) { reset(); const t0 = process.hrtime.bigint(); for (let i = 0; i < calls; i++) fn(); best = Math.min(best, Number(process.hrtime.bigint() - t0) / 1e3 / calls); }
    return best;
  };
  const awake = (name: string, world: World, js: Juggler[]) => {
    const e = env(world); const N = 3000; let awakeCalls = 0;
    const run = () => { for (const j of js) { if (j.b.rest) rethrow(j); stepItem(j.b, j.d, e, NO_TARGETS, -1, hit); awakeCalls++; } };
    const start = js.map((j) => { seed = 11; rethrow(j); return { ...j.b }; }); let s0 = seed;
    const reset = () => { js.forEach((j, i) => Object.assign(j.b, start[i])); seed = s0; };
    const us = time(N, reset, run) / js.length; s0 = seed;
    console.log(`  ${name.padEnd(52)} ${us.toFixed(2).padStart(7)} us per awake call`);
    return us;
  };
  console.log(`stepItem cost (node ${process.version}, fastest of ${batches} batches)`);
  seed = 5; const [sx, sz] = shopSpot();
  awake('can in the Boise shop (walls, partitions, furniture)', boise, [juggler('can', 1.7, sx, sz)]);
  awake('weapon in the Boise shop', boise, [juggler('weapon', 1.7, sx, sz)]);
  for (const h of HEIGHTS) { seed = 6; const [x, z] = streetSpot(); awake(`can thrown downtown by a ${h} m character`, boise, [juggler('can', h, x, z)]); }
  awake('can on open ground (the step without the world)', open, [juggler('can', 1.7, 0, 0)]);
  const sleeper = newItemBody(); sleeper.rest = true; const e = env(boise); const d = def('can');
  const asleep = time(200000, () => {}, () => stepItem(sleeper, d, e, NO_TARGETS, -1, hit));
  console.log(`  ${'asleep (the caller does not even call it)'.padEnd(52)} ${asleep.toFixed(3).padStart(7)} us per call`);
  // a busy tick: 64 awake items, a quarter indoors (shop), the rest outdoors at the four sizes, each stepped once
  seed = 9; const js: Juggler[] = [];
  for (let i = 0; i < 64; i++) { const kind = ['can', 'knife', 'weapon', 'can'][i % 4]; const [x, z] = i < 16 ? shopSpot() : streetSpot(); js.push(juggler(kind, i < 16 ? 1.7 : HEIGHTS[i % 4], x, z)); }
  const ee = env(boise); const start = js.map((j) => { rethrow(j); return { ...j.b }; }); const s1 = seed;
  const tickUs = time(300, () => { js.forEach((j, i) => Object.assign(j.b, start[i])); seed = s1; }, () => { for (const j of js) { if (j.b.rest) rethrow(j); stepItem(j.b, j.d, ee, NO_TARGETS, -1, hit); } });
  console.log(`  ${'64 awake items, one tick (16 in the shop, 48 downtown)'.padEnd(52)} ${(tickUs / 1000).toFixed(3).padStart(7)} ms per tick = ${(tickUs / 1000 / (1000 / CONFIG.tickRate) * 100).toFixed(1)} % of the ${(1000 / CONFIG.tickRate).toFixed(1)} ms tick`);
}

// ---- allocation
function alloc() {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) { console.error('run with --expose-gc:  npx tsx --expose-gc tools/physics/item.ts --alloc'); process.exit(1); }
  const steps = Number(arg('steps', '200000')), CHUNK = 1000; const used = () => process.memoryUsage().heapUsed;
  const measure = (name: string, fn: () => void) => {
    for (let t = 0; t < 20000; t++) fn();                          // let the JIT settle first: compiling allocates
    gc(); const before = used(); let grown = 0, counted = 0;
    for (let c = 0; c < steps / CHUNK; c++) { const a = used(); for (let t = 0; t < CHUNK; t++) fn(); const d = used() - a; if (d >= 0) { grown += d; counted += CHUNK; } }
    gc(); const kept = used() - before;
    console.log(`  ${name.padEnd(46)} kept ${String(kept).padStart(8)} B   made ${(grown / counted).toFixed(2).padStart(8)} B per call   (${counted} of ${steps} calls in chunks without a collection)`);
  };
  console.log(`stepItem allocation over ${steps} calls (node ${process.version})`);
  const hit = newItemHit();
  seed = 5; const [sx, sz] = shopSpot(); const shop = juggler('can', 1.7, sx, sz); const es = env(boise); rethrow(shop);
  measure('empty loop (the driver and the heap reading)', () => { if (shop.b.rest) rethrow(shop); });
  measure('can in the Boise shop, thrown again at rest', () => { if (shop.b.rest) rethrow(shop); stepItem(shop.b, shop.d, es, NO_TARGETS, -1, hit); });
  const o = juggler('can', 1.7, 0, 0); const eo = env(open); rethrow(o);
  measure('can on open ground, thrown again at rest', () => { if (o.b.rest) rethrow(o); stepItem(o.b, o.d, eo, NO_TARGETS, -1, hit); });
  seed = 6; const [x, z] = streetSpot(); const st = juggler('weapon', 2.4, x, z); rethrow(st);
  measure('weapon downtown, thrown again at rest', () => { if (st.b.rest) rethrow(st); stepItem(st.b, st.d, es, NO_TARGETS, -1, hit); });
  const sl = newItemBody(); sl.rest = true;
  measure('asleep', () => stepItem(sl, shop.d, es, NO_TARGETS, -1, hit));
}

// ---- plots
function plots() {
  const out = arg('out', ''); if (!out) { console.error('--out=<dir> is required'); process.exit(1); } mkdirSync(out, { recursive: true });
  const hit = newItemHit();
  { // side view: a can thrown by a 1.7 m character on open ground, every tick until it rests
    const d = def('can'); const b = newItemBody(); b.y = 1.5; throwVelocity(1.7, -Math.PI / 2, 0.35, CONFIG.items.throw.speed, 0, 0, b);   // yaw -pi/2: towards +x
    const pts: [number, number][] = [[b.x, b.y]]; const hits: [number, number, number, number][] = []; let t = 0;   // contact point, closing speed, speed
    while (!b.rest && t < 300) { stepItem(b, d, env(open), NO_TARGETS, -1, hit); t++; for (let i = 1; i < ITEM_PATH.n; i++) pts.push([ITEM_PATH.p[i * 3], ITEM_PATH.p[i * 3 + 1]]); if (hit.solid) hits.push([hit.x, hit.y, -(hit.vx * hit.nx + hit.vy * hit.ny + hit.vz * hit.nz), hit.speed]); }
    const W = 1200, H = 460, XM = 40, YM = 7, X = (x: number) => 50 + x * (W - 80) / XM, Y = (y: number) => H - 50 - y * (H - 90) / YM;
    let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fff"/>`;
    for (let x = 0; x <= XM; x += 2) s += `<line x1="${X(x)}" y1="${Y(0)}" x2="${X(x)}" y2="${Y(YM)}" stroke="#eee"/><text x="${X(x)}" y="${Y(0) + 16}" font-size="11" text-anchor="middle" font-family="sans-serif">${x}</text>`;
    for (let y = 0; y <= YM; y++) s += `<line x1="${X(0)}" y1="${Y(y)}" x2="${X(XM)}" y2="${Y(y)}" stroke="#eee"/><text x="${X(0) - 8}" y="${Y(y) + 4}" font-size="11" text-anchor="end" font-family="sans-serif">${y}</text>`;
    s += `<line x1="${X(0)}" y1="${Y(0)}" x2="${X(XM)}" y2="${Y(0)}" stroke="#333" stroke-width="2"/>`;
    s += `<polyline fill="none" stroke="#1f6feb" stroke-width="1.5" points="${pts.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join(' ')}"/>`;
    let lab = 0; for (const [x, y, vn, v] of hits) s += vn >= 1 ? `<circle cx="${X(x)}" cy="${Y(y)}" r="5" fill="none" stroke="#d1242f" stroke-width="2"/><text x="${X(x)}" y="${Y(y) - 10 - 16 * (lab++ % 3)}" font-size="11" text-anchor="middle" fill="#d1242f" font-family="sans-serif">${v.toFixed(1)} m/s (${vn.toFixed(1)} down)</text>` : `<circle cx="${X(x)}" cy="${Y(y)}" r="2" fill="#d1242f"/>`;
    s += `<text x="${W / 2}" y="22" font-size="15" text-anchor="middle" font-family="sans-serif">Can thrown by a 1.7 m character (16 m/s, pitch 0.35 rad, from 1.5 m): height (m) against distance (m); rests after ${t} ticks at x = ${b.x.toFixed(2)} m</text>`;
    s += `<text x="${W / 2}" y="${H - 12}" font-size="12" text-anchor="middle" font-family="sans-serif">blue: the centre's path, every sub-step;  red rings: bounces with the impact speed (its downward part); red dots: contacts slower than 1 m/s downwards</text></svg>`;
    writeFileSync(path.join(out, 'side.svg'), s); console.log('side.svg', t, 'ticks, contacts', hits.length, 'rest x', b.x.toFixed(3));
  }
  { // top-down: 200 random throws inside the Boise shop
    const bd = boise.buildings[SHOP]; const it = boise.getInterior(bd); const e = env(boise); seed = 21;
    const pad = 6, sc = 18, W = Math.ceil((bd.maxX - bd.minX + 2 * pad) * sc), H = Math.ceil((bd.maxZ - bd.minZ + 2 * pad) * sc) + 40;
    const X = (x: number) => (x - bd.minX + pad) * sc, Z = (z: number) => (z - bd.minZ + pad) * sc + 40;
    let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fff"/>`;
    for (const o of it.boxes) { const c = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => [o.x + a * o.hu * o.ux - b * o.hv * o.uz, o.z + a * o.hu * o.uz + b * o.hv * o.ux]); s += `<polygon points="${c.map(([x, z]) => `${X(x).toFixed(1)},${Z(z).toFixed(1)}`).join(' ')}" fill="#d8c9a8" stroke="#8a7650"/>`; }
    const nOuter = it.walls.length - it.partitions.length; let escaped = 0, rested = 0;
    for (let i = 0; i < 200; i++) {
      const [x, z] = shopSpot(); const kind = ['can', 'knife', 'weapon', 'cash'][i % 4]; const d = def(kind); const b = newItemBody(); b.x = x; b.y = 1.2; b.z = z;
      const yaw = rnd() * 6.3; throwVelocity(1.7, yaw, rnd() * 1.2 - 0.4, kind === 'knife' ? CONFIG.knife.speed : CONFIG.items.throw.speed, 0, 0, b);
      const pts: [number, number][] = [[x, z]]; let t = 0;
      while (!b.rest && t < 300) { stepItem(b, d, e, NO_TARGETS, -1, hit); t++; for (let k = 1; k < ITEM_PATH.n; k++) pts.push([ITEM_PATH.p[k * 3], ITEM_PATH.p[k * 3 + 2]]); }
      if (b.rest) rested++; const inside = boise.pointInBuilding(bd, b.x, b.z); if (!inside) escaped++;
      const col = `hsl(${(i * 47) % 360},70%,45%)`;
      s += `<polyline fill="none" stroke="${col}" stroke-opacity="0.55" stroke-width="1" points="${pts.map(([px, pz]) => `${X(px).toFixed(1)},${Z(pz).toFixed(1)}`).join(' ')}"/>`;
      s += `<circle cx="${X(b.x).toFixed(1)}" cy="${Z(b.z).toFixed(1)}" r="2.5" fill="${col}"/>`;
    }
    it.walls.forEach((w, k) => { s += `<line x1="${X(w.ax)}" y1="${Z(w.az)}" x2="${X(w.bx)}" y2="${Z(w.bz)}" stroke="${k < nOuter ? '#111' : '#b02a8f'}" stroke-width="${k < nOuter ? 4 : 3.6}"/>`; });   // 0.2 m drawn as 3.6 px
    for (const d of it.doors) { const ed = boise.edge(bd, d.edge); s += `<line x1="${X(ed.ax + ed.tx * d.t0)}" y1="${Z(ed.az + ed.tz * d.t0)}" x2="${X(ed.ax + ed.tx * d.t1)}" y2="${Z(ed.az + ed.tz * d.t1)}" stroke="#2da44e" stroke-width="4" stroke-dasharray="4 3"/>`; }
    s += `<text x="10" y="20" font-size="14" font-family="sans-serif">Boise building ${SHOP} (retail): 200 throws from inside, seen from above (north up, 1 m = ${sc} px). ${rested} rested, ${escaped} left through a door</text><text x="10" y="38" font-size="13" font-family="sans-serif">black outer walls, magenta 0.2 m partitions, green dashed door openings, tan furniture (items may fly over it); dots = where each came to rest</text></svg>`;
    writeFileSync(path.join(out, 'room.svg'), s); console.log('room.svg rested', rested, 'escaped', escaped);
  }
}

if (flag('alloc')) alloc(); else if (flag('plots')) plots(); else cost();
