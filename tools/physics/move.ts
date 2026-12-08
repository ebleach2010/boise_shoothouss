/**
 * Movement v2 (shared/src/sim.ts, stepPlayer2) measured. Three reports, each at the four contract sizes:
 *   npx tsx tools/physics/move.ts [--ms=200] [--out=file.json]
 *       COST: microseconds per call on Boise and on the proving ground, next to v1's stepPlayer on the same inputs.
 *   npx tsx --expose-gc tools/physics/move.ts --alloc [--steps=200000]
 *       ALLOCATION: what the heap gains over that many steps, on open ground (the step's own code), on the two maps
 *       (the step plus the World queries it calls) and for those World queries alone. `kept` is what survives a full
 *       collection: the step creates no object, so it stays near zero. `made` is short-lived garbage, and V8 makes
 *       some for any code that hands a fractional number to a function it did not inline (16 B per number, a boxed
 *       double): v1's stepPlayer is listed next to it as the measure of that. The rest on the real maps is
 *       World.gather (it empties and refills its lists and sorts them) and World.collideCircle.
 *   npx tsx tools/physics/move.ts --feel
 *       HANDLING on open flat ground: time to speed, stopping distance, turn, roll, dive, stamina.
 * The driver is a restless player from a fixed generator: a new heading every two seconds, mostly forward, sprinting
 * three quarters of the time, a roll or dive now and then, some cover and sneaking, and a knock every ten seconds as
 * the server would deliver one. Cost rows replay the same 3000 steps in every batch and report the FASTEST batch (the
 * machine is shared; the least disturbed run is the closest to what the code costs).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  World, CONFIG, DT, MODE, MM, buildProvingGround, makeMoveState, emptyInput, newMoveOut, newMoveContact, stepPlayer, stepPlayer2, probeCircle, applyKnock,
  playerSpeed, playerRadius, sprintSpeed, type MapData, type MoveState2, type Nearby,
} from '@dr/shared';

const arg = (n: string, d: string) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const flag = (n: string) => process.argv.includes('--' + n);
const HEIGHTS = [0.1524, 2.4, 39, 392], NONE = new Set<number>(), TAU = Math.PI * 2;
const boise = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const proving = new World(buildProvingGround());
for (const w of [boise, proving]) for (const b of w.buildings) if (b.doorEdges) w.getInterior(b); // rooms are generated on first use and kept: not a cost of a step
const open = new World({ meta: { name: 'open', radius: 1e5, source: '', license: '', seed: 0, tallest: { i: 0, h: 0, n: '' }, center: { lon: 0, lat: 0, label: '' } }, buildings: [], roads: [], areas: [], waterways: [], cars: [], trees: [], spawns: [[0, 0, 0]] });
/** Where a character of each size starts: a downtown street on Boise; on the proving ground the crash lane between the parked cars and the wall, giants in the arena. */
const startOf = (w: World, h: number): [number, number] => (w === boise ? [boise.map.spawns[0][0], boise.map.spawns[0][1]] : w === proving ? (h > 100 ? [0, -270] : [40, -95]) : [0, 0]);

// ---- the driver: allocates nothing, so the allocation report sees the step alone
let seed = 1; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const inp = emptyInput(), out = newMoveOut(), SCENARIO = 3000;
function pilot(t: number) {
  if ((t & 63) === 0) { inp.yaw = rnd() * TAU - Math.PI; inp.cover = rnd() < 0.12; inp.sneak = rnd() < 0.08; inp.sprint = rnd() < 0.75; inp.mx = rnd() < 0.3 ? (rnd() < 0.5 ? -1 : 1) : 0; inp.my = rnd() < 0.9 ? 1 : -1; }
  inp.roll = rnd() < 1 / 45; inp.seq = t;
}
function reset(p: MoveState2, w: World) {
  const s = startOf(w, p.h); p.x = s[0]; p.z = s[1]; p.yaw = 0; p.cover = null; p.rampage = false; p.peek = 0; p.moving = 0;
  p.vx = 0; p.vz = 0; p.mode = 0; p.mt = 0; p.dirQ = 0; p.stam = 1; p.stamT = 0; p.rollBuf = 0; p.rollCd = 0; p.sprintT = 0; p.spd = 1; p.mods = 0; p.ph = 0; p.braceT = 0; p.downT = 0;
  seed = 1;
}
function runV2(p: MoveState2, w: World, steps: number): number {
  const ps = playerSpeed(p.h); let s = 0;
  for (let t = 0; t < steps; t++) {
    pilot(t); stepPlayer2(p, inp, DT, w, NONE, undefined, out); s += p.x;
    if (t % 300 === 299) applyKnock(p, (t & 1 ? -3 : 3) * ps, ps, 40);
  }
  return s;
}
function runV1(p: MoveState2, w: World, steps: number): number {
  let s = 0; for (let t = 0; t < steps; t++) { pilot(t); stepPlayer(p, inp, DT, w, NONE); s += p.x; } return s;
}

// ---- cost
function cost() {
  const budgetMs = Number(arg('ms', '200')); const rows: { name: string; us: number; calls: number }[] = []; let sink = 0;
  const near: Nearby = { b: [], c: [], t: [] };
  const row = (name: string, calls: number, batch: () => number) => {
    sink += batch(); let best = Infinity, n = 0; const until = performance.now() + budgetMs;
    do { const t0 = performance.now(); const s = batch(); const ms = performance.now() - t0; sink += s; n += calls; if (ms < best) best = ms; } while (performance.now() < until);
    rows.push({ name, us: (best * 1000) / calls, calls: n });
  };
  row('driver only (the input generator)', SCENARIO, () => { seed = 1; let s = 0; for (let t = 0; t < SCENARIO; t++) { pilot(t); s += inp.yaw; } return s; });
  for (const [name, w] of [['Boise', boise], ['proving', proving]] as [string, World][]) for (const h of HEIGHTS) {
    const p = makeMoveState(h), ct = newMoveContact(), r = playerRadius(h), s0 = startOf(w, h);
    row(`stepPlayer2, h ${h}, ${name}`, SCENARIO, () => { reset(p, w); return runV2(p, w, SCENARIO); });
    row(`stepPlayer (v1), h ${h}, ${name}`, SCENARIO, () => { reset(p, w); return runV1(p, w, SCENARIO); });
    row(`probeCircle, h ${h}, ${name}`, SCENARIO, () => { seed = 1; let s = 0; for (let t = 0; t < SCENARIO; t++) { probeCircle(w, s0[0] + (rnd() - 0.5) * 60, s0[1] + (rnd() - 0.5) * 60, r, h, NONE, ct); s += ct.depth; } return s; });
    row(`  of which World.gather, h ${h}, ${name}`, SCENARIO, () => { seed = 1; let s = 0; for (let t = 0; t < SCENARIO; t++) { const x = s0[0] + (rnd() - 0.5) * 60, z = s0[1] + (rnd() - 0.5) * 60; s += w.gather(x - r, z - r, x + r, z + r, near).b.length; } return s; });
  }
  const machine = { cpu: os.cpus()[0]?.model, cores: os.cpus().length, node: process.version }; const wide = Math.max(...rows.map((r) => r.name.length));
  console.log(`movement v2, microseconds per call (fastest batch of ${SCENARIO} steps in ${budgetMs} ms each)`);
  for (const r of rows) console.log(`  ${r.name.padEnd(wide)}  ${r.us.toFixed(r.us < 10 ? 3 : 1).padStart(8)}   (${r.calls} calls)`);
  const worst = Math.max(...rows.filter((r) => r.name.startsWith('stepPlayer2')).map((r) => r.us));
  console.log(`  slowest stepPlayer2 row: ${worst.toFixed(1)} us = ${((worst / (CONFIG.bench.tickBudgetMs * 1000)) * 100).toFixed(2)} % of the ${CONFIG.bench.tickBudgetMs} ms tick budget per player step`);
  console.log(`  ${machine.cpu} (${machine.cores} cores), node ${machine.node}; checksum ${sink.toExponential(6)}`);
  const file = arg('out', '');
  if (file) { mkdirSync(path.dirname(path.resolve(file)), { recursive: true }); writeFileSync(file, JSON.stringify({ when: new Date().toISOString(), budgetMs, rows: rows.map((r) => ({ name: r.name, us: +r.us.toFixed(4), calls: r.calls })), machine }, null, 2)); console.log('  written to ' + file); }
}

// ---- allocation
function alloc() {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) { console.error('run with --expose-gc:  npx tsx --expose-gc tools/physics/move.ts --alloc'); process.exit(1); }
  const steps = Number(arg('steps', '200000')), CHUNK = 1000; const used = () => process.memoryUsage().heapUsed;
  /**
   * Runs `fn` for `steps` calls in chunks. `kept` = heap in use after a full collection, after minus before: what the
   * run left behind. `made` = bytes allocated per call: the heap only grows between collections, so the growth of
   * every chunk no collection fell into is what that chunk allocated (the reading itself costs a little: see the
   * empty-loop row).
   */
  const measure = (name: string, fn: (t: number) => void) => {
    for (let t = 0; t < 20000; t++) fn(t);                         // let the JIT settle first: compiling allocates
    gc(); const before = used(); let grown = 0, counted = 0;
    for (let c = 0; c < steps / CHUNK; c++) {
      const a = used(); for (let t = 0; t < CHUNK; t++) fn(c * CHUNK + t); const d = used() - a;
      if (d >= 0) { grown += d; counted += CHUNK; }
    }
    gc(); const kept = used() - before;
    console.log(`  ${name.padEnd(46)} kept ${String(kept).padStart(8)} B   made ${(grown / counted).toFixed(2).padStart(8)} B per call   (${counted} of ${steps} calls in chunks without a collection)`);
  };
  console.log(`movement v2 allocation over ${steps} calls (node ${process.version})`);
  measure('empty loop (the driver and the heap reading)', (t) => { pilot(t); });
  const near: Nearby = { b: [], c: [], t: [] }, pos = { x: 0, z: 0 }, opts = {};
  for (const [name, w] of [['open ground', open], ['proving', proving], ['Boise', boise]] as [string, World][]) for (const h of HEIGHTS) {
    const p = makeMoveState(h), ps = playerSpeed(h); reset(p, w);
    measure(`stepPlayer2 + knocks, h ${h}, ${name}`, (t) => { pilot(t); stepPlayer2(p, inp, DT, w, NONE, undefined, out); if (t % 300 === 299) applyKnock(p, (t & 1 ? -3 : 3) * ps, ps, 40); });
    if (w === open) { reset(p, w); measure(`  stepPlayer (v1), h ${h}, ${name}`, (t) => { pilot(t); stepPlayer(p, inp, DT, w, NONE); }); continue; }
    const r = playerRadius(h), s = startOf(w, h); // the World calls one sub-step makes, at the same kind of place
    measure(`  World.gather alone, h ${h}, ${name}`, (t) => { const x = s[0] + ((t * 7) % 60) - 30, z = s[1] + ((t * 13) % 60) - 30; w.gather(x - r, z - r, x + r, z + r, near); });
    measure(`  World.collideCircle alone, h ${h}, ${name}`, (t) => { pos.x = s[0] + ((t * 7) % 60) - 30; pos.z = s[1] + ((t * 13) % 60) - 30; w.collideCircle(pos, r, h, opts); });
  }
}

// ---- handling
function feel() {
  const M = CONFIG.move, speed = (p: MoveState2) => Math.sqrt(p.vx * p.vx + p.vz * p.vz);
  const go = (p: MoveState2, i: Partial<typeof inp>) => stepPlayer2(p, { ...emptyInput(), ...i }, DT, open, NONE, undefined, out);
  const until = (p: MoveState2, i: Partial<typeof inp>, done: () => boolean) => { let n = 0; while (!done() && n < 2000) { go(p, i); n++; } return n; };
  const RUN = { my: 1 }, SPRINT = { my: 1, sprint: true }; const f = (v: number, d = 2) => v.toFixed(d);
  console.log('movement v2 on open flat ground (ticks are 1/30 s; h = body height)');
  for (const h of HEIGHTS) {
    const ps = playerSpeed(h), vs = sprintSpeed(h), mk = () => makeMoveState(h);
    let p = mk(); const tRun = until(p, RUN, () => speed(p) >= ps), dRun = -p.z;
    p = mk(); const tSprint = until(p, SPRINT, () => speed(p) >= vs * 0.999999);
    p = mk(); until(p, RUN, () => speed(p) >= ps); let z = p.z; const tStop = until(p, {}, () => speed(p) === 0), dStop = z - p.z;
    p = mk(); until(p, SPRINT, () => speed(p) >= vs * 0.999999); z = p.z; const tStopS = until(p, {}, () => speed(p) === 0), dStopS = z - p.z;
    p = mk(); until(p, RUN, () => speed(p) >= ps); const tRev = until(p, { my: -1 }, () => p.vz >= ps);
    p = mk(); until(p, RUN, () => speed(p) >= ps); const tTurn = until(p, { mx: 1 }, () => p.vx >= ps && p.vz === 0);
    p = mk(); go(p, { roll: true }); until(p, {}, () => p.mode !== MODE.roll); const dRoll = -p.z + p.vz * DT; until(p, {}, () => speed(p) === 0); const dRollAll = -p.z;
    p = mk(); until(p, SPRINT, () => p.sprintT >= M.dive.minSprintTicks); z = p.z; go(p, { ...SPRINT, roll: true }); const vDive = speed(p);
    until(p, {}, () => p.mode !== MODE.dive); const dDive = z - p.z, tDive = until(p, {}, () => p.mode === MODE.normal) + M.dive.airTicks + M.dive.slideTicks;
    p = mk(); const tEmpty = until(p, SPRINT, () => (p.mods & MM.noSprint) !== 0), tLatch = until(p, SPRINT, () => (p.mods & MM.noSprint) === 0), tFull = until(p, RUN, () => p.stam === 1);
    console.log(`  h ${h} m (radius ${f(playerRadius(h), 3)} m, run ${f(ps, 3)} m/s):`);
    console.log(`    run speed in ${tRun} ticks over ${f(dRun)} m (${f(dRun / h)} h); sprint ${f(vs)} m/s = ${f(vs / ps)} x run, reached in ${tSprint} ticks`);
    console.log(`    stop from a run: ${tStop} ticks, ${f(dStop, 3)} m (${f(dStop / h)} h); from a sprint: ${tStopS} ticks, ${f(dStopS, 3)} m (${f(dStopS / h)} h)`);
    console.log(`    reversal at a run: ${tRev} ticks; quarter turn: ${tTurn} ticks`);
    console.log(`    roll: ${f(dRoll)} m (${f(dRoll / h)} h) in its ${M.roll.ticks} ticks, ${f(dRollAll)} m (${f(dRollAll / h)} h) to rest with the stick released`);
    console.log(`    dive: launched at ${f(vDive)} m/s (${f(vDive / ps)} x run), ${f(dDive)} m (${f(dDive / h)} h), back on the feet ${tDive} ticks after the press`);
    console.log(`    stamina: empty after ${f(tEmpty * DT, 1)} s of sprint, no sprint for the next ${f(tLatch * DT, 1)} s, full again ${f(tFull * DT, 1)} s after that`);
  }
}

if (flag('alloc')) alloc(); else if (flag('feel')) feel(); else cost();
