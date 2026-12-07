/**
 * Ground-vehicle micro-benchmark: what ONE stepChassis call costs, in microseconds, against CONFIG.physics.predictBudgetUs
 * (a client replays up to 10 ticks of its own vehicle per server tick, so one call must stay under that budget).
 *   npx tsx tools/bench/chassis.ts [--ms=300] [--out=file.json]
 * Cases: cruising on flat ground (no contacts: the floor of the cost), a Boise street (World queries for every wheel and
 * the box), pressed against a building at full throttle (pass A and B contacts every sub-step) and repeated 25 m/s
 * crashes into the parked cars (contacts, energy clamp, sweep guard). Every row is timed in batches for --ms
 * milliseconds and reports the FASTEST batch and the median batch: the machine is shared, the fastest is closest to
 * what the code costs, the median to what a busy server sees. wheelTelemetry and deployPose are timed too (one call
 * per drawn frame and one per use-key press). Inputs are scripted, the same on every run.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  World, type MapData, CONFIG, buildProvingGround, VEHICLE_KINDS, type PhysEnv, type GroundKind, type ChassisState, type ChassisDef, type DriveInput,
  chassisDef, makeChassis, stepChassis, newStepOut, wheelTelemetry, WHEEL_STRIDE, deployPose,
} from '@dr/shared';

const arg = (n: string, d: string) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const budgetMs = Number(arg('ms', '300'));
const budget = CONFIG.physics.predictBudgetUs;

const boiseMap = JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData;
const boise = new World(boiseMap), proving = new World(buildProvingGround());
const flat = new World({ ...buildProvingGround(), meta: { ...buildProvingGround().meta, radius: 4000 }, buildings: [], roads: [], areas: [], cars: [], trees: [], spawns: [], surf: [] });
const env = (w: World): PhysEnv => ({ world: w, destroyed: new Set<number>(), others: [], actors: [] });

interface Run { s: ChassisState; d: ChassisDef; env: PhysEnv; inp: DriveInput; tick: number }
function start(kind: GroundKind, w: World, x: number, z: number, yaw: number, speed: number): Run {
  const e = env(w), d = chassisDef(kind), s = makeChassis(d, x, z, yaw, e);
  s.engine = true; s.vx = -Math.sin(yaw) * speed; s.vz = -Math.cos(yaw) * speed;
  return { s, d, env: e, inp: { throttle: 0, steer: 0, hand: false }, tick: 0 };
}
const street = (i: number): [number, number, number] => { const p = boiseMap.spawns[i % boiseMap.spawns.length]; return [p[0], p[1], Math.atan2(-Math.cos(p[2]), -Math.sin(p[2]))]; };
function bigBuilding(): number { let best = 0, area = 0; for (const b of boise.buildings) { const a = (b.maxX - b.minX) * (b.maxZ - b.minZ); if (a > area && b.n === 4) { area = a; best = b.id; } } return best; }

interface Row { name: string; fast: number; median: number; calls: number; gate: boolean }
const rows: Row[] = []; let sink = 0;
function row(name: string, batch: number, gate: boolean, fn: () => number) {
  for (let i = 0; i < 4 * batch; i++) sink += fn(); // warm up the JIT, not measured
  const times: number[] = []; let calls = 0; const until = performance.now() + budgetMs;
  do {
    const t0 = performance.now(); let s = 0; for (let i = 0; i < batch; i++) s += fn();
    times.push(performance.now() - t0); sink += s; calls += batch;
  } while (performance.now() < until);
  times.sort((a, b) => a - b);
  rows.push({ name, fast: (times[0] * 1000) / batch, median: (times[times.length >> 1] * 1000) / batch, calls, gate });
}
const out = newStepOut();
const step = (r: Run, drive: (r: Run) => void) => { drive(r); stepChassis(r.s, r.d, r.inp, r.env, out); r.tick++; return r.s.px; };

for (const kind of ['taxi', 'car', 'moto'] as GroundKind[]) {
  const a = start(kind, flat, 0, 0, 0, 20);
  row(`${kind}: flat ground, full throttle, weaving`, 500, true, () => step(a, (r) => { r.inp.throttle = 1; r.inp.steer = (r.tick >> 5) & 1 ? 0.3 : -0.3; if (r.s.px * r.s.px + r.s.pz * r.s.pz > 9e6) { r.s.px = 0; r.s.pz = 0; } }));
  const b = start(kind, boise, ...street(3), 12);
  row(`${kind}: Boise street, half throttle, weaving`, 500, true, () => step(b, (r) => { r.inp.throttle = 0.5; r.inp.steer = (r.tick >> 6) & 1 ? 0.2 : -0.2; }));
  const p = start(kind, proving, 4, 80, 0, 10);
  row(`${kind}: proving ground, over the bumps`, 500, true, () => step(p, (r) => { r.inp.throttle = 0.3; if (r.s.pz < 10) { r.s.pz = 80; r.s.px = 4; } }));
}
{
  const g = boise.buildings[bigBuilding()];
  const w = start('taxi', boise, g.cx, g.maxZ + 3.5, 0, 0);
  row('taxi: pressed against a Boise building, full throttle (contacts every sub-step)', 500, true, () => step(w, (r) => { r.inp.throttle = 1; }));
  const c = start('taxi', proving, 40, -40, 0, 25);
  row('taxi: 25 m/s into the parked cars, again every 1.5 s (crash)', 450, true, () => step(c, (r) => {
    if (r.tick % 45 === 0) { Object.assign(r.s, makeChassis(r.d, 40, -40, 0, r.env)); r.s.engine = true; r.s.vz = -25; }
  }));
  const m = start('moto', proving, 40, -40, 0, 25);
  row('moto: 25 m/s into the parked cars, again every 1.5 s (crash, thrown)', 450, true, () => step(m, (r) => {
    if (r.tick % 45 === 0) { Object.assign(r.s, makeChassis(r.d, 40, -40, 0, r.env)); r.s.engine = true; r.s.vz = -25; }
  }));
}
{
  const t = start('taxi', boise, ...street(5), 10), tel = new Float32Array(4 * WHEEL_STRIDE);
  t.inp.throttle = 0.4; t.inp.steer = 0.2;
  row('wheelTelemetry, taxi on a Boise street', 2000, false, () => wheelTelemetry(t.s, t.d, t.inp, t.env, tel));
  const pose = { x: 0, y: 0, z: 0, yaw: 0 }, e = env(boise); let i = 0;
  row('deployPose, car, at Boise spawns', 2000, false, () => { const p = boiseMap.spawns[i++ % boiseMap.spawns.length]; return deployPose(VEHICLE_KINDS.indexOf('car'), p[0], p[1], 1.4, p[2], 0, e, pose); });
}

const machine = { cpu: os.cpus()[0]?.model, cores: os.cpus().length, node: process.version };
const wide = Math.max(...rows.map((r) => r.name.length));
console.log(`ground vehicles, microseconds per call (fastest / median batch in ${budgetMs} ms each); stepChassis budget ${budget} us`);
let fail = 0;
for (const r of rows) {
  const verdict = !r.gate ? '' : r.median <= budget ? '  ok' : '  OVER BUDGET'; if (r.gate && r.median > budget) fail++;
  console.log(`  ${r.name.padEnd(wide)}  ${r.fast.toFixed(2).padStart(8)}  ${r.median.toFixed(2).padStart(8)}   (${r.calls} calls)${verdict}`);
}
console.log(`  ${machine.cpu} (${machine.cores} cores), node ${machine.node}; checksum ${sink.toExponential(6)}`);
const file = arg('out', '');
if (file) { mkdirSync(path.dirname(path.resolve(file)), { recursive: true }); writeFileSync(file, JSON.stringify({ when: new Date().toISOString(), budgetMs, budgetUs: budget, rows, machine }, null, 1)); }
process.exitCode = fail ? 1 : 0;
