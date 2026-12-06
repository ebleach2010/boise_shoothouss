/**
 * Ground vehicles (taxi, car, motorcycle) as one rigid body on ray-cast wheels. CONTRACT for Build 3: the state
 * layout, the wire layout (packChassis) and driveInput are live and tested; chassisDef, makeChassis and stepChassis
 * throw until Build 3 writes them. Nothing here is called by the running game: stepVehicle in sim.ts stays in charge
 * until CONFIG.features.chassis is switched on.
 *
 * WHO STEPS WHEN (so prediction keeps working):
 *  - a vehicle whose seat 0 is occupied is stepped once per command of THAT player, inside the server's per-player
 *    input loop, through the MatchSystem `move` hook (the vehicles system returns true: it has stepped this command).
 *    Commands of other seats never step or steer it. The driver's client steps the same state once per command it
 *    sends and replays unacknowledged ones from MeSnap.vs. An empty queue follows the core rule in sim.ts ("who steps
 *    when": one synthetic step per tick, owed and discarded later), so gravity and suspension never wait for a client;
 *  - a vehicle with no one in seat 0 that is awake is stepped once per tick, in the vehicles system's `tick`, with a
 *    zero DriveInput (handbrake off, it coasts); asleep ones are skipped. `tick` then runs the pair pass
 *    (resolveBodyPair) over all awake vehicles and wakes what was hit.
 *
 * stepChassis: one call = one 30 Hz tick = CONFIG.physics.substeps sub-steps of h = DT / substeps. Per sub-step:
 *  1. steering: target = inp.steer * steer.max / (1 + |vf| / steer.falloff); state.steer moves towards it at steer.rate.
 *  2. wheels, in order FL FR RL RR (front, rear on two wheels): a ray from the attachment point down the body's -y
 *     axis onto World.surfaceHeight. compression c = rest + wheelR - distance, limited to [-droop, bump]; a wheel
 *     farther than rest + droop + wheelR from the surface is airborne and applies nothing.
 *  3. suspension, along +y at the contact point: k c + damper * cdot + antiRoll * (c - c of the other wheel on the
 *     axle), never negative. This is the wheel's load N. cdot is NOT a difference of stored compressions (the state
 *     holds none): it is minus the velocity of the attachment point (pointVel) along the suspension axis, the body's
 *     +y, taken as 0 while the wheel is airborne or on a travel stop. So the step needs no hidden per-wheel state.
 *  4. tyre, at the contact point, from pointVel split along the wheel's heading (steered wheels turn by state.steer)
 *     and across it:
 *       drive   target speed = topSpeed * t * (throttleLow + (1 - throttleLow) * t), t = |throttle|; force =
 *               governor * mass * (target - vf), within [0, min(engine.force, powerKw * 1000 / max(|vf|, 1))], shared
 *               by the driven wheels; reverse the same towards -reverseSpeed
 *       brake   throttle against the direction of travel (|vf| > 0.5) is the foot brake: brakeForce * |throttle|,
 *               split brakeBias front; no throttle: engineBrake on the driven wheels and rollRes * N on all
 *       hand    inp.hand locks the REAR wheels: they slide at handMu instead of muLong / muLat (this is the drift)
 *       side    the force that would cancel the wheel's sideways velocity in this sub-step with mass / wheels behind it
 *       both are scaled together so that |F| <= mu * N (friction circle).
 *  5. drag -0.6 * cdA * |v| * v; gravity; upright assist (a torque about the forward axis once roll exceeds
 *     upright.rollLimit); motorcycles add the lean controller: target lean = datan(vf^2 * curvature / g) limited to
 *     lean.max, torque = kp * error - kd * roll rate; leaning past lean.fall sets StepOut.thrown.
 *  6. integrateBody(h).
 *  7. collideBodyWorld + resolveContacts with CONFIG.physics.restitution / friction, then sweepGuard.
 * After the sub-steps: wheel spins w0..w3 follow the ground speed (0 when locked); `still` counts ticks below
 * physics.sleepSpeed (linear and angular) with no throttle and resets otherwise; `flip` counts ticks with the up axis
 * below 0.2 and, at upright.selfRightSeconds, the body is put back on its wheels in place with zero velocity.
 *
 * INVARIANTS (each is a Build 3 unit test):
 *  - reads only its arguments and CONFIG; equal inputs give bit-identical state (compare packChassis) on the SAME
 *    engine build. Everything in this folder is exact on every engine, but World's v1 queries (collideCircle, edge,
 *    raycast: Math.hypot, and Math.cos / Math.sin for parked-car axes) are only "implementation-approximated", so
 *    V8 against JavaScriptCore or SpiderMonkey may differ in the last bit near a wall. Server and desktop client are
 *    both V8; another engine sees a sub-millimetre correction per snapshot, which the error blend absorbs;
 *  - finite state for any finite input (fuzz 10 000 random ticks);
 *  - dropped from 1 m it comes to rest within 3 s, then drifts less than 1 mm per second and `still` grows;
 *  - full throttle on flat ground converges to topSpeed within 2 %; throttle 0 never raises kinetic energy on flat ground;
 *  - one call costs at most CONFIG.physics.predictBudgetUs on the bench machine.
 */
import { clamp } from '../math';
import type { ChassisTuning } from '../config';
import type { VehicleKind } from '../protocol';
import type { InputCmd } from '../sim';
import { type Body, type BodyDef, BODY_N, packBody, unpackBody } from './body';
import type { PhysEnv, StepOut } from './contact';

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
  cy: number;                        // box centre above the centre of mass (hy - comY): add it to a box-centre offset from ChassisTuning to get a body-frame y
  wheels: WheelDef[];
}
/** Body pose and velocity plus what the drivetrain remembers. Flat numbers: copying is field by field. */
export interface ChassisState extends Body {
  steer: number;                     // current steer angle of the front wheels, rad, + = left
  w0: number; w1: number; w2: number; w3: number; // wheel spin, rad/s (visual; also 0 while locked). Two-wheelers use w0, w1
  still: number;                     // ticks spent below the sleep speed
  flip: number;                      // ticks spent on the roof or a side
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

/**
 * The constant description of a vehicle kind ('taxi' | 'car' | 'moto'), built once from CONFIG.vehicles[kind] and
 * cached: box inertia from `half` and `mass` (boxInertia), cy = half[1] - comY, wheels at x = +-track / 2 and
 * z = -+wheelBase / 2 (front is -z) with the attachment point `susp.rest` above the hub's rest height, so that the
 * unloaded wheel just touches the ground when the box bottom is wheelR + rest - half-travel above it.
 */
export function chassisDef(kind: VehicleKind): ChassisDef {
  void kind;
  throw new Error('not implemented: chassisDef');
}
/** A vehicle at rest on its wheels at (x, z) facing `yaw`, engine off: py is the static ride height above World.surfaceHeight. */
export function makeChassis(d: ChassisDef, x: number, z: number, yaw: number, env: PhysEnv): ChassisState {
  void d; void x; void z; void yaw; void env;
  throw new Error('not implemented: makeChassis');
}
/** Advances one tick. See the algorithm and invariants at the top of this file. `out` is reset and filled when given. */
export function stepChassis(s: ChassisState, d: ChassisDef, inp: DriveInput, env: PhysEnv, out?: StepOut): void {
  void s; void d; void inp; void env; void out;
  throw new Error('not implemented: stepChassis');
}
/**
 * World position of seat `seat` (riders are drawn, lit and hit there; the server writes it to Player.x / y / z of an
 * occupant every tick). Seat offsets come from ChassisTuning.seats (box-centre frame) converted to the centre-of-mass
 * frame by chassisDef. Writes x, y, z into `out`.
 */
export function seatPosition(s: Body, d: ChassisDef, seat: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  void s; void d; void seat; void out;
  throw new Error('not implemented: seatPosition');
}
/** Numbers per wheel written by wheelTelemetry: hardpoint x y z, contact x y z (world), compression 0..1 of the travel, contact 0 / 1, slip x y z (m/s, world), load (N). The layout client/src/vehicles/VehicleDebug.ts draws. */
export const WHEEL_STRIDE = 12;
/**
 * Debug read-out of the wheels for a state, WITHOUT stepping it: runs steps 2-4 of one sub-step (the same ray, spring
 * and tyre code stepChassis uses, on the same inputs) and writes WHEEL_STRIDE numbers per wheel into `out`, in wheel
 * order. Pure; the client calls it for its predicted vehicle and for interpolated remote ones, so the overlay shows
 * the numbers the simulation computes and nothing re-implements the suspension outside this file. Returns the
 * number of wheels written.
 */
export function wheelTelemetry(s: ChassisState, d: ChassisDef, inp: DriveInput, env: PhysEnv, out: Float32Array): number {
  void s; void d; void inp; void env; void out;
  throw new Error('not implemented: wheelTelemetry');
}
