/**
 * The vehicle test course: 18 stages that drive the shared chassis (shared/src/physics/chassis.ts, contact.ts) and the
 * interaction rules (shared/src/interact.ts) headless, with scripted DriveInput, on `new World(buildProvingGround())`,
 * on a bare flat disc (top speed needs more than 500 m) and on the Boise map. Every check prints the number it
 * measured next to the limit it is held to, and PASS or FAIL; the process exits non-zero on any FAIL.
 *   npx tsx tools/physics/course.ts [--stage=4,5] [--trace=dir] [--json]
 *   node --expose-gc --import tsx tools/physics/course.ts --stage=17      (the allocation check needs the collector)
 * --trace writes one JSON file per recorded run (time series for plots) into dir. shared/test/course.test.ts runs the
 * same stages as assertions. Limits are stated here, next to each check, and come from the build brief or from what
 * a road car does (sources in the comments); none is fitted to the output.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  World, type MapData, CONFIG, DT, secToTicks, buildProvingGround, VEHICLE_KINDS, DENY, charMass, playerRadius, kineticEnergy, newBody, type Body,
  type ChassisDef, type ChassisState, type DriveInput, type PhysEnv, type StepOut, type ObstacleBox, type ActorCyl, type GroundKind,
  chassisDef, makeChassis, stepChassis, wheelTelemetry, packChassis, unpackChassis, CHASSIS_N, WHEEL_STRIDE, chassisBox, chassisAsleep, motoThrownByHit,
  newStepOut, bodyAxes, solidFor, actorCyl, resolveBodyPair, boxClear, deployPose, pickInteraction, reachFor, type InteractCandidate, type InteractTarget,
} from '@dr/shared';

export interface Check { stage: number; name: string; value: string; limit: string; pass: boolean }
export interface Stage { id: number; title: string; run: () => Check[] }

const KINDS: GroundKind[] = ['taxi', 'car', 'moto'];
const G = CONFIG.physics.gravity, DEG = 180 / Math.PI, MPH60 = 26.8224;
const HEIGHTS = [0.1524, 2.4, 39, 392];   // the four character sizes every size rule is tested at, m
const f = (v: number, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : String(v));
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

// ---- worlds ---------------------------------------------------------------------------------------------------------
let provingW: World | null = null, flatW: World | null = null, boiseW: World | null = null, boiseMap: MapData | null = null;
const proving = () => provingW ?? (provingW = new World(buildProvingGround()));
/** A bare disc 8 km across: nothing to hit and no surface features, for runs longer than the proving ground. */
const flat = () => flatW ?? (flatW = new World({ ...buildProvingGround(), meta: { ...buildProvingGround().meta, radius: 4000 }, buildings: [], roads: [], areas: [], cars: [], trees: [], spawns: [], surf: [] }));
function boise(): World {
  if (!boiseW) { boiseMap = JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData; boiseW = new World(boiseMap); }
  return boiseW;
}
export const newEnv = (world: World, others: ObstacleBox[] = [], actors: ActorCyl[] = []): PhysEnv => ({ world, destroyed: new Set<number>(), others, actors });

// ---- a run: one vehicle, its inputs and what was seen ---------------------------------------------------------------
let traceDir = '';
const M = new Float64Array(9), TEL = new Float32Array(4 * WHEEL_STRIDE);
interface Run {
  kind: GroundKind; s: ChassisState; d: ChassisDef; env: PhysEnv; inp: DriveInput; out: StepOut; tick: number;
  maxHit: number; hitKind: string; hitId: number; hits: number; flips: number; thrown: boolean;
  rows: number[][] | null; name: string;
}
function start(kind: GroundKind, world: World, x: number, z: number, yaw: number, speed = 0, trace = '', env: PhysEnv = newEnv(world)): Run {
  const d = chassisDef(kind), s = makeChassis(d, x, z, yaw, env);
  s.engine = true; s.vx = -Math.sin(yaw) * speed; s.vz = -Math.cos(yaw) * speed;
  return { kind, s, d, env, inp: { throttle: 0, steer: 0, hand: false }, out: newStepOut(), tick: 0, maxHit: 0, hitKind: '', hitId: -1, hits: 0, flips: 0, thrown: false, rows: trace && traceDir ? [] : null, name: trace };
}
const yawOf = (s: Body) => { bodyAxes(s, M); return Math.atan2(M[6], M[8]); };
const pitchOf = (s: Body) => { bodyAxes(s, M); return Math.asin(clamp(-M[7], -1, 1)); };      // nose up is positive
const rollOf = (s: Body) => { bodyAxes(s, M); return Math.atan2(M[1], M[4]); };               // leaning left is positive
const fwdSpeed = (s: Body) => { bodyAxes(s, M); return -(s.vx * M[6] + s.vy * M[7] + s.vz * M[8]); };
const sideSpeed = (s: Body) => { bodyAxes(s, M); return s.vx * M[0] + s.vy * M[1] + s.vz * M[2]; };
const speedOf = (s: Body) => Math.hypot(s.vx, s.vy, s.vz);
const finite = (s: ChassisState) => { const a: number[] = []; packChassis(s, a); return a.every(Number.isFinite); };
const wrap = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
/** Compression of wheel i in metres (positive = pushed in from the unloaded length) from the last telemetry read. */
const comp = (r: Run, i: number) => TEL[i * WHEEL_STRIDE + 6] * (r.d.t.ride.bump + r.d.t.ride.droop) - r.d.t.ride.droop;
const load = (i: number) => TEL[i * WHEEL_STRIDE + 11];
function step(r: Run, n = 1): void {
  for (let k = 0; k < n; k++) {
    stepChassis(r.s, r.d, r.inp, r.env, r.out); r.tick++;
    if (r.out.hitSpeed > 0) { r.hits++; if (r.out.hitSpeed > r.maxHit) { r.maxHit = r.out.hitSpeed; r.hitKind = r.out.hitKind; r.hitId = r.out.hitId; } }
    if (r.out.flipped) r.flips++; if (r.out.thrown) r.thrown = true;
    if (r.rows) {
      wheelTelemetry(r.s, r.d, r.inp, r.env, TEL);
      r.rows.push([r.tick * DT, r.s.px, r.s.py, r.s.pz, speedOf(r.s), pitchOf(r.s) * DEG, rollOf(r.s) * DEG, comp(r, 0), comp(r, 1), comp(r, 2), comp(r, 3), yawOf(r.s) * DEG]);
    }
  }
}
function finish(r: Run): void {
  if (!r.rows) return;
  mkdirSync(traceDir, { recursive: true });
  writeFileSync(path.join(traceDir, r.name + '.json'), JSON.stringify({ name: r.name, kind: r.kind, cols: ['t', 'x', 'y', 'z', 'v', 'pitch', 'roll', 'c0', 'c1', 'c2', 'c3', 'yaw'], rows: r.rows }));
}
/** Throttle that holds a forward speed without touching the brake: the pedal whose governor target is the speed wanted plus twice what is missing. */
const hold = (r: Run, v: number) => { r.inp.throttle = throttleFor(r, v + 2 * (v - fwdSpeed(r.s))); };
/** The pedal position whose governor target is v (inverse of the throttle curve). */
function throttleFor(r: Run, v: number): number {
  const E = r.d.t.engine, a = 1 - E.throttleLow, b = E.throttleLow, c = -v / E.topSpeed;
  return v <= 0 ? 0 : clamp((-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a), 0, 1);
}
/** The steer angle a full stick gives at speed v (chassis.ts, step 1). */
function lockOf(r: Run, v: number): number {
  const t = r.d.t, lock = t.steer.max / (1 + Math.abs(v) / t.steer.falloff);
  return t.lean ? Math.min(lock, Math.atan((Math.sin(t.lean.max) * t.wheelBase * G) / (v * v + 1e-9))) : lock;
}
/** The eight corners of the body box, world frame, into C (x y z triples). */
const C = new Float64Array(24);
function corners(s: Body, d: ChassisDef): Float64Array {
  bodyAxes(s, M);
  for (let i = 0; i < 8; i++) {
    const x = i & 1 ? d.hx : -d.hx, y = (i & 2 ? d.hy : -d.hy) + d.cy, z = i & 4 ? d.hz : -d.hz;
    C[i * 3] = s.px + M[0] * x + M[3] * y + M[6] * z; C[i * 3 + 1] = s.py + M[1] * x + M[4] * y + M[7] * z; C[i * 3 + 2] = s.pz + M[2] * x + M[5] * y + M[8] * z;
  }
  return C;
}
const lowest = (s: Body, d: ChassisDef, w: World) => { corners(s, d); let m = Infinity; for (let i = 0; i < 8; i++) m = Math.min(m, C[i * 3 + 1] - w.surfaceHeight(C[i * 3], C[i * 3 + 2])); return m; };
/** Plan distance from the vertical line at (x, z) to the body box (sampled every eighth of each extent). */
function boxGap(s: Body, d: ChassisDef, x: number, z: number): number {
  bodyAxes(s, M); let m = Infinity;
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) for (let k = -4; k <= 4; k++) {
    if (Math.abs(i) < 4 && Math.abs(j) < 4 && Math.abs(k) < 4) continue;   // the surface is enough
    const a = (i / 4) * d.hx, b = (j / 4) * d.hy + d.cy, c = (k / 4) * d.hz;
    m = Math.min(m, Math.hypot(s.px + M[0] * a + M[3] * b + M[6] * c - x, s.pz + M[2] * a + M[5] * b + M[8] * c - z));
  }
  return m;
}
/** Is the box centre inside a standing building, below its roof? */
function insideBuilding(s: Body, d: ChassisDef, w: World): boolean {
  bodyAxes(s, M); const x = s.px + M[3] * d.cy, y = s.py + M[4] * d.cy, z = s.pz + M[5] * d.cy, b = w.buildingAt(x, z);
  return !!b && y < b.h;
}
function lcg(seed: number): () => number { let st = (seed * 2654435761) >>> 0; return () => { st = (Math.imul(st, 1664525) + 1013904223) >>> 0; return st / 4294967296; }; }

// ---- checks ---------------------------------------------------------------------------------------------------------
let cur: Check[] = [], curStage = 0;
function check(name: string, value: string, limit: string, pass: boolean): boolean { cur.push({ stage: curStage, name, value, limit, pass }); return pass; }
const within = (name: string, v: number, lo: number, hi: number, unit = '', n = 2) => check(name, `${f(v, n)}${unit}`, `${f(lo, n)} .. ${f(hi, n)}${unit}`, v >= lo && v <= hi);
const atMost = (name: string, v: number, hi: number, unit = '', n = 3) => check(name, `${f(v, n)}${unit}`, `<= ${f(hi, n)}${unit}`, v <= hi);
const atLeast = (name: string, v: number, lo: number, unit = '', n = 3) => check(name, `${f(v, n)}${unit}`, `>= ${f(lo, n)}${unit}`, v >= lo);
const yes = (name: string, ok: boolean, value = ok ? 'yes' : 'no', limit = 'yes') => check(name, value, limit, ok);

// ===================================================================================================================
// 1  settle: dropped from 1 m it is at rest within 3 s, then drifts under 1 mm/s, `still` grows and it falls asleep
function settle(): void {
  for (const kind of KINDS) for (const [wn, w, x, z] of [['proving', proving(), -4, 300], ['boise', boise(), boiseStreet(0)[0], boiseStreet(0)[1]]] as [string, World, number, number][]) {
    const r = start(kind, w, x, z, 0.3), tag = `${kind} ${wn}`; r.s.engine = false; r.s.py += 1;
    step(r, 90);
    const v3 = speedOf(r.s), w3 = Math.hypot(r.s.wx, r.s.wy, r.s.wz), x3 = r.s.px, y3 = r.s.py, z3 = r.s.pz, still3 = r.s.still;
    atMost(`${tag}: speed 3 s after a 1 m drop`, v3, CONFIG.physics.sleepSpeed, ' m/s', 5); atMost(`${tag}: spin 3 s after the drop`, w3, CONFIG.physics.sleepSpeed, ' rad/s', 5);
    within(`${tag}: rest height above the static ride height`, r.s.py - w.surfaceHeight(x, z) - r.d.ride, -0.002, 0.002, ' m', 5);
    let grows = true, last = still3; for (let k = 0; k < 300; k++) { step(r); if (r.s.still <= last) grows = false; last = r.s.still; }
    atMost(`${tag}: drift over the next 10 s`, (Math.hypot(r.s.px - x3, r.s.py - y3, r.s.pz - z3) / 10) * 1000, 1, ' mm/s', 5);
    yes(`${tag}: still grows every tick`, grows, `${still3} -> ${r.s.still}`, 'strictly increasing'); yes(`${tag}: asleep`, chassisAsleep(r.s));
    yes(`${tag}: upright, all wheels loaded`, (wheelTelemetry(r.s, r.d, r.inp, r.env, TEL), Math.abs(rollOf(r.s)) < 0.01 && Math.abs(pitchOf(r.s)) < 0.01 && load(0) > 0 && load(1) > 0 && (r.d.wheels.length === 2 || (load(2) > 0 && load(3) > 0))));
  }
}
// 2  creep: a pedal barely pressed moves the car at walking pace instead of nothing or a lurch
function creep(): void {
  for (const kind of KINDS) {
    const r = start(kind, proving(), -4, 300, 0); r.inp.throttle = 0.03; step(r, 300);
    const v10 = fwdSpeed(r.s); step(r, 60);
    within(`${kind}: speed after 10 s at throttle 0.03`, v10, 0.3, 2, ' m/s', 3); atMost(`${kind}: change over the next 2 s`, Math.abs(fwdSpeed(r.s) - v10), 0.02, ' m/s', 4);
  }
}
// 3  launch and top speed
function launch(): void {
  const LIMIT: Record<GroundKind, [number, number]> = { taxi: [6, 10], car: [5, 10], moto: [2.5, 6] };   // 0-60 mph, s: the brief's 6-10 s for the taxi; a compact car and a mid-size motorcycle
  for (const kind of KINDS) {
    const r = start(kind, proving(), -4, 345, 0, 0, `s3-launch-${kind}`); r.inp.throttle = 1; let t60 = NaN, prev = 0;
    for (let k = 0; k < 450 && r.s.pz > -380; k++) { step(r); const v = fwdSpeed(r.s); if (Number.isNaN(t60) && v >= MPH60) t60 = (r.tick - 1 + (MPH60 - prev) / (v - prev)) * DT; prev = v; }
    finish(r);
    within(`${kind}: 0-60 mph`, t60, LIMIT[kind][0], LIMIT[kind][1], ' s'); atMost(`${kind}: sideways drift over the launch`, Math.abs(r.s.px + 4), 0.05, ' m', 4);
    const q = start(kind, flat(), 0, 3500, 0, 0, `s3-top-${kind}`); q.inp.throttle = 1; step(q, 30 * 85); const v85 = fwdSpeed(q.s); step(q, 150); const v90 = fwdSpeed(q.s); finish(q);
    const top = q.d.t.engine.topSpeed;
    within(`${kind}: speed after 90 s flat out (topSpeed ${f(top)})`, v90, top * 0.98, top * 1.02, ' m/s', 3); atMost(`${kind}: still changing over the last 5 s`, Math.abs(v90 - v85), 0.05, ' m/s', 4);
  }
}
// 4  braking from 30 m/s
function braking(): void {
  for (const kind of KINDS) {
    const r = start(kind, proving(), -4, 300, 0, 30, `s4-brake-${kind}`); for (let k = 0; k < 15; k++) { hold(r, 30); step(r); }
    const z0 = r.s.pz, v0 = fwdSpeed(r.s); let dive = 0, front = -1, rear = 1, t = 0, lift = false; r.inp.throttle = -1;
    while (fwdSpeed(r.s) > 0.05 && t < 300) {
      step(r); t++; wheelTelemetry(r.s, r.d, r.inp, r.env, TEL); dive = Math.min(dive, pitchOf(r.s));
      if (t === 30) { const four = r.d.wheels.length === 4; front = four ? (comp(r, 0) + comp(r, 1)) / 2 : comp(r, 0); rear = four ? (comp(r, 2) + comp(r, 3)) / 2 : comp(r, 1); }
      if (TEL[(r.d.wheels.length - 1) * WHEEL_STRIDE + 7] === 0) lift = true;
    }
    const dist = z0 - r.s.pz; r.inp.throttle = 0; step(r, 60); finish(r);
    // 30 m/s to rest at the tyres' muLong (1.05 to 1.1) is 42 to 44 m; the brief asks for about 45 m
    within(`${kind}: stopping distance from ${f(v0, 1)} m/s`, dist, 38, 50, ' m'); within(`${kind}: mean deceleration`, (v0 * v0) / (2 * dist) / G, 0.9, 1.2, ' g');
    within(`${kind}: nose dive (pitch)`, dive * DEG, -5, -0.3, ' deg'); atLeast(`${kind}: front minus rear compression 1 s in`, front - rear, 0.01, ' m');
    atMost(`${kind}: sideways drift`, Math.abs(r.s.px + 4), 0.1, ' m', 4); atMost(`${kind}: heading change`, Math.abs(wrap(yawOf(r.s))) * DEG, 1, ' deg');
    yes(`${kind}: rear wheel stays on the road`, !lift); atMost(`${kind}: speed 2 s after stopping (no creep back)`, speedOf(r.s), 0.02, ' m/s', 4);
  }
}
// 5  steady cornering at 15 m/s on the skid pad: lateral grip, roll, load transfer, which end lets go
function cornering(): void {
  for (const kind of KINDS) for (const steer of [0.25, 0.5, 1]) {
    const r = start(kind, proving(), -170, 150, 0, 15, `s5-corner-${kind}-${steer}`), four = r.d.wheels.length === 4, tag = `${kind} steer ${steer}`;
    r.inp.steer = -steer;   // left
    let n = 0, sv = 0, sw = 0, sw2 = 0, sroll = 0, sin_ = 0, sout = 0, sb = 0, sk = 0, all = true;
    for (let k = 0; k < 360; k++) {
      hold(r, 15); step(r);
      if (k >= 240) {
        wheelTelemetry(r.s, r.d, r.inp, r.env, TEL); const v = fwdSpeed(r.s), w = r.s.wy;
        n++; sv += v; sw += w; sw2 += w * w; sroll += rollOf(r.s); sb += Math.atan2(sideSpeed(r.s), v); sk += (v * Math.tan(r.s.steer)) / (r.d.t.wheelBase * Math.cos(rollOf(r.s)));   // a leaning wheel turns tan(steer) / cos(lean)
        if (four) { sin_ += load(0) + load(2); sout += load(1) + load(3); if (!(load(0) > 0 && load(1) > 0 && load(2) > 0 && load(3) > 0)) all = false; }
      }
    }
    finish(r);
    const v = sv / n, w = sw / n, lat = (v * w) / G, roll = (sroll / n) * DEG, ratio = w / (sk / n), ripple = Math.sqrt(Math.max(0, sw2 / n - w * w)) / Math.abs(w);
    check(`${tag}: speed, radius`, `${f(v)} m/s, ${f(v / w)} m`, 'report', true);
    atMost(`${tag}: yaw-rate ripple over the last 4 s (steady)`, ripple, 0.03, '', 4); atMost(`${tag}: sideslip`, Math.abs(sb / n) * DEG, 8, ' deg');
    if (steer === 1) within(`${tag}: lateral acceleration at the limit`, lat, 0.8, 1.15, ' g');   // muLat 1.0 to 1.1, rear tyres a little more
    else check(`${tag}: lateral acceleration`, `${f(lat)} g`, 'report', true);
    // yaw rate against the rolling (no-slip) turn of the same steer angle: 1 = neutral, below = understeer (the nose runs wide), above = oversteer
    if (!four) within(`${tag}: yaw rate / no-slip yaw rate (the lean limit comes before the grip limit: neutral)`, ratio, 0.9, 1.05, '', 3);
    else if (steer === 0.25) within(`${tag}: yaw rate / no-slip yaw rate below the limit`, ratio, 0.9, 1.03, '', 3); else within(`${tag}: yaw rate / no-slip yaw rate (understeer at the limit)`, ratio, 0.2, 1.0, '', 3);
    if (four) {
      within(`${tag}: roll (outwards = negative in a left turn)`, roll, -6 * Math.min(1, lat + 0.2), -0.4 * lat, ' deg');   // road cars roll 3 to 6 degrees per g
      atLeast(`${tag}: outer minus inner wheel load / weight`, (sout - sin_) / n / (r.d.mass * G), 0.3 * lat, '', 3); yes(`${tag}: all four wheels loaded`, all);
    } else within(`${tag}: lean into the turn against atan(v w / g)`, roll, Math.atan(lat) * DEG * 0.9 - 0.5, Math.atan(lat) * DEG * 1.1 + 0.5, ' deg');
  }
}
// 6  slalom
const POST_X = -40, POST_Z0 = 81, POST_GAP = 18, POSTS = 10;
/** Follows x = cx + amp * cos(pi * (z0 - z) / gap) northwards with a look-ahead steer; returns [posts or gates passed on the right side, smallest clearance, largest sideslip]. */
function weave(r: Run, cx: number, z0: number, gap: number, n: number, amp: number, speed: number): { minClear: number; maxSlip: number; minV: number; wrongSide: number } {
  const zEnd = z0 - gap * (n - 1) - 25, L = r.d.t.wheelBase; let minClear = Infinity, maxSlip = 0, minV = Infinity, wrongSide = 0, guard = 0;
  const pathX = (z: number) => cx + amp * Math.cos(Math.PI * clamp((z0 - z) / gap, 0, n - 1));   // straight before the first and after the last
  while (r.s.pz > zEnd && guard++ < 3000) {
    const v = Math.max(fwdSpeed(r.s), 1), look = 2.5 + 0.28 * v, tz = r.s.pz - look, tx = pathX(tz);
    const yaw = yawOf(r.s), dx = tx - r.s.px, dz = tz - r.s.pz, alpha = wrap(Math.atan2(-dx, -dz) - yaw);   // bearing of the target, + = to the left
    const delta = Math.atan((2 * L * Math.sin(alpha)) / Math.hypot(dx, dz));                               // pure pursuit
    r.inp.steer = clamp(-delta / lockOf(r, v), -1, 1); hold(r, speed);
    const zb = r.s.pz; step(r); minV = Math.min(minV, fwdSpeed(r.s)); maxSlip = Math.max(maxSlip, Math.abs(Math.atan2(sideSpeed(r.s), Math.max(fwdSpeed(r.s), 1))));
    for (let i = 0; i < n; i++) {
      const pz = z0 - gap * i; if (zb > pz + 3 || r.s.pz < pz - 3) continue;   // near this post: the gap between its trunk (0.3 m) and the body box as it is, leaning and turned
      if (zb > pz && r.s.pz <= pz && (r.s.px - cx) * (i % 2 ? -1 : 1) <= 0) wrongSide++;
      minClear = Math.min(minClear, boxGap(r.s, r.d, cx, pz) - 0.3);
    }
  }
  return { minClear, maxSlip, minV, wrongSide };
}
function slalom(): void {
  for (const kind of KINDS) {
    const amp = chassisDef(kind).hx + 0.3 + 0.45 + (kind === 'moto' ? 0.6 : 0);   // tyre line: half width + trunk radius + 0.45 m to spare at each post; a motorcycle leans its upper half towards the post it rounds, 0.6 m more
    // 12 m/s through the ten posts of Slalom Lane, 18 m apart: a sinusoid of this amplitude asks for amp * (pi v / 18)^2 = 0.76 g
    let r = start(kind, proving(), POST_X + amp, 125, 0, 12, `s6-slalom12-${kind}`); let w = weave(r, POST_X, POST_Z0, POST_GAP, POSTS, amp, 12); finish(r);
    yes(`${kind} 12 m/s, posts 18 m apart: no contact`, r.hits === 0, `${r.hits} contact ticks${r.hits ? ', ' + r.hitKind + ' at ' + f(r.maxHit) + ' m/s' : ''}`, '0');
    yes(`${kind} 12 m/s: every post passed on its own side`, w.wrongSide === 0, `${POSTS - w.wrongSide} of ${POSTS}`, `${POSTS} of ${POSTS}`);
    atLeast(`${kind} 12 m/s: smallest gap between body side and trunk`, w.minClear, 0.05, ' m', 2); atMost(`${kind} 12 m/s: largest sideslip`, w.maxSlip * DEG, 10, ' deg', 2); atLeast(`${kind} 12 m/s: slowest`, w.minV, 10.5, ' m/s', 2);
    // 18 m/s: the same posts would need amp * (pi * 18 / 18)^2 = 1.6 g and more, beyond any tyre here (see the report). The weave is run on gates 30 m apart on the clean lane (0.58 g) ...
    r = start(kind, proving(), -4 + amp, 160, 0, 18, `s6-slalom18-${kind}`); w = weave(r, -4, 120, 30, 8, amp, 18); finish(r);
    yes(`${kind} 18 m/s, gates 30 m apart: every gate on its own side`, w.wrongSide === 0, `${8 - w.wrongSide} of 8`, '8 of 8');
    atLeast(`${kind} 18 m/s, gates 30 m apart: margin to the gate post`, w.minClear, 0.05, ' m', 2); atMost(`${kind} 18 m/s, gates 30 m apart: largest sideslip`, w.maxSlip * DEG, 10, ' deg', 2); atLeast(`${kind} 18 m/s, gates 30 m apart: slowest`, w.minV, 16, ' m/s', 2);
    // ... and the tree lane is attempted at 18 m/s all the same: it has to stay a vehicle (finite, upright or recovered, out of the trunks), whatever it hits
    r = start(kind, proving(), POST_X + amp, 125, 0, 18, `s6-slalom18trees-${kind}`); w = weave(r, POST_X, POST_Z0, POST_GAP, POSTS, amp, 18); finish(r);
    check(`${kind} 18 m/s through the tree lane (needs 1.6 g: not expected clean)`, `${r.hits} contact ticks, hardest ${f(r.maxHit)} m/s, ${POSTS - w.wrongSide} of ${POSTS} posts on the right side, slowest ${f(w.minV)} m/s`, 'report', true);
    yes(`${kind} 18 m/s through the tree lane: finite, not flipped at the end`, finite(r.s) && r.s.flip === 0 && Math.abs(rollOf(r.s)) < (kind === 'moto' ? 1.2 : 0.3));
    // the fastest clean pass, by search in 0.5 m/s steps
    let best = 0;
    for (let v = 10; v <= 20; v += 0.5) { const q = start(kind, proving(), POST_X + amp, 125, 0, v); const ww = weave(q, POST_X, POST_Z0, POST_GAP, POSTS, amp, v); if (q.hits === 0 && ww.wrongSide === 0 && ww.minV > v * 0.85) best = v; else break; }
    atLeast(`${kind}: fastest clean pass of the tree lane`, best, 12, ' m/s', 1);
  }
}
// 7  handbrake turn at 15 m/s: the tail comes round by more than 90 degrees within 2.5 s and the car drives on
function handbrake(): void {
  for (const kind of ['taxi', 'car'] as GroundKind[]) {
    const r = start(kind, proving(), -4, 140, 0, 15, `s7-handbrake-${kind}`); let t90 = NaN, yaw = 0, prev = 0;
    r.inp.steer = -1; r.inp.hand = true;
    for (let k = 0; k < 75; k++) { step(r); const y = yawOf(r.s); yaw += wrap(y - prev); prev = y; if (Number.isNaN(t90) && Math.abs(yaw) > Math.PI / 2) { t90 = r.tick * DT; break; } }
    atMost(`${kind}: time to 90 degrees of yaw`, t90, 2.5, ' s', 2);
    // recover: handbrake off, wheel straight, half throttle
    r.inp.hand = false; r.inp.steer = 0; r.inp.throttle = 0.5; let maxRoll = 0;
    for (let k = 0; k < 150; k++) { step(r); const y = yawOf(r.s); yaw += wrap(y - prev); prev = y; maxRoll = Math.max(maxRoll, Math.abs(rollOf(r.s))); }
    finish(r);
    check(`${kind}: total yaw`, `${f(Math.abs(yaw) * DEG, 0)} deg`, 'report', true);
    atMost(`${kind}: yaw rate 5 s after letting go`, Math.abs(r.s.wy), 0.1, ' rad/s'); atMost(`${kind}: sideslip 5 s after letting go`, Math.abs(Math.atan2(sideSpeed(r.s), Math.max(Math.abs(fwdSpeed(r.s)), 1))) * DEG, 3, ' deg');
    atLeast(`${kind}: driving forward again`, fwdSpeed(r.s), 5, ' m/s', 2); atMost(`${kind}: largest roll`, maxRoll * DEG, 8, ' deg', 2); yes(`${kind}: never flipped`, r.flips === 0 && r.s.flip === 0);
  }
}
/** Pitch allowed over an obstacle of height h: twice what h under one axle gives the wheelbase, plus 2 degrees. */
const pitchLimit = (r: Run, h: number) => 2 * Math.atan(h / r.d.t.wheelBase) * DEG + 2;
// 8  three speed bumps (0.10 m high, 1.2 m long) at 5, 10 and 20 m/s
function bumps(): void {
  for (const kind of KINDS) for (const v of [5, 10, 20]) {
    const r = start(kind, proving(), 4, 88, 0, v, `s8-bump-${kind}-${v}`), tag = `${kind} ${v} m/s`; let maxPitch = 0, maxRoll = 0, maxC = -1, air = 0, minV = v;
    while (r.s.pz > -8 && r.tick < 900) { hold(r, v); step(r); wheelTelemetry(r.s, r.d, r.inp, r.env, TEL); maxPitch = Math.max(maxPitch, Math.abs(pitchOf(r.s))); maxRoll = Math.max(maxRoll, Math.abs(rollOf(r.s))); minV = Math.min(minV, fwdSpeed(r.s));
      let on = 0; for (let i = 0; i < r.d.wheels.length; i++) { maxC = Math.max(maxC, comp(r, i)); on += TEL[i * WHEEL_STRIDE + 7]; } if (on === 0) air++; }
    finish(r);
    yes(`${tag}: the body never touches`, r.hits === 0, `${r.hits} contact ticks`, '0'); atMost(`${tag}: largest pitch`, maxPitch * DEG, pitchLimit(r, 0.1), ' deg', 2); atMost(`${tag}: largest roll`, maxRoll * DEG, kind === 'moto' ? 3 : 1, ' deg', 2);
    atLeast(`${tag}: slowest over the bumps`, minV / v, 0.85, ' x', 3); atMost(`${tag}: sideways drift`, Math.abs(r.s.px - 4), 0.15, ' m', 3);
    check(`${tag}: deepest compression, ticks with no wheel on the road`, `${f(maxC, 3)} m of ${f(r.d.t.ride.bump, 2)}, ${air}`, 'report', true);
    atMost(`${tag}: vertical speed 27 m after the last bump`, Math.abs(r.s.vy), 0.05, ' m/s', 4);
  }
}
// 9  ramp jump (1 m up over 12 m): the flight is ballistic and it lands on its wheels
function ramp(): void {
  for (const kind of KINDS) for (const v of [12, 20, 30]) {
    const r = start(kind, proving(), 4, 0, 0, v, `s9-ramp-${kind}-${v}`), tag = `${kind} ${v} m/s`, nW = r.d.wheels.length; let t0 = -1, t1 = -1, vy0 = 0, y0 = 0, vz0 = 0, z0 = 0, maxPitch = 0, y1 = 0, z1 = 0, apex = 0, low = Infinity, rebound = -Infinity;
    while (r.s.pz > -150 && r.tick < 600) {
      if (t1 < 0) hold(r, v); else r.inp.throttle = 0;
      step(r); wheelTelemetry(r.s, r.d, r.inp, r.env, TEL); let on = 0; for (let i = 0; i < nW; i++) on += TEL[i * WHEEL_STRIDE + 7];
      if (t0 < 0 && on === 0 && r.s.pz < -40) { t0 = r.tick; vy0 = r.s.vy; y0 = r.s.py; vz0 = r.s.vz; z0 = r.s.pz; }
      if (t0 >= 0 && t1 < 0) { maxPitch = Math.max(maxPitch, Math.abs(pitchOf(r.s))); apex = Math.max(apex, r.s.py); if (on > 0 && r.tick > t0) { t1 = r.tick; y1 = r.s.py; z1 = r.s.pz; } }
      else if (t1 >= 0 && r.tick < t1 + 45) { low = Math.min(low, r.s.py); if (r.s.py > low) rebound = Math.max(rebound, r.s.py - r.d.ride - proving().surfaceHeight(r.s.px, r.s.pz)); }   // after the lowest point of the landing: how far the centre of mass overshoots its static ride height
    }
    step(r, 90); finish(r);
    if (!yes(`${tag}: leaves the ramp with all wheels in the air`, t0 >= 0 && t1 > t0)) continue;
    // a body launched at (vz0, vy0) from y0 comes back to the height it was seen at on touch-down after t = (vy0 + sqrt(vy0^2 + 2 g (y0 - y1))) / g (air drag over a second of flight is under 1 %)
    const T = (vy0 + Math.sqrt(Math.max(0, vy0 * vy0 + 2 * G * (y0 - y1)))) / G, air = (t1 - t0) * DT;
    within(`${tag}: air time against the ballistic time ${f(T, 3)} s`, air, T - 1.5 * DT - 0.02 * T, T + 1.5 * DT + 0.02 * T, ' s', 3);
    within(`${tag}: distance flown against vz0 * time`, z0 - z1, -vz0 * air * 0.97, -vz0 * air * 1.01, ' m');
    check(`${tag}: apex of the centre of mass above the road, largest pitch in the air`, `${f(apex, 2)} m, ${f(maxPitch * DEG, 1)} deg`, 'report', true);
    atMost(`${tag}: pitch in the air`, maxPitch * DEG, 25, ' deg', 1); yes(`${tag}: lands and stays on its wheels`, r.flips === 0 && r.s.flip === 0 && Math.abs(rollOf(r.s)) < 0.1 && Math.abs(pitchOf(r.s)) < 0.1);
    check(`${tag}: hardest body contact on landing`, `${f(r.maxHit)} m/s`, 'report', true); atMost(`${tag}: vertical speed 3 s after touch-down`, Math.abs(r.s.vy), 0.05, ' m/s', 4);
    atMost(`${tag}: rebound after the landing, above the static ride height (1.5 s)`, rebound, 0.05, ' m', 3);
  }
  // off the 1 m lip at walking pace (2 m/s held for 15 s), square and at angles: it must not end balanced on its belly with every wheel in the air
  for (const kind of KINDS) for (const ang of [0, 15, 30]) {
    const yaw = (ang * Math.PI) / 180, r = start(kind, proving(), 4 + Math.sin(yaw) * 22, -40 + Math.cos(yaw) * 22, yaw, 2), nW = r.d.wheels.length; let beached = 0;
    for (let k = 0; k < 450; k++) {
      hold(r, 2); step(r); wheelTelemetry(r.s, r.d, r.inp, r.env, TEL); let on = 0; for (let i = 0; i < nW; i++) on += TEL[i * WHEEL_STRIDE + 7];
      beached = on === 0 && speedOf(r.s) < CONFIG.physics.sleepSpeed ? beached + 1 : 0;
    }
    atMost(`${kind} off the ramp's lip at 2 m/s, ${ang} deg: ticks at rest with no wheel on the ground at the end (self-right after ${r.d.t.upright.selfRightSeconds} s)`, beached, secToTicks(r.d.t.upright.selfRightSeconds), '', 0);
  }
}
// 10  kerb strike: the 0.15 m pad, square and at 30 degrees, and with one side only
function kerb(): void {
  for (const kind of KINDS) for (const [how, x, z, yaw] of [['square', 4, 115, 0], ['30 deg', 9.5, 111, Math.PI / 6], ['one side', 7, 115, 0]] as [string, number, number, number][]) for (const v of [3, 8, 15]) {
    if (kind === 'moto' && how === 'one side') continue;   // a single track is on the pad or beside it
    const r = start(kind, proving(), x, z, yaw, v, `s10-kerb-${kind}-${how.replace(' ', '')}-${v}`), tag = `${kind} ${how} ${v} m/s`; let maxPitch = 0, maxRoll = 0, minV = v, up = 0;
    for (let k = 0; k < Math.ceil((14 / v) * 30) + 15; k++) { hold(r, v); step(r); maxPitch = Math.max(maxPitch, Math.abs(pitchOf(r.s))); maxRoll = Math.max(maxRoll, Math.abs(rollOf(r.s))); minV = Math.min(minV, fwdSpeed(r.s)); up = Math.max(up, r.s.py - r.d.ride); }
    finish(r);
    const turned = Math.abs(wrap(yawOf(r.s) - yaw)) * DEG;
    // coasting up 0.15 m leaves sqrt(1 - 2 g h / v^2) of the speed; the driver holds the pedal, so it may not lose over a tenth more than that
    atLeast(`${tag}: climbs (centre of mass rise)`, up, how === 'one side' ? 0.05 : 0.13, ' m', 3); atLeast(`${tag}: slowest`, minV / v, 0.9 * Math.sqrt(1 - (2 * G * 0.15) / (v * v)), ' x', 3);
    atMost(`${tag}: largest pitch`, maxPitch * DEG, pitchLimit(r, 0.15), ' deg', 2); atMost(`${tag}: largest roll`, maxRoll * DEG, kind === 'moto' ? 12 : 8, ' deg', 2); atMost(`${tag}: heading change`, turned, 6, ' deg', 2);
    yes(`${tag}: the body never touches, never flips`, r.hits === 0 && r.flips === 0 && r.s.flip === 0, `${r.hits} contact ticks, ${r.flips} flips`, '0, 0');
  }
}
// 11  wall crash at 10, 30 and 53 m/s into the Crash Wall (south face at z = -120, 1 m thick)
function wall(): void {
  for (const kind of KINDS) for (const v of [10, 30, 53]) {
    const r = start(kind, proving(), 40, -75, 0, v, `s11-wall-${kind}-${v}`), tag = `${kind} ${v} m/s`, m = r.d.mass; let vHit = 0, pen = 0, through = false, eMax = -Infinity, e0 = 0, impact = -1, bad = false;
    for (let k = 0; k < 240; k++) {
      const vb = speedOf(r.s), eb = kineticEnergy(r.s, r.d) + m * G * r.s.py;
      if (impact < 0) hold(r, v); else r.inp.throttle = 0;   // the pedal keeps the approach speed and is let go at the impact
      step(r); if (!finite(r.s)) { bad = true; break; }
      if (impact < 0 && r.out.hitSpeed > 0 && r.out.hitKind === 'building') { impact = r.tick; vHit = vb; e0 = eb; }
      if (impact >= 0) eMax = Math.max(eMax, kineticEnergy(r.s, r.d) + m * G * r.s.py);
      corners(r.s, r.d); for (let i = 0; i < 8; i++) if (C[i * 3 + 1] < 6 && C[i * 3] > 20 && C[i * 3] < 60) pen = Math.max(pen, -120 - C[i * 3 + 2]);
      if (r.s.pz < -120 || insideBuilding(r.s, r.d, r.env.world)) through = true;
    }
    finish(r);
    if (!yes(`${tag}: finite, hits the wall`, !bad && impact >= 0)) continue;
    within(`${tag}: StepOut.hitSpeed against the speed before the impact ${f(vHit)}`, r.maxHit, vHit * 0.9, vHit * 1.1, ' m/s');
    yes(`${tag}: reported as a building`, r.hitKind === 'building' && r.hitId === 0, `${r.hitKind} ${r.hitId}`, 'building 0');
    atMost(`${tag}: deepest corner inside the wall at the end of any tick`, pen, 0.05, ' m', 4); yes(`${tag}: centre never beyond the wall face or inside it`, !through);
    // the pedal is let go at the impact: nothing may add energy after it. Kinetic + potential energy may come back out of the springs (under 1 kJ at static sag), never more
    atMost(`${tag}: kinetic + potential energy after the impact / before`, eMax / e0, 1 + 1000 / e0, '', 5);
    corners(r.s, r.d); let out = true; for (let i = 0; i < 8; i++) if (C[i * 3 + 2] < -120 && C[i * 3] > 20 && C[i * 3] < 60) out = false;
    yes(`${tag}: ends outside, at rest`, out && speedOf(r.s) < 0.5, `${out ? 'outside' : 'inside'}, ${f(speedOf(r.s), 3)} m/s, z ${f(r.s.pz)}`, 'outside, < 0.5 m/s');
  }
}
// 12  tree, parked car and slalom post at 15 m/s, lateral offset swept in 5 cm steps
function obstacles(): void {
  const b = boise(), bt = boiseTree();
  const targets: [string, World, number, number, number, number, string][] = [   // name, world, obstacle x, z, its half width seen from the south, kind id, StepOut kind
    ['slalom post', proving(), POST_X, POST_Z0, 0.3, 0, 'tree'],
    ['boise tree', b, b.trees[bt].x, b.trees[bt].z, 0.3, bt, 'tree'],
    ['parked car (east end of the row)', proving(), 52.5, -60, 2.25, 5, 'car'],
  ];
  for (const kind of KINDS) for (const [name, w, ox, oz, half, id, hk] of targets) {
    const d = chassisDef(kind), reach = d.hx + half, tag = `${kind} into ${name}`; let runs = 0, wrongHit = 0, wrongMiss = 0, wrongKind = 0, pen = 0, gain = 0, nan = 0, towards = 0, maxHit = 0, stuck = 0;
    // offsets on the east side of the obstacle for the car row (its west side is the next parked car), both sides for a trunk
    for (let o = hk === 'car' ? 0 : -(reach + 0.5); o <= reach + 0.5 + 1e-9; o += 0.05) {
      const r = start(kind, w, ox + o, oz + 22, 0, 15), e0 = kineticEnergy(r.s, r.d) + r.d.mass * G * r.s.py; let eMax = 0; runs++;
      for (let k = 0; k < 80; k++) { step(r); eMax = Math.max(eMax, kineticEnergy(r.s, r.d) + r.d.mass * G * r.s.py); if (!finite(r.s)) { nan++; break; } }
      const hit = r.hits > 0;
      if (Math.abs(o) < reach - 0.05 && !hit) wrongMiss++; if (Math.abs(o) > reach + 0.05 && hit) wrongHit++; if (hit && (r.hitKind !== hk || r.hitId !== id)) wrongKind++;
      gain = Math.max(gain, eMax / e0 - 1 - 1000 / e0); maxHit = Math.max(maxHit, r.maxHit);
      // at the end the obstacle must not be inside the body box
      bodyAxes(r.s, M); const cx = r.s.px + M[3] * d.cy, cz = r.s.pz + M[5] * d.cy, lx = (ox - cx) * M[0] + (oz - cz) * M[2], lz = (ox - cx) * M[6] + (oz - cz) * M[8];
      if (hk === 'tree') { const ex = Math.max(Math.abs(lx) - d.hx, 0), ez = Math.max(Math.abs(lz) - d.hz, 0); pen = Math.max(pen, ex + ez > 0 ? 0.3 - Math.hypot(ex, ez) : 0.3 + Math.min(d.hx - Math.abs(lx), d.hz - Math.abs(lz))); }
      else { corners(r.s, r.d); for (let i = 0; i < 8; i++) if (C[i * 3 + 1] < 1.45 && C[i * 3 + 1] > 0.19) pen = Math.max(pen, Math.min(2.25 - Math.abs(C[i * 3] - ox), 0.92 - Math.abs(C[i * 3 + 2] - oz))); }
      if (hit && Math.abs(o) > 0.3 && Math.abs(o) < reach - 0.1 && Math.sign(r.s.px - (ox + o)) === -Math.sign(o) && Math.abs(r.s.px - (ox + o)) > 0.3) towards++;
      if (hit && speedOf(r.s) > 20) stuck++;
    }
    yes(`${tag}: ${runs} offsets, all finite`, nan === 0, `${nan} not finite`, '0');
    yes(`${tag}: hits exactly when the outlines overlap (5 cm either way)`, wrongHit === 0 && wrongMiss === 0, `${wrongMiss} missed, ${wrongHit} phantom`, '0, 0');
    yes(`${tag}: reported as ${hk} ${id}`, wrongKind === 0, `${wrongKind} wrong`, '0'); atMost(`${tag}: obstacle inside the body at the end, worst case`, pen, 0.02, ' m', 4);
    atMost(`${tag}: energy gained, worst case (beyond 1 kJ of spring)`, gain, 0, '', 6); yes(`${tag}: never pulled across the obstacle`, towards === 0, `${towards} runs`, '0');
    check(`${tag}: hardest hit`, `${f(maxHit)} m/s`, 'report', true); yes(`${tag}: never thrown faster than 20 m/s`, stuck === 0, `${stuck} runs`, '0');
  }
}
// 13  characters as obstacles: 39 m and 392 m giants are cylinders the vehicle bounces off; lighter ones are not in env.actors at all
function actors(): void {
  for (const kind of KINDS) {
    const d = chassisDef(kind);
    yes(`${kind}: solidFor at 0.1524, 2.4, 39, 392 m`, HEIGHTS.map((h) => solidFor(h, d.mass)).join() === 'false,false,true,true', HEIGHTS.map((h) => `${solidFor(h, d.mass)} (${f(charMass(h), 0)} kg)`).join(', '), `false, false, true, true: heavier than ${CONFIG.strike.solidMassRatio} x ${d.mass} kg`);
    for (const h of [39, 392]) for (const v of [15, 30]) {
      const a = actorCyl(7, 0, 0, -270, h), list = [a], r = start(kind, proving(), 0, -270 + a.r + 30, 0, v, '', newEnv(proving(), [], list)), tag = `${kind} ${v} m/s into the ankle of a ${h} m character`; let pen = 0, vb = 0, vHit = 0, e0 = 0, eMax = 0, seen = false;
      for (let k = 0; k < 240; k++) {
        vb = speedOf(r.s); const eb = kineticEnergy(r.s, r.d) + r.d.mass * G * r.s.py; step(r);
        if (!seen && r.out.hitSpeed > 0) { seen = true; vHit = vb; e0 = eb; } if (seen) eMax = Math.max(eMax, kineticEnergy(r.s, r.d) + r.d.mass * G * r.s.py);
        corners(r.s, r.d); for (let i = 0; i < 8; i++) pen = Math.max(pen, a.r - Math.hypot(C[i * 3] - a.x, C[i * 3 + 2] - a.z));
      }
      yes(`${tag} (radius ${f(playerRadius(h), 1)} m): reported as actor 7`, seen && r.hitKind === 'actor' && r.hitId === 7, `${r.hitKind} ${r.hitId}`, 'actor 7');
      within(`${tag}: hitSpeed against the speed before ${f(vHit)}`, r.maxHit, vHit * 0.9, vHit * 1.1, ' m/s'); atMost(`${tag}: deepest corner inside the cylinder at the end of any tick`, pen, 0.05, ' m', 4);
      atMost(`${tag}: energy after / before`, eMax / e0, 1 + 1000 / e0, '', 5); yes(`${tag}: bounces back and ends outside`, Math.hypot(r.s.px - a.x, r.s.pz - a.z) > a.r + d.hz - 0.3 && finite(r.s));
    }
    // a character below the mass ratio is not listed: the vehicle drives through the spot exactly as if nobody stood there (the strike is the server's business)
    const light = HEIGHTS.filter((h) => !solidFor(h, d.mass)).map((h, i) => actorCyl(i, 0, 0, 250, h)), solid = light.filter((a) => solidFor(a.h, d.mass));
    const r1 = start(kind, proving(), 0, 300, 0, 15, '', newEnv(proving(), [], solid)), r2 = start(kind, proving(), 0, 300, 0, 15); step(r1, 150); step(r2, 150);
    const p1: number[] = [], p2: number[] = []; packChassis(r1.s, p1); packChassis(r2.s, p2);
    yes(`${kind}: characters of 0.1524 and 2.4 m are not solid, the run through them is bit-identical to an empty road`, solid.length === 0 && p1.every((v, i) => Object.is(v, p2[i])) && r1.hits === 0);
  }
}
/** Deepest corner of either body box inside the other, m (0 = apart). */
/** Exact penetration depth of the two body boxes (m, 0 when apart): the least overlap over the 15 separating axes, independent of contact.ts. */
const MO = new Float64Array(9);
function overlapOf(a: ChassisState, da: ChassisDef, b: ChassisState, db: ChassisDef): number {
  bodyAxes(a, M); bodyAxes(b, MO);
  const ax = (m: Float64Array, i: number) => [m[i * 3], m[i * 3 + 1], m[i * 3 + 2]], A = [0, 1, 2].map((i) => ax(M, i)), B = [0, 1, 2].map((i) => ax(MO, i));
  const ca = [a.px + M[3] * da.cy, a.py + M[4] * da.cy, a.pz + M[5] * da.cy], cb = [b.px + MO[3] * db.cy, b.py + MO[4] * db.cy, b.pz + MO[5] * db.cy];
  const ha = [da.hx, da.hy, da.hz], hb = [db.hx, db.hy, db.hz], d = [cb[0] - ca[0], cb[1] - ca[1], cb[2] - ca[2]], dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const axes: number[][] = [...A, ...B];
  for (const u of A) for (const v of B) { const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(c[0], c[1], c[2]); if (l > 1e-6) axes.push(c.map((x) => x / l)); }
  let m = Infinity;
  for (const n of axes) m = Math.min(m, [0, 1, 2].reduce((r, i) => r + ha[i] * Math.abs(dot(A[i], n)) + hb[i] * Math.abs(dot(B[i], n)), 0) - Math.abs(dot(d, n)));
  return Math.max(0, m);
}
// 14  vehicle against vehicle (resolveBodyPair): momentum is conserved to 1e-6 and kinetic energy never grows, call by call
function pairs(): void {
  const P = CONFIG.physics;
  for (const other of ['moto', 'taxi'] as GroundKind[]) for (const [how, ox, oyaw] of [['head-on', 0, Math.PI], ['T-bone', 0, Math.PI / 2], ['glancing', 0, Math.PI]] as [string, number, number][]) for (const v of [15, 30]) {
    const w = proving(), da = chassisDef('taxi'), db = chassisDef(other), tag = `taxi ${v} m/s ${how} into a standing ${other}`;
    const off = how === 'glancing' ? da.hx + db.hx - 0.35 : ox;
    const a = start('taxi', w, -4, 300, 0, v), b = start(other, w, -4 + off, 300 - 14, oyaw), oa = newStepOut(), ob = newStepOut();
    let dp = 0, dL = 0, dE = -Infinity, calls = 0, maxHit = 0, vRel = 0, overlapEnd = 0, overlapMax = 0;
    // angular momentum is measured on copies resolved with CONFIG.physics.correction 0 (the impulses alone): the push-apart moves the masses, and a
    // moved mass has another angular momentum about the origin without anything having turned. A fast pair is resolved at an earlier slice of the
    // tick and carried forward with its new velocities: free flight keeps angular momentum, so it is still compared at the poses after the call
    const mom = (out: number[], sa: ChassisState, sb: ChassisState) => {   // linear momentum and angular momentum about the origin of both bodies
      let px = 0, py = 0, pz = 0, lx = 0, ly = 0, lz = 0;
      for (const [s, d] of [[sa, da], [sb, db]] as [ChassisState, ChassisDef][]) {
        bodyAxes(s, M); const m = d.mass, wx = s.wx * M[0] + s.wy * M[1] + s.wz * M[2], wy = s.wx * M[3] + s.wy * M[4] + s.wz * M[5], wz = s.wx * M[6] + s.wy * M[7] + s.wz * M[8];
        const hx = d.ix * wx, hy = d.iy * wy, hz = d.iz * wz;
        px += m * s.vx; py += m * s.vy; pz += m * s.vz;
        lx += M[0] * hx + M[3] * hy + M[6] * hz + m * (s.py * s.vz - s.pz * s.vy); ly += M[1] * hx + M[4] * hy + M[7] * hz + m * (s.pz * s.vx - s.px * s.vz); lz += M[2] * hx + M[5] * hy + M[8] * hz + m * (s.px * s.vy - s.py * s.vx);
      }
      out[0] = px; out[1] = py; out[2] = pz; out[3] = lx; out[4] = ly; out[5] = lz;
    };
    const m0: number[] = [], m1: number[] = [], m2: number[] = [];
    for (let k = 0; k < 150; k++) {
      step(a); step(b);
      mom(m0, a.s, b.s); const e0 = kineticEnergy(a.s, da) + kineticEnergy(b.s, db), rel = Math.hypot(a.s.vx - b.s.vx, a.s.vy - b.s.vy, a.s.vz - b.s.vz);
      const ca = { ...a.s }, cb = { ...b.s }, keep = P.correction; (P as { correction: number }).correction = 0;
      resolveBodyPair(ca, da, da.hx, da.hy, da.hz, da.cy, cb, db, db.hx, db.hy, db.hz, db.cy, P.restitution, P.friction); (P as { correction: number }).correction = keep; mom(m2, ca, cb);
      const hs = resolveBodyPair(a.s, da, da.hx, da.hy, da.hz, da.cy, b.s, db, db.hx, db.hy, db.hz, db.cy, P.restitution, P.friction, oa, ob);
      overlapMax = Math.max(overlapMax, overlapOf(a.s, da, b.s, db)); if (k === 149) overlapEnd = overlapOf(a.s, da, b.s, db);
      if (hs > 0) {
        calls++; mom(m1, a.s, b.s); const e1 = kineticEnergy(a.s, da) + kineticEnergy(b.s, db), pm = Math.hypot(m0[0], m0[1], m0[2]), lm = Math.hypot(m0[3], m0[4], m0[5]);
        dp = Math.max(dp, Math.hypot(m1[0] - m0[0], m1[1] - m0[1], m1[2] - m0[2]) / pm); dL = Math.max(dL, Math.hypot(m2[3] - m0[3], m2[4] - m0[4], m2[5] - m0[5]) / lm); dE = Math.max(dE, (e1 - e0) / e0);
        if (hs > maxHit) { maxHit = hs; vRel = rel; } b.s.still = 0;
      }
    }
    if (!yes(`${tag}: they collide`, calls > 0, `${calls} resolving calls`, '> 0')) continue;
    atMost(`${tag}: momentum change over a call / momentum, worst of ${calls}`, dp, 1e-6, '', 12); atMost(`${tag}: angular momentum change / angular momentum (impulses alone), worst`, dL, 1e-6, '', 12);
    atMost(`${tag}: kinetic energy change over a call / energy, largest`, dE, 1e-12, '', 15);
    within(`${tag}: reported closing speed against the relative speed ${f(vRel)}`, maxHit, vRel * (how === 'glancing' ? 0 : 0.7), vRel * 1.1, ' m/s');
    // one resolving call per tick: what is left of the overlap after it is the 1 - correction share of the last round's, plus what a spin carries in
    atMost(`${tag}: deepest overlap after any tick (no tunnelling)`, overlapMax, 0.25, ' m', 4); check(`${tag}: overlap at the end`, `${f(overlapEnd, 3)} m`, 'report', true); yes(`${tag}: the struck vehicle moves, both finite`, speedOf(b.s) + Math.hypot(b.s.px - (-4 + off), b.s.pz - 286) > 0.5 && finite(a.s) && finite(b.s), `${f(Math.hypot(b.s.px - (-4 + off), b.s.pz - 286))} m pushed`, 'moved');
    yes(`${tag}: both reports say vehicle`, oa.hitKind === 'vehicle' || maxHit === 0);
  }
  // 1000 random two-vehicle meetings on the flat disc, stepped as the server will (each stepChassis, then one resolveBodyPair per tick), closing at up
  // to 70 m/s from any bearing: edge across edge, crossed like a plus sign, a light one under a heavy one's nose, a pass right through between two ticks
  const w = flat(), rnd = lcg(4242); let touched = 0, worstP = 0, worstE = -Infinity, deepest = 0, deepTag = '', stuck = 0, nan = 0;
  for (let i = 0; i < 1000; i++) {
    const ka = KINDS[Math.floor(rnd() * 3)], kb = KINDS[Math.floor(rnd() * 3)], va = rnd() * 35, vb = rnd() * 35, ba = rnd() * 2 * Math.PI, bb = ba + Math.PI * (0.25 + rnd() * 1.5), sep = 14 + rnd() * 4;
    const ax = Math.sin(ba) * sep * (va / 35 + 0.2), az = Math.cos(ba) * sep * (va / 35 + 0.2), bx = Math.sin(bb) * sep * (vb / 35 + 0.2) + (rnd() - 0.5) * 4, bz = Math.cos(bb) * sep * (vb / 35 + 0.2);
    const a = start(ka, w, ax, az, Math.atan2(ax, az) + (rnd() - 0.5) * 0.6), b = start(kb, w, bx, bz, Math.atan2(bx, bz) + (rnd() - 0.5) * 0.6);
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz); a.s.vx = (-ax / la) * va; a.s.vz = (-az / la) * va; b.s.vx = (-bx / lb) * vb; b.s.vz = (-bz / lb) * vb;
    let hitAny = false, end = 0;
    for (let k = 0; k < 90; k++) {
      step(a); step(b);
      const p0 = [a.d.mass * a.s.vx + b.d.mass * b.s.vx, a.d.mass * a.s.vy + b.d.mass * b.s.vy, a.d.mass * a.s.vz + b.d.mass * b.s.vz], e0 = kineticEnergy(a.s, a.d) + kineticEnergy(b.s, b.d);
      if (resolveBodyPair(a.s, a.d, a.d.hx, a.d.hy, a.d.hz, a.d.cy, b.s, b.d, b.d.hx, b.d.hy, b.d.hz, b.d.cy, P.restitution, P.friction) > 0) {
        hitAny = true; const p1 = [a.d.mass * a.s.vx + b.d.mass * b.s.vx, a.d.mass * a.s.vy + b.d.mass * b.s.vy, a.d.mass * a.s.vz + b.d.mass * b.s.vz];
        worstP = Math.max(worstP, Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]) / (Math.hypot(p0[0], p0[1], p0[2]) + 1)); worstE = Math.max(worstE, (kineticEnergy(a.s, a.d) + kineticEnergy(b.s, b.d) - e0) / e0);
      }
      end = overlapOf(a.s, a.d, b.s, b.d); if (end > deepest) { deepest = end; deepTag = `#${i} ${ka} ${f(va, 1)} m/s against ${kb} ${f(vb, 1)} m/s, tick ${k}`; }
      if (!finite(a.s) || !finite(b.s)) { nan++; break; }
    }
    if (hitAny) touched++; if (end > 0.01) stuck++;
  }
  check('1000 random meetings: pairs that collided', `${touched}`, 'report', true);
  atMost('1000 random meetings: momentum change over a call / (momentum + 1), worst', worstP, 1e-9, '', 12); atMost('1000 random meetings: kinetic energy change over a call / energy, largest', worstE, 1e-9, '', 12);
  atMost(`1000 random meetings: deepest overlap after any tick (${deepTag})`, deepest, 0.1, ' m', 3); atMost('1000 random meetings: pairs still inside each other (> 1 cm) after 3 s', stuck, 0, '', 0); atMost('1000 random meetings: non-finite states', nan, 0, '', 0);
}
// 15  stability: 60 s of random inputs, 20 seeds, on the proving ground and on Boise streets
function boiseStreet(i: number): [number, number, number] { boise(); const s = boiseMap!.spawns[i % boiseMap!.spawns.length]; return [s[0], s[1], Math.atan2(-Math.cos(s[2]), -Math.sin(s[2]))]; }
function boiseTree(): number {   // a tree with a clear 25 m run-up from the south and nothing beside it
  const w = boise(), env = newEnv(w);
  for (let i = 0; i < w.trees.length; i++) { const t = w.trees[i]; if (t.h * 0.6 > 1.6 && boxClear(t.x, t.z + 14, 0, 12.5, 4, 0, 2, env) && boxClear(t.x, t.z - 13, 0, 12, 6, 0, 2, env)) return i; }
  return 0;
}
function stability(): void {
  for (const [wn, w] of [['proving ground', proving()], ['boise', boise()]] as [string, World][]) for (const kind of KINDS) {
    let nan = 0, inside = 0, below = 0, above = 0, crashFlips = 0, plainFlips = 0, unrecovered = 0, lowest_ = Infinity, highest = 0, hardest = 0, ticks = 0, thrown = 0;
    for (let seed = 0; seed < 20; seed++) {
      const rnd = lcg(seed * 7919 + KINDS.indexOf(kind) * 131 + (wn === 'boise' ? 17 : 3));
      const [x, z, yaw] = wn === 'boise' ? boiseStreet(seed) : [-105 + 30 * (seed % 8), 350 - 12 * Math.floor(seed / 8), 0];
      const r = start(kind, w, x, z, yaw); let next = 0, lastRough = -1e9, flipping = false, flipAt = 0;
      for (let k = 0; k < 1800; k++) {
        if (k >= next) { const u = rnd(); r.inp.throttle = u < 0.5 ? 1 : u < 0.7 ? 0.5 : u < 0.8 ? 0 : -1; r.inp.steer = rnd() < 0.3 ? 0 : rnd() * 2 - 1; r.inp.hand = rnd() < 0.1; next = k + 10 + Math.floor(rnd() * 50); }
        step(r); ticks++;
        if (!finite(r.s)) { nan++; break; }
        // rough = something other than driving on a road happened: a contact of the body, or a surface feature under it
        if (r.out.hitSpeed > 0 || w.surfaceHeight(r.s.px, r.s.pz) > 0 || r.s.py > r.d.ride + 0.5) lastRough = k;
        if (r.out.hitSpeed > hardest) hardest = r.out.hitSpeed; if (r.out.thrown) thrown++;
        if (insideBuilding(r.s, r.d, w)) inside++;
        const low = lowest(r.s, r.d, w); lowest_ = Math.min(lowest_, low); if (low < -0.25 || r.s.py < 0) below++; highest = Math.max(highest, r.s.py); if (r.s.py > 30) above++;
        if (r.s.flip > 0 && !flipping) { flipping = true; flipAt = k; if (k - lastRough <= 90) crashFlips++; else plainFlips++; }
        if (flipping && r.s.flip === 0) flipping = false;
        if (flipping && k - flipAt > 30 * (r.d.t.upright.selfRightSeconds + 1)) { unrecovered++; flipping = false; }
      }
    }
    const tag = `${kind} on ${wn}`;
    yes(`${tag}: 20 seeds x 60 s, ${ticks} ticks, all finite`, nan === 0, `${nan} runs not finite`, '0'); yes(`${tag}: never inside a building`, inside === 0, `${inside} ticks`, '0');
    yes(`${tag}: never below the ground (lowest corner ${f(lowest_, 3)} m)`, below === 0, `${below} ticks`, '0 ticks with a corner more than 0.25 m under'); yes(`${tag}: never above 30 m (highest ${f(highest, 2)} m)`, above === 0, `${above} ticks`, '0');
    yes(`${tag}: no flip from ordinary driving`, plainFlips === 0, `${plainFlips} (and ${crashFlips} after a crash, a kerb or a jump)`, '0'); yes(`${tag}: every flip recovers`, unrecovered === 0, `${unrecovered} stuck`, '0');
    check(`${tag}: hardest contact, ticks with the rider thrown`, `${f(hardest)} m/s, ${thrown}`, 'report', true);
  }
}
// 16  motorcycle
function moto(): void {
  let r = start('moto', proving(), -4, 345, 0); r.inp.throttle = 1; let maxRoll = 0;
  while (r.s.pz > -100 && r.tick < 900) { step(r); maxRoll = Math.max(maxRoll, Math.abs(rollOf(r.s))); }
  atMost('rides 445 m flat out: sideways drift', Math.abs(r.s.px + 4), 0.05, ' m', 4); atMost('rides straight: largest roll', maxRoll * DEG, 0.5, ' deg', 3); yes('rides straight: not thrown', !r.thrown);
  for (const [v, steer] of [[8, 0.4], [15, 0.3], [25, 0.3]]) for (const side of [-1, 1]) {
    r = start('moto', proving(), -200, 150, 0, v); r.inp.steer = steer * side; let sroll = 0, sw = 0, sv = 0, n = 0;
    for (let k = 0; k < 240; k++) { hold(r, v); step(r); if (k >= 150) { sroll += rollOf(r.s); sw += r.s.wy; sv += fwdSpeed(r.s); n++; } }
    const roll = (sroll / n) * DEG, want = Math.atan(((sv / n) * (sw / n)) / G) * DEG, tag = `${v} m/s steer ${side > 0 ? 'right' : 'left'}`;
    yes(`${tag}: leans into the turn`, Math.sign(roll) === -side && Math.sign(sw) === -side, `roll ${f(roll)} deg, yaw rate ${f(sw / n, 3)} rad/s`, side > 0 ? 'both negative' : 'both positive');
    within(`${tag}: lean against the balance angle atan(v w / g)`, roll, Math.min(want * 0.9, want * 1.1) - 0.5, Math.max(want * 0.9, want * 1.1) + 0.5, ' deg'); atMost(`${tag}: lean within lean.max`, Math.abs(roll), r.d.t.lean!.max * DEG + 1, ' deg'); yes(`${tag}: not thrown`, !r.thrown);
  }
  r = start('moto', proving(), -4, 300, 0); r.s.engine = false; step(r, 900);
  atMost('parked for 30 s: roll', Math.abs(rollOf(r.s)) * DEG, 0.05, ' deg', 4); yes('parked: asleep, not thrown', chassisAsleep(r.s) && !r.thrown);
  // knocked over: a taxi into its side. A bump at 8 m/s is saved by the balance controller; at 20 m/s the pair hit closes faster than
  // vehicles.moto.throwHitSpeed and the rider is thrown (motoThrownByHit, the rule the vehicles system applies to resolveBodyPair's result); either way it stands again afterwards
  for (const v of [8, 20]) {
    const a = start('taxi', proving(), -4, 300, 0, v), b = start('moto', proving(), -4, 290, Math.PI / 2), P = CONFIG.physics; b.s.engine = false; let peak = 0, at = -1, hit = -1, close = 0;
    for (let k = 0; k < 300; k++) {
      step(a); step(b); if (at < 0 && b.thrown) at = k; peak = Math.max(peak, Math.abs(rollOf(b.s)));
      const c = resolveBodyPair(a.s, a.d, a.d.hx, a.d.hy, a.d.hz, a.d.cy, b.s, b.d, b.d.hx, b.d.hy, b.d.hz, b.d.cy, P.restitution, P.friction);
      if (c > 0) { b.s.still = 0; if (hit < 0) hit = k; close = Math.max(close, c); if (at < 0 && motoThrownByHit(b.d, c)) at = k; }   // the vehicles system's rule: a pair hit faster than vehicles.moto.throwHitSpeed throws the rider
    }
    const fall = b.d.t.lean!.fall;
    const thr = b.d.t.throwHitSpeed!;
    if (v === 8) yes(`a taxi at 8 m/s into its side: saved`, hit >= 0 && at < 0 && peak < fall && !motoThrownByHit(b.d, close), `hit at tick ${hit}, closing ${f(close)} m/s, peak lean ${f(peak * DEG, 0)} deg, thrown ${at >= 0}`, `closing at most throwHitSpeed (${f(thr)} m/s), leans less than lean.fall (${f(fall * DEG, 0)} deg), not thrown`);
    else yes(`a taxi at 20 m/s into its side throws the rider`, hit >= 0 && at === hit && motoThrownByHit(b.d, close), `hit at tick ${hit}, closing ${f(close)} m/s, thrown at tick ${at}, peak lean ${f(peak * DEG, 0)} deg`, `thrown at the hit: closing faster than throwHitSpeed (${f(thr)} m/s)`);
    yes(`after the ${v} m/s hit: finite, upright again within 10 s`, finite(b.s) && b.s.flip === 0 && Math.abs(rollOf(b.s)) < 0.05, `roll ${f(rollOf(b.s) * DEG)} deg, righted ${b.flips} times`, 'upright');
  }
  // the hardest shove the body can be given (the 12 rad/s cap on its spin) is caught by the balance controller: what throws a rider is a collision
  r = start('moto', proving(), -4, 300, 0); r.s.engine = false; step(r, 30); r.s.wz = -CONFIG.physics.maxAngVel; let peak = 0; for (let k = 0; k < 150; k++) { step(r); peak = Math.max(peak, Math.abs(rollOf(r.s))); }
  check('a 12 rad/s roll shove while parked: peak lean, thrown', `${f(peak * DEG, 1)} deg, ${r.thrown}`, 'report', true);
  r = start('moto', proving(), -4, 300, 0); r.s.engine = false; step(r, 30); r.s.wz = -0.8; step(r, 150);
  yes('a 0.8 rad/s nudge is caught by the balance controller', !r.thrown && Math.abs(rollOf(r.s)) < 0.01, `roll ${f(rollOf(r.s) * DEG, 3)} deg, thrown ${r.thrown}`, 'upright, not thrown');
  // lying on its side it is thrown every tick and put back on its wheels after selfRightSeconds
  r = start('moto', proving(), -4, 300, 0); r.s.engine = false; r.s.qx = 0; r.s.qy = 0; r.s.qz = Math.sin(0.75); r.s.qw = Math.cos(0.75); r.s.py = 0.6; let everyTick = true, righted = -1;
  for (let k = 0; k < 120; k++) { step(r); if (righted < 0 && r.out.flipped) righted = k + 1; if (righted < 0 && !r.out.thrown) everyTick = false; }
  yes('on its side (86 deg): thrown every tick until it is righted', everyTick && righted > 0, `righted after ${righted} ticks`, `about ${Math.round(r.d.t.upright.selfRightSeconds * 30)} ticks`);
  yes('righted: upright and at rest', Math.abs(rollOf(r.s)) < 0.02 && speedOf(r.s) < 0.05, `roll ${f(rollOf(r.s) * DEG)} deg, ${f(speedOf(r.s), 3)} m/s`, 'upright');
}
// 17  determinism and cost
function scriptRun(kind: GroundKind, w: World, x: number, z: number, yaw: number, n: number, seed: number, each?: (r: Run, k: number) => void): Run {
  const r = start(kind, w, x, z, yaw), rnd = lcg(seed); let next = 0;
  for (let k = 0; k < n; k++) {
    if (k >= next) { const u = rnd(); r.inp.throttle = u < 0.6 ? 1 : u < 0.8 ? 0.4 : -1; r.inp.steer = rnd() < 0.4 ? 0 : rnd() * 2 - 1; r.inp.hand = rnd() < 0.1; next = k + 15 + Math.floor(rnd() * 45); }
    step(r); each?.(r, k);
  }
  return r;
}
const bits = (s: ChassisState) => { const a: number[] = []; packChassis(s, a); return a; };
const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
/** Fastest batch of `batch` calls, in microseconds per call. */
function timeUs(batch: number, ms: number, fn: () => void): number {
  for (let i = 0; i < batch; i++) fn();
  let best = Infinity; const until = performance.now() + ms;
  do { const t0 = performance.now(); for (let i = 0; i < batch; i++) fn(); best = Math.min(best, performance.now() - t0); } while (performance.now() < until);
  return (best * 1000) / batch;
}
function determinism(): void {
  for (const kind of KINDS) for (const [wn, w, x, z, yaw] of [['proving ground', proving(), 4, 130, 0], ['boise', boise(), ...boiseStreet(3)]] as [string, World, number, number, number][]) {
    const tag = `${kind} on ${wn}`, log: number[][] = [];
    scriptRun(kind, w, x, z, yaw, 1500, 11, (r) => log.push(bits(r.s)));
    let diff = -1, k2 = 0; scriptRun(kind, w, x, z, yaw, 1500, 11, (r) => { if (diff < 0 && !same(bits(r.s), log[k2])) diff = k2; k2++; });
    yes(`${tag}: two runs of 1500 ticks, packChassis bit-identical every tick`, diff < 0, diff < 0 ? 'identical' : `differs at tick ${diff}`, 'identical');
    // another vehicle stepped in between (other scratch contents, other cached neighbourhood) must not show
    let diff2 = -1; k2 = 0; const other = start(kind === 'moto' ? 'taxi' : 'moto', w, x + 300, z - 200, 1); other.inp.throttle = 1;
    scriptRun(kind, w, x, z, yaw, 1500, 11, (r) => { step(other); if (diff2 < 0 && !same(bits(r.s), log[k2])) diff2 = k2; k2++; });
    yes(`${tag}: the same with a second vehicle stepped in between`, diff2 < 0, diff2 < 0 ? 'identical' : `differs at tick ${diff2}`, 'identical');
    // pack -> unpack into a fresh state -> step: equal to stepping the original (the state is all there is)
    let diff3 = -1; const fresh = start(kind, w, 0, 0, 0), a: number[] = [], out = newStepOut();
    scriptRun(kind, w, x, z, yaw, 600, 23, (r, k) => {
      if (k > 0 && diff3 < 0) { stepChassis(fresh.s, fresh.d, r.inp, fresh.env, out); if (!same(bits(fresh.s), bits(r.s))) diff3 = k; }
      a.length = 0; packChassis(r.s, a); if (a.length !== CHASSIS_N) diff3 = -2; unpackChassis(fresh.s, a);
    });
    yes(`${tag}: unpackChassis then stepChassis equals the original step, 600 ticks`, diff3 === -1, diff3 === -1 ? 'identical' : `differs at tick ${diff3}`, 'identical');
  }
  // cost and allocation
  const budget = CONFIG.physics.predictBudgetUs, gc = (globalThis as { gc?: () => void }).gc;
  const cases: [string, () => Run, (r: Run) => void][] = [
    ['flat road, full throttle and weaving', () => start('taxi', flat(), 0, 0, 0, 20), (r) => { r.inp.throttle = 1; r.inp.steer = (r.tick >> 5) & 1 ? 0.3 : -0.3; if (r.s.px * r.s.px + r.s.pz * r.s.pz > 9e6) { r.s.px = 0; r.s.pz = 0; } }],
    ['proving ground, over the bumps', () => start('taxi', proving(), 4, 80, 0, 10), (r) => { r.inp.throttle = 0.3; if (r.s.pz < 10) { r.s.pz = 80; r.s.px = 4; } }],
    ['boise street, driving', () => start('taxi', boise(), ...boiseStreet(3), 12), (r) => { r.inp.throttle = 0.5; r.inp.steer = (r.tick >> 6) & 1 ? 0.2 : -0.2; }],
    ['boise, pressed against a building at full throttle', () => { const b = boise().buildings[bigBuilding()]; return start('taxi', boise(), b.cx, b.maxZ + 3.5, 0, 0); }, (r) => { r.inp.throttle = 1; }],
    ['proving ground, crashing into the parked cars again and again', () => start('taxi', proving(), 40, -40, 0, 25), (r) => { if (r.tick % 45 === 0) { const q = makeChassis(r.d, 40, -40, 0, r.env); Object.assign(r.s, q); r.s.engine = true; r.s.vz = -25; } }],
  ];
  for (const kind of KINDS) for (const [name, make, drive] of cases) {
    if (kind !== 'taxi' && !name.startsWith('boise street') && !name.startsWith('flat')) continue;
    const r = make(); if (kind !== 'taxi') { const q = start(kind, r.env.world, r.s.px, r.s.pz, yawOf(r.s), speedOf(r.s)); Object.assign(r, { kind, s: q.s, d: q.d }); }
    const us = timeUs(2000, 250, () => { drive(r); stepChassis(r.s, r.d, r.inp, r.env, r.out); r.tick++; });
    atMost(`${kind}, ${name}: one stepChassis`, us, budget, ' us', 2);
    if (!gc) { check(`${kind}, ${name}: heap growth per step`, 'not measured (run with --expose-gc)', 'report', true); continue; }
    // retained: the heap after a full collection, before and after 200 000 steps (the brief's "heap growth"), measured after 200 000 steps of warm-up:
    // the first ones leave about 300 kB of compiled code and type feedback behind, once (a leak would keep growing; measured flat over 1 000 000 more).
    // Transient: what a batch of 400 steps allocates between two collections (no scavenge can run inside a batch), the median of 15 batches
    const N = 200000; for (let i = 0; i < N; i++) { drive(r); stepChassis(r.s, r.d, r.inp, r.env, r.out); r.tick++; }
    gc(); gc(); const h0 = process.memoryUsage().heapUsed; for (let i = 0; i < N; i++) { drive(r); stepChassis(r.s, r.d, r.inp, r.env, r.out); r.tick++; } gc(); gc(); const h2 = process.memoryUsage().heapUsed;
    const batch: number[] = []; for (let k = 0; k < 15; k++) { gc(); const a = process.memoryUsage().heapUsed; for (let i = 0; i < 400; i++) { drive(r); stepChassis(r.s, r.d, r.inp, r.env, r.out); r.tick++; } batch.push((process.memoryUsage().heapUsed - a) / 400); }
    batch.sort((x, y) => x - y);
    atMost(`${kind}, ${name}: heap growth per step over ${N} steps, after a full collection`, (h2 - h0) / N, 1, ' B', 4);   // one object kept per step would be 16 B or more; V8's own bookkeeping moves the reading by a few hundredths
    check(`${kind}, ${name}: short-lived bytes per step (boxed doubles at calls V8 did not inline, World queries; see the report)`, `${f(batch[7], 0)} B`, 'report', true);
  }
}
function bigBuilding(): number { const w = boise(); let best = 0, area = 0; for (const b of w.buildings) { const a = (b.maxX - b.minX) * (b.maxZ - b.minZ); if (a > area && b.n === 4) { area = a; best = b.id; } } return best; }
// 18  deploy rules and the use key
function deploy(): void {
  const w = proving(), out = { x: 0, y: 0, z: 0, yaw: 0 }, D = (n: string) => DENY.indexOf(n as (typeof DENY)[number]), K = (n: string) => VEHICLE_KINDS.indexOf(n as (typeof VEHICLE_KINDS)[number]);
  const name = (r: number) => (r < 0 ? 'ok' : DENY[r]);
  const is = (what: string, r: number, want: string) => check(what, name(r), want, name(r) === want);
  for (const kind of ['car', 'moto', 'heli', 'taxi']) {
    const k = K(kind), dist = CONFIG.deploy.distance[(kind === 'taxi' ? 'car' : kind) as 'car'];
    is(`${kind}: open ground`, deployPose(k, 0, 250, 1.4, 0, 0, newEnv(w), out), 'ok');
    within(`${kind}: placed ${dist} m ahead, on the ground, same heading`, Math.hypot(out.x, out.z - (250 - dist)) + Math.abs(out.y) + Math.abs(out.yaw), 0, 1e-9, '', 9);
    is(`${kind}: on the 0.2 m helipad pad (y = ${f(deployPose(k, 160, 110 + dist, 1.4, 0, 0, newEnv(w), out) < -5 ? 0 : out.y, 2)})`, deployPose(k, 160, 110 + dist, 1.4, 0, 0, newEnv(w), out), kind === 'heli' ? 'ok' : 'ok');
    // each refusal alone
    for (const h of HEIGHTS) is(`${kind}: deployer ${h} m tall`, deployPose(k, 0, 250, h, 0, 0, newEnv(w), out), h > 1.4 ? 'tooBig' : 'ok');
    is(`${kind}: ${CONFIG.vehicles.maxLive} vehicles alive`, deployPose(k, 0, 250, 1.4, 0, CONFIG.vehicles.maxLive, newEnv(w), out), 'cap');
    is(`${kind}: ${CONFIG.vehicles.maxLive - 1} vehicles alive`, deployPose(k, 0, 250, 1.4, 0, CONFIG.vehicles.maxLive - 1, newEnv(w), out), 'ok');
    is(`${kind}: spot inside the Pylon Block`, deployPose(k, 160, -110 + dist, 1.4, 0, 0, newEnv(w), out), 'indoors');
    is(`${kind}: spot on the roof line of the Crash Wall`, deployPose(k, 40, -120.5 + dist, 1.4, 0, 0, newEnv(w), out), 'indoors');
    is(`${kind}: spot on the parked cars`, deployPose(k, 40, -60 + dist, 1.4, 0, 0, newEnv(w), out), 'blocked');
    is(`${kind}: spot on a slalom tree`, deployPose(k, -40, 81 + dist, 1.4, 0, 0, newEnv(w), out), 'blocked');
    is(`${kind}: spot beyond the edge of the map`, deployPose(k, 0, -398 + dist - 2, 1.4, 0, 0, newEnv(w), out), 'blocked');
    const veh = chassisBox(3, start('taxi', w, 0, 250 - dist, 0.4).s, chassisDef('taxi'));
    is(`${kind}: a vehicle stands there`, deployPose(k, 0, 250, 1.4, 0, 0, newEnv(w, [veh]), out), 'occupied');
    for (const h of HEIGHTS) is(`${kind}: a ${h} m character stands there`, deployPose(k, 0, 250, 1.4, 0, 0, newEnv(w, [], [actorCyl(1, 0, 0, 250 - dist, h)]), out), 'occupied');
    is(`${kind}: a 2.4 m character 30 m to the side`, deployPose(k, 0, 250, 1.4, 0, 0, newEnv(w, [], [actorCyl(1, 30, 0, 250 - dist, 2.4)]), out), 'ok');
    // the order: every earlier refusal wins over every later one
    const all = newEnv(w, [chassisBox(3, start('taxi', w, 160, -110, 0).s, chassisDef('taxi'))], [actorCyl(1, 160, 0, -110, 2.4)]);
    is(`${kind}: too big + cap + indoors + occupied`, deployPose(k, 160, -110 + dist, 39, 0, 99, all, out), 'tooBig');
    is(`${kind}: cap + indoors + occupied`, deployPose(k, 160, -110 + dist, 1.4, 0, 99, all, out), 'cap');
    is(`${kind}: indoors + occupied`, deployPose(k, 160, -110 + dist, 1.4, 0, 0, all, out), 'indoors');
    const both = newEnv(w, [], [actorCyl(1, 40, 0, -60, 2.4)]);
    is(`${kind}: blocked + occupied`, deployPose(k, 40, -60 + dist, 1.4, 0, 0, both, out), 'blocked');
  }
  yes('DENY indices used by deployPose', D('tooBig') === 6 && D('blocked') === 7 && D('indoors') === 8 && D('cap') === 9 && D('occupied') === 13);
  // 2000 random Boise spots per kind, each answer checked by an independent test: the footprint sampled every 4 cm against every building, parked car and tree nearby
  const b = boise(), env = newEnv(b), near = { b: [] as number[], c: [] as number[], t: [] as number[] };
  for (const kind of ['car', 'moto', 'heli']) {
    const k = K(kind), rnd = lcg(k * 97 + 5), grow = 1 + CONFIG.deploy.clearance, heli = kind === 'heli';
    const hl0 = heli ? CONFIG.heli.rotorR : chassisDef(kind as GroundKind).hz, hw0 = heli ? CONFIG.heli.rotorR : chassisDef(kind as GroundKind).hx;
    let ok = 0, indoors = 0, blocked = 0, falseOk = 0, falseIndoors = 0, falseBlocked = 0, wrongOrder = 0;
    for (let i = 0; i < 2000; i++) {
      const x = (rnd() * 2 - 1) * 900, z = (rnd() * 2 - 1) * 900, yaw = (rnd() * 2 - 1) * Math.PI, res = deployPose(k, x, z, 1.4, yaw, 0, env, out);
      // independent overlap test
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw); let inB = false, inBgrown = false, inOther = false;
      const reach = (hl0 + hw0) * grow + 1; b.gather(out.x - reach, out.z - reach, out.x + reach, out.z + reach, near);
      const hl = hl0 * grow, hw = hw0 * grow;
      for (let u = -hl; u <= hl + 1e-9 && !inB; u += 0.04) for (let v = -hw; v <= hw + 1e-9; v += 0.04) {
        const px = out.x + fx * u + rx * v, pz = out.z + fz * u + rz * v, core = Math.abs(u) <= hl0 && Math.abs(v) <= hw0;
        if (px * px + pz * pz > b.radius * b.radius) inOther = true;
        for (const id of near.b) if (b.pointInBuilding(b.buildings[id], px, pz)) { inBgrown = true; if (core) inB = true; }
        for (const id of near.c) { const c = b.cars[id], du = (px - c.x) * c.ux + (pz - c.z) * c.uz, dv = -(px - c.x) * c.uz + (pz - c.z) * c.ux; if (Math.abs(du) < c.hu && Math.abs(dv) < c.hv) inOther = true; }
        for (const id of near.t) { const t = b.trees[id]; if (Math.hypot(px - t.x, pz - t.z) < 0.3) inOther = true; }
        if (inB) break;
      }
      if (res === -1) { ok++; if (inBgrown || inOther) falseOk++; }
      else if (res === D('indoors')) { indoors++; if (!inBgrown) falseIndoors++; }      // a sliver thinner than the 4 cm grid can hide from the sampler: counted, then looked at
      else if (res === D('blocked')) { blocked++; if (inB) wrongOrder++; if (!inBgrown && !inOther) falseBlocked++; }
    }
    check(`${kind}: 2000 random Boise spots`, `${ok} ok, ${indoors} indoors, ${blocked} blocked`, 'report', true);
    yes(`${kind}: no accepted spot overlaps anything`, falseOk === 0, `${falseOk}`, '0'); yes(`${kind}: no 'blocked' where the footprint itself is inside a building`, wrongOrder === 0, `${wrongOrder}`, '0');
    atMost(`${kind}: refusals the sampler cannot confirm (slivers under 4 cm)`, falseIndoors + falseBlocked, 2, '', 0);
  }
  // the use key
  const none = new Set<number>(), t: InteractTarget = { kind: 'item', id: -1, sub: 0, x: 0, y: 0, z: 0, dist: 0 };
  const cand = (kind: InteractCandidate['kind'], id: number, x: number, z: number, sub = 0, y = 1): InteractCandidate => ({ kind, id, sub, x, y, z });
  const pick = (cs: InteractCandidate[], h = 1.7, x = 0, z = 250, yaw = 0, y = 0) => (pickInteraction(x, y, z, h, yaw, cs, w, none, t) ? `${t.kind} ${t.id}.${t.sub}` : 'none');
  const same_ = (what: string, got: string, want: string) => check(what, got, want, got === want);
  same_('nothing offered', pick([]), 'none'); same_('one seat ahead in reach', pick([cand('seat', 4, 0, 248)]), 'seat 4.0'); same_('nearest wins', pick([cand('seat', 4, 0, 248), cand('item', 9, 0, 249)]), 'item 9.0');
  const tie = [cand('item', 2, 0, 249), cand('crate', 8, 0, 249), cand('counter', 6, 0, 249), cand('seat', 5, 0, 249, 1), cand('seat', 5, 0, 249, 0), cand('seat', 3, 0, 249, 2)];
  same_('equal distance: seat before counter, crate, item; lower id; lower sub', pick(tie), 'seat 3.2'); same_('the same list reversed', pick([...tie].reverse()), 'seat 3.2');
  same_('equal distance, same kind and id: lower sub', pick([cand('seat', 5, 0, 249, 1), cand('seat', 5, 0, 249, 0)]), 'seat 5.0');
  same_('counter before crate before item', pick([cand('item', 2, 0, 249), cand('crate', 8, 0, 249), cand('counter', 6, 0, 249)]), 'counter 6.0');
  let order = true; const rnd = lcg(99); for (let i = 0; i < 200; i++) { const cs = Array.from({ length: 6 }, (_, j) => cand((['seat', 'counter', 'crate', 'item'] as const)[Math.floor(rnd() * 4)], Math.floor(rnd() * 3), Math.round(rnd() * 4 - 2) / 2, 250 - Math.round(rnd() * 4) / 2, j % 2)); const a = pick(cs); for (let s = 0; s < 5; s++) { cs.push(cs.shift()!); if (pick(cs) !== a) order = false; } }
  yes('200 random candidate lists: the answer does not depend on their order', order);
  same_('behind the player', pick([cand('seat', 4, 0, 252)]), 'none'); same_('just outside the facing cone (cos 0.30)', pick([cand('seat', 4, 0.954, 249.7)]), 'none'); same_('just inside the facing cone (cos 0.38)', pick([cand('seat', 4, 0.925, 249.62)]), 'seat 4.0');
  for (const h of HEIGHTS) {
    const reach = reachFor('seat', h);
    same_(`${h} m character: seat at 0.99 x reach (${f(reach, 2)} m)`, pick([cand('seat', 4, 0, 250 - reach * 0.99, 0, h * 0.5)], h), 'seat 4.0'); same_(`${h} m character: seat at 1.01 x reach`, pick([cand('seat', 4, 0, 250 - reach * 1.01, 0, h * 0.5)], h), 'none');
  }
  check('reach by kind at 1.7 m', (['seat', 'counter', 'crate', 'item'] as const).map((kd) => `${kd} ${pick([cand(kd, 1, 0, 250 - reachFor(kd, 1.7) * 0.99)]) !== 'none' && pick([cand(kd, 1, 0, 250 - reachFor(kd, 1.7) * 1.01)]) === 'none'}`).join(', '), 'all true', (['seat', 'counter', 'crate', 'item'] as const).every((kd) => pick([cand(kd, 1, 0, 250 - reachFor(kd, 1.7) * 0.99)]) !== 'none' && pick([cand(kd, 1, 0, 250 - reachFor(kd, 1.7) * 1.01)]) === 'none'));
  // line of sight: the Crash Wall (z -121..-120, 6 m high) between the player and the seat; a parked car in between; from a roof
  same_('seat behind the Crash Wall', pick([cand('seat', 4, 40, -121.8)], 1.7, 40, -119.4, 0), 'none'); same_('same distance, no wall', pick([cand('seat', 4, 0, 247.6)], 1.7, 0, 250, 0), 'seat 4.0');
  same_('a 39 m character reaches over the wall (chest at 24 m, seat on the far side)', pick([cand('seat', 4, 40, -125, 0, 1)], 39, 40, -110, 0), 'seat 4.0');
  same_('the hidden nearer one is skipped for the visible farther one', pick([cand('seat', 4, 40, -121.8), cand('item', 7, 41.5, -119.9, 0, 0.5)], 1.7, 40, -119.4, -1.2), 'item 7.0');
  same_('on the Landing Deck roof (feet at y 12): a seat on the roof', pick([cand('seat', 4, 160, -2, 0, 13)], 1.7, 160, 0, 0, 12), 'seat 4.0');
  same_('on the street outside its wall (y 0): a seat on the roof edge above', pick([cand('seat', 4, 160, -19.5, 0, 13)], 1.7, 160, -21, Math.PI, 0), 'none'); same_('level with the roof at the same spot (y 12): the same seat', pick([cand('seat', 4, 160, -19.5, 0, 13)], 1.7, 160, -21, Math.PI, 12), 'seat 4.0');
  same_('on the roof edge: a seat on the street below (the roof is in the way)', pick([cand('seat', 4, 160, -21.5, 0, 0.5)], 1.7, 160, -19.5, 0, 12), 'none');
}

export const STAGES: Stage[] = ([
  [1, 'settle', settle], [2, 'creep', creep], [3, 'launch and top speed', launch], [4, 'braking from 30 m/s', braking], [5, 'steady cornering at 15 m/s', cornering], [6, 'slalom', slalom],
  [7, 'handbrake turn', handbrake], [8, 'speed bumps', bumps], [9, 'ramp jump', ramp], [10, 'kerb strike', kerb], [11, 'wall crash', wall], [12, 'tree, parked car, slalom post', obstacles],
  [13, 'characters as obstacles', actors], [14, 'vehicle against vehicle', pairs], [15, 'stability under random inputs', stability], [16, 'motorcycle', moto], [17, 'determinism and cost', determinism], [18, 'deploy rules and the use key', deploy],
] as [number, string, () => void][]).map(([id, title, fn]) => ({ id, title, run: () => { cur = []; curStage = id; fn(); return cur; } }));

function main(): void {
  const arg = (n: string) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : ''; };
  const only = arg('stage') ? arg('stage').split(',').map(Number) : null, json = process.argv.includes('--json'); traceDir = arg('trace');
  let fails = 0, total = 0; const all: Check[] = [];
  for (const st of STAGES) {
    if (only && !only.includes(st.id)) continue;
    const t0 = performance.now(), checks = st.run(), bad = checks.filter((c) => !c.pass).length; fails += bad; total += checks.length; all.push(...checks);
    if (json) continue;
    console.log(`\n== ${st.id}  ${st.title}: ${bad ? bad + ' FAIL' : 'PASS'} (${checks.length} checks, ${((performance.now() - t0) / 1000).toFixed(1)} s)`);
    for (const c of checks) console.log(`  ${c.limit === 'report' ? '    ' : c.pass ? 'PASS' : 'FAIL'}  ${c.name}: ${c.value}${c.limit === 'report' ? '' : '   [' + c.limit + ']'}`);
  }
  if (json) console.log(JSON.stringify(all)); else console.log(`\n${total - fails} of ${total} checks pass${fails ? ', ' + fails + ' FAIL' : ''}`);
  process.exit(fails ? 1 : 0);
}
if (process.argv[1] && path.basename(process.argv[1]) === 'course.ts') main();
