/**
 * Rigid-body core shared by the chassis and the helicopter. A Body is 13 flat numbers so it can be copied field by
 * field (no allocation) when the client rewinds to a snapshot and replays ~10 unacknowledged ticks.
 *
 * Units: SI (m, kg, s, rad). Position = centre of mass, world frame. Orientation = unit quaternion, body -> world.
 * Linear and angular velocity are in the WORLD frame. Integration is semi-implicit Euler at a fixed sub-step chosen
 * by the caller; the gyroscopic term is deliberately dropped (stable, and irrelevant at these angular rates).
 * Functions use a module-level scratch array: they are not re-entrant, which is fine on one thread.
 */
import { CONFIG } from '../config';
import { dsin, dcos } from './dmath';

export interface Body {
  px: number; py: number; pz: number;             // centre of mass, m
  qx: number; qy: number; qz: number; qw: number; // orientation
  vx: number; vy: number; vz: number;             // m/s
  wx: number; wy: number; wz: number;             // rad/s
}
/** Mass (kg) and principal moments of inertia (kg m^2) about the body's own x (right), y (up), z (back) axes. */
export interface BodyDef { mass: number; ix: number; iy: number; iz: number }
/** Numbers written by packBody: px py pz qx qy qz qw vx vy vz wx wy wz. */
export const BODY_N = 13;

export function newBody(x = 0, y = 0, z = 0, yaw = 0): Body {
  return { px: x, py: y, pz: z, qx: 0, qy: dsin(yaw * 0.5), qz: 0, qw: dcos(yaw * 0.5), vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0 };
}
export function copyBody(d: Body, s: Body): Body {
  d.px = s.px; d.py = s.py; d.pz = s.pz; d.qx = s.qx; d.qy = s.qy; d.qz = s.qz; d.qw = s.qw;
  d.vx = s.vx; d.vy = s.vy; d.vz = s.vz; d.wx = s.wx; d.wy = s.wy; d.wz = s.wz; return d;
}
/** Writes the body into `out` starting at `at`; returns the next free index. Values are NOT rounded: the owner's replay must start from the exact state. */
export function packBody(b: Body, out: number[], at = 0): number {
  out[at] = b.px; out[at + 1] = b.py; out[at + 2] = b.pz; out[at + 3] = b.qx; out[at + 4] = b.qy; out[at + 5] = b.qz; out[at + 6] = b.qw;
  out[at + 7] = b.vx; out[at + 8] = b.vy; out[at + 9] = b.vz; out[at + 10] = b.wx; out[at + 11] = b.wy; out[at + 12] = b.wz; return at + BODY_N;
}
export function unpackBody(b: Body, a: readonly number[], at = 0): number {
  b.px = a[at]; b.py = a[at + 1]; b.pz = a[at + 2]; b.qx = a[at + 3]; b.qy = a[at + 4]; b.qz = a[at + 5]; b.qw = a[at + 6];
  b.vx = a[at + 7]; b.vy = a[at + 8]; b.vz = a[at + 9]; b.wx = a[at + 10]; b.wy = a[at + 11]; b.wz = a[at + 12]; return at + BODY_N;
}
/** Inertia of a solid box with the given HALF extents. */
export function boxInertia(mass: number, hx: number, hy: number, hz: number, out: BodyDef): BodyDef {
  out.mass = mass; out.ix = (mass / 3) * (hy * hy + hz * hz); out.iy = (mass / 3) * (hx * hx + hz * hz); out.iz = (mass / 3) * (hx * hx + hy * hy); return out;
}

// scratch. A typed array, not three `let`s: V8 boxes every double stored into a module-level variable (16 bytes each, measured 80 bytes
// per integrateBody with a torque), while a store into a Float64Array allocates nothing
const S = new Float64Array(3);
/** body-local -> world, result in S */
function rot(b: Body, x: number, y: number, z: number) {
  const tx = 2 * (b.qy * z - b.qz * y), ty = 2 * (b.qz * x - b.qx * z), tz = 2 * (b.qx * y - b.qy * x);
  S[0] = x + b.qw * tx + (b.qy * tz - b.qz * ty); S[1] = y + b.qw * ty + (b.qz * tx - b.qx * tz); S[2] = z + b.qw * tz + (b.qx * ty - b.qy * tx);
}
/** world -> body-local, result in S */
function rotInv(b: Body, x: number, y: number, z: number) {
  const tx = -2 * (b.qy * z - b.qz * y), ty = -2 * (b.qz * x - b.qx * z), tz = -2 * (b.qx * y - b.qy * x);
  S[0] = x + b.qw * tx - (b.qy * tz - b.qz * ty); S[1] = y + b.qw * ty - (b.qz * tx - b.qx * tz); S[2] = z + b.qw * tz - (b.qx * ty - b.qy * tx);
}
/** Rotates a body-local vector into the world. */
export function bodyToWorld(b: Body, x: number, y: number, z: number, out: { x: number; y: number; z: number }) { rot(b, x, y, z); out.x = S[0]; out.y = S[1]; out.z = S[2]; return out; }
/** Rotates a world vector into the body frame. */
export function worldToBody(b: Body, x: number, y: number, z: number, out: { x: number; y: number; z: number }) { rotInv(b, x, y, z); out.x = S[0]; out.y = S[1]; out.z = S[2]; return out; }

/** Velocity of the material point at world offset r from the centre of mass: v + w x r. */
export function pointVel(b: Body, rx: number, ry: number, rz: number, out: { x: number; y: number; z: number }) {
  out.x = b.vx + (b.wy * rz - b.wz * ry); out.y = b.vy + (b.wz * rx - b.wx * rz); out.z = b.vz + (b.wx * ry - b.wy * rx); return out;
}
/** Adds a world-frame angular impulse L (N m s): w += R * (I^-1 * (R^T * L)). */
export function applyAngularImpulse(b: Body, d: BodyDef, lx: number, ly: number, lz: number): void {
  rotInv(b, lx, ly, lz); rot(b, S[0] / d.ix, S[1] / d.iy, S[2] / d.iz);
  b.wx += S[0]; b.wy += S[1]; b.wz += S[2];
}
/** Applies impulse J (N s, world) at world offset r from the centre of mass. */
export function applyImpulse(b: Body, d: BodyDef, jx: number, jy: number, jz: number, rx: number, ry: number, rz: number): void {
  const k = 1 / d.mass; b.vx += jx * k; b.vy += jy * k; b.vz += jz * k;
  applyAngularImpulse(b, d, ry * jz - rz * jy, rz * jx - rx * jz, rx * jy - ry * jx);
}
/** What integrateBodyF reads: force x y z (N), torque x y z (N m), all world frame, then the time step (s). */
export const BODY_F = new Float64Array(7);
/**
 * One semi-implicit Euler step: velocities from the accumulated world force F (N) and torque T (N m) first, then the
 * pose from the NEW velocities. Speeds are clamped to CONFIG.physics.maxLinVel / maxAngVel so no impulse can launch a
 * body through the map or spin it into a blur. Gravity is the caller's business (add mass * g to fy).
 */
export function integrateBody(b: Body, d: BodyDef, fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, dt: number): void {
  const F = BODY_F; F[0] = fx; F[1] = fy; F[2] = fz; F[3] = tx; F[4] = ty; F[5] = tz; F[6] = dt; integrateBodyF(b, d);
}
/**
 * integrateBody with its seven numbers taken from BODY_F (force x y z, torque x y z, dt). For step functions too large
 * for V8 to inline their callees: every double passed to a call that is not inlined is boxed (a 16-byte allocation),
 * which the nine arguments of integrateBody did four times per tick in stepChassis. Bit-identical to integrateBody.
 */
export function integrateBodyF(b: Body, d: BodyDef): void {
  const F = BODY_F, fx = F[0], fy = F[1], fz = F[2], tx = F[3], ty = F[4], tz = F[5], dt = F[6];
  const k = dt / d.mass; b.vx += fx * k; b.vy += fy * k; b.vz += fz * k;
  if (tx !== 0 || ty !== 0 || tz !== 0) applyAngularImpulse(b, d, tx * dt, ty * dt, tz * dt);
  const P = CONFIG.physics;
  const v2 = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz; if (v2 > P.maxLinVel * P.maxLinVel) { const s = P.maxLinVel / Math.sqrt(v2); b.vx *= s; b.vy *= s; b.vz *= s; }
  const w2 = b.wx * b.wx + b.wy * b.wy + b.wz * b.wz; if (w2 > P.maxAngVel * P.maxAngVel) { const s = P.maxAngVel / Math.sqrt(w2); b.wx *= s; b.wy *= s; b.wz *= s; }
  b.px += b.vx * dt; b.py += b.vy * dt; b.pz += b.vz * dt;
  const h = 0.5 * dt;
  const qx = b.qx + h * (b.wx * b.qw + b.wy * b.qz - b.wz * b.qy), qy = b.qy + h * (b.wy * b.qw + b.wz * b.qx - b.wx * b.qz);
  const qz = b.qz + h * (b.wz * b.qw + b.wx * b.qy - b.wy * b.qx), qw = b.qw - h * (b.wx * b.qx + b.wy * b.qy + b.wz * b.qz);
  const n = 1 / Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
  b.qx = qx * n; b.qy = qy * n; b.qz = qz * n; b.qw = qw * n;
}
/** Signed speed along the body's forward (-z) axis: what VSnap.sp and the engine sound use. */
export function forwardSpeed(b: Body): number { rot(b, 0, 0, -1); return b.vx * S[0] + b.vy * S[1] + b.vz * S[2]; }
/** Kinetic energy, J. For tests and the physics benchmark. */
export function kineticEnergy(b: Body, d: BodyDef): number {
  rotInv(b, b.wx, b.wy, b.wz);
  return 0.5 * d.mass * (b.vx * b.vx + b.vy * b.vy + b.vz * b.vz) + 0.5 * (d.ix * S[0] * S[0] + d.iy * S[1] * S[1] + d.iz * S[2] * S[2]);
}
