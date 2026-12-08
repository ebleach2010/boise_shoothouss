/**
 * Small pooled effects for the status and economy builds: cigarette smoke, exhale cloud, cough, blood drips and a
 * fading ground spot, bandage scraps, can spray, a coin-and-note burst, crate dust.
 * One PropFx owns three meshes and never allocates after construction:
 *   lit  - alpha-blended quads in a MeshStandardMaterial: blood, scraps, coins, notes, droplets. Only as bright as
 *          the light that falls on them (ground decals live at the front of the same buffer and draw first);
 *   soft - smoke, breath and dust. Lit the same way, but with normals tipped up (street light comes from above) and
 *          a small emissive floor (`selfLit`) standing in for light scattered through the cloud, so a smoker's
 *          exhale still reads on an unlit street. Set selfLit to 0 once real volumetric light exists;
 *   glow - additive sparkle quads (coin glints, fizz).
 * Quads are turned to the camera on the CPU in update(dt, camera); 3 draw calls and at most 2 triangles per live
 * particle whatever is going on. Sizes and speeds are given for a character `h` metres tall, so the same cough
 * works at six inches and at sixty metres. Emitters take plain numbers, not vectors. Seeded: fx.seed(n).
 */
import * as THREE from 'three';
import { GLOW, canvas2d, canvasTexture, mat, num, releaseTex, shareTex, track } from './kit';

const CELL = { puff: 0, drop: 1, coin: 2, note: 3, scrap: 4, splat: 5, glint: 6, streak: 7 } as const, GRID = 4;
const F_FLAT = 1, F_DRIP = 2, F_BOUNCE = 4, F_TUMBLE = 8, F_HOLD = 16;
function fxAtlas(): THREE.Texture | null {
  return shareTex('fx', () => {
    const cv = canvas2d(256, 256); if (!cv) return null; const { c, g } = cv, s = 64; const at = (i: number) => { g.setTransform(1, 0, 0, 1, (i % GRID) * s, Math.floor(i / GRID) * s); };
    at(0); let gr = g.createRadialGradient(32, 32, 0, 32, 32, 31); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, s, s);
    at(1); gr = g.createRadialGradient(32, 32, 0, 32, 32, 28); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.8, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, s, s);
    at(2); g.fillStyle = '#b8862a'; g.beginPath(); g.arc(32, 32, 28, 0, 7); g.fill(); g.fillStyle = '#f2c84a'; g.beginPath(); g.arc(32, 32, 23, 0, 7); g.fill(); g.strokeStyle = '#b8862a'; g.lineWidth = 3; g.beginPath(); g.arc(32, 32, 15, 0, 7); g.stroke(); g.fillStyle = '#b8862a'; g.fillRect(29, 20, 6, 24);
    at(3); g.fillStyle = '#2f6a3a'; g.fillRect(4, 16, 56, 32); g.fillStyle = '#a9cf96'; g.fillRect(8, 20, 48, 24); g.fillStyle = '#2f6a3a'; g.beginPath(); g.ellipse(32, 32, 9, 8, 0, 0, 7); g.fill();
    at(4); g.fillStyle = '#ece6d6'; g.beginPath(); g.moveTo(6, 24); g.lineTo(22, 20); g.lineTo(40, 25); g.lineTo(58, 21); g.lineTo(60, 40); g.lineTo(44, 44); g.lineTo(26, 39); g.lineTo(8, 43); g.closePath(); g.fill(); g.fillStyle = '#c9c2ae'; for (let x = 12; x < 58; x += 8) g.fillRect(x, 24, 2, 16);
    at(5); g.fillStyle = '#ffffff'; for (const [x, y, r] of [[32, 32, 17], [20, 26, 9], [44, 38, 10], [38, 20, 7], [24, 43, 8], [50, 27, 5], [13, 37, 4], [33, 52, 5], [52, 48, 3], [9, 22, 3]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
    at(6); g.fillStyle = '#fff0b8'; g.beginPath(); for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, r = i % 2 ? 5 : 30; g.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r); } g.closePath(); g.fill(); gr = g.createRadialGradient(32, 32, 0, 32, 32, 14); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, s, s);
    at(7); gr = g.createRadialGradient(32, 32, 0, 32, 32, 30); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.save(); g.translate(32, 32); g.scale(0.28, 1); g.translate(-32, -32); g.fillRect(-80, 0, 220, s); g.restore();
    g.setTransform(1, 0, 0, 1, 0, 0); return canvasTexture(c);
  });
}

/** One pool of quads in one mesh. Struct-of-arrays, fixed capacity, dead quads collapsed to a point. */
class Layer {
  mesh: THREE.Mesh; n: number; alive = 0;
  private pos: Float32Array; private col: Float32Array; private nrm: Float32Array; private uv: Float32Array; private geo: THREE.BufferGeometry;
  // per particle
  px: Float32Array; py: Float32Array; pz: Float32Array; vx: Float32Array; vy: Float32Array; vz: Float32Array; life: Float32Array; max: Float32Array; s0: Float32Array; s1: Float32Array;
  rot: Float32Array; spin: Float32Array; r: Float32Array; g: Float32Array; b: Float32Array; a: Float32Array; grav: Float32Array; drag: Float32Array; gy: Float32Array; asp: Float32Array; flags: Uint8Array;
  private cursor: number; private top = 0; private fresh = 0;
  constructor(n: number, public reserved: number, material: THREE.Material, name: string, private up = false) {
    this.n = n; this.cursor = reserved; const f = () => new Float32Array(n);
    this.px = f(); this.py = f(); this.pz = f(); this.vx = f(); this.vy = f(); this.vz = f(); this.life = f(); this.max = f(); this.s0 = f(); this.s1 = f(); this.rot = f(); this.spin = f(); this.r = f(); this.g = f(); this.b = f(); this.a = f(); this.grav = f(); this.drag = f(); this.gy = f(); this.asp = f(); this.flags = new Uint8Array(n);
    this.pos = new Float32Array(n * 12); this.col = new Float32Array(n * 16); this.nrm = new Float32Array(n * 12); this.uv = new Float32Array(n * 8); const idx = new Uint16Array(n * 6);
    for (let i = 0; i < n; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    const g = this.geo = track(new THREE.BufferGeometry(), 'geometries'); const dyn = (a: Float32Array, k: number) => { const at = new THREE.BufferAttribute(a, k); at.setUsage(THREE.DynamicDrawUsage); return at; };
    g.setAttribute('position', dyn(this.pos, 3)); g.setAttribute('color', dyn(this.col, 4)); g.setAttribute('normal', dyn(this.nrm, 3)); g.setAttribute('uv', dyn(this.uv, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(g, material); this.mesh.name = name; this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
  }
  /** Claim a slot: decals from the reserved front block, everything else from the rest. Returns -1 when full. */
  spawn(decal: boolean, cell: number): number {
    const lo = decal ? 0 : this.reserved, hi = decal ? this.reserved : this.n; if (hi <= lo) return -1; let i = decal ? lo : this.cursor;
    for (let k = 0; k < hi - lo; k++, i = i + 1 >= hi ? lo : i + 1) if (this.life[i] <= 0) { if (!decal) this.cursor = i + 1 >= hi ? lo : i + 1; const u = (cell % GRID) / GRID, v = 1 - Math.floor(cell / GRID) / GRID, d = 1 / GRID, o = i * 8, uv = this.uv; uv[o] = u; uv[o + 1] = v - d; uv[o + 2] = u + d; uv[o + 3] = v - d; uv[o + 4] = u + d; uv[o + 5] = v; uv[o + 6] = u; uv[o + 7] = v;
      this.geo.attributes.uv.needsUpdate = true; this.alive++; if (i >= this.top) this.top = i + 1; if (i >= this.fresh) this.fresh = i + 1; return i; }
    return -1;
  }
  clear() { this.life.fill(0); this.pos.fill(0); this.alive = 0; this.top = 0; this.geo.setDrawRange(0, 0); this.geo.attributes.position.needsUpdate = true; }
  /** Advance and rewrite the quads. rx..uz: camera right and up; fx..fz: direction toward the camera. `spot` is called for a drip that lands. */
  step(dt: number, rx: number, ry: number, rz: number, ux: number, uy: number, uz: number, fx: number, fy: number, fz: number, spot: (x: number, y: number, z: number, size: number) => void) {
    const { pos, col, nrm } = this, end = this.top; let top = 0; this.fresh = 0; // a drip landing in this very step spawns a decal: `fresh` keeps it inside the live range
    for (let i = 0; i < end; i++) {
      if (this.life[i] <= 0) continue; const o = i * 12, c = i * 16, fl = this.flags[i]; this.life[i] -= dt; let dead = this.life[i] <= 0;
      if (!dead && !(fl & F_FLAT)) {
        this.vy[i] -= this.grav[i] * dt; const k = Math.max(0, 1 - this.drag[i] * dt); this.vx[i] *= k; this.vy[i] *= k; this.vz[i] *= k; this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt; this.rot[i] += this.spin[i] * dt;
        if (this.py[i] < this.gy[i]) { if (fl & F_DRIP) { spot(this.px[i], this.gy[i], this.pz[i], this.s0[i] * 3.2); dead = true; } else if (fl & F_BOUNCE) { this.py[i] = this.gy[i]; this.vy[i] = Math.abs(this.vy[i]) * 0.38; this.vx[i] *= 0.55; this.vz[i] *= 0.55; this.spin[i] *= 0.5; if (this.vy[i] < this.grav[i] * 0.03) { this.vy[i] = 0; this.spin[i] = 0; this.grav[i] = 0; this.vx[i] = this.vz[i] = 0; } } }
      }
      if (dead) { this.life[i] = 0; this.alive--; pos.fill(0, o, o + 12); continue; }
      top = i + 1; const t = 1 - this.life[i] / this.max[i], e = 1 - (1 - t) * (1 - t), half = (this.s0[i] + (this.s1[i] - this.s0[i]) * e) * 0.5, hw = half * this.asp[i];
      const al = this.a[i] * Math.min(1, t * 14) * (fl & F_HOLD ? Math.min(1, (1 - t) / 0.3) : 1 - t * t), cs = Math.cos(this.rot[i]), sn = Math.sin(this.rot[i]);
      let ax: number, ay: number, az: number, bx: number, by: number, bz: number, nx = fx, ny = fy, nz = fz; if (this.up) { nx *= 0.35; ny = ny * 0.35 + 0.94; nz *= 0.35; }
      if (fl & F_FLAT) { ax = cs * hw; ay = 0; az = sn * hw; bx = sn * half; by = 0; bz = -cs * half; nx = 0; ny = 1; nz = 0; } // wound so the front face looks up: a back face would be lit from below, i.e. black
      else { const w = fl & F_TUMBLE ? hw * Math.abs(Math.cos(this.rot[i] * 2.3)) : hw; ax = (rx * cs + ux * sn) * w; ay = (ry * cs + uy * sn) * w; az = (rz * cs + uz * sn) * w; bx = (ux * cs - rx * sn) * half; by = (uy * cs - ry * sn) * half; bz = (uz * cs - rz * sn) * half; }
      const x = this.px[i], y = this.py[i], z = this.pz[i];
      pos[o] = x - ax - bx; pos[o + 1] = y - ay - by; pos[o + 2] = z - az - bz; pos[o + 3] = x + ax - bx; pos[o + 4] = y + ay - by; pos[o + 5] = z + az - bz; pos[o + 6] = x + ax + bx; pos[o + 7] = y + ay + by; pos[o + 8] = z + az + bz; pos[o + 9] = x - ax + bx; pos[o + 10] = y - ay + by; pos[o + 11] = z - az + bz;
      for (let k = 0; k < 4; k++) { col[c + k * 4] = this.r[i]; col[c + k * 4 + 1] = this.g[i]; col[c + k * 4 + 2] = this.b[i]; col[c + k * 4 + 3] = al; nrm[o + k * 3] = nx; nrm[o + k * 3 + 1] = ny; nrm[o + k * 3 + 2] = nz; }
    }
    this.top = top = Math.max(top, this.fresh); this.geo.setDrawRange(0, top * 6); this.geo.attributes.position.needsUpdate = true; this.geo.attributes.color.needsUpdate = true; this.geo.attributes.normal.needsUpdate = true;
  }
  dispose() { this.geo.dispose(); }
}

export interface PropFxOpts { max?: number; soft?: number; decals?: number; glow?: number; selfLit?: number; seed?: number }
export type PropFx = ReturnType<typeof makePropFx>;
/** The names accepted by PropFx.emit, in the order the contact sheet shows them. */
export const FX_KINDS = ['smoke', 'exhale', 'cough', 'bloodDrip', 'bloodSpot', 'bandageScrap', 'canSpray', 'cashBurst', 'crateDust'] as const;
export type FxKind = (typeof FX_KINDS)[number];

/**
 * Build the pooled effects. Add `group` to the scene once and call update(dt, camera) every frame.
 * `max` lit particles (default 128), `soft` smoke puffs (default 128), `decals` ground spots (default 32), `glow`
 * additive sparkles (default 48), `selfLit` the smoke's emissive floor (default 0.16, 0 = lit by scene lights only).
 */
export function makePropFx(opts?: PropFxOpts | null) {
  const o = opts ?? {};
  const nDecal = Math.round(num(o.decals, 32, 0, 512)), nLit = Math.round(num(o.max, 128, 8, 4096)), nSoft = Math.round(num(o.soft, 128, 8, 4096)), nGlow = Math.round(num(o.glow, 48, 4, 1024));
  const tex = fxAtlas(), tex2 = fxAtlas(), tex3 = fxAtlas(); // one reference per material
  const litMat = mat(new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, transparent: true, depthWrite: false, roughness: 1, metalness: 0, side: THREE.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  const glowMat = mat(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: tex2, emissiveIntensity: GLOW.strong, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: false }));
  const softMat = mat(new THREE.MeshStandardMaterial({ map: tex3, vertexColors: true, transparent: true, depthWrite: false, roughness: 1, metalness: 0, emissive: 0xdfe6f2, emissiveIntensity: num(o.selfLit, 0.16, 0, 5), side: THREE.DoubleSide, forceSinglePass: true }));
  const lit = new Layer(nDecal + nLit, nDecal, litMat, 'fx_lit'), soft = new Layer(nSoft, 0, softMat, 'fx_soft', true), glw = new Layer(nGlow, 0, glowMat, 'fx_glow'), group = new THREE.Group(); group.name = 'prop_fx'; group.add(lit.mesh, soft.mesh, glw.mesh);
  let seed = (num(o.seed, 1) | 0) || 1, dead = false; const cc = new THREE.Color(); let rx = 1, ry = 0, rz = 0, ux = 0, uy = 1, uz = 0, fx = 0, fy = 0, fz = 1;
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }, sr = () => rnd() * 2 - 1;
  /** one particle: layer, cell, flags, position, velocity, life, size from..to, colour, opacity, gravity, drag, ground height, spin, aspect */
  const put = (L: Layer, cell: number, fl: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, color: number, a: number, grav = 0, drag = 0, gy = -1e9, spin = 0, asp = 1) => {
    if (!Number.isFinite(x + y + z + vx + vy + vz + life + s0 + s1 + grav + gy) || life <= 0) return; // one NaN from a caller must not poison the shared buffer
    const i = L.spawn((fl & F_FLAT) !== 0, cell); if (i < 0) return; cc.setHex(color); L.px[i] = x; L.py[i] = y; L.pz[i] = z; L.vx[i] = vx; L.vy[i] = vy; L.vz[i] = vz; L.life[i] = L.max[i] = life; L.s0[i] = s0; L.s1[i] = s1;
    L.rot[i] = rnd() * 6.283; L.spin[i] = spin; L.r[i] = cc.r; L.g[i] = cc.g; L.b[i] = cc.b; L.a[i] = a; L.grav[i] = grav; L.drag[i] = drag; L.gy[i] = gy; L.asp[i] = asp; L.flags[i] = fl;
  };
  const grav = (h: number) => 9.8 * Math.max(h / 1.7, 0.35 * Math.sqrt(h / 1.7)); // gravity scaled with the emitter, so a burst arcs the same on screen at any size (a little snappier when tiny)
  const spot = (x: number, y: number, z: number, size: number, life = 14) => put(lit, CELL.splat, F_FLAT | F_HOLD, x, y + 0.004 + size * 0.004, z, 0, 0, 0, life, size * 0.55, size, 0xa01018, 0.92);
  const api = {
    group, materials: [litMat, softMat, glowMat] as THREE.Material[], anchors: {} as Record<string, THREE.Object3D>, tris: (nDecal + nLit + nSoft + nGlow) * 2, draws: 3,
    get alive() { return lit.alive + soft.alive + glw.alive; },
    seed(n: number) { seed = (n | 0) || 1; }, clear() { lit.clear(); soft.clear(); glw.clear(); },
    /** Thin wisp off a lit cigarette. Call a few times a second at the ember. */
    smoke(x: number, y: number, z: number, h: number) { for (let i = 0; i < 2; i++) put(soft, CELL.puff, 0, x + sr() * 0.004 * h, y, z + sr() * 0.004 * h, sr() * 0.03 * h, (0.16 + rnd() * 0.08) * h, sr() * 0.03 * h, 1.5 + rnd() * 0.6, 0.02 * h, 0.12 * h, 0xc8ced8, 0.42, -0.03 * h, 0.5, -1e9, sr() * 0.8); },
    /** Exhaled cloud: leaves the mouth along (dx,dy,dz), slows, swells and hangs. */
    exhale(x: number, y: number, z: number, dx: number, dy: number, dz: number, h: number) { for (let i = 0; i < 9; i++) { const sp = (0.5 + rnd() * 0.6) * h; put(soft, CELL.puff, 0, x, y, z, dx * sp + sr() * 0.1 * h, dy * sp + sr() * 0.08 * h + 0.05 * h, dz * sp + sr() * 0.1 * h, 1.4 + rnd() * 0.9, 0.04 * h, (0.2 + rnd() * 0.16) * h, 0xd0d6e0, 0.4, -0.04 * h, 1.9, -1e9, sr() * 0.6); } },
    /** Cough: a sharp, short, whiter burst with a few flecks of spit. */
    cough(x: number, y: number, z: number, dx: number, dy: number, dz: number, h: number) {
      for (let i = 0; i < 6; i++) { const sp = (1.1 + rnd() * 0.9) * h; put(soft, CELL.puff, 0, x, y, z, dx * sp + sr() * 0.22 * h, dy * sp + sr() * 0.18 * h, dz * sp + sr() * 0.22 * h, 0.4 + rnd() * 0.25, 0.05 * h, (0.16 + rnd() * 0.1) * h, 0xe4e8ee, 0.55, 0, 4.5, -1e9, sr()); }
      for (let i = 0; i < 5; i++) { const sp = (1.6 + rnd()) * h; put(lit, CELL.drop, 0, x, y, z, dx * sp + sr() * 0.4 * h, dy * sp + rnd() * 0.5 * h, dz * sp + sr() * 0.4 * h, 0.45, 0.016 * h, 0.01 * h, 0xdfe8f0, 0.8, grav(h), 1); }
    },
    /** Drops falling from a wound at (x,y,z); each leaves a ground spot where it lands on `ground`. */
    bloodDrip(x: number, y: number, z: number, h: number, ground = 0) { for (let i = 0; i < 3; i++) put(lit, CELL.drop, F_DRIP, x + sr() * 0.03 * h, y + sr() * 0.02 * h, z + sr() * 0.03 * h, sr() * 0.12 * h, rnd() * 0.15 * h, sr() * 0.12 * h, 3, (0.03 + rnd() * 0.014) * h, 0.026 * h, 0xb00e18, 0.95, grav(h), 0.2, ground); },
    /** Ground blood decal that soaks in and fades. `size` in metres across; `life` in seconds. */
    bloodSpot(x: number, y: number, z: number, size: number, life = 14) { spot(x, y, z, size, life); },
    /** Torn bandage scraps fluttering down after the wrap. */
    bandageScrap(x: number, y: number, z: number, h: number, ground = 0) { for (let i = 0; i < 4; i++) put(lit, CELL.scrap, F_TUMBLE | F_BOUNCE, x + sr() * 0.05 * h, y + sr() * 0.04 * h, z + sr() * 0.05 * h, sr() * 0.35 * h, (0.25 + rnd() * 0.35) * h, sr() * 0.35 * h, 1.5 + rnd() * 0.5, (0.09 + rnd() * 0.04) * h, 0.09 * h, 0xf2ecdc, 1, grav(h) * 0.32, 1.6, ground + 0.01 * h, sr() * 5); },
    /** Spray when a can is cracked open: a cone of droplets along (dx,dy,dz), a breath of mist, a few bright flecks. */
    canSpray(x: number, y: number, z: number, dx: number, dy: number, dz: number, h: number) {
      for (let i = 0; i < 12; i++) { const sp = (0.9 + rnd() * 1.1) * h; put(lit, CELL.streak, 0, x, y, z, dx * sp + sr() * 0.45 * h, dy * sp + sr() * 0.45 * h, dz * sp + sr() * 0.45 * h, 0.3 + rnd() * 0.2, 0.04 * h, 0.018 * h, 0xdff6ff, 0.9, grav(h) * 0.8, 1.2); }
      for (let i = 0; i < 3; i++) put(soft, CELL.puff, 0, x, y, z, dx * 0.4 * h + sr() * 0.1 * h, dy * 0.4 * h + 0.1 * h, dz * 0.4 * h + sr() * 0.1 * h, 0.5, 0.04 * h, 0.2 * h, 0xdff6ff, 0.34, 0, 3);
      for (let i = 0; i < 4; i++) put(glw, CELL.glint, 0, x + sr() * 0.03 * h, y + rnd() * 0.05 * h, z + sr() * 0.03 * h, dx * 0.7 * h + sr() * 0.4 * h, dy * 0.7 * h + rnd() * 0.4 * h, dz * 0.7 * h + sr() * 0.4 * h, 0.25 + rnd() * 0.15, 0.03 * h, 0.01 * h, 0xffffff, 0.8, grav(h) * 0.5, 1);
    },
    /** Cash pickup: coins and notes jump up and scatter, with a few glints. `n` scales the count (1 = small bundle, 3 = a brick). */
    cashBurst(x: number, y: number, z: number, h: number, n = 1, ground = 0) {
      const k = Math.max(1, Math.min(4, Math.round(num(n, 1))));
      for (let i = 0; i < 5 + k * 3; i++) { const a = rnd() * 6.283, sp = (0.5 + rnd() * 0.9) * h; put(lit, CELL.coin, F_TUMBLE | F_BOUNCE, x, y, z, Math.cos(a) * sp, (1.5 + rnd() * 1.3) * h, Math.sin(a) * sp, 1.1 + rnd() * 0.3, 0.05 * h, 0.05 * h, 0xffffff, 1, grav(h) * 1.5, 0.3, ground + 0.025 * h, sr() * 9); }
      for (let i = 0; i < 3 + k * 2; i++) { const a = rnd() * 6.283, sp = (0.3 + rnd() * 0.7) * h; put(lit, CELL.note, F_TUMBLE | F_BOUNCE, x, y, z, Math.cos(a) * sp, (1.2 + rnd() * 1.1) * h, Math.sin(a) * sp, 1.5 + rnd() * 0.5, 0.11 * h, 0.11 * h, 0xffffff, 1, grav(h) * 0.7, 1.4, ground + 0.03 * h, sr() * 6); }
      for (let i = 0; i < 4 + k; i++) put(glw, CELL.glint, 0, x + sr() * 0.12 * h, y + rnd() * 0.25 * h, z + sr() * 0.12 * h, sr() * 0.3 * h, (0.4 + rnd() * 0.8) * h, sr() * 0.3 * h, 0.35 + rnd() * 0.35, 0.02 * h, 0.1 * h, 0xffffff, 0.9, 0, 1.5, -1e9, sr() * 3);
    },
    /** Crate lid pops: a ring of dust rolls out along the ground and a little rises. `h` is the opener's height. */
    crateDust(x: number, y: number, z: number, h: number) {
      for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283 + sr() * 0.2, sp = (0.7 + rnd() * 0.5) * h; put(soft, CELL.puff, 0, x + Math.cos(a) * 0.1 * h, y + 0.03 * h, z + Math.sin(a) * 0.1 * h, Math.cos(a) * sp, (0.05 + rnd() * 0.12) * h, Math.sin(a) * sp, 0.8 + rnd() * 0.4, 0.07 * h, (0.26 + rnd() * 0.14) * h, 0xa39a8a, 0.4, 0, 2.6, -1e9, sr() * 0.5); }
      for (let i = 0; i < 4; i++) put(soft, CELL.puff, 0, x + sr() * 0.1 * h, y + 0.15 * h, z + sr() * 0.1 * h, sr() * 0.1 * h, (0.4 + rnd() * 0.3) * h, sr() * 0.1 * h, 0.9, 0.08 * h, 0.3 * h, 0xb0a898, 0.3, 0, 2);
    },
    /** Emit by name (the viewer and tools use this); gameplay code should call the named methods. */
    emit(kind: FxKind, x: number, y: number, z: number, h: number, dx = 0, dy = 0, dz = 1) {
      switch (kind) { case 'smoke': api.smoke(x, y, z, h); break; case 'exhale': api.exhale(x, y, z, dx, dy, dz, h); break; case 'cough': api.cough(x, y, z, dx, dy, dz, h); break; case 'bloodDrip': api.bloodDrip(x, y, z, h); break;
        case 'bloodSpot': api.bloodSpot(x, 0, z, 0.25 * h); break; case 'bandageScrap': api.bandageScrap(x, y, z, h); break; case 'canSpray': api.canSpray(x, y, z, dx, dy, dz, h); break; case 'cashBurst': api.cashBurst(x, y, z, h, 2); break; case 'crateDust': api.crateDust(x, 0, z, h); break; }
    },
    /** Advance everything by dt seconds. Pass the camera so the quads can face it; without one the last orientation is kept. */
    update(dt: number, camera?: THREE.Camera) {
      if (camera) { const e = camera.matrixWorld.elements; rx = e[0]; ry = e[1]; rz = e[2]; ux = e[4]; uy = e[5]; uz = e[6]; fx = e[8]; fy = e[9]; fz = e[10]; }
      const d = Math.min(Math.max(num(dt, 0), 0), 0.1); lit.step(d, rx, ry, rz, ux, uy, uz, fx, fy, fz, spot); soft.step(d, rx, ry, rz, ux, uy, uz, fx, fy, fz, spot); glw.step(d, rx, ry, rz, ux, uy, uz, fx, fy, fz, spot);
    },
    dispose() { if (dead) return; dead = true; group.removeFromParent(); lit.dispose(); soft.dispose(); glw.dispose(); litMat.dispose(); softMat.dispose(); glowMat.dispose(); releaseTex(tex); releaseTex(tex2); releaseTex(tex3); },
  };
  return api;
}
