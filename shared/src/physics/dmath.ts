/**
 * Deterministic maths for the shared simulation.
 *
 * ECMAScript only guarantees correctly rounded results for + - * / and Math.sqrt. Math.sin, cos, tan, atan2, pow,
 * hypot, exp and friends are "implementation-approximated": V8, JavaScriptCore and SpiderMonkey may differ in the last
 * bit, and a last-bit difference inside an integrator is a prediction mismatch between server and client.
 * Everything under shared/src/physics and shared/src/lighting therefore uses the functions below (built from exact
 * operations only, so they are bit-identical on every engine) and never the Math.* versions.
 * shared/test/determinism.test.ts scans those folders to keep it that way.
 *
 * Accuracy: about 1e-15 absolute for |x| <= 1e6 (angles in this game are a few turns at most).
 */
export const PI = 3.141592653589793;
export const TAU = 6.283185307179586;
export const HALF_PI = 1.5707963267948966;

const PIO2_HI = 1.5707963267341256;    // first 33 bits of pi/2: k * PIO2_HI is exact for |k| < 2^20
const PIO2_LO = 6.077100506506192e-11; // pi/2 - PIO2_HI
const TWO_OVER_PI = 0.6366197723675814;
const SQRT3 = 1.7320508075688772;
const PI_6 = 0.5235987755982988;
const TAN_PI_12 = 0.2679491924311227;

/** Taylor kernels on [-pi/4, pi/4]; truncation error below 1e-16. */
function sinK(r: number): number {
  const z = r * r;
  return r + r * z * (-1 / 6 + z * (1 / 120 + z * (-1 / 5040 + z * (1 / 362880 + z * (-1 / 39916800 + z * (1 / 6227020800 + z * (-1 / 1307674368000)))))));
}
function cosK(r: number): number {
  const z = r * r;
  return 1 - 0.5 * z + z * z * (1 / 24 + z * (-1 / 720 + z * (1 / 40320 + z * (-1 / 3628800 + z * (1 / 479001600 + z * (-1 / 87178291200 + z * (1 / 20922789888000)))))));
}

export function dsin(x: number): number {
  const k = Math.round(x * TWO_OVER_PI); const r = (x - k * PIO2_HI) - k * PIO2_LO;
  switch (k & 3) { case 0: return sinK(r); case 1: return cosK(r); case 2: return -sinK(r); default: return -cosK(r); }
}
export function dcos(x: number): number {
  const k = Math.round(x * TWO_OVER_PI); const r = (x - k * PIO2_HI) - k * PIO2_LO;
  switch (k & 3) { case 0: return cosK(r); case 1: return -sinK(r); case 2: return -cosK(r); default: return sinK(r); }
}
export const dtan = (x: number): number => dsin(x) / dcos(x);

/** atan for |z| <= tan(pi/12): alternating series to z^29, truncation error below 1e-19. */
function atanK(z: number): number {
  const s = z * z;
  return z * (1 + s * (-1 / 3 + s * (1 / 5 + s * (-1 / 7 + s * (1 / 9 + s * (-1 / 11 + s * (1 / 13 + s * (-1 / 15 + s * (1 / 17 + s * (-1 / 19
    + s * (1 / 21 + s * (-1 / 23 + s * (1 / 25 + s * (-1 / 27 + s * (1 / 29)))))))))))))));
}
export function datan(t: number): number {
  if (t !== t) return t;
  const neg = t < 0; let a = neg ? -t : t; let r: number;
  if (a > 1) { a = 1 / a; r = HALF_PI - (a > TAN_PI_12 ? PI_6 + atanK((SQRT3 * a - 1) / (SQRT3 + a)) : atanK(a)); }
  else r = a > TAN_PI_12 ? PI_6 + atanK((SQRT3 * a - 1) / (SQRT3 + a)) : atanK(a);
  return neg ? -r : r;
}
/** Same quadrant convention as Math.atan2; (0, 0) gives 0. */
export function datan2(y: number, x: number): number {
  if (x > 0) return datan(y / x);
  if (x < 0) return y >= 0 ? datan(y / x) + PI : datan(y / x) - PI;
  return y > 0 ? HALF_PI : y < 0 ? -HALF_PI : 0;
}
export const dacos = (x: number): number => datan2(Math.sqrt(Math.max(0, 1 - x * x)), x);
export const dasin = (x: number): number => datan2(x, Math.sqrt(Math.max(0, 1 - x * x)));
/** Exact replacements for Math.hypot. */
export const len2 = (x: number, z: number): number => Math.sqrt(x * x + z * z);
export const len3 = (x: number, y: number, z: number): number => Math.sqrt(x * x + y * y + z * z);
/** Wraps an angle into (-pi, pi]. */
export function dwrap(a: number): number { const k = Math.round(a / TAU); return a - k * TAU; }
