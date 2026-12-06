/**
 * The world model shared by server (authority) and client (prediction, camera, audio occlusion).
 * It is 2.5D: every obstacle is a footprint in the XZ plane with a height. That keeps collision
 * and ray tests cheap, deterministic and identical on both sides.
 *
 * Axes: x = metres east, z = metres SOUTH, y = up. Ground is y = 0 (terrain is flat in this version).
 */
import { CONFIG } from './config';
import { mulberry32 } from './math';
import { dsin, dcos } from './physics/dmath';

export interface MapBuilding { h: number; c: string; p: number[]; n?: string; he?: number; d?: number[] }
export interface MapRoad { c: string; w: number; p: number[]; n?: string; b?: number }
export interface MapData {
  meta: { name: string; radius: number; source: string; license: string; seed: number; tallest: { i: number; h: number; n: string }; center: { lon: number; lat: number; label: string } };
  buildings: MapBuilding[]; roads: MapRoad[]; areas: { t: string; p: number[] }[]; waterways: { w: number; p: number[] }[];
  cars: number[][]; trees: number[][]; spawns: number[][];
  /** v2, optional: raised drivable surface features, each [SURFACE_KINDS index, x, z, angle of the long axis (rad, as cars), hu, hv, h]. Boise has none; the proving ground does. */
  surf?: number[][];
}
/**
 * Kinds of MapData.surf features (append only). All are low and have NO side walls: wheels and items ride over them.
 *   pad   flat top at height h (kerbs, platforms, helipads)
 *   bump  speed bump: h * (1 - (v / hv)^2) across the short axis
 *   ramp  rises linearly along the long axis from 0 at u = -hu to h at u = +hu
 */
export const SURFACE_KINDS = ['pad', 'bump', 'ramp'] as const;
export interface SurfaceFeature { kind: number; x: number; z: number; hu: number; hv: number; ux: number; uz: number; h: number }
/** Result of World.gather: ids of everything whose grid cells touch a rectangle, each list ascending and without repeats. */
export interface Nearby { b: number[]; c: number[]; t: number[] }

export interface Wall { ax: number; az: number; bx: number; bz: number }
/** Oriented box obstacle (furniture, parked cars). (ux,uz) is the unit long axis. `clear` = gap underneath. */
export interface Box { x: number; z: number; hu: number; hv: number; ux: number; uz: number; h: number; clear: number; kind: string; color?: number }
export interface Door { edge: number; x: number; z: number; nx: number; nz: number; t0: number; t1: number }
export interface Interior { walls: Wall[]; partitions: Wall[]; boxes: Box[]; doors: Door[]; spots: [number, number][]; kind: string; lx: number; lz: number }
export interface Building {
  id: number; h: number; cat: string; name?: string; est: boolean;
  pts: number[]; n: number; sign: number; // sign: +1 if outward normal is (dz,-dx)
  minX: number; maxX: number; minZ: number; maxZ: number; cx: number; cz: number; area: number;
  doorEdges?: number[]; interior?: Interior;
}
export interface RayHit { t: number; kind: 'none' | 'ground' | 'building' | 'car' | 'tree' | 'furniture'; id: number }
export interface CollideOpts { rampage?: boolean; destroyed?: Set<number>; vehicle?: boolean; hits?: number[] }

const CELL = 40;
const key = (ix: number, iz: number) => (ix + 512) * 1024 + (iz + 512);
interface Cell { b: number[]; c: number[]; t: number[] }

export class World {
  buildings: Building[] = [];
  cars: Box[] = [];
  trees: { x: number; z: number; h: number }[] = [];
  surf: SurfaceFeature[] = [];
  radius: number;
  tallest: number;
  tallestName: string;
  private grid = new Map<number, Cell>();
  private stamp: Int32Array;
  private stampN = 0;

  constructor(public map: MapData) {
    this.radius = map.meta.radius;
    map.buildings.forEach((mb, id) => {
      const p = mb.p; const n = p.length / 2;
      let a = 0, cx = 0, cz = 0, minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
      for (let i = 0; i < n; i++) {
        const x0 = p[i * 2], z0 = p[i * 2 + 1], x1 = p[((i + 1) % n) * 2], z1 = p[((i + 1) % n) * 2 + 1];
        const cr = x0 * z1 - x1 * z0; a += cr; cx += (x0 + x1) * cr; cz += (z0 + z1) * cr;
        if (x0 < minX) minX = x0; if (x0 > maxX) maxX = x0; if (z0 < minZ) minZ = z0; if (z0 > maxZ) maxZ = z0;
      }
      a /= 2;
      const b: Building = {
        id, h: mb.h, cat: mb.c, name: mb.n, est: !!mb.he, pts: p, n, sign: a > 0 ? 1 : -1,
        minX, maxX, minZ, maxZ, cx: Math.abs(a) > 1e-6 ? cx / (6 * a) : (minX + maxX) / 2, cz: Math.abs(a) > 1e-6 ? cz / (6 * a) : (minZ + maxZ) / 2,
        area: Math.abs(a), doorEdges: mb.d,
      };
      this.buildings.push(b);
      this.addToGrid(minX, minZ, maxX, maxZ, 'b', id);
    });
    map.cars.forEach((c, i) => {
      const box: Box = { x: c[0], z: c[1], hu: 2.25, hv: 0.92, ux: Math.cos(c[2]), uz: Math.sin(c[2]), h: 1.45, clear: 0.19, kind: 'car', color: c[3] };
      this.cars.push(box);
      this.addToGrid(c[0] - 2.5, c[1] - 2.5, c[0] + 2.5, c[1] + 2.5, 'c', i);
    });
    map.trees.forEach((t, i) => {
      this.trees.push({ x: t[0], z: t[1], h: t[2] });
      this.addToGrid(t[0] - 0.5, t[1] - 0.5, t[0] + 0.5, t[1] + 0.5, 't', i);
    });
    for (const f of map.surf ?? []) this.surf.push({ kind: f[0], x: f[1], z: f[2], ux: dcos(f[3]), uz: dsin(f[3]), hu: f[4], hv: f[5], h: f[6] });
    this.tallest = map.meta.tallest.h;
    this.tallestName = map.meta.tallest.n;
    this.stamp = new Int32Array(this.buildings.length);
  }

  private addToGrid(x0: number, z0: number, x1: number, z1: number, k: 'b' | 'c' | 't', id: number) {
    for (let ix = Math.floor(x0 / CELL); ix <= Math.floor(x1 / CELL); ix++)
      for (let iz = Math.floor(z0 / CELL); iz <= Math.floor(z1 / CELL); iz++) {
        let c = this.grid.get(key(ix, iz));
        if (!c) { c = { b: [], c: [], t: [] }; this.grid.set(key(ix, iz), c); }
        c[k].push(id);
      }
  }

  // ------------------------------------------------------------------ geometry helpers
  edge(b: Building, e: number) {
    const p = b.pts, n = b.n;
    const ax = p[e * 2], az = p[e * 2 + 1], bx = p[((e + 1) % n) * 2], bz = p[((e + 1) % n) * 2 + 1];
    const dx = bx - ax, dz = bz - az; const len = Math.hypot(dx, dz) || 1e-6;
    const tx = dx / len, tz = dz / len;
    return { ax, az, bx, bz, len, tx, tz, nx: tz * b.sign, nz: -tx * b.sign };
  }

  pointInBuilding(b: Building, x: number, z: number): boolean {
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return false;
    const p = b.pts, n = b.n; let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = p[i * 2], zi = p[i * 2 + 1], xj = p[j * 2], zj = p[j * 2 + 1];
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  }

  /** Closest point on the building outline. Returns distance; writes edge index + point into `out`. */
  closestOnOutline(b: Building, x: number, z: number, out: { e: number; x: number; z: number; s: number }): number {
    const p = b.pts, n = b.n; let best = 1e18;
    for (let i = 0; i < n; i++) {
      const ax = p[i * 2], az = p[i * 2 + 1], bx = p[((i + 1) % n) * 2], bz = p[((i + 1) % n) * 2 + 1];
      const dx = bx - ax, dz = bz - az; const l2 = dx * dx + dz * dz || 1e-9;
      let t = ((x - ax) * dx + (z - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = ax + dx * t, qz = az + dz * t; const d = (x - qx) * (x - qx) + (z - qz) * (z - qz);
      if (d < best) { best = d; out.e = i; out.x = qx; out.z = qz; out.s = t * Math.sqrt(l2); }
    }
    return Math.sqrt(best);
  }

  buildingAt(x: number, z: number, destroyed?: Set<number>): Building | null {
    const c = this.grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!c) return null;
    for (const id of c.b) { if (destroyed?.has(id)) continue; const b = this.buildings[id]; if (this.pointInBuilding(b, x, z)) return b; }
    return null;
  }

  isEnterable(b: Building, h: number) { return !!b.doorEdges && h < CONFIG.interior.maxPlayerHeight; }

  // ------------------------------------------------------------------ v2 queries (read only; used by shared/src/physics and shared/src/lighting)
  /**
   * Broad phase for code outside this class: fills `out` with the ids of the buildings, parked cars and trees whose
   * grid cells touch the rectangle. Lists are ascending and free of repeats, so callers iterate in the same order on
   * every machine. Candidates only: the caller does the exact test (and skips destroyed buildings).
   */
  gather(x0: number, z0: number, x1: number, z1: number, out: Nearby): Nearby {
    out.b.length = 0; out.c.length = 0; out.t.length = 0;
    for (let ix = Math.floor(x0 / CELL); ix <= Math.floor(x1 / CELL); ix++)
      for (let iz = Math.floor(z0 / CELL); iz <= Math.floor(z1 / CELL); iz++) {
        const c = this.grid.get(key(ix, iz)); if (!c) continue;
        for (const id of c.b) out.b.push(id); for (const id of c.c) out.c.push(id); for (const id of c.t) out.t.push(id);
      }
    sortUnique(out.b); sortUnique(out.c); sortUnique(out.t);
    return out;
  }

  /** Height of the drivable surface at a point: 0 on flat ground, raised by MapData.surf features (the highest wins). Exact arithmetic only. */
  surfaceHeight(x: number, z: number): number {
    let top = 0;
    for (const f of this.surf) { // a handful of features on the proving ground, none on Boise: no grid needed
      const dx = x - f.x, dz = z - f.z; const lu = dx * f.ux + dz * f.uz, lv = -dx * f.uz + dz * f.ux;
      if (lu < -f.hu || lu > f.hu || lv < -f.hv || lv > f.hv) continue;
      const k = lv / f.hv; const y = f.kind === 1 ? f.h * (1 - k * k) : f.kind === 2 ? (f.h * (lu + f.hu)) / (2 * f.hu) : f.h;
      if (y > top) top = y;
    }
    return top;
  }

  /**
   * Height of the highest thing at or below `y` straight under a point: the ground or a surface feature, a roof, a
   * parked car, a tree top, furniture. For helicopter landings, falling items and deploy checks.
   * A point INSIDE a solid building (below its roof) reports the ground: reject such points with buildingAt first.
   */
  groundBelow(x: number, y: number, z: number, destroyed?: Set<number>): number {
    const hit = this.raycast(x, y, z, 0, -1, 0, y + 1, destroyed); const s = this.surfaceHeight(x, z);
    const top = hit.kind === 'none' ? 0 : y - hit.t;
    return top > s || s > y ? top : s;
  }

  // ------------------------------------------------------------------ collision
  /** Pushes a circle (a player or one of a vehicle's bumper circles) out of all solids. Returns true if it was moved. */
  collideCircle(pos: { x: number; z: number }, r: number, h: number, o: CollideOpts = {}): boolean {
    let moved = false;
    const tmp = { e: 0, x: 0, z: 0, s: 0 };
    for (let iter = 0; iter < 2; iter++) {
      let any = false;
      const ix0 = Math.floor((pos.x - r) / CELL), ix1 = Math.floor((pos.x + r) / CELL);
      const iz0 = Math.floor((pos.z - r) / CELL), iz1 = Math.floor((pos.z + r) / CELL);
      const st = ++this.stampN;
      for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
        const c = this.grid.get(key(ix, iz)); if (!c) continue;
        for (const id of c.b) {
          if (this.stamp[id] === st) continue; this.stamp[id] = st;
          if (o.destroyed?.has(id)) continue;
          const b = this.buildings[id];
          if (pos.x + r < b.minX || pos.x - r > b.maxX || pos.z + r < b.minZ || pos.z - r > b.maxZ) continue;
          if (o.rampage && h > b.h) {
            if (o.hits && (this.pointInBuilding(b, pos.x, pos.z) || this.closestOnOutline(b, pos.x, pos.z, tmp) < r)) { if (!o.hits.includes(id)) o.hits.push(id); }
            continue;
          }
          if (!o.vehicle && this.isEnterable(b, h)) { if (this.collideInterior(b, pos, r, h)) any = true; continue; }
          const inside = this.pointInBuilding(b, pos.x, pos.z);
          const d = this.closestOnOutline(b, pos.x, pos.z, tmp);
          if (inside) {
            const e = this.edge(b, tmp.e);
            pos.x = tmp.x + e.nx * (r + 0.001); pos.z = tmp.z + e.nz * (r + 0.001); any = true;
          } else if (d < r) {
            if (d > 1e-6) { pos.x = tmp.x + ((pos.x - tmp.x) / d) * r; pos.z = tmp.z + ((pos.z - tmp.z) / d) * r; }
            else { const e = this.edge(b, tmp.e); pos.x = tmp.x + e.nx * r; pos.z = tmp.z + e.nz * r; }
            any = true;
          }
        }
        if (o.vehicle || (h >= 0.19 && h <= 5)) for (const ci of c.c) if (this.collideBox(this.cars[ci], pos, r, o.vehicle ? 99 : h)) any = true;
        if (h <= 8) for (const ti of c.t) {
          const t = this.trees[ti]; const dx = pos.x - t.x, dz = pos.z - t.z; const d = Math.hypot(dx, dz); const rr = r + 0.3;
          if (d < rr && d > 1e-6) { pos.x = t.x + (dx / d) * rr; pos.z = t.z + (dz / d) * rr; any = true; }
        }
      }
      if (!any) break;
      moved = true;
    }
    // world boundary
    const dc = Math.hypot(pos.x, pos.z);
    if (dc > this.radius - r) { const k = (this.radius - r) / dc; pos.x *= k; pos.z *= k; moved = true; }
    return moved;
  }

  private collideBox(b: Box, pos: { x: number; z: number }, r: number, h: number): boolean {
    if (h <= b.clear) return false;
    const dx = pos.x - b.x, dz = pos.z - b.z;
    const lu = dx * b.ux + dz * b.uz, lv = -dx * b.uz + dz * b.ux;
    const cu = lu < -b.hu ? -b.hu : lu > b.hu ? b.hu : lu, cv = lv < -b.hv ? -b.hv : lv > b.hv ? b.hv : lv;
    let pu = lu - cu, pv = lv - cv; const d = Math.hypot(pu, pv);
    if (d >= r) return false;
    let nu: number, nv: number;
    if (d > 1e-6) { nu = cu + (pu / d) * r; nv = cv + (pv / d) * r; }
    else { // centre is inside the box: leave through the nearest face
      const eu = b.hu - Math.abs(lu), ev = b.hv - Math.abs(lv);
      if (eu < ev) { nu = Math.sign(lu || 1) * (b.hu + r); nv = lv; } else { nu = lu; nv = Math.sign(lv || 1) * (b.hv + r); }
    }
    pos.x = b.x + nu * b.ux - nv * b.uz; pos.z = b.z + nu * b.uz + nv * b.ux;
    return true;
  }

  private collideInterior(b: Building, pos: { x: number; z: number }, r: number, h: number): boolean {
    const it = this.getInterior(b); let any = false; const rr = r + CONFIG.interior.wall / 2;
    for (const w of it.walls) {
      const dx = w.bx - w.ax, dz = w.bz - w.az; const l2 = dx * dx + dz * dz || 1e-9;
      let t = ((pos.x - w.ax) * dx + (pos.z - w.az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = w.ax + dx * t, qz = w.az + dz * t; const ex = pos.x - qx, ez = pos.z - qz; const d = Math.hypot(ex, ez);
      if (d < rr) {
        if (d > 1e-6) { pos.x = qx + (ex / d) * rr; pos.z = qz + (ez / d) * rr; }
        else { const l = Math.sqrt(l2); pos.x = qx + (dz / l) * rr; pos.z = qz - (dx / l) * rr; }
        any = true;
      }
    }
    for (const bx of it.boxes) if (this.collideBox(bx, pos, r, h)) any = true;
    return any;
  }

  /** Nearest exterior wall a player could take cover against. */
  nearestWall(x: number, z: number, reach: number, h: number, destroyed?: Set<number>) {
    let best: { b: number; e: number; s: number; d: number } | null = null;
    const tmp = { e: 0, x: 0, z: 0, s: 0 };
    const ix0 = Math.floor((x - reach) / CELL), ix1 = Math.floor((x + reach) / CELL), iz0 = Math.floor((z - reach) / CELL), iz1 = Math.floor((z + reach) / CELL);
    for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
      const c = this.grid.get(key(ix, iz)); if (!c) continue;
      for (const id of c.b) {
        if (destroyed?.has(id)) continue; const b = this.buildings[id];
        if (b.h < h * 0.75) continue; // wall too short to hide behind
        if (x + reach < b.minX || x - reach > b.maxX || z + reach < b.minZ || z - reach > b.maxZ) continue;
        if (this.pointInBuilding(b, x, z)) continue;
        const d = this.closestOnOutline(b, x, z, tmp);
        if (d < reach && (!best || d < best.d)) best = { b: id, e: tmp.e, s: tmp.s, d };
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ ray casting
  /** Cast a ray through the world. Direction must be normalised. Returns the nearest blocking surface. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number, destroyed?: Set<number>): RayHit {
    const hit: RayHit = { t: maxDist, kind: 'none', id: -1 };
    if (dy < -1e-6) { const tg = -oy / dy; if (tg >= 0 && tg < hit.t) { hit.t = tg; hit.kind = 'ground'; } }
    const hl = Math.hypot(dx, dz);
    const st = ++this.stampN;
    const testCell = (c: Cell | undefined) => {
      if (!c) return;
      for (const id of c.b) {
        if (this.stamp[id] === st) continue; this.stamp[id] = st;
        if (destroyed?.has(id)) continue;
        this.rayBuilding(this.buildings[id], ox, oy, oz, dx, dy, dz, hit);
      }
      for (const ci of c.c) { const t = rayBox(this.cars[ci], ox, oy, oz, dx, dy, dz, hit.t); if (t < hit.t) { hit.t = t; hit.kind = 'car'; hit.id = ci; } }
      for (const ti of c.t) {
        const tr = this.trees[ti]; const t = rayCylinder(ox, oy, oz, dx, dy, dz, tr.x, tr.z, 0.3, 0, tr.h * 0.6);
        if (t >= 0 && t < hit.t) { hit.t = t; hit.kind = 'tree'; hit.id = ti; }
      }
    };
    if (hl < 1e-5) { testCell(this.grid.get(key(Math.floor(ox / CELL), Math.floor(oz / CELL)))); return hit; }
    // Amanatides-Woo grid walk in XZ
    let ix = Math.floor(ox / CELL), iz = Math.floor(oz / CELL);
    const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const tdx = dx !== 0 ? Math.abs(CELL / dx) : 1e18, tdz = dz !== 0 ? Math.abs(CELL / dz) : 1e18;
    let tmx = dx !== 0 ? ((dx > 0 ? (ix + 1) * CELL - ox : ox - ix * CELL) / Math.abs(dx)) : 1e18;
    let tmz = dz !== 0 ? ((dz > 0 ? (iz + 1) * CELL - oz : oz - iz * CELL) / Math.abs(dz)) : 1e18;
    let tEnter = 0;
    for (let guard = 0; guard < 400; guard++) {
      testCell(this.grid.get(key(ix, iz)));
      if (tmx < tmz) { tEnter = tmx; tmx += tdx; ix += sx; } else { tEnter = tmz; tmz += tdz; iz += sz; }
      if (tEnter > hit.t) break;
    }
    return hit;
  }

  private rayBuilding(b: Building, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, hit: RayHit) {
    // quick slab reject on the bbox
    const tmaxRay = hit.t;
    {
      let t0 = 0, t1 = tmaxRay;
      if (Math.abs(dx) < 1e-9) { if (ox < b.minX || ox > b.maxX) return; }
      else { let a = (b.minX - ox) / dx, c = (b.maxX - ox) / dx; if (a > c) { const s = a; a = c; c = s; } if (a > t0) t0 = a; if (c < t1) t1 = c; }
      if (Math.abs(dz) < 1e-9) { if (oz < b.minZ || oz > b.maxZ) return; }
      else { let a = (b.minZ - oz) / dz, c = (b.maxZ - oz) / dz; if (a > c) { const s = a; a = c; c = s; } if (a > t0) t0 = a; if (c < t1) t1 = c; }
      if (t0 > t1) return;
    }
    const I = CONFIG.interior; const hollow = !!b.doorEdges;
    const it = hollow ? this.getInterior(b) : null;
    const p = b.pts, n = b.n;
    for (let i = 0; i < n; i++) {
      const ax = p[i * 2], az = p[i * 2 + 1], ex = p[((i + 1) % n) * 2] - ax, ez = p[((i + 1) % n) * 2 + 1] - az;
      const den = dx * ez - dz * ex; if (Math.abs(den) < 1e-12) continue;
      const t = ((ax - ox) * ez - (az - oz) * ex) / den; if (t < 0 || t >= hit.t) continue;
      const s = ((ax - ox) * dz - (az - oz) * dx) / den; if (s < 0 || s > 1) continue;
      const y = oy + dy * t; if (y > b.h || y < 0) continue;
      if (it && y < I.doorHeight) { // door openings let shots through
        let open = false; const sl = s * Math.hypot(ex, ez);
        for (const d of it.doors) if (d.edge === i && sl > d.t0 && sl < d.t1) { open = true; break; }
        if (open) continue;
      }
      hit.t = t; hit.kind = 'building'; hit.id = b.id;
    }
    // roof (and, for hollow buildings, the ground-floor ceiling seen from inside)
    if (dy < -1e-9 && oy > b.h) {
      const t = (b.h - oy) / dy;
      if (t >= 0 && t < hit.t && this.pointInBuilding(b, ox + dx * t, oz + dz * t)) { hit.t = t; hit.kind = 'building'; hit.id = b.id; }
    }
    if (it) {
      if (dy > 1e-9 && oy < I.ceiling) {
        const t = (I.ceiling - oy) / dy;
        if (t >= 0 && t < hit.t && this.pointInBuilding(b, ox + dx * t, oz + dz * t)) { hit.t = t; hit.kind = 'building'; hit.id = b.id; }
      }
      for (const w of it.partitions) {
        const ex = w.bx - w.ax, ez = w.bz - w.az; const den = dx * ez - dz * ex; if (Math.abs(den) < 1e-12) continue;
        const t = ((w.ax - ox) * ez - (w.az - oz) * ex) / den; if (t < 0 || t >= hit.t) continue;
        const s = ((w.ax - ox) * dz - (w.az - oz) * dx) / den; if (s < 0 || s > 1) continue;
        const y = oy + dy * t; if (y > I.ceiling || y < 0) continue;
        hit.t = t; hit.kind = 'building'; hit.id = b.id;
      }
      for (const bx of it.boxes) { const t = rayBox(bx, ox, oy, oz, dx, dy, dz, hit.t); if (t < hit.t) { hit.t = t; hit.kind = 'furniture'; hit.id = b.id; } }
    }
  }

  /** True if nothing solid lies between the two points (used for explosions, bots, audio occlusion). */
  lineOfSight(ax: number, ay: number, az: number, bx: number, by: number, bz: number, destroyed?: Set<number>): boolean {
    const dx = bx - ax, dy = by - ay, dz = bz - az; const d = Math.hypot(dx, dy, dz); if (d < 1e-4) return true;
    const h = this.raycast(ax, ay, az, dx / d, dy / d, dz / d, d, destroyed);
    return h.kind === 'none' || h.t >= d - 0.02;
  }

  // ------------------------------------------------------------------ procedural interiors
  /** Deterministic (seeded by building id) so the server and every client generate identical rooms. */
  getInterior(b: Building): Interior {
    if (b.interior) return b.interior;
    const I = CONFIG.interior; const rng = mulberry32(b.id * 7919 + 13);
    const it: Interior = { walls: [], partitions: [], boxes: [], doors: [], spots: [], kind: b.cat, lx: b.cx, lz: b.cz };
    b.interior = it;
    const doorEdges = b.doorEdges ?? [];
    for (let e = 0; e < b.n; e++) {
      const ed = this.edge(b, e);
      if (doorEdges.includes(e)) {
        const w = Math.min(I.doorWidth, ed.len - 0.8); const t0 = ed.len / 2 - w / 2, t1 = ed.len / 2 + w / 2;
        it.doors.push({ edge: e, x: ed.ax + ed.tx * ed.len / 2, z: ed.az + ed.tz * ed.len / 2, nx: ed.nx, nz: ed.nz, t0, t1 });
        it.walls.push({ ax: ed.ax, az: ed.az, bx: ed.ax + ed.tx * t0, bz: ed.az + ed.tz * t0 });
        it.walls.push({ ax: ed.ax + ed.tx * t1, az: ed.az + ed.tz * t1, bx: ed.bx, bz: ed.bz });
      } else it.walls.push({ ax: ed.ax, az: ed.az, bx: ed.bx, bz: ed.bz });
    }
    if (!it.doors.length) return it;
    // local frame: u along the front wall, v pointing into the building, origin at the front door
    const d0 = it.doors[0]; const e0 = this.edge(b, d0.edge);
    const ux = e0.tx, uz = e0.tz, vx = -e0.nx, vz = -e0.nz;
    let uMin = 1e9, uMax = -1e9, vMax = -1e9;
    for (let i = 0; i < b.n; i++) {
      const rx = b.pts[i * 2] - d0.x, rz = b.pts[i * 2 + 1] - d0.z; const pu = rx * ux + rz * uz, pv = rx * vx + rz * vz;
      if (pu < uMin) uMin = pu; if (pu > uMax) uMax = pu; if (pv > vMax) vMax = pv;
    }
    const D = vMax; const tmp = { e: 0, x: 0, z: 0, s: 0 };
    const W = (pu: number, pv: number): [number, number] => [d0.x + ux * pu + vx * pv, d0.z + uz * pu + vz * pv];
    const free = (x: number, z: number, margin: number) => {
      if (!this.pointInBuilding(b, x, z) || this.closestOnOutline(b, x, z, tmp) < margin) return false;
      for (const d of it.doors) if (Math.hypot(x - d.x, z - d.z) < 1.9) return false;
      for (const w of it.partitions) if (distSeg(x, z, w) < margin + 0.15) return false;
      return true;
    };
    const place = (kind: string, pu: number, pv: number, hu: number, hv: number, h: number, clear = 0, color = 0) => {
      if (it.boxes.length >= 80) return false;
      for (const [cu, cv] of [[0, 0], [hu, hv], [-hu, hv], [hu, -hv], [-hu, -hv]] as [number, number][]) {
        const [x, z] = W(pu + cu, pv + cv); if (!free(x, z, 0.3)) return false;
      }
      const [x, z] = W(pu, pv);
      for (const o of it.boxes) if (Math.abs((x - o.x) * ux + (z - o.z) * uz) < hu + o.hu + 0.05 && Math.abs((x - o.x) * vx + (z - o.z) * vz) < hv + o.hv + 0.05) return false;
      it.boxes.push({ x, z, hu, hv, ux, uz, h, clear, kind, color });
      return true;
    };
    const partition = (pv: number) => {
      const [ax, az] = W(uMin - 1, pv), [bx, bz] = W(uMax + 1, pv); const len = uMax - uMin + 2;
      const ts: number[] = [];
      for (let i = 0; i < b.n; i++) {
        const px = b.pts[i * 2], pz = b.pts[i * 2 + 1], ex = b.pts[((i + 1) % b.n) * 2] - px, ez = b.pts[((i + 1) % b.n) * 2 + 1] - pz;
        const den = ux * ez - uz * ex; if (Math.abs(den) < 1e-9) continue;
        const t = ((px - ax) * ez - (pz - az) * ex) / den, s = ((px - ax) * uz - (pz - az) * ux) / den;
        if (s >= 0 && s <= 1 && t >= 0 && t <= len) ts.push(t);
      }
      ts.sort((a, c) => a - c);
      let bi = -1, bl = 0;
      for (let i = 0; i + 1 < ts.length; i += 2) if (ts[i + 1] - ts[i] > bl) { bl = ts[i + 1] - ts[i]; bi = i; }
      for (let i = 0; i + 1 < ts.length; i += 2) {
        const a = ts[i], c = ts[i + 1]; if (c - a < 0.3) continue;
        const seg = (s0: number, s1: number) => { if (s1 - s0 > 0.2) { const w = { ax: ax + ux * s0, az: az + uz * s0, bx: ax + ux * s1, bz: az + uz * s1 }; it.partitions.push(w); it.walls.push(w); } };
        if (i === bi && c - a > 3) { const m = a + (c - a) * (0.3 + rng() * 0.4); seg(a, m - 0.75); seg(m + 0.75, c); } else seg(a, c);
      }
      void bz; void bx;
    };
    const cat = b.cat;
    if (cat === 'restaurant') {
      if (D > 9) partition(D * 0.7);
      const kitchenStart = D > 9 ? D * 0.7 : D;
      place('counter', 0, Math.min(kitchenStart - 1.2, D * 0.58), Math.min(3.5, (uMax - uMin) * 0.3), 0.32, 1.1, 0, 1);
      for (let pv = 2.4; pv < kitchenStart - 2.6; pv += 2.7) for (let pu = uMin + 1.6; pu < uMax - 1.2; pu += 2.9) {
        if (rng() < 0.15) continue;
        if (place('table', pu, pv, 0.5, 0.5, 0.76, 0.68)) { place('chair', pu - 0.85, pv, 0.2, 0.2, 0.46, 0.4); place('chair', pu + 0.85, pv, 0.2, 0.2, 0.46, 0.4); }
      }
      for (let pu = uMin + 1.2; pu < uMax - 1; pu += 2.2) place('stove', pu, D - 0.9, 0.9, 0.38, 0.95);
    } else if (cat === 'retail') {
      if (D > 11) partition(D * 0.82);
      place('counter', 2.6, 2.0, 1.2, 0.35, 1.05, 0, 1);
      const back = D > 11 ? D * 0.82 : D;
      for (let pv = 4.2; pv < back - 1.4; pv += 2.5) for (let pu = uMin + 2.2; pu < uMax - 2; pu += 4.4) place('shelf', pu, pv, 1.6, 0.28, 1.8, 0, Math.floor(rng() * 5));
      for (let pu = uMin + 1.5; pu < uMax - 1; pu += 3) place('crate', pu, D - 1.0, 0.5, 0.5, 0.9 + rng() * 0.6);
    } else if (cat === 'garage') {
      for (let pv = 3.5; pv < D - 1; pv += 7) for (let pu = uMin + 3.5; pu < uMax - 1; pu += 7) place('pillar', pu, pv, 0.25, 0.25, I.ceiling);
      for (let pv = 3.5; pv < D - 2; pv += 7) for (let pu = uMin + 1.6; pu < uMax - 1.2; pu += 2.8) { if (rng() < 0.45) continue; place('pcar', pu, pv + 2.9, 0.92, 2.2, 1.45, 0.19, Math.floor(rng() * 8)); }
    } else if (cat === 'industrial') {
      for (let k = 0; k < 40; k++) place('crate', uMin + 1 + rng() * (uMax - uMin - 2), 2.5 + rng() * (D - 3.5), 0.5 + rng() * 0.5, 0.5 + rng() * 0.4, 0.8 + rng() * 1.6);
    } else { // office / civic / hotel
      if (D > 12) partition(D * 0.42);
      place('counter', 0.4, Math.min(3.4, D * 0.3), 1.3, 0.36, 1.05, 0, 1);
      place('sofa', -3.4, 2.0, 0.9, 0.4, 0.7);
      const start = D > 12 ? D * 0.42 + 1.6 : 5.6;
      for (let pv = start; pv < D - 1.4; pv += 3.1) for (let pu = uMin + 1.6; pu < uMax - 1.4; pu += 3.4) {
        if (rng() < 0.2) continue;
        if (place('desk', pu, pv, 0.75, 0.36, 0.74, 0.66)) place('chair', pu, pv + 0.75, 0.22, 0.22, 0.5, 0.42);
      }
    }
    for (let k = 0; k < 60 && it.spots.length < 4; k++) {
      const [x, z] = W(uMin + rng() * (uMax - uMin), 0.6 + rng() * (D - 0.6));
      if (!free(x, z, 0.55)) continue;
      let ok = true; for (const o of it.boxes) if (Math.abs((x - o.x) * ux + (z - o.z) * uz) < o.hu + 0.3 && Math.abs((x - o.x) * vx + (z - o.z) * vz) < o.hv + 0.3) { ok = false; break; }
      if (ok) it.spots.push([x, z]);
    }
    return it;
  }
}

function sortUnique(a: number[]) {
  if (a.length < 2) return;
  a.sort((p, q) => p - q);
  let n = 1; for (let i = 1; i < a.length; i++) if (a[i] !== a[n - 1]) a[n++] = a[i];
  a.length = n;
}

function distSeg(x: number, z: number, w: Wall) {
  const dx = w.bx - w.ax, dz = w.bz - w.az; const l2 = dx * dx + dz * dz || 1e-9;
  let t = ((x - w.ax) * dx + (z - w.az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(x - w.ax - dx * t, z - w.az - dz * t);
}

/** Ray vs oriented box standing on the ground (from y=clear to y=h). Returns t or Infinity. */
export function rayBox(b: Box, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tMax: number): number {
  const rx = ox - b.x, rz = oz - b.z;
  const lo = [rx * b.ux + rz * b.uz, oy, -rx * b.uz + rz * b.ux], ld = [dx * b.ux + dz * b.uz, dy, -dx * b.uz + dz * b.ux];
  const mn = [-b.hu, b.clear, -b.hv], mx = [b.hu, b.h, b.hv];
  let t0 = 0, t1 = tMax;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(ld[i]) < 1e-9) { if (lo[i] < mn[i] || lo[i] > mx[i]) return Infinity; }
    else { let a = (mn[i] - lo[i]) / ld[i], c = (mx[i] - lo[i]) / ld[i]; if (a > c) { const s = a; a = c; c = s; } if (a > t0) t0 = a; if (c < t1) t1 = c; if (t0 > t1) return Infinity; }
  }
  return t0;
}

/** Ray vs vertical cylinder (player hitboxes, tree trunks). Returns t or -1. */
export function rayCylinder(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, cx: number, cz: number, r: number, y0: number, y1: number): number {
  const px = ox - cx, pz = oz - cz; const a = dx * dx + dz * dz;
  if (a < 1e-12) { // vertical ray
    if (px * px + pz * pz > r * r) return -1;
    const t = dy > 0 ? (y0 - oy) / dy : (y1 - oy) / dy; return t >= 0 ? t : (oy >= y0 && oy <= y1 ? 0 : -1);
  }
  const bq = px * dx + pz * dz, c = px * px + pz * pz - r * r; const disc = bq * bq - a * c; if (disc < 0) return -1;
  const sq = Math.sqrt(disc); let t = (-bq - sq) / a; const tExit = (-bq + sq) / a; if (tExit < 0) return -1; if (t < 0) t = 0;
  const y = oy + dy * t;
  if (y >= y0 && y <= y1) return t;
  // entered above/below: check the caps
  if (Math.abs(dy) < 1e-12) return -1;
  const tc = y > y1 ? (y1 - oy) / dy : (y0 - oy) / dy;
  return tc >= t && tc <= tExit ? tc : -1;
}
