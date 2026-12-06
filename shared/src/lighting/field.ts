/**
 * LightField: the static lights baked onto the ground in 40 m tiles (the same grid as the world's collision cells).
 * The server samples it for visibility, the client uploads the very same bytes as textures for the ground and the
 * characters, so both sides read identical numbers.
 *
 * Layout of a tile at level of detail `lod` (0, 1, 2 -> light.field.cells = 40, 20, 10 cells per side, i.e. 1, 2 and
 * 4 m): (n + 1) x (n + 1) samples at the cell CORNERS, row-major in z then x, three bytes each (linear r, g, b).
 * Corner samples make the shared edge of two tiles bit-identical and let a bilinear sample read a single tile.
 * byte = min(255, round(value * 255 / light.field.maxLum)); samplers work on the BYTES, never on the pre-quantised
 * floats, so a sample is the same whether the corner was baked here, a moment ago, or received.
 *
 * WHAT A CORNER HOLDS. Light stops at walls but a grid does not know where the walls are: a plain bake would smear
 * every edge over one cell, leave a saw-tooth dark fringe along every lit wall, and let a lit street glow through
 * the first metre of a dark room. So a corner is baked by where it stands (World.buildingAt, destroyed skipped):
 *   in the open        the light at the corner.
 *   inside a building  within one cell diagonal of its outline (the SKIRT): the light 5 cm outside the wall at the
 *                      nearest point of the outline where that spot is in the open (nothing if there is none: a
 *                      party wall). Deeper: nothing. Ground next to a wall therefore interpolates towards the light at the foot of
 *                      that wall and not towards the dark inside, and `data` is right up to every wall for anything
 *                      outdoors, also when a GPU filters it.
 *   inside an ENTERABLE building, additionally: the light at the corner as the room sees it. It goes to `inner`
 *                      (same layout, allocated when a tile first needs it) and, for corners deeper than the skirt,
 *                      to `data` as well.
 * `sample` reads the layer of the space the point is in (World.buildingAt of the point itself): outdoors `data`;
 * inside an enterable building `inner`, and only from the corners of the ROOM the point stands in: those that
 * World.buildingAt puts in the same building (where two footprints overlap, a corner belongs to one of them), with
 * no interior partition between corner and point in plan, and not on a partition (within 5 cm: such a corner was
 * lit from both rooms). Weights are renormalised; where the cell has no such corner, in a tip of a room thinner than
 * a cell or a nook behind a partition, the raw room light is worked out at the point itself. Inside a solid building
 * nothing. Light never crosses a wall or a partition by interpolation.
 * Two limits, both on the drawing side only. A wall no corner falls inside (a building or a part of one thinner than
 * a cell) casts its whole shadow, but the edge of that shadow is soft over the one cell the wall stands in. And a
 * client that filters the bytes bilinearly knows no walls at all: floors drawn from `data` alone show a strip of
 * outdoor light, at most a cell and a half wide, along the inside of exterior walls, and `inner` filtered that way
 * is soft over one cell across every partition (mask by room, or sample per vertex with `sample`, where it matters).
 *
 * A layer is baked in two steps, each a pure function of (map, light list, destroyed set, corner):
 *   raw    for every static light of the tile's LIGHT LIST within range of the point (ascending id; lights of
 *          destroyed buildings skipped): lightFalloff, times 1 if World.lineOfSight from the lamp to the point at
 *          light.field.sampleY is clear, else 0. One line-of-sight test = one ray. At LOD 1 and 2 the ray of an
 *          outdoor lamp onto open ground ends at height light.field.coarseY instead (the falloff does not
 *          change): a parked car is smaller than a 2 or 4 m cell, and one corner that happens to fall under one
 *          would spread into a dark blotch. So LOD 0 has the shadows of parked cars, the coarse levels only those of
 *          buildings and tree trunks; the server reads LOD 0 only. Two tests come BEFORE the ray:
 *          an interior lamp only counts inside its own building or within light.door.out of one of its doors; and a
 *          lamp that is not in the building the point is in must cross one of that building's door openings in plan
 *          (anything else is a wall or the roof). Raw values are stored as bytes.
 *   final  raw x (1 - bounce) + bounce x the mean raw of the edge-neighbour corners of the same space
 *          (light.field.bounce; neighbours across a tile edge are read from the neighbouring tile's raw layer).
 *          Outdoors that is every neighbour that holds an outdoor value; indoors the neighbours of the same room
 *          (as for `sample` above) that the corner can see along the floor (one ray each, none where everything is
 *          dark), so the blur never carries light through a partition. `data` and `inner` hold final bytes.
 * The tile's light list (ids of lights whose range circle touches the tile, grown by two cells for the skirt) is
 * built once per tile from a grid over the lights: a downtown tile has thousands of lamps in the list of the whole
 * map but tens in range of any one point, and only those cost a ray.
 *
 * LAZY PER CORNER. A tile carries a `done` bitmap. `sample` bakes exactly the corners it reads (4 final corners, so at
 * most 12 raw ones: a few hundred rays at worst) and never the whole tile. `tile` and `bake` fill in whatever is
 * still missing. Since every corner is a pure function, WHEN it was baked cannot change its bytes.
 *
 * Determinism and budgets: there is no clock in here. `bake` takes a RAY count; the caller measures its own bake
 * calls with a clock outside shared/ and converts its millisecond budget (light.field.serverMsPerTick /
 * clientMsPerFrame, first estimate light.field.rayCostUs) into rays. A budget only decides how much is prefetched.
 *
 * THE CACHE. Each level of detail keeps at most light.field.maxTiles[lod] tiles; beyond that the least recently used
 * one is dropped and baked again, to the same bytes, when it is next needed. The levels never evict each other (a
 * client's near LOD 0 and far LOD 2 requests do not compete), and LOD 2 is sized to hold the whole map.
 */
import { CONFIG } from '../config';
import type { Building, World } from '../world';
import { lightFalloff, type StaticLight } from './lights';
import { crosses } from './plan';

export interface RGB { r: number; g: number; b: number }
export interface LightTile {
  ix: number; iz: number;               // tile index: covers x in [ix * 40, ix * 40 + 40), z likewise
  lod: 0 | 1 | 2;
  n: number;                            // cells per side
  data: Uint8Array;                     // (n + 1) * (n + 1) * 3 bytes (final layer); meaningful only where `done` is set
  inner: Uint8Array | null;             // same layout: the light inside enterable buildings, at the corners that are inside one; null while the tile has none
  done: Uint8Array;                     // one bit per corner sample, row-major: its final bytes are baked
  left: number;                         // corners not yet baked; 0 = complete (the client uploads a tile only then, or re-uploads as it fills)
  version: number;                      // LightField.version it was baked at
  used: number;                         // last-use counter for the LRU cap (light.field.maxTiles)
}

// Where a corner stands (Tile.cls); 0 = its raw layers are not baked yet.
const OPEN = 1, SOLID = 2, SOLID_SKIRT = 3, ROOM = 4, ROOM_SKIRT = 5;
const outdoor = (c: number) => c === OPEN || c === SOLID_SKIRT || c === ROOM_SKIRT;   // the corner holds a value of the outdoor layer
const FOOT = 0.05;                      // a skirt corner is baked this far outside its wall: clear of the 0.02 m tolerance of World.lineOfSight
const EMPTY_COST = 8;                   // bake budget: this many corners that needed no ray are charged as one ray
const SPARE = 8;                        // tiles of the cap one bake request leaves free: the tile it is on and the four neighbours whose edge corners that tile reads, with room to spare

interface Tile extends LightTile {
  cls: Uint8Array;                      // per corner, see above
  raw: Uint8Array;                      // raw outdoor layer
  rawIn: Uint8Array | null;             // raw indoor layer
  list: Int32Array;                     // lights that can reach the tile, ascending id
  next: number;                         // every corner below this row-major index is done: where `bake` resumes
}

export class LightField {
  /** Bumped by `invalidate`; tiles baked at an older version near the change are re-baked on next use. */
  version = 0;
  /** Rays cast since construction (benchmarks and the per-tick budget). */
  rays = 0;
  private tiles: Map<number, Tile>[] = [new Map(), new Map(), new Map()];   // per level of detail
  private grid = new Map<number, number[]>();      // light ids by 40 m cell, ascending
  private doorSeg = new Map<number, number[]>();   // per enterable building: [centre x, z, jamb a x, z, jamb b x, z] per door
  private maxRange = 0;
  private clock = 0;
  private er = 0; private eg = 0; private eb = 0;  // result of `gather`
  private nt!: Tile; private nk = 0;               // result of `nb`

  constructor(public world: World, public lights: readonly StaticLight[]) {
    const T = CONFIG.light.field.tile;
    for (const l of lights) {   // ascending id, so every bucket is ascending too
      const k = gkey(Math.floor(l.x / T), Math.floor(l.z / T)); const c = this.grid.get(k); if (c) c.push(l.id); else this.grid.set(k, [l.id]);
      if (l.range > this.maxRange) this.maxRange = l.range;
    }
  }

  /** The tile as far as it is baked, or undefined: never bakes, never creates. For the client to see which tiles `bake` has finished (`left` === 0). */
  peek(ix: number, iz: number, lod: 0 | 1 | 2): LightTile | undefined { return this.tiles[lod].get(gkey(ix, iz)); }

  /**
   * The COMPLETE tile, baking whatever corners are still missing right now. That may be the whole tile: on Boise, with
   * the tunables as shipped, up to 15,075 rays at LOD 0 (0.1 s at light.field.rayCostUs; 348 of the 5,244 tiles take
   * 5,000 rays or more; tools/bench/lighting.ts scans them all). So call it for tiles `bake` has finished
   * (peek(..).left === 0), where it costs nothing, or accept the stall. The client calls this to build its textures.
   */
  tile(ix: number, iz: number, lod: 0 | 1 | 2, destroyed: Set<number>): LightTile {
    const t = this.get(ix, iz, lod); const m = (t.n + 1) * (t.n + 1);
    for (; t.next < m; t.next++) this.final(t, t.next, destroyed);
    return t;
  }

  /** Static light at a ground point, linear RGB (0..light.field.maxLum), written into `out`: bilinear over the corners of its cell that are in the same space as the point (see WHAT A CORNER HOLDS: outdoors, or the same room of the same building); nothing, and no work, inside a solid building. Bakes only the corner samples it reads (see LAZY PER CORNER): bounded cost, same answer as a fully baked tile. The server always passes lod 0. */
  sample(x: number, z: number, destroyed: Set<number>, out: RGB, lod: 0 | 1 | 2 = 0): RGB {
    const F = CONFIG.light.field, T = F.tile, W = this.world, q = F.maxLum / 255; const b = W.buildingAt(x, z, destroyed);
    if (b && !b.doorEdges) { out.r = 0; out.g = 0; out.b = 0; return out; }
    const ix = Math.floor(x / T), iz = Math.floor(z / T), t = this.get(ix, iz, lod); const n = t.n, c = T / n, w = n + 1;
    const u = (x - ix * T) / c, v = (z - iz * T) / c; let i = Math.floor(u), j = Math.floor(v); if (i >= n) i = n - 1; if (j >= n) j = n - 1;
    const fx = u - i, fz = v - j; const k = j * w + i;
    this.final(t, k, destroyed); this.final(t, k + 1, destroyed); this.final(t, k + w, destroyed); this.final(t, k + w + 1, destroyed);
    let w00 = (1 - fx) * (1 - fz), w10 = fx * (1 - fz), w01 = (1 - fx) * fz, w11 = fx * fz; let d = t.data;
    if (b) {
      const x0 = ix * T + i * c, z0 = iz * T + j * c;
      const a00 = this.sameRoom(b, x, z, x0, z0, destroyed) ? w00 : 0, a10 = this.sameRoom(b, x, z, x0 + c, z0, destroyed) ? w10 : 0;
      const a01 = this.sameRoom(b, x, z, x0, z0 + c, destroyed) ? w01 : 0, a11 = this.sameRoom(b, x, z, x0 + c, z0 + c, destroyed) ? w11 : 0;
      const sum = a00 + a10 + a01 + a11;
      if (!sum) {   // a tip, sliver or nook of the room that no corner of the cell falls in: work the light out where the point is
        this.gather(t, x, z, b, destroyed); out.r = toByte(this.er) * q; out.g = toByte(this.eg) * q; out.b = toByte(this.eb) * q; return out;
      }
      w00 = a00 / sum; w10 = a10 / sum; w01 = a01 / sum; w11 = a11 / sum; d = t.inner!;
    }
    const o = k * 3, p = o + w * 3;
    out.r = (d[o] * w00 + d[o + 3] * w10 + d[p] * w01 + d[p + 3] * w11) * q;
    out.g = (d[o + 1] * w00 + d[o + 4] * w10 + d[p + 1] * w01 + d[p + 4] * w11) * q;
    out.b = (d[o + 2] * w00 + d[o + 5] * w10 + d[p + 2] * w01 + d[p + 5] * w11) * q;
    return out;
  }

  /**
   * Prefetch: bakes missing corners of the tiles of `lod` nearest first (by tile centre; ties: lower ix, then lower
   * iz; corners in row-major order) around (cx, cz), every tile that reaches into `radius`, until `budgetRays` is
   * spent; it stops mid-tile and resumes there on the next call. Returns what it charged: the rays cast, plus one
   * for every 8 corners that needed none (empty ground must not run away with the frame). 0 = nothing left to do.
   * Never changes what `sample` returns.
   * One request holds at most light.field.maxTiles[lod] - 8 complete tiles: every call marks the finished tiles of
   * its request as just used, so the cache drops other tiles first, and once that many are held it reports 0 with
   * the nearest ones baked (asking for more than the cache holds would only bake and drop the same tiles for ever).
   * Two alternating requests of one lod whose tiles together exceed the cap still evict each other: keep their
   * radii inside it (a 300 m radius is 208 tiles, 850 m about 1,500, the whole map 5,244).
   */
  bake(cx: number, cz: number, radius: number, lod: 0 | 1 | 2, destroyed: Set<number>, budgetRays: number): number {
    const T = CONFIG.light.field.tile; const m = (CONFIG.light.field.cells[lod] + 1) * (CONFIG.light.field.cells[lod] + 1);
    const ix0 = Math.floor((cx - radius) / T), ix1 = Math.floor((cx + radius) / T), iz0 = Math.floor((cz - radius) / T), iz1 = Math.floor((cz + radius) / T);
    const budget = budgetRays * EMPTY_COST; let spent = 0;
    while (spent < budget) {
      let bx = 0, bz = 0, best = -1, held = 0;
      for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {   // ascending ix then iz, strict <: ties go to the lower ix, then the lower iz
        const nx = cx < ix * T ? ix * T - cx : cx > ix * T + T ? cx - ix * T - T : 0, nz = cz < iz * T ? iz * T - cz : cz > iz * T + T ? cz - iz * T - T : 0;
        if (nx * nx + nz * nz > radius * radius) continue;
        const t = this.tiles[lod].get(gkey(ix, iz)); if (t && t.left === 0) { t.used = ++this.clock; held++; continue; }
        const dx = (ix + 0.5) * T - cx, dz = (iz + 0.5) * T - cz, d = dx * dx + dz * dz;
        if (best < 0 || d < best) { best = d; bx = ix; bz = iz; }
      }
      if (best < 0 || held >= CONFIG.light.field.maxTiles[lod] - SPARE) break;
      const t = this.get(bx, bz, lod);
      for (; t.next < m && spent < budget; t.next++) { const r = this.rays; this.final(t, t.next, destroyed); spent += (this.rays - r) * EMPTY_COST + 1; }
    }
    return Math.ceil(spent / EMPTY_COST);
  }

  /** A building was destroyed (server: MatchSystem.onDestroy; client: the `destroy` event): its lights go dark and its walls stop casting shadows. Drops every tile within the largest light range of the box around the building and its own lamps (plus the three cells a skirt and a bounce can reach). The caller's `destroyed` set must hold the id from the next call on. */
  invalidate(buildingId: number): void {
    const b = this.world.buildings[buildingId]; if (!b) return;
    this.version++;
    let minX = b.minX, maxX = b.maxX, minZ = b.minZ, maxZ = b.maxZ;
    for (const l of this.lights) if (l.bid === buildingId) { if (l.x < minX) minX = l.x; else if (l.x > maxX) maxX = l.x; if (l.z < minZ) minZ = l.z; else if (l.z > maxZ) maxZ = l.z; }   // door lamps and signs stand outside the footprint
    const T = CONFIG.light.field.tile;
    for (const tiles of this.tiles) for (const [k, t] of tiles) {
      const g = this.maxRange + 3 * T / t.n, x0 = t.ix * T, z0 = t.iz * T;
      if (x0 <= maxX + g && x0 + T >= minX - g && z0 <= maxZ + g && z0 + T >= minZ - g) tiles.delete(k);
    }
  }

  /** True if the corner (cx, cz) is a sample of the room the point (x, z) of building b stands in: World.buildingAt puts it in b, no partition of b separates the two in plan, and none runs through the corner. No ray. */
  private sameRoom(b: Building, x: number, z: number, cx: number, cz: number, destroyed: Set<number>): boolean {
    if (this.world.buildingAt(cx, cz, destroyed) !== b) return false;
    const P = this.world.getInterior(b).partitions;
    for (let i = 0; i < P.length; i++) {
      const p = P[i], ex = p.bx - p.ax, ez = p.bz - p.az, l2 = ex * ex + ez * ez; if (crosses(x, z, cx, cz, p.ax, p.az, p.bx, p.bz)) return false;
      let s = l2 > 0 ? ((cx - p.ax) * ex + (cz - p.az) * ez) / l2 : 0; s = s < 0 ? 0 : s > 1 ? 1 : s;
      const qx = cx - p.ax - ex * s, qz = cz - p.az - ez * s; if (qx * qx + qz * qz < FOOT * FOOT) return false;   // World.lineOfSight forgives the last 0.02 m: a corner on a partition was lit from both sides
    }
    return true;
  }

  private get(ix: number, iz: number, lod: 0 | 1 | 2): Tile {
    const tiles = this.tiles[lod], key = gkey(ix, iz); let t = tiles.get(key);
    if (t) { t.used = ++this.clock; return t; }
    const F = CONFIG.light.field, T = F.tile, n = F.cells[lod], m = (n + 1) * (n + 1);
    if (tiles.size >= F.maxTiles[lod]) {   // least recently used goes; whatever it held is baked again, to the same bytes, if it is needed again
      let old = -1, at = 0; for (const [k, o] of tiles) if (old < 0 || o.used < at) { old = k; at = o.used; }
      tiles.delete(old);
    }
    const g = 2 * T / n, x0 = ix * T - g, x1 = ix * T + T + g, z0 = iz * T - g, z1 = iz * T + T + g, R = this.maxRange; const ids: number[] = [];
    for (let gx = Math.floor((x0 - R) / T); gx <= Math.floor((x1 + R) / T); gx++) for (let gz = Math.floor((z0 - R) / T); gz <= Math.floor((z1 + R) / T); gz++) {
      const c = this.grid.get(gkey(gx, gz)); if (!c) continue;
      for (const id of c) {
        const l = this.lights[id]; const dx = l.x < x0 ? x0 - l.x : l.x > x1 ? l.x - x1 : 0, dz = l.z < z0 ? z0 - l.z : l.z > z1 ? l.z - z1 : 0;
        if (dx * dx + dz * dz < l.range * l.range) ids.push(id);
      }
    }
    t = { ix, iz, lod, n, data: new Uint8Array(m * 3), inner: null, done: new Uint8Array((m + 7) >> 3), left: m, version: this.version, used: ++this.clock,
          cls: new Uint8Array(m), raw: new Uint8Array(m * 3), rawIn: null, list: Int32Array.from(ids).sort(), next: 0 };
    tiles.set(key, t);
    return t;
  }

  /** Door openings of an enterable building as plan segments, built on first use. */
  private doors(b: Building): number[] {
    let d = this.doorSeg.get(b.id);
    if (!d) {
      d = [];
      for (const o of this.world.getInterior(b).doors) { const hw = Math.max(0, o.t1 - o.t0) / 2; d.push(o.x, o.z, o.x - o.nz * hw, o.z + o.nx * hw, o.x + o.nz * hw, o.z - o.nx * hw); }
      this.doorSeg.set(b.id, d);
    }
    return d;
  }

  /** Raw light at a point into er / eg / eb. `room` is the enterable building the point is inside, or null. */
  private gather(t: Tile, px: number, pz: number, room: Building | null, destroyed: Set<number>): void {
    const L = this.lights, sy = CONFIG.light.field.sampleY, out2 = CONFIG.light.door.out * CONFIG.light.door.out, W = this.world;
    const over = t.lod && !room ? CONFIG.light.field.coarseY : sy;   // where the shadow ray of an outdoor lamp ends: over the parked cars on a coarse tile
    const own = room ? this.doors(room) : null; let r = 0, g = 0, b = 0;
    for (let n = 0; n < t.list.length; n++) {
      const l = L[t.list[n]]; if (l.bid >= 0 && destroyed.has(l.bid)) continue;
      const dx = px - l.x, dy = sy - l.y, dz = pz - l.z, d2 = dx * dx + dy * dy + dz * dz; if (!(d2 < l.range * l.range)) continue;
      if (!(l.inside && room !== null && room.id === l.bid)) {
        if (l.inside) {   // an interior lamp seen from outside its building: only on the doorstep
          const d = this.doors(W.buildings[l.bid]); let near = false;
          for (let i = 0; i < d.length; i += 6) { const ex = px - d[i], ez = pz - d[i + 1]; if (ex * ex + ez * ez <= out2) { near = true; break; } }
          if (!near) continue;
        }
        if (own) {        // into a room from elsewhere: only through one of its door openings (the ray alone would light a floor corner within its 0.02 m tolerance of the wall)
          let through = false;
          for (let i = 0; i < own.length; i += 6) if (crosses(l.x, l.z, px, pz, own[i + 2], own[i + 3], own[i + 4], own[i + 5])) { through = true; break; }
          if (!through) continue;
        }
      }
      this.rays++; if (!W.lineOfSight(l.x, l.y, l.z, px, l.inside ? sy : over, pz, destroyed)) continue;
      const f = lightFalloff(d2, l.range); r += l.cr * f; g += l.cg * f; b += l.cb * f;
    }
    this.er = r; this.eg = g; this.eb = b;
  }

  /** Bakes the raw layers of corner k and says where it stands. */
  private raw(t: Tile, k: number, destroyed: Set<number>): void {
    if (t.cls[k]) return;
    const T = CONFIG.light.field.tile, w = t.n + 1, c = T / t.n, i = k % w, x = t.ix * T + i * c, z = t.iz * T + (k - i) / w * c, W = this.world, o = k * 3;
    const b = W.buildingAt(x, z, destroyed);
    if (!b) { this.gather(t, x, z, null, destroyed); t.raw[o] = toByte(this.er); t.raw[o + 1] = toByte(this.eg); t.raw[o + 2] = toByte(this.eb); t.cls[k] = OPEN; return; }
    // The nearest point of the outline, within a cell diagonal, whose foot is in the open (a party wall has none).
    const p = b.pts, lim = 2 * c * c; let skirt = false, open = false, best = 0, fx = 0, fz = 0;
    for (let e = 0; e < b.n; e++) {
      const ax = p[e * 2], az = p[e * 2 + 1], ex = p[((e + 1) % b.n) * 2] - ax, ez = p[((e + 1) % b.n) * 2 + 1] - az, l2 = ex * ex + ez * ez; if (l2 < 1e-12) continue;
      let s = ((x - ax) * ex + (z - az) * ez) / l2; s = s < 0 ? 0 : s > 1 ? 1 : s;
      const qx = ax + ex * s, qz = az + ez * s, d2 = (x - qx) * (x - qx) + (z - qz) * (z - qz); if (d2 > lim) continue;
      skirt = true; if (open && d2 >= best) continue;
      const len = Math.sqrt(l2), ox = qx + ez / len * b.sign * FOOT, oz = qz - ex / len * b.sign * FOOT; if (W.buildingAt(ox, oz, destroyed)) continue;
      open = true; best = d2; fx = ox; fz = oz;
    }
    if (open) { this.gather(t, fx, fz, null, destroyed); t.raw[o] = toByte(this.er); t.raw[o + 1] = toByte(this.eg); t.raw[o + 2] = toByte(this.eb); }
    if (b.doorEdges) {
      this.gather(t, x, z, b, destroyed); const ri = t.rawIn ?? (t.rawIn = new Uint8Array(t.raw.length));
      ri[o] = toByte(this.er); ri[o + 1] = toByte(this.eg); ri[o + 2] = toByte(this.eb);
    }
    t.cls[k] = b.doorEdges ? (skirt ? ROOM_SKIRT : ROOM) : skirt ? SOLID_SKIRT : SOLID;
  }

  /** The tile and index of the corner (i, j) of `t`, which may lie one step outside it; its raw layers are baked. Result in nt / nk. */
  private nb(t: Tile, i: number, j: number, destroyed: Set<number>): void {
    const n = t.n; let ix = t.ix, iz = t.iz;
    if (i < 0) { ix--; i = n - 1; } else if (i > n) { ix++; i = 1; }
    if (j < 0) { iz--; j = n - 1; } else if (j > n) { iz++; j = 1; }
    this.nt = ix === t.ix && iz === t.iz ? t : this.get(ix, iz, t.lod); this.nk = j * (n + 1) + i;
    this.raw(this.nt, this.nk, destroyed);
  }

  /** Bakes the final bytes of corner k (and the raw layers of its four neighbours). */
  private final(t: Tile, k: number, destroyed: Set<number>): void {
    if (t.done[k >> 3] & (1 << (k & 7))) return;
    this.raw(t, k, destroyed);
    const F = CONFIG.light.field, T = F.tile, w = t.n + 1, c = T / t.n, i = k % w, j = (k - i) / w, o = k * 3, cl = t.cls[k], keep = 1 - F.bounce;
    if (outdoor(cl)) {
      let r = 0, g = 0, b = 0, cnt = 0;
      for (let s = 0; s < 4; s++) {
        this.nb(t, i + NX[s], j + NZ[s], destroyed); const m = this.nt, q = this.nk * 3;
        if (outdoor(m.cls[this.nk])) { r += m.raw[q]; g += m.raw[q + 1]; b += m.raw[q + 2]; cnt++; }
      }
      const a = cnt ? F.bounce / cnt : 0, own = cnt ? keep : 1;
      t.data[o] = Math.round(t.raw[o] * own + r * a); t.data[o + 1] = Math.round(t.raw[o + 1] * own + g * a); t.data[o + 2] = Math.round(t.raw[o + 2] * own + b * a);
    }
    if (cl >= ROOM) {
      const W = this.world, sy = F.sampleY, x = t.ix * T + i * c, z = t.iz * T + j * c, room = W.buildingAt(x, z, destroyed)!, ri = t.rawIn!;
      let r = 0, g = 0, b = 0, cnt = 0, lit = ri[o] | ri[o + 1] | ri[o + 2];
      for (let s = 0; s < 4 && !lit; s++) { this.nb(t, i + NX[s], j + NZ[s], destroyed); const m = this.nt.rawIn, q = this.nk * 3; if (m && this.nt.cls[this.nk] >= ROOM) lit = m[q] | m[q + 1] | m[q + 2]; }
      if (lit) for (let s = 0; s < 4; s++) {
        const mx = x + NX[s] * c, mz = z + NZ[s] * c;
        this.nb(t, i + NX[s], j + NZ[s], destroyed); const m = this.nt, q = this.nk * 3;
        if (!this.sameRoom(room, x, z, mx, mz, destroyed)) continue;
        this.rays++; if (!W.lineOfSight(x, sy, z, mx, sy, mz, destroyed)) continue;
        r += m.rawIn![q]; g += m.rawIn![q + 1]; b += m.rawIn![q + 2]; cnt++;
      }
      const a = cnt ? F.bounce / cnt : 0, own = cnt ? keep : 1, d = t.inner ?? (t.inner = new Uint8Array(t.data.length));
      d[o] = Math.round(ri[o] * own + r * a); d[o + 1] = Math.round(ri[o + 1] * own + g * a); d[o + 2] = Math.round(ri[o + 2] * own + b * a);
      if (cl === ROOM) { t.data[o] = d[o]; t.data[o + 1] = d[o + 1]; t.data[o + 2] = d[o + 2]; }
    }
    t.done[k >> 3] |= 1 << (k & 7); t.left--;
  }
}

const NX = [-1, 1, 0, 0], NZ = [0, 0, -1, 1];
const gkey = (ix: number, iz: number) => (ix + 4096) * 8192 + iz + 4096;
const toByte = (v: number) => { const b = Math.round(v * 255 / CONFIG.light.field.maxLum); return b > 255 ? 255 : b; };
