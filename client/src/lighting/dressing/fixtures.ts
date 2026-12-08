/**
 * The bodies of the model's lights: posts, brackets, canopies, pendants, their glowing heads, the signs and the damp
 * patches near the lamps. All instanced, in a fixed set of pools, so the cost in draw calls does not grow with the
 * number of lamps (about 11,000 on Boise):
 *   near the player   one InstancedMesh per shape (kit posts, stand-in posts, bracket arms, shades, canopies,
 *                     pendants, heads, puddles, one tube + one plate per sign word), refilled from the 40 m tiles of the
 *                     light field around the player when the player has moved far enough or the world changed;
 *   far away          every street and door lamp head is one point of a single THREE.Points (one draw call), hidden
 *                     where the near pools draw it, so a giant sees the whole city's lamps.
 * Planning (which post, which way an arm reaches, which wall a bracket is on) is done tile by tile under a time budget,
 * nearest tiles first; a tile not planned yet shows its lamp heads only.
 * A building's lamps, canopies and sign go with it when it is destroyed, exactly when the model stops counting them.
 */
import * as THREE from 'three';
import { CONFIG, type StaticLight } from '@dr/shared';
import { QUALITY } from '../../config/settings';
import type { LightingApi } from '../api';
import { DRESS, reachFor, type Reach } from './presets';
import { FX_ARM, FX_BRACKET, FX_CANOPY, FX_POST, LitFacts, isShopfront, RoadIndex, SIGN_WORDS, planFixture, puddleFor, signFor, type Fixture, type SignSpot } from './plan';
import { bracketArm, canopy, headMaterial, neonShape, pendant, puck, shade, type LampShape } from './geometry';

const TILE = CONFIG.light.field.tile;
/** Head glow (scene-linear radiance) per fixture kind: over the bloom threshold, as the bloom convention asks of a lamp. */
const GLOW = { street: 4.2, door: 3.2, front: 3.0, room: 2.4, venue: 3.0, point: 3.2 };
/** Canopy cloth colours (linear), picked per building. */
const CLOTH = [0x4a1414, 0x153225, 0x161f38, 0x222224, 0x5a3a12, 0x3b1530];

/** One InstancedMesh refilled in place: begin(), push()..., end(). Writes matrices straight into the array (no allocation). */
class Pool {
  readonly im: THREE.InstancedMesh; n = 0; private m: Float32Array; private c: Float32Array | null;
  constructor(parent: THREE.Object3D, name: string, geo: THREE.BufferGeometry, mat: THREE.Material, readonly max: number, color = false) {
    // made with one instance and given a zeroed buffer of `max`: three fills a new pool with identity matrices one by one, which costs milliseconds for nothing
    this.im = new THREE.InstancedMesh(geo, mat, 1); this.im.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(max * 16), 16); this.im.name = 'dressing:' + name; this.im.count = 0; this.im.frustumCulled = false; this.im.visible = false;
    this.im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.m = this.im.instanceMatrix.array as Float32Array;
    if (color) { this.im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3); this.im.instanceColor.setUsage(THREE.DynamicDrawUsage); this.c = this.im.instanceColor.array as Float32Array; } else this.c = null;
    parent.add(this.im);
  }
  begin() { this.n = 0; }
  /** Translation, turn about y, scale; colour if the pool has one. False when full. */
  push(x: number, y: number, z: number, ry: number, sx: number, sy: number, sz: number, r = 1, g = 1, b = 1): boolean {
    if (this.n >= this.max) return false; const o = this.n * 16, a = this.m, c = Math.cos(ry), s = Math.sin(ry);
    a[o] = c * sx; a[o + 1] = 0; a[o + 2] = -s * sx; a[o + 3] = 0; a[o + 4] = 0; a[o + 5] = sy; a[o + 6] = 0; a[o + 7] = 0;
    a[o + 8] = s * sz; a[o + 9] = 0; a[o + 10] = c * sz; a[o + 11] = 0; a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
    if (this.c) { const k = this.n * 3; this.c[k] = r; this.c[k + 1] = g; this.c[k + 2] = b; }
    this.n++; return true;
  }
  end() {
    this.im.count = this.n; this.im.visible = this.n > 0;
    if (this.n) { this.im.instanceMatrix.clearUpdateRanges(); this.im.instanceMatrix.addUpdateRange(0, this.n * 16); this.im.instanceMatrix.needsUpdate = true;
      if (this.im.instanceColor) { this.im.instanceColor.clearUpdateRanges(); this.im.instanceColor.addUpdateRange(0, this.n * 3); this.im.instanceColor.needsUpdate = true; } }
  }
  get tris() { const g = this.im.geometry; return this.n * (g.index ? g.index.count : g.getAttribute('position').count) / 3; }
  dispose() { this.im.removeFromParent(); this.im.dispose(); }
}

interface SignWord { tube: Pool; body: Pool }
export interface FixtureStats { planned: number; tiles: number; instances: number; draws: number; tris: number; signs: number; points: number; full: string[]; assembleMs: number; planMs: number; assemblies: number; peak: { plan: number; word: number; asm: number } }

export class Fixtures {
  readonly group = new THREE.Group();
  private metalMat: THREE.MeshStandardMaterial; private puddleMat: THREE.MeshStandardMaterial; private head: ReturnType<typeof headMaterial>; private tubeMat: THREE.MeshBasicMaterial;
  private geos: THREE.BufferGeometry[] = [];
  private arm: LampShape; private post: LampShape;
  private pools: Pool[] = [];
  private armD: Pool; private postD: Pool; private armS: Pool; private postS: Pool; private bracket: Pool; private shades: Pool; private canopies: Pool; private pendants: Pool; private heads: Pool; private puddles: Pool;
  private words = new Map<string, SignWord>(); private wordQueue: string[] = [];
  // per light: the plan (kind 0 = not planned yet)
  private kind: Uint8Array; private f: Float32Array;   // bx, bz, ux, uz, len, ry
  private pud: Float32Array; private hasPud: Uint8Array;   // x, z, rx, rz, ry
  private planned = new Set<number>(); private signs = new Map<number, SignSpot | null>();
  private spiral: Int16Array; private cursor = 0; private tileX = 1e9; private tileZ = 1e9;
  // far heads
  private points: THREE.Points; private pointsMat: THREE.ShaderMaterial; private pointsPos: Float32Array; private pointId: Int32Array;
  // assembly state
  private ax = 1e9; private az = 1e9; private ah = -1; private aq = ''; private aDestroyed = -1; private dirty = true; private sinceAssembly = 0;
  private reach: Reach = { detail: 0, posts: 0, doors: 0, puddles: 0, street: 0, rooms: 0 };
  private fx: Fixture = { kind: 0, bx: 0, bz: 0, ux: 0, uz: 0, len: 0, ry: 0, edge: -1 };
  private job = { on: false, px: 0, pz: 0, ix: 0, iz: 0, side: 0, t: 0, far2: 0, detail2: 0, posts2: 0, doors2: 0, pud2: 0, puddles: false, signs: 0, ms: 0 };
  private rooms: number[] = []; private roomD: number[] = []; private signPick: SignSpot[] = []; private signD: number[] = [];
  readonly stats: FixtureStats = { planned: 0, tiles: 0, instances: 0, draws: 0, tris: 0, signs: 0, points: 0, full: [], assembleMs: 0, planMs: 0, assemblies: 0, peak: { plan: 0, word: 0, asm: 0 } };

  constructor(private api: LightingApi, private roads: RoadIndex, private facts: LitFacts, arm: LampShape, post: LampShape) {
    const lights = api.lights, n = lights.length; this.group.name = 'dressing-fixtures';
    this.kind = new Uint8Array(n); this.f = new Float32Array(n * 6); this.pud = new Float32Array(n * 5); this.hasPud = new Uint8Array(n);
    this.metalMat = api.lit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.55, name: 'dressing-metal' }), 'prop');
    this.puddleMat = api.lit(new THREE.MeshStandardMaterial({ color: 0x07080a, roughness: 0.07, metalness: 0, name: 'dressing-puddle', polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }), 'prop');
    this.head = headMaterial(); this.tubeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true, name: 'dressing-neon' });
    this.arm = arm; this.post = post;
    const g = (x: THREE.BufferGeometry) => { this.geos.push(x); return x; };
    const P = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, max: number, color = false) => { const p = new Pool(this.group, name, g(geo), mat, max, color); this.pools.push(p); return p; };
    this.armD = P('post-arm', this.arm.metal, this.metalMat, 1200); this.postD = P('post-lantern', this.post.metal, this.metalMat, 1200);
    this.armS = P('post-arm-lod', this.arm.simple, this.metalMat, 2600); this.postS = P('post-lantern-lod', this.post.simple, this.metalMat, 2600);
    this.bracket = P('bracket', bracketArm(), this.metalMat, 1600); this.shades = P('shade', shade(), this.metalMat, 1600);
    this.canopies = P('canopy', canopy(), this.metalMat, 2400, true); this.pendants = P('pendant', pendant(), this.metalMat, 600);
    this.heads = P('head', puck(), this.head, 6000, true);
    const disc = new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2); disc.deleteAttribute('uv'); { const pos = disc.getAttribute('position'); for (let i = 1; i < pos.count; i++) { const k = 0.82 + 0.18 * Math.sin(i * 2.3) * Math.cos(i * 0.9); pos.setX(i, pos.getX(i) * k); pos.setZ(i, pos.getZ(i) * k); } }
    this.puddles = P('puddle', disc, this.puddleMat, 1200);
    for (const p of [this.armD, this.postD, this.armS, this.postS, this.bracket, this.shades, this.canopies, this.pendants, this.puddles]) api.litObject(p.im, 'prop');
    for (const p of this.pools) p.im.castShadow = false;
    this.heads.im.receiveShadow = false;
    // tile offsets nearest first, out to 45 tiles (1800 m)
    this.spiral = spiral();
    // far heads: every street and door lamp, one point each
    let np = 0; for (const l of lights) if (l.kind !== 'interior') np++;
    this.pointsPos = new Float32Array(np * 3); this.pointId = new Int32Array(np); const col = new Float32Array(np * 3), kind = new Float32Array(np); let i = 0;
    for (const l of lights) {
      if (l.kind === 'interior') continue; const m = Math.max(l.cr, l.cg, l.cb, 1e-6), k = GLOW.point / m;
      const j = i * 3; this.pointsPos[j] = l.x; this.pointsPos[j + 1] = l.y; this.pointsPos[j + 2] = l.z; col[j] = l.cr * k; col[j + 1] = l.cg * k; col[j + 2] = l.cb * k; kind[i] = l.kind === 'street' ? 0 : 1; this.pointId[i] = l.id; i++;
    }
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(this.pointsPos, 3)); pg.setAttribute('color', new THREE.BufferAttribute(col, 3)); pg.setAttribute('kind', new THREE.BufferAttribute(kind, 1));
    pg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6); this.geos.push(pg);
    this.pointsMat = new THREE.ShaderMaterial({
      name: 'dressing-far-heads', uniforms: { uNear: { value: new THREE.Vector4() }, uSize: { value: 2.5 }, uFog: { value: 0 } },
      vertexShader: /* glsl */`
        attribute vec3 color; attribute float kind; uniform vec4 uNear; uniform float uSize; uniform float uFog; varying vec3 vC;
        void main() {
          float d = distance( position.xz, uNear.xy ); vec4 mv = modelViewMatrix * vec4( position, 1.0 );
          float fd = uFog * -mv.z; vC = color * exp( - fd * fd );
          gl_Position = projectionMatrix * mv; gl_PointSize = uSize;
          if ( d < ( kind < 0.5 ? uNear.z : uNear.w ) || position.y < -1000.0 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );   // drawn by the near pools, or gone with its building
        }`,
      fragmentShader: /* glsl */`
        varying vec3 vC; void main() { gl_FragColor = vec4( vC, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(pg, this.pointsMat); this.points.name = 'dressing:far-heads'; this.points.frustumCulled = false; this.group.add(this.points);
    api.scene.add(this.group);
  }

  /** A stand-in for the sign tubes (made per word, later in the match) with their program key: instanced, with instance colours. For api.warm; the caller disposes it. */
  neonWarmer(): THREE.InstancedMesh {
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    const im = new THREE.InstancedMesh(geo, this.tubeMat, 1); im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3), 3); im.castShadow = false; return im;
  }

  /** Plan tiles around (x, z), nearest first, until `ms` have passed. Returns how many tiles were planned. */
  plan(x: number, z: number, maxTiles: number, ms: number): number {
    const t0 = performance.now(), ix = Math.floor(x / TILE), iz = Math.floor(z / TILE), api = this.api, world = api.g.world!;
    if (ix !== this.tileX || iz !== this.tileZ) { this.tileX = ix; this.tileZ = iz; this.cursor = 0; }
    let done = 0; const n = Math.min(this.spiral.length / 2, maxTiles);
    while (this.cursor < n) {
      const tx = ix + this.spiral[this.cursor * 2], tz = iz + this.spiral[this.cursor * 2 + 1], key = (tx + 512) * 1024 + tz + 512; this.cursor++;
      if (this.planned.has(key)) continue; this.planned.add(key); done++;
      for (const l of api.lightsInTile(tx, tz)) this.planOne(l, world);
      if (performance.now() - t0 > ms) break;
    }
    if (done) { this.dirty = true; this.stats.tiles = this.planned.size; }
    const dt = performance.now() - t0; this.stats.planMs += (dt - this.stats.planMs) * 0.1; this.stats.peak.plan = Math.max(this.stats.peak.plan * 0.995, dt);
    return done;
  }
  private planOne(l: StaticLight, world: NonNullable<LightingApi['g']['world']>) {
    const p = planFixture(l, world, this.roads, this.facts, this.arm.reach, this.fx), o = l.id * 6, f = this.f;
    this.kind[l.id] = p.kind; f[o] = p.bx; f[o + 1] = p.bz; f[o + 2] = p.ux; f[o + 3] = p.uz; f[o + 4] = p.len; f[o + 5] = p.ry; this.stats.planned++;
    const pd = puddleFor(l, this.roads, this.api.g.init?.ws ?? 0);
    if (pd) { this.hasPud[l.id] = 1; this.pud.set([pd.x, pd.z, pd.rx, pd.rz, pd.ry], l.id * 5); }
    if (l.kind === 'door' && l.bid >= 0 && p.kind === FX_CANOPY && !this.signs.has(l.bid)) {
      const b = world.buildings[l.bid]; const it = world.getInterior(b); const d0 = it.doors[0];
      // the sign goes over the building's first door, once its door lamp (the pool right outside it) is planned
      if (d0 && !isShopfront(l) && Math.hypot(l.x - d0.x, l.z - d0.z) <= CONFIG.light.door.out + 0.01) this.signs.set(l.bid, signFor(b, l, world, this.facts, this.api.g.init?.ws ?? 0));
    }
  }

  /** Every frame. Refills the near pools when needed (moved, grew, quality, destruction, new tiles planned). */
  update(dt: number) {
    const api = this.api, g = api.g, me = g.me, world = g.world; if (!world) return;
    const h = Math.max(0.05, me.h), preset = DRESS[g.quality], R = reachFor(h, preset, this.reach);
    // far points: hide where the near pools draw; fog like the scene's
    const fog = g.scene.fog as THREE.FogExp2 | null, u = this.pointsMat.uniforms;
    (u.uNear.value as THREE.Vector4).set(me.x, me.z, R.posts, R.doors); u.uFog.value = fog?.density ?? 0;
    u.uSize.value = Math.max(1.5, 2.2 * g.renderer.getPixelRatio());
    const cam = g.camera; this.head.userData.pix.value = 2.2 * 2 * Math.tan((cam.fov * Math.PI) / 360) / Math.max(1, g.renderer.domElement.height) * g.renderer.getPixelRatio();
    // plan a little
    const maxTiles = Math.ceil(Math.max(R.posts, R.doors, R.puddles) / TILE + 1.5) ** 2 * 3.2;
    this.plan(me.x, me.z, Math.min(this.spiral.length / 2, maxTiles), 1.0);
    // build one sign word per frame if one is waiting
    const w = this.wordQueue.shift(); if (w && !this.words.has(w)) { const t = performance.now(); this.makeWord(w); this.stats.peak.word = Math.max(this.stats.peak.word * 0.995, performance.now() - t); }
    this.sinceAssembly += dt;
    const moved = Math.hypot(me.x - this.ax, me.z - this.az), step = Math.max(3, Math.min(60, R.detail * 0.12));
    const hBand = Math.round(Math.log2(h) * 4);
    if (!this.job.on && (moved > step || hBand !== this.ah || this.aq !== g.quality || this.aDestroyed !== g.destroyed.size || (this.dirty && this.sinceAssembly > 0.12))) this.assemble(me.x, me.z, h, R);
    this.assembleStep(1.5);
  }

  /** Starts a refill of the near pools. The pools keep drawing their last contents (the GPU copy is only replaced in finish()), so the
   *  refill can run over several frames, `ms` at a time, with no frame showing a half-filled pool. */
  private assemble(px: number, pz: number, h: number, R: Reach) {
    const t0 = performance.now(), api = this.api, g = api.g, world = g.world!, destroyed = g.destroyed, preset = DRESS[g.quality], J = this.job;
    if (this.aDestroyed !== destroyed.size) this.hideFarHeads(destroyed);
    this.ax = px; this.az = pz; this.ah = Math.round(Math.log2(h) * 4); this.aq = g.quality; this.aDestroyed = destroyed.size; this.dirty = false; this.sinceAssembly = 0;
    for (const p of this.pools) p.begin(); for (const s of this.words.values()) { s.tube.begin(); s.body.begin(); }
    // the rooms the player can be in: CityRenderer builds the nearest QUALITY.interiors enterable buildings within 55 m when under 12 m tall
    this.rooms.length = 0; this.roomD.length = 0;
    if (R.rooms > 0) {
      const want = QUALITY[g.quality].interiors, r = Math.ceil(R.rooms / TILE) + 1, ix = Math.floor(px / TILE), iz = Math.floor(pz / TILE);
      for (let x = ix - r; x <= ix + r; x++) for (let z = iz - r; z <= iz + r; z++) for (const l of api.lightsInTile(x, z)) {
        if (l.kind !== 'interior' || destroyed.has(l.bid) || this.rooms.includes(l.bid)) continue; const b = world.buildings[l.bid];
        const d = Math.max(0, Math.hypot(b.cx - px, b.cz - pz) - Math.sqrt(b.area) * 0.6); if (d >= R.rooms) continue;
        let k = this.rooms.length; this.rooms.push(l.bid); this.roomD.push(d);
        while (k > 0 && this.roomD[k - 1] > d) { this.rooms[k] = this.rooms[k - 1]; this.roomD[k] = this.roomD[k - 1]; this.rooms[k - 1] = l.bid; this.roomD[k - 1] = d; k--; }
      }
      this.rooms.length = Math.min(this.rooms.length, want);
    }
    this.signPick.length = 0; this.signD.length = 0;
    const far = Math.max(R.posts, R.doors, R.puddles, R.rooms), r = Math.ceil(far / TILE) + 1;
    J.on = true; J.px = px; J.pz = pz; J.ix = Math.floor(px / TILE) - r; J.iz = Math.floor(pz / TILE) - r; J.side = 2 * r + 1; J.t = 0; J.far2 = far * far;
    J.detail2 = R.detail * R.detail; J.posts2 = R.posts * R.posts; J.doors2 = R.doors * R.doors; J.pud2 = R.puddles * R.puddles; J.puddles = preset.puddles; J.signs = preset.signs; J.ms = 0;
    J.ms += performance.now() - t0;
  }
  /** Fills tiles of the running refill for up to `ms`; finishes it when the last tile is done. */
  private assembleStep(ms: number) {
    const J = this.job; if (!J.on) return; const t0 = performance.now(), api = this.api, destroyed = this.api.g.destroyed, f = this.f, A = this.arm, Pm = this.post, n = J.side * J.side;
    const px = J.px, pz = J.pz, detail2 = J.detail2, posts2 = J.posts2, doors2 = J.doors2, pud2 = J.pud2, ws = J.puddles;
    while (J.t < n) {
      const x = J.ix + Math.floor(J.t / J.side), z = J.iz + (J.t % J.side); J.t++;
      const cx = Math.max(x * TILE, Math.min(px, (x + 1) * TILE)), cz = Math.max(z * TILE, Math.min(pz, (z + 1) * TILE)), td = (cx - px) ** 2 + (cz - pz) ** 2;
      if (td > J.far2) continue;
      for (const l of api.lightsInTile(x, z)) {
        if (l.bid >= 0 && destroyed.has(l.bid)) continue;
        const d2 = (l.x - px) ** 2 + (l.z - pz) ** 2, k = this.kind[l.id], o = l.id * 6, m = Math.max(l.cr, l.cg, l.cb, 1e-6);
        if (l.kind === 'street') {
          if (d2 > posts2) continue;
          const gl = GLOW.street / m;
          if (k === FX_ARM) { (d2 < detail2 ? this.armD : this.armS).push(f[o], 0, f[o + 1], f[o + 5], 1, 1, 1); this.heads.push(l.x, l.y, l.z, f[o + 5], A.headSize.x * 1.05, Math.max(0.05, A.headSize.y * 1.4), A.headSize.z * 1.05, l.cr * gl, l.cg * gl, l.cb * gl); }
          else if (k === FX_POST) { (d2 < detail2 ? this.postD : this.postS).push(f[o], 0, f[o + 1], f[o + 5], 1, 1, 1); this.heads.push(l.x, l.y, l.z, f[o + 5], 0.24, Math.min(0.34, Pm.headSize.y * 0.95), 0.24, l.cr * gl, l.cg * gl, l.cb * gl); }
          else this.heads.push(l.x, l.y, l.z, 0, 0.3, 0.3, 0.3, l.cr * gl, l.cg * gl, l.cb * gl);   // not planned yet: the head alone
          if (ws && this.hasPud[l.id] && d2 < pud2) { const q = l.id * 5, P = this.pud; this.puddles.push(P[q], 0.004, P[q + 1], P[q + 4], P[q + 3], 1, P[q + 2]); }
        } else if (l.kind === 'door') {
          if (d2 > doors2) continue;
          if (k === FX_CANOPY) {
            const gl = GLOW.front / m, c = CLOTH[(Math.imul(l.bid, 2246822519) >>> 0) % CLOTH.length]; const cr = ((c >> 16) & 255) / 255, cg = ((c >> 8) & 255) / 255, cb = (c & 255) / 255;
            this.canopies.push(f[o], l.y + 0.18, f[o + 1], f[o + 5], CONFIG.light.door.every + 0.02, 0.16, f[o + 4] + 0.3, cr, cg, cb);
            this.heads.push(l.x, l.y, l.z, 0, 0.16, 0.03, 0.16, l.cr * gl, l.cg * gl, l.cb * gl);
            const s = this.signs.get(l.bid); if (s && s.light === l.id && J.signs > 0) this.considerSign(s, d2, J.signs);
          } else if (k === FX_BRACKET) {
            const gl = GLOW.door / m; this.bracket.push(f[o], l.y, f[o + 1], f[o + 5], 1, 1, Math.max(0.05, f[o + 4])); this.shades.push(l.x, l.y, l.z, f[o + 5], 1, 1, 1);
            this.heads.push(l.x, l.y, l.z, 0, 0.3, 0.02, 0.3, l.cr * gl, l.cg * gl, l.cb * gl);
          } else { const gl = GLOW.door / m; this.heads.push(l.x, l.y, l.z, 0, 0.22, 0.22, 0.22, l.cr * gl, l.cg * gl, l.cb * gl); }
        } else if (l.kind === 'interior') {
          if (!this.rooms.includes(l.bid)) continue;
          const gl = GLOW.room / m; this.pendants.push(l.x, l.y, l.z, 0, 1, 1, 1); this.heads.push(l.x, l.y, l.z, 0, 0.5, 0.025, 0.5, l.cr * gl, l.cg * gl, l.cb * gl);
        } else if (d2 < doors2) { const gl = GLOW.venue / m; this.heads.push(l.x, l.y, l.z, 0, 0.3, 0.3, 0.3, l.cr * gl, l.cg * gl, l.cb * gl); }
      }
      if (performance.now() - t0 > ms) break;
    }
    if (J.t >= n) this.assembleFinish();
    const dt = performance.now() - t0; J.ms += dt; this.stats.peak.asm = Math.max(this.stats.peak.asm * 0.995, dt);
    if (!J.on) this.stats.assembleMs = J.ms;
  }
  private assembleFinish() {
    this.job.on = false;
    // signs: the nearest few
    for (const s of this.signPick) {
      let word = this.words.get(s.word); if (!word) { if (!this.wordQueue.includes(s.word)) this.wordQueue.push(s.word); this.dirty = true; continue; }
      const c = SIGN_WORDS[s.word] ?? 0xffffff, k = 2.6; C.setHex(c);
      word.body.push(s.x, s.y, s.z, s.ry, 1, 1, 1); word.tube.push(s.x, s.y, s.z, s.ry, 1, 1, 1, C.r * k, C.g * k, C.b * k);
    }
    let inst = 0, draws = 0, tris = 0; const full: string[] = [];
    for (const p of this.pools) { p.end(); inst += p.n; if (p.n) { draws++; tris += p.tris; } if (p.n >= p.max) full.push(p.im.name); }
    for (const s of this.words.values()) for (const p of [s.tube, s.body]) { p.end(); inst += p.n; if (p.n) { draws++; tris += p.tris; } }
    const st = this.stats; st.instances = inst; st.draws = draws + 1; st.tris = tris; st.signs = this.signPick.length; st.full = full; st.points = this.pointId.length; st.assemblies++;
  }
  private considerSign(s: SignSpot, d2: number, max: number) {
    const P = this.signPick, D = this.signD; if (P.length >= max && d2 >= D[P.length - 1]) return;
    let k = P.length < max ? P.length : max - 1; P[k] = s; D[k] = d2;
    while (k > 0 && D[k - 1] > d2) { P[k] = P[k - 1]; D[k] = D[k - 1]; P[k - 1] = s; D[k - 1] = d2; k--; }
  }
  private makeWord(word: string) {
    const sh = neonShape(word); this.geos.push(sh.tube, sh.body);
    const tube = new Pool(this.group, 'neon:' + word, sh.tube, this.tubeMat, 64, true), body = new Pool(this.group, 'sign:' + word, sh.body, this.metalMat, 64);
    this.api.litObject(body.im, 'prop'); tube.im.castShadow = body.im.castShadow = false; this.words.set(word, { tube, body }); this.dirty = true;
  }
  /** A destroyed building's far lamp heads go with it. */
  private hideFarHeads(destroyed: Set<number>) {
    const lights = this.api.lights, pos = this.pointsPos; let any = false;
    for (let i = 0; i < this.pointId.length; i++) { const l = lights[this.pointId[i]]; if (l.bid >= 0 && destroyed.has(l.bid) && pos[i * 3 + 1] > -1000) { pos[i * 3 + 1] = -1e5; any = true; } }
    if (any) (this.points.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose() {
    for (const p of this.pools) p.dispose(); for (const s of this.words.values()) { s.tube.dispose(); s.body.dispose(); } this.words.clear();
    this.points.removeFromParent(); this.group.removeFromParent();
    for (const g of this.geos) g.dispose(); this.geos.length = 0;
    this.metalMat.dispose(); this.puddleMat.dispose(); this.head.dispose(); this.tubeMat.dispose(); this.pointsMat.dispose();
  }
}
const C = new THREE.Color();
/** Tile offsets out to 45 tiles (1800 m), nearest first: made once per page. */
let SPIRAL: Int16Array | null = null;
export function spiral(): Int16Array {
  if (SPIRAL) return SPIRAL; const offs: number[][] = []; const R = 45; for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) if (x * x + z * z <= R * R) offs.push([x, z, x * x + z * z]);
  offs.sort((a, b) => a[2] - b[2]); const s = new Int16Array(offs.length * 2); offs.forEach((o, i) => { s[i * 2] = o[0]; s[i * 2 + 1] = o[1]; }); return (SPIRAL = s);
}
