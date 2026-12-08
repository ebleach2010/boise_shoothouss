/**
 * The helicopter test course: stages that fly the shared helicopter (shared/src/physics/heli.ts) headless with scripted
 * HeliInput (the public controls only), in open air over `new World(buildProvingGround())`, over a bare flat disc
 * (long straight runs) and over Boise. Every check prints the number it measured next to the limit it is held to, and
 * PASS or FAIL; the process exits non-zero on any FAIL.
 *   npx tsx tools/physics/heli-course.ts [--stage=4,5] [--trace=dir] [--json]
 *   node --expose-gc --import tsx tools/physics/heli-course.ts --stage=16   (the heap-growth check needs the collector)
 * --trace writes one JSON file per recorded run (time series for plots) into dir. shared/test/heliCourse.test.ts runs
 * the same stages as assertions. Limits come from the build brief, from the contract in heli.ts, or from what the
 * config asks for (a rate of 1.4 rad/s must measure 1.4 rad/s); none is fitted to the output.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  World, type MapData, CONFIG, DT, buildProvingGround, charMass, playerRadius, newBody, type Building,
  type HeliDef, type HeliState, type HeliInput, type PhysEnv, type StepOut, type ActorCyl,
  heliDef, makeHeli, stepHeli, packHeli, unpackHeli, HELI_N, turretAim, heliAtRest, heliGrounded, heliSeatPosition, newStepOut, bodyAxes, solidFor, actorCyl,
} from '@dr/shared';

export interface Check { stage: number; name: string; value: string; limit: string; pass: boolean }
export interface Stage { id: number; title: string; run: () => Check[] }

const H = CONFIG.heli, G = CONFIG.physics.gravity, DEG = 180 / Math.PI, HZ = CONFIG.tickRate;
const HEIGHTS = [0.1524, 2.4, 39, 392];   // the four character sizes every size rule is tested at, m
const f = (v: number, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : String(v));
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const sec = (s: number) => Math.round(s * HZ);

// ---- worlds ---------------------------------------------------------------------------------------------------------
let provingW: World | null = null, flatW: World | null = null, boiseW: World | null = null, boiseMap: MapData | null = null;
const proving = () => provingW ?? (provingW = new World(buildProvingGround()));
/** A bare disc 8 km across: nothing to hit and no surface features, for long straight runs. */
const flat = () => flatW ?? (flatW = new World({ ...buildProvingGround(), meta: { ...buildProvingGround().meta, radius: 4000 }, buildings: [], roads: [], areas: [], cars: [], trees: [], spawns: [], surf: [] }));
function boise(): World {
  if (!boiseW) { boiseMap = JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData; boiseW = new World(boiseMap); }
  return boiseW;
}
const newEnv = (world: World, actors: ActorCyl[] = []): PhysEnv => ({ world, destroyed: new Set<number>(), others: [], actors });
const PAD = { x: 160, z: 110, y: 0.2, half: 8 };          // the proving ground's helipad
const DECK = { x: 160, z: 0, y: 12 };                       // Landing Deck roof, x 140..180, z -20..20
const ARENA = { x: 0, z: -270 };                            // nothing solid within 115 m

// ---- a run: one helicopter, its inputs and what was seen -------------------------------------------------------------
let traceDir = '';
const M = new Float64Array(9);
interface Run {
  s: HeliState; d: HeliDef; env: PhysEnv; inp: HeliInput; out: StepOut; tick: number;
  crashed: boolean; crashTick: number; crashSpeed: number; crashKind: string; maxHit: number; rows: number[][] | null; name: string;
}
/** On its skids (engine off) when `air` is false; otherwise in the air at height y with the rotor up to speed, hovering collective, engine on. */
function start(world: World, x: number, y: number, z: number, yaw: number, air: boolean, assist: boolean, trace = '', env: PhysEnv = newEnv(world)): Run {
  const d = heliDef(), s = makeHeli(d, x, air ? 1e4 : y + 1, z, yaw, env);
  if (air) { s.py = y; s.rotor = 1; s.col = d.hov; s.engine = true; }
  return { s, d, env, inp: { collective: 0, pitch: 0, roll: 0, yaw: 0, assist }, out: newStepOut(), tick: 0, crashed: false, crashTick: -1, crashSpeed: 0, crashKind: '', maxHit: 0, rows: trace && traceDir ? [] : null, name: trace };
}
const yawOf = (s: HeliState) => { bodyAxes(s, M); return Math.atan2(-M[2], M[0]); };                      // heading as MoveState.yaw (+ = left of north), from the right axis: the heading frame of the assist
const courseOf = (s: HeliState) => Math.atan2(-s.vx, -s.vz);                                                // direction of travel, same convention
const pitchOf = (s: HeliState) => { bodyAxes(s, M); return Math.asin(clamp(-M[7], -1, 1)); };           // nose up +
const bankOf = (s: HeliState) => { bodyAxes(s, M); return -Math.asin(clamp(M[1], -1, 1)); };            // right side down + (banked right)
const tiltOf = (s: HeliState) => { bodyAxes(s, M); return Math.acos(clamp(M[4], -1, 1)); };
const hspeed = (s: HeliState) => Math.hypot(s.vx, s.vz);
const speedOf = (s: HeliState) => Math.hypot(s.vx, s.vy, s.vz);
const fwdSpeed = (s: HeliState) => { const y = yawOf(s); return -Math.sin(y) * s.vx - Math.cos(y) * s.vz; };   // horizontal, along the heading
const altOf = (r: Run) => r.s.py - r.env.world.groundBelow(r.s.px, r.s.py, r.s.pz);                           // centre of mass above what is below it
const wrap = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const bits = (s: HeliState) => { const a: number[] = []; packHeli(s, a); return a; };
const finite = (s: HeliState) => bits(s).every(Number.isFinite);
const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
function step(r: Run, n = 1, each?: (r: Run) => void): void {
  for (let k = 0; k < n; k++) {
    each?.(r); stepHeli(r.s, r.d, r.inp, r.env, r.out); r.tick++;
    if (r.out.crashed && !r.crashed) { r.crashed = true; r.crashTick = r.tick; r.crashSpeed = r.out.hitSpeed; r.crashKind = r.out.hitKind; }
    if (r.out.hitSpeed > r.maxHit) r.maxHit = r.out.hitSpeed;
    if (r.rows) r.rows.push([r.tick * DT, r.s.px, r.s.py, r.s.pz, speedOf(r.s), r.s.vy, pitchOf(r.s) * DEG, bankOf(r.s) * DEG, yawOf(r.s) * DEG, r.s.rotor, r.s.col, hspeed(r.s), altOf(r), r.inp.collective, r.inp.pitch, r.inp.roll, r.inp.yaw]);
  }
}
function finish(r: Run): void {
  if (!r.rows) return;
  mkdirSync(traceDir, { recursive: true });
  writeFileSync(path.join(traceDir, r.name + '.json'), JSON.stringify({ name: r.name, cols: ['t', 'x', 'y', 'z', 'v', 'vy', 'pitch', 'bank', 'yaw', 'rotor', 'col', 'hv', 'alt', 'inC', 'inP', 'inR', 'inY'], rows: r.rows }));
}

// ---- checks -----------------------------------------------------------------------------------------------------------
let cur: Check[] = [], curStage = 0;
const check = (name: string, value: string, limit: string, pass: boolean) => { cur.push({ stage: curStage, name, value, limit, pass }); };
const report = (name: string, value: string) => check(name, value, 'report', true);
const atMost = (name: string, v: number, max: number, unit = '', n = 2) => check(name, `${f(v, n)}${unit}`, `<= ${max}${unit}`, v <= max);
const atLeast = (name: string, v: number, min: number, unit = '', n = 2) => check(name, `${f(v, n)}${unit}`, `>= ${min}${unit}`, v >= min);
const within = (name: string, v: number, lo: number, hi: number, unit = '', n = 2) => check(name, `${f(v, n)}${unit}`, `${lo}..${hi}${unit}`, v >= lo && v <= hi);
const yes = (name: string, ok: boolean, value = ok ? 'yes' : 'no', limit = 'yes') => check(name, value, limit, ok);

// ---- geometry probes ----------------------------------------------------------------------------------------------------
const tmpO = { e: 0, x: 0, z: 0, s: 0 };
/** Deepest any of the fuselage box's 8 corners and its centre is inside a standing building below its roof, m (0 = outside). */
function buildingDepth(r: Run): number {
  const s = r.s, d = r.d, w = r.env.world; bodyAxes(s, M); let worst = 0;
  for (let i = 0; i < 9; i++) {
    const sx = i === 8 ? 0 : i & 1 ? 1 : -1, sy = i === 8 ? 0 : i & 2 ? 1 : -1, sz = i === 8 ? 0 : i & 4 ? 1 : -1;
    const lx = sx * d.hx, ly = sy * d.hy + d.cy, lz = sz * d.hz;
    const x = s.px + M[0] * lx + M[3] * ly + M[6] * lz, y = s.py + M[1] * lx + M[4] * ly + M[7] * lz, z = s.pz + M[2] * lx + M[5] * ly + M[8] * lz;
    const b: Building | null = w.buildingAt(x, z, r.env.destroyed); if (!b || y >= b.h) continue;
    worst = Math.max(worst, Math.min(w.closestOnOutline(b, x, z, tmpO), b.h - y));
  }
  return worst;
}
/** Deepest any fuselage sample point (corners, edge middles, face centres) is inside the actor's cylinder, m. */
function actorDepth(r: Run, a: ActorCyl): number {
  const s = r.s, d = r.d; bodyAxes(s, M); let worst = 0;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    const lx = i * d.hx, ly = j * d.hy + d.cy, lz = k * d.hz;
    const x = s.px + M[0] * lx + M[3] * ly + M[6] * lz, y = s.py + M[1] * lx + M[4] * ly + M[7] * lz, z = s.pz + M[2] * lx + M[5] * ly + M[8] * lz;
    if (y < a.y || y > a.y + a.h) continue;
    worst = Math.max(worst, a.r - Math.hypot(x - a.x, z - a.z));
  }
  return worst;
}

// ---- pilots (public inputs only) ------------------------------------------------------------------------------------
/**
 * A scripted pilot WITHOUT the assist: PD loops from what a player sees (position, speed, attitude) to stick, pedals
 * and collective, each clamped to -1..1. It is a test of the controls, not of a hidden autopilot: everything it does
 * goes through HeliInput like a human's hands.
 */
function rawPilot(r: Run, tx: number, ty: number, tz: number, tyaw: number): void {
  const s = r.s, y = yawOf(s), fx = -Math.sin(y), fz = -Math.cos(y), rx = Math.cos(y), rz = -Math.sin(y);
  const eF = (tx - s.px) * fx + (tz - s.pz) * fz, eR = (tx - s.px) * rx + (tz - s.pz) * rz, vF = s.vx * fx + s.vz * fz, vR = s.vx * rx + s.vz * rz;
  const aF = clamp(0.3 * eF - 0.9 * vF, -3, 3), aR = clamp(0.3 * eR - 0.9 * vR, -3, 3);            // wanted accelerations, m/s^2
  const noseDown = aF / G, bankRight = aR / G;                                                     // wanted tilts (small angles)
  r.inp.pitch = clamp((4 * (noseDown + pitchOf(s))) / H.pitchRate, -1, 1);                         // pitchOf: nose up +
  r.inp.roll = clamp((4 * (bankRight - bankOf(s))) / H.rollRate, -1, 1);
  r.inp.yaw = clamp((-2 * wrap(tyaw - y)) / H.yawRate, -1, 1);                                       // yaw + = left; pedal + = right
  r.inp.collective = clamp(0.25 * (ty - s.py) - 0.4 * s.vy, -1, 1);
}

// 1  spool-up and take-off
function spool(): void {
  const r = start(proving(), PAD.x, PAD.y, PAD.z, Math.PI / 2, false, false, 's1-spool'); r.s.engine = true; r.inp.collective = 1;
  const y0 = r.s.py; let tLift = -1, tRotor = -1, rise = 0, tOff = -1;
  while (r.tick < sec(10)) {
    step(r);
    if (tRotor < 0 && r.s.rotor >= 1) tRotor = r.tick * DT;
    if (r.s.rotor <= H.liftRotor) rise = Math.max(rise, Math.abs(r.s.py - y0));
    if (tLift < 0 && r.s.rotor > H.liftRotor) tLift = r.tick * DT;
    if (tOff < 0 && !heliGrounded(r.s, r.d, r.env)) tOff = r.tick * DT;
  }
  finish(r);
  within('rotor reaches full speed (spoolUp)', tRotor, H.spoolUp - 0.05, H.spoolUp + 0.05, ' s');
  atMost('full collective while rotor <= liftRotor: body moves at most', rise, 0.001, ' m', 4);
  within('first lift at rotor = liftRotor', tLift, H.spoolUp * H.liftRotor - 0.05, H.spoolUp * H.liftRotor + 0.05, ' s');
  within('skids leave the pad (full collective held from engine start)', tOff, tLift, H.spoolUp + 1, ' s');
  atLeast('height after 10 s', r.s.py - y0, 20, ' m', 1);
  // rotor at rest gives no lift, whatever the collective, also in the air
  const q = start(flat(), 0, 100, 0, 0, true, false); q.s.rotor = 0; q.s.engine = false; q.inp.collective = 1; step(q, 30);
  const k = H.dragLin[1], free = -(G / k) * (1 - Math.exp(-k));   // falling against the vertical drag alone
  within(`rotor stopped, full collective, 1 s from rest in the air: vy against a thrustless fall's ${f(free, 3)}`, q.s.vy / free, 0.99, 1.01, ' x', 4);
  // on the skids, the engine running, hands off: it stays down (a hover input never floats it off)
  const g = start(proving(), PAD.x, PAD.y, PAD.z, 0, false, true); g.s.engine = true; const gy = g.s.py; step(g, sec(15));
  atMost('engine on, assist on, hands off for 15 s on the pad: height change', Math.abs(g.s.py - gy), 0.01, ' m', 4);
  const g2 = start(proving(), PAD.x, PAD.y, PAD.z, 0, false, false); g2.s.engine = true; step(g2, sec(15));
  atMost('the same with the assist off', Math.abs(g2.s.py - gy), 0.01, ' m', 4);
  // cyclic on the skids with the collective down does not tip it over
  g.inp.pitch = 1; g.inp.roll = 1; step(g, sec(3)); g.inp.assist = false; step(g, sec(3));
  atMost('full cyclic for 6 s on the skids (assist on, then off): tilt', tiltOf(g.s) * DEG, H.landing.maxTilt * DEG, ' deg', 1);
  yes('... and no crash', !g.crashed);
}

// 2  hover with the assist, hands off
function hoverAssist(): void {
  for (const [wn, w, x, z] of [['proving ground arena', proving(), ARENA.x, ARENA.z], ['Boise, over the street', boise(), ...boiseSpot()]] as [string, World, number, number][]) {
    // a real hover entry: engine start on the ground, full collective to 20 m, then hands off. Measured from 3 s after the release
    const r = start(w, x, 0, z, 0.3, false, true, wn.startsWith('proving') ? 's2-takeoff-hover' : ''); r.s.engine = true; r.inp.collective = 1;
    while (altOf(r) < 20 + 1.2 && r.tick < sec(30)) step(r);
    r.inp.collective = 0; step(r, sec(3));
    const x0 = r.s.px, y0 = r.s.py, z0 = r.s.pz; let drift = 0, dy = 0;
    for (let k = 0; k < sec(30); k++) { step(r); drift = Math.max(drift, Math.hypot(r.s.px - x0, r.s.pz - z0)); dy = Math.max(dy, Math.abs(r.s.py - y0)); }
    finish(r);
    atMost(`${wn}: take-off to 20 m, released, 30 s hands off: horizontal drift`, drift, 1, ' m', 3); atMost(`${wn}: altitude change`, dy, 0.5, ' m', 3);
    // nudged: 0.6 m/s sideways and 0.1 rad of nose-down tilt, then hands off
    const q = start(w, x, 0, z, 0.3, true, true, wn.startsWith('proving') ? 's2-nudge' : ''); q.s.py = w.groundBelow(x, 1e4, z) + 30; q.s.vx = 0.6; q.s.qx = Math.sin(-0.05); q.s.qw = Math.cos(-0.05);
    const qx0 = q.s.px, qy0 = q.s.py, qz0 = q.s.pz; let dr = 0, dh = 0, tilt = 0;
    for (let k = 0; k < sec(30); k++) { step(q); dr = Math.max(dr, Math.hypot(q.s.px - qx0, q.s.pz - qz0)); dh = Math.max(dh, Math.abs(q.s.py - qy0)); if (k > sec(5)) tilt = Math.max(tilt, tiltOf(q.s)); }
    finish(q);
    atMost(`${wn}: nudged (0.6 m/s, 0.1 rad), 30 s hands off: horizontal drift`, dr, 1, ' m', 3); atMost(`${wn}: nudged: altitude change`, dh, 0.5, ' m', 3);
    atMost(`${wn}: nudged: largest tilt after 5 s`, tilt * DEG, 0.1, ' deg', 4);
  }
  // from a disturbed attitude, hands off: settles to |v| < 0.5 within 6 s (contract)
  let worst = 0, worstName = '';
  for (const [pn, pitch, bank, v] of [['nose 0.5 rad down', -0.5, 0, 0], ['nose 0.5 rad up', 0.5, 0, 0], ['banked 0.5 rad right', 0, 0.5, 0], ['banked 0.5 rad left', 0, -0.5, 0], ['0.35 / 0.35', 0.35, 0.35, 0], ['level, drifting 8 m/s', 0, 0, 8], ['nose down 0.5, 8 m/s', -0.5, 0, 8]] as [string, number, number, number][]) {
    const r = start(flat(), 0, 60, 0, 0, true, true, pn === 'banked 0.5 rad right' ? 's2-recover' : '');
    // nose down is a negative rotation about the right axis (x), a right bank a negative rotation about the back axis (z)
    const qa = { x: Math.sin(pitch / 2), w: Math.cos(pitch / 2) }, qb = { z: Math.sin(-bank / 2), w: Math.cos(-bank / 2) };
    r.s.qx = qa.x * qb.w; r.s.qy = qa.x * qb.z; r.s.qz = qa.w * qb.z; r.s.qw = qa.w * qb.w; r.s.vz = -v;   // qa * qb
    let t = -1; for (let k = 0; k < sec(8); k++) { step(r); if (t < 0 && speedOf(r.s) < 0.5 && r.tick > 1) { let ok = true; const save = bits(r.s), sv = r.rows; r.rows = null; for (let j = 0; j < 30 && ok; j++) { step(r); ok = speedOf(r.s) < 0.5; } unpackHeli(r.s, save); r.tick -= 30; r.rows = sv; if (ok) t = r.tick * DT; } }
    finish(r);
    if (t < 0) t = Infinity; if (t > worst) { worst = t; worstName = pn; }
    atMost(`hands off from ${pn}: time until |v| stays < 0.5 m/s`, t, 6, ' s', 2);
  }
  report('slowest recovery', `${worstName}, ${f(worst)} s`);
}
function boiseSpot(): [number, number] { boise(); const s = boiseMap!.spawns[2]; return [s[0], s[1]]; }

// 3  hover with the assist OFF, flown by the scripted PD pilot through the public controls
function hoverRaw(): void {
  for (const [wn, w, x, z] of [['proving ground arena', proving(), ARENA.x, ARENA.z], ['Boise, over the street', boise(), ...boiseSpot()]] as [string, World, number, number][]) {
    const r = start(w, x, 0, z, 0, true, false, wn.startsWith('proving') ? 's3-rawhover' : ''); const ty = w.groundBelow(x, 1e4, z) + 30; r.s.py = ty;
    r.s.vx = 3; r.s.vz = -2;   // start with a drift for the pilot to kill
    step(r, sec(10), (q) => rawPilot(q, x, ty, z, 0));
    let drift = 0, dy = 0, sat = 0; const n = sec(30);
    for (let k = 0; k < n; k++) { step(r, 1, (q) => rawPilot(q, x, ty, z, 0)); drift = Math.max(drift, Math.hypot(r.s.px - x, r.s.pz - z)); dy = Math.max(dy, Math.abs(r.s.py - ty)); if (Math.abs(r.inp.pitch) === 1 || Math.abs(r.inp.roll) === 1 || Math.abs(r.inp.collective) === 1) sat++; }
    finish(r);
    atMost(`${wn}: PD pilot, 30 s after a 3.6 m/s drift was killed: distance from the spot`, drift, 1, ' m', 3); atMost(`${wn}: altitude error`, dy, 0.5, ' m', 3);
    report(`${wn}: ticks with a control at full deflection`, `${sat} of ${n}`);
  }
  // hands off at hover collective, assist off, level, out of ground effect: neither climbs nor sinks more than 0.2 m/s (contract)
  const r = start(flat(), 0, 100, 0, 0, true, false); r.s.col = r.d.hov; let vy = 0; for (let k = 0; k < sec(20); k++) { step(r); vy = Math.max(vy, Math.abs(r.s.vy)); }
  atMost('assist off, hands off, level at hover collective for 20 s: vertical speed', vy, 0.2, ' m/s', 4);
  // in ground effect the same hands-off hover floats up to about one rotor radius (the cushion), and no higher
  const q = start(flat(), 0, 2.5, 0, 0, true, false); for (let k = 0; k < sec(30); k++) step(q);
  within('assist off, hands off at 1 m skid height: floats up on the ground cushion to a skid height of (one rotor radius)', altOf(q) - 1.2, 0.95 * H.rotorR, 1.05 * H.rotorR, ' m', 2);
}

// 4  climb and descent
function climb(): void {
  const rate = (assist: boolean, c: number) => { const r = start(flat(), 0, 300, 0, 0, true, assist); r.inp.collective = c; step(r, sec(8)); const y0 = r.s.py; step(r, sec(2)); return (r.s.py - y0) / 2; };
  const rawUp = rate(false, 1), rawDown = rate(false, -1), aUp = rate(true, 1), aDown = rate(true, -1), half = rate(true, 0.5);
  report('raw, full collective: steady climb', `${f(rawUp)} m/s (thrust ${H.thrustG} g against ${H.dragLin[1]} 1/s vertical drag: ${f(((H.thrustG - 1) * G) / H.dragLin[1])} m/s)`);
  within('raw, full collective climb rate', rawUp, 6, 10, ' m/s'); within('raw, zero collective (fully down): sink rate', rawDown, -10, -6, ' m/s');
  within('assist, full collective: climb rate = assist.climb', aUp, H.assist.climb - 0.1, H.assist.climb + 0.1, ' m/s'); within('assist, half collective', half, H.assist.climb / 2 - 0.1, H.assist.climb / 2 + 0.1, ' m/s');
  within('assist, collective fully down: sink = assist.sink', aDown, -H.assist.sink - 0.1, -H.assist.sink + 0.1, ' m/s');
  atMost('assist.sink is a safe touchdown speed', H.assist.sink, H.landing.maxVSpeed, ' m/s');
  // climb from the ground to the head height of a 392 m giant, then hold it
  const r = start(proving(), ARENA.x, 0, ARENA.z, 0, false, true); r.s.engine = true; r.inp.collective = 1; let t = -1;
  while (r.tick < sec(120) && t < 0) { step(r); if (r.s.py >= 392) t = r.tick * DT; }
  r.inp.collective = 0; step(r, sec(3)); const y0 = r.s.py; step(r, sec(10));
  atMost('from engine start on the ground to 392 m (head of the win-size giant), assist full collective', t < 0 ? Infinity : t, 90, ' s', 1);
  atMost('then hands off at 392 m for 10 s: altitude change', Math.abs(r.s.py - y0), 0.5, ' m', 3);
}

// 5  forward flight
function forward(): void {
  // assist: full forward stick
  const r = start(flat(), 0, 50, 0, 0, true, true, 's5-forward'); r.inp.pitch = 1; let y0 = r.s.py, dy = 0, t90 = -1;
  const top = H.assist.tilt, vMax = (G * Math.tan(top)) / H.dragLin[2];
  for (let k = 0; k < sec(40); k++) { step(r); dy = Math.max(dy, Math.abs(r.s.py - y0)); if (t90 < 0 && fwdSpeed(r.s) > 0.9 * vMax) t90 = r.tick * DT; }
  finish(r);
  report('assist, full forward stick: nose', `${f(pitchOf(r.s) * DEG, 1)} deg (assist.tilt ${f(-top * DEG, 1)})`);
  within('assist, full forward: top speed (drag-limited: g tan(tilt) / dragLin[2])', fwdSpeed(r.s), vMax * 0.97, vMax * 1.03, ' m/s', 2);
  report('assist, full forward: time to 90 % of top speed', `${f(t90, 1)} s`);
  atMost('assist, full forward: altitude change (held by the assist)', dy, 1, ' m', 2);
  // raw: the PD pilot holds a steeper nose-down attitude and the altitude: the aircraft's own top speed
  for (const deg of [30, 45]) {
    const q = start(flat(), 0, 50, 0, 0, true, false); y0 = q.s.py; dy = 0;
    for (let k = 0; k < sec(50); k++) {
      step(q, 1, (p) => { p.inp.pitch = clamp((4 * (deg / DEG + pitchOf(p.s))) / H.pitchRate, -1, 1); p.inp.roll = clamp((-4 * bankOf(p.s)) / H.rollRate, -1, 1); p.inp.yaw = 0; p.inp.collective = clamp(0.3 * (y0 - p.s.py) - 0.5 * p.s.vy, -1, 1); });
      if (k > sec(30)) dy = Math.max(dy, Math.abs(q.s.py - y0));
    }
    const want = (G * Math.tan(deg / DEG)) / H.dragLin[2];
    within(`raw, pilot holds ${deg} deg nose down and the altitude: top speed`, fwdSpeed(q.s), Math.min(want, CONFIG.physics.maxLinVel) * 0.9, Math.min(want, CONFIG.physics.maxLinVel) * 1.05, ' m/s', 1);
    atMost(`raw, ${deg} deg: altitude error after it is up to speed`, dy, 2, ' m', 2);
  }
}

// 6  banked 180-degree turn at cruise (assist): forward and right held together until the direction of travel has reversed
function turn(): void {
  const r = start(flat(), 0, 60, 0, 0, true, true, 's6-turn'); r.inp.pitch = 1; step(r, sec(25));
  const v0 = fwdSpeed(r.s), c0 = courseOf(r.s), y0 = r.s.py; let turned = 0, last = c0, bankMax = 0, bankSum = 0, vSum = 0, dy = 0, vmin = Infinity, t = 0;
  const xs: number[] = [], zs: number[] = [];
  r.inp.roll = 1;
  while (turned < Math.PI && t < sec(60)) {
    step(r); t++; const c = courseOf(r.s); turned += -wrap(c - last); last = c;
    if (t > sec(2)) { bankMax = Math.max(bankMax, bankOf(r.s)); bankSum += bankOf(r.s); vSum += hspeed(r.s); xs.push(r.s.px); zs.push(r.s.pz); }
    dy = Math.max(dy, Math.abs(r.s.py - y0)); vmin = Math.min(vmin, hspeed(r.s));
  }
  const slip = Math.abs(wrap(yawOf(r.s) - courseOf(r.s)));
  r.inp.roll = 0; step(r, sec(5)); finish(r);
  // radius of the steady part: the circle through three points of it (start, middle, end)
  const n = xs.length, [ax, az, bx, bz, cx, cz] = [xs[0], zs[0], xs[n >> 1], zs[n >> 1], xs[n - 1], zs[n - 1]];
  const D = 2 * (ax * (bz - cz) + bx * (cz - az) + cx * (az - bz)), ux = ((ax * ax + az * az) * (bz - cz) + (bx * bx + bz * bz) * (cz - az) + (cx * cx + cz * cz) * (az - bz)) / D;
  const uz = ((ax * ax + az * az) * (cx - bx) + (bx * bx + bz * bz) * (ax - cx) + (cx * cx + cz * cz) * (bx - ax)) / D, radius = Math.hypot(ax - ux, az - uz);
  const vm = vSum / n, bm = bankSum / n, theory = (vm * vm) / (G * Math.tan(bm));
  report('entry speed / mean speed in the turn', `${f(v0)} / ${f(vm)} m/s`); within('direction of travel turned 180 degrees to the right', turned * DEG, 179, 185, ' deg', 1);
  within('bank angle (assist.tilt at full stick)', bankMax * DEG, H.assist.tilt * DEG - 6, H.assist.tilt * DEG + 1, ' deg', 1);
  report('time for the half turn', `${f(t * DT, 1)} s (${f((Math.PI / (t * DT)) * DEG, 1)} deg/s)`); report('turn radius', `${f(radius, 1)} m (v^2 / (g tan bank) at the mean speed and bank: ${f(theory, 1)} m)`);
  within('turn radius against a coordinated turn at that bank and speed', radius / theory, 0.7, 1.3, ' x');
  atMost('nose against the direction of travel at the end of the turn (sideslip)', slip * DEG, 10, ' deg', 1);
  atMost('altitude change in the turn', dy, 2, ' m', 2); atLeast('slowest horizontal speed in the turn (no departure)', vmin, 0.8 * v0, ' m/s', 2);
  yes('after the stick is released it flies on level, heading reversed (within 15 deg)', Math.abs(wrap(courseOf(r.s) - c0 - Math.PI)) < 15 / DEG && Math.abs(bankOf(r.s)) < 3 / DEG, `course ${f(wrap(courseOf(r.s) - c0) * DEG, 1)} deg, bank ${f(bankOf(r.s) * DEG, 1)} deg`, '180 +- 15, level');
}

// 7  quick stop
function quickStop(): void {
  for (const [how, back] of [['stick released (assist brakes)', 0], ['stick held back', -1]] as [string, number][]) {
    const r = start(flat(), 0, 60, 0, 0, true, true, back ? '' : 's7-stop'); r.inp.pitch = 1; step(r, sec(25)); const v0 = fwdSpeed(r.s), x0 = r.s.px, z0 = r.s.pz, y0 = r.s.py;
    r.inp.pitch = back; let t = 0, dy = 0; while (hspeed(r.s) > 1 && t < sec(30)) { step(r); t++; dy = Math.max(dy, Math.abs(r.s.py - y0)); if (back && fwdSpeed(r.s) < 0) break; }
    const dist = Math.hypot(r.s.px - x0, r.s.pz - z0); r.inp.pitch = 0; step(r, sec(5)); finish(r);
    report(`${how}: from ${f(v0, 1)} m/s`, `${f(t * DT, 1)} s and ${f(dist, 1)} m to below 1 m/s`);
    atMost(`${how}: stopping time`, t * DT, back ? 6 : 10, ' s', 1); atMost(`${how}: altitude change`, dy, 3, ' m', 2);
  }
}

// 8  yaw
function yaw(): void {
  const r = start(flat(), 0, 50, 0, 0, true, true); r.inp.yaw = 1; step(r, sec(3)); const a = yawOf(r.s); step(r, sec(1)); const rate = -wrap(yawOf(r.s) - a);
  within('full right pedal in a hover: yaw rate (config yawRate)', rate, H.yawRate * 0.97, H.yawRate * 1.03, ' rad/s', 3);
  const p = start(flat(), 0, 50, 0, 0, true, true); p.inp.yaw = 1; let t = 0; while (t < sec(2)) { step(p); t++; } let rise = 0; p.inp.yaw = 0; const y0 = yawOf(p.s);
  for (let k = 0; k < sec(2); k++) { step(p); rise = Math.max(rise, Math.abs(wrap(yawOf(p.s) - y0))); }
  atMost('pedal released: the nose stops turning within', rise * DEG, 25, ' deg', 1);
  report('drift during 4 s of pedal turn in a hover', `${f(Math.hypot(r.s.px, r.s.pz), 2)} m, altitude ${f(r.s.py - 50, 2)} m`);
}

// 9  engine off
/** The pilot of an engine-off descent: wings level, collective fully down (the rotor keeps turning on the air coming up through it) until the skids are `flareAt` m up, then the flare: a sink rate that tapers with height (0.8 m/s + 0.6 per metre), as a pilot does by eye. */
function autoPilot(q: Run, flareAt: number): void {
  q.inp.roll = clamp((-4 * bankOf(q.s)) / H.rollRate, -1, 1); q.inp.pitch = clamp((4 * pitchOf(q.s)) / H.pitchRate, -1, 1); q.inp.yaw = 0;
  const alt = altOf(q) - 1.2; q.inp.collective = flareAt > 0 && alt < flareAt ? clamp(0.6 * (-(0.8 + 0.6 * alt) - q.s.vy), -1, 1) : -1;
}
function engineOff(): void {
  for (const flareAt of [6, 10, 20, 40, -1]) {
    const how = flareAt > 0 ? `collective down, flare from ${flareAt} m` : 'collective down, no flare';
    const r = start(proving(), ARENA.x, 300, ARENA.z, 0, true, false, flareAt === 20 ? 's9-auto' : ''); r.s.engine = false;
    let vMin = 0, rotMin = 1, touch = 0;
    while (r.tick < sec(120) && !heliGrounded(r.s, r.d, r.env)) { step(r, 1, (q) => autoPilot(q, flareAt)); touch = -r.s.vy; if (r.s.py < 200 && altOf(r) - 1.2 > Math.max(flareAt, 0)) { vMin = Math.min(vMin, r.s.vy); rotMin = Math.min(rotMin, r.s.rotor); } }
    step(r, sec(3), (q) => autoPilot(q, flareAt)); finish(r);
    report(`engine off at 300 m, ${how}: steady descent, lowest rotor speed`, `${f(-vMin)} m/s, rotor ${f(rotMin, 3)}`);
    if (flareAt > 0) { yes(`... ${how}: survivable touchdown`, !r.crashed, `${f(touch)} m/s, ${r.crashed ? 'crashed' : 'landed'}`, 'landed'); }
    else yes(`... ${how}: crashes`, r.crashed, `${f(touch)} m/s, ${r.crashed ? 'crashed' : 'landed'}`, 'crashed');
    if (flareAt === 20) atLeast('autorotation keeps the rotor up with the collective down (lowest rotor speed in the descent)', rotMin, 0.99, '', 3);
  }
  // no pilot: the heli system turns the engine off and the input is zero (hold hover). With the collective at hover the blades do not windmill: it comes down
  for (const assist of [false, true]) {
    const r = start(proving(), ARENA.x, 100, ARENA.z, 0, true, assist); r.s.engine = false; let touch = 0;
    while (r.tick < sec(120) && !heliGrounded(r.s, r.d, r.env)) { step(r); touch = -r.s.vy; }
    step(r, sec(2));
    report(`engine off at 100 m, zero input, assist ${assist ? 'on' : 'off'} (pilot gone): touchdown`, `${f(touch)} m/s after ${f(r.tick * DT - 2, 1)} s, ${r.crashed ? 'crashed' : 'landed'}`);
    yes(`... assist ${assist ? 'on' : 'off'}: it comes down and does not hang`, heliGrounded(r.s, r.d, r.env));
  }
}

// 10  landing
/** The beginner-style landing: assist on, over the spot, collective fully down until the skids touch, then stay down; engine off after. */
function land(w: World, x: number, z: number, y: number, trace: string): Run {
  const r = start(w, x, 0, z, 0.7, true, true, trace); r.s.py = y + 15;
  step(r, sec(2)); r.inp.collective = -1;
  while (r.tick < sec(40) && !heliGrounded(r.s, r.d, r.env)) step(r);
  step(r, sec(3)); r.s.engine = false; step(r, sec(10)); finish(r); return r;
}
function landing(): void {
  for (const [wn, w, x, z, y] of [['the helipad', proving(), PAD.x, PAD.z, PAD.y], ['the Landing Deck roof (12 m)', proving(), DECK.x, DECK.z, DECK.y], ['a Boise street', boise(), ...boiseSpot(), 0]] as [string, World, number, number, number][]) {
    const r = land(w, x, z, y, wn === 'the helipad' ? 's10-land' : '');
    yes(`gentle landing on ${wn}: no crash`, !r.crashed, r.crashed ? `crashed at ${f(r.crashSpeed)} m/s` : 'no crash', 'no crash');
    within(`... resting height of the skids above ${y} m`, r.s.py + r.d.skids[0][1], y - 0.1, y + 0.01, ' m', 3);
    atMost('... tilt at rest', tiltOf(r.s) * DEG, 1, ' deg', 2);
    let rest = 0; for (let k = 0; k < CONFIG.physics.sleepTicks + 30; k++) { step(r); rest = heliAtRest(r.s, r.d, r.env) ? rest + 1 : 0; }
    atLeast(`... engine off: ticks in a row heliAtRest (sleep after physics.sleepTicks = ${CONFIG.physics.sleepTicks})`, rest, CONFIG.physics.sleepTicks, '', 0);
  }
  // hard: rotor idle, dropped onto the pad from heights that give a sink above and below the limit
  for (const v of [H.landing.maxVSpeed * 0.8, H.landing.maxVSpeed * 1.3]) {
    const r = start(proving(), PAD.x, 0, PAD.z, 0, true, true); const g = PAD.y - r.d.skids[0][1]; r.s.py = g + 0.05; r.s.vy = -v; r.s.engine = false; r.s.rotor = 0.5; step(r, sec(3));
    yes(`touchdown at ${f(v, 2)} m/s sink (limit ${H.landing.maxVSpeed}): ${v > H.landing.maxVSpeed ? 'crash' : 'no crash'}`, r.crashed === v > H.landing.maxVSpeed, r.crashed ? `crashed, hitSpeed ${f(r.crashSpeed)}` : 'no crash', v > H.landing.maxVSpeed ? 'crash' : 'no crash');
  }
  // tilted: banked by a fixed angle, sinking at 1 m/s onto the pad
  for (const deg of [H.landing.maxTilt * DEG * 0.7, H.landing.maxTilt * DEG * 1.3]) {
    const r = start(proving(), PAD.x, 0, PAD.z, 0, true, false); const b = deg / DEG; r.s.qz = Math.sin(-b / 2); r.s.qw = Math.cos(-b / 2);
    r.s.py = PAD.y + 1.2 * Math.cos(b) + 1.0 * Math.sin(b) + 0.02; r.s.vy = -1; r.s.engine = false; r.s.rotor = 0.5; r.s.col = 0; step(r, sec(3));   // lowest skid 2 cm above the pad
    yes(`touchdown banked ${f(deg, 1)} deg (limit ${f(H.landing.maxTilt * DEG, 1)}), 1 m/s: ${deg / DEG > H.landing.maxTilt ? 'crash' : 'no crash'}`, r.crashed === deg / DEG > H.landing.maxTilt, r.crashed ? 'crashed' : 'no crash', deg / DEG > H.landing.maxTilt ? 'crash' : 'no crash');
  }
  // take-off again from the roof after landing there
  const r = land(proving(), DECK.x, DECK.z, DECK.y, ''); r.s.engine = true; r.inp.collective = 0; step(r, sec(6)); r.inp.collective = 1; step(r, sec(3));
  atLeast('take-off from the roof again: height above the roof after 3 s of full collective', r.s.py - DECK.y, 10, ' m', 1); yes('... no crash', !r.crashed);
}

// 11  rotor strike
function rotorStrike(): void {
  // hovering low beside the 6 m Crash Wall (south face z = -120), rotor plane at 4.7 m, drifting north into it at 1.5 m/s
  const r = start(proving(), 40, 2.5, -110, 0, true, false); r.s.vz = -1.5;
  while (r.tick < sec(20) && !r.crashed) step(r, 1, (q) => { q.inp.collective = clamp(0.3 * (2.5 - q.s.py) - 0.5 * q.s.vy, -1, 1); });
  const gap = r.s.pz - r.d.hz - -120;
  yes('drifting into a wall at 1.5 m/s: rotor strike', r.crashed && r.crashKind === 'building', `${r.crashed ? 'crashed, kind ' + r.crashKind : 'no crash'}`, 'crash, kind building');
  within('... the fuselage nose is still this far from the wall when the blades hit (disc radius ' + H.rotorR + ' m)', gap, 0.5, H.rotorR + 1.4, ' m', 2);
  // the rotor plane above the wall top: no strike, the fuselage meets the wall
  const o = start(proving(), 40, 4.5, -110, 0, true, false); o.s.vz = -1.5;
  for (let k = 0; k < sec(12); k++) step(o, 1, (q) => { q.inp.collective = clamp(0.3 * (4.5 - q.s.py) - 0.5 * q.s.vy, -1, 1); });
  yes('rotor plane 0.7 m above the wall top: no strike; the fuselage stops at the wall', !o.crashed && o.s.pz - o.d.hz > -120 - 0.3, `${o.crashed ? 'crashed' : 'no strike'}, nose at ${f(o.s.pz - o.d.hz + 120, 2)} m from the wall`);
  // rotor stopped: blades parked against a wall are not a strike
  const q = start(proving(), 40, 0, -114, 0, false, false); q.s.vz = -1.5; step(q, sec(5)); yes('rotor stopped, nosed into the wall on the ground: no strike', !q.crashed);
  // a 39 m giant's leg under the edge of the disc
  const a = actorCyl(7, ARENA.x, 0, ARENA.z, 39), env = newEnv(proving(), [a]);
  const g = start(proving(), ARENA.x, 10, ARENA.z + a.r + 3, 0, true, true, '', env); step(g, sec(1));
  yes(`hovering with the mast 3 m from a 39 m character's leg: rotor strike on the actor`, g.crashed && g.crashKind === 'actor', g.crashed ? g.crashKind : 'no crash', 'actor');
}

// 12  buildings at cruise speed
function buildings(): void {
  const w = proving(); let worst = 0, strikes = 0, runs = 0;
  for (const [name, x, y, z, vx, vz] of [
    ['Pylon Block head on at 30 m/s', 160, 20, -60, 0, -30], ['Pylon Block at 60 m/s, 30 deg', 130, 25, -50, 30, -52], ['Pylon Block at 85 m/s', 160, 10, -20, 0, -85],
    ['Crash Wall at 40 m/s, 3 m up (1 m thick)', 40, 3, -90, 0, -40], ['Win Tower corner at 50 m/s', -260, 200, -40, 35, -35], ['Landing Deck roof edge, diving', 160, 20, 30, 0, -25],
  ] as [string, number, number, number, number, number][]) {
    const r = start(w, x, y, z, Math.atan2(-vx, -vz), true, false, name.startsWith('Pylon Block head') ? 's12-wall' : ''); r.s.vx = vx; r.s.vz = vz; if (name.includes('diving')) r.s.vy = -15;
    let depth = 0; for (let k = 0; k < sec(6); k++) { step(r); depth = Math.max(depth, buildingDepth(r)); if (!finite(r.s)) break; }
    finish(r); runs++; if (r.crashed) strikes++; worst = Math.max(worst, depth);
    atMost(`${name}: deepest a fuselage corner gets inside the building`, depth, 0.3, ' m', 3); yes(`${name}: finite`, finite(r.s));
    report(`${name}: outcome`, `${r.crashed ? 'crashed (' + r.crashKind + ')' : 'no crash flag'}, hardest hit ${f(r.maxHit, 1)} m/s, ends at speed ${f(speedOf(r.s), 1)} m/s`);
  }
  check('every run into a building sets crashed (a rotor strike, or the skids on the roof)', `${strikes} of ${runs}`, `${runs} of ${runs}`, strikes === runs);
  report('deepest corner over all runs', `${f(worst, 3)} m`);
}

// 13  characters as obstacles, and the four sizes
function giants(): void {
  for (const h of HEIGHTS) {
    const solid = solidFor(h, heliDef().mass); yes(`a ${h} m character (${f(charMass(h), 1)} kg) is ${h >= 39 ? 'solid' : 'not solid'} for the helicopter (PhysEnv.actors)`, solid === h >= 39);
    if (!solid) continue;
    const a = actorCyl(7, ARENA.x, 0, ARENA.z, h), env = newEnv(proving(), [a]);
    for (const [how, y, v] of [['at waist height, 30 m/s', h * 0.5, 30], ['at head height, 60 m/s', h * 0.95, 60]] as [string, number, number][]) {
      const r = start(proving(), ARENA.x, y, ARENA.z + a.r + 40, 0, true, false, h === 392 && v === 30 ? 's13-giant' : '', env); r.s.vz = -v;
      let depth = 0; for (let k = 0; k < sec(5); k++) { step(r, 1, (q) => { q.inp.collective = clamp(0.3 * (y - q.s.py) - 0.5 * q.s.vy, -1, 1); }); depth = Math.max(depth, actorDepth(r, a)); }
      finish(r);
      atMost(`${h} m character (radius ${f(a.r, 1)} m), flown into ${how}: deepest inside the cylinder`, depth, 0.3, ' m', 3);
      yes(`... bounced off, the hit reported (crashed, or hitSpeed above crash.minSpeed for the damage)`, (r.crashed || r.maxHit > H.crash.minSpeed) && r.s.pz > ARENA.z + a.r - 0.3, `${r.crashed ? 'crashed (' + r.crashKind + ')' : 'hit ' + f(r.maxHit, 1) + ' m/s'}, ${f(r.s.pz - ARENA.z - a.r, 2)} m from the surface`);
    }
  }
  // hover at the head of the 392 m giant, next to it, for 20 s: assist holds it there
  const a = actorCyl(7, ARENA.x, 0, ARENA.z, 392), env = newEnv(proving(), [a]);
  const r = start(proving(), ARENA.x, 380, ARENA.z + a.r + 15, 0, true, true, '', env); step(r, sec(2)); const y0 = r.s.py, z0 = r.s.pz; step(r, sec(20));
  atMost('hover beside the 392 m giant\'s head (380 m) for 20 s: movement', Math.hypot(r.s.px - ARENA.x, r.s.pz - z0, r.s.py - y0), 1, ' m', 3); yes('... no crash', !r.crashed);
  // seats: on the body, the gunner on the right
  const p = { x: 0, y: 0, z: 0 }, q = { x: 0, y: 0, z: 0 }; heliSeatPosition(r.s, r.d, 0, p); heliSeatPosition(r.s, r.d, 1, q);
  within('pilot seat to gunner seat (CONFIG.heli.seats)', Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z), 0.69, 0.71, ' m', 3);
}

// 14  ceiling
function ceiling(): void {
  const [c0, c1] = H.ceiling;
  const r = start(flat(), 0, 300, 0, 0, true, false, 's14-ceiling'); r.inp.collective = 1; let top = 0;
  for (let k = 0; k < sec(400); k++) { step(r); top = Math.max(top, r.s.py); }
  finish(r);
  atMost('raw full collective for 400 s from 300 m: highest point', top, c1, ' m', 1); report('... climb rate at the end', `${f(r.s.vy, 3)} m/s at ${f(r.s.py, 1)} m`);
  const a = start(flat(), 0, 300, 0, 0, true, true); a.inp.collective = 1; let topA = 0; for (let k = 0; k < sec(400); k++) { step(a); topA = Math.max(topA, a.s.py); }
  atMost('assist full collective for 400 s: highest point', topA, c1, ' m', 1);
  within('at the 392 m giant\'s head the climb is still at full power (ceiling[0] above it)', c0, 392, 1e9, ' m', 0);
  // 1000 m: placed there hovering, full collective held: sinks back below ceiling[1] and stays finite
  const q = start(flat(), 0, 1000, 0, 0, true, false); q.inp.collective = 1; let fin = true, maxV = 0;
  for (let k = 0; k < sec(300); k++) { step(q); fin = fin && finite(q.s); maxV = Math.max(maxV, speedOf(q.s)); }
  yes('placed at 1000 m, full collective for 300 s: finite', fin); atMost('... ends at or below ceiling[1]', q.s.py, c1 + 1, ' m', 1);
  report('... fastest it went', `${f(maxV)} m/s; ends at ${f(q.s.py, 1)} m, vy ${f(q.s.vy, 3)}`);
  const z = start(flat(), 0, 50000, 0, 0, true, true); for (let k = 0; k < sec(60); k++) step(z); yes('placed at 50 km, assist, 60 s: finite', finite(z.s), `${f(z.s.py, 0)} m, vy ${f(z.s.vy, 2)}`);
}

// 15  stability: random inputs over Boise
function lcg(seed: number) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
function stability(): void {
  const w = boise(); let worstDepth = 0, crashes = 0, allFinite = true; const n = 20;
  for (let seed = 1; seed <= n; seed++) {
    const rnd = lcg(seed), sp = boiseMap!.spawns[(seed * 7) % boiseMap!.spawns.length];
    const r = start(w, sp[0], 0, sp[1], rnd() * 6.28, true, rnd() < 0.5); r.s.py = w.groundBelow(sp[0], 1e4, sp[1]) + 10 + rnd() * 60;
    let next = 0;
    for (let k = 0; k < sec(60); k++) {
      if (k >= next) { const q = () => Math.round((rnd() * 2 - 1) * 4) / 4; r.inp.collective = q(); r.inp.pitch = q(); r.inp.roll = q(); r.inp.yaw = q(); if (rnd() < 0.1) r.inp.assist = !r.inp.assist; next = k + 5 + Math.floor(rnd() * 55); }
      step(r); if (!finite(r.s)) { allFinite = false; break; }
      worstDepth = Math.max(worstDepth, buildingDepth(r));
    }
    if (r.crashed) crashes++;
  }
  yes(`${n} seeds x 60 s of random inputs over Boise: always finite`, allFinite);
  atMost('... deepest a fuselage corner was ever inside a building', worstDepth, 0.3, ' m', 3);
  report('... runs that crashed (expected: random sticks)', `${crashes} of ${n}`);
}

// 16  determinism, cost and allocation
function determinism(): void {
  const script = (r: Run, k: number) => { const p = (k >> 5) % 8; r.inp.collective = p < 2 ? 1 : p === 6 ? -0.5 : 0; r.inp.pitch = p > 2 && p < 6 ? 0.8 : 0; r.inp.roll = (k >> 6) & 1 ? 0.5 : -0.3; r.inp.yaw = (k >> 7) & 1 ? 0.4 : 0; r.inp.assist = ((k >> 9) & 1) === 0; };
  const run = (w: World, x: number, z: number, n: number, each: (r: Run, k: number) => void) => { const r = start(w, x, 0, z, 0.2, false, true); r.s.engine = true; for (let k = 0; k < n; k++) { script(r, k); stepHeli(r.s, r.d, r.inp, r.env, r.out); each(r, k); } return r; };
  for (const [wn, w, x, z] of [['proving ground', proving(), PAD.x, PAD.z], ['boise', boise(), ...boiseSpot()]] as [string, World, number, number][]) {
    const log: number[][] = []; run(w, x, z, 3000, (r) => log.push(bits(r.s)));
    let diff = -1; run(w, x, z, 3000, (r, k) => { if (diff < 0 && !same(bits(r.s), log[k])) diff = k; });
    yes(`${wn}: two runs of 3000 ticks, packHeli bit-identical every tick`, diff < 0, diff < 0 ? 'identical' : `differs at tick ${diff}`, 'identical');
    let diff2 = -1; const other = start(w, x + 200, 0, z - 150, 1, true, false); other.inp.pitch = 0.5;
    run(w, x, z, 3000, (r, k) => { step(other); if (diff2 < 0 && !same(bits(r.s), log[k])) diff2 = k; });
    yes(`${wn}: the same with a second helicopter stepped in between`, diff2 < 0, diff2 < 0 ? 'identical' : `differs at tick ${diff2}`, 'identical');
    let diff3 = -1; const fresh = start(w, 0, 50, 0, 0, true, false), a: number[] = [], out = newStepOut(); let prevInp: HeliInput | null = null;
    run(w, x, z, 1500, (r, k) => {
      if (prevInp && diff3 < 0 && !same(bits(fresh.s), bits(r.s))) diff3 = k;
      a.length = 0; if (packHeli(r.s, a) !== HELI_N) diff3 = -2; unpackHeli(fresh.s, a); prevInp = r.inp;
      script(fresh, k + 1); stepHeli(fresh.s, fresh.d, fresh.inp, r.env, out);   // the next tick, from the unpacked copy
    });
    yes(`${wn}: unpackHeli then stepHeli equals the original's next step, 1500 ticks`, diff3 === -1, diff3 === -1 ? 'identical' : `differs at tick ${diff3}`, 'identical');
  }
  const budget = CONFIG.physics.predictBudgetUs, gc = (globalThis as { gc?: () => void }).gc;
  const cases: [string, () => Run, (r: Run) => void][] = [
    ['open air, manoeuvring', () => start(flat(), 0, 200, 0, 0, true, true), (r) => { const k = r.tick; r.inp.pitch = (k >> 6) & 1 ? 1 : -0.5; r.inp.roll = (k >> 7) & 1 ? 0.6 : -0.6; if (r.s.px * r.s.px + r.s.pz * r.s.pz > 9e6) { r.s.px = 0; r.s.pz = 0; } }],
    ['hover in ground effect over the pad', () => start(proving(), PAD.x, 3, PAD.z, 0, true, true), () => undefined],
    ['standing on the pad, engine running', () => { const r = start(proving(), PAD.x, PAD.y, PAD.z, 0, false, true); r.s.engine = true; return r; }, () => undefined],
    ['Boise, low between buildings', () => { const [x, z] = boiseSpot(); return start(boise(), x, 8, z, 0, true, true); }, (r) => { r.inp.pitch = (r.tick >> 6) & 1 ? 0.6 : -0.6; r.inp.yaw = (r.tick >> 8) & 1 ? 0.5 : -0.5; }],
    ['pressed against the Pylon Block', () => start(proving(), 160, 20, -90, 0, true, true), (r) => { r.inp.pitch = 1; }],
    // the most contacts per sub-step: fuselage on the ground and the turning disc in it, a rotor strike every sub-step
    ['crashed on its side, rotor turning (a strike every sub-step)', () => { const r = start(flat(), 0, 1.0, 0, 0, false, false); r.s.qx = 0; r.s.qy = 0; r.s.qz = Math.SQRT1_2; r.s.qw = Math.SQRT1_2; r.s.py = H.half[0]; r.s.engine = true; r.s.rotor = 1; return r; },
      (r) => { r.s.rotor = 1; if (r.s.px * r.s.px + r.s.pz * r.s.pz > 9e6) { r.s.px = 0; r.s.pz = 0; } }],   // it skates along on the blades' thrust: kept inside the map
  ];
  for (const [name, make, drive] of cases) {
    const r = make(), us = timeUs(1000, 250, () => { drive(r); stepHeli(r.s, r.d, r.inp, r.env, r.out); r.tick++; });
    atMost(`${name}: one stepHeli`, us, budget, ' us', 2);
    if (!gc) { report(`${name}: heap growth per step`, 'not measured (run with --expose-gc)'); continue; }
    const N = 200000; for (let i = 0; i < N; i++) { drive(r); stepHeli(r.s, r.d, r.inp, r.env, r.out); r.tick++; }
    gc(); gc(); const h0 = process.memoryUsage().heapUsed; for (let i = 0; i < N; i++) { drive(r); stepHeli(r.s, r.d, r.inp, r.env, r.out); r.tick++; } gc(); gc(); const h2 = process.memoryUsage().heapUsed;
    const batch: number[] = []; for (let k = 0; k < 15; k++) { gc(); const a0 = process.memoryUsage().heapUsed; for (let i = 0; i < 400; i++) { drive(r); stepHeli(r.s, r.d, r.inp, r.env, r.out); r.tick++; } batch.push((process.memoryUsage().heapUsed - a0) / 400); }
    batch.sort((x, y) => x - y);
    atMost(`${name}: heap growth per step over ${N} steps, after a full collection`, (h2 - h0) / N, 1, ' B', 4);
    report(`${name}: short-lived bytes per step (World.groundBelow's ray hits, dmath)`, `${f(batch[7], 0)} B`);
    yes(`${name}: finite after ${2 * N} more steps`, finite(r.s));
  }
}
function timeUs(batch: number, ms: number, fn: () => void): number {
  for (let i = 0; i < batch; i++) fn();
  let best = Infinity; const until = performance.now() + ms;
  do { const t0 = performance.now(); for (let i = 0; i < batch; i++) fn(); best = Math.min(best, performance.now() - t0); } while (performance.now() < until);
  return (best * 1000) / batch;
}

// 17  turret
function turret(): void {
  const T = H.turret, d = heliDef(), o = { ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 0 };
  const level = { ...newBody(10, 50, 20, 0.7), rotor: 1, col: d.hov, engine: true } as HeliState;
  const tilted = { ...level }; { const p = -0.35, b = 0.5, qa = { x: Math.sin(p / 2), w: Math.cos(p / 2) }, qb = { z: Math.sin(-b / 2), w: Math.cos(-b / 2) }, qy = { y: Math.sin(0.35), w: Math.cos(0.35) };
    const x = qa.x * qb.w, y = qa.x * qb.z, z = qa.w * qb.z, w = qa.w * qb.w; tilted.qx = qy.w * x + qy.y * z; tilted.qy = qy.w * y + qy.y * w; tilted.qz = qy.w * z - qy.y * x; tilted.qw = qy.w * w - qy.y * y; }
  const dir = (yaw: number, pitch: number) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  for (const [pn, s] of [['level', level], ['nose down 20 deg, banked 29 deg', tilted]] as [string, HeliState][]) {
    bodyAxes(s, M); const hy = Math.atan2(M[6], M[8]);
    // inside the limits: exactly the look direction, unit length; muzzle at the turret mount
    let worst = 0, okAll = true, unit = 0;
    for (let i = 0; i < 400; i++) {
      const ry = (i / 400 - 0.5) * 2 * T.yawLimit * 0.95, rp = T.pitchMin * 0.95 + ((i * 7) % 400) / 400 * (T.pitchMax - T.pitchMin) * 0.95;
      // a direction given in the body frame, turned into world look angles
      const bx = -Math.sin(ry) * Math.cos(rp), by = Math.sin(rp), bz = -Math.cos(ry) * Math.cos(rp);
      const wx = bx * M[0] + by * M[3] + bz * M[6], wy = bx * M[1] + by * M[4] + bz * M[7], wz = bx * M[2] + by * M[5] + bz * M[8];
      const yaw = Math.atan2(-wx, -wz), pitch = Math.asin(wy); const ok = turretAim(s, d, yaw, pitch, o); okAll &&= ok;
      worst = Math.max(worst, Math.hypot(o.dx - wx, o.dy - wy, o.dz - wz)); unit = Math.max(unit, Math.abs(Math.hypot(o.dx, o.dy, o.dz) - 1));
    }
    yes(`${pn}: 400 directions inside the limits are accepted`, okAll); atMost(`${pn}: ... and fired exactly along the look direction`, worst, 1e-9, '', 12); atMost(`${pn}: |d| - 1`, unit, 1e-12, '', 15);
    const ty = T.y + d.cy, mx = s.px + M[0] * T.x + M[3] * ty + M[6] * T.z, my = s.py + M[1] * T.x + M[4] * ty + M[7] * T.z, mz = s.pz + M[2] * T.x + M[5] * ty + M[8] * T.z;
    turretAim(s, d, 0, 0, o); atMost(`${pn}: muzzle at the turret mount`, Math.hypot(o.ox - mx, o.oy - my, o.oz - mz), 1e-9, ' m', 12);
    // outside: refused, clamped to the limit, and continuous. Every pair of neighbouring look directions in yaw sweeps at six pitches and pitch
    // sweeps at three yaws: away from the two places where no continuous answer exists (within 0.3 rad of the body's straight up / down, where the
    // yaw of a look has no value, and within 0.05 rad of the middle of the rear dead zone, where the nearest limit changes side) the gun never
    // jumps and moves no farther than the look does, but for the stretch of a parallel when the pitch is clamped
    const ang = (a: number[], b: number[]) => Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1));
    let jumpsAway = 0, jumpsSing = 0, maxRatio = 0, outside = 0, wrong = 0, pairs = 0;
    const visit = (look: number[], out: number[], prevLook: number[] | null, prevOut: number[] | null, ok: boolean) => {
      if (!ok) outside++;
      const bx = out[0] * M[0] + out[1] * M[1] + out[2] * M[2], by = out[0] * M[3] + out[1] * M[4] + out[2] * M[5], bz = out[0] * M[6] + out[1] * M[7] + out[2] * M[8];
      const ry = Math.atan2(-bx, -bz), rp = Math.atan2(by, Math.hypot(bx, bz)); if (Math.abs(ry) > T.yawLimit + 1e-9 || rp < T.pitchMin - 1e-9 || rp > T.pitchMax + 1e-9) wrong++;
      if (!prevLook || !prevOut) return;
      const lx = look[0] * M[0] + look[1] * M[1] + look[2] * M[2], ly = look[0] * M[3] + look[1] * M[4] + look[2] * M[5], lz = look[0] * M[6] + look[1] * M[7] + look[2] * M[8];
      const pole = Math.acos(Math.min(1, Math.abs(ly))), rear = Math.PI - Math.abs(Math.atan2(-lx, -lz)), sing = pole < 0.3 || rear < 0.05;
      const inStep = ang(prevLook, look), outStep = ang(prevOut, out); pairs++;
      // a look clamped to a pitch limit moves the gun along that parallel: |d gun| = |d look| x cos(gun pitch) / cos(look pitch) at most
      const stretch = Math.max(1, Math.cos(rp) / Math.cos(Math.asin(clamp(ly, -1, 1))));
      if (outStep > 0.05) { if (sing) jumpsSing++; else jumpsAway++; } else if (!sing && inStep > 0) maxRatio = Math.max(maxRatio, outStep / inStep / stretch);
    };
    for (const p of [-1.45, -1.0, -0.3, 0, 0.6, 1.3]) {
      let pl: number[] | null = null, po: number[] | null = null;
      for (let i = 0; i <= 3600; i++) { const yaw = hy + Math.PI * (2 * i / 3600 - 1) + 0.001, ok = turretAim(s, d, yaw, p, o), look = dir(yaw, p), out = [o.dx, o.dy, o.dz]; visit(look, out, pl, po, ok); pl = look; po = out; }
    }
    for (const ry of [0, 1.2, -2.0]) {
      let pl: number[] | null = null, po: number[] | null = null;
      for (let i = 0; i <= 2000; i++) { const pitch = 1.5 - (3.0 * i) / 2000, ok = turretAim(s, d, hy + ry, pitch, o), look = dir(hy + ry, pitch), out = [o.dx, o.dy, o.dz]; visit(look, out, pl, po, ok); pl = look; po = out; }
    }
    report(`${pn}: look directions refused in the sweeps`, `${outside} of ${6 * 3601 + 3 * 2001}`);
    check(`${pn}: answers outside the limits`, `${wrong}`, '0', wrong === 0);
    check(`${pn}: jumps (> 0.05 rad between neighbouring looks) away from the straight-up / straight-down / rear-seam zones`, `${jumpsAway}`, '0', jumpsAway === 0);
    atMost(`${pn}: largest gun step there against the look step x the parallel's stretch max(1, cos(gun pitch) / cos(look pitch)) (${pairs} pairs)`, maxRatio, 1.02, ' x', 3);
    report(`${pn}: jumps inside those zones (where the nearest limit changes side)`, `${jumpsSing}`);
    turretAim(s, d, hy + Math.PI, 0, o); const back = !turretAim(s, d, hy + Math.PI, 0, o);
    yes(`${pn}: straight behind is refused`, back);
  }
  // independence from the pilot: the gunner holds a world target while the pilot manoeuvres; the turret answer depends on the pose only
  const r = start(flat(), 0, 80, 0, 0, true, true); const tx = 150, ty = 20, tz = -300; let onTarget = 0, total = 0, miss = 0;
  for (let k = 0; k < sec(20); k++) {
    r.inp.pitch = (k >> 5) & 1 ? 1 : 0; r.inp.roll = (k >> 6) & 1 ? 1 : -1; r.inp.yaw = (k >> 7) & 1 ? 1 : -1; r.inp.collective = (k >> 4) & 1 ? 0.5 : -0.5; step(r);
    turretAim(r.s, r.d, 0, 0, o); const dx = tx - o.ox, dy = ty - o.oy, dz = tz - o.oz, l = Math.hypot(dx, dy, dz);
    const ok = turretAim(r.s, r.d, Math.atan2(-dx, -dz), Math.asin(dy / l), o); total++;
    if (ok) { onTarget++; miss = Math.max(miss, Math.hypot(o.dx - dx / l, o.dy - dy / l, o.dz - dz / l)); }
  }
  report('gunner holding a fixed target while the pilot throws the aircraft about: ticks in the arc', `${onTarget} of ${total}`);
  atMost('... in those ticks the gun points exactly at the target', miss, 1e-9, '', 12);
  const a = { ...r.s }, b = { ...r.s }, oa = { ...o }, ob = { ...o }; turretAim(a, r.d, 0.4, -0.2, oa); turretAim(b, r.d, 0.4, -0.2, ob);
  yes('same pose, same look: same answer (no hidden state)', JSON.stringify(oa) === JSON.stringify(ob));
}

// 18  the scripted beginner: assist on, full-deflection inputs held for half a second at a time
/**
 * What a first-time player does with the assist on: the decisions are taken every half second and every control is
 * -1, 0 or +1 (keyboard keys). Take off from the pad facing west, climb to about 25 m, fly 300 m west, turn round with
 * forward and right held, fly back, stop over the pad, hold the collective down until it sits, engine off.
 */
export function beginner(world: World = proving(), trace = ''): Run & { phases: [string, number][]; far: number } {
  const r = start(world, PAD.x, PAD.y, PAD.z, Math.PI / 2, false, true, trace) as Run & { phases: [string, number][]; far: number };
  r.s.engine = true; r.phases = []; r.far = 0; let phase = 'spool';
  const go = (p: string) => { phase = p; r.phases.push([p, r.tick * DT]); };
  const sgn = (v: number, dead: number) => (v > dead ? 1 : v < -dead ? -1 : 0);
  const outbound = PAD.x - 300;
  while (r.tick < sec(240) && phase !== 'done') {
    const s = r.s, alt = altOf(r) - 1.2, y = yawOf(s), fx = -Math.sin(y), fz = -Math.cos(y), rx = Math.cos(y), rz = -Math.sin(y);
    const i = r.inp; i.collective = 0; i.pitch = 0; i.roll = 0; i.yaw = 0;
    const hold = (cruise: boolean) => { i.collective = sgn(25 - alt, cruise ? 3 : 2); };
    if (phase === 'spool') { if (s.rotor >= 1) go('climb'); }
    else if (phase === 'climb') { i.collective = 1; if (alt > 22) go('outbound'); }
    else if (phase === 'outbound') { hold(true); i.pitch = 1; const side = (PAD.z - s.pz) * rx; i.roll = sgn(side, 6); if (s.px < outbound) go('turn'); }
    else if (phase === 'turn') { hold(true); i.pitch = 1; i.roll = 1; const back = Math.cos(y + Math.PI / 2); if (back > 0.92 && r.tick * DT - r.phases[r.phases.length - 1][1] > 2) go('inbound'); }   // facing east again
    else if (phase === 'inbound' || phase === 'approach' || phase === 'descend') {
      const ex = PAD.x - s.px, ez = PAD.z - s.pz, dist = Math.hypot(ex, ez), eF = ex * fx + ez * fz, eR = ex * rx + ez * rz, vF = s.vx * fx + s.vz * fz, vR = s.vx * rx + s.vz * rz;
      if (phase === 'inbound') { hold(true); i.pitch = eF > 12 * Math.max(vF, 1) ? 1 : 0; i.roll = sgn(eR, 6); if (dist < 40 || eF < 0) go('approach'); }
      else {
        // over the pad: a nudge of the stick towards the pad when off by more than 2 m and not already drifting there
        i.pitch = sgn(eF, 2) !== 0 && vF * sgn(eF, 2) < 1 ? sgn(eF, 2) : vF * sgn(eF, 2) > 3 ? -sgn(eF, 2) : 0;
        i.roll = sgn(eR, 2) !== 0 && vR * sgn(eR, 2) < 1 ? sgn(eR, 2) : vR * sgn(eR, 2) > 3 ? -sgn(eR, 2) : 0;
        if (phase === 'approach') { hold(false); if (dist < 2.5 && Math.hypot(s.vx, s.vz) < 1) go('descend'); }
        else { i.collective = -1; if (dist > 5) i.collective = 0; if (heliGrounded(s, r.d, r.env)) go('down'); }
      }
    } else if (phase === 'down') { i.collective = -1; i.pitch = 0; i.roll = 0; if (r.tick * DT - r.phases[r.phases.length - 1][1] > 2) { s.engine = false; go('done'); } }
    r.far = Math.max(r.far, PAD.x - s.px);
    step(r, 15);   // held for half a second
  }
  step(r, sec(8)); finish(r); return r;
}
function beginnerStage(): void {
  const r = beginner(proving(), 's18-beginner');
  report('phases (name, start time s)', r.phases.map(([p, t]) => `${p} ${f(t, 1)}`).join(', '));
  yes('reached the end of the script (landed, engine off)', r.phases.some(([p]) => p === 'done'));
  atLeast('flew out at least 300 m from the pad', r.far, 300, ' m', 1);
  yes('never crashed', !r.crashed, r.crashed ? `crashed at tick ${r.crashTick}, ${f(r.crashSpeed)} m/s ${r.crashKind}` : 'no crash', 'no crash');
  atMost('landed on the helipad: distance from its centre', Math.hypot(r.s.px - PAD.x, r.s.pz - PAD.z), PAD.half - 2.5, ' m', 2);
  yes('resting on its skids', heliGrounded(r.s, r.d, r.env) && speedOf(r.s) < 0.1, `grounded ${heliGrounded(r.s, r.d, r.env)}, speed ${f(speedOf(r.s), 3)}`, 'grounded, < 0.1 m/s');
  report('total flight time', `${f(r.tick * DT, 1)} s`);
}

export const STAGES: Stage[] = ([
  [1, 'spool-up and take-off', spool], [2, 'hover with the assist, hands off', hoverAssist], [3, 'hover without the assist (scripted PD pilot)', hoverRaw],
  [4, 'climb and descent', climb], [5, 'forward flight', forward], [6, 'banked 180-degree turn', turn], [7, 'quick stop', quickStop], [8, 'yaw', yaw],
  [9, 'engine off', engineOff], [10, 'landing', landing], [11, 'rotor strike', rotorStrike], [12, 'buildings at speed', buildings], [13, 'characters as obstacles', giants],
  [14, 'ceiling', ceiling], [15, 'stability under random inputs', stability], [16, 'determinism, cost and allocation', determinism], [17, 'gunner turret', turret],
  [18, 'the scripted beginner: pad, 300 m out, turn, back, land', beginnerStage],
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
if (process.argv[1] && path.basename(process.argv[1]) === 'heli-course.ts') main();
