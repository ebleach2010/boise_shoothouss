/**
 * What covers the city's surfaces, in 320 m sectors built under a time budget as the player comes near and kept until
 * the match ends: the glow of lit windows on the facades, and the street surface (kerbs, gutters, lane paint, zebra
 * crossings). Three meshes per sector at most, so a street-level view draws a handful.
 *   windows  one mesh over every facade of the buildings lit tonight (plan.ts windowSpec), drawn additively on
 *            CityRenderer's own window grid. A destroyed building's glass goes dark with it.
 *   kerb     the stone kerb between a street and its pavement (lit, receives the model's light like any surface).
 *   paint    gutters, edge lines, lane dashes and crossings: brighter and glossier than the asphalt, so they catch a
 *            lamp's highlight. Kerb and paint are not drawn for a player over 25 m tall (smaller than a pixel).
 */
import * as THREE from 'three';
import type { World } from '@dr/shared';
import type { LightingApi } from '../api';
import { Floats, LitFacts, RoadIndex, Soup, facadePieces, roadSurface, windowSpec } from './plan';
import { windowMaterial } from './geometry';

const SECTOR = 320;
const skey = (ix: number, iz: number) => (ix + 64) * 128 + iz + 64;
interface Sector {
  ix: number; iz: number; cx: number; cz: number; b: number[]; r: number[];
  win: THREE.Mesh | null; kerb: THREE.Mesh | null; paint: THREE.Mesh | null;
  /** vertex range of each building's glass in `win` */ ranges: Map<number, [number, number]>;
  winDone: boolean; streetDone: boolean;
}
export interface SurfaceStats { sectors: number; built: number; draws: number; tris: number; buildMs: number; windowsBuildings: number }

export class Surfaces {
  readonly group = new THREE.Group();
  private sectors = new Map<number, Sector>();
  private winMat = windowMaterial();
  private kerbMat: THREE.MeshStandardMaterial; private paintMat: THREE.MeshStandardMaterial;
  private collapsed = new Set<number>(); private seenDestroyed = 0;
  private wp = new Floats(4096); private wu = new Floats(4096); private wd = new Floats(8192);
  private kerb = new Soup(); private paint = new Soup();
  readonly stats: SurfaceStats = { sectors: 0, built: 0, draws: 0, tris: 0, buildMs: 0, windowsBuildings: 0 };

  constructor(private api: LightingApi, private world: World, private roads: RoadIndex, private facts: LitFacts) {
    this.group.name = 'dressing-surfaces';
    this.kerbMat = api.lit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, name: 'dressing-kerb' }), 'prop');
    this.paintMat = api.lit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0, name: 'dressing-paint', polygonOffset: true, polygonOffsetFactor: -0.5, polygonOffsetUnits: -2 }), 'prop');
    const sec = (x: number, z: number) => { const ix = Math.floor(x / SECTOR), iz = Math.floor(z / SECTOR), k = skey(ix, iz); let s = this.sectors.get(k);
      if (!s) { s = { ix, iz, cx: (ix + 0.5) * SECTOR, cz: (iz + 0.5) * SECTOR, b: [], r: [], win: null, kerb: null, paint: null, ranges: new Map(), winDone: false, streetDone: false }; this.sectors.set(k, s); } return s; };
    for (const b of world.buildings) sec(b.cx, b.cz).b.push(b.id);
    world.map.roads.forEach((r, i) => { if (r.p.length >= 4) sec((r.p[0] + r.p[2]) / 2, (r.p[1] + r.p[3]) / 2).r.push(i); });
    this.stats.sectors = this.sectors.size;
    api.scene.add(this.group);
  }

  /** Stand-ins with the same program keys as the sector meshes (plain meshes, the same shadow flags), for api.warm. The caller disposes the returned geometry. */
  warmers(): { root: THREE.Group; geo: THREE.BufferGeometry } {
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)); const root = new THREE.Group();
    const win = new THREE.Mesh(geo, this.winMat), kerb = new THREE.Mesh(geo, this.kerbMat), paint = new THREE.Mesh(geo, this.paintMat);
    kerb.receiveShadow = paint.receiveShadow = true; root.add(win, kerb, paint); return { root, geo };
  }

  /** Every frame: show what is in range, build what is missing (nearest first) within `ms`. */
  update(px: number, pz: number, view: number, street: number, ms: number) {
    const t0 = performance.now(), g = this.api.g, cam = g.camera.position, fog = g.scene.fog as THREE.FogExp2 | null;
    this.winMat.uniforms.uFog.value = fog?.density ?? 0;
    if (g.destroyed.size !== this.seenDestroyed) { this.seenDestroyed = g.destroyed.size; this.collapse(g.destroyed); }
    let draws = 0, tris = 0, best: Sector | null = null, bestD = 1e18, bestStreet = false; const half = SECTOR * 0.7072;
    for (const s of this.sectors.values()) {
      const d = Math.max(0, Math.hypot(s.cx - cam.x, s.cz - cam.z) - half), dp = Math.max(0, Math.hypot(s.cx - px, s.cz - pz) - half);
      const showWin = d < view, showStreet = street > 0 && dp < street;
      if (s.win) { s.win.visible = showWin; if (showWin) { draws++; tris += count(s.win); } }
      if (s.kerb) s.kerb.visible = showStreet; if (s.paint) s.paint.visible = showStreet;
      if (showStreet) { if (s.kerb) { draws++; tris += count(s.kerb); } if (s.paint) { draws++; tris += count(s.paint); } }
      if (showWin && !s.winDone && dp < bestD) { best = s; bestD = dp; bestStreet = false; }
      if (showStreet && !s.streetDone && dp < bestD) { best = s; bestD = dp; bestStreet = true; }
    }
    this.stats.draws = draws; this.stats.tris = tris;
    if (!this.job && best) { this.job = { s: best, street: bestStreet, i: 0 }; if (bestStreet) best.streetDone = true; else best.winDone = true; this.reset(); }
    while (this.job && performance.now() - t0 < ms) { if (this.job.street) this.buildStreet(this.job, t0, ms); else this.buildWindows(this.job, t0, ms); }
    const dt = performance.now() - t0; this.stats.buildMs = Math.max(dt, this.stats.buildMs * 0.97);
  }

  private job: { s: Sector; street: boolean; i: number } | null = null;
  private reset() { this.wp.reset(); this.wu.reset(); this.wd.reset(); for (const x of [this.kerb, this.paint]) { x.p.reset(); x.nr.reset(); x.c.reset(); } }
  /** Part of a sector's window glass: buildings from job.i on until the time is up; the mesh when the last one is done. */
  private buildWindows(job: { s: Sector; i: number }, t0: number, ms: number) {
    const s = job.s, W = this.world, ws = this.api.g.init?.ws ?? 0, P = this.wp, U = this.wu, D = this.wd;
    for (; job.i < s.b.length; job.i++) {
      if (performance.now() - t0 > ms) return;
      const id = s.b[job.i];
      const b = W.buildings[id]; if (this.api.g.destroyed.has(id)) continue; const spec = windowSpec(b, this.facts, ws); if (!spec) continue;
      const start = P.n / 3; this.stats.windowsBuildings++;
      facadePieces(W, b, (e, ax, az, bx, bz, y0, y1, u0, u1, nx, nz) => {
        if (y1 - y0 < 0.3 || u1 - u0 < 0.3) return;
        const o = 0.02, g = this.facts.isFront(id, e) ? spec.groundFront : spec.groundOther;
        const x0 = ax + nx * o, z0 = az + nz * o, x1 = bx + nx * o, z1 = bz + nz * o;
        // two triangles, front face outwards (the winding is chosen against the outward normal)
        const ex = x1 - x0, ez = z1 - z0, outward = (-ez) * nx + ex * nz;   // cross((e, 0), up) . n
        const v = (x: number, y: number, z: number, u: number) => { P.push(x, y, z); U.push(u, y); D.push(spec.upper, g, spec.seed, 0); };
        if (outward > 0) { v(x0, y0, z0, u0); v(x1, y0, z1, u1); v(x1, y1, z1, u1); v(x0, y0, z0, u0); v(x1, y1, z1, u1); v(x0, y1, z0, u0); }
        else { v(x0, y0, z0, u0); v(x1, y1, z1, u1); v(x1, y0, z1, u1); v(x0, y0, z0, u0); v(x0, y1, z0, u0); v(x1, y1, z1, u1); }
      });
      s.ranges.set(id, [start, P.n / 3]);
    }
    if (performance.now() - t0 > ms * 0.5) return;   // the copy into a mesh gets a frame of its own
    this.job = null; if (!P.n) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P.a.slice(0, P.n), 3)); g.setAttribute('wuv', new THREE.BufferAttribute(U.a.slice(0, U.n), 2)); g.setAttribute('wd', new THREE.BufferAttribute(D.a.slice(0, D.n), 4));
    bound(g, s); s.win = new THREE.Mesh(g, this.winMat); s.win.name = 'dressing:windows'; s.win.matrixAutoUpdate = false; s.win.renderOrder = 1; this.group.add(s.win); this.stats.built++;
  }

  /** Part of a sector's street surface, road by road, the same way. */
  private buildStreet(job: { s: Sector; i: number }, t0: number, ms: number) {
    const s = job.s;
    for (; job.i < s.r.length; job.i++) { if (performance.now() - t0 > ms) return; roadSurface(this.roads, s.r[job.i], this.kerb, this.paint); }
    if (performance.now() - t0 > ms * 0.5) return;   // the copy into meshes gets a frame of its own
    this.job = null;
    const mk = (soup: Soup, mat: THREE.Material, name: string): THREE.Mesh | null => {
      if (!soup.p.n) return null; const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(soup.p.a.slice(0, soup.p.n), 3)); g.setAttribute('normal', new THREE.BufferAttribute(soup.nr.a.slice(0, soup.nr.n), 3)); g.setAttribute('color', new THREE.BufferAttribute(soup.c.a.slice(0, soup.c.n), 3));
      bound(g, s); const m = new THREE.Mesh(g, mat); m.name = name; m.matrixAutoUpdate = false; m.receiveShadow = true; m.castShadow = false; this.group.add(m); return m;
    };
    s.kerb = mk(this.kerb, this.kerbMat, 'dressing:kerb'); s.paint = mk(this.paint, this.paintMat, 'dressing:paint'); this.stats.built++;
  }

  /** Destroyed buildings: their glass goes dark (the vertices fold to a point out of sight). */
  private collapse(destroyed: Set<number>) {
    for (const id of destroyed) {
      if (this.collapsed.has(id)) continue; this.collapsed.add(id);
      const b = this.world.buildings[id]; if (!b) continue; const s = this.sectors.get(skey(Math.floor(b.cx / SECTOR), Math.floor(b.cz / SECTOR))); const r = s?.ranges.get(id);
      if (!s?.win || !r) continue; const pos = s.win.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = r[0]; i < r[1]; i++) pos.setXYZ(i, b.cx, -50, b.cz);
      pos.needsUpdate = true;
    }
  }

  dispose() {
    for (const s of this.sectors.values()) for (const m of [s.win, s.kerb, s.paint]) if (m) { m.removeFromParent(); m.geometry.dispose(); }
    this.sectors.clear(); this.group.removeFromParent(); this.winMat.dispose(); this.kerbMat.dispose(); this.paintMat.dispose();
  }
}
/** A sector's bounds without a pass over its vertices: the sector square, up to 400 m high. */
const bound = (g: THREE.BufferGeometry, s: { cx: number; cz: number }) => { g.boundingSphere = new THREE.Sphere(new THREE.Vector3(s.cx, 150, s.cz), Math.hypot(SECTOR * 0.5, SECTOR * 0.5, 250)); };
const count = (m: THREE.Mesh) => m.geometry.getAttribute('position').count / 3;
