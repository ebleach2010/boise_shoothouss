/**
 * Physics micro-benchmark: what ONE CALL of the shared physics primitives costs, in microseconds, so a build knows
 * what it spends before it stacks a solver on top of them (a whole tick has CONFIG.bench.tickBudgetMs, one predicted
 * vehicle step CONFIG.physics.predictBudgetUs). This file owns the numbers for: dmath next to Math (the price of
 * determinism), the rigid body (integrate, impulses), the World queries physics leans on (gather, surfaceHeight,
 * groundBelow) on Boise and on the proving ground, vehicleStrike, and building the proving ground itself.
 *   npx tsx tools/bench/physics.ts [--ms=150] [--out=file.json]
 * Every row is timed in batches for --ms milliseconds and reports the FASTEST batch: the machine is shared, and the
 * least disturbed run is the closest to what the code costs. Inputs come from a fixed generator, the same on every
 * run. The loop itself (an array read and a sum) is the first row; it is part of every other row, not subtracted.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  World, MapData, Nearby, CONFIG, DT, buildProvingGround, dsin, dcos, datan2, newBody, copyBody, boxInertia, integrateBody, applyImpulse, applyAngularImpulse,
  vehicleStrike, newStrike,
} from '@dr/shared';

const arg = (n: string, d: string) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const budgetMs = Number(arg('ms', '150'));

const N = 4096, MASK = N - 1; // input tables: a power of two, so the index wraps with a mask
let state = 0x2545f491; const rnd = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
const table = (lo: number, hi: number) => Float64Array.from({ length: N }, () => lo + (hi - lo) * rnd());

interface Row { name: string; us: number; calls: number }
const rows: Row[] = []; let sink = 0; // every result is added up and printed, so no call can be optimised away
function row(name: string, batch: number, fn: (i: number) => number) {
  for (let i = 0; i < batch; i++) sink += fn(i); // warm up the JIT, not measured
  let best = Infinity, calls = 0; const until = performance.now() + budgetMs;
  do {
    const t0 = performance.now(); let s = 0; for (let i = 0; i < batch; i++) s += fn(i);
    const ms = performance.now() - t0; sink += s; calls += batch; if (ms < best) best = ms;
  } while (performance.now() < until);
  rows.push({ name, us: (best * 1000) / batch, calls });
}

// ---- dmath
const ang = table(-20, 20), unit = table(-1, 1);
row('loop only (array read + sum)', 20000, (i) => ang[i & MASK]);
row('Math.sin', 20000, (i) => Math.sin(ang[i & MASK]));
row('dsin', 20000, (i) => dsin(ang[i & MASK]));
row('Math.cos', 20000, (i) => Math.cos(ang[i & MASK]));
row('dcos', 20000, (i) => dcos(ang[i & MASK]));
row('Math.atan2', 20000, (i) => Math.atan2(unit[i & MASK], unit[(i + 1) & MASK]));
row('datan2', 20000, (i) => datan2(unit[i & MASK], unit[(i + 1) & MASK]));

// ---- rigid body: the starter taxi's box at the ground vehicles' sub-step
const T = CONFIG.vehicles.taxi; const def = boxInertia(T.mass, T.half[0], T.half[1], T.half[2], { mass: 0, ix: 0, iy: 0, iz: 0 });
const rest = newBody(0, 1, 0, 0.3); rest.vz = -20; rest.wy = 0.5; const body = newBody();
const fresh = (i: number) => { if ((i & 1023) === 0) copyBody(body, rest); }; // start over before the random pushes add up
const force = table(-8000, 8000), torque = table(-3000, 3000), arm = table(-2, 2), push = table(-400, 400); const sub = DT / CONFIG.physics.substeps;
row('integrateBody, force only', 20000, (i) => { fresh(i); integrateBody(body, def, force[i & MASK], force[(i + 1) & MASK], force[(i + 2) & MASK], 0, 0, 0, sub); return body.px; });
row('integrateBody, force + torque', 20000, (i) => { fresh(i); integrateBody(body, def, force[i & MASK], force[(i + 1) & MASK], force[(i + 2) & MASK], torque[i & MASK], torque[(i + 1) & MASK], torque[(i + 2) & MASK], sub); return body.px; });
row('applyImpulse, off centre', 20000, (i) => { fresh(i); applyImpulse(body, def, push[i & MASK], push[(i + 1) & MASK], push[(i + 2) & MASK], arm[i & MASK], arm[(i + 1) & MASK], arm[(i + 2) & MASK]); return body.wx; });
row('applyAngularImpulse', 20000, (i) => { fresh(i); applyAngularImpulse(body, def, push[i & MASK], push[(i + 1) & MASK], push[(i + 2) & MASK]); return body.wx; });

// ---- world queries, at random points of the part of each map where matches are played
const boise = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const proving = new World(buildProvingGround());
for (const [name, w, half] of [['Boise', boise, 300], ['proving', proving, 280]] as [string, World, number][]) {
  const px = table(-half, half), pz = table(-half, half); const out: Nearby = { b: [], c: [], t: [] };
  row(`World.gather, 6 m box, ${name}`, 5000, (i) => { const x = px[i & MASK], z = pz[i & MASK]; return w.gather(x - 3, z - 3, x + 3, z + 3, out).b.length; });
  row(`World.gather, 60 m box, ${name}`, 2000, (i) => { const x = px[i & MASK], z = pz[i & MASK]; return w.gather(x - 30, z - 30, x + 30, z + 30, out).b.length; });
  row(`World.surfaceHeight, ${name}`, 20000, (i) => w.surfaceHeight(px[i & MASK], pz[i & MASK]));
  row(`World.groundBelow from 50 m, ${name}`, 5000, (i) => w.groundBelow(px[i & MASK], 50, pz[i & MASK]));
}
const lane = table(-50, 110); // the east lane of the Main Straight: every call lands on or between the features
row('World.surfaceHeight, proving, feature lane', 20000, (i) => proving.surfaceHeight(4, lane[i & MASK]));

// ---- strike: a taxi against the four contract sizes, one victim in eight already down
const hit = newStrike(); const sizes = [0.1524, 2.4, 39, 392]; const closing = table(0, 40);
row('vehicleStrike', 20000, (i) => { vehicleStrike(T.mass, closing[i & MASK], 0.2 * closing[(i + 1) & MASK], 1, 0, sizes[i & 3], (i & 7) === 0, hit); return hit.felt; });

// ---- the proving ground itself
row('buildProvingGround()', 50, () => buildProvingGround().buildings.length);
row('new World(buildProvingGround())', 50, () => new World(buildProvingGround()).buildings.length);

const machine = { cpu: os.cpus()[0]?.model, cores: os.cpus().length, node: process.version };
const wide = Math.max(...rows.map((r) => r.name.length));
console.log(`physics primitives, microseconds per call (fastest batch in ${budgetMs} ms each)`);
for (const r of rows) console.log(`  ${r.name.padEnd(wide)}  ${r.us.toFixed(r.us < 10 ? 4 : 2).padStart(9)}   (${r.calls} calls)`);
console.log(`  ${machine.cpu} (${machine.cores} cores), node ${machine.node}; checksum ${sink.toExponential(6)}`);
const out = arg('out', '');
if (out) { mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); writeFileSync(out, JSON.stringify({ when: new Date().toISOString(), budgetMs, rows: rows.map((r) => ({ name: r.name, us: +r.us.toFixed(5), calls: r.calls })), machine }, null, 1)); }
