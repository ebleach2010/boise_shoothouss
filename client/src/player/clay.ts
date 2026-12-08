/**
 * A small sculpting kit for the clay figure and the toys it carries. Everything is generated here: there is no
 * model file, no image and no canvas, so the same code builds geometry in the browser and under node (tests).
 *
 * The look is "pieces of plasticine pressed together": every part is a simple rounded primitive, the parts overlap
 * instead of being welded, and a slow noise pushes the surface in and out a little so nothing is perfectly round.
 * A tiling normal map (thumb dents and grain) and a roughness map finish it. All parts of one object are merged into
 * a single geometry with vertex colours, so a whole character is one draw call.
 */
import * as THREE from 'three';

/** rest-space position -> the two bones that carry the vertex and the second bone's share: out = [boneA, boneB, weightB] */
export type SkinFn = (x: number, y: number, z: number, out: Float32Array) => void;

export function xf(px = 0, py = 0, pz = 0, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0): THREE.Matrix4 {
  return new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}
/** A box with its edges and corners pressed round (radius r): a chamfer with smooth normals, cheap and soft-looking. */
export function rbox(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d, 3, 3, 3), p = g.attributes.position, n = g.attributes.normal, hx = w / 2, hy = h / 2, hz = d / 2; r = Math.min(r, hx, hy, hz);
  const snap = (v: number, half: number) => (Math.abs(v) > half - 1e-7 ? v : Math.sign(v) * (half - r)); // inner grid lines move out to where the rounding starts
  for (let i = 0; i < p.count; i++) {
    const x = snap(p.getX(i), hx), y = snap(p.getY(i), hy), z = snap(p.getZ(i), hz);
    const cx = Math.max(-(hx - r), Math.min(hx - r, x)), cy = Math.max(-(hy - r), Math.min(hy - r, y)), cz = Math.max(-(hz - r), Math.min(hz - r, z));
    const dx = x - cx, dy = y - cy, dz = z - cz, l = Math.hypot(dx, dy, dz);
    if (l > 1e-9) { p.setXYZ(i, cx + (dx / l) * r, cy + (dy / l) * r, cz + (dz / l) * r); n.setXYZ(i, dx / l, dy / l, dz / l); } else p.setXYZ(i, x, y, z);
  }
  return g;
}
/** A cylinder (or cone frustum) lying along Z: `rear` is the radius at the +Z end, `front` at the -Z end. */
export function zcyl(rear: number, front: number, len: number, seg = 12): THREE.BufferGeometry { return new THREE.CylinderGeometry(rear, front, len, seg).rotateX(Math.PI / 2); }

// ------------------------------------------------------------------ noise
function hash3(x: number, y: number, z: number) { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
const fade = (t: number) => t * t * (3 - 2 * t);
/** Smooth value noise, -1..1. `period` > 0 makes it wrap every `period` cells on each axis (for tiling textures). */
export function noise3(x: number, y: number, z: number, period = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  const m = (a: number) => (period > 0 ? ((a % period) + period) % period : a);
  const c = (i: number, j: number, k: number) => hash3(m(xi + i), m(yi + j), m(zi + k));
  const a = c(0, 0, 0) + (c(1, 0, 0) - c(0, 0, 0)) * u, b = c(0, 1, 0) + (c(1, 1, 0) - c(0, 1, 0)) * u, d = c(0, 0, 1) + (c(1, 0, 1) - c(0, 0, 1)) * u, e = c(0, 1, 1) + (c(1, 1, 1) - c(0, 1, 1)) * u;
  return ((a + (b - a) * v) + ((d + (e - d) * v) - (a + (b - a) * v)) * w) * 2 - 1;
}

// ------------------------------------------------------------------ merging primitives into one mesh
export interface SculptPart { /** what the vertex is made of (the caller's own numbering), fixed or by rest position */ tag?: number | ((x: number, y: number, z: number) => number); skin?: SkinFn; /** how far the lumps push the surface in and out (model units) */ lump?: number }
const _n3 = new THREE.Matrix3(), _v = new THREE.Vector3(), _sk = new Float32Array(3), _col = new THREE.Color();
export class Sculpt {
  private pos: number[] = []; private nor: number[] = []; private col: number[] = []; private idx: number[] = []; private tags: number[] = []; private bi: number[] = []; private bw: number[] = []; private skinned = false;
  /** Add one primitive, moved by `m` and painted `rgb` (0xRRGGBB). The primitive is consumed (disposed). */
  add(g: THREE.BufferGeometry, m: THREE.Matrix4, rgb: number, o: SculptPart = {}): this {
    const p = g.attributes.position, n = g.attributes.normal, base = this.pos.length / 3, lump = o.lump ?? 0; _n3.getNormalMatrix(m);
    const { r, g: gr, b } = _col.setHex(rgb), tag = o.tag ?? 0; // setHex converts to the linear working space vertex colours are in
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(n, i).applyMatrix3(_n3).normalize(); const nx = _v.x, ny = _v.y, nz = _v.z;
      _v.fromBufferAttribute(p, i).applyMatrix4(m); let x = _v.x, y = _v.y, z = _v.z;
      if (o.skin) { o.skin(x, y, z, _sk); this.bi.push(_sk[0], _sk[1], 0, 0); this.bw.push(1 - _sk[2], _sk[2], 0, 0); this.skinned = true; } else { this.bi.push(0, 0, 0, 0); this.bw.push(1, 0, 0, 0); }
      if (lump > 0) { const d = lump * (noise3(x * 9, y * 9, z * 9) + 0.5 * noise3(x * 21 + 7, y * 21, z * 21)); x += nx * d; y += ny * d; z += nz * d; } // a function of position, so duplicated seam vertices move together
      this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.col.push(r, gr, b); this.tags.push(typeof tag === 'number' ? tag : tag(_v.x, _v.y, _v.z));
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(base + g.index.getX(i)); else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    g.dispose(); return this;
  }
  /** position, normal, uv (box-projected, `uvScale` repeats per unit), color, and skinIndex / skinWeight if any part was skinned. userData.tags = one tag per vertex. */
  build(uvScale = 5): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(), nv = this.pos.length / 3, uv = new Float32Array(nv * 2);
    for (let i = 0; i < nv; i++) {
      const x = this.pos[i * 3], y = this.pos[i * 3 + 1], z = this.pos[i * 3 + 2], ax = Math.abs(this.nor[i * 3]), ay = Math.abs(this.nor[i * 3 + 1]), az = Math.abs(this.nor[i * 3 + 2]);
      if (ax >= ay && ax >= az) { uv[i * 2] = z * uvScale; uv[i * 2 + 1] = y * uvScale; } else if (ay >= az) { uv[i * 2] = x * uvScale; uv[i * 2 + 1] = z * uvScale; } else { uv[i * 2] = x * uvScale; uv[i * 2 + 1] = y * uvScale; }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.skinned) { g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.bi, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.bw, 4)); }
    g.setIndex(nv > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.userData.tags = Uint8Array.from(this.tags); g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// ------------------------------------------------------------------ the clay surface: one shared tiling normal map and roughness map
let maps: { normal: THREE.DataTexture; rough: THREE.DataTexture } | null = null;
/** Thumb dents, slow lumps and fine grain. Built once on first use and shared by every clay material; never disposed. */
export function clayMaps(): { normal: THREE.DataTexture; rough: THREE.DataTexture } {
  if (maps) return maps;
  const S = 128, hgt = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S;
    hgt[y * S + x] = 0.55 * noise3(u * 4, v * 4, 0.5, 4) + 0.3 * noise3(u * 9, v * 9, 3.5, 9) + 0.14 * noise3(u * 24, v * 24, 7.5, 24) + 0.05 * noise3(u * 64, v * 64, 11.5, 64);
  }
  for (let k = 0; k < 9; k++) { // a few thumb prints: shallow round dents
    const cx = hash3(k, 17, 3) * S, cy = hash3(k, 5, 29) * S, rad = 9 + hash3(k, 41, 7) * 9, deep = 0.35 + 0.3 * hash3(k, 2, 2);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let dx = Math.abs(x - cx), dy = Math.abs(y - cy); dx = Math.min(dx, S - dx); dy = Math.min(dy, S - dy); const d = Math.hypot(dx, dy) / rad; if (d < 1) hgt[y * S + x] -= deep * (1 - d * d) * (1 - d * d); }
  }
  const nrm = new Uint8Array(S * S * 4), rgh = new Uint8Array(S * S * 4), at = (x: number, y: number) => hgt[((y + S) % S) * S + ((x + S) % S)];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * 2.2, dy = (at(x, y + 1) - at(x, y - 1)) * 2.2, l = Math.hypot(dx, dy, 1), o = (y * S + x) * 4;
    nrm[o] = Math.round((-dx / l * 0.5 + 0.5) * 255); nrm[o + 1] = Math.round((-dy / l * 0.5 + 0.5) * 255); nrm[o + 2] = Math.round((1 / l * 0.5 + 0.5) * 255); nrm[o + 3] = 255;
    const r = Math.max(0, Math.min(1, 0.86 + 0.1 * at(x, y) + 0.05 * noise3(x * 0.37, y * 0.37, 1.5, 0))); // pressed-in spots are a little smoother, so they catch the light
    rgh[o] = rgh[o + 1] = rgh[o + 2] = Math.round(r * 255); rgh[o + 3] = 255;
  }
  const tex = (d: Uint8Array<ArrayBuffer>) => { const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true; return t; };
  return (maps = { normal: tex(nrm), rough: tex(rgh) });
}
/** The material every clay piece uses: matte, slightly dented, coloured per vertex. */
export function clayMaterial(): THREE.MeshStandardMaterial {
  const m = clayMaps();
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, roughnessMap: m.rough, normalMap: m.normal, normalScale: new THREE.Vector2(0.5, 0.5) });
}
