/**
 * Vector and quaternion helpers for the shared physics. Plain objects, out-parameter style, no allocation in the
 * hot path. Frames: world x east, y up, z SOUTH. Body-local +x right, +y up, -z forward, so yaw 0 faces -Z exactly
 * like fwdX/fwdZ in sim.ts. A quaternion rotates body-local vectors into the world. Outputs may alias inputs.
 * Only exact operations and dmath (see dmath.ts for why).
 */
import { dsin, dcos, datan2 } from './dmath';

export interface V3 { x: number; y: number; z: number }
export interface Quat { x: number; y: number; z: number; w: number }

export const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });
export const quat = (x = 0, y = 0, z = 0, w = 1): Quat => ({ x, y, z, w });
export function vset(o: V3, x: number, y: number, z: number): V3 { o.x = x; o.y = y; o.z = z; return o; }
export function vcopy(o: V3, a: V3): V3 { o.x = a.x; o.y = a.y; o.z = a.z; return o; }
export function vadd(o: V3, a: V3, b: V3): V3 { o.x = a.x + b.x; o.y = a.y + b.y; o.z = a.z + b.z; return o; }
export function vsub(o: V3, a: V3, b: V3): V3 { o.x = a.x - b.x; o.y = a.y - b.y; o.z = a.z - b.z; return o; }
export function vscale(o: V3, a: V3, s: number): V3 { o.x = a.x * s; o.y = a.y * s; o.z = a.z * s; return o; }
/** o = a + b * s */
export function vaddScaled(o: V3, a: V3, b: V3, s: number): V3 { o.x = a.x + b.x * s; o.y = a.y + b.y * s; o.z = a.z + b.z * s; return o; }
export const vdot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export function vcross(o: V3, a: V3, b: V3): V3 {
  const x = a.y * b.z - a.z * b.y, y = a.z * b.x - a.x * b.z, z = a.x * b.y - a.y * b.x;
  o.x = x; o.y = y; o.z = z; return o;
}
export const vlen = (a: V3): number => Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
/** Normalises; a zero vector stays zero. */
export function vnorm(o: V3, a: V3): V3 { const l = vlen(a); const k = l > 1e-12 ? 1 / l : 0; o.x = a.x * k; o.y = a.y * k; o.z = a.z * k; return o; }

export function qcopy(o: Quat, a: Quat): Quat { o.x = a.x; o.y = a.y; o.z = a.z; o.w = a.w; return o; }
/** Rotation about +Y by `yaw` radians: yaw 0 faces -Z, positive yaw turns left (the three.js convention used everywhere). */
export function qfromYaw(o: Quat, yaw: number): Quat { o.x = 0; o.y = dsin(yaw * 0.5); o.z = 0; o.w = dcos(yaw * 0.5); return o; }
/** Rotation of `angle` radians about a UNIT axis. */
export function qfromAxisAngle(o: Quat, ax: number, ay: number, az: number, angle: number): Quat {
  const s = dsin(angle * 0.5); o.x = ax * s; o.y = ay * s; o.z = az * s; o.w = dcos(angle * 0.5); return o;
}
/** o = a * b (apply b first, then a). */
export function qmul(o: Quat, a: Quat, b: Quat): Quat {
  const x = a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y = a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x;
  const z = a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w, w = a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z;
  o.x = x; o.y = y; o.z = z; o.w = w; return o;
}
export function qnorm(o: Quat): Quat {
  const l = Math.sqrt(o.x * o.x + o.y * o.y + o.z * o.z + o.w * o.w);
  if (l > 1e-12) { const k = 1 / l; o.x *= k; o.y *= k; o.z *= k; o.w *= k; } else { o.x = 0; o.y = 0; o.z = 0; o.w = 1; }
  return o;
}
/** Body-local -> world. */
export function qrot(o: V3, q: Quat, v: V3): V3 {
  const tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x);
  const x = v.x + q.w * tx + (q.y * tz - q.z * ty), y = v.y + q.w * ty + (q.z * tx - q.x * tz), z = v.z + q.w * tz + (q.x * ty - q.y * tx);
  o.x = x; o.y = y; o.z = z; return o;
}
/** World -> body-local (rotation by the conjugate). */
export function qrotInv(o: V3, q: Quat, v: V3): V3 {
  const tx = -2 * (q.y * v.z - q.z * v.y), ty = -2 * (q.z * v.x - q.x * v.z), tz = -2 * (q.x * v.y - q.y * v.x);
  const x = v.x + q.w * tx - (q.y * tz - q.z * ty), y = v.y + q.w * ty - (q.z * tx - q.x * tz), z = v.z + q.w * tz - (q.x * ty - q.y * tx);
  o.x = x; o.y = y; o.z = z; return o;
}
/** Advances q by a WORLD-frame angular velocity (rad/s) for dt: q += 0.5 * dt * (w (x) q), then renormalises. */
export function qintegrate(q: Quat, wx: number, wy: number, wz: number, dt: number): Quat {
  const h = 0.5 * dt;
  const x = q.x + h * (wx * q.w + wy * q.z - wz * q.y), y = q.y + h * (wy * q.w + wz * q.x - wx * q.z);
  const z = q.z + h * (wz * q.w + wx * q.y - wy * q.x), w = q.w - h * (wx * q.x + wy * q.y + wz * q.z);
  q.x = x; q.y = y; q.z = z; q.w = w; return qnorm(q);
}
/** World directions of the body axes. */
export function qright(o: V3, q: Quat): V3 { return qrot(o, q, vset(o, 1, 0, 0)); }
export function qup(o: V3, q: Quat): V3 { return qrot(o, q, vset(o, 0, 1, 0)); }
export function qfwd(o: V3, q: Quat): V3 { return qrot(o, q, vset(o, 0, 0, -1)); }
const tmp: V3 = { x: 0, y: 0, z: 0 };
/** Heading of the body's forward axis, same convention as MoveState.yaw. For the wire (VSnap.yw) and rendering, never fed back into an integrator. */
export function qyaw(q: Quat): number { qfwd(tmp, q); return datan2(-tmp.x, -tmp.z); }
