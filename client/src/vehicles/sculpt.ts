/**
 * Sculpting kit for the vehicle models. Everything a vehicle is made of is generated here, in code.
 *
 * A Sculpt collects triangles for ONE mesh. Each vertex carries a colour (so one material paints the whole body),
 * a surface cell and a part tag:
 *  - the cell picks a texel of two tiny lookup textures: a static one holding roughness / metalness per surface
 *    class (paint, rubber, chrome ...) and a per-vehicle one holding emissive light per LAMP. That is how a whole
 *    car body - paintwork, tyres' rubber trim, chrome, every lamp lens - is a single draw call with a single
 *    MeshStandardMaterial, while each lamp can still be switched on its own;
 *  - the tag names the part a vertex belongs to (bonnet, bumper, door ...) and never reaches the GPU: the damage
 *    and door code uses it to re-pose parts by moving vertices, which costs no extra draw calls.
 * Geometry is non-indexed; nothing in here runs per frame.
 */
import * as THREE from 'three';

export type V3 = readonly [number, number, number];
export const CELLS = 16;
/** Surface classes (cells 0..3). Lamp n of a vehicle is cell SURF.lamp + n (up to 12 lamps). */
export const SURF = { paint: 0, matte: 1, chrome: 2, satin: 3, lamp: 4 } as const;
/** A vertex tag is a part number (tag & PART) plus, for anything painted ON a panel (lettering, seams, stripes), the DECAL bit: see Deform in view.ts. */
export const PART = 63, DECAL = 64;
const ROUGH = [0.34, 0.92, 0.22, 0.6], METAL = [0.1, 0, 0.55, 0.12], LENS_ROUGH = 0.16;

let orm: THREE.DataTexture | null = null;
/** Roughness (G) and metalness (B) per cell. One texture for every vehicle; never disposed. */
export function ormTexture(): THREE.DataTexture {
  if (orm) return orm;
  const d = new Uint8Array(CELLS * 4);
  for (let i = 0; i < CELLS; i++) { d[i * 4] = 255; d[i * 4 + 1] = Math.round((i < SURF.lamp ? ROUGH[i] : LENS_ROUGH) * 255); d[i * 4 + 2] = Math.round((i < SURF.lamp ? METAL[i] : 0) * 255); d[i * 4 + 3] = 255; }
  orm = new THREE.DataTexture(d, CELLS, 1, THREE.RGBAFormat, THREE.UnsignedByteType); orm.magFilter = orm.minFilter = THREE.NearestFilter; orm.generateMipmaps = false; orm.colorSpace = THREE.NoColorSpace; orm.needsUpdate = true; orm.name = 'vehicle-orm';
  return orm;
}

const _c = new THREE.Color(), _p = new THREE.Vector3(), _n = new THREE.Vector3(), _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3(), _nm = new THREE.Matrix3();
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), SC = new THREE.Vector3(), PP = new THREE.Vector3();
/** A transform for the very next Sculpt call (one shared matrix: do not keep it). Rotation order XYZ. */
export function xf(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): THREE.Matrix4 { return M.compose(PP.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), SC.set(sx, sy, sz)); }
export const keyed = (t: readonly (readonly [number, number])[]) => (z: number): number => {
  if (z <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) if (z <= t[i][0]) { const a = t[i - 1], b = t[i]; return a[1] + ((b[1] - a[1]) * (z - a[0])) / (b[0] - a[0]); }
  return t[t.length - 1][1];
};
export const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// 5 x 7 dot-matrix letters drawn for this game (rows top to bottom, bit 4 = left column).
const GLYPHS: Record<string, number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30], E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 25, 21, 19, 17, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16], Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 27, 17], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31], 0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31], 3: [30, 1, 1, 14, 1, 1, 30],
  4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8], 8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12],
  '-': [0, 0, 0, 31, 0, 0, 0], '.': [0, 0, 0, 0, 0, 12, 12], ' ': [0, 0, 0, 0, 0, 0, 0],
};
/** Width in pixels of a string in the dot-matrix font. */
export const textWidth = (s: string) => s.length * 6 - 1;

export class Sculpt {
  readonly pos: number[] = []; readonly nrm: number[] = []; readonly col: number[] = []; readonly cells: number[] = []; readonly tags: number[] = [];
  private r = 1; private g = 1; private b = 1; private cell: number = SURF.paint; private tg = 0; private dc = 0;
  get vertices() { return this.tags.length; }
  get triangles() { return this.tags.length / 3; }
  /** Colour (sRGB hex) and surface cell of everything added from now on. */
  ink(hex: number, cell: number = SURF.paint) { _c.setHex(hex); this.r = _c.r; this.g = _c.g; this.b = _c.b; this.cell = cell; return this; }
  tag(t: number) { this.tg = t; return this; }
  /** Everything added from now on is (or is no longer) a decal: paint lying on the panel under it. */
  decal(on = true) { this.dc = on ? DECAL : 0; return this; }
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number) { this.pos.push(x, y, z); this.nrm.push(nx, ny, nz); this.col.push(this.r, this.g, this.b); this.cells.push(this.cell); this.tags.push(this.tg | this.dc); }
  /** Flat triangle, counter-clockwise seen from outside. */
  tri(a: V3, b: V3, c: V3) {
    _e1.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); _e2.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]); _n.crossVectors(_e1, _e2); const l = _n.length(); if (l < 1e-10) return this; _n.multiplyScalar(1 / l);
    this.v(a[0], a[1], a[2], _n.x, _n.y, _n.z); this.v(b[0], b[1], b[2], _n.x, _n.y, _n.z); this.v(c[0], c[1], c[2], _n.x, _n.y, _n.z); return this;
  }
  quad(a: V3, b: V3, c: V3, d: V3) { return this.tri(a, b, c).tri(a, c, d); }
  /** Flat polygon fan, wound whichever way makes it face (nx, ny, nz): no winding puzzles for flat panels. */
  face(pts: readonly V3[], nx: number, ny: number, nz: number) {
    const a = pts[0]; let b = pts[1], c = pts[2];
    _e1.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); _e2.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]); _n.crossVectors(_e1, _e2); const flip = _n.x * nx + _n.y * ny + _n.z * nz < 0;
    for (let i = 1; i + 1 < pts.length; i++) { b = pts[i]; c = pts[i + 1]; if (flip) this.tri(a, c, b); else this.tri(a, b, c); }
    return this;
  }
  /** Bake a three.js geometry (consumed and disposed) through an optional matrix. */
  add(g: THREE.BufferGeometry, m?: THREE.Matrix4) {
    const ng = g.index ? g.toNonIndexed() : g; const p = ng.attributes.position, n = ng.attributes.normal; const flip = !!m && m.determinant() < 0; if (m) _nm.getNormalMatrix(m);
    for (let i = 0; i < p.count; i += 3) for (let k = 0; k < 3; k++) {
      const j = i + (flip ? 2 - k : k); _p.fromBufferAttribute(p, j); _n.fromBufferAttribute(n, j);
      if (m) { _p.applyMatrix4(m); _n.applyMatrix3(_nm).normalize(); }
      this.v(_p.x, _p.y, _p.z, _n.x, _n.y, _n.z);
    }
    if (ng !== g) ng.dispose(); g.dispose(); return this;
  }
  box(w: number, h: number, d: number, m?: THREE.Matrix4) { return this.add(new THREE.BoxGeometry(w, h, d), m); }
  /**
   * Box with rounded edges and smooth normals: the workhorse that keeps the models from looking like stacked crates.
   * k = segments per rounded edge (1 = chamfer shaded round, 108 triangles; 2 = 300).
   */
  rbox(w: number, h: number, d: number, r: number, m?: THREE.Matrix4, k = 1) {
    const n = 2 * k + 1; const g = new THREE.BoxGeometry(w, h, d, n, n, n); const p = g.attributes.position, nn = g.attributes.normal; const hs = [w / 2, h / 2, d / 2]; r = Math.min(r, hs[0], hs[1], hs[2]);
    const o = [0, 0, 0], inn = [0, 0, 0];
    for (let i = 0; i < p.count; i++) {
      let l = 0;
      for (let a = 0; a < 3; a++) {
        const u = p.getComponent(i, a), hu = hs[a]; const q = Math.round(((Math.abs(u) / hu) * n - 1) / 2); // 0 = start of the rounding, k = outer face
        const pre = hu - r + (r * q) / k; inn[a] = Math.sign(u) * Math.min(pre, hu - r); o[a] = Math.sign(u) * pre - inn[a]; l += o[a] * o[a];
      }
      l = Math.sqrt(l) || 1; p.setXYZ(i, inn[0] + (o[0] / l) * r, inn[1] + (o[1] / l) * r, inn[2] + (o[2] / l) * r); nn.setXYZ(i, o[0] / l, o[1] / l, o[2] / l);
    }
    return this.add(g, m);
  }
  /** Cylinder / cone along local Y. */
  cyl(rTop: number, rBot: number, len: number, seg: number, m?: THREE.Matrix4, open = false) { return this.add(new THREE.CylinderGeometry(rTop, rBot, len, seg, 1, open), m); }
  ball(r: number, ws: number, hs: number, m?: THREE.Matrix4) { return this.add(new THREE.SphereGeometry(r, ws, hs), m); }
  torus(R: number, r: number, rs: number, ts: number, m?: THREE.Matrix4, arc = Math.PI * 2) { return this.add(new THREE.TorusGeometry(R, r, rs, ts, arc), m); }
  /**
   * Surface of revolution about local Y. `profile` is [radius, y] pairs; walk it counter-clockwise in the (r, y)
   * plane (up the outside, down the inside) and the surface faces outwards. Repeat a point to make a hard edge.
   */
  revolve(profile: readonly (readonly [number, number])[], seg: number, m?: THREE.Matrix4, arc = Math.PI * 2, phase = 0) {
    const np = profile.length; const nr: number[] = [], ny: number[] = []; // per segment END normals: [i*2] at the start of segment i, [i*2+1] at its end
    const sn = (i: number) => { const dr = profile[i + 1][0] - profile[i][0], dy = profile[i + 1][1] - profile[i][1]; const l = Math.hypot(dr, dy); return l < 1e-9 ? null : [dy / l, -dr / l]; };
    for (let i = 0; i < np - 1; i++) {
      const s = sn(i); if (!s) { nr.push(0, 0); ny.push(0, 0); continue; }
      const a = i > 0 ? sn(i - 1) : null, b = i < np - 2 ? sn(i + 1) : null;
      const sa = a ? [s[0] + a[0], s[1] + a[1]] : s, sb = b ? [s[0] + b[0], s[1] + b[1]] : s; const la = Math.hypot(sa[0], sa[1]) || 1, lb = Math.hypot(sb[0], sb[1]) || 1;
      nr.push(sa[0] / la, sb[0] / lb); ny.push(sa[1] / la, sb[1] / lb);
    }
    const start = this.vertices;
    for (let k = 0; k < seg; k++) {
      const f0 = phase + (arc * k) / seg, f1 = phase + (arc * (k + 1)) / seg; const c0 = Math.cos(f0), s0 = Math.sin(f0), c1 = Math.cos(f1), s1 = Math.sin(f1);
      for (let i = 0; i < np - 1; i++) {
        const [ra, ya] = profile[i], [rb, yb] = profile[i + 1]; if (Math.hypot(rb - ra, yb - ya) < 1e-9) continue;
        const na = nr[i * 2], nay = ny[i * 2], nb = nr[i * 2 + 1], nby = ny[i * 2 + 1];
        // quad (i,k) (i+1,k) (i+1,k+1) (i,k+1): along the profile first, then round the axis
        const A = [ra * c0, ya, ra * s0, na * c0, nay, na * s0], B = [rb * c0, yb, rb * s0, nb * c0, nby, nb * s0], C = [rb * c1, yb, rb * s1, nb * c1, nby, nb * s1], D = [ra * c1, ya, ra * s1, na * c1, nay, na * s1];
        if (rb > 1e-9) for (const P of [A, B, C]) this.v(P[0], P[1], P[2], P[3], P[4], P[5]);
        if (ra > 1e-9) for (const P of [A, C, D]) this.v(P[0], P[1], P[2], P[3], P[4], P[5]);
      }
    }
    if (m) this.transform(start, m); return this;
  }
  /**
   * Tube along a polyline (parallel-transported frames, so it does not twist). `r` may vary per point; `sy` squashes
   * the section along the frame's second axis. Ends are capped. `n0` fixes the frame's FIRST axis at the start (it is
   * made perpendicular to the path): give it whenever `sy` is not 1, or the flat side lands wherever the default
   * (world up, or +X for a path that starts out vertical) happens to put it.
   */
  tube(pts: readonly V3[], r: number | readonly number[], seg = 6, m?: THREE.Matrix4, sy = 1, n0?: V3) {
    const n = pts.length; const T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), pT = new THREE.Vector3(); const rings: number[][] = []; const start = this.vertices;
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)]; T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      if (i === 0) { if (n0) N.set(n0[0], n0[1], n0[2]); else { N.set(0, 1, 0); if (Math.abs(T.y) > 0.9) N.set(1, 0, 0); } N.addScaledVector(T, -N.dot(T)).normalize(); }
      else { N.applyQuaternion(Q.setFromUnitVectors(pT, T)); N.addScaledVector(T, -N.dot(T)).normalize(); }
      B.crossVectors(T, N); pT.copy(T); // T = N x B
      const rad = typeof r === 'number' ? r : r[i]; const ring: number[] = [];
      for (let j = 0; j < seg; j++) { const th = (j / seg) * Math.PI * 2, c = Math.cos(th), s = Math.sin(th); const nx = N.x * c + B.x * s * sy, ny = N.y * c + B.y * s * sy, nz = N.z * c + B.z * s * sy; ring.push(pts[i][0] + nx * rad, pts[i][1] + ny * rad, pts[i][2] + nz * rad, N.x * c + B.x * s, N.y * c + B.y * s, N.z * c + B.z * s); }
      rings.push(ring);
    }
    const V = (ring: number[], j: number) => { const o = (j % seg) * 6; this.v(ring[o], ring[o + 1], ring[o + 2], ring[o + 3], ring[o + 4], ring[o + 5]); };
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) { const a = rings[i], b = rings[i + 1]; V(a, j); V(a, j + 1); V(b, j + 1); V(a, j); V(b, j + 1); V(b, j); }
    for (const [ring, at, back] of [[rings[0], pts[0], true], [rings[n - 1], pts[n - 1], false]] as [number[], V3, boolean][]) {
      const poly: V3[] = []; for (let j = 0; j < seg; j++) poly.push([ring[j * 6], ring[j * 6 + 1], ring[j * 6 + 2]]);
      const o = back ? pts[1] : pts[n - 2]; this.face(poly, at[0] - o[0], at[1] - o[1], at[2] - o[2]);
    }
    if (m) this.transform(start, m); return this;
  }
  /**
   * Lofted skin over an nu x nv lattice of points (P[(i * nv + j) * 3]), smooth-shaded. `pick(i, j)` chooses the
   * Sculpt each cell goes to (set its ink / tag there) or null to leave a hole. Cells are wound i -> j+1 first, so
   * with i running along +Z and j running up a right-hand (+X) flank the skin faces outwards.
   */
  static loft(P: ArrayLike<number>, nu: number, nv: number, pick: (i: number, j: number) => Sculpt | null, weldX = true) {
    const N = new Float32Array(nu * nv * 3); const at = (i: number, j: number) => (i * nv + j) * 3;
    const fn = (a: number, b: number, c: number) => { _e1.set(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]); _e2.set(P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]); return _n.crossVectors(_e1, _e2); };
    for (let i = 0; i < nu - 1; i++) for (let j = 0; j < nv - 1; j++) {
      const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j + 1), d = at(i + 1, j);
      for (const [x, y, z] of [[a, b, c], [a, c, d]]) { const f = fn(x, y, z); for (const q of [x, y, z]) { N[q] += f.x; N[q + 1] += f.y; N[q + 2] += f.z; } } // area-weighted
    }
    for (let q = 0; q < N.length; q += 3) { if (weldX && Math.abs(P[q]) < 1e-6) N[q] = 0; const l = Math.hypot(N[q], N[q + 1], N[q + 2]) || 1; N[q] /= l; N[q + 1] /= l; N[q + 2] /= l; } // centre-line normals stay in the mirror plane
    for (let i = 0; i < nu - 1; i++) for (let j = 0; j < nv - 1; j++) {
      const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j + 1), d = at(i + 1, j); const s = pick(i, j); if (!s) continue;
      for (const [x, y, z] of [[a, b, c], [a, c, d]]) { if (fn(x, y, z).lengthSq() < 1e-14) continue; for (const q of [x, y, z]) s.v(P[q], P[q + 1], P[q + 2], N[q], N[q + 1], N[q + 2]); }
    }
  }
  /** Dot-matrix text as flat quads, centred on `at`, reading along `ux` with `uy` up; it faces ux x uy. `px` = dot size. */
  text(str: string, at: V3, ux: V3, uy: V3, px: number) {
    const w = textWidth(str); const P = (cx: number, cy: number): V3 => [at[0] + ux[0] * (cx - w / 2) * px + uy[0] * (3.5 - cy) * px, at[1] + ux[1] * (cx - w / 2) * px + uy[1] * (3.5 - cy) * px, at[2] + ux[2] * (cx - w / 2) * px + uy[2] * (3.5 - cy) * px];
    for (let ci = 0; ci < str.length; ci++) {
      const gl = GLYPHS[str[ci]] ?? GLYPHS[' '];
      for (let row = 0; row < 7; row++) for (let x = 0; x < 5; x++) {
        if (!(gl[row] & (16 >> x))) continue; let x1 = x; while (x1 < 4 && gl[row] & (16 >> (x1 + 1))) x1++; // one quad per horizontal run of dots
        const X0 = ci * 6 + x, X1 = ci * 6 + x1 + 1; this.quad(P(X0, row + 1), P(X1, row + 1), P(X1, row), P(X0, row)); x = x1;
      }
    }
    return this;
  }
  /** Transform everything added since vertex `from`. */
  transform(from: number, m: THREE.Matrix4) {
    _nm.getNormalMatrix(m); const flip = m.determinant() < 0;
    for (let i = from; i < this.vertices; i++) {
      _p.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]).applyMatrix4(m); _n.set(this.nrm[i * 3], this.nrm[i * 3 + 1], this.nrm[i * 3 + 2]).applyMatrix3(_nm).normalize();
      this.pos[i * 3] = _p.x; this.pos[i * 3 + 1] = _p.y; this.pos[i * 3 + 2] = _p.z; this.nrm[i * 3] = _n.x; this.nrm[i * 3 + 1] = _n.y; this.nrm[i * 3 + 2] = _n.z;
    }
    if (flip) this.rewind(from); return this;
  }
  private rewind(from: number) {
    const sw = (a: number[], i: number, j: number, n: number) => { for (let k = 0; k < n; k++) { const t = a[i * n + k]; a[i * n + k] = a[j * n + k]; a[j * n + k] = t; } };
    for (let i = from; i < this.vertices; i += 3) { sw(this.pos, i + 1, i + 2, 3); sw(this.nrm, i + 1, i + 2, 3); sw(this.col, i + 1, i + 2, 3); sw(this.cells, i + 1, i + 2, 1); sw(this.tags, i + 1, i + 2, 1); }
  }
  /** Append a mirror image (x -> -x) of everything added since vertex `from`. Tags and cells can be remapped (left / right parts and lamps). */
  mirror(from: number, tagMap?: (t: number) => number, cellMap?: (c: number) => number) {
    const end = this.vertices;
    for (let i = from; i < end; i += 3) for (const k of [0, 2, 1]) {
      const j = i + k; this.pos.push(-this.pos[j * 3], this.pos[j * 3 + 1], this.pos[j * 3 + 2]); this.nrm.push(-this.nrm[j * 3], this.nrm[j * 3 + 1], this.nrm[j * 3 + 2]);
      this.col.push(this.col[j * 3], this.col[j * 3 + 1], this.col[j * 3 + 2]); this.cells.push(cellMap ? cellMap(this.cells[j]) : this.cells[j]); this.tags.push(tagMap ? tagMap(this.tags[j] & PART) | (this.tags[j] & DECAL) : this.tags[j]); // tagMap sees the part number only
    }
    return this;
  }
  /** position, normal, color and uv (the cell lookup). */
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(); const n = this.vertices; const uv = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { uv[i * 2] = (this.cells[i] + 0.5) / CELLS; uv[i * 2 + 1] = 0.5; }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nrm), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.computeBoundingSphere(); g.computeBoundingBox(); return g;
  }
}
