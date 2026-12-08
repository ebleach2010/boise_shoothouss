/**
 * The model's dynamic lights on screen. The list is built by the SAME function the server uses
 * (collectDynamicLights) from what the snapshot says: flashlight flags, weapons in hand, vehicle lights, and the
 * `shot` events for the muzzle flashes. Nothing is added to it and nothing left out; when there are more lights than
 * the preset can draw, the least important (far, weak) are dropped and the debug row says how many.
 *
 *   pooled cones   `spotShadows` THREE.SpotLight with a shadow map each, created once per match (so no program is
 *                  rebuilt while playing) and handed every frame to the most important cones: my own flashlight,
 *                  my vehicle's headlights, then the nearest others. Characters and vehicles cast in them.
 *   uniform list   everything else (bulbs, muzzle flashes, embers, cones beyond the pool): `dynLights` entries in
 *                  shared Float32Arrays, evaluated per pixel by shader.ts. No shadow map: a bulb reaches 2.7 m and
 *                  a muzzle flash lives 66 ms. NOT THROUGH WALLS: the model tests World.lineOfSight from the light, so
 *                  each listed light carries a WALL MASK (wallMask below): MASK rays cast with World.raycast in the
 *                  plan at the light's height, across its cone (all round for an omni light), each the distance to
 *                  the first wall. The shader puts out the light beyond that distance in that direction, keeps an
 *                  outdoor light off indoor surfaces and an indoor light off outdoor ones and above the ceiling. Only
 *                  walls count (not cars, trees or furniture), and a wall stops the light at every height, so the
 *                  picture can be darker than the model (over a low wall), never brighter through one.
 *   static lamps   the `lamps` strongest static lights around the player, for shaping, highlights and the soft
 *                  body shadows (shader.ts), and the bodies that cast them.
 * Nothing here allocates per frame: actors, vehicles, lights and score arrays are pools.
 */
import * as THREE from 'three';
import { CONFIG, F, VF, WEAPON_ORDER, collectDynamicLights, isFirearm, luminance, type DynLight, type LightActor, type LightVehicle, type StaticLight, type World } from '@dr/shared';
import type { GameCtx, Pose, VehiclePose } from '../game/system';
import { LOOK, type LightingPreset } from '../config/lighting';
import type { LitUniforms } from './shader';

const CONE_CORE = 0.85 * 0.85;   // shared/src/lighting/illum.ts: full strength inside 85 % of the half angle
/** Cosine at which a cone reaches full strength (the model's smoothstep runs from l.cos to this). */
export const coneCore = (cos: number) => 1 - CONE_CORE * (1 - cos);

/**
 * How much a cone deserves one of the few shadow maps. -1 = not a cone, 0 = a cone too far away for one. My own flashlight always wins, then the
 * headlights of the vehicle I sit in, then cones by how much of their light can reach what the camera looks at.
 */
export function coneScore(l: DynLight, you: number, myVeh: number, cx: number, cy: number, cz: number): number {
  if (l.cos <= -1) return -1;
  if (l.kind === 'flash' && l.owner === you) return 1e9;
  if (l.kind === 'head' && l.owner === myVeh) return 1e8;
  const d = Math.hypot(l.x - cx, l.y - cy, l.z - cz);
  if (l.range < d * LOOK.coneShadowMin) return 0;   // too small on screen for its shadows to show: it is drawn from the plain list
  return l.power * l.range / (1 + d / l.range) ** 2 + (l.exposes ? 1e6 : 0);   // somebody's flashlight before any headlight: it decides who is exposed
}
/** How much a light without a shadow map matters to the picture: strong, wide and near first. */
export function listScore(l: DynLight, cx: number, cy: number, cz: number): number {
  const dx = l.x - cx, dy = l.y - cy, dz = l.z - cz, r2 = l.range * l.range;
  return l.power * r2 / (dx * dx + dy * dy + dz * dz + r2);
}
/**
 * Picks the `k` highest scores (> 0) out of the first `n`, best first, into `out`; returns how many. Ties go to the
 * lower index, so the choice does not flicker between equal lights. `skip` marks entries already used elsewhere.
 */
export function topK(scores: Float32Array, n: number, k: number, out: Int32Array, skip?: Uint8Array): number {
  let m = 0;
  for (let i = 0; i < n; i++) {
    const s = scores[i]; if (!(s > 0) || (skip && skip[i])) continue;
    let j = m; if (m < k) m++; else if (!(s > scores[out[k - 1]])) continue; else j = k - 1;
    while (j > 0 && s > scores[out[j - 1]]) { out[j] = out[j - 1]; j--; }
    out[j] = i;
  }
  return m;
}

const MAXL = 96;
/** Rays per wall mask (shader.ts reads exactly this many: three vec4s per light, then one vec4 of parameters). */
export const MASK = 12;
const KINDS: Record<string, number> = { flash: 0, head: 1, bulb: 2, muzzle: 3, ember: 4 };
interface Mask { x: number; y: number; z: number; az: number; span: number; ver: number; ceil: number; d: Float32Array; used: number }
/**
 * The plan-view wall mask of a light: `out` gets MASK distances (m, at most the range) to the first wall of a building
 * (shell or partition: what World.raycast reports as 'building') along MASK directions spread over `span` radians
 * around azimuth `az` (atan2(z, x)), sample k at az - span / 2 + (k + 0.5) span / MASK. Returns the ceiling height
 * when the light is inside an enterable building (its light stays under it), -1 when it is outdoors, 0 when it is
 * inside a solid building (no light at all).
 */
export function wallMask(world: World, destroyed: Set<number>, x: number, y: number, z: number, range: number, az: number, span: number, out: Float32Array): number {
  const b = world.buildingAt(x, z, destroyed); if (b && !b.doorEdges) { out.fill(0); return 0; }
  for (let k = 0; k < MASK; k++) {
    const a = az - span / 2 + (k + 0.5) * span / MASK, dx = Math.cos(a), dz = Math.sin(a); let t0 = 0, best = range;
    for (let tries = 0; tries < 4 && t0 < range; tries++) {   // through cars, trees and furniture: only walls stop the mask
      const h = world.raycast(x + dx * t0, y, z + dz * t0, dx, 0, dz, range - t0, destroyed);
      if (h.kind === 'none') break; if (h.kind === 'building') { best = t0 + h.t; break; } t0 += h.t + 0.05;
    }
    out[k] = best;
  }
  return b && y < CONFIG.interior.ceiling ? CONFIG.interior.ceiling : -1;
}
/** Plan azimuth span (radians) a cone of half angle acos(cos) with axis (dx, dy, dz) covers: 2 pi for an omni light or a steep cone. */
export function coneSpan(cos: number, dx: number, dy: number, dz: number): number {
  if (cos <= -1) return 2 * Math.PI;
  const sa = Math.sqrt(Math.max(0, 1 - cos * cos)), cp = Math.hypot(dx, dz); if (cp <= sa + 1e-3) return 2 * Math.PI;
  return Math.min(2 * Math.PI, 2 * Math.asin(Math.min(1, sa / cp)) + 0.12);
}
const newActor = (): LightActor => ({ id: -1, x: 0, z: 0, h: 1, yaw: 0, pitch: 0, y: 0, flash: false, firearm: false, muzzleTick: -1, ember: false, hidden: true });
const newVehicle = (): LightVehicle => ({ id: -1, kind: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, lights: false });

export class DynamicLights {
  readonly spots: THREE.SpotLight[] = [];
  /** The model's list this frame (first `n`). */
  readonly list: DynLight[] = []; n = 0;
  /** For the debug rows: cones given a shadow map, lights in the uniform list, lights the preset had no room for. */
  shadowed = 0; listed = 0; dropped = 0; lampCount = 0; occCount = 0;
  private actors: LightActor[] = []; private vehicles: LightVehicle[] = [];
  private score = new Float32Array(MAXL); private used = new Uint8Array(MAXL); private pick = new Int32Array(32);
  private muzzle = new Map<number, number>(); private pending = new Set<number>();
  private pose: Pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }; private vpose: VehiclePose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
  // static lamps near the player
  private byTile = new Map<number, StaticLight[]>(); private cand: StaticLight[] = []; private lampScore = new Float32Array(512); private lampPick = new Int32Array(16);
  private occScore = new Float32Array(64); private occPick = new Int32Array(16); private occA = new Float32Array(64 * 4); private occB = new Float32Array(64 * 4);
  // wall masks by light (kind, owner, n-th of that pair), kept while the light holds still; `frame` ages out the unused
  private masks = new Map<number, Mask>(); private seen = new Map<number, number>(); private frame = 0; private destroyedN = -1;
  /** Rays cast for wall masks in the last frame (debug row). */
  maskRays = 0;

  constructor(private scene: THREE.Scene, private u: LitUniforms, private p: LightingPreset, lights: readonly StaticLight[]) {
    for (let i = 0; i < p.spotShadows; i++) {
      const s = new THREE.SpotLight(0xffffff, 0, 30, 0.5, 0.3, 0); s.castShadow = true; s.shadow.mapSize.set(p.spotMap, p.spotMap); s.shadow.autoUpdate = false; s.shadow.bias = -0.0004;
      s.name = 'dr-cone'; scene.add(s, s.target); this.spots.push(s);
    }
    const T = CONFIG.light.field.tile;
    for (const l of lights) { const k = tkey(Math.floor(l.x / T), Math.floor(l.z / T)); const c = this.byTile.get(k); if (c) c.push(l); else this.byTile.set(k, [l]); }
  }

  /** Static lights whose position is in tile (ix, iz) of the light field's 40 m grid. Do not modify the array. */
  lightsInTile(ix: number, iz: number): readonly StaticLight[] { return this.byTile.get(tkey(ix, iz)) ?? NONE; }

  /** A `shot` event: that player's muzzle flash starts at the next frame drawn (and lasts CONFIG.light.muzzle.ticks). */
  shot(id: number) { this.pending.add(id); }

  /** Once per frame, after the game has posed everything. */
  update(g: GameCtx, cam: THREE.Vector3): void {
    const snap = g.latest(); const tick = Math.floor(g.renderTime() * CONFIG.tickRate / 1000); let na = 0, nv = 0;
    if (snap) {
      for (const ps of snap.p) {
        if (!g.playerPose(ps.i, this.pose)) continue;
        const a = this.actors[na] ?? (this.actors[na] = newActor()); na++;
        a.id = ps.i; a.x = this.pose.x; a.z = this.pose.z; a.y = this.pose.y; a.yaw = this.pose.yaw; a.pitch = this.pose.pitch; a.h = ps.h;
        a.hidden = !(ps.f & F.alive) || ps.vh >= 0; a.flash = !!(ps.f & F.flash); a.firearm = isFirearm(WEAPON_ORDER[ps.w] ?? 'pistol'); a.ember = false;   // no cigarette exists in this build: Build 5 sets the ember from its own snapshot field
        if (this.pending.delete(ps.i)) this.muzzle.set(ps.i, tick);
        a.muzzleTick = this.muzzle.get(ps.i) ?? -1;
      }
      for (const vs of snap.v) {
        if (!g.vehiclePose(vs.i, this.vpose)) continue;
        const v = this.vehicles[nv] ?? (this.vehicles[nv] = newVehicle()); nv++; const q = this.vpose;
        v.id = vs.i; v.kind = vs.k ?? 0; v.x = q.x; v.z = q.z; v.y = vs.y === undefined ? Math.max(q.y, LOOK.v1HeadY) : q.y; v.qx = q.qx; v.qy = q.qy; v.qz = q.qz; v.qw = q.qw; v.lights = !!(vs.f & VF.lights);
      }
    }
    this.pending.clear();
    for (let i = na; i < this.actors.length; i++) this.actors[i].hidden = true;
    for (let i = nv; i < this.vehicles.length; i++) this.vehicles[i].lights = false;
    const n = this.n = Math.min(MAXL, collectDynamicLights(this.actors, this.vehicles, tick, this.list));
    const me = snap?.p.find(isMe, g); const myVeh = me ? me.vh : -1;

    // ---- cones with a shadow map
    const S = Math.PI * LOOK.scale; this.used.fill(0, 0, n);
    for (let i = 0; i < n; i++) this.score[i] = coneScore(this.list[i], g.you, myVeh, cam.x, cam.y, cam.z);
    const k = topK(this.score, n, this.spots.length, this.pick); this.shadowed = k;
    for (let i = 0; i < this.spots.length; i++) {
      const s = this.spots[i];
      if (i >= k) { s.intensity = 0; s.shadow.needsUpdate = false; continue; }
      const l = this.list[this.pick[i]]; this.used[this.pick[i]] = 1; const t = LOOK.tint[l.kind as 'flash' | 'head'] ?? LOOK.tint.flash;
      s.position.set(l.x, l.y, l.z); s.target.position.set(l.x + l.dx, l.y + l.dy, l.z + l.dz); s.target.updateMatrixWorld();
      s.distance = l.range; s.angle = Math.acos(l.cos); s.penumbra = 1 - Math.acos(coneCore(l.cos)) / s.angle;
      s.color.setRGB(t[0], t[1], t[2], THREE.LinearSRGBColorSpace); s.intensity = S * l.power;
      // The light sits ON the body axis (the model's rule): start the shadow beyond the holder's own body and weapon, or the holder would block its own beam
      const near = l.kind === 'head' ? 0.8 : Math.max(0.03, 0.6 * ownerHeight(this.actors, na, l.owner));
      const c = s.shadow.camera; if (Math.abs(c.near - near) > near * 0.02) { c.near = near; c.updateProjectionMatrix(); }
      s.shadow.normalBias = 0.03 * Math.max(0.2, near); s.shadow.needsUpdate = true;
    }

    // ---- the rest, in the shader's list
    for (let i = 0; i < n; i++) this.score[i] = listScore(this.list[i], cam.x, cam.y, cam.z);
    const m = topK(this.score, n, Math.min(this.p.dynLights, this.pick.length), this.pick, this.used); this.listed = m; this.dropped = n - k - m;
    const P = this.u.drDynPos.value, C = this.u.drDynCol.value, D = this.u.drDynDir.value, M = this.u.drDynMask.value;
    this.frame++; this.maskRays = 0; this.seen.clear();
    for (let i = 0; i < m; i++) {
      const l = this.list[this.pick[i]], o = i * 4, t = LOOK.tint[l.kind as keyof typeof LOOK.tint] ?? LOOK.tint.bulb, w = S * l.power;
      P[o] = l.x; P[o + 1] = l.y; P[o + 2] = l.z; P[o + 3] = l.range;
      C[o] = t[0] * w; C[o + 1] = t[1] * w; C[o + 2] = t[2] * w; C[o + 3] = l.cos > -1 ? coneCore(l.cos) : 1;
      D[o] = l.dx; D[o + 1] = l.dy; D[o + 2] = l.dz; D[o + 3] = l.cos > -1 ? l.cos : l.kind === 'bulb' ? -3 : -2;
      this.mask(g, l, i, M);
    }
    if (this.frame % 120 === 0) for (const [k, v] of this.masks) if (this.frame - v.used > 120) this.masks.delete(k);   // lights gone for two seconds
    this.u.drDynCount.value = m;
    this.bodies(g, cam, na, nv);
  }

  /** Tick of that player's last shot this match (the model's muzzle light starts there), -1 if none. */
  lastShot(id: number): number { return this.muzzle.get(id) ?? -1; }

  /** Is the player holding a lit bulb right now (for the character's own surface: CONFIG.light.bulb.self)? */
  /** The wall mask of listed light `l` into the shader's slot `slot`, recast only when the light moved or turned or a building fell. */
  private mask(g: GameCtx, l: DynLight, slot: number, M: Float32Array): void {
    const D = g.destroyed ?? NO_DESTROYED, n = this.seen.get(l.owner * 8 + (KINDS[l.kind] ?? 7)) ?? 0; this.seen.set(l.owner * 8 + (KINDS[l.kind] ?? 7), n + 1);
    const key = (l.owner * 8 + (KINDS[l.kind] ?? 7)) * 4 + Math.min(3, n);
    const span = coneSpan(l.cos, l.dx, l.dy, l.dz), az = span >= 2 * Math.PI - 1e-6 ? 0 : Math.atan2(l.dz, l.dx);
    let m = this.masks.get(key); const tol = Math.max(0.05, l.range * 0.01);
    let da = Math.abs(az - (m?.az ?? 0)); if (da > Math.PI) da = 2 * Math.PI - da;
    if (!m || m.ver !== D.size || Math.abs(m.x - l.x) > tol || Math.abs(m.y - l.y) > tol || Math.abs(m.z - l.z) > tol || Math.abs(m.span - span) > 0.02 || da > span / (MASK * 3)) {
      if (!m) { m = { x: 0, y: 0, z: 0, az: 0, span: 0, ver: 0, ceil: -1, d: new Float32Array(MASK), used: 0 }; this.masks.set(key, m); }
      m.x = l.x; m.y = l.y; m.z = l.z; m.az = az; m.span = span; m.ver = D.size;
      m.ceil = g.world ? wallMask(g.world, D, l.x, l.y, l.z, l.range, az, span, m.d) : -1; if (!g.world) m.d.fill(l.range);
      this.maskRays += MASK;
    }
    m.used = this.frame; const o = slot * 16;
    for (let k = 0; k < MASK; k++) M[o + k] = m.d[k];
    M[o + 12] = az; M[o + 13] = MASK / span; M[o + 14] = span >= 2 * Math.PI - 1e-6 ? 1 : 0; M[o + 15] = m.ceil;
  }

  bulbOf(id: number): boolean { for (let i = 0; i < this.n; i++) { const l = this.list[i]; if (l.kind === 'bulb' && l.owner === id) return true; } return false; }

  /** The static lamps that matter most at (x, y, z) into the uniforms. `room` = id of the enterable building the point is in, -1 outdoors. */
  lamps(x: number, y: number, z: number, room: number, destroyed: Set<number>): void {
    const K = Math.min(this.p.lamps, this.lampPick.length); if (!K) { this.u.drLampCount.value = 0; this.lampCount = 0; return; }
    const T = CONFIG.light.field.tile, ix = Math.floor(x / T), iz = Math.floor(z / T); let n = 0;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const c = this.byTile.get(tkey(ix + dx, iz + dz)); if (!c) continue;
      for (const l of c) {
        if (n >= this.lampScore.length) break; if (l.bid >= 0 && destroyed.has(l.bid)) continue; if (l.inside && l.bid !== room) continue;
        const ex = l.x - x, ey = l.y - y, ez = l.z - z, d2 = ex * ex + ey * ey + ez * ez, r2 = l.range * l.range * 2.25;   // a lamp 1.5 ranges away still lights ground the player can see
        if (d2 >= r2) continue; const f = 1 - d2 / r2;
        this.cand[n] = l; this.lampScore[n++] = luminance(l.cr, l.cg, l.cb) * f * f * (l.inside === (room >= 0) ? 1 : 0.4);
      }
    }
    const k = topK(this.lampScore, n, K, this.lampPick); const P = this.u.drLampPos.value, C = this.u.drLampCol.value, S = Math.PI * LOOK.scale;
    for (let i = 0; i < k; i++) { const l = this.cand[this.lampPick[i]], o = i * 4; P[o] = l.x; P[o + 1] = l.y; P[o + 2] = l.z; P[o + 3] = l.range; C[o] = l.cr * S; C[o + 1] = l.cg * S; C[o + 2] = l.cb * S; C[o + 3] = l.inside ? 1 : 0; }
    this.u.drLampCount.value = k; this.lampCount = k;
  }

  /** Bodies that throw the soft lamp shadows: characters on foot and vehicles, nearest the camera first. */
  private bodies(g: GameCtx, cam: THREE.Vector3, na: number, nv: number): void {
    const K = Math.min(this.p.lamps ? this.p.occluders : 0, this.occPick.length); if (!K) { this.u.drOccCount.value = 0; this.occCount = 0; return; }
    let n = 0; const A = this.occA, B = this.occB;
    for (let i = 0; i < na && n < 64; i++) {
      const a = this.actors[i]; if (a.hidden) continue; const r = a.h * 0.2, o = n * 4;
      A[o] = a.x; A[o + 1] = a.y + r; A[o + 2] = a.z; A[o + 3] = r; B[o] = a.x; B[o + 1] = a.y + a.h - r; B[o + 2] = a.z;
      this.occScore[n++] = 1 / (1 + Math.hypot(a.x - cam.x, a.z - cam.z) / Math.max(1, a.h));
    }
    for (let i = 0; i < nv && n < 64; i++) {
      const v = this.vehicles[i]; if (v.id < 0) continue; const half = v.kind === 3 ? CONFIG.heli.half : CONFIG.vehicles[v.kind === 2 ? 'moto' : v.kind === 1 ? 'car' : 'taxi'].half;
      const fx = -2 * (v.qx * v.qz + v.qw * v.qy), fy = 2 * (v.qw * v.qx - v.qy * v.qz), fz = 2 * (v.qx * v.qx + v.qy * v.qy) - 1;   // body forward, as collectDynamicLights
      const r = Math.max(half[0], half[1]) * 0.9, e = Math.max(0, half[2] - r), o = n * 4, y = v.y + 0.15;
      A[o] = v.x - fx * e; A[o + 1] = y - fy * e; A[o + 2] = v.z - fz * e; A[o + 3] = r; B[o] = v.x + fx * e; B[o + 1] = y + fy * e; B[o + 2] = v.z + fz * e;
      this.occScore[n++] = 1 / (1 + Math.hypot(v.x - cam.x, v.z - cam.z) / 3);
    }
    const k = topK(this.occScore, n, K, this.occPick); const UA = this.u.drOccA.value, UB = this.u.drOccB.value;
    for (let i = 0; i < k; i++) { const s = this.occPick[i] * 4, o = i * 4; for (let c = 0; c < 4; c++) { UA[o + c] = A[s + c]; UB[o + c] = B[s + c]; } }
    this.u.drOccCount.value = k; this.occCount = k;
  }

  dispose(): void {
    for (const s of this.spots) { this.scene.remove(s, s.target); s.shadow.map?.dispose(); s.dispose(); }
    this.spots.length = 0; this.byTile.clear(); this.cand.length = 0; this.masks.clear();
  }
}

const NONE: readonly StaticLight[] = [];
const NO_DESTROYED = new Set<number>();
const tkey = (ix: number, iz: number) => (ix + 4096) * 8192 + iz + 4096;
function isMe(this: GameCtx, p: { i: number }) { return p.i === this.you; }
function ownerHeight(actors: LightActor[], n: number, id: number): number { for (let i = 0; i < n; i++) if (actors[i].id === id) return actors[i].h; return CONFIG.player.refHeight; }
