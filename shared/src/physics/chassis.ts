/**
 * Ground vehicles (taxi, car, motorcycle) as one rigid body on ray-cast wheels (Build 3). Nothing here is called by
 * the running game: stepVehicle in sim.ts stays in charge until CONFIG.features.chassis is switched on.
 *
 * WHO STEPS WHEN (so prediction keeps working):
 *  - a vehicle whose seat 0 is occupied is stepped once per command of THAT player, inside the server's per-player
 *    input loop, through the MatchSystem `move` hook (the vehicles system returns true: it has stepped this command).
 *    Commands of other seats never step or steer it. The driver's client steps the same state once per command it
 *    sends and replays unacknowledged ones from MeSnap.vs. An empty queue follows the core rule in sim.ts ("who steps
 *    when": one synthetic step per tick, owed and discarded later), so gravity and suspension never wait for a client;
 *  - a vehicle with no one in seat 0 that is awake is stepped once per tick, in the vehicles system's `tick`, with a
 *    zero DriveInput (handbrake off, it coasts); asleep ones (chassisAsleep) are skipped. `tick` then runs the pair
 *    pass (resolveBodyPair) over all awake vehicles and wakes what was hit (set `still` to 0).
 *
 * stepChassis: one call = one 30 Hz tick = CONFIG.physics.substeps sub-steps of h = DT / substeps. Per sub-step:
 *  1. steering: target = -inp.steer * steer.max / (1 + |vf| / steer.falloff) (DriveInput.steer is + = right, the state's
 *     angle + = left, like yaw); state.steer moves towards it at steer.rate. On two wheels the lock is also never
 *     more than the steer the full lean balances, datan(dsin(lean.max) * wheelBase * g / vf^2): the stick asks for a
 *     share of the lean the rider can hold, not for a turn that would throw him off. state.steer is the angle of the bicycle
 *     model: each steered wheel turns by tan(angle) = tan(steer) / (1 + x tan(steer) / wheelBase), x its offset to the
 *     right (Ackermann), so all four roll about one centre. The tyres below hold their line rigidly up to the grip
 *     limit; two parallel front wheels would scrub against each other in every slow tight turn.
 *  2. wheels, in order FL FR RL RR (front, rear on two wheels): a ray from the attachment point down the body's -y
 *     axis onto the surface under the tyre. On a map with MapData.surf features that height is the highest of thirteen
 *     samples of World.surfaceHeight along the wheel's heading, each lowered by the arc of the tyre (a wheel of radius
 *     R reaches a kerb before its centre does and climbs it over about 0.3 m instead of in one sub-step), and the
 *     ground normal is the slope there (from the three middle samples, or from the sample that touches when it is
 *     not the middle one: a kerb edge pushes back as well as up). Flat maps skip all that: height 0, normal +y.
 *     compression c = rest + wheelR - distance, limited to [-droop, bump] (ChassisTuning.ride); a wheel farther than rest + droop + wheelR
 *     from the surface is airborne and applies nothing, and so do all wheels once the body's up axis is below
 *     vehicles.flipUp (it is on its side or roof).
 *  3. suspension, along the ground normal at the contact point: k c + damper * min(cdot, dampV) + antiRoll * (c - c of
 *     the other wheel on the axle) + stop * (distance past the bump limit) + stopC * cdot while past it and springing
 *     back (cdot < 0), never negative.
 *     This is the wheel's load N.
 *     (dampV: a damper pushed in faster than this gives no more force, like the blow-off valve of a real one. Without
 *     it a kerb met at speed is a hammer blow of several times the weight and the front of a motorcycle is thrown up.)
 *     cdot is NOT a difference of stored compressions (the state holds none): it is the speed at which the contact
 *     point closes on the ground, minus pointVel there along the ground normal. On a level road that is the body
 *     sinking onto the wheel; on a ramp or a bump it also carries the road rising under it, so the damper works over
 *     obstacles. The step needs no hidden per-wheel state. `stop` is the rubber bump stop: a stiff spring, so a hard
 *     landing or a kerb strike is absorbed over a few sub-steps instead of by one impulse. While it springs back
 *     (cdot < 0) it is damped by stopC (rubber's hysteresis), so the energy a hard landing stores in it is not all
 *     handed back and a 1 m drop does not hop back up; it is NOT damped going in, where a damper would turn a kerb
 *     met at speed back into the hammer blow dampV exists to prevent. If the body box itself reaches the ground,
 *     step 7 takes over.
 *  4. tyre, at the contact point, from pointVel split along the wheel's heading and across it, both in the ground plane:
 *       drive   target speed = topSpeed * t * (throttleLow + (1 - throttleLow) * t), t = |throttle|; force =
 *               governor * mass * (target - vf), within [0, min(engine.force, powerKw * 1000 / max(|vf|, 1))], shared
 *               by the driven wheels; reverse the same towards -reverseSpeed. Engine off: no drive
 *       brake   throttle against the direction of travel (|vf| > vehicles.brakeSwitch) is the foot brake:
 *               brakeForce * |throttle|, split brakeBias front. Otherwise engineBrake on the driven wheels whenever
 *               the engine wants less speed than there is (no throttle, lifting off, engine off), and rollRes * N on
 *               all. These RESIST: each is at most what stops the wheel's forward motion in this sub-step plus the
 *               wheel's share of the weight's pull along its rolling direction (mass * g * that direction's up
 *               component, shared in proportion to each wheel's holding capacity: handMu * N on a handbraked
 *               wheel, its resisting force otherwise, 0 on a driven wheel under throttle), so a braked vehicle comes
 *               to rest and stays there instead of trembling about zero, and a parked one does not creep down a slope
 *       hand    inp.hand locks the REAR wheels: they slide at handMu instead of muLong / muLat (this is the drift),
 *               and take no drive
 *       side    the force that cancels the wheel's sideways velocity in this sub-step, shared between the wheels:
 *               -v / (K * wheels * h), K = 1 / effective mass of the body at the contact point for a sideways push
 *               (1/m + the rotation it causes). With m / wheels in its place, as first written, a push at road level
 *               under a centre of mass half a metre up overshoots and the force flips sign every sub-step
 *       both are scaled together so that (F_long / (muLong N))^2 + (F_side / (muLat N))^2 <= 1 (friction ellipse); rear
 *       wheels grip tyre.rearGrip times harder, which decides whether the nose or the tail lets go first.
 *  5. drag -0.6 * cdA * |v| * v; gravity; four wheels: upright assist (upright.torque about the forward axis, towards
 *     level, once roll exceeds upright.rollLimit). Two wheels: the lean controller instead: target lean =
 *     dasin(vf^2 * tan(steer) / (wheelBase * g)), limited to lean.max (the lean at which the turn balances: a leaning
 *     front wheel turns the bike by tan(steer) / cos(lean)); torque about the long axis = mass * (kp * error - kd *
 *     roll rate), limited to upright.torque. It is what holds a motorcycle up, moving or parked. Leaning past
 *     lean.fall it lets go and StepOut.thrown is set (every tick it stays there).
 *     THROWN BY A HIT: the lean controller holds the bike up even when a car slams into its side, and the pair solver
 *     (contact.ts resolveBodyPair) pushes flush faces apart without the corner impulse that used to roll it over. So a
 *     rider is also thrown by the collision itself: the system that calls resolveBodyPair (the server's pair pass)
 *     throws a motorcycle's rider when the closing speed it returns exceeds ChassisTuning.throwHitSpeed
 *     (CONFIG.vehicles.moto.throwHitSpeed) - motoThrownByHit below. stepChassis itself never applies this rule.
 *  6. integrateBody(h) (through integrateBodyF and BODY_F).
 *  7. collideBodyWorld + resolveContacts (CONFIG.physics.contactPasses passes) with CONFIG.physics.restitution /
 *     friction, then sweepGuard (through collideBodyWorldB / BOX and sweepGuardF / SWEEP).
 * ALLOCATION: V8 boxes every double passed to or returned from a call it did not inline (16 bytes). The hot calls
 * here therefore pass numbers through module Float64Arrays: wheelPass reads the throttle from IN and the steer's sine
 * and cosine from SC (steerTrig), sinCos / atan2T / atanT / asinT answer in SC, and the body.ts / contact.ts entry
 * points above read BODY_F, BOX and SWEEP. Retained heap growth is zero (course stage 17); short-lived garbage is not
 * (about 60-450 B per call on open ground, up to a few kB on Boise streets), from World queries and dmath kernels
 * outside this file. Scratch arrays are module state but fully rewritten before every read, so a step depends only
 * on its arguments.
 * After the sub-steps: wheel spins w0..w3 follow the tyre's surface speed (0 when locked, faster than the road when
 * the drive wheels have more force than grip; an airborne wheel keeps its spin); `still` counts ticks below
 * physics.sleepSpeed (linear and angular) with no throttle and resets otherwise; `flip` counts ticks with the up axis
 * below vehicles.flipUp, or BEACHED: at rest (below sleepSpeed) with no wheel on the ground, e.g. balanced on its
 * belly across something narrow, where no throttle can do anything. At upright.selfRightSeconds the body is put back
 * on its wheels with zero velocity, keeping its heading (StepOut.flipped): where it lies if the ground there is level
 * under all its wheels (within ride.droop) and boxClear passes, otherwise at the first such spot one or two body
 * lengths ahead or behind or one width to a side (RESPOT); if none is, where it lies, on the highest surface under it.
 *
 * INVARIANTS (each is a unit test in shared/test/chassis.test.ts or a stage of shared/test/course.test.ts):
 *  - reads only its arguments and CONFIG; keeps nothing it allocates (see ALLOCATION); equal inputs give bit-identical state (compare
 *    packChassis) on the SAME engine build. Everything in this folder is exact on every engine, but World's v1 queries
 *    (pointInBuilding is exact; the parked cars' axes come from Math.cos / Math.sin) are only
 *    "implementation-approximated", so V8 against JavaScriptCore or SpiderMonkey may differ in the last bit next to a
 *    parked car. Server and desktop client are both V8; another engine sees a sub-millimetre correction per
 *    snapshot, which the error blend absorbs;
 *  - finite state for any finite input (fuzz 10 000 random ticks);
 *  - dropped from 1 m it comes to rest within 3 s, then drifts less than 1 mm per second and `still` grows;
 *  - full throttle on flat ground converges to topSpeed within 2 %; throttle 0 never raises kinetic energy on flat ground;
 *  - one call costs at most CONFIG.physics.predictBudgetUs on the bench machine.
 */
import { clamp } from '../math';
import { CONFIG, secToTicks, type ChassisTuning } from '../config';
import { VEHICLE_KINDS, type VehicleKind } from '../protocol';
import type { InputCmd } from '../sim';
import { type Body, type BodyDef, BODY_N, BODY_F, packBody, unpackBody, newBody, boxInertia, integrateBodyF } from './body';
import { type PhysEnv, type StepOut, type Contact, type ObstacleBox, SWEEP, BOX, bodyAxes, collideBodyWorldB, resolveContacts, sweepGuardF, boxClear } from './contact';
import { dsin, dcos, dasin, datan, datan2 } from './dmath';

/** The kinds this file simulates: every vehicle but the helicopter. */
export type GroundKind = Exclude<VehicleKind, 'heli'>;
export interface WheelDef {
  x: number; y: number; z: number;   // suspension attachment point in the simulation's body frame, m: origin = centre of MASS (chassisDef has already converted from the box-centre offsets of ChassisTuning)
  steer: boolean; drive: boolean; hand: boolean; // turns with the steering; receives engine force; locked by the handbrake
  axle: number;                      // index of the other wheel on the same axle, -1 on a motorcycle
}
/** Everything constant about one vehicle kind, derived once from CONFIG.vehicles.<kind>. */
export interface ChassisDef extends BodyDef {
  kind: number;                      // VEHICLE_KINDS index
  t: ChassisTuning;
  hx: number; hy: number; hz: number; // half extents of the body box
  cy: number;                        // box centre above the centre of mass (hy - ride.comY): add it to a box-centre offset from ChassisTuning to get a body-frame y
  wheels: WheelDef[];
  ride: number;                      // centre of mass above the road at rest on level ground, m (what makeChassis adds to World.surfaceHeight)
  nDrive: number; nFront: number; nRear: number; // driven wheels; wheels on the front and on the rear axle
  stopMax: number;                   // travel past the bump limit at which the box bottom reaches the road, m: the bump stop is not asked for more
  leanSin: number;                   // dsin(lean.max), 0 without a lean controller
  seatLift: number;                  // m added to a seat's y: the chassis box sits this much lower on its wheels (ChassisTuning.ride) than the box the v1 model is drawn around (susp), and the riders keep their height above the wheels
}
/** Body pose and velocity plus what the drivetrain remembers. Flat numbers: copying is field by field. */
export interface ChassisState extends Body {
  steer: number;                     // current steer angle (bicycle model), rad, + = left
  w0: number; w1: number; w2: number; w3: number; // wheel spin, rad/s (visual; also 0 while locked). Two-wheelers use w0, w1
  still: number;                     // ticks spent below the sleep speed
  flip: number;                      // ticks spent on the roof or a side, or beached (at rest with no wheel on the ground)
  engine: boolean;
}
/** Per-tick controls of a ground vehicle. */
export interface DriveInput { throttle: number; steer: number; hand: boolean } // -1..1 (negative = brake, then reverse); -1..1 (+ = right, as InputCmd.steer); handbrake
/** Numbers written by packChassis: the Body (BODY_N), then steer, w0, w1, w2, w3, still, flip, engine (0 / 1). */
export const CHASSIS_N = BODY_N + 8;

/** Controls from a player's input command: B.brake is the handbrake under the chassis model. */
export function driveInput(inp: InputCmd, out: DriveInput): DriveInput {
  out.throttle = clamp(inp.throttle, -1, 1); out.steer = clamp(inp.steer, -1, 1); out.hand = inp.brake; return out;
}
/** Exact chassis state for MeSnap.vs. Returns the next free index. */
export function packChassis(s: ChassisState, out: number[], at = 0): number {
  let i = packBody(s, out, at);
  out[i++] = s.steer; out[i++] = s.w0; out[i++] = s.w1; out[i++] = s.w2; out[i++] = s.w3; out[i++] = s.still; out[i++] = s.flip; out[i++] = s.engine ? 1 : 0;
  return i;
}
export function unpackChassis(s: ChassisState, a: readonly number[], at = 0): number {
  let i = unpackBody(s, a, at);
  s.steer = a[i++]; s.w0 = a[i++]; s.w1 = a[i++]; s.w2 = a[i++]; s.w3 = a[i++]; s.still = a[i++]; s.flip = a[i++]; s.engine = a[i++] === 1;
  return i;
}
/** The body stopped long enough ago to be skipped by the server (VF.asleep) and listed in PhysEnv.others as an obstacle. */
export const chassisAsleep = (s: ChassisState): boolean => s.still >= CONFIG.physics.sleepTicks;

/**
 * The constant description of a vehicle built from a tuning record: box inertia from `half` and `mass` (boxInertia),
 * cy = half[1] - ride.comY, wheels at x = +-track / 2 and z = -+wheelBase / 2 (front is -z) with the attachment point
 * `ride.rest` above the hub's rest height, so that the unloaded wheel just touches the ground when the box bottom is
 * wheelR + rest - half-travel above it (body-frame y of the attachment: half-travel - ride.comY). Rear wheels take the
 * handbrake, front wheels steer. The chassis reads ChassisTuning.ride, never comY or susp.rest / bump / droop (the v1
 * numbers the drawn model keeps until the switch-on: see config.ts). Not cached: for tests and tools that try other numbers.
 */
export function buildChassisDef(kind: GroundKind, t: ChassisTuning): ChassisDef {
  const [hx, hy, hz] = t.half, S = t.susp, Rd = t.ride, y = (Rd.bump + Rd.droop) / 2 - Rd.comY, g = CONFIG.physics.gravity;
  const wheel = (x: number, front: boolean, axle: number): WheelDef =>
    ({ x, y, z: front ? -t.wheelBase / 2 : t.wheelBase / 2, steer: front, drive: t.drive === 'all' || (t.drive === 'front') === front, hand: !front, axle });
  const wheels = t.wheels === 4 ? [wheel(-t.track / 2, true, 1), wheel(t.track / 2, true, 0), wheel(-t.track / 2, false, 3), wheel(t.track / 2, false, 2)] : [wheel(0, true, -1), wheel(0, false, -1)];
  const load = (t.mass * g) / wheels.length, stopMax = Math.max(0, Rd.rest + t.wheelR - (Rd.bump + Rd.droop) / 2 - Rd.bump);
  const sag = load <= S.k * Rd.bump || S.stop <= 0 ? Math.min(load / S.k, Rd.bump) : Rd.bump + Math.min((load - S.k * Rd.bump) / S.stop, stopMax);
  const d: ChassisDef = { mass: 0, ix: 0, iy: 0, iz: 0, kind: VEHICLE_KINDS.indexOf(kind), t, hx, hy, hz, cy: hy - Rd.comY, wheels, ride: t.wheelR + Rd.rest - sag - y,
    nDrive: wheels.filter((w) => w.drive).length, nFront: wheels.length / 2, nRear: wheels.length / 2, stopMax, leanSin: t.lean ? dsin(t.lean.max) : 0,
    seatLift: S.rest - (S.bump + S.droop) / 2 - (Rd.rest - (Rd.bump + Rd.droop) / 2) };
  boxInertia(t.mass, hx, hy, hz, d); return d;
}
const DEFS: Partial<Record<GroundKind, ChassisDef>> = {};
/** The constant description of a vehicle kind ('taxi' | 'car' | 'moto'), built once from CONFIG.vehicles[kind] by buildChassisDef and cached. */
export function chassisDef(kind: GroundKind): ChassisDef { return DEFS[kind] ?? (DEFS[kind] = buildChassisDef(kind, CONFIG.vehicles[kind])); }
/** A vehicle at rest on its wheels at (x, z) facing `yaw`, engine off: py is the static ride height (ChassisDef.ride) above World.surfaceHeight. */
export function makeChassis(d: ChassisDef, x: number, z: number, yaw: number, env: PhysEnv): ChassisState {
  return { ...newBody(x, env.world.surfaceHeight(x, z) + d.ride, z, yaw), steer: 0, w0: 0, w1: 0, w2: 0, w3: 0, still: 0, flip: 0, engine: false };
}
/** A chassis as PhysEnv.others wants it: the pose of its box CENTRE and its half extents. Fills `out` when given. */
export function chassisBox(id: number, s: Body, d: ChassisDef, out?: ObstacleBox): ObstacleBox {
  const o = out ?? { id: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0 };
  bodyAxes(s, MS);
  o.id = id; o.x = s.px + MS[3] * d.cy; o.y = s.py + MS[4] * d.cy; o.z = s.pz + MS[5] * d.cy; o.qx = s.qx; o.qy = s.qy; o.qz = s.qz; o.qw = s.qw; o.hx = d.hx; o.hy = d.hy; o.hz = d.hz;
  return o;
}

// ---- scratch (single thread: not re-entrant) ------------------------------------------------------------------------
const DT = 1 / CONFIG.tickRate;
const M = new Float64Array(9), MS = new Float64Array(9);   // body axes in the world (rows: right, up, back): of the step in progress, and of the small pose helpers
const MAXC = 32;                                           // body contacts resolved per sub-step
const contacts: Contact[] = [];
/** Numbers the wheel pass leaves per wheel in W: hardpoint 0-2, contact point 3-5, compression (m) 6, contact 7, slip 8-10, load 11, surface speed of the tyre 12, raw compression 13, axle 14-16, ground normal 17-19, ground height 20, rolling direction 21-23, resisting force 24, holding capacity 25. */
const WS = 26;
const W = new Float64Array(4 * WS);
const F = new Float64Array(7);                             // what the wheel pass adds up, world frame: force 0-2, torque about the centre of mass 3-5; and tan(steer) of that pass, 6
const IN = new Float64Array(1);                            // the wheel pass's throttle: a double passed as an argument to a call V8 does not inline is boxed (16 bytes)
const TR = new Float64Array(3);                            // in and out of the trig helpers below
const SC = new Float64Array(2);                            // sin and cos of the steer angle, for the wheel pass
// dmath through Float64Array slots: these are small enough for V8 to inline dmath into them, and no double goes in or out of the call, so nothing is boxed
function sinCos(): void { const a = TR[0]; TR[1] = dsin(a); TR[2] = dcos(a); }   // TR[1], TR[2] = sin, cos of TR[0]
/** SC = sin, cos of the state's steer angle, for wheelPass. */
function steerTrig(s: ChassisState): void { TR[0] = s.steer; sinCos(); SC[0] = TR[1]; SC[1] = TR[2]; }
function atan2T(): void { TR[0] = datan2(TR[1], TR[2]); }                        // TR[0] = atan2(TR[1], TR[2])
function atanT(): void { TR[0] = datan(TR[0]); }
function asinT(): void { TR[0] = dasin(TR[0]); }
// (numbers in typed arrays, not in module-level `let`s: V8 boxes every double stored into such a variable, 16 bytes a store)
// the tyre's footprint probe: sample positions along the heading in wheel radii, and how far the tyre's arc is above the road there
// (closer together towards the ends, where the arc rises fastest: a kerb edge moving from one sample to the next lifts the wheel by under 4 cm of a 0.15 m kerb)
const PROBE = [0, -0.2, 0.2, -0.4, 0.4, -0.55, 0.55, -0.7, 0.7, -0.8, 0.8, -0.9, 0.9];
const ARC = PROBE.map((k) => 1 - Math.sqrt(1 - k * k)), COS = PROBE.map((k) => Math.sqrt(1 - k * k));
const PH = new Float64Array(PROBE.length);
const MIN_UP = 1e-3;

/** 1 / effective mass of the body for a push along the unit vector (nx, ny, nz) at offset r from the centre of mass. */
function invMass(d: ChassisDef, rx: number, ry: number, rz: number, nx: number, ny: number, nz: number): number {
  const cx = ry * nz - rz * ny, cy = rz * nx - rx * nz, cz = rx * ny - ry * nx;
  const lx = cx * M[0] + cy * M[1] + cz * M[2], ly = cx * M[3] + cy * M[4] + cz * M[5], lz = cx * M[6] + cy * M[7] + cz * M[8];
  return 1 / d.mass + (lx * lx) / d.ix + (ly * ly) / d.iy + (lz * lz) / d.iz;
}

/**
 * Steps 2 to 4 for every wheel, from the state as it is and the axes in M: fills W and adds the wheel forces up in
 * F. The ONE implementation of the ray, the spring and the tyre: stepChassis integrates what it adds up,
 * wheelTelemetry copies W out. Writes nothing to the state. The throttle (already clamped) comes in IN[0], sin and cos of
 * s.steer in SC (the caller computes them: inside this large function V8 runs out of inlining budget for dmath).
 */
function wheelPass(s: ChassisState, d: ChassisDef, hand: boolean, env: PhysEnv): void {
  const throttle = IN[0], P = CONFIG.physics, h = DT / P.substeps, t = d.t, S = t.susp, Ty = t.tyre, E = t.engine, V = CONFIG.vehicles, ws = d.wheels, nW = ws.length, R = t.wheelR, world = env.world;
  const Rd = t.ride, upx = M[3], upy = M[4], upz = M[5], flat = world.surf.length === 0, grounded = upy > V.flipUp, len0 = Rd.rest + R;
  let FX = 0, FY = 0, FZ = 0, TX = 0, TY = 0, TZ = 0;
  const sn = SC[0], cs = SC[1], TAN = sn / cs;
  // drivetrain: what the engine and the pedal ask for, before any wheel has a say
  const vf = -(s.vx * M[6] + s.vy * M[7] + s.vz * M[8]), at = Math.abs(throttle), dir = throttle < 0 ? -1 : 1;
  let drive = 0, brake = 0, engBrake = E.engineBrake, want = 0;
  if (at > 0 && vf * dir < -V.brakeSwitch) { brake = t.brakeForce * at; engBrake = 0; }
  else if (at > 0 && s.engine) {
    want = dir * (dir > 0 ? E.topSpeed : E.reverseSpeed) * at * (E.throttleLow + (1 - E.throttleLow) * at);
    const f = E.governor * d.mass * (want - vf) * dir, cap = Math.min(E.force, (E.powerKw * 1000) / Math.max(Math.abs(vf), 1));
    if (f > 0) { drive = dir * Math.min(f, cap); engBrake = 0; } else engBrake = Math.min(-f, E.engineBrake);
  }
  // step 2: the ray of each wheel
  for (let i = 0; i < nW; i++) {
    const w = ws[i], o = i * WS;
    const ax = s.px + M[0] * w.x + M[3] * w.y + M[6] * w.z, ay = s.py + M[1] * w.x + M[4] * w.y + M[7] * w.z, az = s.pz + M[2] * w.x + M[5] * w.y + M[8] * w.z;
    let axx = M[0], axy = M[1], axz = M[2];   // the wheel's axle: the body's right axis, turned about its up axis by the steer angle
    if (w.steer && sn !== 0) { // Ackermann: see step 1
      const tw = TAN / (1 + (w.x * TAN) / t.wheelBase), cw = 1 / Math.sqrt(1 + tw * tw), sw = tw * cw;
      axx = M[0] * cw - M[6] * sw; axy = M[1] * cw - M[7] * sw; axz = M[2] * cw - M[8] * sw;
    }
    let raw = -Rd.droop, gy = 0, nx = 0, ny = 1, nz = 0;
    if (grounded) {
      if (!flat) {
        const px = ax - upx * len0, pz = az - upz * len0, hl = Math.sqrt(axx * axx + axz * axz);
        if (hl < MIN_UP) gy = world.surfaceHeight(px, pz);
        else {
          const fx = axz / hl, fz = -axx / hl; let best = 0;   // where the wheel rolls to, in plan
          for (let k = 0; k < PROBE.length; k++) { PH[k] = world.surfaceHeight(px + fx * PROBE[k] * R, pz + fz * PROBE[k] * R); if (PH[k] - ARC[k] * R > PH[best] - ARC[best] * R) best = k; }
          gy = PH[best] - ARC[best] * R;
          if (best === 0) { // the tyre sits on its middle: the slope of the road, taken as flat where the two sides disagree (an edge, not a slope)
            const a = (PH[2] - PH[0]) / (PROBE[2] * R), b = (PH[0] - PH[1]) / (PROBE[2] * R), sl = a * b <= 0 ? 0 : Math.abs(a) < Math.abs(b) ? a : b, k = 1 / Math.sqrt(1 + sl * sl);
            nx = -sl * fx * k; ny = k; nz = -sl * fz * k;
          } else { nx = -PROBE[best] * fx; ny = COS[best]; nz = -PROBE[best] * fz; } // it touches ahead of or behind its middle: the normal of the tyre's arc there
        }
      }
      raw = len0 - (ay - gy) / upy;
    }
    const on = raw > -Rd.droop, dist = on ? len0 - raw : len0 + Rd.droop;
    W[o] = ax; W[o + 1] = ay; W[o + 2] = az; W[o + 3] = ax - upx * dist; W[o + 4] = ay - upy * dist; W[o + 5] = az - upz * dist;
    W[o + 6] = on ? Math.min(raw, Rd.bump) : -Rd.droop; W[o + 7] = on ? 1 : 0; W[o + 8] = 0; W[o + 9] = 0; W[o + 10] = 0; W[o + 11] = 0; W[o + 13] = raw;
    W[o + 14] = axx; W[o + 15] = axy; W[o + 16] = axz; W[o + 17] = nx; W[o + 18] = ny; W[o + 19] = nz; W[o + 20] = gy;
  }
  // step 3: spring, damper and bump stop of each wheel on the ground (its load), the tyre's axes, and what the wheel can do to hold the body still
  let capSum = 0;
  for (let i = 0; i < nW; i++) {
    const w = ws[i], o = i * WS; W[o + 25] = 0; if (W[o + 7] === 0) continue;
    const c = W[o + 6], raw = W[o + 13], nx = W[o + 17], ny = W[o + 18], nz = W[o + 19];
    const rx = W[o + 3] - s.px, ry = W[o + 4] - s.py, rz = W[o + 5] - s.pz;
    const vx = s.vx + s.wy * rz - s.wz * ry, vy = s.vy + s.wz * rx - s.wx * rz, vz = s.vz + s.wx * ry - s.wy * rx;
    const cdot = -(vx * nx + vy * ny + vz * nz);
    let N = S.k * c + S.c * (cdot > S.dampV ? S.dampV : cdot) + (w.axle >= 0 ? S.antiRoll * (c - W[w.axle * WS + 6]) : 0);
    if (raw > Rd.bump) N += S.stop * Math.min(raw - Rd.bump, d.stopMax) + (cdot < 0 ? S.stopC * cdot : 0);   // the bump stop damps its rebound only: see step 3
    // the tyre's own axes in the ground plane: it rolls along the line where the plane of the wheel meets the road (normal x axle), which is NOT the
    // body's heading laid flat: a leaning wheel steers MORE than its steer angle (tan = tan(steer) / cos(lean)), as a real motorcycle's does
    const a0 = W[o + 14], a1 = W[o + 15], a2 = W[o + 16]; let lx = ny * a2 - nz * a1, ly = nz * a0 - nx * a2, lz = nx * a1 - ny * a0;
    const ll = Math.sqrt(lx * lx + ly * ly + lz * lz), roll = ll > MIN_UP;   // false: the wheel lies flat on the road
    if (roll) { lx /= ll; ly /= ll; lz /= ll; }
    W[o + 12] = roll ? vx * lx + vy * ly + vz * lz : 0; W[o + 11] = N > 0 ? N : 0; W[o + 21] = roll ? lx : 0; W[o + 22] = ly; W[o + 23] = lz;
    if (!(N > 0) || !roll) continue;
    const res = Ty.rollRes * N + (w.drive ? engBrake / d.nDrive : 0) + brake * (w.z < 0 ? t.brakeBias / d.nFront : (1 - t.brakeBias) / d.nRear);
    W[o + 24] = res; W[o + 25] = hand && w.hand ? Ty.handMu * N : w.drive && drive !== 0 ? 0 : res; capSum += W[o + 25];
  }
  // step 4: the tyres
  for (let i = 0; i < nW; i++) {
    const w = ws[i], o = i * WS, N = W[o + 11]; if (W[o + 7] === 0 || !(N > 0)) continue;
    const nx = W[o + 17], ny = W[o + 18], nz = W[o + 19], lx = W[o + 21], ly = W[o + 22], lz = W[o + 23], vl = W[o + 12];
    const rx = W[o + 3] - s.px, ry = W[o + 4] - s.py, rz = W[o + 5] - s.pz;
    const vx = s.vx + s.wy * rz - s.wz * ry, vy = s.vy + s.wz * rx - s.wx * rz, vz = s.vz + s.wx * ry - s.wy * rx;
    let fx = N * nx, fy = N * ny, fz = N * nz;
    if (lx !== 0 || ly !== 0 || lz !== 0) {
      const sx = ly * nz - lz * ny, sy = lz * nx - lx * nz, sz = lx * ny - ly * nx, vs = vx * sx + vy * sy + vz * sz;   // rolling direction x normal = the tyre's right
      // what would stop the wheel's forward motion in this sub-step, plus its share of holding the weight's pull down the slope against the
      // wheels that can resist (in proportion to how much each can): without it a braked car creeps downhill at the speed where the first term
      // alone matches the pull (about g sin(slope) / 120 Hz)
      const stop = -vl / (invMass(d, rx, ry, rz, lx, ly, lz) * nW * h) + (capSum > 0 ? (d.mass * P.gravity * ly * W[o + 25]) / capSum : 0);
      let fl: number, fs = -vs / (invMass(d, rx, ry, rz, sx, sy, sz) * nW * h), muL: number, muS: number, free = 0;
      const locked = hand && w.hand;
      if (locked) { fl = stop; muL = muS = Ty.handMu; }
      else {
        const res = W[o + 24];
        fl = (stop > res ? res : stop < -res ? -res : stop); if (w.drive && drive !== 0) { fl += drive / d.nDrive; free = want; }
        const grip = w.z > 0 ? Ty.rearGrip : 1; muL = Ty.muLong * grip; muS = Ty.muLat * grip;
      }
      const a = fl / (muL * N), b = fs / (muS * N), q = a * a + b * b; let keep = 1;
      if (q > 1) { keep = 1 / Math.sqrt(q); fl *= keep; fs *= keep; }
      // slip: how fast the tyre's surface slides over the road. Sideways always; along the heading all of it when locked, and the share of the demand the grip did not deliver otherwise
      const slip = locked ? vl : (1 - keep) * (vl - free);
      W[o + 8] = sx * vs + lx * slip; W[o + 9] = sy * vs + ly * slip; W[o + 10] = sz * vs + lz * slip; W[o + 12] = vl - slip;
      fx += lx * fl + sx * fs; fy += ly * fl + sy * fs; fz += lz * fl + sz * fs;
    }
    FX += fx; FY += fy; FZ += fz; TX += ry * fz - rz * fy; TY += rz * fx - rx * fz; TZ += rx * fy - ry * fx;
  }
  F[0] = FX; F[1] = FY; F[2] = FZ; F[3] = TX; F[4] = TY; F[5] = TZ; F[6] = TAN;
}

/** Advances one tick. See the algorithm and invariants at the top of this file. `out` is reset and filled when given. */
export function stepChassis(s: ChassisState, d: ChassisDef, inp: DriveInput, env: PhysEnv, out?: StepOut): void {
  const P = CONFIG.physics, V = CONFIG.vehicles, t = d.t, n = P.substeps, h = DT / n;
  const throttle = clamp(inp.throttle, -1, 1), steer = clamp(inp.steer, -1, 1);
  if (out) { out.hitSpeed = 0; out.hx = 0; out.hy = 0; out.hz = 0; out.hitKind = 'ground'; out.hitId = -1; out.flipped = false; out.thrown = false; out.crashed = false; }
  for (let k = 0; k < n; k++) {
    bodyAxes(s, M);
    const vf = -(s.vx * M[6] + s.vy * M[7] + s.vz * M[8]);
    let lock = t.steer.max / (1 + Math.abs(vf) / t.steer.falloff);
    if (t.lean) { const tl = (d.leanSin * t.wheelBase * P.gravity) / (vf * vf + 1e-9); if (tl < 1) { TR[0] = tl; atanT(); lock = Math.min(lock, TR[0]); } }   // two wheels: never more steer than the full lean can balance
    const ds = -steer * lock - s.steer, lim = t.steer.rate * h;
    s.steer += ds > lim ? lim : ds < -lim ? -lim : ds;
    steerTrig(s); IN[0] = throttle; wheelPass(s, d, inp.hand, env);
    const drag = -0.6 * t.cdA * Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
    TR[1] = M[1]; TR[2] = M[4]; atan2T(); let tq = 0; const roll = TR[0];   // lean to the left is positive: the right side is up
    if (t.lean) {
      if (Math.abs(roll) > t.lean.fall) { if (out) out.thrown = true; }
      else {
        const bal = (vf * vf * F[6]) / (t.wheelBase * P.gravity), sm = d.leanSin;   // sin of the lean that balances this turn: the leaning front wheel turns the bike by tan(steer) / cos(lean)
        TR[0] = bal; if (bal > -sm && bal < sm) asinT(); const lean = bal >= sm ? t.lean.max : bal <= -sm ? -t.lean.max : TR[0];
        tq = clamp(d.mass * (t.lean.kp * (lean - roll) - t.lean.kd * (s.wx * M[6] + s.wy * M[7] + s.wz * M[8])), -t.upright.torque, t.upright.torque);
      }
    } else if (Math.abs(roll) > t.upright.rollLimit) tq = roll > 0 ? -t.upright.torque : t.upright.torque;
    SWEEP[0] = s.px; SWEEP[1] = s.py; SWEEP[2] = s.pz; SWEEP[3] = d.hx;
    const B = BODY_F; B[0] = F[0] + drag * s.vx; B[1] = F[1] + drag * s.vy - d.mass * P.gravity; B[2] = F[2] + drag * s.vz; B[3] = F[3] + tq * M[6]; B[4] = F[4] + tq * M[7]; B[5] = F[5] + tq * M[8]; B[6] = h;
    integrateBodyF(s, d);
    BOX[0] = d.hx; BOX[1] = d.hy; BOX[2] = d.hz; BOX[3] = d.cy; const nc = collideBodyWorldB(s, env, contacts, MAXC);
    if (nc > 0) resolveContacts(s, d, contacts, nc, P.restitution, P.friction, out);
    sweepGuardF(s, env);
  }
  const R = t.wheelR;   // W still holds the last sub-step's wheels
  if (W[7] !== 0) s.w0 = W[12] / R; if (W[WS + 7] !== 0) s.w1 = W[WS + 12] / R;
  if (d.wheels.length === 4) { if (W[2 * WS + 7] !== 0) s.w2 = W[2 * WS + 12] / R; if (W[3 * WS + 7] !== 0) s.w3 = W[3 * WS + 12] / R; }
  const sl = P.sleepSpeed * P.sleepSpeed, slow = s.vx * s.vx + s.vy * s.vy + s.vz * s.vz < sl && s.wx * s.wx + s.wy * s.wy + s.wz * s.wz < sl;
  s.still = throttle === 0 && slow ? Math.min(s.still + 1, 65535) : 0;
  let wheelDown = false; for (let i = 0; i < d.wheels.length; i++) if (W[i * WS + 7] !== 0) wheelDown = true;
  bodyAxes(s, M);
  if (M[4] >= V.flipUp && (wheelDown || !slow)) s.flip = 0;
  else if (++s.flip >= secToTicks(t.upright.selfRightSeconds)) {
    // back on its wheels where it lies, keeping its heading (from the forward axis; a body standing on its nose or tail uses its right axis)
    const yaw = M[6] * M[6] + M[8] * M[8] > 0.01 ? datan2(M[6], M[8]) : datan2(-M[2], M[0]), sy = dsin(yaw * 0.5), cy = dcos(yaw * 0.5);
    s.qx = 0; s.qy = sy; s.qz = 0; s.qw = cy; s.vx = 0; s.vy = 0; s.vz = 0; s.wx = 0; s.wy = 0; s.wz = 0; s.flip = 0;
    bodyAxes(s, M); const x0 = s.px, z0 = s.pz;
    // where it lies, if the ground there is level under all its wheels and the box is clear; otherwise the first such spot of RESPOT (ahead,
    // behind, then to the sides): put back where it lies across a narrow ledge, it would only balance there again
    for (let k = 0; k < RESPOT.length; k += 2) {
      const f = RESPOT[k] * (d.hz + 1), r = RESPOT[k + 1] * (2 * d.hx + 1), x = x0 - M[6] * f + M[0] * r, z = z0 - M[8] * f + M[2] * r, g = levelAt(d, x, z, env);
      if (k === 0) { s.px = x; s.pz = z; s.py = g + d.ride; }   // the fallback: in place, high enough for the highest wheel
      if (g === g && boxClear(x, z, yaw, d.hz, d.hx, g + d.ride + d.cy - d.hy, g + d.ride + d.cy + d.hy, env)) { s.px = x; s.pz = z; s.py = g + d.ride; break; }
    }
    if (out) out.flipped = true;
  }
}
/** Offsets tried when a vehicle is set back on its wheels: pairs (ahead, right) in units of half its length + 1 m and of its width + 1 m. */
const RESPOT = [0, 0, 1, 0, -1, 0, 0, 1, 0, -1, 2, 0, -2, 0];
/**
 * Height of the highest surface under the centre and the wheels of a vehicle standing at (x, z) with the axes in M,
 * or NaN if the surfaces under them differ by more than the wheels can reach (ride.droop): not a level spot.
 */
function levelAt(d: ChassisDef, x: number, z: number, env: PhysEnv): number {
  let lo = env.world.surfaceHeight(x, z), hi = lo;
  for (const w of d.wheels) { const g = env.world.surfaceHeight(x + M[0] * w.x + M[6] * w.z, z + M[2] * w.x + M[8] * w.z); if (g < lo) lo = g; if (g > hi) hi = g; }
  return hi - lo <= d.t.ride.droop ? hi : NaN;
}
/**
 * The rule for a vehicle-against-vehicle hit on a motorcycle: true when `hitSpeed` (the closing speed resolveBodyPair
 * returned for a pair this vehicle is in) exceeds ChassisTuning.throwHitSpeed, i.e. the system that calls
 * resolveBodyPair must throw the rider. Always false for a kind without the key (taxi, car). Pure.
 */
export function motoThrownByHit(d: ChassisDef, hitSpeed: number): boolean {
  const v = d.t.throwHitSpeed; return v !== undefined && hitSpeed > v;
}
/**
 * World position of seat `seat` (riders are drawn, lit and hit there; the server writes it to Player.x / y / z of an
 * occupant every tick). Seat offsets come from ChassisTuning.seats (box-centre frame of the drawn model), raised by
 * ChassisDef.seatLift; the box centre is ChassisDef.cy above the centre of mass. Writes x, y, z into `out`.
 */
export function seatPosition(s: Body, d: ChassisDef, seat: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  const q = d.t.seats[seat], x = q[1], y = q[2] + d.seatLift + d.cy, z = q[3]; bodyAxes(s, MS);
  out.x = s.px + MS[0] * x + MS[3] * y + MS[6] * z; out.y = s.py + MS[1] * x + MS[4] * y + MS[7] * z; out.z = s.pz + MS[2] * x + MS[5] * y + MS[8] * z;
  return out;
}
/** Numbers per wheel written by wheelTelemetry: hardpoint x y z, contact x y z (world), compression 0..1 of the travel, contact 0 / 1, slip x y z (m/s, world), load (N). The layout client/src/vehicles/VehicleDebug.ts draws. */
export const WHEEL_STRIDE = 12;
/**
 * Debug read-out of the wheels for a state, WITHOUT stepping it: runs steps 2-4 of one sub-step (the same ray, spring
 * and tyre code stepChassis uses, on the same inputs, with the steer angle the state has) and writes WHEEL_STRIDE
 * numbers per wheel into `out`, in wheel order. Pure; the client calls it for its predicted vehicle and for
 * interpolated remote ones, so the overlay shows the numbers the simulation computes and nothing re-implements the
 * suspension outside this file. Returns the number of wheels written.
 *   compression  0 = hanging at full droop, droop / (bump + droop) = unloaded spring, 1 = on the bump stop
 *   contact      an airborne wheel reports its contact point at full droop under the hardpoint, load and slip 0
 *   slip         velocity of the tyre's surface over the road: sideways sliding, all of the forward motion of a
 *                locked wheel, and for a wheel asked for more drive or brake force than it has grip the share it could
 *                not deliver (wheelspin is not simulated as a turning wheel; this is its read-out)
 */
export function wheelTelemetry(s: ChassisState, d: ChassisDef, inp: DriveInput, env: PhysEnv, out: Float32Array): number {
  const S = d.t.ride, n = d.wheels.length;
  bodyAxes(s, M); steerTrig(s); IN[0] = clamp(inp.throttle, -1, 1); wheelPass(s, d, inp.hand, env);
  for (let i = 0; i < n; i++) {
    const o = i * WS, q = i * WHEEL_STRIDE;
    for (let k = 0; k < 6; k++) out[q + k] = W[o + k];
    out[q + 6] = (W[o + 6] + S.droop) / (S.bump + S.droop); out[q + 7] = W[o + 7]; out[q + 8] = W[o + 8]; out[q + 9] = W[o + 9]; out[q + 10] = W[o + 10]; out[q + 11] = W[o + 11];
  }
  return n;
}
