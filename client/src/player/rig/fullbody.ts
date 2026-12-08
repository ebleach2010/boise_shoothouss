/**
 * Whole-body clips: dodge roll, dive, wall hit, knocked out, getting up, tripping. No three.js, no allocation per frame.
 *
 * These are the animation half of the active ragdoll the game is heading for: each is a short list of key poses on
 * the skeleton table, blended joint by joint, and then STOOD ON THE FLOOR by the body's own shape. A pose only says
 * how the joints are bent and which way up the pelvis is; ground() runs the skeleton forward, finds the lowest point
 * of the clay (a handful of spheres per bone, the same lumps the mesh is made of) and puts that on the floor, with the
 * centre of mass over the origin. So a tucked ball rolls on its back, a get-up rests on whichever of hands, knees and
 * feet are lowest, and nothing here knows a single absolute height. The game moves the body (roll speed, slide
 * friction); the pose is what a body moving like that looks like.
 *
 * Clip ends match: trip, dive and ko_front end / hold / start on the same face-down pose, wallhit_ko, ko_back and
 * getup_back on the same face-up one, and every get-up ends standing ready, so the game can chain them in any order
 * its state machine produces and the animator's cross-fade does the rest.
 *
 * Authoring conventions (see skeleton.ts): the body's own axes are +X right, +Y towards the head, -Z out of the
 * chest. Limbs are given as the DIRECTION the upper bone points in its parent's frame (hanging = 0,-1,0), a twist
 * about itself and a flex of the elbow / knee: the same swing-twist terms the joint limits are written in.
 */
import { N, J, BONES, BoneName, TAIL, Pose, makePose, copyPose, fk, qaxis, qarc, qeuler, qmul, qmulc, qrot, qslerp, qset, clampPose, clampJoint } from './skeleton';
import { ActionOut, registerAction, sm } from './actions';

// ------------------------------------------------------------------ the body's shape, for standing a pose on the floor
// Taken off the drawn mesh (body.ts), part by part: a rounded box is a small sphere in each corner, a capsule one at each end, a ring of clay
// (hat brim, cuffs, boot tops) is a ring here too. A test skins the real mesh and holds the two within a few millimetres of each other.
const SPH: number[] = []; const lump = (b: BoneName, x: number, y: number, z: number, r: number) => { SPH.push(J[b], x, y, z, r); };
const RNG: number[] = []; const hoop = (b: BoneName, x: number, y: number, z: number, nx: number, ny: number, nz: number, R: number, r: number) => { RNG.push(J[b], x, y, z, nx, ny, nz, R, r); };
/** lumps round an oval lying flat in the bone's frame: the rim of a lathed barrel, a ring that was squashed front to back */
const oval = (b: BoneName, y: number, rx: number, rz: number, r: number, n: number) => { for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; lump(b, rx * Math.cos(a), y, rz * Math.sin(a), r); } };
// hips: a flat-bottomed barrel (seat, the corner it sits on, its widest round, the jacket hem standing out over it)
oval('pelvis', -0.073, 0.05, 0.043, 0.013, 8); oval('pelvis', -0.05, 0.11, 0.094, 0.012, 12); oval('pelvis', -0.01, 0.132, 0.112, 0.012, 12); oval('pelvis', 0.017, 0.141, 0.121, 0.017, 12);
lump('spine', -0.02, 0.045, -0.01, 0.126); lump('spine', 0.02, 0.045, -0.01, 0.126); lump('chest', -0.02, 0.06, 0, 0.126); lump('chest', 0.02, 0.06, 0, 0.126); // belly, ribs
for (const x of [-1, 1]) { lump('chest', 0.059 * x, 0.066, 0.157, 0.039); lump('chest', 0.059 * x, -0.062, 0.157, 0.039); lump('chest', 0.063 * x, 0.063, 0.199, 0.012); lump('chest', 0.063 * x, 0.017, 0.199, 0.012); lump('chest', 0.065 * x, 0.128, 0.142, 0.034); lump('chest', 0.078 * x, 0.04, -0.112, 0.014); } // pack corners, flap corners, bedroll ends, the strap where it crosses the chest
lump('head', 0, 0.125, 0, 0.156); oval('head', 0.064, 0.132, 0.113, 0.03, 10); lump('head', 0, 0.102, -0.15, 0.024); lump('head', 0, 0.271, 0.014, 0.022); lump('head', -0.146, 0.112, 0.006, 0.022); lump('head', 0.146, 0.112, 0.006, 0.022); // skull, the jaw it widens into, nose, hat nub, ears
hoop('head', 0, 0.185, 0.002, 0, Math.cos(0.12), Math.sin(0.12), 0.143, 0.025); hoop('head', 0, 0.219, 0.002, 0, Math.cos(0.12), Math.sin(0.12), 0.09, 0.036); // the rolled brim, lower at the back; the shoulder of the hat's dome
for (const s of ['l', 'r'] as const) {
  const x = s === 'l' ? -1 : 1;
  lump(`clavicle_${s}`, 0.132 * x, -0.003, 0, 0.07); // shoulder pad
  lump(`upperarm_${s}`, 0, 0, 0, 0.06); lump(`upperarm_${s}`, 0, -0.1, 0, 0.056); lump(`forearm_${s}`, 0, 0, 0, 0.056); lump(`forearm_${s}`, 0, -0.085, 0, 0.051); hoop(`forearm_${s}`, 0, -0.138, 0, 0, 1, 0, 0.045, 0.014); // sleeve, cuff
  hoop(`hand_${s}`, 0, 0.006, 0, 0, 1, 0, 0.045, 0.014); lump(`hand_${s}`, 0, -0.047, -0.004, 0.047); lump(`hand_${s}`, 0, -0.06, -0.004, 0.041); lump(`hand_${s}`, -0.012 * x, -0.029, -0.04, 0.021); // the cuff again (it bends with the wrist), mitten, thumb
  lump(`thigh_${s}`, 0, -0.035, 0, 0.07); lump(`thigh_${s}`, 0, -0.135, 0, 0.07); for (const y of [-0.071, -0.109]) for (const z of [-0.028, 0.02]) lump(`thigh_${s}`, 0.067 * x, y, z, 0.013); // trouser leg, pocket
  lump(`shin_${s}`, 0, 0, 0, 0.062); lump(`shin_${s}`, 0, -0.08, 0, 0.061); lump(`shin_${s}`, 0, -0.135, 0.002, 0.061); hoop(`shin_${s}`, 0, -0.093, 0.002, 0, 1, 0, 0.058, 0.012); // knee, calf, boot shaft and its rolled top
  lump(`foot_${s}`, 0, 0.02, 0.002, 0.058); lump(`foot_${s}`, 0, -0.013, -0.1, 0.0445); // ankle, toe cap
  for (const fx of [-1, 1]) { lump(`foot_${s}`, 0.013 * fx, -0.014, -0.1005, 0.034); lump(`foot_${s}`, 0.013 * fx, -0.014, 0.0205, 0.034); lump(`foot_${s}`, 0.04 * fx, -0.05, -0.13, 0.01); lump(`foot_${s}`, 0.04 * fx, -0.05, 0.05, 0.01); } // boot, and the four corners of the sole
}
/** The clay as spheres: 5 numbers each (bone, x, y, z in the bone's frame, radius). A ragdoll can use the same list. */
export const BODY_SPHERES = Float64Array.from(SPH); const NS = BODY_SPHERES.length / 5;
/** ... and as rings: 9 numbers each (bone, centre x y z, unit axis x y z, ring radius, thickness radius), all in the bone's frame. */
export const BODY_RINGS = Float64Array.from(RNG); const NR = BODY_RINGS.length / 9;
const MASS = Float64Array.from(BONES.map((b) => b.mass));
const wp = new Float64Array(N * 3), wq = new Float64Array(N * 4), v3 = new Float64Array(3), qa = new Float64Array(4), qb = new Float64Array(4);

/** Height of the lowest point of the clay for a body run through fk into (p, q): of one bone, or of everything (b < 0). 0 = on the floor, negative = under it. */
export function lowest(p: Float64Array, q: Float64Array, b = -1): number {
  let m = 1e9; const S = BODY_SPHERES, R = BODY_RINGS;
  for (let k = 0; k < NS; k++) { const i = S[k * 5]; if (b >= 0 && i !== b) continue; qrot(v3, 0, q, i * 4, S[k * 5 + 1], S[k * 5 + 2], S[k * 5 + 3]); const y = p[i * 3 + 1] + v3[1] - S[k * 5 + 4]; if (y < m) m = y; }
  for (let k = 0; k < NR; k++) { // a ring hangs lowest where its plane dips: its centre, less the ring's radius times how upright its plane stands
    const i = R[k * 9]; if (b >= 0 && i !== b) continue; qrot(v3, 0, q, i * 4, R[k * 9 + 1], R[k * 9 + 2], R[k * 9 + 3]); let y = p[i * 3 + 1] + v3[1] - R[k * 9 + 8];
    qrot(v3, 0, q, i * 4, R[k * 9 + 4], R[k * 9 + 5], R[k * 9 + 6]); y -= R[k * 9 + 7] * Math.sqrt(Math.max(0, 1 - v3[1] * v3[1])); if (y < m) m = y;
  }
  return m;
}
const low = (b: number) => lowest(wp, wq, b);
/**
 * Stand a pose on the floor: its lowest point at height `lift` (0 = touching), its centre of mass over the origin.
 * Only the pelvis position changes. Returns the height the pelvis ended at.
 */
export function ground(p: Pose, lift = 0): number {
  p.root[0] = p.root[1] = p.root[2] = 0; fk(p, wp, wq); let cx = 0, cz = 0;
  for (let i = 0; i < N; i++) { qrot(v3, 0, wq, i * 4, TAIL[i * 3], TAIL[i * 3 + 1], TAIL[i * 3 + 2]); cx += MASS[i] * (wp[i * 3] + 0.5 * v3[0]); cz += MASS[i] * (wp[i * 3 + 2] + 0.5 * v3[2]); }
  p.root[0] = -cx; p.root[1] = lift - low(-1); p.root[2] = -cz; return p.root[1];
}
/** How far the lowest point of a pose is below the floor (model space, positive = under): tests use it. */
export function sunk(p: Pose): number { fk(p, wp, wq); return -low(-1); }

// ------------------------------------------------------------------ key poses
type E = readonly [number, number, number];
/** direction of the upper bone (x, y, z), twist about itself, flex of the elbow / knee */
type Limb = readonly [number, number, number, number, number];
interface Spec {
  /** rotations of the pelvis, applied in order, each about the body's own axis as it then is: [axis 0|1|2, radians] */
  root?: readonly (readonly [number, number])[];
  /** pitch (+ = bend back), yaw (+ = turn left), roll (+ = tilt left) */
  spine?: E; chest?: E; neck?: E; head?: E;
  /** given for the LEFT side and mirrored onto the right ... */
  arm?: Limb; leg?: Limb; hand?: E; foot?: E | 'flat';
  /** ... unless a side has its own */
  armL?: Limb; armR?: Limb; legL?: Limb; legR?: Limb; handL?: E; handR?: E; footL?: E | 'flat'; footR?: E | 'flat';
}
function limb(q: Float64Array, upper: number, d: Limb, knee: boolean) {
  const l = Math.hypot(d[0], d[1], d[2]) || 1; qarc(q, upper * 4, 0, -1, 0, d[0] / l, d[1] / l, d[2] / l); qaxis(qa, 0, 0, 1, 0, d[3]); qmul(q, upper * 4, q, upper * 4, qa, 0);
  qaxis(q, upper * 4 + 4, knee ? -1 : 1, 0, 0, d[4]);
}
const mirror = (d: Limb): Limb => [-d[0], d[1], d[2], -d[3], d[4]];
const mirrorE = (e: E): E => [e[0], -e[1], -e[2]];
function key(s: Spec): Pose {
  const p = makePose(), q = p.q; qset(q, 0, 0, 0, 0, 1);
  for (const [ax, ang] of s.root ?? []) { qaxis(qa, 0, ax === 0 ? 1 : 0, ax === 1 ? 1 : 0, ax === 2 ? 1 : 0, ang); qmul(q, 0, q, 0, qa, 0); }
  for (const b of ['spine', 'chest', 'neck', 'head'] as const) { const e = s[b]; if (e) qeuler(q, J[b] * 4, e[0], e[1], e[2]); }
  const aL = s.armL ?? s.arm, aR = s.armR ?? (s.arm && mirror(s.arm)), lL = s.legL ?? s.leg, lR = s.legR ?? (s.leg && mirror(s.leg));
  if (aL) limb(q, J.upperarm_l, aL, false); if (aR) limb(q, J.upperarm_r, aR, false); if (lL) limb(q, J.thigh_l, lL, true); if (lR) limb(q, J.thigh_r, lR, true);
  const hL = s.handL ?? s.hand, hR = s.handR ?? (s.hand && mirrorE(s.hand)); if (hL) qeuler(q, J.hand_l * 4, hL[0], hL[1], hL[2]); if (hR) qeuler(q, J.hand_r * 4, hR[0], hR[1], hR[2]);
  const fL = s.footL ?? s.foot, fR = s.footR ?? (s.foot === 'flat' || !s.foot ? s.foot : mirrorE(s.foot));
  for (const [f, i] of [[fL, J.foot_l], [fR, J.foot_r]] as const) {
    if (!f) continue; if (f !== 'flat') { qeuler(q, i * 4, f[0], f[1], f[2]); continue; }
    // sole level, toes along the shin's own heading
    fk(p, wp, wq); qrot(v3, 0, wq, (i - 1) * 4, 0, 0, -1); let hx = v3[0], hz = v3[2]; if (hx * hx + hz * hz < 0.04) { qrot(v3, 0, wq, 0, 0, 0, -1); hx = v3[0]; hz = v3[2]; }
    qeuler(qa, 0, 0, Math.atan2(-hx, -hz), 0); qmulc(q, i * 4, wq, (i - 1) * 4, qa, 0);
  }
  clampPose(p); ground(p); return p;
}
/** Tip a pose about the world's X axis until the lowest points of two groups of bones are level (hands and knees on the floor together). */
function level(p: Pose, a: readonly BoneName[], b: readonly BoneName[]): Pose {
  const base = Float64Array.from(p.q.subarray(0, 4)); let lo = -0.7, hi = 0.7;
  const f = (d: number) => { qaxis(qa, 0, 1, 0, 0, d); qmul(p.q, 0, qa, 0, base, 0); p.root.fill(0); fk(p, wp, wq); let la = 1e9, lb = 1e9; for (const n of a) la = Math.min(la, low(J[n])); for (const n of b) lb = Math.min(lb, low(J[n])); return la - lb; };
  const s = Math.sign(f(hi) - f(lo)) || 1; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (f(m) * s > 0) hi = m; else lo = m; }
  f((lo + hi) / 2); ground(p); return p;
}
/**
 * Turn one joint, about an axis of its parent's frame, until the lowest point of the bones in `on` is level with the lowest point of those in `as`:
 * an arm or a leg let fall (or lifted out of the floor) until it lies on whatever the trunk is lying on. It turns the way that helps, from the
 * pose as given, and stops at the first angle that does it (at most `max` radians).
 */
function settle(p: Pose, joint: BoneName, ax: number, ay: number, az: number, on: readonly BoneName[], as: readonly BoneName[], max = 1.2): Pose {
  const j = J[joint] * 4, base = Float64Array.from(p.q.subarray(j, j + 4));
  const f = (d: number) => { qaxis(qa, 0, ax, ay, az, d); qmul(p.q, j, qa, 0, base, 0); clampJoint(J[joint], p.q, j); p.root.fill(0); fk(p, wp, wq); let la = 1e9, lb = 1e9; for (const n of on) la = Math.min(la, low(J[n])); for (const n of as) lb = Math.min(lb, low(J[n])); return la - lb; };
  const want = f(0) < 0 ? 1 : -1, dir = (f(0.02) - f(-0.02)) * want >= 0 ? 1 : -1; let a0 = 0, a1 = 0; // under the floor: come up; in the air: come down
  for (let a = 0.02; a <= max; a += 0.02) { if (f(dir * a) * want >= 0) { a1 = dir * a; break; } a0 = dir * a; }
  if (a1 !== 0) for (let i = 0; i < 30; i++) { const m = (a0 + a1) / 2; if (f(m) * want >= 0) a1 = m; else a0 = m; }
  f(a1 !== 0 ? a1 : a0); ground(p); return p;
}
const H = Math.PI / 2;

/**
 * Turn a hand so its knuckles (and the barrel of whatever it holds) point along (x, y, z) in the pose's own space, as far as the wrist allows.
 * `roll` then turns it about the knuckles (a quarter turn lays a weapon on its side).
 */
function pointHand(p: Pose, hand: number, x: number, y: number, z: number, roll = 0): Pose {
  p.root.fill(0); fk(p, wp, wq); const f = (hand - 1) * 4, h = hand * 4; qrot(v3, 0, wq, f, 0, -1, 0); qarc(qa, 0, v3[0], v3[1], v3[2], x, y, z); qmul(qa, 0, qa, 0, wq, f); qmulc(p.q, h, wq, f, qa, 0);
  if (roll) { qaxis(qa, 0, 0, 1, 0, roll); qmul(p.q, h, p.q, h, qa, 0); }
  clampJoint(hand, p.q, h); ground(p); return p;
}
/** crouched and ready to go: where a roll starts and ends, where a stumble recovers to */
const READY = key({ root: [[0, -0.2]], spine: [-0.16, 0, 0], chest: [-0.12, 0, 0], neck: [0.2, 0, 0], head: [0.22, 0, 0], leg: [-0.14, -1, -0.62, 0, 1.0], foot: 'flat', arm: [-0.28, -1, -0.4, 0.3, 1.5] });
/** standing easy: where a get-up ends */
const STAND = key({ spine: [-0.03, 0, 0], leg: [-0.04, -1, -0.11, 0, 0.24], foot: 'flat', arm: [-0.14, -1, -0.06, 0.2, 1.05] }); // forearms forward: a rifle in the hand must not stab the floor
/** a ball: chin on the chest, knees to the chest, arms round the shins. The gun hand lies ACROSS the shins, so a weapon in it is along the axis the ball turns about and does not flail */
const TUCK = pointHand(key({ spine: [-0.6, 0, 0], chest: [-0.52, 0, 0], neck: [-0.46, 0, 0], head: [-0.5, 0, 0], leg: [-0.16, 0.66, -0.75, 0, 2.3], foot: [0.45, 0, 0], arm: [-0.2, -0.45, -0.88, 0.5, 2.0] }), J.hand_r, -1, 0.1, -0.1);
/** face down, out cold: head turned to its left, one arm up by the head, one out, one knee crooked */
const PRONE = key({ root: [[0, -1.5]], spine: [0.1, 0, 0.06], chest: [0.1, 0, 0], neck: [0.2, 0.3, 0], head: [0.25, 0.5, 0],
  armL: [-0.55, 0.8, -0.2, 1.3, 1.1], armR: [0.95, 0.25, -0.22, -1.3, 0.9], hand: [0.5, 0, 0], legL: [-0.2, -1, -0.02, 0, 0.12], legR: [0.42, -1, -0.12, -0.5, 0.75], foot: [-1.1, 0, 0] });
/** face down with both arms out in front: the end of a dive's slide */
const PRONE_FWD = key({ root: [[0, -1.5]], spine: [0.14, 0, 0], chest: [0.14, 0, 0], neck: [0.3, 0, 0], head: [0.35, 0, 0], arm: [-0.3, 0.93, -0.22, 1.0, 0.35], hand: [0.4, 0, 0], leg: [-0.17, -1, -0.02, 0, 0.3], foot: [-1.1, 0, 0] });
/**
 * Face up, out cold. The pack props the chest up, so the back arches over it down to a seat that is on the floor; from there every part is
 * let fall until it lies on it: the legs (one straight, one turned out with its knee up and its heel down), the arms beside the body, the head rolled
 * back and to one side. Nothing is left hanging in the air, and the gun hand lies on its side with its knuckles level, so a weapon in it lies flat.
 */
const SUPINE = (() => {
  const TRUNK = ['pelvis', 'chest'] as const; let lo = 0, hi = 0.8, p = makePose();
  for (let i = 0; i < 30; i++) { // the pack lies flat (the chest is level); the back arches over it by c until the seat is on the floor too
    const c = (lo + hi) / 2; p = key({ root: [[0, H - c]], spine: [0.5 * c, 0, 0], chest: [0.5 * c, 0, 0], neck: [0.1, -0.25, 0], head: [0.15, -0.4, 0.12],
      armL: [-0.75, 0.2, 0.6, 0.2, 0.3], armR: [0.6, -0.5, 0.6, -0.3, 0.8], legL: [-0.14, -0.9, -0.4, 0.15, 0.06], legR: [0.3, -0.9, -0.4, -0.35, 0.06], footL: [0.1, 0.4, 0], footR: [0.1, -0.35, 0] });
    p.root.fill(0); fk(p, wp, wq); if (low(J.pelvis) > low(J.chest)) lo = c; else hi = c;
  }
  level(p, ['pelvis'], ['chest']); // a back only arches so far: the rest of the way the pack tips up on its lower edge
  settle(p, 'thigh_l', 1, 0, 0, ['shin_l', 'foot_l'], TRUNK); settle(p, 'thigh_r', 1, 0, 0, ['shin_r', 'foot_r'], TRUNK);
  const t = J.thigh_r * 4; qaxis(qa, 0, 1, 0, 0, 0.42); qmul(p.q, t, qa, 0, p.q, t); clampJoint(J.thigh_r, p.q, t); settle(p, 'shin_r', 1, 0, 0, ['foot_r'], TRUNK, 1.6); // one knee up, its heel back on the floor
  settle(p, 'upperarm_l', 0, 1, 0, ['forearm_l', 'hand_l'], TRUNK); settle(p, 'upperarm_r', 0, 1, 0, ['forearm_r', 'hand_r'], TRUNK);
  pointHand(p, J.hand_r, 0.72, 0, -0.69, 1.5); settle(p, 'upperarm_r', 0, 1, 0, ['forearm_r', 'hand_r'], TRUNK); // knuckles level and the hand on its side: what it holds lies flat along the floor, not up in the air
  settle(p, 'neck', 1, 0, 0, ['head'], TRUNK, 0.6); return settle(p, 'head', 1, 0, 0, ['head'], TRUNK, 0.6);
})();
/** chest pushed up off the floor, knees still down */
const PUSHUP = level(key({ root: [[0, -1.25]], spine: [0.2, 0, 0], chest: [0.16, 0, 0], neck: [0.3, 0, 0], head: [0.3, 0, 0], arm: [-0.14, -0.22, -1, 0.3, 0.55], hand: [1.3, 0, 0], leg: [-0.1, -1, -0.12, 0, 0.3], foot: [-0.8, 0, 0] }), ['hand_l', 'hand_r'], ['shin_l', 'shin_r']);
/** hands and knees */
const ALLFOURS = level(key({ root: [[0, -1.3]], spine: [-0.08, 0, 0], chest: [0.04, 0, 0], neck: [0.35, 0, 0], head: [0.35, 0, 0], arm: [-0.1, -0.08, -1, 0.2, 0.2], hand: [1.35, 0, 0], leg: [-0.1, -0.12, -1, 0, 1.62], foot: [-0.9, 0, 0] }), ['hand_l', 'hand_r'], ['shin_l', 'shin_r']);
/** feet under the body, hands just leaving the floor */
const SQUAT = key({ root: [[0, -0.55]], spine: [-0.28, 0, 0], chest: [-0.2, 0, 0], neck: [0.3, 0, 0], head: [0.3, 0, 0], leg: [-0.24, 0.12, -1, 0, 2.2], foot: 'flat', arm: [-0.22, -0.75, -0.65, 0.3, 0.7] });
// the same three steps for someone who was on their back: they roll over the left side, so they come up facing the
// other way and turn back to the front as they rise
const SIDE = key({ root: [[0, 1.5], [1, 1.45]], spine: [-0.3, 0, 0], chest: [-0.25, 0, 0], neck: [0.1, 0, 0], head: [0.1, 0, 0], armL: [-0.3, 0.2, -1, 0.6, 1.2], armR: [0.1, -0.5, -0.9, -0.3, 0.9], hand: [0.6, 0, 0], legL: [-0.1, -0.6, -0.8, 0, 1.5], legR: [0.1, -0.2, -1, 0, 1.7], foot: [-0.5, 0, 0] });
const turned = (p: Pose, yaw: number): Pose => { const o = makePose(); copyPose(o, p); qaxis(qa, 0, 0, 1, 0, yaw); qmul(o.q, 0, qa, 0, o.q, 0); ground(o); return o; };
const ALLFOURS_B = turned(ALLFOURS, 2.5), SQUAT_B = turned(SQUAT, 1.1);
/** the toe has caught: body pitching forward, the caught leg left behind, arms flung out in front */
const TRIP = key({ root: [[0, -0.75]], spine: [-0.15, 0, 0], chest: [-0.05, 0, 0], neck: [0.3, 0, 0], head: [0.35, 0, 0], arm: [-0.4, 0.25, -1, 0.4, 0.45], legL: [-0.06, -0.85, 0.55, 0, 1.35], legR: [0.06, -0.92, -0.38, 0, 0.5], footL: [-0.7, 0, 0], footR: [-0.3, 0, 0] });
/** the catch step: a long lunge onto the leg that was left behind, arms wide */
const CATCH = key({ root: [[0, -0.6]], spine: [-0.2, 0, 0], chest: [-0.1, 0, 0], neck: [0.3, 0, 0], head: [0.3, 0, 0], armL: [-1, -0.45, -0.25, 0.3, 0.6], armR: [0.9, -0.2, -0.5, -0.3, 0.8], legL: [-0.1, -0.2, -1, 0, 1.45], legR: [0.08, -0.88, 0.5, 0, 0.7], footL: 'flat', footR: [-0.75, 0, 0] });
/** going down: hands out to meet the floor, legs trailing */
const FALL = key({ root: [[0, -1.2]], spine: [0.05, 0, 0], chest: [0.1, 0, 0], neck: [0.3, 0, 0], head: [0.35, 0, 0], arm: [-0.25, 0.1, -1, 0.5, 0.6], hand: [1.0, 0, 0], legL: [-0.1, -1, 0.3, 0, 0.7], legR: [0.1, -1, 0.1, 0, 0.4], foot: [-0.8, 0, 0] });
/** the floor has arrived: flat, arms bent under the shoulders, feet kicked up */
const SPLAT_F = key({ root: [[0, -1.52]], spine: [0.05, 0, 0], chest: [0.05, 0, 0], neck: [0.15, 0.2, 0], head: [0.2, 0.3, 0], arm: [-0.7, 0.55, -0.3, 1.2, 1.5], hand: [0.5, 0, 0], leg: [-0.15, -1, 0.08, 0, 0.9], foot: [-0.9, 0, 0] });
/** dive: pushing off one leg, arms swinging through */
const LAUNCH = key({ root: [[0, -0.95]], spine: [0, 0, 0], chest: [0.05, 0, 0], neck: [0.3, 0, 0], head: [0.35, 0, 0], arm: [-0.2, 0.3, -0.95, 0.5, 0.5], legL: [-0.06, -0.96, 0.28, 0, 0.15], legR: [0.06, -0.55, -0.85, 0, 1.3], footL: [-1.0, 0, 0], footR: [0, 0, 0] });
/** dive: stretched out flat in the air */
const FLIGHT = key({ root: [[0, -1.42]], spine: [0.16, 0, 0], chest: [0.16, 0, 0], neck: [0.3, 0, 0], head: [0.36, 0, 0], arm: [-0.2, 0.95, -0.25, 1.0, 0.2], leg: [-0.12, -1, 0.14, 0, 0.3], foot: [-1.0, 0, 0] });
/** flat against a wall: arms up and out, head snapped back, one knee up */
const SPLAT_W = key({ root: [[0, 0.1]], spine: [0.2, 0, 0], chest: [0.16, 0, 0], neck: [0.3, 0, 0.1], head: [0.36, 0, 0.1], armL: [-0.8, 0.6, -0.25, 1.2, 0.8], armR: [0.75, 0.75, -0.25, -1.2, 0.6], legL: [-0.16, -1, -0.12, 0, 0.3], legR: [0.3, -0.8, -0.5, 0, 1.0], footL: 'flat', footR: [-0.3, 0, 0] });
/** reeling back off it on its heels */
const REEL = key({ root: [[0, 0.26]], spine: [0.1, 0, 0.08], chest: [0.05, 0, 0.06], neck: [-0.2, 0, -0.15], head: [-0.25, 0, -0.2], armL: [-0.75, -0.6, -0.3, 0.3, 0.5], armR: [0.6, -0.75, -0.35, -0.3, 0.7], legL: [-0.12, -1, -0.34, 0, 0.3], legR: [0.14, -1, 0.02, 0, 0.42], footL: [0.5, 0, 0], footR: 'flat' });
/** going over backwards, stiff as a board */
const TOPPLE = key({ root: [[0, 1.0]], spine: [0.05, 0, 0], chest: [0, 0, 0], neck: [-0.3, 0, 0], head: [-0.35, 0, 0], armL: [-0.7, 0.3, -0.65, 0.5, 0.5], armR: [0.6, 0.4, -0.7, -0.5, 0.4], legL: [-0.14, -1, -0.2, 0, 0.2], legR: [0.14, -0.95, -0.4, 0, 0.7], foot: [0.3, 0, 0] });
/** dazed on its feet: knees soft, arms hanging, head lolling (the stun after a wall hit) */
const DAZED = key({ root: [[0, -0.08]], spine: [-0.14, 0, 0.05], chest: [-0.12, 0, 0.05], neck: [-0.1, 0, 0.12], head: [-0.12, 0.1, 0.16], leg: [-0.16, -1, -0.34, 0, 0.62], foot: 'flat', armL: [-0.2, -1, -0.12, 0.2, 0.3], armR: [0.22, -1, -0.2, -0.2, 0.95] });

// ------------------------------------------------------------------ playing them
function mixPose(o: Pose, a: Pose, b: Pose, u: number) { for (let i = 0; i < N * 4; i += 4) qslerp(o.q, i, a.q, i, b.q, i, u); }
interface Clip { t: readonly number[]; k: readonly Pose[] }
const clipOf = (...kt: [number, Pose][]): Clip => ({ t: kt.map((x) => x[0]), k: kt.map((x) => x[1]) });
/** The pose at progress t: between each pair of keys the joints ease out of one and into the next, without quite stopping at either. */
function play(c: Clip, t: number, o: Pose) {
  const n = c.t.length; let i = 0; while (i < n - 2 && t >= c.t[i + 1]) i++;
  const u = (t - c.t[i]) / (c.t[i + 1] - c.t[i]), v = u <= 0 ? 0 : u >= 1 ? 1 : u; mixPose(o, c.k[i], c.k[i + 1], 0.35 * v + 0.65 * v * v * (3 - 2 * v));
}
const whole = (o: ActionOut, lift = 0) => { for (let i = 1; i < N; i++) clampJoint(i, o.pose.q, i * 4); ground(o.pose, lift); o.full = 1; };

/**
 * Dodge roll. `yaw` turns the body into the roll (+ = to its left) for the sideways ones and turns it back at the end;
 * `back` goes over backwards instead. The game moves the body about 2.2 heights in the 16 ticks: a quarter of that is
 * the launch off the feet, a ball this size covers the rest in one turn over the ground, and the last fifth is the
 * feet coming down and the first running step. One shoulder leads, so the head goes round the side, not into the floor.
 */
function roll(t: number, o: ActionOut, yaw: number, back: boolean) {
  const tuck = sm(0, 0.22, t) * (1 - sm(0.66, 0.94, t)), lin = t <= 0.1 ? 0 : t >= 0.84 ? 1 : (t - 0.1) / 0.74, s = 0.5 * lin + 0.5 * lin * lin * (3 - 2 * lin);
  const P = o.pose, q = P.q; mixPose(P, READY, TUCK, tuck);
  const turn = yaw * sm(0, 0.18, t) * (1 - sm(0.8, 1, t)), side = yaw < 0 ? -1 : 1;
  qaxis(qa, 0, 0, 1, 0, turn); qaxis(qb, 0, 0, 0, 1, side * 0.34 * Math.sin(Math.PI * s)); qmul(qa, 0, qa, 0, qb, 0); qaxis(qb, 0, 1, 0, 0, (back ? 1 : -1) * Math.PI * 2 * s); qmul(qa, 0, qa, 0, qb, 0); qmul(q, 0, qa, 0, q, 0);
  // arms: reach for the floor going in, hug the shins in the ball. The head turns away from the leading shoulder.
  qeuler(qa, 0, 0, -side * 0.35 * tuck, 0); qmul(q, J.head * 4, q, J.head * 4, qa, 0);
  whole(o); o.stow = 0;
}
const ROLL = { seconds: 16 / 30, body: true, blendIn: 0.1, blendOut: 0.14, marks: [{ t: 0.3, name: 'thud' }, { t: 0.84, name: 'feet' }] } as const;
registerAction('roll', (t, o) => roll(t, o, 0, false), ROLL); registerAction('roll_f', (t, o) => roll(t, o, 0, false), ROLL); registerAction('roll_b', (t, o) => roll(t, o, 0, true), ROLL);
registerAction('roll_l', (t, o) => roll(t, o, H, false), ROLL); registerAction('roll_r', (t, o) => roll(t, o, -H, false), ROLL);
/** Which roll goes with a direction of travel relative to facing (radians: 0 = forward, + = to its right, pi = back). */
export function rollAction(dir: number): 'roll_f' | 'roll_r' | 'roll_b' | 'roll_l' { const k = ((Math.round(dir / H) % 4) + 4) % 4; return k === 0 ? 'roll_f' : k === 1 ? 'roll_r' : k === 2 ? 'roll_b' : 'roll_l'; }

// Dive: launch off one leg, fly flat with the arms out, land on the belly and slide. 14 ticks in the air, 12 sliding.
const DIVE = clipOf([0, LAUNCH], [0.2, FLIGHT], [0.5, FLIGHT], [0.6, PRONE_FWD], [1, PRONE_FWD]);
registerAction('dive', (t, o) => {
  play(DIVE, t, o.pose); const air = t < 0.54 ? Math.sin(Math.PI * Math.min(1, t / 0.54)) : 0, skid = sm(0.54, 0.62, t) * (1 - sm(0.62, 1, t));
  qeuler(qa, 0, 0.1 * skid, 0, 0); qmul(o.pose.q, J.chest * 4, o.pose.q, J.chest * 4, qa, 0); // chest up as the belly takes it
  whole(o, 0.24 * air); o.stow = 0;
}, { seconds: 26 / 30, body: true, blendIn: 0.08, blendOut: 0.2, after: 'hold', marks: [{ t: 0.04, name: 'jump' }, { t: 0.54, name: 'land' }] });

// Knocked out. Barely moving: a slow breath, so it reads as out cold rather than as a dropped statue. Loops.
const breathe = (o: ActionOut, base: Pose, t: number) => { copyPose(o.pose, base); qeuler(qa, 0, 0.035 * Math.sin(t * Math.PI * 2), 0, 0); qmul(o.pose.q, J.chest * 4, o.pose.q, J.chest * 4, qa, 0); whole(o); o.stow = 0; };
registerAction('ko_front', (t, o) => breathe(o, PRONE, t), { seconds: 3, scaled: false, body: true, after: 'loop', blendIn: 0.2, blendOut: 0.2 });
registerAction('ko_back', (t, o) => breathe(o, SUPINE, t), { seconds: 3, scaled: false, body: true, after: 'loop', blendIn: 0.2, blendOut: 0.2 });
registerAction('ko_slide', (t, o) => breathe(o, PRONE_FWD, t), { seconds: 3, scaled: false, body: true, after: 'loop', blendIn: 0.2, blendOut: 0.2 });

// Getting up: chest off the floor, hands and knees, feet under, stand. From the back it rolls over its left side first.
const UP_F = clipOf([0, PRONE], [0.24, PUSHUP], [0.5, ALLFOURS], [0.76, SQUAT], [1, STAND]);
const UP_B = clipOf([0, SUPINE], [0.2, SIDE], [0.46, ALLFOURS_B], [0.74, SQUAT_B], [1, STAND]);
const GETUP = { seconds: 1.2, body: true, blendIn: 0.15, blendOut: 0.22, marks: [{ t: 0.24, name: 'hands' }, { t: 0.76, name: 'feet' }] } as const;
registerAction('getup_front', (t, o) => { play(UP_F, t, o.pose); whole(o); }, GETUP);
registerAction('getup_back', (t, o) => { play(UP_B, t, o.pose); whole(o); }, GETUP);

// Tripping. Light: pitch forward, one long catch step, back to a run. Hard: nothing catches it; hands, then chest, then the floor.
const STUMBLE = clipOf([0, TRIP], [0.2, TRIP], [0.55, CATCH], [1, READY]);
registerAction('stumble', (t, o) => { play(STUMBLE, t, o.pose); whole(o); }, { seconds: 0.6, body: true, blendIn: 0.09, blendOut: 0.2, marks: [{ t: 0.02, name: 'trip' }, { t: 0.55, name: 'step' }] });
const TRIPFALL = clipOf([0, TRIP], [0.22, TRIP], [0.5, FALL], [0.68, SPLAT_F], [1, PRONE]);
registerAction('trip', (t, o) => { play(TRIPFALL, t, o.pose); whole(o, 0.02 * Math.sin(Math.PI * sm(0.68, 0.86, t))); }, { seconds: 0.9, body: true, blendIn: 0.09, blendOut: 0.2, after: 'hold', marks: [{ t: 0.02, name: 'trip' }, { t: 0.66, name: 'thud' }] });

// Into a wall. Stun: flat against it, reel back, then stand there seeing stars (head and shoulders circling) until the clock runs out.
const WALL = clipOf([0, SPLAT_W], [0.1, SPLAT_W], [0.3, REEL], [0.5, DAZED], [1, DAZED]);
registerAction('wallhit', (t, o) => {
  play(WALL, t, o.pose); const d = sm(0.4, 0.55, t) * (1 - sm(0.88, 1, t)), a = t * Math.PI * 2 * 2.2, q = o.pose.q;
  qeuler(qa, 0, 0.1 * d * Math.sin(a), 0, 0.12 * d * Math.cos(a)); qmul(q, J.spine * 4, q, J.spine * 4, qa, 0); qeuler(qa, 0, 0.14 * d * Math.sin(a - 0.9), 0, 0.16 * d * Math.cos(a - 0.9)); qmul(q, J.head * 4, q, J.head * 4, qa, 0);
  whole(o); o.stow = 0;
}, { seconds: 1.1, body: true, blendIn: 0.1, blendOut: 0.3, marks: [{ t: 0.01, name: 'slam' }] });
// Knocked out by it: off the wall and straight over backwards onto the pack.
const WALL_KO = clipOf([0, SPLAT_W], [0.14, SPLAT_W], [0.36, REEL], [0.62, TOPPLE], [0.8, SUPINE], [1, SUPINE]);
registerAction('wallhit_ko', (t, o) => { play(WALL_KO, t, o.pose); whole(o, 0.025 * Math.sin(Math.PI * sm(0.8, 0.95, t))); }, { seconds: 0.9, body: true, blendIn: 0.1, blendOut: 0.2, after: 'hold', marks: [{ t: 0.01, name: 'slam' }, { t: 0.78, name: 'thud' }] });
// Thrown onto its back by a hit from in front (a car, a blast): the same fall without the wall.
const KNOCK_B = clipOf([0, REEL], [0.45, TOPPLE], [0.72, SUPINE], [1, SUPINE]);
registerAction('knock_back', (t, o) => { play(KNOCK_B, t, o.pose); whole(o, 0.025 * Math.sin(Math.PI * sm(0.72, 0.9, t))); }, { seconds: 0.7, body: true, blendIn: 0.09, blendOut: 0.2, after: 'hold', marks: [{ t: 0.7, name: 'thud' }] });
// ... and onto its face by one from behind.
const KNOCK_F = clipOf([0, TRIP], [0.4, FALL], [0.62, SPLAT_F], [1, PRONE]);
registerAction('knock_front', (t, o) => { play(KNOCK_F, t, o.pose); whole(o, 0.02 * Math.sin(Math.PI * sm(0.62, 0.8, t))); }, { seconds: 0.7, body: true, blendIn: 0.09, blendOut: 0.2, after: 'hold', marks: [{ t: 0.6, name: 'thud' }] });

/** Key poses by name, for tests and tools (read only). */
export const KEY_POSES: Readonly<Record<string, Pose>> = { READY, STAND, TUCK, PRONE, PRONE_FWD, SUPINE, PUSHUP, ALLFOURS, SQUAT, SIDE, ALLFOURS_B, SQUAT_B, TRIP, CATCH, FALL, SPLAT_F, LAUNCH, FLIGHT, SPLAT_W, REEL, TOPPLE, DAZED };
