/**
 * The action library: everything the figure does besides walking, aiming and sitting.
 *
 * An action is a pure function of its progress t (0..1) that fills in an ActionOut. Two kinds share that one shape:
 *
 *  - upper-body actions (bandage, drink, smoke, throw, buy ...) say where the hands go, what they hold, how the torso
 *    and head move and whether the weapon is put away. The animator lays that over whatever the legs are doing, with
 *    the same arm IK as a weapon grip, so every one of them works standing, walking, crouched or in cover;
 *  - whole-body clips (roll, dive, knock-down, get-up ...; rig/fullbody.ts) write a complete pose and set `full`.
 *
 * The caller owns the clock: Character.setAction(name, t) every frame (so a 3.0 s bandage is elapsed / 3, and an
 * interrupted one simply stops being set), or Character.play(name) to let the character run it. The animator
 * cross-fades between whatever was playing and whatever is playing now, so actions can follow each other
 * (drink -> burp -> throw_can, trip -> ko_front -> getup_front) without the body snapping.
 *
 * Hand targets are PALM positions in a bone's frame (`frameL` / `frameR`: the chest unless the action says otherwise;
 * the head for anything that goes to the mouth, the other forearm for the bandage, -1 for model space; the injection
 * measures from a point on the thigh in the pelvis's frame, see `on` / `at`). In chest space +X is the character's right, +Y up along the spine, -Z forward; the shoulders are at
 * (+-0.18, 0.085, 0), "in front of the belly" is about (0, -0.05, -0.17). In head space the mouth is MOUTH.
 * The animator re-uses its ActionOut objects: never keep a reference to one.
 *
 * ACTION_INFO[name] carries what a game needs besides the pose: the default length, the named moments (`marks`: the
 * frame a can leaves the hand, each gulp, the exhale), which prop is in which hand and when, and blend times.
 */
import { J, Pose, makePose, copyPose, N, qslerp } from './skeleton';

export type PropName = 'can' | 'glass' | 'food' | 'cigarette' | 'lighter' | 'roll' | 'knife' | 'cash' | 'syringe' | 'grenade';
export interface ActionOut {
  /** 0..1: how much each hand leaves what it was doing for the target below */
  wL: number; wR: number;
  /** palm targets, in the frame named by frameL / frameR */
  L: Float64Array; R: Float64Array;
  /** bone index whose frame the hand's target, direction, prop offset and prop axis are given in; -1 = model space */
  frameL: number; frameR: number;
  /**
   * Optional: measure the target from a point on ANOTHER bone (`on`, a bone index; -1 = not used) instead of from the frame's own joint: the
   * point `at`, in that bone's frame. The frame still gives the directions. For a hand that has to end ON a limb that swings (the needle in a
   * running thigh): the end point rides the limb, while the long reach to it is measured in a frame that holds still (the pelvis), so the swing
   * of the limb does not throw the hand about.
   */
  onL: number; onR: number; atL: Float64Array; atR: Float64Array;
  /** direction the hand points (wrist -> knuckles); leave zero to continue the line of the forearm */
  dirL: Float64Array; dirR: Float64Array;
  /** where each elbow is pushed towards, CHEST space whatever the frame; leave zero for the default (down and out) */
  poleL: Float64Array; poleR: Float64Array;
  /** the thing in each hand: its centre relative to the palm, and the way its long axis points (zero: along the hand) */
  offL: Float64Array; offR: Float64Array; axisL: Float64Array; axisR: Float64Array;
  /** extra pitch (+ = lean back), yaw (+ = turn left) and roll (+ = tilt left), radians, spread over spine and chest */
  torso: Float64Array;
  /** the same for neck and head together */
  head: Float64Array;
  /** pelvis shift, model space, body heights (x right, y up, z back): a dip, a step back */
  root: Float64Array;
  /** extra crouch, 0..1 */
  crouch: number;
  /** 0 = weapon stays in the trigger hand, 1 = it is put away (hidden) for the duration */
  stow: number;
  /** 0..1: how much of the whole body is replaced by `pose` (local rotations + pelvis position) */
  full: number; pose: Pose;
  /** prop state: bandage wound on (0..1), cigarette ember (0 = unlit .. 1 = a hard drag), lighter flame (0..1) */
  wrap: number; glow: number; flame: number;
  /** 0..1: the cigarette is in the lips (filter at MOUTH, pointing along LIPS) rather than wherever the hand is */
  lips: number;
}
export type ActionFn = (t: number, out: ActionOut) => void;
export interface ActionMark { t: number; name: string }
export interface ActionProp { prop: PropName; /** 0 = left hand, 1 = right */ hand: 0 | 1; from: number; to: number }
export interface ActionInfo {
  name: string; fn: ActionFn;
  /** default length in seconds for a 1.7 m body (Character.play); with setAction the caller's clock is the length */
  seconds: number;
  /** true: Character.play stretches `seconds` by the scale law (a giant rolls slowly); false: a fixed game rule (the 3.0 s bandage) */
  scaled: boolean;
  /** named moments, in progress order. Each is reported once every time the clock passes it (Animator.events, Character.onEvent). */
  marks: readonly ActionMark[];
  props: readonly ActionProp[];
  /** real seconds to blend in from, and out to, whatever else the body is doing */
  blendIn: number; blendOut: number;
  /** what Character.play does when the clock runs out: let go, stay on the last frame, or start again */
  after: 'end' | 'hold' | 'loop';
  /** a whole-body clip: the legs belong to the action, not to the gait */
  body: boolean;
  /** a sequence of other actions (registerSequence): the outer progress from..to plays `info` from t0 to t1. Empty for a plain action. */
  parts: readonly { info: ActionInfo; from: number; to: number; t0: number; t1: number }[];
}

export function makeActionOut(): ActionOut {
  const v = () => new Float64Array(3);
  return { wL: 0, wR: 0, L: v(), R: v(), frameL: J.chest, frameR: J.chest, onL: -1, onR: -1, atL: v(), atR: v(), dirL: v(), dirR: v(), poleL: v(), poleR: v(), offL: v(), offR: v(), axisL: v(), axisR: v(),
    torso: v(), head: v(), root: v(), crouch: 0, stow: 0, full: 0, pose: makePose(), wrap: 0, glow: 0, flame: 0, lips: 0 };
}
export function resetActionOut(o: ActionOut) {
  o.wL = o.wR = o.crouch = o.stow = o.full = o.wrap = o.glow = o.flame = o.lips = 0; o.frameL = o.frameR = J.chest; o.onL = o.onR = -1; o.atL.fill(0); o.atR.fill(0);
  o.L.fill(0); o.R.fill(0); o.dirL.fill(0); o.dirR.fill(0); o.poleL.fill(0); o.poleR.fill(0); o.offL.fill(0); o.offR.fill(0); o.axisL.fill(0); o.axisR.fill(0); o.torso.fill(0); o.head.fill(0); o.root.fill(0);
}
export function copyActionOut(o: ActionOut, a: ActionOut) {
  o.wL = a.wL; o.wR = a.wR; o.crouch = a.crouch; o.stow = a.stow; o.full = a.full; o.wrap = a.wrap; o.glow = a.glow; o.flame = a.flame; o.lips = a.lips; o.frameL = a.frameL; o.frameR = a.frameR; o.onL = a.onL; o.onR = a.onR; o.atL.set(a.atL); o.atR.set(a.atR);
  o.L.set(a.L); o.R.set(a.R); o.dirL.set(a.dirL); o.dirR.set(a.dirR); o.poleL.set(a.poleL); o.poleR.set(a.poleR); o.offL.set(a.offL); o.offR.set(a.offR); o.axisL.set(a.axisL); o.axisR.set(a.axisR);
  o.torso.set(a.torso); o.head.set(a.head); o.root.set(a.root); copyPose(o.pose, a.pose);
}
const mix3 = (o: Float64Array, a: Float64Array, b: Float64Array, k: number) => { o[0] = a[0] + (b[0] - a[0]) * k; o[1] = a[1] + (b[1] - a[1]) * k; o[2] = a[2] + (b[2] - a[2]) * k; };
/**
 * o = a faded into b by f (0..1). Hand targets are mixed by how much each side actually uses the hand, so a hand that
 * one side leaves alone goes straight to (or stays at) the other side's target instead of passing through nowhere.
 * Both must already be in chest space (the animator resolves the frames first). o may be neither a nor b.
 */
export function mixActionOut(o: ActionOut, a: ActionOut, b: ActionOut, f: number) {
  const g = 1 - f; let wa = a.wL * g, wb = b.wL * f, k = wa + wb > 1e-9 ? wb / (wa + wb) : f;
  o.wL = wa + wb; mix3(o.L, a.L, b.L, k); mix3(o.dirL, a.dirL, b.dirL, k); mix3(o.poleL, a.poleL, b.poleL, k); mix3(o.offL, a.offL, b.offL, k); mix3(o.axisL, a.axisL, b.axisL, k);
  wa = a.wR * g; wb = b.wR * f; k = wa + wb > 1e-9 ? wb / (wa + wb) : f;
  o.wR = wa + wb; mix3(o.R, a.R, b.R, k); mix3(o.dirR, a.dirR, b.dirR, k); mix3(o.poleR, a.poleR, b.poleR, k); mix3(o.offR, a.offR, b.offR, k); mix3(o.axisR, a.axisR, b.axisR, k);
  mix3(o.torso, a.torso, b.torso, f); mix3(o.head, a.head, b.head, f); mix3(o.root, a.root, b.root, f);
  o.crouch = a.crouch * g + b.crouch * f; o.stow = a.stow * g + b.stow * f; o.wrap = b.wrap; o.glow = a.glow * g + b.glow * f; o.flame = b.flame; o.lips = a.lips * g + b.lips * f; o.frameL = o.frameR = J.chest; o.onL = o.onR = -1;
  wa = a.full * g; wb = b.full * f; k = wa + wb > 1e-9 ? wb / (wa + wb) : f; o.full = wa + wb;
  if (o.full > 0) { const P = o.pose, A = a.pose, B = b.pose; mix3(P.root, A.root, B.root, k); for (let i = 0; i < N * 4; i += 4) qslerp(P.q, i, A.q, i, B.q, i, k); }
}

export const ACTIONS: Record<string, ActionFn> = Object.create(null);
export const ACTION_INFO: Record<string, ActionInfo> = Object.create(null);
/**
 * Add or replace an action. The function must not allocate: it runs every frame while the action plays.
 * `info` is optional: an action registered with just a function lasts a second, has no props and no marks.
 */
export function registerAction(name: string, fn: ActionFn, info: Partial<Omit<ActionInfo, 'name' | 'fn'>> = {}) {
  ACTIONS[name] = fn;
  ACTION_INFO[name] = { name, fn, seconds: info.seconds ?? 1, scaled: info.scaled ?? true, marks: [...(info.marks ?? [])].sort((a, b) => a.t - b.t), props: info.props ?? [], blendIn: info.blendIn ?? 0.12, blendOut: info.blendOut ?? 0.18, after: info.after ?? 'end', body: info.body ?? false, parts: [] };
}
/**
 * An action made of other actions played one after another: [name, seconds, from, to] (from / to default to the whole
 * of it). The animator cross-fades at each join, the marks of the parts are carried over to the sequence's own clock,
 * and the props are those of whichever part is playing.
 */
export function registerSequence(name: string, parts: readonly (readonly [string, number, number?, number?])[], info: Partial<Pick<ActionInfo, 'scaled' | 'after'>> = {}) {
  const total = parts.reduce((s, p) => s + p[1], 0), marks: ActionMark[] = [], ps: ActionInfo['parts'][number][] = []; let at = 0;
  for (const [n, secs, t0 = 0, t1 = 1] of parts) {
    const sub = ACTION_INFO[n], from = at / total, to = (at + secs) / total; if (!sub) throw new Error('registerSequence: no action ' + n);
    for (const m of sub.marks) if (m.t >= t0 && m.t <= t1) marks.push({ t: from + ((m.t - t0) / (t1 - t0)) * (to - from), name: m.name });
    ps.push({ info: sub, from, to, t0, t1 }); at += secs;
  }
  const first = ps[0].info, last = ps[ps.length - 1].info;
  ACTIONS[name] = (t, o) => { let k = 0; while (k < ps.length - 1 && t >= ps[k].to) k++; const p = ps[k]; p.info.fn(p.t0 + ((t - p.from) / (p.to - p.from)) * (p.t1 - p.t0), o); }; // without the animator's cross-fade: for tools
  ACTION_INFO[name] = { name, fn: ACTIONS[name], seconds: total, scaled: info.scaled ?? false, marks, props: [], blendIn: first.blendIn, blendOut: last.blendOut, after: info.after ?? 'end', body: first.body, parts: ps };
}
/** Where in an action something happens (0..1), or -1: ACTION_INFO.throw_knife 'release' -> the frame to spawn the knife on. */
export function markTime(action: string, mark: string): number { const m = ACTION_INFO[action]?.marks.find((k) => k.name === mark); return m ? m.t : -1; }

// ------------------------------------------------------------------ helpers
export const sm = (a: number, b: number, x: number) => { const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a); return t * t * (3 - 2 * t); };
/** up between a and b, down between c and d */
const hill = (a: number, b: number, c: number, d: number, x: number) => sm(a, b, x) * (1 - sm(c, d, x));
/** a quick bump centred on c, half-width w */
const beat = (c: number, w: number, x: number) => { const u = (x - c) / w; return u <= -1 || u >= 1 ? 0 : (1 - u * u) * (1 - u * u); };
const set = (v: Float64Array, x: number, y: number, z: number) => { v[0] = x; v[1] = y; v[2] = z; };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** v = a + (b - a) * t */
const to = (v: Float64Array, ax: number, ay: number, az: number, bx: number, by: number, bz: number, t: number) => { v[0] = ax + (bx - ax) * t; v[1] = ay + (by - ay) * t; v[2] = az + (bz - az) * t; };
/** move v on towards (x, y, z) by t: chains of these make a path through several points */
const on = (v: Float64Array, x: number, y: number, z: number, t: number) => { v[0] += (x - v[0]) * t; v[1] += (y - v[1]) * t; v[2] += (z - v[2]) * t; };
const TAU = Math.PI * 2;

/** the mouth in head space (head joint = base of the skull): a puff of smoke starts here, a can's rim goes here */
export const MOUTH: readonly [number, number, number] = [0.006, 0.058, -0.155];
const MX = MOUTH[0], MY = MOUTH[1], MZ = MOUTH[2];
/** the way a cigarette sticks out of the mouth, head space, unit: forward, drooping a little, towards the hand that holds it */
export const LIPS: readonly [number, number, number] = [0.0995, -0.1194, -0.9879];
/** length of the cigarette, filter to ember (the prop is built to this) */
export const CIG = 0.094;

// ------------------------------------------------------------------ bandage
/** How many times the bandage goes round the forearm, and the stretch of forearm it covers (forearm frame: the elbow is the origin, the wrist is at y = -0.15). */
export const BANDAGE = { turns: 4, y0: -0.05, y1: -0.122, radius: 0.0545, width: 0.03 } as const;
/**
 * Share of the bandage that is on the arm at progress t. Monotonic: the strip mesh, the winding hand and a test all
 * read this one function, so an interrupted bandage shows exactly as much cloth as the time that was put in.
 */
export function bandageWrap(t: number): number { return t <= 0.09 ? 0 : t >= 0.93 ? 1 : (t - 0.09) / 0.84; }
// The left forearm is held across the belly; the right hand carries the roll round and round it, working from the
// elbow end towards the wrist. The last beat pats the end down. 3.0 s by game rule (wounds.bandage.seconds).
registerAction('bandage', (t, o) => {
  const hold = hill(0, 0.08, 0.975, 1, t), w = bandageWrap(t), end = sm(0.93, 0.95, t), a = -0.9 + w * TAU * BANDAGE.turns + 0.75 * end, pat = beat(0.951, 0.012, t) + beat(0.968, 0.012, t);
  o.wL = hold; o.wR = hold; o.stow = 1; o.wrap = w;
  set(o.L, 0.03, -0.035 + 0.006 * Math.sin(a), -0.21); set(o.poleL, -0.55, -0.8, 0.25); set(o.dirL, 0.75, 0.35, -0.55);
  // right hand: on a circle round the left forearm, in that forearm's own frame, creeping along it with the cloth; the
  // roll rides between the palm and the arm. Last beat: the empty hand comes round to the top and presses the end down, twice
  const y = lerp(BANDAGE.y0, BANDAGE.y1, w) + 0.03 * end, r = 0.115 - 0.036 * end - 0.014 * pat, c = Math.cos(a), s = Math.sin(a);
  o.frameR = J.forearm_l; set(o.R, r * c, y - 0.004, r * s); set(o.offR, -0.04 * c, 0, -0.04 * s); set(o.axisR, 0, 1, 0); set(o.poleR, 0.75, -0.6, 0.3);
  set(o.torso, -0.14 * hold, 0.1 * hold, 0); set(o.head, -0.34 * hold, 0.12 * hold, 0);
}, { seconds: 3, scaled: false, blendIn: 0.16, blendOut: 0.22, props: [{ prop: 'roll', hand: 1, from: 0.03, to: 0.94 }],
  marks: [{ t: 0.09, name: 'wrap' }, { t: 0.3, name: 'wrap' }, { t: 0.51, name: 'wrap' }, { t: 0.72, name: 'wrap' }, { t: 0.93, name: 'done' }] });

// ------------------------------------------------------------------ drinking
/** raise 0..1 and tilt 0..1 of the drinking hand -> everything about the can. Head space: the can's rim stays on the mouth as the head tips back. */
function sip(o: ActionOut, raise: number, tilt: number, gulp: number) {
  o.frameR = J.head; const ax = 0, ay = lerp(0.97, -0.12, tilt), az = lerp(0.24, 0.99, tilt), l = Math.sqrt(ay * ay + az * az), uy = ay / l, uz = az / l; // the can's axis, bottom -> top
  // the can's centre: by the hip, then half a can below-and-in-front of the mouth along its own axis
  const cx = lerp(0.2, MX + 0.004, raise), cy = lerp(-0.42, MY - 0.062 * uy - 0.004, raise), cz = lerp(-0.1, MZ - 0.062 * uz - 0.012, raise);
  set(o.R, cx + 0.036, cy - 0.012, cz - 0.006); set(o.offR, -0.036, 0.012, 0.006); set(o.axisR, ax, uy, uz); set(o.dirR, -0.75, 0.45 + 0.2 * tilt, -0.2); set(o.poleR, 0.85, -0.45, 0.25);
  set(o.head, 0.36 * tilt + 0.05 * gulp, 0, 0); set(o.torso, 0.1 * tilt + 0.025 * gulp, 0, 0);
}
const drink: ActionFn = (t, o) => {
  const raise = hill(0, 0.24, 0.8, 1, t), tilt = hill(0.2, 0.38, 0.74, 0.86, t), gulp = beat(0.42, 0.07, t) + beat(0.56, 0.07, t) + beat(0.7, 0.07, t);
  o.wR = hill(0, 0.07, 0.94, 1, t); o.stow = 1; sip(o, raise, tilt, gulp); o.root[1] = 0.006 * gulp;
};
const GULPS: ActionMark[] = [{ t: 0.42, name: 'gulp' }, { t: 0.56, name: 'gulp' }, { t: 0.7, name: 'gulp' }];
// Can to the mouth, head back, three gulps, can down again (it stays in the hand: burp and throw_can follow).
registerAction('drink', drink, { seconds: 1.3, scaled: false, marks: GULPS, props: [{ prop: 'can', hand: 1, from: 0.03, to: 2 }] });
// The same from a short glass (the bar): the glass is put down, not thrown.
registerAction('drink_glass', drink, { seconds: 1.6, scaled: false, marks: GULPS, props: [{ prop: 'glass', hand: 1, from: 0.03, to: 0.97 }] });
// Food from the gas station: three bites.
registerAction('eat', (t, o) => {
  const raise = hill(0, 0.2, 0.86, 1, t), bite = beat(0.3, 0.08, t) + beat(0.52, 0.08, t) + beat(0.74, 0.08, t), chew = Math.sin(t * TAU * 9) * hill(0.3, 0.4, 0.9, 1, t);
  o.wR = hill(0, 0.07, 0.94, 1, t); o.stow = 1; o.frameR = J.head;
  to(o.R, 0.2, -0.42, -0.1, MX + 0.03, MY - 0.07 + 0.035 * bite, MZ - 0.075 + 0.03 * bite, raise); set(o.offR, -0.022, 0.03, 0.01); set(o.axisR, 0.1, 0.5, 0.86); set(o.dirR, -0.6, 0.6, -0.1); set(o.poleR, 0.85, -0.45, 0.25);
  set(o.head, -0.1 * raise - 0.12 * bite + 0.025 * chew, 0, 0.03 * chew); set(o.torso, -0.04 * bite, 0, 0);
}, { seconds: 2, scaled: false, marks: [{ t: 0.3, name: 'bite' }, { t: 0.52, name: 'bite' }, { t: 0.74, name: 'bite' }], props: [{ prop: 'food', hand: 1, from: 0.03, to: 0.8 }] });
// The burp: chest fills, then heaves, the head comes forward and the shoulders drop. The can waits by the ribs.
const burp: ActionFn = (t, o) => {
  const fill = hill(0, 0.3, 0.38, 0.5, t), heave = hill(0.34, 0.5, 0.62, 1, t);
  o.wR = 1; o.stow = 1; set(o.R, 0.17, -0.13 + 0.03 * fill, -0.15); set(o.axisR, 0, 1, 0); set(o.dirR, -0.3, 0.2, -0.9); set(o.poleR, 0.7, -0.6, 0.4);
  set(o.torso, 0.14 * fill - 0.2 * heave, 0, 0); set(o.head, 0.1 * fill - 0.34 * heave, 0, 0.05 * heave); o.root[1] = 0.012 * fill - 0.014 * heave;
};
registerAction('burp', burp, { seconds: 0.5, scaled: false, marks: [{ t: 0.4, name: 'burp' }], props: [{ prop: 'can', hand: 1, from: -1, to: 2 }] });

// ------------------------------------------------------------------ throwing
/**
 * An overarm throw with the right hand: wind up behind the ear with the chest turned away, whip through with the
 * whole trunk, let go with the arm out in front (the 'release' mark), follow through across the body.
 * `rel` is the progress at which the hand lets go; the thing's long axis points back at the wind-up and forward at release.
 */
function overarm(t: number, o: ActionOut, rel: number, heavy: number) {
  const wind = sm(0, rel * 0.62, t), whip = sm(rel * 0.66, rel + 0.03, t), follow = sm(rel, rel + 0.2, t), back = sm(rel + 0.22, 1, t), live = (1 - back);
  o.wR = sm(0, 0.1, t) * live; o.stow = 1;
  // hand: up and back outside the shoulder with the forearm upright (as far as a shoulder turns), over the top, out in front, down across the body
  // cocked: elbow out to the side at shoulder height, forearm upright, wrist laid back (a shoulder turns no further: the chest's own turn takes the hand back)
  set(o.R, 0.1, -0.1, -0.16); on(o.R, 0.32, 0.285 + 0.01 * heavy, 0.034, wind); const arc = Math.sin(wind * Math.PI); o.R[0] += 0.1 * arc; o.R[1] -= 0.02 * arc; o.R[2] -= 0.07 * arc; // out round the shoulder, not through it
  on(o.R, 0.13, 0.15, -0.29, whip); o.R[1] += 0.05 * Math.sin(whip * Math.PI); on(o.R, -0.02, -0.1, -0.25, follow);
  set(o.dirR, 0.05, 0.6, -0.5); on(o.dirR, -0.05, 0.75, 0.66, wind); on(o.dirR, 0, 0.3, -0.95, whip); on(o.dirR, -0.2, -0.75, -0.6, follow); set(o.axisR, o.dirR[0], o.dirR[1], o.dirR[2]); set(o.poleR, 0.8, -0.6, -0.1 + 0.4 * follow);
  // the off arm reaches out at the target as a counterweight, then tucks in as the throw comes through
  o.wL = 0.75 * wind * (1 - follow) * live; set(o.L, -0.1, 0.03, -0.27); on(o.L, -0.12, -0.08, -0.14, whip); set(o.poleL, -0.6, -0.7, 0.3);
  const through = whip * (1 - 0.55 * follow) * live, load = wind * (1 - whip);
  set(o.torso, 0.16 * load - 0.34 * through, -0.6 * load + 0.62 * through, -0.08 * load + 0.08 * through); set(o.head, -0.06 * load + 0.1 * through, 0.4 * load - 0.3 * through, 0);
  o.root[1] = -0.02 * load - 0.015 * through; o.root[2] = 0.025 * load - 0.03 * through; o.crouch = 0.12 * load;
}
const REL_KNIFE = 0.5, REL_CAN = 0.52;
// The grenade throw: the grenade is in the fist from the wind-up to 'release' (the game spawns the live one there), then the hand is empty.
registerAction('throw', (t, o) => overarm(t, o, 0.5, 0.2), { seconds: 0.6, marks: [{ t: 0.5, name: 'release' }], props: [{ prop: 'grenade', hand: 1, from: -1, to: 0.5 }] });
// Throwing knife: held by the handle, blade back over the shoulder, gone at 'release'.
registerAction('throw_knife', (t, o) => overarm(t, o, REL_KNIFE, 0), { seconds: 0.55, marks: [{ t: REL_KNIFE, name: 'release' }], props: [{ prop: 'knife', hand: 1, from: 0.04, to: REL_KNIFE }] });
// The empty can, thrown the same way: the game spawns the real can on 'release'.
registerAction('throw_can', (t, o) => overarm(t, o, REL_CAN, 0.4), { seconds: 0.65, marks: [{ t: REL_CAN, name: 'release' }], props: [{ prop: 'can', hand: 1, from: -1, to: REL_CAN }] });
// Gulp, burp, throw in one go (energy drink): 1.2 s + 0.5 s + 0.65 s by the game's numbers. 'release' is the frame the can leaves the hand.
registerSequence('drink_can', [['drink', 1.2, 0, 0.93], ['burp', 0.5], ['throw_can', 0.65]]);

// ------------------------------------------------------------------ smoking
/**
 * The right hand with the cigarette: `up` 0 = held by the ribs, 1 = at the mouth. Head space, so a tipped head keeps
 * it in the lips. The fist is UNDER the cigarette (pinched on top of the knuckles), so the whole length of it shows.
 */
function cig(o: ActionOut, up: number, w: number) {
  o.frameR = J.head; o.wR = w; o.stow = 1; o.lips = sm(0.8, 1, up);
  const fx = lerp(0.19, MX, up), fy = lerp(-0.31, MY, up), fz = lerp(-0.2, MZ, up), px = lerp(0, 0.022, up), py = lerp(-0.047, -0.054, up), pz = lerp(0.028, -0.042, up); // the filter end, and the palm relative to it
  set(o.R, fx + px, fy + py, fz + pz); set(o.offR, -px, -py, -pz); set(o.axisR, lerp(0.1, LIPS[0], up), lerp(0.72, LIPS[1], up), lerp(-0.68, LIPS[2], up));
  set(o.dirR, lerp(-0.1, -0.5, up), lerp(0.35, 0.8, up), lerp(-0.9, -0.15, up)); set(o.poleR, 0.75, -0.6, 0.3);
}
// where the end of the cigarette is when it is in the mouth (head space)
const TIPX = MX + LIPS[0] * CIG, TIPY = MY + LIPS[1] * CIG, TIPZ = MZ + LIPS[2] * CIG;
/** The left hand with the lighter under the end of the cigarette: `up` 0 = down by the hip, 1 = at the face. The lighter stands out of the top of the fist, its wick just under the tip. */
function lighter(o: ActionOut, up: number) {
  o.frameL = J.head; o.wL = sm(0, 0.25, up);
  to(o.L, -0.19, -0.42, -0.1, TIPX - 0.012, TIPY - 0.058 - 0.042, TIPZ + 0.006, up); set(o.offL, 0.012, 0.042, -0.006); set(o.axisL, 0, 1, 0); set(o.dirL, 0.65, 0.7, -0.1); set(o.poleL, -0.75, -0.6, 0.3);
}
// Take one out, put it in the mouth, light it behind a cupped hand, first drag, lower it, breathe out. Ends in the smoke_hold pose.
registerAction('smoke', (t, o) => {
  const up = sm(0.1, 0.22, t), down = sm(0.68, 0.8, t), cup = hill(0.24, 0.31, 0.47, 0.54, t), lit = sm(0.4, 0.44, t), drag = hill(0.54, 0.6, 0.64, 0.7, t), puff = hill(0.82, 0.86, 0.92, 1, t);
  cig(o, up * (1 - down), sm(0, 0.06, t));
  if (t < 0.16) on(o.R, 0.085, -0.12, -0.155, 1 - sm(0.08, 0.16, t)); // first to the chest pocket for the pack
  // the cigarette stays in the lips while the right hand shields the flame from the side
  if (cup > 0) { on(o.R, TIPX + 0.062, TIPY - 0.012, TIPZ + 0.012, cup); on(o.dirR, -0.25, 0.95, -0.1, cup); }
  lighter(o, hill(0.18, 0.31, 0.5, 0.64, t)); o.flame = hill(0.345, 0.37, 0.45, 0.49, t); o.glow = lit * (0.45 + 0.55 * drag);
  const hunch = hill(0.22, 0.34, 0.5, 0.62, t);
  set(o.head, -0.22 * hunch + 0.08 * drag + 0.22 * puff, -0.05 * hunch, 0); set(o.torso, -0.1 * hunch + 0.05 * drag + 0.06 * puff, 0, 0); o.root[1] = 0.008 * drag;
}, { seconds: 4.2, scaled: false, blendOut: 0.3, marks: [{ t: 0.36, name: 'flick' }, { t: 0.42, name: 'light' }, { t: 0.56, name: 'drag' }, { t: 0.85, name: 'exhale' }],
  props: [{ prop: 'cigarette', hand: 1, from: 0.09, to: 2 }, { prop: 'lighter', hand: 0, from: 0.2, to: 0.62 }] });
// Another drag: hand to the mouth, pull, lower, breathe out.
registerAction('smoke_drag', (t, o) => {
  const up = hill(0, 0.24, 0.5, 0.72, t), drag = hill(0.24, 0.3, 0.44, 0.52, t), puff = hill(0.7, 0.75, 0.84, 1, t);
  cig(o, up, 1); o.glow = 0.45 + 0.55 * drag; set(o.head, 0.08 * drag + 0.22 * puff, 0, 0); set(o.torso, 0.05 * drag + 0.05 * puff, 0, 0); o.root[1] = 0.008 * drag;
}, { seconds: 2.2, scaled: false, blendIn: 0.2, blendOut: 0.3, marks: [{ t: 0.26, name: 'drag' }, { t: 0.74, name: 'exhale' }], props: [{ prop: 'cigarette', hand: 1, from: -1, to: 2 }] });
// Between drags: the cigarette held by the ribs, a slow sway. Loops.
registerAction('smoke_hold', (t, o) => {
  const s = Math.sin(t * TAU); cig(o, 0, 1); o.R[1] += 0.008 * s; o.glow = 0.42 + 0.06 * Math.sin(t * TAU * 5); set(o.head, 0.02 * s, 0.05 * Math.sin(t * TAU + 1), 0);
}, { seconds: 4, scaled: false, after: 'loop', blendIn: 0.25, blendOut: 0.3, props: [{ prop: 'cigarette', hand: 1, from: -1, to: 2 }] });
// A coughing fit: doubled over, fist to the mouth, three hacks, the cigarette held out of the way. About a second; play it again for a longer fit.
registerAction('cough', (t, o) => {
  const over = hill(0, 0.16, 0.8, 1, t), hack = beat(0.26, 0.09, t) + beat(0.48, 0.09, t) + beat(0.7, 0.09, t);
  o.stow = 1; o.wL = over; o.frameL = J.head; set(o.L, MX - 0.03, MY - 0.045, MZ - 0.05); set(o.dirL, 0.7, 0.65, 0.1); set(o.poleL, -0.7, -0.65, 0.3);
  o.wR = over; set(o.R, 0.25, -0.17, -0.1); set(o.offR, 0, 0.04, -0.035); set(o.axisR, 0.35, 0.45, -0.82); set(o.dirR, 0.3, -0.2, -0.9); set(o.poleR, 0.8, -0.3, 0.5); o.glow = 0.4;
  set(o.torso, -0.42 * over - 0.2 * hack, 0.06 * over, 0); set(o.head, -0.3 * over - 0.16 * hack, 0, 0.04 * hack); o.crouch = 0.45 * over + 0.2 * hack; o.root[1] = -0.02 * over - 0.02 * hack; o.root[2] = 0.03 * over;
}, { seconds: 1, scaled: false, blendIn: 0.1, blendOut: 0.25, marks: [{ t: 0.26, name: 'cough' }, { t: 0.48, name: 'cough' }, { t: 0.7, name: 'cough' }], props: [{ prop: 'cigarette', hand: 1, from: -1, to: 2 }] });

// ------------------------------------------------------------------ counters, crates, the growth shot
// Reach forward across a counter and take something ('take'). Also the generic "use".
registerAction('interact', (t, o) => {
  const reach = hill(0.05, 0.42, 0.56, 0.95, t), grab = beat(0.5, 0.1, t);
  // a real reach: the arm goes out straight from the shoulder, the shoulder goes after it (the chest turns and bows), and the weight follows on to the front foot
  o.wR = hill(0, 0.12, 0.88, 1, t); o.stow = 1; to(o.R, 0.13, -0.16, -0.14, 0.05, 0.04 - 0.03 * grab, -0.38, reach); set(o.dirR, -0.1, -0.25 * (1 - reach), -0.95); set(o.poleR, 0.8, -0.55, 0.2);
  o.wL = 0.5 * reach; set(o.L, -0.19, -0.12, 0.05); set(o.poleL, -0.6, -0.5, 0.6); // the other arm goes back as a counterweight
  set(o.torso, -0.46 * reach, 0.42 * reach, 0); set(o.head, 0.22 * reach, -0.3 * reach, 0); o.root[2] = -0.065 * reach; o.root[1] = -0.012 * reach; o.crouch = 0.12 * reach;
}, { seconds: 0.7, marks: [{ t: 0.5, name: 'take' }] });
// Pay at a counter: cash out and across ('pay': the notes leave the hand), then the hand comes back with the goods ('take').
registerAction('buy', (t, o) => {
  const offer = hill(0.08, 0.3, 0.4, 0.5, t), take = hill(0.52, 0.68, 0.76, 0.96, t), reach = Math.max(offer, take), nod = beat(0.46, 0.08, t);
  o.wR = hill(0, 0.1, 0.9, 1, t); o.stow = 1; to(o.R, 0.14, -0.2, -0.12, 0.06, 0.01, -0.33, reach); set(o.dirR, -0.1, 0.05 - 0.3 * take, -0.95); set(o.axisR, 0.25, 0.1, -0.95); set(o.offR, 0, 0.012, -0.03); set(o.poleR, 0.8, -0.55, 0.2);
  set(o.torso, -0.3 * reach, 0.3 * reach, 0); set(o.head, 0.12 * reach - 0.14 * nod, -0.2 * reach, 0); o.root[2] = -0.04 * reach;
}, { seconds: 1.4, marks: [{ t: 0.36, name: 'pay' }, { t: 0.72, name: 'take' }], props: [{ prop: 'cash', hand: 1, from: 0.06, to: 0.36 }] });
// Open a crate on the ground in front: drop into a crouch, both hands under the lid, heave it up and back, look in.
registerAction('crate', (t, o) => {
  const down = hill(0, 0.22, 0.82, 1, t), lift = sm(0.3, 0.52, t), strain = beat(0.36, 0.12, t), w = hill(0.04, 0.2, 0.8, 0.96, t);
  o.wL = o.wR = w; o.stow = 1; o.frameL = o.frameR = -1; o.crouch = down; o.root[1] = -0.105 * down + 0.02 * lift * down; o.root[2] = 0.02 * down;
  // the front edge of the lid, a third of a body in front of the feet: it swings up and away on its back hinge
  const y = 0.2 + 0.19 * lift, z = -0.29 - 0.05 * Math.sin(lift * Math.PI * 0.5) - 0.0;
  set(o.L, -0.105, y, z); set(o.R, 0.105, y, z); set(o.dirL, 0.25, -0.35 + 0.9 * lift, -0.9); set(o.dirR, -0.25, -0.35 + 0.9 * lift, -0.9); set(o.poleL, -0.8, -0.3, 0.5); set(o.poleR, 0.8, -0.3, 0.5);
  set(o.torso, (-0.3 + 0.2 * lift - 0.06 * strain) * down, 0, 0); set(o.head, (-0.25 + 0.1 * lift) * down, 0, 0);
}, { seconds: 1.2, scaled: false, blendIn: 0.15, blendOut: 0.25, marks: [{ t: 0.3, name: 'grab' }, { t: 0.52, name: 'open' }] });
// Growth shot: syringe up, jab it into the right thigh ('inject'), wince, plunger down, pull it out and drop it.
registerAction('inject', (t, o) => {
  const up = hill(0.04, 0.24, 0.3, 0.38, t), jab = sm(0.3, 0.38, t), out = sm(0.76, 0.86, t), wince = beat(0.42, 0.1, t), press = hill(0.42, 0.5, 0.7, 0.78, t);
  o.wR = hill(0, 0.1, 0.9, 1, t); o.stow = 1;
  // The needle goes into the front of the thigh half way down, from above, in front and outside. The syringe is held like a dagger: barrel and
  // needle stand out below the fist, so the fist stops a syringe-length short of the leg. The spot on the thigh rides the thigh (`on` / `at`), so
  // it is right standing, crouched or mid-stride; the fist's way to it is laid out in the pelvis's frame, which a running leg does not swing about
  // (measured in the thigh's own frame, a quarter of a body of reach was thrown through the shoulder at every stride and the arm jumped).
  const ax = -0.22, ay = -0.76, az = 0.61, d = lerp(0.25, 0.132 - 0.014 * press, jab * (1 - out));
  o.frameR = J.pelvis; o.onR = J.thigh_r; set(o.atR, 0.012, -0.085, -0.062);
  set(o.R, -ax * d + 0.06 * up, -ay * d + 0.1 * up, -az * d - 0.04 * up); set(o.axisR, ax, ay, az); set(o.offR, ax * 0.05, ay * 0.05, az * 0.05); set(o.dirR, ax, ay, az); set(o.poleR, 0.85, 0.1, 0.5);
  o.wL = 0.6 * hill(0.2, 0.36, 0.76, 0.9, t); o.frameL = J.thigh_l; set(o.L, -0.02, -0.07, -0.085); set(o.poleL, -0.8, -0.3, 0.4); // the other hand braces on the other knee
  const bend = hill(0.1, 0.34, 0.78, 0.96, t);
  set(o.torso, -0.26 * bend + 0.1 * wince, -0.16 * bend, -0.1 * bend); set(o.head, -0.3 * bend + 0.36 * wince, -0.26 * bend, 0); o.crouch = 0.3 * bend; o.root[1] = 0.015 * wince;
}, { seconds: 1, scaled: false, marks: [{ t: 0.38, name: 'inject' }, { t: 0.82, name: 'done' }], props: [{ prop: 'syringe', hand: 1, from: 0.04, to: 0.9 }] });

// ------------------------------------------------------------------ disarm
// Something knocked the weapon out of the hand: the arm is flung out and back, the body twists after it, the head
// follows the weapon. The weapon is hidden from the first frame (the game spawns the real one on the ground).
registerAction('disarm', (t, o) => {
  const fling = hill(0, 0.2, 0.42, 0.9, t), w = hill(0, 0.08, 0.7, 1, t);
  o.stow = 1; o.wR = w; to(o.R, 0.16, -0.08, -0.16, 0.42, 0.1, 0.08, fling); set(o.dirR, 0.85, 0.45, 0.2); set(o.poleR, 0.25, -0.85, 0.45);
  o.wL = 0.6 * w; set(o.L, -0.12, -0.02, -0.2); set(o.poleL, -0.7, -0.6, 0.3);
  set(o.torso, 0.12 * fling, -0.36 * fling, -0.1 * fling); set(o.head, 0.05 * fling, -0.42 * fling, 0); o.root[0] = -0.02 * fling; o.crouch = 0.15 * fling;
}, { seconds: 0.5, blendIn: 0.08, blendOut: 0.25, marks: [{ t: 0.02, name: 'drop' }] });
