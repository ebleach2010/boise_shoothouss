/** Small geometry-building helpers: we write straight into typed-array-backed lists and upload once. */
import * as THREE from 'three';

export class GeoBuf {
  pos: number[] = []; nor: number[] = []; col: number[] = []; wuv: number[] = []; seed: number[] = [];
  get count() { return this.pos.length / 3; }
  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, nx: number, ny: number, nz: number, c: THREE.Color,
      ua = 0, va = 0, ub = 0, vb = 0, uc = 0, vc = 0, seed = -1) {
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(c.r, c.g, c.b, c.r, c.g, c.b, c.r, c.g, c.b);
    this.wuv.push(ua, va, ub, vb, uc, vc); this.seed.push(seed, seed, seed);
  }
  /** vertical quad from (ax,az)->(bx,bz), y0..y1, facing (nx,nz). u0/u1 are metres along the wall. */
  wall(ax: number, az: number, bx: number, bz: number, y0: number, y1: number, nx: number, nz: number, flip: boolean, c: THREE.Color, u0: number, u1: number, seed: number) {
    if (flip) { this.tri(bx, y0, bz, ax, y0, az, ax, y1, az, nx, 0, nz, c, u1, y0, u0, y0, u0, y1, seed); this.tri(bx, y0, bz, ax, y1, az, bx, y1, bz, nx, 0, nz, c, u1, y0, u0, y1, u1, y1, seed); }
    else { this.tri(ax, y0, az, bx, y0, bz, bx, y1, bz, nx, 0, nz, c, u0, y0, u1, y0, u1, y1, seed); this.tri(ax, y0, az, bx, y1, bz, ax, y1, az, nx, 0, nz, c, u0, y0, u1, y1, u0, y1, seed); }
  }
  /** box with a horizontal orientation given by unit axis (ux,uz); y from y0 to y1 */
  box(x: number, z: number, hu: number, hv: number, ux: number, uz: number, y0: number, y1: number, c: THREE.Color, top?: THREE.Color) {
    const vx = -uz, vz = ux;
    const p = (su: number, sv: number): [number, number] => [x + ux * hu * su + vx * hv * sv, z + uz * hu * su + vz * hv * sv];
    const c00 = p(-1, -1), c10 = p(1, -1), c11 = p(1, 1), c01 = p(-1, 1);
    const side = (a: [number, number], b: [number, number], nx: number, nz: number) => {
      this.tri(a[0], y0, a[1], b[0], y1, b[1], b[0], y0, b[1], nx, 0, nz, c); this.tri(a[0], y0, a[1], a[0], y1, a[1], b[0], y1, b[1], nx, 0, nz, c);
    };
    side(c00, c10, -vx, -vz); side(c10, c11, ux, uz); side(c11, c01, vx, vz); side(c01, c00, -ux, -uz);
    const t = top ?? c;
    this.tri(c00[0], y1, c00[1], c11[0], y1, c11[1], c10[0], y1, c10[1], 0, 1, 0, t); this.tri(c00[0], y1, c00[1], c01[0], y1, c01[1], c11[0], y1, c11[1], 0, 1, 0, t);
    if (y0 > 0.01) { this.tri(c00[0], y0, c00[1], c10[0], y0, c10[1], c11[0], y0, c11[1], 0, -1, 0, c); this.tri(c00[0], y0, c00[1], c11[0], y0, c11[1], c01[0], y0, c01[1], 0, -1, 0, c); }
  }
  /** flat polygon (x,z pairs) at height y */
  poly(pts: number[], y: number, c: THREE.Color, up = true) {
    const contour: THREE.Vector2[] = []; for (let i = 0; i < pts.length; i += 2) contour.push(new THREE.Vector2(pts[i], pts[i + 1]));
    let faces: number[][]; try { faces = THREE.ShapeUtils.triangulateShape(contour, []); } catch { return; }
    for (const f of faces) {
      const a = contour[f[0]], b = contour[f[1]], d = contour[f[2]];
      const cross = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x); // >0 means normal points to -y in (x, y, z) with z=contour.y
      const wantFlip = up ? cross > 0 : cross < 0;
      if (wantFlip) this.tri(a.x, y, a.y, d.x, y, d.y, b.x, y, b.y, 0, up ? 1 : -1, 0, c); else this.tri(a.x, y, a.y, b.x, y, b.y, d.x, y, d.y, 0, up ? 1 : -1, 0, c);
    }
  }
  /** ribbon along a polyline (x,z pairs), flat on the ground */
  ribbon(pts: number[], halfW: number, y: number, c: THREE.Color) {
    const n = pts.length / 2; if (n < 2) return;
    let plx = 0, plz = 0, prx = 0, prz = 0;
    for (let i = 0; i < n; i++) {
      const x = pts[i * 2], z = pts[i * 2 + 1];
      const ax = i > 0 ? x - pts[i * 2 - 2] : pts[i * 2 + 2] - x, az = i > 0 ? z - pts[i * 2 - 1] : pts[i * 2 + 3] - z;
      const bx = i < n - 1 ? pts[i * 2 + 2] - x : ax, bz = i < n - 1 ? pts[i * 2 + 3] - z : az;
      const al = Math.hypot(ax, az) || 1, bl = Math.hypot(bx, bz) || 1;
      let nx = -(az / al + bz / bl), nz = ax / al + bx / bl; const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
      const cosHalf = Math.max(0.5, nx * (-az / al) + nz * (ax / al)); const w = halfW / cosHalf;
      const lx = x + nx * w, lz = z + nz * w, rx = x - nx * w, rz = z - nz * w;
      if (i > 0) { this.tri(plx, y, plz, lx, y, lz, rx, y, rz, 0, 1, 0, c); this.tri(plx, y, plz, rx, y, rz, prx, y, prz, 0, 1, 0, c); }
      plx = lx; plz = lz; prx = rx; prz = rz;
    }
  }
  build(withWindowAttrs = false): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (withWindowAttrs) { g.setAttribute('wuv', new THREE.Float32BufferAttribute(this.wuv, 2)); g.setAttribute('bseed', new THREE.Float32BufferAttribute(this.seed, 1)); }
    g.computeBoundingSphere();
    return g;
  }
}
export const hash01 = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
