import { describe, it, expect } from 'vitest';
import { dsin, dcos, dtan, datan, datan2, dacos, dasin, dwrap, len2, len3, PI, TAU, HALF_PI } from '@dr/shared';

const hex = (v: number) => { const b = Buffer.alloc(8); b.writeDoubleBE(v); return b.toString('hex'); };

describe('dmath: deterministic trigonometry', () => {
  it('agrees with Math.* to the last couple of bits over the range the game uses', () => {
    let s = 0, c = 0, a = 0, a2 = 0;
    for (let i = 0; i < 100000; i++) {
      const x = (i / 100000 - 0.5) * 200, t = (i / 100000 - 0.5) * 40;
      s = Math.max(s, Math.abs(dsin(x) - Math.sin(x))); c = Math.max(c, Math.abs(dcos(x) - Math.cos(x)));
      a = Math.max(a, Math.abs(datan(t) - Math.atan(t)));
      a2 = Math.max(a2, Math.abs(datan2(Math.sin(x), Math.cos(x) * 3) - Math.atan2(Math.sin(x), Math.cos(x) * 3)));
    }
    expect(s).toBeLessThan(5e-16); expect(c).toBeLessThan(5e-16); expect(a).toBeLessThan(1e-15); expect(a2).toBeLessThan(2e-15);
  });
  it('stays accurate for large angles (|x| up to 1e6)', () => {
    for (const x of [12345.678, -99999.5, 1e6, -1e6 + 0.25]) { expect(Math.abs(dsin(x) - Math.sin(x))).toBeLessThan(1e-10); expect(Math.abs(dcos(x) - Math.cos(x))).toBeLessThan(1e-10); }
  });
  it('is pinned bit for bit: any change to the kernels or the reduction shows up here', () => {
    const pinned: [number, string, string, string][] = [
      [0.1, '3fb98eaecb8bcb2c', '3fefd712f9a817c0', '3fb983e282e2cc4c'],
      [1, '3feaed548f090cee', '3fe14a280fb5068c', '3fe921fb54442d18'],
      [-2.5, 'bfe326af0dcfcab0', 'bfe9a2f7ef858b7d', 'bff30b6d796a4da8'],
      [3.141592653589793, '3ca1a62633100000', 'bff0000000000000', '3ff433b8a322ddd3'],
      [10, 'bfe1689ef5f34f53', 'bfead9ac890c6b1f', '3ff789bd2c160053'],
      [100.5, 'bf9fb3f833470ff1', '3feffc12adaecec1', '3ff8f93a14d937bd'],
      [-1234.567, 'bfb42e44755bce6c', 'bfefe681a761293f', 'bff91ea9fb6f8f42'],
      [1e-9, '3e112e0be826d695', '3ff0000000000000', '3e112e0be826d695'],
    ];
    for (const [x, s, c, a] of pinned) { expect(hex(dsin(x))).toBe(s); expect(hex(dcos(x))).toBe(c); expect(hex(datan(x))).toBe(a); }
    expect(hex(datan2(1, -2))).toBe('40056c6e7397f5ae'); expect(hex(datan2(-3, 0.5))).toBe('bff67d8863bc99bc'); expect(hex(dacos(0.3))).toBe('3ff441f5ecbeef58');
  });
  it('has exact special values and symmetries', () => {
    expect(dsin(0)).toBe(0); expect(dcos(0)).toBe(1); expect(datan(0)).toBe(0); expect(datan2(0, 0)).toBe(0);
    expect(datan2(1, 0)).toBe(HALF_PI); expect(datan2(-1, 0)).toBe(-HALF_PI); expect(datan2(0, -1)).toBe(PI); expect(datan2(0, 1)).toBe(0);
    for (const x of [0.3, 1.7, 4.4, 9]) { expect(dsin(-x)).toBe(-dsin(x)); expect(dcos(-x)).toBe(dcos(x)); expect(datan(-x)).toBe(-datan(x)); }
    expect(Number.isNaN(datan(NaN))).toBe(true);
    expect(datan(Infinity)).toBe(HALF_PI); expect(datan(1e300)).toBeCloseTo(HALF_PI, 15);
  });
  it('keeps sin^2 + cos^2 = 1 and tan = sin / cos', () => {
    for (let x = -20; x < 20; x += 0.37) { expect(Math.abs(dsin(x) * dsin(x) + dcos(x) * dcos(x) - 1)).toBeLessThan(4e-16); expect(dtan(x)).toBe(dsin(x) / dcos(x)); }
  });
  it('inverse functions, lengths and wrapping', () => {
    expect(dacos(1)).toBe(0); expect(dacos(-1)).toBe(PI); expect(dasin(1)).toBe(HALF_PI); expect(dasin(0.5)).toBeCloseTo(Math.asin(0.5), 15);
    expect(len2(3, 4)).toBe(5); expect(len3(2, 3, 6)).toBe(7);
    expect(dwrap(0)).toBe(0); expect(dwrap(TAU + 0.5)).toBeCloseTo(0.5, 14); expect(dwrap(-TAU - 0.5)).toBeCloseTo(-0.5, 14);
    for (const a of [-50, -3.2, 3.2, 7, 1000.123]) { const w = dwrap(a); expect(w).toBeGreaterThanOrEqual(-PI); expect(w).toBeLessThanOrEqual(PI); expect(Math.abs(dsin(w) - dsin(a))).toBeLessThan(1e-12); }
  });
});
