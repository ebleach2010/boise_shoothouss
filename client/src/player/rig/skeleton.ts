/**
 * The player skeleton as plain data, plus the maths that goes with it: forward kinematics, a two-bone IK solver
 * and joint limits. No imports, no WebGL, no allocation after start-up, so the same table can drive the renderer,
 * a ragdoll solver and node tests without anyone redefining a bone.
 *
 * Conventions (everything else in client/src/player relies on these):
 *  - Model space is right-handed, +Y up, the character faces -Z and +X is its right hand side.
 *  - The unit is one body height. The floor is y = 0 and the top of the hat is y = 1; the renderer scales the
 *    whole rig by the player's height, so a pose is identical at six inches and at 300 m.
 *  - Every rest rotation is the identity: in the rest pose all bone frames are aligned with model space. Limbs hang
 *    straight down (-Y), the spine runs up (+Y), feet point forward (-Z), collar bones point out (+-X).
 *  - Quaternions are stored x, y, z, w (the same order as three.js) in flat Float64Arrays, 4 per bone.
 */
export type JointType = 'free' | 'ball' | 'hinge';
export type BoneName =
  | 'pelvis' | 'spine' | 'chest' | 'neck' | 'head'
  | 'clavicle_l' | 'upperarm_l' | 'forearm_l' | 'hand_l' | 'clavicle_r' | 'upperarm_r' | 'forearm_r' | 'hand_r'
  | 'thigh_l' | 'shin_l' | 'foot_l' | 'thigh_r' | 'shin_r' | 'foot_r';

export interface BoneDef {
  name: BoneName;
  /** index of the parent in BONES, -1 for the root. Parents always come before their children. */
  parent: number;
  /** joint position in the parent's frame in the rest pose (for the root: in model space) */
  rest: readonly [number, number, number];
  /** vector from this joint to the far end of the segment, in the bone's own frame; its length is the bone length */
  tail: readonly [number, number, number];
  /** fraction of total body mass carried by the segment; the table sums to 1 */
  mass: number;
  /** radius of the capsule that best fits the clay around the segment (collision shape and inertia) */
  radius: number;
  joint: JointType;
  /** hinge only: rotation axis in the bone frame; positive angles flex the joint */
  axis?: readonly [number, number, number];
  /**
   * hinge: [min, max] angle about `axis` in radians.
   * ball:  [xMin, xMax, yMin, yMax, zMin, zMax]. The frame axis the tail lies along is the twist axis and its pair is
   *        the twist range; the other two pairs bound the swing, measured as the components of the swing's rotation
   *        vector (an ellipse per quadrant, so forward and backward reach can differ).
   * free:  none.
   */
  limit: readonly number[];
}

const L = -1, R = 1;
const arm = (s: number, n: 'l' | 'r', clav: number): BoneDef[] => [
  // y = shoulder forward / back, z = shrug. Right-hand-side rotations about Y and Z mirror in sign.
  { name: `clavicle_${n}`, parent: 2, rest: [0.04 * s, 0.085, 0], tail: [0.14 * s, 0, 0], mass: 0.01, radius: 0.05, joint: 'ball', limit: [-0.25, 0.25, -0.6, 0.6, -0.5, 0.5] },
  // x = swing forward (+) / back (-), y = twist, z = out to the side (away from the body is - on the left, + on the right)
  { name: `upperarm_${n}`, parent: clav, rest: [0.14 * s, 0, 0], tail: [0, -0.16, 0], mass: 0.03, radius: 0.052, joint: 'ball', limit: s < 0 ? [-1.2, 3.0, -1.7, 1.7, -2.7, 1.2] : [-1.2, 3.0, -1.7, 1.7, -1.2, 2.7] },
  { name: `forearm_${n}`, parent: clav + 1, rest: [0, -0.16, 0], tail: [0, -0.15, 0], mass: 0.02, radius: 0.047, joint: 'hinge', axis: [1, 0, 0], limit: [0, 2.55] },
  { name: `hand_${n}`, parent: clav + 2, rest: [0, -0.15, 0], tail: [0, -0.09, 0], mass: 0.01, radius: 0.045, joint: 'ball', limit: [-1.6, 1.6, -1.8, 1.8, -1.25, 1.25] },
];
const leg = (s: number, n: 'l' | 'r', thigh: number): BoneDef[] => [
  // x = knee forward (+) / leg back (-), y = twist, z = out to the side (- on the left, + on the right)
  { name: `thigh_${n}`, parent: 0, rest: [0.085 * s, -0.02, 0], tail: [0, -0.17, 0], mass: 0.06, radius: 0.065, joint: 'ball', limit: s < 0 ? [-0.9, 2.3, -1.0, 1.0, -1.25, 0.8] : [-0.9, 2.3, -1.0, 1.0, -0.8, 1.25] },
  { name: `shin_${n}`, parent: thigh, rest: [0, -0.17, 0], tail: [0, -0.17, 0], mass: 0.035, radius: 0.055, joint: 'hinge', axis: [-1, 0, 0], limit: [0, 2.5] },
  // x = toes up (+) / down (-), y = toes in / out, z = twist (rolling onto the edge of the sole)
  { name: `foot_${n}`, parent: thigh + 1, rest: [0, -0.17, 0], tail: [0, 0, -0.13], mass: 0.02, radius: 0.05, joint: 'ball', limit: [-1.3, 1.0, -0.9, 0.9, -0.85, 0.85] },
];

export const BONES: readonly BoneDef[] = [
  { name: 'pelvis', parent: -1, rest: [0, 0.42, 0], tail: [0, 0.05, 0], mass: 0.14, radius: 0.13, joint: 'free', limit: [] },
  // x = lean back (+) / bend forward (-), y = twist, z = bend sideways
  { name: 'spine', parent: 0, rest: [0, 0.05, 0], tail: [0, 0.09, 0], mass: 0.14, radius: 0.135, joint: 'ball', limit: [-0.6, 0.4, -0.6, 0.6, -0.4, 0.4] },
  { name: 'chest', parent: 1, rest: [0, 0.09, 0], tail: [0, 0.12, 0], mass: 0.18, radius: 0.14, joint: 'ball', limit: [-0.55, 0.4, -0.7, 0.7, -0.4, 0.4] },
  { name: 'neck', parent: 2, rest: [0, 0.12, 0], tail: [0, 0.03, 0], mass: 0.01, radius: 0.06, joint: 'ball', limit: [-0.5, 0.5, -0.7, 0.7, -0.35, 0.35] },
  { name: 'head', parent: 3, rest: [0, 0.03, 0], tail: [0, 0.29, 0], mass: 0.16, radius: 0.15, joint: 'ball', limit: [-0.6, 0.6, -0.8, 0.8, -0.4, 0.4] },
  ...arm(L, 'l', 5), ...arm(R, 'r', 9), ...leg(L, 'l', 13), ...leg(R, 'r', 16),
];
export const N = BONES.length;
/** bone indices by name: J.hand_r etc. */
export const J = Object.fromEntries(BONES.map((b, i) => [b.name, i])) as Record<BoneName, number>;
export const PARENT = Int8Array.from(BONES.map((b) => b.parent));
export const REST = Float64Array.from(BONES.flatMap((b) => b.rest));
export const TAIL = Float64Array.from(BONES.flatMap((b) => b.tail));
export const LENGTH = Float64Array.from(BONES.map((b) => Math.hypot(b.tail[0], b.tail[1], b.tail[2])));
/** joint positions in model space in the rest pose (also the bind pose of the clay mesh) */
export const REST_WORLD = new Float64Array(N * 3);
for (let i = 0; i < N; i++) { const p = PARENT[i]; for (let k = 0; k < 3; k++) REST_WORLD[i * 3 + k] = REST[i * 3 + k] + (p < 0 ? 0 : REST_WORLD[p * 3 + k]); }

/** A pose: where the pelvis joint is (model space, heights) and one local rotation per bone. */
export interface Pose { root: Float64Array; q: Float64Array }
export function makePose(): Pose { const q = new Float64Array(N * 4); for (let i = 0; i < N; i++) q[i * 4 + 3] = 1; return { root: Float64Array.of(REST[0], REST[1], REST[2]), q }; }
export function copyPose(out: Pose, a: Pose) { out.root.set(a.root); out.q.set(a.q); }

// ------------------------------------------------------------------ quaternion helpers (array + offset, alias-safe)
type A = Float64Array;
export function qset(o: A, oi: number, x: number, y: number, z: number, w: number) { o[oi] = x; o[oi + 1] = y; o[oi + 2] = z; o[oi + 3] = w; }
export function qcopy(o: A, oi: number, a: A, ai: number) { o[oi] = a[ai]; o[oi + 1] = a[ai + 1]; o[oi + 2] = a[ai + 2]; o[oi + 3] = a[ai + 3]; }
/** o = a * b (apply b first, then a) */
export function qmul(o: A, oi: number, a: A, ai: number, b: A, bi: number) {
  const ax = a[ai], ay = a[ai + 1], az = a[ai + 2], aw = a[ai + 3], bx = b[bi], by = b[bi + 1], bz = b[bi + 2], bw = b[bi + 3];
  o[oi] = aw * bx + ax * bw + ay * bz - az * by; o[oi + 1] = aw * by - ax * bz + ay * bw + az * bx;
  o[oi + 2] = aw * bz + ax * by - ay * bx + az * bw; o[oi + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
/** o = conjugate(a) * b: b expressed in a's frame */
export function qmulc(o: A, oi: number, a: A, ai: number, b: A, bi: number) {
  const ax = -a[ai], ay = -a[ai + 1], az = -a[ai + 2], aw = a[ai + 3], bx = b[bi], by = b[bi + 1], bz = b[bi + 2], bw = b[bi + 3];
  o[oi] = aw * bx + ax * bw + ay * bz - az * by; o[oi + 1] = aw * by - ax * bz + ay * bw + az * bx;
  o[oi + 2] = aw * bz + ax * by - ay * bx + az * bw; o[oi + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
/** o = q rotating the vector (x, y, z) */
export function qrot(o: A, oi: number, q: A, qi: number, x: number, y: number, z: number) {
  const qx = q[qi], qy = q[qi + 1], qz = q[qi + 2], qw = q[qi + 3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  o[oi] = x + qw * tx + qy * tz - qz * ty; o[oi + 1] = y + qw * ty + qz * tx - qx * tz; o[oi + 2] = z + qw * tz + qx * ty - qy * tx;
}
export function qaxis(o: A, oi: number, x: number, y: number, z: number, angle: number) { const s = Math.sin(angle * 0.5); o[oi] = x * s; o[oi + 1] = y * s; o[oi + 2] = z * s; o[oi + 3] = Math.cos(angle * 0.5); }
/** yaw about Y, then pitch about X, then roll about Z (q = Ry * Rx * Rz): the order a body turns, nods and tilts in */
export function qeuler(o: A, oi: number, pitchX: number, yawY: number, rollZ: number) {
  const cx = Math.cos(pitchX * 0.5), sx = Math.sin(pitchX * 0.5), cy = Math.cos(yawY * 0.5), sy = Math.sin(yawY * 0.5), cz = Math.cos(rollZ * 0.5), sz = Math.sin(rollZ * 0.5);
  o[oi] = sx * cy * cz + cx * sy * sz; o[oi + 1] = cx * sy * cz - sx * cy * sz; o[oi + 2] = cx * cy * sz - sx * sy * cz; o[oi + 3] = cx * cy * cz + sx * sy * sz;
}
export function qnorm(o: A, oi: number) {
  const l = Math.sqrt(o[oi] * o[oi] + o[oi + 1] * o[oi + 1] + o[oi + 2] * o[oi + 2] + o[oi + 3] * o[oi + 3]);
  if (!(l > 1e-12)) { o[oi] = o[oi + 1] = o[oi + 2] = 0; o[oi + 3] = 1; return; }
  const k = 1 / l; o[oi] *= k; o[oi + 1] *= k; o[oi + 2] *= k; o[oi + 3] *= k;
}
/** shortest-path spherical blend; t = 0 gives a, t = 1 gives b */
export function qslerp(o: A, oi: number, a: A, ai: number, b: A, bi: number, t: number) {
  const ax = a[ai], ay = a[ai + 1], az = a[ai + 2], aw = a[ai + 3]; let bx = b[bi], by = b[bi + 1], bz = b[bi + 2], bw = b[bi + 3];
  let c = ax * bx + ay * by + az * bz + aw * bw; if (c < 0) { c = -c; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let ka = 1 - t, kb = t;
  if (c < 0.9995) { const th = Math.acos(c), s = 1 / Math.sin(th); ka = Math.sin((1 - t) * th) * s; kb = Math.sin(t * th) * s; }
  o[oi] = ax * ka + bx * kb; o[oi + 1] = ay * ka + by * kb; o[oi + 2] = az * ka + bz * kb; o[oi + 3] = aw * ka + bw * kb; qnorm(o, oi);
}
/** rotation whose columns are the given orthonormal axes */
export function qbasis(o: A, oi: number, xx: number, xy: number, xz: number, yx: number, yy: number, yz: number, zx: number, zy: number, zz: number) {
  const tr = xx + yy + zz;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; o[oi] = (yz - zy) / s; o[oi + 1] = (zx - xz) / s; o[oi + 2] = (xy - yx) / s; o[oi + 3] = s * 0.25; }
  else if (xx > yy && xx > zz) { const s = Math.sqrt(1 + xx - yy - zz) * 2; o[oi] = s * 0.25; o[oi + 1] = (yx + xy) / s; o[oi + 2] = (zx + xz) / s; o[oi + 3] = (yz - zy) / s; }
  else if (yy > zz) { const s = Math.sqrt(1 + yy - xx - zz) * 2; o[oi] = (yx + xy) / s; o[oi + 1] = s * 0.25; o[oi + 2] = (zy + yz) / s; o[oi + 3] = (zx - xz) / s; }
  else { const s = Math.sqrt(1 + zz - xx - yy) * 2; o[oi] = (zx + xz) / s; o[oi + 1] = (zy + yz) / s; o[oi + 2] = s * 0.25; o[oi + 3] = (xy - yx) / s; }
  qnorm(o, oi);
}
/** shortest rotation taking unit vector a onto unit vector b */
export function qarc(o: A, oi: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
  const d = ax * bx + ay * by + az * bz;
  if (d < -0.999999) { // opposite: turn half way round any axis square to a
    let px = 0, py = -az, pz = ay; if (Math.abs(ax) > 0.9) { px = -az; py = 0; pz = ax; }
    const l = 1 / Math.sqrt(px * px + py * py + pz * pz); o[oi] = px * l; o[oi + 1] = py * l; o[oi + 2] = pz * l; o[oi + 3] = 0; return;
  }
  o[oi] = ay * bz - az * by; o[oi + 1] = az * bx - ax * bz; o[oi + 2] = ax * by - ay * bx; o[oi + 3] = 1 + d; qnorm(o, oi);
}

// ------------------------------------------------------------------ forward kinematics
const t3 = new Float64Array(3), t4 = new Float64Array(8);
/** Local pose -> model space: wp gets 3 numbers per bone (joint position), wq gets 4 (bone orientation). */
export function fk(p: Pose, wp: A, wq: A) {
  wp[0] = p.root[0]; wp[1] = p.root[1]; wp[2] = p.root[2]; qcopy(wq, 0, p.q, 0);
  for (let i = 1; i < N; i++) {
    const par = PARENT[i]; qmul(wq, i * 4, wq, par * 4, p.q, i * 4);
    qrot(t3, 0, wq, par * 4, REST[i * 3], REST[i * 3 + 1], REST[i * 3 + 2]);
    wp[i * 3] = wp[par * 3] + t3[0]; wp[i * 3 + 1] = wp[par * 3 + 1] + t3[1]; wp[i * 3 + 2] = wp[par * 3 + 2] + t3[2];
  }
}
/** The inverse of fk: model-space joint orientations (and the pelvis position) back to a local pose. This is how a ragdoll solver hands its bodies over. */
export function localFromWorld(wp: A, wq: A, out: Pose) {
  out.root[0] = wp[0]; out.root[1] = wp[1]; out.root[2] = wp[2];
  for (let i = N - 1; i > 0; i--) qmulc(out.q, i * 4, wq, PARENT[i] * 4, wq, i * 4); // children first so wq may alias out.q
  qcopy(out.q, 0, wq, 0);
}
/** Model-space point at the far end of a bone (wrist for the forearm, toe for the foot ...). */
export function tailPoint(i: number, wp: A, wq: A, out: A, oi = 0) {
  qrot(out, oi, wq, i * 4, TAIL[i * 3], TAIL[i * 3 + 1], TAIL[i * 3 + 2]);
  out[oi] += wp[i * 3]; out[oi + 1] += wp[i * 3 + 1]; out[oi + 2] += wp[i * 3 + 2];
}
/** Column-major 4x4 per bone: model-space bone transform times the inverse bind transform, ready for a skinning shader. */
export function skinMatrices(wp: A, wq: A, out: Float32Array | Float64Array) {
  for (let i = 0; i < N; i++) {
    const o = i * 16, x = wq[i * 4], y = wq[i * 4 + 1], z = wq[i * 4 + 2], w = wq[i * 4 + 3];
    const xx = x * (x + x), xy = x * (y + y), xz = x * (z + z), yy = y * (y + y), yz = y * (z + z), zz = z * (z + z), wx = w * (x + x), wy = w * (y + y), wz = w * (z + z);
    const m0 = 1 - yy - zz, m1 = xy + wz, m2 = xz - wy, m4 = xy - wz, m5 = 1 - xx - zz, m6 = yz + wx, m8 = xz + wy, m9 = yz - wx, m10 = 1 - xx - yy;
    const rx = REST_WORLD[i * 3], ry = REST_WORLD[i * 3 + 1], rz = REST_WORLD[i * 3 + 2];
    out[o] = m0; out[o + 1] = m1; out[o + 2] = m2; out[o + 3] = 0; out[o + 4] = m4; out[o + 5] = m5; out[o + 6] = m6; out[o + 7] = 0; out[o + 8] = m8; out[o + 9] = m9; out[o + 10] = m10; out[o + 11] = 0;
    out[o + 12] = wp[i * 3] - (m0 * rx + m4 * ry + m8 * rz); out[o + 13] = wp[i * 3 + 1] - (m1 * rx + m5 * ry + m9 * rz); out[o + 14] = wp[i * 3 + 2] - (m2 * rx + m6 * ry + m10 * rz); out[o + 15] = 1;
  }
}

// ------------------------------------------------------------------ two-bone IK
/**
 * Two-bone IK for a limb whose bones rest pointing down (-Y) and whose middle joint is a hinge about X: both arms
 * and both legs of this skeleton.
 *
 * (rx,ry,rz) is the root joint (hip, shoulder), (tx,ty,tz) where the end joint (ankle, wrist) should go and
 * (px,py,pz) the pole: the direction the middle joint (knee, elbow) is pushed towards. All in model space.
 * `kneeLike` says which way the limb folds in its rest frame: true = the middle joint goes forward and the lower
 * bone folds back (knee), false = the middle joint goes back and the lower bone folds forward (elbow).
 * Writes the model-space orientations of the upper bone at out[oUp..] and the lower bone at out[oLo..].
 * A target out of reach is pulled in to `maxStretch` of the limb's length (never fully straight, so the joint
 * cannot pop), one that is too close is pushed out until the hinge is at `maxFlex`. Returns the distance actually
 * used, so a caller can tell (returned < asked) that the target was not reached.
 */
export function ik2(out: A, oUp: number, oLo: number, rx: number, ry: number, rz: number, tx: number, ty: number, tz: number,
  px: number, py: number, pz: number, l1: number, l2: number, kneeLike: boolean, maxStretch = 0.999, maxFlex = 2.5): number {
  let dx = tx - rx, dy = ty - ry, dz = tz - rz; let d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (!(d > 1e-9 && d < 1e150)) { dx = 0; dy = -1; dz = 0; d = d > 1 ? d : 0; } else { dx /= d; dy /= d; dz /= d; } // target on the root, infinitely far or not a number: reach straight down
  const dMax = (l1 + l2) * maxStretch, dMin = Math.sqrt(l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos(maxFlex)); // law of cosines: hinge angle = pi - interior angle
  d = d > dMax ? dMax : d < dMin ? dMin : d;
  // pole made square to the reach direction; if it is parallel (or garbage) fall back to something that is not
  let k = px * dx + py * dy + pz * dz; let qx = px - dx * k, qy = py - dy * k, qz = pz - dz * k; let ql = Math.sqrt(qx * qx + qy * qy + qz * qz);
  if (!(ql > 1e-6)) { const s = kneeLike ? -1 : 1; if (Math.abs(dz) < 0.9) { qx = 0; qy = 0; qz = s; } else { qx = 0; qy = s; qz = 0; } k = qx * dx + qy * dy + qz * dz; qx -= dx * k; qy -= dy * k; qz -= dz * k; ql = Math.sqrt(qx * qx + qy * qy + qz * qz); }
  qx /= ql; qy /= ql; qz /= ql;
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), hgt = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  // middle joint relative to the root, and the end joint relative to the middle joint
  const mx = dx * a + qx * hgt, my = dy * a + qy * hgt, mz = dz * a + qz * hgt, ex = dx * d - mx, ey = dy * d - my, ez = dz * d - mz;
  // hinge axis: square to the plane of the limb, signed so the rest pose comes out as the identity for both kinds of limb
  const s = kneeLike ? 1 : -1; const hx = (dy * qz - dz * qy) * s, hy = (dz * qx - dx * qz) * s, hz = (dx * qy - dy * qx) * s;
  let yx = -mx / l1, yy = -my / l1, yz = -mz / l1; qbasis(out, oUp, hx, hy, hz, yx, yy, yz, hy * yz - hz * yy, hz * yx - hx * yz, hx * yy - hy * yx);
  yx = -ex / l2; yy = -ey / l2; yz = -ez / l2; qbasis(out, oLo, hx, hy, hz, yx, yy, yz, hy * yz - hz * yy, hz * yx - hx * yz, hx * yy - hy * yx);
  return d;
}

// ------------------------------------------------------------------ joint limits
const AXIS = BONES.map((b) => { const t = b.tail; const ax = Math.abs(t[0]), ay = Math.abs(t[1]), az = Math.abs(t[2]); return ax > ay && ax > az ? 0 : ay > az ? 1 : 2; });
function hingeAngle(i: number, q: A, qi: number) { // signed angle of the twist of q about the hinge axis
  const ax = BONES[i].axis!; const w = q[qi + 3], v = q[qi] * ax[0] + q[qi + 1] * ax[1] + q[qi + 2] * ax[2];
  let a = 2 * Math.atan2(v, w); if (a > Math.PI) a -= 2 * Math.PI; else if (a < -Math.PI) a += 2 * Math.PI; return a;
}
/** Split a ball joint rotation into swing * twist about frame axis k. sw gets the swing's rotation vector (3 numbers, zero along k); returns the twist angle. */
function swingTwist(k: number, q: A, qi: number, sw: A) {
  let x = q[qi], y = q[qi + 1], z = q[qi + 2], w = q[qi + 3]; if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const v = k === 0 ? x : k === 1 ? y : z; const tl = Math.sqrt(v * v + w * w);
  if (tl < 1e-9) { sw[0] = k === 0 ? 0 : x * Math.PI; sw[1] = k === 1 ? 0 : y * Math.PI; sw[2] = k === 2 ? 0 : z * Math.PI; return 0; } // a pure half-turn swing
  const tv = v / tl, tw = w / tl; // twist = (tv on axis k, tw); swing = q * conj(twist)
  t4[0] = k === 0 ? -tv : 0; t4[1] = k === 1 ? -tv : 0; t4[2] = k === 2 ? -tv : 0; t4[3] = tw; t4[4] = x; t4[5] = y; t4[6] = z; t4[7] = w;
  qmul(t4, 4, t4, 4, t4, 0);
  const sl = Math.sqrt(t4[4] * t4[4] + t4[5] * t4[5] + t4[6] * t4[6]); const ang = sl < 1e-12 ? 0 : (2 * Math.atan2(sl, t4[7])) / sl;
  sw[0] = t4[4] * ang; sw[1] = t4[5] * ang; sw[2] = t4[6] * ang; sw[k] = 0;
  return 2 * Math.atan2(tv, tw);
}
/** The joint's angles in the terms its limits are written in: hinge -> out[0]; ball -> rotation-vector components about x, y, z (twist on the tail axis). */
export function jointAngles(i: number, q: A, qi: number, out: A) {
  const b = BONES[i]; out[0] = out[1] = out[2] = 0;
  if (b.joint === 'hinge') out[0] = hingeAngle(i, q, qi);
  else if (b.joint === 'ball') { const k = AXIS[i]; const tw = swingTwist(k, q, qi, out); out[k] = tw; }
}
const sw3 = new Float64Array(3), tq = new Float64Array(8);
/** How far (radians) a local rotation is outside the joint's limits; 0 when it is inside. Hinges also count any rotation off their axis. */
export function limitError(i: number, q: A, qi: number): number {
  const b = BONES[i]; if (b.joint === 'free') return 0;
  if (b.joint === 'hinge') {
    const a = hingeAngle(i, q, qi); const ax = b.axis!; const along = q[qi] * ax[0] + q[qi + 1] * ax[1] + q[qi + 2] * ax[2];
    // whatever part of the rotation is not about the axis is a swing of 2 * asin(|vector part square to the axis|)
    const off = 2 * Math.asin(Math.min(1, Math.sqrt(Math.max(0, q[qi] * q[qi] + q[qi + 1] * q[qi + 1] + q[qi + 2] * q[qi + 2] - along * along))));
    return Math.max(0, b.limit[0] - a, a - b.limit[1], off);
  }
  const k = AXIS[i]; const tw = swingTwist(k, q, qi, sw3); const lim = b.limit; const i1 = (k + 1) % 3, i2 = (k + 2) % 3;
  const a = sw3[i1], c = sw3[i2]; const la = a >= 0 ? lim[i1 * 2 + 1] : -lim[i1 * 2], lc = c >= 0 ? lim[i2 * 2 + 1] : -lim[i2 * 2];
  const e = Math.hypot(a / Math.max(la, 1e-6), c / Math.max(lc, 1e-6));
  return Math.max(0, lim[k * 2] - tw, tw - lim[k * 2 + 1], e > 1 ? Math.hypot(a, c) * (1 - 1 / e) : 0);
}
/** Clamp a local rotation into the joint's limits, in place. Returns true if it had to change anything. */
export function clampJoint(i: number, q: A, qi: number): boolean {
  const b = BONES[i]; if (b.joint === 'free') return false;
  if (b.joint === 'hinge') {
    const a = hingeAngle(i, q, qi); const c = a < b.limit[0] ? b.limit[0] : a > b.limit[1] ? b.limit[1] : a; const ax = b.axis!;
    const pure = Math.abs(Math.abs(q[qi] * ax[0] + q[qi + 1] * ax[1] + q[qi + 2] * ax[2]) - Math.sqrt(q[qi] * q[qi] + q[qi + 1] * q[qi + 1] + q[qi + 2] * q[qi + 2])) < 1e-9;
    if (c === a && pure) return false;
    qaxis(q, qi, ax[0], ax[1], ax[2], c); return true;
  }
  const k = AXIS[i]; let tw = swingTwist(k, q, qi, sw3); const lim = b.limit; const i1 = (k + 1) % 3, i2 = (k + 2) % 3; let changed = false;
  if (tw < lim[k * 2]) { tw = lim[k * 2]; changed = true; } else if (tw > lim[k * 2 + 1]) { tw = lim[k * 2 + 1]; changed = true; }
  const a = sw3[i1], c = sw3[i2]; const la = a >= 0 ? lim[i1 * 2 + 1] : -lim[i1 * 2], lc = c >= 0 ? lim[i2 * 2 + 1] : -lim[i2 * 2];
  const ea = a / Math.max(la, 1e-6), ec = c / Math.max(lc, 1e-6), e = Math.sqrt(ea * ea + ec * ec); if (e > 1) { sw3[i1] = a / e; sw3[i2] = c / e; changed = true; }
  if (!changed) return false;
  const sl = Math.sqrt(sw3[0] * sw3[0] + sw3[1] * sw3[1] + sw3[2] * sw3[2]); if (sl < 1e-12) qset(tq, 0, 0, 0, 0, 1); else qaxis(tq, 0, sw3[0] / sl, sw3[1] / sl, sw3[2] / sl, sl);
  qaxis(tq, 4, k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0, tw); qmul(q, qi, tq, 0, tq, 4); return true;
}
/** Clamp every joint of a pose into its limits. Returns how many joints moved. */
export function clampPose(p: Pose): number { let n = 0; for (let i = 1; i < N; i++) if (clampJoint(i, p.q, i * 4)) n++; return n; }
