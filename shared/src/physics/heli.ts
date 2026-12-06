/**
 * Helicopter: one rigid body with six degrees of freedom, a rotor that spools, and rate-command controls. CONTRACT for
 * Build 4: the state and wire layout (packHeli) and heliInput are live and tested; the rest throws until Build 4.
 * Stepping rules are those of chassis.ts: once per command of the PILOT (seat 0) through the `move` hook, the core
 * synthetic step when the pilot's queue is empty, once per tick in `tick` when nobody is in seat 0.
 * NO PILOT, NO POWER: the heli system sets state.engine = false the moment seat 0 is empty (pilot killed, ejected or
 * removed), whoever is in the gunner seat: the rotor spools down over spoolDown seconds, lift fades and it comes down
 * and crashes or lands. A zero HeliInput means "hold hover", so an unpiloted helicopter with the engine on would hang
 * in the air for ever. A helicopter may fall asleep (VF.asleep) only while VF.grounded with the rotor below liftRotor.
 *
 * Controls (HeliInput): the collective is RELATIVE to hover (0 holds altitude at full rotor speed), the cyclic and the
 * pedals command body RATES, not torques, so the aircraft stops rotating when the stick is centred. Keyboard and
 * gamepad feed mx / my / throttle / steer directly; the client turns mouse motion into mx / my that return to centre
 * at CONFIG.heli.mouseReturn. The server never sees which device was used.
 *
 * stepHeli: one call = one tick = CONFIG.physics.heliSubsteps sub-steps of h = DT / heliSubsteps. Per sub-step:
 *  1. rotor += h / spoolUp while the engine is on, -= h / spoolDown while off, kept in 0..1.
 *  2. collective: target = hoverCollective + c * (c > 0 ? 1 - hoverCollective : hoverCollective) for c = inp.collective;
 *     state.col approaches it with time constant rateTime.
 *  3. thrust along the body's up axis = mass * g * thrustG * col * lift * (1 + groundEffect * max(0, 1 - alt / rotorR))
 *     * fade, where lift is 0 below rotor = liftRotor and rises linearly to 1 at rotor = 1, alt is the height of the
 *     skids above World.groundBelow, and fade drops thrust to the hover value between the two `ceiling` altitudes.
 *  4. rates: wanted body rates = (pitchRate * inp.pitch, yawRate * inp.yaw + bankYaw * bank, rollRate * inp.roll);
 *     torque = inertia * (wanted - actual) / rateTime per body axis. With inp.assist and the cyclic centred the wanted
 *     pitch / roll rates come from a PD controller (assistP on the tilt, assistD on the rate) that levels the body and
 *     tilts it slightly against its horizontal velocity, so releasing the stick brings it to a hover.
 *  5. tail fin: yaw torque = -finYaw * sideways airspeed (it weathervanes into the direction of flight).
 *  6. drag: dragLin per body axis (right, up, forward) on the velocity, dragAng on the rates; gravity; integrateBody(h).
 *  7. skids: four points, spring skidK / damper skidC against World.groundBelow (roofs can be landed on), friction
 *     skidFriction. Body box through collideBodyWorld + resolveContacts. Four points on the rotor circle are tested
 *     the same way: any contact there, or a skid touching down faster than landing.maxVSpeed or tilted more than
 *     landing.maxTilt, sets StepOut.crashed with hitSpeed = the closing speed.
 *
 * INVARIANTS (Build 4 unit tests): bit-identical for equal inputs; finite for any finite input; with assist on and
 * no input from any attitude up to 0.5 rad it settles to |v| < 0.5 m/s within 6 s; hands-off at hover collective it
 * neither climbs nor sinks more than 0.2 m/s; full collective cannot exceed ceiling[1]; rotor at rest gives no lift;
 * one call costs at most CONFIG.physics.predictBudgetUs.
 */
import { clamp } from '../math';
import type { InputCmd } from '../sim';
import { type Body, type BodyDef, BODY_N, packBody, unpackBody } from './body';
import type { PhysEnv, StepOut } from './contact';

/** Constant description, derived once from CONFIG.heli. */
export interface HeliDef extends BodyDef {
  hx: number; hy: number; hz: number;   // half extents of the fuselage box
  cy: number;                           // box centre above the centre of mass
  rotorR: number; rotorY: number;       // rotor radius; rotor plane above the box centre, m
  skids: number[][];                    // four [x, y, z] contact points in the body frame
}
export interface HeliState extends Body {
  rotor: number;                        // rotor speed 0..1
  col: number;                          // smoothed collective 0..1
  engine: boolean;
}
/** Per-tick controls. */
export interface HeliInput {
  collective: number;                   // -1..1 relative to hover: + climbs
  pitch: number;                        // -1..1: + pushes the nose DOWN (stick forward = fly forward)
  roll: number;                         // -1..1: + banks right
  yaw: number;                          // -1..1: + turns right (as InputCmd.steer)
  assist: boolean;                      // hover assist (VF.assist, toggled with `act hover`)
}
/** Numbers written by packHeli: the Body (BODY_N), then rotor, col, engine (0 / 1). */
export const HELI_N = BODY_N + 3;

/** Controls from a pilot's input command: stick = cyclic, throttle = collective, steer = pedals. */
export function heliInput(inp: InputCmd, assist: boolean, out: HeliInput): HeliInput {
  out.collective = clamp(inp.throttle, -1, 1); out.pitch = clamp(inp.my, -1, 1); out.roll = clamp(inp.mx, -1, 1); out.yaw = clamp(inp.steer, -1, 1);
  out.assist = assist; return out;
}
/** Exact helicopter state for MeSnap.vs. Returns the next free index. */
export function packHeli(s: HeliState, out: number[], at = 0): number {
  let i = packBody(s, out, at); out[i++] = s.rotor; out[i++] = s.col; out[i++] = s.engine ? 1 : 0; return i;
}
export function unpackHeli(s: HeliState, a: readonly number[], at = 0): number {
  let i = unpackBody(s, a, at); s.rotor = a[i++]; s.col = a[i++]; s.engine = a[i++] === 1; return i;
}

/** The constant description, built once from CONFIG.heli and cached. */
export function heliDef(): HeliDef {
  throw new Error('not implemented: heliDef');
}
/** A helicopter standing on its skids at (x, z) on whatever is below `y` (ground or roof), rotor stopped, engine off. */
export function makeHeli(d: HeliDef, x: number, y: number, z: number, yaw: number, env: PhysEnv): HeliState {
  void d; void x; void y; void z; void yaw; void env;
  throw new Error('not implemented: makeHeli');
}
/** Advances one tick. See the algorithm and invariants at the top of this file. `out` is reset and filled when given. */
export function stepHeli(s: HeliState, d: HeliDef, inp: HeliInput, env: PhysEnv, out?: StepOut): void {
  void s; void d; void inp; void env; void out;
  throw new Error('not implemented: stepHeli');
}
/**
 * Gunner turret. Takes the gunner's look direction (yaw, pitch as in InputCmd), limits it to CONFIG.heli.turret
 * yawLimit / pitchMin / pitchMax RELATIVE to the fuselage, and writes the muzzle position (o) and the unit firing
 * direction (d) in the world. Server and client call it with the same state, so tracers start where shots do.
 * Returns false when the wanted direction was outside the limits (the HUD shows the reticle as blocked).
 */
export function turretAim(s: Body, d: HeliDef, yaw: number, pitch: number, out: { ox: number; oy: number; oz: number; dx: number; dy: number; dz: number }): boolean {
  void s; void d; void yaw; void pitch; void out;
  throw new Error('not implemented: turretAim');
}
