/**
 * Pure helpers the vehicles and seats systems (Build 3) share: interpolating a rigid body's replicated pose, placing a
 * drawn model on the physics body, turning the simulation's wheel contact into the compression a view draws, and the
 * seat arithmetic of VSnap. No THREE scene objects, no game state: unit-tested in client/test/vehicles2.test.ts.
 */
import type { VSnap } from '@dr/shared';
import type { VehicleDims } from './dims';

/** One replicated pose of a vehicle body: server time, centre of mass, orientation, front-wheel angle, forward speed, VF bits, hit points. */
export interface BodySample { t: number; x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number; sa: number; sp: number; f: number; hp: number }
/** A pose being drawn (centre of mass and orientation), plus the front-wheel angle and forward speed. */
export interface BodyPose { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number; sa: number; sp: number }
export const newPose = (): BodyPose => ({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, sa: 0, sp: 0 });

/** A VSnap as a sample at server time t. A v1 vehicle (no y / q) is upright at its heading with its centre of mass at `rideY`. */
export function sampleOf(t: number, v: VSnap, rideY: number): BodySample {
  const q = v.q; const h = v.yw / 2;
  return { t, x: v.x, y: v.y ?? rideY, z: v.z, qx: q ? q[0] : 0, qy: q ? q[1] : Math.sin(h), qz: q ? q[2] : 0, qw: q ? q[3] : Math.cos(h), sa: v.sa ?? 0, sp: v.sp, f: v.f, hp: v.hp ?? 0 };
}

/**
 * The pose at server time `t` from a buffer sorted by time: linear in position, angle and speed, normalised linear
 * along the SHORT arc in orientation (q and -q are one orientation). Before the first sample: the first; after the last:
 * the last (no extrapolation). False when the buffer is empty.
 */
export function interpPose(buf: readonly BodySample[], t: number, out: BodyPose): boolean {
  if (!buf.length) return false;
  let i = buf.length - 1; while (i > 0 && buf[i].t > t) i--;
  const a = buf[i], b = buf[Math.min(i + 1, buf.length - 1)];
  const k = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
  out.x = a.x + (b.x - a.x) * k; out.y = a.y + (b.y - a.y) * k; out.z = a.z + (b.z - a.z) * k; out.sa = a.sa + (b.sa - a.sa) * k; out.sp = a.sp + (b.sp - a.sp) * k;
  nlerpQ(a.qx, a.qy, a.qz, a.qw, b.qx, b.qy, b.qz, b.qw, k, out);
  return true;
}
/** Normalised linear blend of two quaternions on the short arc, into out.qx..qw. */
export function nlerpQ(ax: number, ay: number, az: number, aw: number, bx: number, by: number, bz: number, bw: number, k: number, out: { qx: number; qy: number; qz: number; qw: number }) {
  const s = ax * bx + ay * by + az * bz + aw * bw < 0 ? -1 : 1;
  const x = ax + (bx * s - ax) * k, y = ay + (by * s - ay) * k, z = az + (bz * s - az) * k, w = aw + (bw * s - aw) * k; const l = Math.hypot(x, y, z, w) || 1;
  out.qx = x / l; out.qy = y / l; out.qz = z / l; out.qw = w / l;
}

/**
 * Where VehicleView.setChassis must be told the body is so that the drawn model stands on the ground the physics body
 * stands on. The simulation keeps the centre of mass `ride` (ChassisDef.ride) above the road at rest; the drawn model
 * puts it dims.com[1] above its origin, which is on the ground. So the point handed to setChassis is the centre of mass
 * moved along the body's up axis by com[1] - ride: the model's origin then lands on the road under the body at rest,
 * and every wheel the simulation holds on the ground is drawn touching it (wheelCompression does the rest).
 */
export function chassisPoint(p: { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number }, comY: number, ride: number, out: { x: number; y: number; z: number }) {
  const { qx: x, qy: y, qz: z, qw: w } = p, k = comY - ride;
  out.x = p.x + 2 * (x * y - w * z) * k; out.y = p.y + (1 - 2 * (x * x + z * z)) * k; out.z = p.z + 2 * (y * z + w * x) * k;
  return out;
}
/** Model origin of a drawn vehicle whose body is at pose p: the centre of mass less `ride` along the up axis. */
export function modelOrigin(p: { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number }, ride: number, out: { x: number; y: number; z: number }) {
  return chassisPoint(p, 0, ride, out);
}
/**
 * The 0..1 compression a view draws (VehicleView.setWheels) for a wheel whose tyre meets the road at world point c,
 * with the model's origin at o and orientation q: the height of c in the model frame decides where the hub must be
 * (wheelY = radius + (compression - rest) * travel = c.y + radius), so the drawn tyre touches the road the simulation's
 * tyre touches. Clamped to the drawn travel.
 */
export function wheelCompression(d: VehicleDims, ox: number, oy: number, oz: number, qx: number, qy: number, qz: number, qw: number, cx: number, cy: number, cz: number): number {
  const s = d.suspension; if (!(s.travel > 0)) return 0;
  const dx = cx - ox, dy = cy - oy, dz = cz - oz;
  // y of R^T (c - o): the dot product with the body's up axis (middle column of R)
  const ly = 2 * (qx * qy - qw * qz) * dx + (1 - 2 * (qx * qx + qz * qz)) * dy + 2 * (qy * qz + qw * qx) * dz;
  return Math.min(1, Math.max(0, ly / s.travel + s.rest));
}
/** Heading of a body (0 faces -Z, as yaw everywhere): its forward axis laid flat. */
/** The model's nose (-Z rotated by q) projected on the ground, unit length, into out[0], out[1]; false when it points straight up or down. */
export function noseXZ(qx: number, qy: number, qz: number, qw: number, out: number[]): boolean {
  const fx = -2 * (qx * qz + qw * qy), fz = -(1 - 2 * (qx * qx + qy * qy)); const l = Math.hypot(fx, fz);
  if (l < 1e-6) return false; out[0] = fx / l; out[1] = fz / l; return true;
}

export function headingOf(qx: number, qy: number, qz: number, qw: number): number {
  const fx = -2 * (qx * qz + qw * qy), fz = -(1 - 2 * (qx * qx + qy * qy)); // R * (0, 0, -1)
  return Math.atan2(-fx, -fz);
}

/** Who sits in seat i of a replicated vehicle: VSnap.se when sent, else the driver in seat 0 and nobody elsewhere. */
export const seatOccupant = (v: VSnap, i: number): number => (v.se ? v.se[i] ?? -1 : i === 0 ? v.dr : -1);
/** The next free seat after `from` (wrapping round), or -1 when every other seat is taken. */
export function nextFreeSeat(v: VSnap, seats: number, from: number): number {
  for (let k = 1; k < seats; k++) { const i = (from + k) % seats; if (seatOccupant(v, i) < 0) return i; }
  return -1;
}
