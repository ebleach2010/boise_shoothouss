/**
 * Procedural animation for the clay figure: pure maths on the skeleton table, no three.js, no allocation per update.
 *
 * Two rules shape everything here.
 *
 * 1. One motion at every size. All lengths are in body heights, and all timing runs on "scaled seconds":
 *    dt / (h / refHeight)^(1 - speedExponent). The game's speed law is v = runSpeed * (h / refHeight)^speedExponent,
 *    so in heights per scaled second a full run is the same number (runSpeed / refHeight, about 2.7) at six inches
 *    and at 300 m. Stride length is a fixed number of heights, so cadence in real time falls as h^-(1 - exponent):
 *    a six-inch player scurries, a 300 m one takes a slow step every couple of seconds, and it is the same animation.
 *
 * 2. Feet do not slide. A planted foot is a point on the ground: every update it is carried backwards by exactly
 *    the distance the body moved (and turned), and the leg reaches for it with IK. The gait phase only decides WHEN
 *    a foot lifts and lands; it advances with distance travelled divided by stride length. A lifted foot eases, in
 *    the ground's frame, from where it left the floor to where the next stance has to begin, so it has no ground
 *    speed at lift-off or touch-down either.
 *
 * On top of that: the pelvis rides as high as the planted legs allow (that is where the bob of a walk comes from),
 * the torso leans into acceleration and turns on an under-damped spring (the wobble), the weapon is placed in an aim
 * frame and both hands are pulled onto it with two-bone IK, and actions / seats / a ragdoll pose blend over the top.
 */
import { CONFIG } from '@dr/shared';
import { N, J, BONES, Pose, makePose, fk, ik2, qeuler, qmul, qmulc, qrot, qcopy, qset, qslerp, qarc, qaxis, clampJoint, limitError, jointAngles, LENGTH } from './skeleton';
import { WeaponRig } from './weaponrig';
import { ACTION_INFO, ActionInfo, ActionOut, makeActionOut, resetActionOut, copyActionOut, mixActionOut } from './actions';
import { lowest } from './fullbody'; // (also registers the whole-body clips: roll, dive, knock-downs, get-ups)

export type SeatKind = 'driver' | 'passenger' | 'rider' | 'pilot' | 'gunner';
export interface AnimInput {
  /** real seconds since the last update */
  dt: number;
  /** body height in metres */
  h: number;
  /** how far the body moved since the last update, in metres along its own axes (x = to its right, z = backwards) */
  moveX: number; moveZ: number;
  /** how far it turned (radians, + = to its left) */
  turn: number;
  /** aim pitch, radians, + = up */
  pitch: number;
  cover: boolean;
  /** -1 = leaning out to its left, +1 = to its right, 0 = not peeking */
  peek: number;
  /** 0..1 crouched sneak; -1 = not told: work it out from the speed (moving slower than 0.62 of a run is a sneak) */
  sneak: number;
  weapon: WeaponRig;
  seat: SeatKind | null;
  /** -1..1, only used by the driver's hands */
  steer: number;
  /** 0..1: something is in front of the muzzle, pull the weapon in */
  block: number;
  // ---- seats only; all optional
  /** motorcycle rider: lean into the turn, -1..1 (+ = to the right) */
  lean?: number;
  /** gunner: where the mounted gun points relative to the seat, radians, + = to the left (pitch is `pitch`) */
  aimYaw?: number;
  /** pilot: cyclic stick -1..1 (x + = right, y + = forward) and collective lever 0..1 */
  stickX?: number; stickY?: number; collective?: number;
}

const RUN = CONFIG.player.runSpeed / CONFIG.player.refHeight; // heights per scaled second at a full run, the same at every size
/** Real seconds per scaled second for a body of height h. */
export const timeScale = (h: number) => Math.pow(Math.max(h, 1e-4) / CONFIG.player.refHeight, 1 - CONFIG.player.speedExponent);

const TAU = Math.PI * 2;
const HIP_X = 0.085, HIP_Y = -0.02, THIGH = LENGTH[J.thigh_l], SHIN = LENGTH[J.shin_l], ARM1 = LENGTH[J.upperarm_l], ARM2 = LENGTH[J.forearm_l];
/** the sole under the ball of the foot (the spot a foot is planted by) relative to the ankle, in the foot's frame */
export const BALL_Y = -0.06, BALL_Z = -0.085;
/**
 * The boot's sole as it is drawn (body.ts): a slab with rounded edges. SOLE_R is the rounding, TOE_Z / HEEL_Z the centres of its rounded
 * front and back edges, SOLE_X half the width between the corner centres, SOLE_Y their height, all in the foot's frame. A foot that lifts
 * its heel turns about the front edge, one that lifts its toes about the back edge: turned about the ball, a rigid boot's toe goes through the floor.
 */
export const SOLE_R = 0.01, TOE_Z = -0.13, HEEL_Z = 0.05, SOLE_X = 0.04, SOLE_Y = BALL_Y + SOLE_R;
/** palm centre below the wrist, along the hand */
export const PALM = 0.045;
const STAND = 0.408; // pelvis joint height when standing easy: a little under the rest pose so the knees are never locked
const LEG_REACH = (THIGH + SHIN) * 0.992;
const SINK = 0.07; // how far the pelvis will drop to keep an over-stretched leg's foot on its spot before the foot is lifted instead
const S45 = Math.SQRT1_2;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const sm = (a: number, b: number, x: number) => { const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a); return t * t * (3 - 2 * t); };
const frac = (x: number) => x - Math.floor(x);
const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
/** Exact step of a damped spring towards `target` (s[i] = value, s[i + 1] = velocity). Stable for any dt, so a slow frame cannot blow it up. */
function spring(s: Float64Array, i: number, target: number, w: number, z: number, dt: number) {
  const x0 = s[i] - target, v0 = s[i + 1];
  if (z < 1) {
    const wd = w * Math.sqrt(1 - z * z), e = Math.exp(-z * w * dt), c = Math.cos(wd * dt), sn = Math.sin(wd * dt), b = (v0 + z * w * x0) / wd;
    s[i] = target + e * (x0 * c + b * sn); s[i + 1] = e * ((b * wd - z * w * x0) * c - (x0 * wd + z * w * b) * sn);
  } else { const e = Math.exp(-w * dt), b = v0 + w * x0; s[i] = target + e * (x0 + b * dt); s[i + 1] = e * (v0 - w * b * dt); }
}
// spring slots (value, velocity pairs)
/** how far (radians) a leg joint may sit outside its limit before the safety clamp after the leg IK steps in */
const LEG_SLOP = 1e-3;
/** a planted foot is lifted, off schedule if need be, once its hip is this close to as far back as it goes */
const HIP_BACK = BONES[J.thigh_l].limit[0] + 0.15;
const S_LEAN = 0, S_ROLL = 2, S_REC = 4, S_CROUCH = 6, S_PITCH = 8, S_TURN = 10, S_HEAD = 12, S_GRIP = 14, S_SEAT = 16, S_PEEK = 18, S_BLOCK = 20, S_STOW = 22, S_YAWLAG = 24, S_FX = 26, S_FZ = 28, S_HX = 30, S_HZ = 32, S_BARE = 34, S_AIMYAW = 36, S_N = 38;

export class Animator {
  /** the finished pose, its model-space joints (3 per bone) and orientations (4 per bone) */
  readonly pose = makePose(); readonly wp = new Float64Array(N * 3); readonly wq = new Float64Array(N * 4);
  /** model-space frame of the held weapon (its origin and orientation), and whether it is in the hand at all */
  readonly weaponP = new Float64Array(3); readonly weaponQ = Float64Array.of(0, 0, 0, 1); weaponShown = true;
  /** footfalls during the last update: bit 0 = left foot, bit 1 = right foot */
  steps = 0;
  /** gait read-outs, for tests, the viewer and anything that wants to sync to the feet */
  phase = 0; stride = 0.2; duty = 0.68; speed01 = 0; crouch = 0; time = 0;
  /** body-space ball-of-foot targets (x, z), heading, swing progress (>= 1 = planted), lift */
  readonly footX = new Float64Array(2); readonly footZ = new Float64Array(2); readonly footYaw = new Float64Array(2); readonly swing = Float64Array.of(1, 1); readonly footY = new Float64Array(2);

  private from = new Float64Array(8); // lift-off point per foot: x, z, yaw, pitch
  private footPitch = new Float64Array(2); private left = Float64Array.of(0.5, 0.5); private over = new Uint8Array(2); // share of a cycle until each lifted foot is due down; planted leg about to run out
  private sp = new Float64Array(S_N);
  private vx = 0; private vz = 0; private ax = 0; private az = 0; private ux = 0; private uz = -1; private moving = false; private fresh = true; private pelvisY = STAND;
  private heading = 0; private exert = 0; private breath = 0; private slashT = 0; private slashKind = 0;
  /**
   * The action layer after cross-fading (chest space): what the hands hold and where, prop state (wrap, glow, flame).
   * `playing` is the action being evaluated right now and `playT` its progress (for a sequence such as drink_can:
   * the part the clock is in); `events` holds the names of the marks passed during the last update, `evN` of them.
   */
  readonly out: ActionOut = makeActionOut(); playing: ActionInfo | null = null; playT = 0; readonly events: string[] = ['', '', '', '', '', '', '', '']; evN = 0;
  /** false = the weapon has been knocked away: nothing in the hands, fists up, until armed again */
  armed = true;
  private info: ActionInfo | null = null; private actionT = 0; private actionFrom = -2; private actionOn = false; private marked: ActionInfo | null = null; private prevT = 0; private live = false; // live: it was being watched a frame ago
  private raw = makeActionOut(); private snap = makeActionOut(); private fade = 1; private fadeLen = 0.15;
  private rag: Pose | null = null; private ragW = 0; private ragPose = makePose();
  private ovL = new Float64Array(4); private ovR = new Float64Array(4); private palmY = 0; // hand override: model-space target for the palm + weight
  // scratch
  private a = new Float64Array(3); private b = new Float64Array(3); private c = new Float64Array(3); private ankle = new Float64Array(6); private hip = new Float64Array(6);
  private q0 = new Float64Array(4); private q1 = new Float64Array(4); private q2 = new Float64Array(8); private aim = new Float64Array(4); private hq = new Float64Array(4); private seatPose = makePose();

  constructor() { fk(this.pose, this.wp, this.wq); this.replant(0.095); }

  /** Forget all momentum and stand the feet under the hips (after a teleport, a respawn, leaving a vehicle). */
  reset() { // the cross-fade of the action layer goes too: a body that died lying down must not rise through the floor when it respawns on its feet
    this.fresh = true; this.live = false; this.marked = null; const sp = this.sp; for (let i = S_REC; i < S_CROUCH; i++) sp[i] = 0; for (let i = S_FX; i < S_BARE; i++) sp[i] = 0; this.pelvisY = STAND;
  }
  private replant(width: number) {
    for (let i = 0; i < 2; i++) { const side = i ? 1 : -1; this.footX[i] = side * width; this.footZ[i] = BALL_Z; this.footYaw[i] = -side * 0.13; this.swing[i] = 1; this.footY[i] = 0; this.footPitch[i] = 0; }
    this.vx = this.vz = this.ax = this.az = 0; this.moving = false; this.sp[S_LEAN + 1] = this.sp[S_ROLL + 1] = this.sp[S_TURN] = this.sp[S_TURN + 1] = 0; this.fresh = false;
  }

  /** Recoil: `amount` is the weapon's kick in radians (WEAPONS[..].recoil). A thrown weapon plays its throw instead. */
  kick(amount: number, thrown = false) {
    if (thrown) { this.slashT = 1; this.slashKind = 1; return; }
    this.sp[S_REC + 1] += Math.min(0.14, Math.max(0, amount) || 0) * 240; this.sp[S_LEAN + 1] -= Math.min(0.14, Math.max(0, amount) || 0) * 9; // the shoulder takes it too
  }
  slash() { this.slashT = 1; this.slashKind = 0; }
  /** Shove the upper body (a hit, a blast, a bump): x to the character's right, z backwards, in rough "radians of sway per second". */
  bump(x: number, z: number) { if (Number.isFinite(x) && Number.isFinite(z)) { this.sp[S_ROLL + 1] -= clamp(x, -8, 8); this.sp[S_LEAN + 1] -= clamp(z, -8, 8); } }
  /**
   * Play an action (see actions.ts) at progress t (0..1); null lets go of it. Unknown names are ignored (and let go of whatever was playing).
   * `from` is for a caller that owns the clock and knows where it was at the last update (-1 = it had not started; above t = a loop came
   * round): every mark in between is reported exactly once, however long the frame was. Left out, the animator works it out from what it saw.
   */
  setAction(name: string | null, t: number, from?: number) {
    const info = name ? ACTION_INFO[name] : undefined;
    if (info) { this.info = info; this.actionT = clamp(t, 0, 1) || 0; this.actionFrom = from !== undefined && from >= -1 ? Math.min(from, 1) : -2; this.actionOn = true; } else this.actionOn = false;
  }
  /** The name of the action being asked for right now, or null. */
  get action(): string | null { return this.actionOn && this.info ? this.info.name : null; }
  /**
   * A hit: an additive flinch on top of anything. (x, z) is the way the blow is travelling in the body's own axes
   * (x to its right, z backwards: a punch in the face is 0, +1), strength about 0.3 (a graze) to 3 (a car).
   * The trunk snaps away and springs back, the head whips after it a beat late, the knees give.
   */
  hit(x: number, z: number, strength = 1) {
    const l = Math.sqrt(x * x + z * z);
    const s = clamp(strength, 0, 3) || 0, k = Math.pow(s, 0.6) * 11, kh = k * (0.8 + 0.5 / (1 + 2 * s)); if (!(l > 1e-9) || !Number.isFinite(l)) return; // less than in proportion: a graze still has to show, and the head shows it most
    const sp = this.sp; sp[S_FX + 1] += (x / l) * k; sp[S_FZ + 1] += (z / l) * k; sp[S_HX + 1] += (x / l) * kh; sp[S_HZ + 1] += (z / l) * kh;
  }
  /** false: the weapon is gone from the hand at once (the game spawns the dropped one) and the figure stands empty-handed until armed again. */
  setArmed(on: boolean) { this.armed = on; }
  /** Let a physics solver drive the bones: local rotations + pelvis position (model space, heights). blend 1 = all ragdoll, 0 or null = animation. */
  setRagdoll(pose: Pose | null, blend: number) { this.rag = pose; this.ragW = pose ? clamp(blend, 0, 1) || 0 : 0; }
  /** Pull a hand to a model-space point: the PALM goes on it (weight 0 lets go). Vehicles use it for wheels and sticks; it wins over weapon grips and actions. */
  setHand(right: boolean, x: number, y: number, z: number, weight: number) { const o = right ? this.ovR : this.ovL; o[0] = x; o[1] = y; o[2] = z; o[3] = clamp(weight, 0, 1) || 0; }
  /** True while the foot (0 = left, 1 = right) is on the ground. */
  planted(i: number) { return this.swing[i] >= 1; }
  /** Model-space point of the floor under the front edge of the sole: the point that stays put while the foot is planted, heel down or up. */
  contact(i: number, out: Float64Array) { const f = i ? J.foot_r : J.foot_l; qrot(out, 0, this.wq, f * 4, 0, SOLE_Y, TOE_Z); out[0] += this.wp[f * 3]; out[1] += this.wp[f * 3 + 1] - SOLE_R; out[2] += this.wp[f * 3 + 2]; return out; }

  update(inp: AnimInput) {
    const h = inp.h > 1e-4 ? inp.h : 1e-4, tau = timeScale(h); const dtReal = inp.dt > 0 ? Math.min(inp.dt, 0.1 * Math.max(1, tau)) : 0, dt = dtReal / tau; // a hitch is capped; a giant's slow motion can take longer steps
    const sp = this.sp, P = this.pose, q = P.q, wp = this.wp, wq = this.wq, W = inp.weapon; this.time += dt; this.steps = 0;
    const seated = inp.seat !== null, first = this.fresh;

    // ---------------------------------------------------------------- how the body moved
    let mx = inp.moveX / h, mz = inp.moveZ / h, turn = inp.turn; let dist = Math.sqrt(mx * mx + mz * mz);
    if (!(dist < RUN * 6 * dt + 0.15) || !(Math.abs(turn) < 2.5) || this.fresh || seated) { mx = mz = dist = turn = 0; if (this.fresh || !seated) this.replant(0.095); } // teleport, respawn, bad numbers: do not smear the feet across the map
    if (dt > 1e-7) {
      const k = 1 - Math.exp(-dtReal / Math.max(0.07, 0.07 * tau)); // never quicker than 70 ms real: the local player moves in 30 Hz ticks
      const nvx = this.vx + (mx / dt - this.vx) * k, nvz = this.vz + (mz / dt - this.vz) * k;
      this.ax += ((nvx - this.vx) / dt - this.ax) * k; this.az += ((nvz - this.vz) / dt - this.az) * k; this.vx = nvx; this.vz = nvz;
      spring(sp, S_TURN, turn / dt, 12, 1, dt);
    }
    const speed = Math.sqrt(this.vx * this.vx + this.vz * this.vz), s = speed / RUN; this.speed01 = s;
    if (speed > 0.05) { this.ux = this.vx / speed; this.uz = this.vz / speed; }
    const ux = this.ux, uz = this.uz, moving = !seated && s > 0.035;

    // ---------------------------------------------------------------- actions (evaluated first: they steer everything below)
    const act = this.out, raw = this.raw, outer = this.actionOn ? this.info : null; let cur = outer, ct = this.actionT; this.evN = 0;
    if (cur !== null && cur.parts.length > 0) { // a sequence: the part the clock is in, and that part's own progress
      const ps = cur.parts; let k = 0; while (k < ps.length - 1 && ct >= ps[k].to) k++;
      const p = ps[k]; ct = p.t0 + ((ct - p.from) / (p.to - p.from)) * (p.t1 - p.t0); cur = p.info;
    }
    if (first) { this.playing = cur; this.fade = 1; resetActionOut(this.snap); } // first sight of this body (spawned, respawned, back in view): whatever it is doing, it is already doing it
    else if (cur !== this.playing) { // something else is playing now: fade from where the body is to where the new action wants it
      const bl = cur !== null ? cur : this.playing; copyActionOut(this.snap, act); this.fade = 0; this.playing = cur;
      this.fadeLen = bl === null ? 0.15 : (cur !== null ? bl.blendIn : bl.blendOut) * (bl.scaled ? tau : 1); // a move on the body's own clock blends on it too: a six-inch roll is over in a fifth of a second, a giant's takes four
    }
    resetActionOut(raw);
    if (outer !== null && cur !== null) {
      const T = this.actionT, mk = outer.marks, given = this.actionFrom >= -1; let lo = this.prevT, wrap = false;
      if (given) { lo = this.actionFrom; wrap = lo > T; } // whoever owns the clock said where it was a frame ago
      else if (outer !== this.marked) lo = this.live || T < 0.2 ? -1 : T; // started. Idle a frame ago (or caught at its start): all of it so far is news, however long the frame was. First sight of a body already in the middle of it: only what lies ahead
      else if (T < lo - 0.25) { if (outer.after === 'loop') wrap = true; else lo = -1; } // a loop came round, or it started again. (A clock that jitters back a little re-reports nothing.)
      for (let k = 0; k < mk.length; k++) { const t = mk[k].t; if ((wrap ? t > lo || t <= T : t > lo && t <= T) && this.evN < this.events.length) this.events[this.evN++] = mk[k].name; }
      this.prevT = wrap || given || T > lo ? T : lo; this.marked = outer; cur.fn(ct, raw); this.resolve(raw);
    } else this.marked = null;
    this.live = true; this.actionFrom = -2; this.playT = ct;
    if (dtReal > 0) this.fade = this.fadeLen > 1e-4 ? Math.min(1, this.fade + dtReal / this.fadeLen) : 1;
    mixActionOut(act, this.snap, raw, smoother(this.fade));

    // ---------------------------------------------------------------- stance and gait numbers
    const sneak = inp.sneak >= 0 ? clamp(inp.sneak, 0, 1) : moving && s < 0.62 ? 1 : 0;
    spring(sp, S_CROUCH, Math.max(sneak, inp.cover ? (inp.peek ? 0.6 : 1) : 0, act.crouch), 9, 1, dt); const cr = clamp(sp[S_CROUCH], 0, 1); this.crouch = cr;
    spring(sp, S_PEEK, inp.cover ? clamp(inp.peek, -1, 1) || 0 : 0, 10, 0.8, dt); const peek = sp[S_PEEK];
    spring(sp, S_SEAT, seated ? 1 : 0, 14, 1, dt); const sit = clamp(sp[S_SEAT], 0, 1);
    const lat = Math.abs(ux), run = sm(0.55, 0.95, s) * (1 - cr), m = sm(0.03, 0.2, s), go = Math.min(1, s / 0.1);
    // cadence is nearly constant (a little slower when crouched, quicker in a sprint); stride length does the work of going faster
    const want = lerp(0.2 + 0.22 * sm(0.1, 0.9, s), 0.26 + 0.12 * sm(0.1, 0.6, s), cr) * (1 - 0.35 * lat) * (1 - 0.3 * Math.max(0, uz)); // ground a planted foot covers: all the legs can reach (less when folded up, less sideways where they would cross, less backwards where there is no heel to roll off)
    const dmin = 0.18 + 0.32 * cr; // share of the cycle a foot must be down: under 0.5 there is a moment with both feet in the air (a run); a sneak never leaves the ground
    const stride = Math.max(0.2, Math.min(((RUN * s) / ((1.85 - 0.5 * cr) * (1 + 0.6 * Math.max(0, s - 1)))) * (1 - 0.2 * lat), want / dmin));
    const duty = clamp(want / stride, dmin, 0.68), stance = duty * stride, dDuty = duty - this.duty; this.stride = stride; this.duty = duty;
    const dphi = moving ? Math.min(0.45, (speed * dt) / stride) : 0;
    // legs turn part of the way into a strafe; nothing when backing up (continuous through every direction)
    spring(sp, S_YAWLAG, 0.9 * -ux * (1 - uz) * 0.5 * go, 9, 1, dt); const heading = this.heading = sp[S_YAWLAG];
    const width = lerp(0.095, 0.125, cr) - 0.02 * run + 0.055 * lat * go, tip = 0.4 * cr; // crouched = up on the balls of the feet, or the ankles would have to fold flat
    const lcx = Math.cos(heading * 0.6), lcz = -Math.sin(heading * 0.6); // the hips' right-hand direction, near enough

    // ---------------------------------------------------------------- feet
    const cT = Math.cos(turn), sT = Math.sin(turn), from = this.from;
    let start = -1;
    if (moving && !this.moving) { // setting off: lead with the foot that is furthest behind (or keep the one already in the air)
      let first = this.footX[0] * ux + this.footZ[0] * uz <= this.footX[1] * ux + this.footZ[1] * uz ? 0 : 1;
      if (this.swing[0] < 1) first = 0; else if (this.swing[1] < 1) first = 1; else start = first;
      this.phase = frac((first ? 0 : 0.5) + 1 - duty * 0.5); // the clock starts with the other foot half way through its time on the ground, which is where it is standing
    }
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, off = i ? 0.5 : 0, f = i * 4;
      // ground-fixed points slide under the body as it turns and moves
      let x = this.footX[i], z = this.footZ[i]; this.footX[i] = x * cT - z * sT - mx; this.footZ[i] = x * sT + z * cT - mz; this.footYaw[i] -= turn;
      x = from[f]; z = from[f + 1]; from[f] = x * cT - z * sT - mx; from[f + 1] = x * sT + z * cT - mz; from[f + 2] -= turn;
      const hx = side * width, hz = BALL_Z + 0.02 * cr + 0.04 * go * Math.max(0, -uz), hyaw = heading - side * 0.13; // where this foot wants to be when nothing is happening (going forward, mid-stance is with the ankle just behind the hip)
      if (this.swing[i] < 1) this.left[i] -= dDuty; // the gait changed under a foot in the air (speeding up, crouching): its touch-down moves with the clock
      else if (moving) {
        const u0 = frac(this.phase - off), u1 = frac(this.phase + dphi - off);
        // its turn (the clock wraps), or the leg has run out before its turn (a standing start, a sudden change of direction): lift now, even if that makes a hop
        if (u1 < u0 || this.over[i] || start === i) {
          // the clock says when this foot is next due on the ground (u = 1 - duty); a foot lifted off schedule takes a shorter or longer step to get back onto it
          let left = frac(1 - duty - u0); if (u1 >= u0 && left < 0.3 * (1 - duty)) left += 1;
          this.left[i] = left; from[f] = this.footX[i]; from[f + 1] = this.footZ[i]; from[f + 2] = this.footYaw[i]; from[f + 3] = this.footPitch[i]; this.swing[i] = 0;
        }
      }
      if (this.swing[i] < 1) {
        // `left` is the share of a cycle still to go before touch-down: the swing uses up what is left of itself at the rate the clock uses that up (never slower than a 0.45 s step)
        const sw0 = this.swing[i], L = this.left[i]; let sw = moving ? sw0 + Math.max(L > dphi ? ((1 - sw0) * dphi) / L : 1, dt / 0.45) : sw0 + dt / 0.24; if (sw > 1) sw = 1;
        this.swing[i] = sw; this.left[i] = L - dphi;
        const e = sw * sw * (3 - 2 * sw), rem = moving ? Math.min(Math.max(0, L - dphi) * stride, speed * (1 - sw) * 0.45) : 0; // eased in the ground's frame; rem = ground still to be covered before it lands
        const tx = hx + ux * (stance * 0.5 * go + rem), tz = hz + uz * (stance * 0.5 * go + rem);
        this.footX[i] = from[f] + (tx - from[f]) * e; this.footZ[i] = from[f + 1] + (tz - from[f + 1]) * e; this.footYaw[i] = from[f + 2] + (hyaw - from[f + 2]) * e;
        const reach = clamp(Math.sqrt((tx - from[f]) ** 2 + (tz - from[f + 1]) ** 2) / 0.25, 0.3, 1);
        this.footY[i] = (0.03 + 0.06 * run + 0.03 * cr) * reach * Math.sin(Math.PI * sw) * (1 + 0.35 * Math.cos(Math.PI * sw));
        // toes trail after lift-off (heel kicks up in a run), come up before landing when going forwards (heel first), and the sole is flat again at touch-down;
        // the pelvis pass below adds the turn a foot will stand at, so one that lands behind its hip (backing up: toes first) does not snap there when it touches
        this.footPitch[i] = from[f + 3] * (1 - sm(0, 0.5, sw)) + 0.55 * run * Math.sin(Math.PI * Math.min(1, sw * 1.7)) - 0.22 * m * Math.max(0, -uz) * Math.sin(Math.PI * sm(0.55, 1, sw)) + tip * sm(0.5, 1, sw);
        if (sw >= 1) { this.footY[i] = 0; this.footPitch[i] = tip; this.steps |= 1 << i; }
        else if (lat > 0.01) { // going sideways the legs must not cross or do the splits in mid-air: keep the lifted foot on its own side, not too far out
          const l = (this.footX[i] * lcx + this.footZ[i] * lcz) * side, k = (clamp(l, 0.02, 0.3) - l) * side * Math.min(1, lat * 3) * sm(0, 0.15, sw); this.footX[i] += lcx * k; this.footZ[i] += lcz * k;
        }
      }
    }
    this.phase = frac(this.phase + dphi);
    if (!moving && !seated && this.swing[0] >= 1 && this.swing[1] >= 1) { // standing: shuffle a foot home if it was left somewhere odd (after a stop, a turn on the spot, a change of stance)
      let worst = -1, we = 1;
      for (let i = 0; i < 2; i++) { const side = i ? 1 : -1; const e = Math.sqrt((this.footX[i] - side * width) ** 2 + (this.footZ[i] - BALL_Z - 0.02 * cr) ** 2) / 0.055 + Math.abs(this.footYaw[i] - heading + side * 0.13) / 0.6; if (e > we) { we = e; worst = i; } }
      if (worst >= 0) { const f = worst * 4; from[f] = this.footX[worst]; from[f + 1] = this.footZ[worst]; from[f + 2] = this.footYaw[worst]; from[f + 3] = this.footPitch[worst]; this.swing[worst] = 0; }
    }
    this.moving = moving;

    // ---------------------------------------------------------------- pelvis
    const mid = 0.5 - duty * 0.5; // phase at which the right foot is mid-stance and the left is passing it
    const c1 = Math.cos(TAU * (this.phase - mid)), c2 = Math.cos(2 * TAU * (this.phase - mid)), cs = Math.cos(TAU * (this.phase - (1 - duty)));
    // idle life: slow weight shift from foot to foot, breathing that deepens after a run
    this.exert += ((s > 0.6 ? 1 : 0) - this.exert) * (1 - Math.exp(-dt / (s > 0.6 ? 4 : 6))); this.breath = frac(this.breath + dt * (0.24 + 0.4 * this.exert));
    const br = Math.sin(TAU * this.breath) * (0.5 + this.exert), idle = (1 - m) * (1 - sit), shift = Math.sin(this.time * 0.61) * idle;
    spring(sp, S_LEAN, clamp(-this.az * 0.014, -0.3, 0.3), 9.5, 0.36, dt); spring(sp, S_ROLL, clamp(-this.ax * 0.014, -0.3, 0.3) + clamp(sp[S_TURN] * s * 0.07, -0.2, 0.2), 9.5, 0.36, dt);
    const wobX = clamp(sp[S_LEAN], -0.6, 0.6), wobZ = clamp(sp[S_ROLL], -0.6, 0.6);
    const lean = (0.03 + 0.05 * m + 0.17 * run + 0.08 * sm(1.05, 1.4, s) + 0.34 * cr * (1 - 0.35 * Math.abs(peek))) * (1 - 0.8 * sit) + wobX; // forward lean of the whole torso, radians
    const yawP = -m * (0.09 + 0.1 * run) * cs + heading * 0.6, rollP = m * (0.05 - 0.015 * run) * c1 + 0.025 * shift;
    qeuler(q, 0, -lean * 0.3, yawP, rollP);
    // a hit: the trunk is knocked the way the blow went and rings back (fx, fz), the head follows on a slower spring (hx, hz)
    spring(sp, S_FX, 0, 21, 0.3, dt); spring(sp, S_FZ, 0, 21, 0.3, dt); spring(sp, S_HX, 0, 13, 0.34, dt); spring(sp, S_HZ, 0, 13, 0.34, dt);
    const hitX = clamp(sp[S_FX], -0.5, 0.5), hitZ = clamp(sp[S_FZ], -0.5, 0.5), nodX = clamp(sp[S_HX], -0.6, 0.6), nodZ = clamp(sp[S_HZ], -0.6, 0.6), stagger = Math.min(0.5, Math.sqrt(hitX * hitX + hitZ * hitZ));
    const px = m * (0.022 - 0.012 * run) * c1 + 0.014 * shift + 0.05 * peek + act.root[0] + 0.07 * hitX, pz = lean * 0.07 + 0.02 * cr + act.root[2] + 0.07 * hitZ;
    let py = STAND - 0.087 * cr - 0.034 * run - 0.012 * Math.abs(peek) + m * lerp(0.011, -0.026, run) * c2 + 0.003 * br * idle + act.root[1] - 0.09 * stagger;
    // heel lift and ankle for each foot, then the highest pelvis both legs can reach from (that is the bob of a walk)
    const hip = this.hip, ank = this.ankle, a = this.a, b = this.b, c = this.c; let top = 9;
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1; qrot(hip, i * 3, q, 0, side * HIP_X, HIP_Y, 0); hip[i * 3] += px; hip[i * 3 + 2] += pz; // y still relative to the pelvis joint
      const yaw = this.footYaw[i], fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      // the heel comes up as the hip passes over and beyond the foot. A foot on its way down is already turned the way it will stand (see the swing above)
      const behind = (hip[i * 3] - this.footX[i]) * fx + (hip[i * 3 + 2] - this.footZ[i]) * fz - BALL_Z, heelUp = Math.max(0.95 * sm(0.03, 0.2, behind) * m, tip); // behind: how far the ankle trails the hip
      if (this.swing[i] >= 1) this.footPitch[i] = heelUp; else this.footPitch[i] += (heelUp - tip) * sm(0.5, 1, this.swing[i]);
      // the sole turns about its front edge (heel up) or its back edge (toes up), and that edge stays on the floor: where that puts the ankle, above the floor and behind the ball's spot
      const th = this.footPitch[i], ct = Math.cos(th), st = Math.sin(th), ez = th >= 0 ? TOE_Z : HEEL_Z, ay = SOLE_R - SOLE_Y * ct - ez * st, ab = ez - BALL_Z + SOLE_Y * st - ez * ct;
      ank[i * 3] = this.footX[i] - fx * ab; ank[i * 3 + 1] = this.footY[i] + ay; ank[i * 3 + 2] = this.footZ[i] - fz * ab;
      // a leg that is on the ground, or about to be, limits how high the pelvis can ride
      const hd2 = (hip[i * 3] - ank[i * 3]) ** 2 + (hip[i * 3 + 2] - ank[i * 3 + 2]) ** 2, slack = this.swing[i] >= 1 ? 0 : 0.25 * (1 - sm(0.55, 1, this.swing[i]));
      const up = ank[i * 3 + 1] + Math.sqrt(Math.max(LEG_REACH * LEG_REACH - hd2, 0.01)) - hip[i * 3 + 1] + slack; if (up < top) top = up;
      // one more frame of this and the pelvis could not sink far enough to keep the foot where it is: by a margin, and (reach falls away steeply at
      // the end of a leg, faster than any margin at a run) by where the foot will be when the body has moved as far again
      const nx = hip[i * 3] - ank[i * 3] + mx, nz = hip[i * 3 + 2] - ank[i * 3 + 2] + mz, next = ank[i * 3 + 1] + Math.sqrt(Math.max(LEG_REACH * LEG_REACH - nx * nx - nz * nz, 0.01)) - hip[i * 3 + 1];
      this.over[i] = this.swing[i] >= 1 && (up < py - SINK + Math.min(0.05, speed * dt * 1.3 + 0.004) || next < py - SINK + 0.004) ? 1 : 0;
    }
    this.pelvisY += (py - this.pelvisY) * (1 - Math.exp(-dt * 30)); py = this.pelvisY = Math.min(this.pelvisY, Math.max(top, py - SINK)); // sinks at once when a leg runs out (but never to its knees), comes back up smoothly
    P.root[0] = px; P.root[1] = py; P.root[2] = pz;

    // ---------------------------------------------------------------- legs
    const forced = Math.abs(act.root[0]) + Math.abs(act.root[1]) + Math.abs(act.root[2]) + act.crouch + stagger + Math.abs(hitX) + Math.abs(hitZ) > 1e-3; // something other than the gait is moving the pelvis
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, t = i ? J.thigh_r : J.thigh_l, yaw = this.footYaw[i], sw = this.swing[i]; const hx = hip[i * 3], hy = hip[i * 3 + 1] + py, hz = hip[i * 3 + 2];
      let ax = ank[i * 3], ay = ank[i * 3 + 1], az = ank[i * 3 + 2], air = 0;
      if (sw < 1) { // in the air the knee folds and the heel comes up towards the seat instead of the leg trailing out straight behind
        air = Math.sin(Math.PI * sw); const d = Math.sqrt((ax - hx) ** 2 + (ay - hy) ** 2 + (az - hz) ** 2), lim = lerp(LEG_REACH, 0.23 + 0.05 * cr, air * (0.45 + 0.55 * run));
        if (d > lim) { const k = lim / d; ax = hx + (ax - hx) * k; ay = hy + (ay - hy) * k; az = hz + (az - hz) * k; }
      }
      // the knee points where the foot points (splayed a little, more when crouched), turned part of the way back to the hips
      const ky = yaw * 0.75 + yawP * 0.25 - side * (0.14 + 0.1 * cr);
      ik2(wq, t * 4, t * 4 + 4, hx, hy, hz, ax, ay, az, -Math.sin(ky), 0.15, -Math.cos(ky), THIGH, SHIN, true, 0.999, 2.45);
      const fq = t * 4 + 8; qeuler(wq, fq, -this.footPitch[i], yaw, 0);
      if (air > 0) { // a foot in the air hangs from a loose ankle: it follows the shin (toes down when the knee is folded) as far as the floor allows
        const q0 = this.q0, q1 = this.q1, q2 = this.q2; qcopy(q2, 0, wq, fq); qeuler(q0, 0, -0.25, 0, 0); qmul(q1, 0, wq, t * 4 + 4, q0, 0);
        // As loose as it gets with every corner of the sole on or above the floor ALL THE WAY from the foot as planned (which is, by construction, unless
        // an action has pulled the pelvis down over it: then it stays as planned). That has to have ONE answer, or the foot flips between two from one
        // frame to the next, so within reach of the floor the ankle only drops a sixth of a turn: up to there a sole dips deeper the further it turns
        // (toes straight down reach LESS deep than toes at 70 degrees). And a shin folded so far back that "along the shin" is the far side of the
        // foot as planned (a sprint in a deep crouch) leaves the foot alone: half a turn has two ways round.
        let dot = q2[0] * q1[0] + q2[1] * q1[1] + q2[2] * q1[2] + q2[3] * q1[3]; if (dot < 0) dot = -dot; const th = 2 * Math.acos(dot > 1 ? 1 : dot), cap = lerp(1.05, Math.PI, sm(0.15, 0.22, ay));
        let want = sm(0, 0.6, air) * (1 - sm(2.4, 3.0, th)), w = 0; if (want * th > cap) want = cap / th; qcopy(wq, fq, q2, 0);
        if (this.soleLow(fq, ay) >= 0) {
          let lo = 0, hi = -1; for (let k = 1; k <= 6; k++) { const x = (want * k) / 6; qslerp(wq, fq, q2, 0, q1, 0, x); if (this.soleLow(fq, ay) < 0) { hi = x; break; } lo = x; }
          if (hi >= 0) for (let k = 0; k < 5; k++) { const mid = (lo + hi) * 0.5; qslerp(wq, fq, q2, 0, q1, 0, mid); if (this.soleLow(fq, ay) < 0) hi = mid; else lo = mid; }
          w = lo;
        }
        qslerp(wq, fq, q2, 0, q1, 0, w);
      }
      qmulc(q, t * 4 + 8, wq, t * 4 + 4, wq, t * 4 + 8); qmulc(q, t * 4 + 4, wq, t * 4, wq, t * 4 + 4); qmulc(q, t * 4, q, 0, wq, t * 4);
      if (sw >= 1 && moving) { jointAngles(t, q, t * 4, a); if (a[0] < HIP_BACK) this.over[i] = 1; } // a foot left a long way behind (a standing start straight into a run): its hip has no more to give, so its time on the ground is up
      // a pelvis an action or a blow has pulled about, over legs that are still running, can ask a hip for more than it has: the joint wins and the foot goes
      // where the leg can put it, turned back towards where it wanted to point. Plain locomotion is left exactly as solved: it stays inside the limits by itself
      // but for a frame or two of a swinging leg when a sprint starts or stops, and a clamp there would move feet more than those frames are worth.
      if (forced && (limitError(t, q, t * 4) > LEG_SLOP || limitError(t + 1, q, t * 4 + 4) > LEG_SLOP)) { const q0 = this.q0; clampJoint(t, q, t * 4); clampJoint(t + 1, q, t * 4 + 4); qmul(q0, 0, q, 0, q, t * 4); qmul(q0, 0, q0, 0, q, t * 4 + 4); qmulc(q, t * 4 + 8, q0, 0, wq, t * 4 + 8); }
      if (forced && limitError(t + 2, q, t * 4 + 8) > LEG_SLOP) clampJoint(t + 2, q, t * 4 + 8);
    }
    if (sit > 0.001) this.sitDown(inp, sit);

    // ---------------------------------------------------------------- torso and head
    spring(sp, S_PITCH, clamp(inp.pitch, -1.4, 1.4) || 0, 42, 1, dt); const pitch = sp[S_PITCH];
    spring(sp, S_REC, 0, 26, 0.42, dt); const rec = clamp(sp[S_REC], -0.25, 0.7);
    // An action that needs the hand takes the weapon out of it as fast as the action itself comes in: the spring alone lags the action's fade, and the
    // hand was then pulled to the action's target while still turned to aim a weapon that was no longer drawn (the wrist hit its limit and flipped).
    spring(sp, S_STOW, Math.max(act.stow, seated || !this.armed ? 1 : 0), 16, 1, dt); const stow = clamp(Math.max(sp[S_STOW], act.stow), 0, 1), armed = 1 - stow; this.weaponShown = this.armed && stow < 0.35;
    spring(sp, S_BARE, this.armed ? 0 : 1, 9, 0.8, dt); const bare = clamp(sp[S_BARE], 0, 1) * (1 - sit);
    spring(sp, S_AIMYAW, inp.seat === 'gunner' ? clamp(inp.aimYaw ?? 0, -2.6, 2.6) || 0 : 0, 30, 1, dt); const gunYaw = sp[S_AIMYAW] * sit, riderLean = inp.seat === 'rider' ? (clamp(inp.lean ?? 0, -1, 1) || 0) * sit : 0, astride = inp.seat === 'rider' ? sit : 0;
    spring(sp, S_GRIP, W.support !== null && stow < 0.2 ? 1 : 0, 16, 1, dt); const twoH = clamp(sp[S_GRIP], 0, 1); // the support hand starts to let go before the weapon is put away
    spring(sp, S_BLOCK, clamp(inp.block, 0, 1) || 0, 14, 1, dt); const block = sp[S_BLOCK];
    // melee / throw: runs 0 -> -1 (wound up) -> +1 (through the target) -> 0
    this.slashT = Math.max(0, this.slashT - dt * 3.1); const su = 1 - this.slashT, sl = this.slashT > 0 ? -sm(0, 0.13, su) + 2 * sm(0.13, 0.36, su) - sm(0.5, 1, su) : 0;
    const carry = 1 - W.follow, cut = this.slashKind === 0 ? sl * armed : 0, lob = this.slashKind === 1 ? sl * armed : 0;
    const torsoAim = (pitch < 0 ? Math.max(pitch, -1.3) * 0.6 * (1 - 0.3 * cr) : Math.min(pitch, 1) * 0.42) * (1 - 0.8 * sit); // the short arms cannot point a gun at the floor: bow over it instead. In a seat the back stays against it (a gunner's grips are on the mount, not on its chest)
    const turnOut = (-W.blade * armed + 0.3 * cut + 0.45 * lob) * (1 - 0.6 * sit) + act.torso[1] + 1.6 * hitX * hitZ + 0.45 * clamp(gunYaw, -1.2, 1.2); // chest yaw (+ = to its left): bladed to the right so the off-hand shoulder comes forward. A blow on one shoulder turns the chest; a gunner turns with the gun
    const ty = turnOut - yawP * (0.55 + 0.45 * twoH) + 0.1 * m * (1 - twoH) * cs, tr = -rollP * 0.9 + wobZ - 0.3 * peek + act.torso[2] - 0.95 * hitX - 0.3 * riderLean;
    const tp = torsoAim + rec * 0.1 + act.torso[0] + 0.012 * br - 0.1 * Math.abs(cut) - 0.12 * Math.max(0, lob) + 0.95 * hitZ - 0.42 * astride;
    qeuler(q, J.spine * 4, -lean * 0.36 + tp * 0.45, ty * 0.45, tr * 0.45); qeuler(q, J.chest * 4, -lean * 0.34 + tp * 0.55, ty * 0.55, tr * 0.55);
    // the head stays on the target: undo the torso's turn and lean, then look where the aim is. It lags the wobble a little.
    spring(sp, S_HEAD, -wobX * 0.5, 14, 0.5, dt);
    const hp = clamp(pitch, -1.1, 1.1) * 0.8 - (tp - lean) + sp[S_HEAD] + act.head[0] + 0.03 * br + 1.1 * (nodZ - hitZ) + 0.5 * hitZ, hy = -(ty + yawP) * (1 - 0.25 * m) + 0.06 * Math.sin(this.time * 0.37) * idle + act.head[1] + gunYaw, hr = -(tr + rollP) * 0.7 + act.head[2] - 1.1 * (nodX - hitX) - 0.3 * hitX + 0.25 * riderLean;
    qeuler(q, J.neck * 4, clamp(hp * 0.4, -0.45, 0.45), clamp(hy * 0.4, -0.6, 0.6), clamp(hr * 0.4, -0.3, 0.3)); qeuler(q, J.head * 4, clamp(hp * 0.6, -0.55, 0.55), clamp(hy * 0.6, -0.7, 0.7), clamp(hr * 0.6, -0.35, 0.35));
    // collar bones: roll forward to reach the weapon, shrug with the breath
    qeuler(q, J.clavicle_l * 4, 0, Math.max(-0.58, -W.reachL * twoH - 0.25 * act.wL - 0.25 * astride), -0.035 * br - 0.03 - 0.25 * stagger); qeuler(q, J.clavicle_r * 4, 0, Math.min(0.58, W.reachR * armed + 0.25 * act.wR + 0.25 * Math.max(0, cut) + 0.25 * astride), 0.035 * br + 0.03 + 0.25 * stagger);
    for (let i = J.spine; i <= J.head; i++) clampJoint(i, q, i * 4); // a hard shove on top of a deep aim must not fold the spine further than it goes
    fk(P, wp, wq);

    // ---------------------------------------------------------------- weapon frame, then both arms onto it
    const ch = J.chest * 4, cp = J.chest * 3, aimQ = this.aim, q0 = this.q0, q1 = this.q1, hq = this.hq;
    const swayY = clamp(-sp[S_TURN] * 0.035, -0.18, 0.18); // the muzzle trails a turn
    let bp = pitch * W.follow + W.rest + rec * (0.55 + 0.45 * carry) + 0.5 * block + (-0.95 * cut - 0.9 * Math.min(0, lob) - 1.1 * Math.max(0, lob)) * carry + 0.012 * m * c2;
    const by0 = W.turnIn * (1 - Math.abs(cut)) + swayY + 0.85 * cut * carry, br0 = -0.5 * cut * carry; qeuler(aimQ, 0, bp, by0, br0);
    // the balance point swings about a pivot in front of the trigger-side collar bone, by less than the barrel pitches, and the weapon pitches about the balance point
    const bx = W.support !== null ? W.support[0] * 0.5 : 0, by = W.support !== null ? W.support[1] * 0.5 : 0, bz = W.support !== null ? W.support[2] * 0.5 : 0;
    qeuler(q0, 0, bp * 0.6, swayY * 0.5, 0); qrot(a, 0, wq, ch, 0.055, 0.07, -0.035);
    qrot(b, 0, q0, 0, W.hold[0] - (0.13 * cut + 0.05 * lob) * carry, W.hold[1] + (0.08 * Math.abs(cut) - 0.22 * Math.min(0, lob) + 0.1 * Math.max(0, lob)) * carry, W.hold[2] * (1 - 0.45 * block) + rec * 0.07 - (0.1 * Math.max(0, cut) + 0.16 * lob) * carry);
    qrot(c, 0, aimQ, 0, bx, by, bz);
    const gx = wp[cp] + a[0] + b[0] - c[0], gy = wp[cp + 1] + a[1] + b[1] - c[1] + 0.006 * m * c2, gz = wp[cp + 2] + a[2] + b[2] - c[2]; // weapon origin
    // a long barrel aimed at the feet would go through the floor: it stops pitching where its tip would touch (standing only: a seat is not the floor)
    qrot(c, 0, aimQ, 0, W.muzzle[0], W.muzzle[1], W.muzzle[2]);
    if (gy + c[1] < 0.035 && sit < 0.5) { const L = Math.sqrt(c[0] * c[0] + c[1] * c[1] + c[2] * c[2]) || 1; bp += Math.asin(clamp((0.035 - gy) / L, -1, 1)) - Math.asin(clamp(c[1] / L, -1, 1)); qeuler(aimQ, 0, bp, by0, br0); }
    // trigger hand: fist round the handle, knuckles down the barrel, so its wrist sits PALM behind the grip point
    qset(q1, 0, S45, 0, 0, S45); qmul(hq, 0, aimQ, 0, q1, 0); qrot(b, 0, aimQ, 0, W.grip[0], W.grip[1], W.grip[2] + PALM);
    // a free arm swings against its leg and hangs with a soft elbow; `armed` slides the hand from there onto the weapon
    // empty-handed (disarmed): fists come up in front of the belly when it is not running, so it reads as "lost it", not "put it away"
    const guard = bare * (1 - 0.65 * m), swingA = (0.35 + 0.45 * run) * m, hang = 0.25 + 0.75 * run * m + 0.3 * cr + 1.25 * guard, fore = 0.1 + 0.25 * cr + 0.4 * guard;
    this.freeArm(1, cs * swingA + fore, hang + 0.25 * cs * m, a);
    let rx = lerp(a[0], gx + b[0], armed), ry = lerp(a[1], gy + b[1], armed), rz = lerp(a[2], gz + b[2], armed), rpx = lerp(c[0], W.elbowR[0], armed), rpy = lerp(c[1], W.elbowR[1] - bp * 0.3 * W.follow, armed), rpz = lerp(c[2], W.elbowR[2], armed), handR = armed; // the elbow lifts a little when aiming down so the wrist folds less
    if (sit > 0.01) { this.seatHand(1, inp, a); const k = sit * stow; rx = lerp(rx, a[0], k); ry = lerp(ry, a[1], k); rz = lerp(rz, a[2], k); }
    const kR = act.wR, kL = act.wL;
    if (kR > 0) { this.palmTarget(act.R, act.dirR, J.upperarm_r, a); rx = lerp(rx, a[0], kR); ry = lerp(ry, a[1], kR); rz = lerp(rz, a[2], kR); if (act.poleR[0] || act.poleR[1] || act.poleR[2]) { qrot(a, 0, wq, ch, act.poleR[0], act.poleR[1], act.poleR[2]); rpx = lerp(rpx, a[0], kR); rpy = lerp(rpy, a[1], kR); rpz = lerp(rpz, a[2], kR); } }
    let reach = 0; // a setHand target is where the PALM goes: the hand lies in line with the forearm, so the arm is solved as if its forearm ended at the palm
    if (this.ovR[3] > 0) { const k = this.ovR[3], o = this.ovR; rx = lerp(rx, o[0], k); ry = lerp(ry, o[1], k); rz = lerp(rz, o[2], k); handR *= 1 - k; reach = PALM * k; }
    this.solveArm(1, rx, ry, rz, rpx, rpy, rpz, reach);
    // right hand: the weapon's orientation when armed, an action's direction if it gave one, else in line with the forearm
    const fr = J.forearm_r * 4, hrq = J.hand_r * 4;
    qmulc(q0, 0, wq, fr, hq, 0); qset(q1, 0, 0, 0, 0, 1); qslerp(q, hrq, q1, 0, q0, 0, handR);
    if (kR > 0 && (act.dirR[0] || act.dirR[1] || act.dirR[2])) this.pointHand(1, act.dirR, kR);
    clampJoint(J.hand_r, q, hrq); qmul(wq, hrq, wq, fr, q, hrq); // the wrist only folds so far; past that the barrel gives, not the joint
    this.placeWeapon(W); const wx = this.weaponP[0], wy = this.weaponP[1], wz = this.weaponP[2]; // in the fist, wherever the arm actually got to

    // left arm: onto the support point for two-handed weapons, otherwise swinging free
    this.freeArm(0, -cs * swingA + fore, hang - 0.25 * cs * m, a);
    let lx = a[0], ly = a[1], lz = a[2], lpx = c[0], lpy = c[1], lpz = c[2], handL = 0, dxL = 0, dyL = -1, dzL = 0;
    if (W.support !== null && twoH > 0) {
      qrot(a, 0, this.weaponQ, 0, W.support[0], W.support[1], W.support[2]); const sx = wx + a[0], sy = wy + a[1], sz = wz + a[2], sh = J.upperarm_l * 3;
      // the palm goes on the support point and the hand comes at it from below the shoulder's line, so the wrist stops PALM short of it
      dxL = sx - wp[sh]; dyL = sy - wp[sh + 1] + 0.06; dzL = sz - wp[sh + 2]; const dl = Math.sqrt(dxL * dxL + dyL * dyL + dzL * dzL) || 1; dxL /= dl; dyL /= dl; dzL /= dl;
      lx = lerp(lx, sx - dxL * PALM, twoH); ly = lerp(ly, sy - dyL * PALM, twoH); lz = lerp(lz, sz - dzL * PALM, twoH); lpx = lerp(lpx, W.elbowL[0], twoH); lpy = lerp(lpy, W.elbowL[1], twoH); lpz = lerp(lpz, W.elbowL[2], twoH); handL = twoH;
    }
    if (sit > 0.01) { this.seatHand(0, inp, a); lx = lerp(lx, a[0], sit); ly = lerp(ly, a[1], sit); lz = lerp(lz, a[2], sit); handL *= 1 - sit; }
    if (kL > 0) { this.palmTarget(act.L, act.dirL, J.upperarm_l, a); lx = lerp(lx, a[0], kL); ly = lerp(ly, a[1], kL); lz = lerp(lz, a[2], kL); handL *= 1 - kL; if (act.poleL[0] || act.poleL[1] || act.poleL[2]) { qrot(a, 0, wq, ch, act.poleL[0], act.poleL[1], act.poleL[2]); lpx = lerp(lpx, a[0], kL); lpy = lerp(lpy, a[1], kL); lpz = lerp(lpz, a[2], kL); } }
    reach = 0; if (this.ovL[3] > 0) { const k = this.ovL[3], o = this.ovL; lx = lerp(lx, o[0], k); ly = lerp(ly, o[1], k); lz = lerp(lz, o[2], k); handL *= 1 - k; reach = PALM * k; }
    this.solveArm(0, lx, ly, lz, lpx, lpy, lpz, reach);
    const fl = J.forearm_l * 4, hlq = J.hand_l * 4; qset(q, hlq, 0, 0, 0, 1);
    if (handL > 0) { qrot(a, 0, wq, fl, 0, -1, 0); qarc(q0, 0, a[0], a[1], a[2], dxL, dyL, dzL); qmul(q0, 0, q0, 0, wq, fl); qmulc(q0, 0, wq, fl, q0, 0); qset(q1, 0, 0, 0, 0, 1); qslerp(q, hlq, q1, 0, q0, 0, handL); }
    if (kL > 0 && (act.dirL[0] || act.dirL[1] || act.dirL[2])) this.pointHand(0, act.dirL, kL);
    clampJoint(J.hand_l, q, hlq);

    // ---------------------------------------------------------------- full-body actions and the ragdoll go over everything
    if (act.full > 0) { this.blend(act.pose, act.full); for (let i = 1; i < N; i++) clampJoint(i, q, i * 4); }
    if (this.rag && this.ragW > 0) this.blend(this.rag, this.ragW);
    fk(P, wp, wq);
    // Nothing goes under the floor. On its feet that means the soles (a leg a joint limit moved, a loose ankle); half way into or out of a
    // whole-body clip, or a ragdoll, it means all of the clay: two poses that each lie on the floor do not blend into one that does.
    // Moving the root moves every bone the same way, so there is no second pass. In a seat the origin is the seat. A full ragdoll is the solver's
    // (it may hang over a ledge, where there is no floor at 0), so the lift fades out with the ragdoll's share and nothing pops when it takes over.
    const limp = this.rag !== null && this.ragW > 0;
    if (sit < 0.001 && !(limp && this.ragW >= 1)) {
      let low = 0;
      if (act.full > 0 || limp) low = lowest(wp, wq); else for (let i = 0; i < 2; i++) { const f = i ? J.foot_r : J.foot_l; low = Math.min(low, this.soleLow(f * 4, wp[f * 3 + 1])); }
      if (limp) low *= 1 - this.ragW;
      if (low < 0) { P.root[1] -= low; for (let i = 0; i < N; i++) wp[i * 3 + 1] -= low; }
    }
    this.placeWeapon(W);
    if (this.weaponShown && sit < 0.001 && !(limp && this.ragW >= 1)) this.weaponFloor(W);
  }
  /** Height of the lowest point of a sole (its four rounded corners) for the foot turned as wq[fq..] says with its ankle at height y. */
  private soleLow(fq: number, y: number): number {
    const wq = this.wq, qx = wq[fq], qy = wq[fq + 1], qz = wq[fq + 2], qw = wq[fq + 3], r2 = 2 * (qy * qz - qw * qx); // the row of the rotation that gives height
    return y + (1 - 2 * (qx * qx + qz * qz)) * SOLE_Y - Math.abs(2 * (qx * qy + qw * qz)) * SOLE_X + Math.min(r2 * TOE_Z, r2 * HEEL_Z) - SOLE_R;
  }
  /** Height of the lowest corner of the weapon's hull with the weapon turned by `ang` about the level axis (nx, 0, nz) through the palm (at height palmY). */
  private weaponLow(W: WeaponRig, ang: number, nx: number, nz: number): number {
    const q0 = this.q0, q1 = this.q1, H = W.hull; qaxis(q0, 0, nx, 0, nz, ang); qmul(q1, 0, q0, 0, this.weaponQ, 0);
    const x = q1[0], y = q1[1], z = q1[2], w = q1[3], r0 = 2 * (x * y + w * z), r1 = 1 - 2 * (x * x + z * z), r2 = 2 * (y * z - w * x), oy = this.palmY - (r0 * W.grip[0] + r1 * W.grip[1] + r2 * W.grip[2]); let lo = 1e9;
    for (let k = 0; k < H.length; k += 6) { const v = oy + (r0 >= 0 ? r0 * H[k] : r0 * H[k + 1]) + (r1 >= 0 ? r1 * H[k + 2] : r1 * H[k + 3]) + (r2 >= 0 ? r2 * H[k + 4] : r2 * H[k + 5]); if (v < lo) lo = v; }
    return lo;
  }
  /**
   * A weapon does not go through the floor either (lying knocked out, pushing up off it, rolling with a rifle, a long barrel carried in a
   * crouch): it turns in the fist, about the palm, by the least that clears it. What turning cannot fix (a fist flat on the floor) it rides up by.
   */
  private weaponFloor(W: WeaponRig) {
    const a = this.a, b = this.b, wq = this.weaponQ, wP = this.weaponP;
    qrot(a, 0, wq, 0, W.grip[0], W.grip[1], W.grip[2]); const gx = wP[0] + a[0], gy = wP[1] + a[1], gz = wP[2] + a[2]; this.palmY = gy;
    let best = this.weaponLow(W, 0, 1, 0), turn = 0; if (best >= 0) return;
    qrot(b, 0, wq, 0, 0, 0, -1); let nx = -b[2], nz = b[0]; const l = Math.sqrt(nx * nx + nz * nz); // the level axis square to the barrel: turning about it tips the muzzle up (+) or down (-)
    if (l > 0.05) { nx /= l; nz /= l; } else { qrot(b, 0, wq, 0, 1, 0, 0); const m = Math.sqrt(b[0] * b[0] + b[2] * b[2]) || 1; nx = b[0] / m; nz = b[2] / m; } // barrel straight up or down: about the weapon's own side-to-side axis
    const dir = this.weaponLow(W, 0.05, nx, nz) >= this.weaponLow(W, -0.05, nx, nz) ? 1 : -1; let lo = 0, hi = 0;
    for (let k = 1; k <= 16; k++) { const ang = dir * k * 0.1, f = this.weaponLow(W, ang, nx, nz); if (f >= 0) { hi = ang; lo = ang - dir * 0.1; break; } if (f > best) { best = f; turn = ang; } else if (f < best - 0.02) break; } // past the best there is: stop turning
    if (hi !== 0) { for (let k = 0; k < 8; k++) { const mid = (lo + hi) * 0.5; if (this.weaponLow(W, mid, nx, nz) >= 0) hi = mid; else lo = mid; } turn = hi; best = 0; }
    qaxis(this.q0, 0, nx, 0, nz, turn); qmul(wq, 0, this.q0, 0, wq, 0); qrot(a, 0, wq, 0, W.grip[0], W.grip[1], W.grip[2]); wP[0] = gx - a[0]; wP[1] = gy - a[1] - Math.min(0, best); wP[2] = gz - a[2];
  }
  /** Put the weapon frame where the right fist is: the grip point in the palm, the barrel along the knuckles. */
  private placeWeapon(W: WeaponRig) {
    const a = this.a, b = this.b, wq = this.wq, wp = this.wp, hq = J.hand_r * 4, hw = J.hand_r * 3;
    qset(this.q1, 0, -S45, 0, 0, S45); qmul(this.weaponQ, 0, wq, hq, this.q1, 0); qrot(a, 0, wq, hq, 0, -PALM, 0); qrot(b, 0, this.weaponQ, 0, W.grip[0], W.grip[1], W.grip[2]);
    this.weaponP[0] = wp[hw] + a[0] - b[0]; this.weaponP[1] = wp[hw + 1] + a[1] - b[1]; this.weaponP[2] = wp[hw + 2] + a[2] - b[2];
  }

  /** A hanging, swinging arm by FK: writes the wrist (model space) to `out` and a matching elbow pole to this.c. swing + = forward. */
  private freeArm(i: number, swing: number, elbow: number, out: Float64Array) {
    const side = i ? 1 : -1, cl = (i ? J.clavicle_r : J.clavicle_l) * 4, sh = (i ? J.upperarm_r : J.upperarm_l) * 3, q0 = this.q0, q2 = this.q2, c = this.c;
    qeuler(q0, 0, swing, 0, side * 0.16); qmul(q2, 0, this.wq, cl, q0, 0); qaxis(q0, 0, 1, 0, 0, clamp(elbow, 0.05, 2.4)); qmul(q2, 4, q2, 0, q0, 0);
    qrot(c, 0, q2, 0, 0, -ARM1, 0); qrot(out, 0, q2, 4, 0, -ARM2, 0);
    const ex = c[0], ey = c[1], ez = c[2]; out[0] += ex + this.wp[sh]; out[1] += ey + this.wp[sh + 1]; out[2] += ez + this.wp[sh + 2];
    // pole = from the shoulder-wrist line out to the elbow, so the IK lands on this same shape
    const mx = (out[0] - this.wp[sh]) * 0.5, my = (out[1] - this.wp[sh + 1]) * 0.5, mz = (out[2] - this.wp[sh + 2]) * 0.5; c[0] = ex - mx; c[1] = ey - my; c[2] = ez - mz;
    const l = Math.sqrt(c[0] * c[0] + c[1] * c[1] + c[2] * c[2]); if (l > 1e-6) { c[0] /= l; c[1] /= l; c[2] /= l; } else { c[0] = side * 0.5; c[1] = -0.5; c[2] = 0.7; }
  }
  /** Two-bone IK for an arm: local rotations into the pose, model-space orientations into wq and the wrist into wp. `reach` lengthens the forearm for the solve (the target is then a point that far past the wrist). */
  private solveArm(i: number, tx: number, ty: number, tz: number, px: number, py: number, pz: number, reach = 0) {
    const u = i ? J.upperarm_r : J.upperarm_l, cl = (i ? J.clavicle_r : J.clavicle_l) * 4, wq = this.wq, wp = this.wp, q = this.pose.q, a = this.a;
    ik2(wq, u * 4, u * 4 + 4, wp[u * 3], wp[u * 3 + 1], wp[u * 3 + 2], tx, ty, tz, px, py, pz, ARM1, ARM2 + reach, false, 0.997, 2.5);
    qmulc(q, u * 4, wq, cl, wq, u * 4); qmulc(q, u * 4 + 4, wq, u * 4, wq, u * 4 + 4);
    // a shoulder only turns so far: an action that asks for more gets the nearest arm it can have, not a dislocated one
    if (clampJoint(u, q, u * 4)) { qmul(wq, u * 4, wq, cl, q, u * 4); clampJoint(u + 1, q, u * 4 + 4); qmul(wq, u * 4 + 4, wq, u * 4, q, u * 4 + 4); }
    qrot(a, 0, wq, u * 4, 0, -ARM1, 0); wp[u * 3 + 3] = wp[u * 3] + a[0]; wp[u * 3 + 4] = wp[u * 3 + 1] + a[1]; wp[u * 3 + 5] = wp[u * 3 + 2] + a[2];
    qrot(a, 0, wq, u * 4 + 4, 0, -ARM2, 0); wp[u * 3 + 6] = wp[u * 3 + 3] + a[0]; wp[u * 3 + 7] = wp[u * 3 + 4] + a[1]; wp[u * 3 + 8] = wp[u * 3 + 5] + a[2];
  }
  /** Blend a hand's local rotation towards "pointing along dir" (chest space). */
  private pointHand(i: number, dir: Float64Array, w: number) {
    const f = (i ? J.forearm_r : J.forearm_l) * 4, hq = (i ? J.hand_r : J.hand_l) * 4, a = this.a, b = this.b, q0 = this.q0, q = this.pose.q, wq = this.wq;
    qrot(b, 0, wq, J.chest * 4, dir[0], dir[1], dir[2]); const l = Math.sqrt(b[0] * b[0] + b[1] * b[1] + b[2] * b[2]); if (!(l > 1e-6)) return; // a short direction is a weak wish: it fades in and out with the action that set it
    qrot(a, 0, wq, f, 0, -1, 0); qarc(q0, 0, a[0], a[1], a[2], b[0] / l, b[1] / l, b[2] / l); qmul(q0, 0, q0, 0, wq, f); qmulc(q0, 0, wq, f, q0, 0); qslerp(q, hq, q, hq, q0, 0, w * Math.min(1, l));
  }
  /** chest space -> model space */
  private chestPoint(p: Float64Array, out: Float64Array) { const c = J.chest; qrot(out, 0, this.wq, c * 4, p[0], p[1], p[2]); out[0] += this.wp[c * 3]; out[1] += this.wp[c * 3 + 1]; out[2] += this.wp[c * 3 + 2]; }
  /** A palm target (chest space) -> where the WRIST goes (model space): a palm's length back along the way the hand points. */
  private palmTarget(p: Float64Array, dir: Float64Array, shoulder: number, out: Float64Array) {
    const b = this.b, wp = this.wp; this.chestPoint(p, out);
    // along the reach from the shoulder, turning to the action's own direction as that grows (a short one is a weak wish, fading in or out): never a switch
    let dx = out[0] - wp[shoulder * 3], dy = out[1] - wp[shoulder * 3 + 1], dz = out[2] - wp[shoulder * 3 + 2], l = Math.sqrt(dx * dx + dy * dy + dz * dz); if (l > 1e-6) { dx /= l; dy /= l; dz /= l; }
    const dl = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]), k = sm(0.02, 0.5, dl);
    if (k > 0) { qrot(b, 0, this.wq, J.chest * 4, dir[0], dir[1], dir[2]); dx = lerp(dx, b[0] / dl, k); dy = lerp(dy, b[1] / dl, k); dz = lerp(dz, b[2] / dl, k); }
    l = Math.sqrt(dx * dx + dy * dy + dz * dz); if (l > 1e-6) { out[0] -= (dx / l) * PALM; out[1] -= (dy / l) * PALM; out[2] -= (dz / l) * PALM; }
  }
  /**
   * Bring an action's hand targets into chest space, whatever frame it gave them in (the head, the other forearm, a
   * thigh, the floor). The frames are read from the pose as the last update left it, so a target that rides on a
   * moving bone trails it by one frame: nothing anyone can see, and it keeps actions pure functions of their clock.
   */
  private resolve(o: ActionOut) {
    const wp = this.wp, wq = this.wq, c = J.chest, a = this.a, qc = this.q0; qset(qc, 0, -wq[c * 4], -wq[c * 4 + 1], -wq[c * 4 + 2], wq[c * 4 + 3]);
    for (let i = 0; i < 2; i++) {
      const f = i ? o.frameR : o.frameL; if (f === c || !(f >= -1 && f < N)) continue;
      const p = i ? o.R : o.L, on = i ? o.onR : o.onL;
      if (f >= 0) {
        qrot(a, 0, wq, f * 4, p[0], p[1], p[2]);
        if (on >= 0 && on < N) { const at = i ? o.atR : o.atL, b = this.b; qrot(b, 0, wq, on * 4, at[0], at[1], at[2]); a[0] += wp[on * 3] + b[0]; a[1] += wp[on * 3 + 1] + b[1]; a[2] += wp[on * 3 + 2] + b[2]; } // measured from a point on another bone
        else { a[0] += wp[f * 3]; a[1] += wp[f * 3 + 1]; a[2] += wp[f * 3 + 2]; }
      } else { a[0] = p[0]; a[1] = p[1]; a[2] = p[2]; }
      qrot(p, 0, qc, 0, a[0] - wp[c * 3], a[1] - wp[c * 3 + 1], a[2] - wp[c * 3 + 2]);
      for (let k = 0; k < 3; k++) { const v = k === 0 ? (i ? o.dirR : o.dirL) : k === 1 ? (i ? o.offR : o.offL) : i ? o.axisR : o.axisL; if (f >= 0) qrot(a, 0, wq, f * 4, v[0], v[1], v[2]); else { a[0] = v[0]; a[1] = v[1]; a[2] = v[2]; } qrot(v, 0, qc, 0, a[0], a[1], a[2]); }
    }
    o.frameL = o.frameR = c; o.onL = o.onR = -1;
  }
  /**
   * Where a seated hand rests (model space, seat surface at y = 0): on the wheel, the bars, the sticks, the gun's
   * grips or the lap. These are sensible places for a seat of the body's own size; a vehicle that knows where its
   * real controls are overrides them with setHand.
   */
  private seatHand(i: number, inp: AnimInput, out: Float64Array) {
    const side = i ? 1 : -1, seat = inp.seat;
    if (seat === 'driver') { const a = clamp(inp.steer, -1, 1) * 1.3 || 0, cx = side * 0.085, c = Math.cos(a), s = Math.sin(a); out[0] = cx * c; out[1] = 0.285 - cx * s; out[2] = -0.235; } // ten-to-two on a wheel that turns with the steering
    else if (seat === 'rider') { const a = clamp(inp.steer, -1, 1) * 0.45 || 0, c = Math.cos(a), s = Math.sin(a); out[0] = side * 0.135 * c; out[1] = 0.2; out[2] = -0.3 + side * 0.135 * s; } // wide bars, well forward, turning about the steering head
    else if (seat === 'pilot') { // cyclic between the knees, collective by the left hip
      if (i) { out[0] = 0.02 + 0.035 * (clamp(inp.stickX ?? 0, -1, 1) || 0); out[1] = 0.2; out[2] = -0.2 - 0.035 * (clamp(inp.stickY ?? 0, -1, 1) || 0); }
      else { const l = clamp(inp.collective ?? 0.3, 0, 1) || 0; out[0] = -0.17; out[1] = 0.11 + 0.075 * l; out[2] = -0.085 + 0.03 * l; }
    } else if (seat === 'gunner') { // spade grips behind the pivot of a gun mounted in front of the chest: they swing the opposite way to the barrel
      const yaw = clamp(this.sp[S_AIMYAW], -0.85, 0.85), pt = clamp(this.sp[S_PITCH], -0.7, 0.5), b = this.b;
      qeuler(this.q1, 0, pt, yaw, 0); qrot(b, 0, this.q1, 0, side * 0.075, -0.015, 0.105); out[0] = b[0]; out[1] = 0.335 + b[1]; out[2] = -0.285 + b[2];
    } else { out[0] = side * 0.1; out[1] = 0.15; out[2] = -0.14; } // hands on the thighs
  }
  /**
   * Sit: the origin is the seat surface under the hips. Knees up and feet down in front for a car or a cockpit seat
   * (the driver's and the pilot's a little further out, on the pedals), astride with the feet back on the pegs for a
   * motorcycle. Runs before the torso is posed.
   */
  private sitDown(inp: AnimInput, w: number) {
    const S = this.seatPose, sq = S.q, P = this.pose, seat = inp.seat, rider = seat === 'rider', pedals = seat === 'driver' || seat === 'pilot';
    S.root[0] = 0; S.root[1] = 0.088; S.root[2] = 0.03; qeuler(sq, 0, rider ? -0.2 : 0.14, 0, 0);
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, t = (i ? J.thigh_r : J.thigh_l) * 4;
      if (rider) { qeuler(sq, t, 1.25, -side * 0.1, side * 0.38); qaxis(sq, t + 4, -1, 0, 0, 1.7); qeuler(sq, t + 8, 0.5, 0, 0); }
      else { qeuler(sq, t, pedals ? 1.4 : 1.36, -side * 0.16, 0); qaxis(sq, t + 4, -1, 0, 0, pedals ? (i ? 0.78 : 0.95) : 1.22); qeuler(sq, t + 8, pedals ? 0.32 : 0.1, 0, 0); }
    }
    P.root[0] = lerp(P.root[0], S.root[0], w); P.root[1] = lerp(P.root[1], S.root[1], w); P.root[2] = lerp(P.root[2], S.root[2], w);
    qslerp(P.q, 0, P.q, 0, sq, 0, w); for (let k = J.thigh_l * 4; k < N * 4; k += 4) qslerp(P.q, k, P.q, k, sq, k, w);
  }
  private blend(to: Pose, w: number) {
    const P = this.pose; for (let k = 0; k < 3; k++) P.root[k] = lerp(P.root[k], to.root[k], w);
    for (let k = 0; k < N * 4; k += 4) qslerp(P.q, k, P.q, k, to.q, k, w);
  }
}
