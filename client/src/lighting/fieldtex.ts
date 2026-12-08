/**
 * The shared LightField as textures: the very bytes the server samples (LightField tiles), so the picture and the
 * visibility rule read the same numbers.
 *
 * THREE LEVELS, TWO TEXTURES (two sampler units in every lit shader):
 *   drNear  sampler2DArray NEAR x NEAR, RGBA8, REPEAT. Layer 0: LOD 0 (1 m) outdoor layer (`data`), layer 1: LOD 0
 *           indoor layer (`inner`), layer 2: LOD 1 (2 m) outdoor. Each layer is a window of whole tiles that follows
 *           the player and is addressed TOROIDALLY: a corner sample at world cell (gx, gz) lives at texel
 *           (gx mod NEAR, gz mod NEAR), so moving the window rewrites only the tiles that entered it.
 *   drFar   sampler2D, the whole map at LOD 2 (4 m), addressed directly.
 * A tile owns n x n texels: its corner samples 0 .. n - 1 in each axis; corner n is the next tile's corner 0 (the
 * field bakes shared corners to identical bytes). Texel = (r, g, b, 255) once the tile is completely baked,
 * (0, 0, 0, 0) before: colour is PREMULTIPLIED by "is baked", so the shader's bilinear fetch blends finished and
 * unfinished tiles correctly and falls back to the next coarser level with  c = fine.rgb + (1 - fine.a) * coarse.
 * Nothing is ever drawn from a tile that is still baking, and LightField.tile() is never called here (it could stall
 * for 0.1 s): only LightField.peek().
 *
 * The indoor layer is dilated by one cell: `inner` holds light only at corners inside the room, and a GPU's bilinear
 * filter would otherwise fade every floor to black along its walls.
 *
 * NEVER BRIGHTER THAN THE MODEL. A tile on screen stays there until a newer complete tile replaces it, which is right
 * while its bytes are still the model's (a tile the LRU cache dropped is baked again to the same bytes). Two cases are
 * not: (1) a destroyed building: `invalidate` clears, at once and on every level and the far map, the texels of every
 * tile LightField.invalidate dropped, so the picture falls back to coarser light or to the ambient until the new tile
 * is baked (darker for a moment, never brighter); (2) a level that is no longer kept up to date (a player who grew
 * past it) is not sampled at all: its window half-width uniform is set below zero. (3) A lost and restored WebGL
 * context empties every GPU texture: `restore` forgets what was on screen so everything is uploaded again.
 */
import * as THREE from 'three';
import { CONFIG, type LightField, type LightTile, type World } from '@dr/shared';

export const NEAR = 480;                 // texels per side of the near array
export const NEAR_LAYERS = 3;
export const TILES0 = NEAR / 40;         // 12 tiles of 40 cells
export const TILES1 = NEAR / 20;         // 24 tiles of 20 cells
const FAR_ROWS = 4;                      // rows of far-map tiles looked at per frame: what changed in them is one small upload
const T = 40;                            // CONFIG.light.field.tile (the layout above assumes it; asserted in the constructor)

const mod = (a: number, n: number) => ((a % n) + n) % n;
/** Slot of tile (ix, iz) in a toroidal window `side` tiles wide. */
export const slotOf = (ix: number, iz: number, side: number) => mod(ix, side) + mod(iz, side) * side;
/** Texel of the first corner of tile (ix, iz) with n cells per side in a toroidal texture `size` wide. Never straddles the edge because n divides size. */
export const texelOf = (i: number, n: number, size: number) => mod(i * n, size);
/** First tile of the window `side` tiles wide centred on the tile corner nearest to `c` (metres). */
export const windowStart = (c: number, side: number) => Math.round(c / T) - side / 2;

/** Corner bytes ((n + 1)^2 x 3, row-major z then x) -> n x n RGBA texels, alpha 255. Null source = black, baked. */
export function packTile(src: Uint8Array | null, n: number, out: Uint8Array): void {
  const w = n + 1; let o = 0;
  for (let j = 0; j < n; j++) {
    let k = j * w * 3;
    for (let i = 0; i < n; i++, k += 3, o += 4) {
      if (src) { out[o] = src[k]; out[o + 1] = src[k + 1]; out[o + 2] = src[k + 2]; } else { out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; }
      out[o + 3] = 255;
    }
  }
}

/**
 * The indoor layer of a tile, dilated: a corner that holds nothing, has a lit neighbour and does NOT stand inside an
 * enterable building (it is in the wall, or outside) takes the mean of its lit neighbours. A dark corner inside a
 * room stays dark. `isRoom(x, z)` is only asked for those border corners (a few hundred per tile at most).
 */
export function packInner(src: Uint8Array, n: number, x0: number, z0: number, isRoom: (x: number, z: number) => boolean, out: Uint8Array): void {
  const w = n + 1, c = T / n; let o = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++, o += 4) {
    const k = (j * w + i) * 3; let r = src[k], g = src[k + 1], b = src[k + 2];
    if (!(r | g | b)) {
      let sr = 0, sg = 0, sb = 0, cnt = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii > n || jj > n || (!di && !dj)) continue;
        const q = (jj * w + ii) * 3; if (src[q] | src[q + 1] | src[q + 2]) { sr += src[q]; sg += src[q + 1]; sb += src[q + 2]; cnt++; }
      }
      if (cnt && !isRoom(x0 + i * c, z0 + j * c)) { r = Math.round(sr / cnt); g = Math.round(sg / cnt); b = Math.round(sb / cnt); }
    }
    out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
  }
}

interface Level { side: number; n: number; layer: number; ix: Int32Array; iz: Int32Array; tile: (LightTile | null)[]; used: Uint8Array; wx: number; wz: number; lod: 0 | 1 }

/** Uniform values every lit shader shares (one object each, updated once per frame). */
export interface FieldUniforms {
  drNear: { value: THREE.DataArrayTexture }; drFar: { value: THREE.DataTexture };
  drWin0: { value: THREE.Vector4 }; drWin1: { value: THREE.Vector4 }; drFarMap: { value: THREE.Vector4 };
}

export class FieldTextures {
  readonly near: THREE.DataArrayTexture; readonly far: THREE.DataTexture;
  readonly uniforms: FieldUniforms;
  /** Counters for the debug rows: uploads and clears this frame, tiles shown, tiles baked but not on screen yet. */
  uploaded = 0; cleared = 0; held = 0; pending = 0;
  private lv: Level[]; private farTile: (LightTile | null)[]; private farSide: number; private farI0: number; private cursor = 0;
  private scratch: THREE.DataTexture[]; private zero: THREE.DataTexture[]; private farSrc: THREE.DataTexture; private dirty = new THREE.Box2(new THREE.Vector2(1e9, 1e9), new THREE.Vector2(-1e9, -1e9));
  private pos = new THREE.Vector3(); private want: number[] = []; private wantD: number[] = [];
  private isRoom: (x: number, z: number) => boolean;
  private maxRange = 0; private world: World;
  /** Half widths of the two windows while their level is kept up to date (the uniform's z when shown). */
  private half = [NEAR / 2 - 1, NEAR - 2];

  constructor(private renderer: THREE.WebGLRenderer, private field: LightField, world: World, private destroyed: Set<number>) {
    const F = CONFIG.light.field; if (F.tile !== T || F.cells[0] !== 40 || F.cells[1] !== 20 || F.cells[2] !== 10) throw new Error('fieldtex: the texture layout assumes 40 m tiles of 40 / 20 / 10 cells');
    this.near = new THREE.DataArrayTexture(new Uint8Array(NEAR * NEAR * 4 * NEAR_LAYERS), NEAR, NEAR, NEAR_LAYERS);
    setup(this.near, THREE.RepeatWrapping);
    this.farI0 = -Math.ceil(world.radius / T) - 1; this.farSide = -this.farI0 * 2;
    const fs = this.farSide * 10;
    this.far = new THREE.DataTexture(new Uint8Array(fs * fs * 4), fs, fs); setup(this.far, THREE.ClampToEdgeWrapping);
    this.farSrc = new THREE.DataTexture(new Uint8Array(fs * fs * 4), fs, fs); this.farSrc.generateMipmaps = false;   // the CPU copy the far map is uploaded from (never a GPU texture itself)
    this.farTile = new Array(this.farSide * this.farSide).fill(null);
    const level = (side: number, n: number, layer: number, lod: 0 | 1): Level => ({ side, n, layer, lod, ix: new Int32Array(side * side).fill(1 << 30), iz: new Int32Array(side * side).fill(1 << 30), tile: new Array(side * side).fill(null), used: new Uint8Array(side * side), wx: 0, wz: 0 });
    this.lv = [level(TILES0, 40, 0, 0), level(TILES1, 20, 2, 1)];
    const tex = (n: number) => { const t = new THREE.DataTexture(new Uint8Array(n * n * 4), n, n); t.generateMipmaps = false; return t; };
    this.scratch = [tex(40), tex(20), tex(10)]; this.zero = [tex(40), tex(20), tex(10)];
    this.isRoom = (x, z) => { const b = world.buildingAt(x, z, this.destroyed); return !!b && !!b.doorEdges; };
    this.world = world; for (const l of field.lights) if (l.range > this.maxRange) this.maxRange = l.range;
    const fade = 12;
    this.uniforms = {
      drNear: { value: this.near }, drFar: { value: this.far },
      drWin0: { value: new THREE.Vector4(0, 0, NEAR / 2 - 1, 1 / fade) },                 // centre x, z; half width minus one cell (m); 1 / fade width
      drWin1: { value: new THREE.Vector4(0, 0, NEAR - 2, 1 / (fade * 2)) },
      drFarMap: { value: new THREE.Vector4(this.farI0 * T, this.farI0 * T, 1 / (fs * 4), 0.5 / fs) }, // origin x, z; 1 / (texels x 4 m); half a texel
    };
  }

  /**
   * Once per frame. Moves the windows to (x, z), clears the texels of tiles that left, and uploads at most `budget`
   * finished tiles that the textures do not show yet (nearest first), and stops uploading once `maxMs` milliseconds
   * have gone in this call (the clock is read after every tile: one tile is the smallest step). `lod` is the finest
   * level kept up to date; a finer level is hidden from the shader (its window half-width goes below zero).
   */
  update(x: number, z: number, lod: 0 | 1 | 2, budget: number, maxMs = Infinity): void {
    this.uploaded = 0; this.cleared = 0; let pending = 0, held = 0; const t0 = maxMs < Infinity ? performance.now() : 0;
    for (const L of this.lv) {
      const u = L === this.lv[0] ? this.uniforms.drWin0.value : this.uniforms.drWin1.value;
      if (L.lod < lod) { u.z = -1; continue; }   // not kept up to date: not drawn from either
      u.z = this.half[L.lod];
      const x0 = windowStart(x, L.side), z0 = windowStart(z, L.side); L.wx = x0; L.wz = z0;
      this.want.length = 0; this.wantD.length = 0;
      for (let dz = 0; dz < L.side; dz++) for (let dx = 0; dx < L.side; dx++) {
        const ix = x0 + dx, iz = z0 + dz, s = slotOf(ix, iz, L.side);
        if (L.ix[s] !== ix || L.iz[s] !== iz) {
          L.ix[s] = ix; L.iz[s] = iz; L.tile[s] = null;
          if (L.used[s]) { L.used[s] = 0; this.put(this.zero[L.lod], L, ix, iz, L.layer); if (L.lod === 0) this.put(this.zero[0], L, ix, iz, 1); this.cleared++; }   // a slot nothing was ever written to is still (0, 0, 0, 0)
        }
        const t = this.field.peek(ix, iz, L.lod);
        if (t && t.left === 0) { if (t !== L.tile[s]) { const ex = (ix + 0.5) * T - x, ez = (iz + 0.5) * T - z; this.want.push(s); this.wantD.push(ex * ex + ez * ez); } else held++; }
      }
      u.x = (x0 + L.side / 2) * T; u.y = (z0 + L.side / 2) * T;
      while (this.want.length && budget > 0 && (maxMs === Infinity || performance.now() - t0 < maxMs)) {   // nearest first; the list is short (tiles finish a few per frame)
        let best = 0; for (let i = 1; i < this.want.length; i++) if (this.wantD[i] < this.wantD[best]) best = i;
        const s = this.want[best]; this.want[best] = this.want[this.want.length - 1]; this.wantD[best] = this.wantD[this.wantD.length - 1]; this.want.pop(); this.wantD.pop();
        const t = this.field.peek(L.ix[s], L.iz[s], L.lod)!; const sc = this.scratch[L.lod];
        packTile(t.data, L.n, sc.image.data as Uint8Array); this.put(sc, L, t.ix, t.iz, L.layer);
        if (L.lod === 0) { if (t.inner) packInner(t.inner, 40, t.ix * T, t.iz * T, this.isRoom, sc.image.data as Uint8Array); else packTile(null, 40, sc.image.data as Uint8Array); this.put(sc, L, t.ix, t.iz, 1); }
        L.tile[s] = t; L.used[s] = 1; budget--; this.uploaded++; held++;
      }
      pending += this.want.length;
    }
    // The far map: a cursor walks all of it, FAR_ROWS rows of tiles per frame. Finished tiles are written into a CPU copy
    // and the rectangle that changed (at most FAR_ROWS x 10 texel rows) goes to the GPU in ONE call.
    const side = this.farSide, total = side * side, step = Math.min(total, side * FAR_ROWS), fs = side * 10, img = this.farSrc.image.data as Uint8Array;
    for (let k = 0; k < step; k++) {
      const s = this.cursor; this.cursor = (this.cursor + 1) % total;
      const ix = this.farI0 + (s % side), iz = this.farI0 + ((s / side) | 0); const t = this.field.peek(ix, iz, 2);
      if (!t || t.left !== 0 || t === this.farTile[s]) { if (this.cursor === 0) break; continue; }
      const tx = (s % side) * 10, tz = ((s / side) | 0) * 10, d = t.data;
      for (let j = 0; j < 10; j++) { let o = ((tz + j) * fs + tx) * 4, q = j * 11 * 3; for (let i = 0; i < 10; i++, o += 4, q += 3) { img[o] = d[q]; img[o + 1] = d[q + 1]; img[o + 2] = d[q + 2]; img[o + 3] = 255; } }
      this.farTile[s] = t; const b = this.dirty;
      if (tx < b.min.x) b.min.x = tx; if (tz < b.min.y) b.min.y = tz; if (tx + 10 > b.max.x) b.max.x = tx + 10; if (tz + 10 > b.max.y) b.max.y = tz + 10;
      if (this.cursor === 0) break;   // do not let one upload span the last and the first rows
    }
    if (this.dirty.max.x > this.dirty.min.x) {
      this.pos.set(this.dirty.min.x, this.dirty.min.y, 0); this.renderer.copyTextureToTexture(this.farSrc, this.far, this.dirty, this.pos);
      this.dirty.min.set(1e9, 1e9); this.dirty.max.set(-1e9, -1e9); this.uploaded++;
    }
    this.held = held; this.pending = pending;
  }

  /**
   * A building was destroyed: call right after LightField.invalidate(id). Every tile on screen, on every level and on
   * the far map, that LightField.invalidate dropped (the same box: the building, its own lamps, plus the largest light
   * range and three cells) is cleared to "not baked" NOW; the bake fills it in again nearest first. Returns how many.
   */
  invalidate(buildingId: number): number {
    const b = this.world.buildings[buildingId]; if (!b) return 0;
    let minX = b.minX, maxX = b.maxX, minZ = b.minZ, maxZ = b.maxZ;
    for (const l of this.field.lights) if (l.bid === buildingId) { if (l.x < minX) minX = l.x; if (l.x > maxX) maxX = l.x; if (l.z < minZ) minZ = l.z; if (l.z > maxZ) maxZ = l.z; }
    const hit = (ix: number, iz: number, n: number) => { const g = this.maxRange + 3 * T / n, x0 = ix * T, z0 = iz * T; return x0 <= maxX + g && x0 + T >= minX - g && z0 <= maxZ + g && z0 + T >= minZ - g; };
    let n = 0;
    for (const L of this.lv) for (let s = 0; s < L.used.length; s++) {
      if (!L.used[s] || !hit(L.ix[s], L.iz[s], L.n)) continue;
      this.put(this.zero[L.lod], L, L.ix[s], L.iz[s], L.layer); if (L.lod === 0) this.put(this.zero[0], L, L.ix[s], L.iz[s], 1);
      L.used[s] = 0; L.tile[s] = null; n++;
    }
    const side = this.farSide, fs = side * 10, img = this.farSrc.image.data as Uint8Array, d = this.dirty;
    for (let s = 0; s < this.farTile.length; s++) {
      if (!this.farTile[s]) continue; const ix = this.farI0 + (s % side), iz = this.farI0 + ((s / side) | 0); if (!hit(ix, iz, 10)) continue;
      const tx = (s % side) * 10, tz = ((s / side) | 0) * 10;
      for (let j = 0; j < 10; j++) { let o = ((tz + j) * fs + tx) * 4; for (let i = 0; i < 10; i++, o += 4) { img[o] = 0; img[o + 1] = 0; img[o + 2] = 0; img[o + 3] = 0; } }
      this.farTile[s] = null; n++;
      if (tx < d.min.x) d.min.x = tx; if (tz < d.min.y) d.min.y = tz; if (tx + 10 > d.max.x) d.max.x = tx + 10; if (tz + 10 > d.max.y) d.max.y = tz + 10;
    }
    if (d.max.x > d.min.x) { this.pos.set(d.min.x, d.min.y, 0); this.renderer.copyTextureToTexture(this.farSrc, this.far, d, this.pos); d.min.set(1e9, 1e9); d.max.set(-1e9, -1e9); }
    return n;
  }

  /**
   * The WebGL context was lost and restored: three uploads every texture again from its CPU copy, and the near array's
   * CPU copy is blank (tiles go to the GPU only). Forget what was on screen so `update` uploads it all again, and send
   * the far map's CPU copy whole.
   */
  restore(): void {
    for (const L of this.lv) { L.ix.fill(1 << 30); L.iz.fill(1 << 30); L.tile.fill(null); L.used.fill(0); }
    this.near.needsUpdate = true; this.far.needsUpdate = true;
    const fs = this.farSide * 10; this.dirty.min.set(0, 0); this.dirty.max.set(fs, fs);
  }

  /** Tiles of level `lod` (0, 1) that are shown right now; the far map's count for 2. */
  shown(lod: 0 | 1 | 2): number { let n = 0; for (const t of lod === 2 ? this.farTile : this.lv[lod].tile) if (t) n++; return n; }

  private put(src: THREE.DataTexture, L: Level, ix: number, iz: number, layer: number): void {
    this.pos.set(texelOf(ix, L.n, NEAR), texelOf(iz, L.n, NEAR), layer); this.renderer.copyTextureToTexture(src, this.near, null, this.pos);
  }

  dispose(): void { this.near.dispose(); this.far.dispose(); this.farSrc.dispose(); for (const t of this.scratch) t.dispose(); for (const t of this.zero) t.dispose(); }
}

function setup(t: THREE.Texture, wrap: THREE.Wrapping): void {
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = wrap;
  t.generateMipmaps = false; t.colorSpace = THREE.NoColorSpace; t.unpackAlignment = 1; t.needsUpdate = true;
}
