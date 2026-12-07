/**
 * Helicopter: one rigid body with six degrees of freedom, a rotor that spools, and rate-command controls (Build 4).
 * Nothing here is called by the running game until CONFIG.features.heli.
 * Stepping rules are those of chassis.ts: once per command of the PILOT (seat 0) through the `move` hook, the core
 * synthetic step when the pilot's queue is empty, once per tick in `tick` when nobody is in seat 0.
 * NO PILOT, NO POWER: the heli system sets state.engine = false the moment seat 0 is empty (pilot killed, ejected or
 * removed), whoever is in the gunner seat: the rotor spools down, lift fades and it comes down and crashes or lands.
 * A zero HeliInput means "hold hover", so an unpiloted helicopter with the engine on would hang in the air for ever.
 * SLEEP: the heli system counts ticks in which heliAtRest is true (on its skids, rotor below liftRotor, slower than
 * physics.sleepSpeed) and sets VF.asleep after physics.sleepTicks of them; VF.grounded is heliGrounded. The state has
 * no counter of its own (its wire layout, HELI_N, is fixed).
 *
 * Controls (HeliInput): the cyclic and the pedals command body RATES, not torques, so the aircraft stops rotating when
 * the stick is centred; the collective is RELATIVE to hover (0 holds it). Keyboard and gamepad feed mx / my /
 * throttle / steer directly; the client turns mouse motion into mx / my that return to centre at
 * CONFIG.heli.mouseReturn. The server never sees which device was used.
 * HOVER ASSIST (inp.assist) changes what the sticks mean, so that a beginner can fly and an expert can switch it off:
 *  - cyclic: ATTITUDE command. Stick deflection is a wanted tilt (full stick = assist.tilt, about 34 degrees) instead of
 *    a rate; a centred axis wants the tilt that bleeds off the drift along that axis (assist.v per m/s, against the
 *    horizontal velocity in the heading frame). Each axis on its own: holding forward while the roll axis is centred
 *    still cancels sideways drift. A deflected axis is the pilot's alone, so the assist never fights an input.
 *  - collective: CLIMB-RATE command. 0 holds the climb rate at zero (feed-forward of the hover collective corrected for
 *    tilt and ground effect, plus assist.vz per m/s of error), full up climbs at assist.climb, full down sinks at
 *    assist.sink (below landing.maxVSpeed: holding it down all the way to the ground is a safe landing).
 *  - pedals: unchanged (rate).
 * Without assist the cyclic is the rate command and the collective is raw: hov + c * (c > 0 ? 1 - hov : hov).
 *
 * stepHeli: one call = one tick = CONFIG.physics.heliSubsteps sub-steps of h = DT / heliSubsteps. Per sub-step:
 *  1. rotor += h / spoolUp while the engine is on. Off: += h * (autoGain * (1 - col) * (the speed of the air coming
 *     up through the disc) - 1 / spoolDown): a falling helicopter with the collective down keeps its rotor turning
 *     (autorotation) and can spend it on a flare (raising the collective stops the gain). Kept in 0..1.
 *     lift = 0 at rotor <= liftRotor, else rotor^2 (thrust of a disc goes with the square of its speed).
 *  2. skids: four points (CONFIG.heli.skid), each asked World.groundBelow from skidProbe above it (roofs, parked cars
 *     and surface features can be landed on). In contact when the ground is above the point. `grounded` = any.
 *  3. collective: on the skids with c <= 0 the target is 0 (it sits; only an UP input lifts it off, so a hover input
 *     never makes it float off the ground in ground effect). Otherwise the assist or raw rule above. state.col moves
 *     towards the target with time constant rateTime.
 *  4. thrust along the body's up axis = mass * g * thrustG * col * lift * ge, ge = 1 + groundEffect * max(0, 1 - alt /
 *     rotorR), alt = height of the lowest skid above what is below it. Altitude feel: above ceiling[0] (height above
 *     y = 0, not above a roof) the thrust is capped at hover + (max - hover) * f, f falling linearly from 1 at
 *     ceiling[0] to 0 at ceiling[1] and below 0 beyond it (never below zero thrust): full collective climbs ever more
 *     slowly towards ceiling[1] and cannot pass it; dropped from above it, it sinks back.
 *  5. rates: wanted body rates (x = nose up, y = left, z = right side up) from the cyclic and the pedals; in forward
 *     flight (forward airspeed vF > 0, upright) the pedals' turn rate gets bankYaw * g * tan(bank) * vF /
 *     max(vF, coordSpeed)^2 added: the coordinated turn rate g tan(bank) / v, faded out below coordSpeed. Control torque per body
 *     axis = a * inertia * ((wanted - actual) / rateTime + dragAng * wanted), a = lift * clamp(col / hov, authMin, 1)
 *     (the disc steers the fuselage only while it carries load: a rotor at rest steers nothing, a collective pushed
 *     down on the skids little); the dragAng * wanted term cancels the damping below, so full stick gives the rate in
 *     the config. Damping -inertia * dragAng * rate always.
 *  6. tail fin: yaw torque = -iy * finYaw * (velocity along the body's right axis): the nose swings into the airflow.
 *  7. drag in the HEADING frame (the body's right axis flattened onto the ground, so a nose-down cruise does not
 *     feel up-axis drag): -mass * dragLin[0] * sideways speed, -mass * dragLin[2] * forward speed, -mass *
 *     dragLin[1] * vertical speed.
 *  8. skid forces at the points in contact: vertical spring skidK * depth + damper skidC * closing speed (never
 *     pulling), and friction against the skid's horizontal sliding, at most skidFriction * load and at most half of
 *     what stops the point in this sub-step for its share of the mass. A skid closing faster than landing.maxVSpeed,
 *     or touching while the up axis is tilted more than landing.maxTilt, sets StepOut.crashed (hitSpeed = the closing
 *     speed). Gravity; integrateBody(h) (through BODY_F).
 *  9. the fuselage box through collideBodyWorld + resolveContacts (restitution and friction of CONFIG.physics: walls,
 *     roofs, trees, parked cars, env.others, env.actors), then sweepGuard. Then the rotor disc, tested as a flat box
 *     of the same area (a square, half side 0.886 rotorR, rotorThick thick, centred rotorY above the centre of mass, turning
 *     with the body: a wall is found between 0.6 m late and 1.3 m early against the true circle): any contact while
 *     rotor > strikeRotor is a rotor strike, StepOut.crashed with hitSpeed = the closing speed there, except one with
 *     the world edge (an invisible wall: the fuselage stops at it, the blades do not break on it). The disc is not
 *     solid; the fuselage is.
 * ALLOCATION: numbers go through module Float64Arrays (V8 boxes doubles passed to calls it does not inline, see
 * body.ts). Retained heap growth is zero. Short-lived garbage comes from World.groundBelow (its ray hit; asked only for
 * skids over something, see skidPass), World.gather and the contact code's World queries.
 *
 * INVARIANTS (shared/test/heli.test.ts, tools/physics/heli-course.ts): bit-identical for equal inputs, also after
 * packHeli / unpackHeli; finite for any finite input; with assist on and no input from any attitude up to 0.5 rad it
 * settles to |v| < 0.5 m/s within 6 s; hands-off at hover collective (assist off, level, out of ground effect) it
 * neither climbs nor sinks more than 0.2 m/s; full collective cannot climb above ceiling[1]; rotor at rest gives no
 * lift; one call costs at most CONFIG.physics.predictBudgetUs.
 */
import { CONFIG } from '../config';
import { clamp } from '../math';
import type { World, Nearby } from '../world';
import type { InputCmd } from '../sim';
import { type Body, type BodyDef, BODY_N, BODY_F, boxInertia, integrateBodyF, newBody, packBody, unpackBody } from './body';
import { type PhysEnv, type StepOut, type Contact, BOX, SWEEP, bodyAxes, collideBodyWorldB, resolveContacts, sweepGuardF } from './contact';
import { dsin, dcos, datan2 } from './dmath';

/** Constant description, derived once from CONFIG.heli. Every offset is in the CENTRE-OF-MASS frame (see ChassisTuning in config.ts). */
export interface HeliDef extends BodyDef {
  hx: number; hy: number; hz: number;   // half extents of the fuselage box
  cy: number;                           // box centre above the centre of mass (half[1] - comY)
  rotorR: number; rotorY: number;       // rotor radius; rotor plane above the centre of mass, m
  skids: number[][];                    // four [x, y, z] contact points: front left, front right, rear left, rear right
  hov: number;                          // collective that hovers level, out of ground effect, at full rotor speed (1 / thrustG)
  tiltSin: number;                      // sine of assist.tilt
  landCos: number;                      // cosine of landing.maxTilt: a skid touching with the up axis's y below this is a crash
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

/** The constant description built from CONFIG.heli. Not cached: for tests and tools that try other numbers. */
export function buildHeliDef(): HeliDef {
  const H = CONFIG.heli, [hx, hy, hz] = H.half, cy = hy - H.comY, [sx, drop, sz] = H.skid, y = -H.comY - drop;
  const d: HeliDef = { mass: 0, ix: 0, iy: 0, iz: 0, hx, hy, hz, cy, rotorR: H.rotorR, rotorY: H.rotorY + cy,
    skids: [[-sx, y, -sz], [sx, y, -sz], [-sx, y, sz], [sx, y, sz]], hov: 1 / H.thrustG, tiltSin: dsin(H.assist.tilt), landCos: dcos(H.landing.maxTilt) };
  return boxInertia(H.mass, hx, hy, hz, d) as HeliDef;
}
let DEF: HeliDef | null = null;
/** The constant description, built once from CONFIG.heli and cached. */
export function heliDef(): HeliDef { return DEF ?? (DEF = buildHeliDef()); }

/** A helicopter standing on its skids at (x, z) on whatever is below `y` under them (ground or roof: the highest of the four), rotor stopped, engine off. */
export function makeHeli(d: HeliDef, x: number, y: number, z: number, yaw: number, env: PhysEnv): HeliState {
  const s: HeliState = { ...newBody(x, 0, z, yaw), rotor: 0, col: 0, engine: false }; bodyAxes(s, M);
  let g = -Infinity;
  for (const k of d.skids) g = Math.max(g, env.world.groundBelow(x + M[0] * k[0] + M[6] * k[2], y, z + M[2] * k[0] + M[8] * k[2], env.destroyed));
  s.py = g - d.skids[0][1] - (d.mass * CONFIG.physics.gravity) / (4 * CONFIG.heli.skidK);   // resting on the springs
  return s;
}

/** World position of seat `seat` (CONFIG.heli.seats, box-centre offsets): where an occupant is drawn, lit and hit. Writes x, y, z into `out`. */
export function heliSeatPosition(s: Body, d: HeliDef, seat: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  const q = CONFIG.heli.seats[seat], x = q[1], y = q[2] + d.cy, z = q[3]; bodyAxes(s, MS);
  out.x = s.px + MS[0] * x + MS[3] * y + MS[6] * z; out.y = s.py + MS[1] * x + MS[4] * y + MS[7] * z; out.z = s.pz + MS[2] * x + MS[5] * y + MS[8] * z;
  return out;
}

// ---- scratch (single thread: not re-entrant) ------------------------------------------------------------------------
const DT = 1 / CONFIG.tickRate;
const M = new Float64Array(9), MS = new Float64Array(9);   // body axes in the world (rows: right, up, back): of the step in progress, and of the small helpers
const MAXC = 32;                                           // fuselage contacts resolved per sub-step
const contacts: Contact[] = [], rotorHits: Contact[] = [];
const SK = new Float64Array(16);                           // per skid: world point x y z, then depth below what is under it (> 0 = in contact)
const SQ2PI = 0.886226925452758;                           // half side of the square with the area of the unit circle: sqrt(pi) / 2

const near: Nearby = { b: [], c: [], t: [] };
let nearWorld: World | null = null; const NR = new Float64Array(4);   // the rectangle the kept candidates cover: x0, z0, x1, z1
const NEAR_PAD = 24;                                                    // m the candidate rectangle is grown by, so a flying helicopter gathers once every few hundred ms
/**
 * Fills SK for the body's current pose and returns how many skids touch. What is under a skid is World.groundBelow,
 * asked from skidProbe above it. That call allocates its ray hit, so it is made only for a skid inside the bounding
 * box of a building, a parked car or a tree trunk gathered around the helicopter; anywhere else nothing but the
 * surface can be under it and the answer is the one groundBelow gives there (surfaceHeight, or 0 below it).
 */
function skidPass(s: Body, d: HeliDef, env: PhysEnv): number {
  const probe = CONFIG.heli.skidProbe, w = env.world, reach = d.hz + 1; let n = 0;
  if (w !== nearWorld || s.px - reach < NR[0] || s.pz - reach < NR[1] || s.px + reach > NR[2] || s.pz + reach > NR[3]) {
    nearWorld = w; NR[0] = s.px - reach - NEAR_PAD; NR[1] = s.pz - reach - NEAR_PAD; NR[2] = s.px + reach + NEAR_PAD; NR[3] = s.pz + reach + NEAR_PAD;
    w.gather(NR[0], NR[1], NR[2], NR[3], near);
  }
  for (let i = 0; i < 4; i++) {
    const k = d.skids[i], o = i * 4;
    const x = s.px + M[0] * k[0] + M[3] * k[1] + M[6] * k[2], y = s.py + M[1] * k[0] + M[4] * k[1] + M[7] * k[2], z = s.pz + M[2] * k[0] + M[5] * k[1] + M[8] * k[2], yq = y + probe;
    let over = false;
    for (let j = 0; j < near.b.length && !over; j++) { const b = w.buildings[near.b[j]]; over = x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ; }
    for (let j = 0; j < near.c.length && !over; j++) { const c = w.cars[near.c[j]], dx = x - c.x, dz = z - c.z; over = dx * dx + dz * dz <= c.hu * c.hu + c.hv * c.hv; }
    for (let j = 0; j < near.t.length && !over; j++) { const t = w.trees[near.t[j]], dx = x - t.x, dz = z - t.z; over = dx * dx + dz * dz <= 0.1; }   // trunk radius 0.3 m (world.ts)
    let g: number;
    if (over) g = w.groundBelow(x, yq, z, env.destroyed); else { g = w.surfaceHeight(x, z); if (g > yq) g = 0; }
    const depth = g - y;
    SK[o] = x; SK[o + 1] = y; SK[o + 2] = z; SK[o + 3] = depth; if (depth > 0) n++;
  }
  return n;
}

/** Advances one tick. See the algorithm and invariants at the top of this file. `out` is reset and filled when given. */
export function stepHeli(s: HeliState, d: HeliDef, inp: HeliInput, env: PhysEnv, out?: StepOut): void {
  const P = CONFIG.physics, H = CONFIG.heli, A = H.assist, n = P.heliSubsteps, h = DT / n, m = d.mass, g = P.gravity, W = m * g;
  const c = clamp(inp.collective, -1, 1), cp = clamp(inp.pitch, -1, 1), cr = clamp(inp.roll, -1, 1), cyw = clamp(inp.yaw, -1, 1);
  if (out) { out.hitSpeed = 0; out.hx = 0; out.hy = 0; out.hz = 0; out.hitKind = 'ground'; out.hitId = -1; out.flipped = false; out.thrown = false; out.crashed = false; }
  const k1 = h / H.rateTime;
  for (let step = 0; step < n; step++) {
    bodyAxes(s, M);
    const vr = s.vx * M[0] + s.vy * M[1] + s.vz * M[2], vu = s.vx * M[3] + s.vy * M[4] + s.vz * M[5];
    // heading frame from the right axis (it stays near level whatever the pitch): right = (ix, 0, iz), forward = (iz, 0, -ix)
    const rl = Math.sqrt(M[0] * M[0] + M[2] * M[2]), ix = rl > 1e-6 ? M[0] / rl : 1, iz = rl > 1e-6 ? M[2] / rl : 0;
    // 1. rotor
    if (s.engine) s.rotor = Math.min(1, s.rotor + h / H.spoolUp);
    else s.rotor = clamp(s.rotor + h * (H.autoGain * (1 - s.col) * Math.max(0, -vu) - 1 / H.spoolDown), 0, 1);
    const lift = s.rotor <= H.liftRotor ? 0 : s.rotor * s.rotor;
    // 2. skids
    const touching = skidPass(s, d, env);
    let alt = Infinity; for (let i = 0; i < 4; i++) alt = Math.min(alt, -SK[i * 4 + 3]);
    const ge = 1 + H.groundEffect * Math.max(0, 1 - Math.max(0, alt) / d.rotorR);
    // 3. collective
    let target: number;
    if (touching > 0 && c <= 0) target = 0;
    else if (inp.assist) { const vw = c > 0 ? c * A.climb : c * A.sink; target = (d.hov * (1 + (H.dragLin[1] * vw) / g)) / (ge * Math.max(M[4], 0.5)) + A.vz * (vw - s.vy); }
    else target = d.hov + c * (c > 0 ? 1 - d.hov : d.hov);
    s.col += (clamp(target, 0, 1) - s.col) * k1;
    // 4. thrust, capped above the ceiling
    let T = W * H.thrustG * s.col * lift * ge;
    const f = (H.ceiling[1] - s.py) / (H.ceiling[1] - H.ceiling[0]);
    if (f < 1) { const cap = W + (W * H.thrustG * lift * ge - W) * f; if (T > cap) T = cap > 0 ? cap : 0; }
    // 7. drag in the heading frame
    const vF = s.vx * iz - s.vz * ix, vR = s.vx * ix + s.vz * iz, kr = m * H.dragLin[0] * vR, kf = m * H.dragLin[2] * vF;
    let fx = T * M[3] - kr * ix - kf * iz, fy = T * M[4] - m * H.dragLin[1] * s.vy - W, fz = T * M[5] - kr * iz + kf * ix;
    // 5. rates (body frame: x nose up, y left, z right side up)
    const wr = s.wx * M[0] + s.wy * M[1] + s.wz * M[2], wu = s.wx * M[3] + s.wy * M[4] + s.wz * M[5], wb = s.wx * M[6] + s.wy * M[7] + s.wz * M[8];
    let wantX: number, wantZ: number;
    if (inp.assist) {
      const ts = d.tiltSin;
      const tp = cp !== 0 ? -cp * ts : clamp(A.v * vF, -ts, ts), tr = cr !== 0 ? -cr * ts : clamp(A.v * vR, -ts, ts);
      wantX = H.assistP * (tp + M[7]) - H.assistD * wr;   // nose-up sine is the forward axis's y = -M[7]
      wantZ = H.assistP * (tr - M[1]) - H.assistD * wb;   // right-side-up sine is the right axis's y = M[1]
    } else { wantX = -H.pitchRate * cp; wantZ = -H.rollRate * cr; }
    // turn coordination: g tan(bank) / v (right side down turns right), times vF / coordSpeed below coordSpeed so a bank in the hover only slides
    const vc = vF > H.coordSpeed ? vF : H.coordSpeed, coord = vF > 0 && M[4] > 0.1 ? (H.bankYaw * g * (M[1] / M[4]) * vF) / (vc * vc) : 0;
    const wantY = -H.yawRate * cyw + coord;
    const a = lift * clamp(s.col / d.hov, H.authMin, 1), da = H.dragAng, it = 1 / H.rateTime;
    const tx = a * d.ix * ((wantX - wr) * it + da * wantX) - d.ix * da * wr;
    const ty = a * d.iy * ((wantY - wu) * it + da * wantY) - d.iy * da * wu - d.iy * H.finYaw * vr;   // 6. the fin
    const tz = a * d.iz * ((wantZ - wb) * it + da * wantZ) - d.iz * da * wb;
    let qx = tx * M[0] + ty * M[3] + tz * M[6], qy = tx * M[1] + ty * M[4] + tz * M[7], qz = tx * M[2] + ty * M[5] + tz * M[8];
    // 8. skids
    if (touching > 0) {
      const mu = H.skidFriction, share = (0.5 * m) / (touching * h);
      for (let i = 0; i < 4; i++) {
        const o = i * 4, depth = SK[o + 3]; if (depth <= 0) continue;
        const rx = SK[o] - s.px, ry = SK[o + 1] - s.py, rz = SK[o + 2] - s.pz;
        const ux = s.vx + s.wy * rz - s.wz * ry, uy = s.vy + s.wz * rx - s.wx * rz, uz = s.vz + s.wx * ry - s.wy * rx;
        if (out && (-uy > H.landing.maxVSpeed || M[4] < d.landCos)) {
          out.crashed = true; if (-uy > out.hitSpeed) { out.hitSpeed = -uy > 0 ? -uy : 0; out.hx = SK[o]; out.hy = SK[o + 1]; out.hz = SK[o + 2]; out.hitKind = 'ground'; out.hitId = -1; }
        }
        let N = H.skidK * depth - H.skidC * uy; if (N < 0) N = 0;
        const ut = Math.sqrt(ux * ux + uz * uz); let ex = 0, ez = 0;
        if (ut > 1e-9) { const F = Math.min(mu * N, share * ut) / ut; ex = -ux * F; ez = -uz * F; }
        fx += ex; fy += N; fz += ez;
        qx += ry * ez - rz * N; qy += rz * ex - rx * ez; qz += rx * N - ry * ex;
      }
    }
    SWEEP[0] = s.px; SWEEP[1] = s.py; SWEEP[2] = s.pz; SWEEP[3] = d.hx;
    const B = BODY_F; B[0] = fx; B[1] = fy; B[2] = fz; B[3] = qx; B[4] = qy; B[5] = qz; B[6] = h;
    integrateBodyF(s, d);
    // 9. fuselage, then the rotor disc
    BOX[0] = d.hx; BOX[1] = d.hy; BOX[2] = d.hz; BOX[3] = d.cy; const nc = collideBodyWorldB(s, env, contacts, MAXC);
    if (nc > 0) resolveContacts(s, d, contacts, nc, P.restitution, P.friction, out);
    sweepGuardF(s, env);
    if (out && s.rotor > H.strikeRotor) {
      const half = d.rotorR * SQ2PI; BOX[0] = half; BOX[1] = H.rotorThick / 2; BOX[2] = half; BOX[3] = d.rotorY;
      const nr = collideBodyWorldB(s, env, rotorHits, MAXC); let hi = 0;
      while (hi < nr && rotorHits[hi].kind === 'edge') hi++;   // the world edge is an invisible wall, not something a blade can hit
      if (hi < nr) {
        const r = rotorHits[hi], rx = r.px - s.px, ry = r.py - s.py, rz = r.pz - s.pz;
        const vn = -((s.vx + s.wy * rz - s.wz * ry) * r.nx + (s.vy + s.wz * rx - s.wx * rz) * r.ny + (s.vz + s.wx * ry - s.wy * rx) * r.nz);
        out.crashed = true;
        if (!(out.hitSpeed > 0) || vn > out.hitSpeed) { out.hitSpeed = vn > 0 ? vn : 0; out.hx = r.px; out.hy = r.py; out.hz = r.pz; out.hitKind = r.kind; out.hitId = r.id; }
      }
    }
  }
}

/** At least one skid touches what is below it (VF.grounded). Pure; asks World.groundBelow four times. */
export function heliGrounded(s: Body, d: HeliDef, env: PhysEnv): boolean { bodyAxes(s, M); return skidPass(s, d, env) > 0; }
/** On its skids with the rotor below liftRotor and slower than physics.sleepSpeed (linear and angular): a tick that counts towards VF.asleep. */
export function heliAtRest(s: HeliState, d: HeliDef, env: PhysEnv): boolean {
  const sl = CONFIG.physics.sleepSpeed * CONFIG.physics.sleepSpeed;
  return s.rotor < CONFIG.heli.liftRotor && s.vx * s.vx + s.vy * s.vy + s.vz * s.vz < sl && s.wx * s.wx + s.wy * s.wy + s.wz * s.wz < sl && heliGrounded(s, d, env);
}

/**
 * Gunner turret. Takes the gunner's look direction (yaw, pitch as in InputCmd: yaw 0 looks down -z, + turns left;
 * pitch + looks up), expresses it in the fuselage frame, limits it there to CONFIG.heli.turret yawLimit (either side
 * of the nose) and pitchMin..pitchMax, and writes the muzzle position (o, turret x y z from the box centre) and the
 * unit firing direction (d) in the world. Server and client call it with the same state, so tracers start where shots
 * do. Depends on the body's pose only: the pilot's inputs never move the gun except by moving the aircraft.
 * Returns false when the wanted direction was outside the limits (the HUD shows the reticle as blocked); the gun then
 * points at the nearest limit in yaw and pitch, which moves continuously with the look direction everywhere except
 * where the nearest limit changes side: straight behind (the middle of the dead zone) and straight down (the yaw of a
 * vertical look has no value; pitchMin keeps the gun off it).
 */
export function turretAim(s: Body, d: HeliDef, yaw: number, pitch: number, out: { ox: number; oy: number; oz: number; dx: number; dy: number; dz: number }): boolean {
  const T = CONFIG.heli.turret; bodyAxes(s, MS);
  const cpt = dcos(pitch), wx = -dsin(yaw) * cpt, wy = dsin(pitch), wz = -dcos(yaw) * cpt;
  const bx = wx * MS[0] + wy * MS[1] + wz * MS[2], by = wx * MS[3] + wy * MS[4] + wz * MS[5], bz = wx * MS[6] + wy * MS[7] + wz * MS[8];
  const ry = datan2(-bx, -bz), rp = datan2(by, Math.sqrt(bx * bx + bz * bz));
  const cy = clamp(ry, -T.yawLimit, T.yawLimit), cpc = clamp(rp, T.pitchMin, T.pitchMax), ok = cy === ry && cpc === rp;
  const x = T.x, y = T.y + d.cy, z = T.z;
  out.ox = s.px + MS[0] * x + MS[3] * y + MS[6] * z; out.oy = s.py + MS[1] * x + MS[4] * y + MS[7] * z; out.oz = s.pz + MS[2] * x + MS[5] * y + MS[8] * z;
  if (ok) { out.dx = wx; out.dy = wy; out.dz = wz; return true; }
  const c2 = dcos(cpc), lx = -dsin(cy) * c2, ly = dsin(cpc), lz = -dcos(cy) * c2;
  out.dx = lx * MS[0] + ly * MS[3] + lz * MS[6]; out.dy = lx * MS[1] + ly * MS[4] + lz * MS[7]; out.dz = lx * MS[2] + ly * MS[5] + lz * MS[8];
  return false;
}
