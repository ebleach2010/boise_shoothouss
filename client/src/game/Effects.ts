/** Pooled visual effects: tracers, flashes, explosions, confetti, dust and falling rubble. Nothing here is networked. */
import * as THREE from 'three';
import { Building, World, mulberry32 } from '@dr/shared';
import { disposeTree } from './dispose';

interface Chunk { x: number; y: number; z: number; vx: number; vy: number; vz: number; rx: number; ry: number; rz: number; wx: number; wy: number; wz: number; sx: number; sy: number; sz: number; life: number; max: number; g: number; bounce: number }
interface Puff { s: THREE.Sprite; vx: number; vy: number; vz: number; life: number; max: number; size0: number; size1: number; op: number }
interface Tracer { m: THREE.Mesh; life: number }
interface Flash { l: THREE.PointLight; life: number; max: number; peak: number }

function softTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
}

export class Effects {
  private MAXC: number; private chunks: Chunk[] = []; private inst: THREE.InstancedMesh; private dummy = new THREE.Object3D(); private col = new THREE.Color();
  private puffs: Puff[] = []; private freeSprites: THREE.Sprite[] = []; private tex = softTexture();
  private tracers: Tracer[] = []; private tracerGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5);
  private flashes: Flash[] = [];
  constructor(private scene: THREE.Scene, private scale: number) {
    this.MAXC = Math.floor(700 * scale);
    this.inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), this.MAXC);
    this.inst.count = 0; this.inst.frustumCulled = false; this.inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.inst.setColorAt(0, this.col.set(1, 1, 1)); scene.add(this.inst);
    for (let i = 0; i < 2; i++) { const l = new THREE.PointLight(0xffc070, 0, 30, 1.8); scene.add(l); this.flashes.push({ l, life: 0, max: 1, peak: 0 }); }
  }
  private slot(i: number, c: Chunk, color: THREE.Color) { this.chunks[i] = c; this.inst.setColorAt(i, color); }
  private addChunk(c: Chunk, color: THREE.Color) { if (this.chunks.length >= this.MAXC) return; this.slot(this.chunks.length, c, color); if (this.inst.instanceColor) this.inst.instanceColor.needsUpdate = true; }
  private puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, color: number, op: number, additive = false) {
    if (this.puffs.length > 110 * this.scale) return;
    const s = this.freeSprites.pop() ?? new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, depthWrite: false, transparent: true }));
    s.material.color.setHex(color); s.material.blending = additive ? THREE.AdditiveBlending : THREE.NormalBlending; s.material.fog = !additive;
    s.position.set(x, y, z); s.scale.setScalar(s0); this.scene.add(s);
    this.puffs.push({ s, vx, vy, vz, life, max: life, size0: s0, size1: s1, op });
  }
  light(pos: THREE.Vector3, color: number, intensity: number, range: number, life: number) {
    const f = this.flashes.reduce((a, b) => (a.life < b.life ? a : b));
    f.l.position.copy(pos); f.l.color.setHex(color); f.l.distance = range; f.peak = intensity; f.life = f.max = life;
  }
  tracer(o: THREE.Vector3, e: THREE.Vector3, width: number, color = 0xffe9a8) {
    let t = this.tracers.find((x) => x.life <= 0);
    if (!t) { if (this.tracers.length > 30) return; t = { m: new THREE.Mesh(this.tracerGeo, new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })), life: 0 }; this.tracers.push(t); this.scene.add(t.m); }
    (t.m.material as THREE.MeshBasicMaterial).color.setHex(color);
    t.m.position.copy(o); t.m.lookAt(e); t.m.scale.set(width, width, o.distanceTo(e)); t.m.visible = true; t.life = 0.09;
  }
  muzzle(pos: THREE.Vector3, s: number) { this.puff(pos.x, pos.y, pos.z, 0, 0, 0, 0.07, 0.35 * s, 0.6 * s, 0xffd890, 1, true); this.light(pos, 0xffc070, 30 * s * s, 14 * s, 0.07); }
  spark(pos: THREE.Vector3, s: number, color = 0xffe0a0) { this.puff(pos.x, pos.y, pos.z, 0, 0.3 * s, 0, 0.18, 0.12 * s, 0.4 * s, color, 0.9, true); }
  explosion(pos: THREE.Vector3, r: number) {
    this.puff(pos.x, pos.y + r * 0.2, pos.z, 0, r * 0.3, 0, 0.35, r * 0.6, r * 2.4, 0xffb050, 1, true);
    this.puff(pos.x, pos.y + r * 0.2, pos.z, 0, r * 0.2, 0, 0.2, r * 0.3, r * 1.4, 0xffffff, 1, true);
    for (let i = 0; i < 7; i++) { const a = Math.random() * 6.28; this.puff(pos.x + Math.cos(a) * r * 0.3, pos.y + r * 0.2, pos.z + Math.sin(a) * r * 0.3, Math.cos(a) * r * 0.5, r * (0.3 + Math.random() * 0.5), Math.sin(a) * r * 0.5, 1.6 + Math.random(), r * 0.5, r * 1.6, 0x2a2826, 0.6); }
    for (let i = 0; i < 14 * this.scale; i++) { const a = Math.random() * 6.28, sp = r * (1 + Math.random() * 2), s = r * 0.04 * (0.5 + Math.random());
      this.addChunk({ x: pos.x, y: pos.y + 0.05, z: pos.z, vx: Math.cos(a) * sp, vy: r * (1 + Math.random() * 2.5), vz: Math.sin(a) * sp, rx: 0, ry: 0, rz: 0, wx: 9, wy: 7, wz: 5, sx: s, sy: s, sz: s, life: 1.6, max: 1.6, g: 9.8 * Math.max(1, r / 6), bounce: 0.3 }, this.col.setHex(0x3a3632)); }
    this.light(pos, 0xff9a40, 400 * r, r * 7, 0.4);
  }
  /** lighthearted elimination: the character pops into a shower of confetti in their colour */
  confetti(pos: THREE.Vector3, h: number, color: number) {
    const n = Math.floor(46 * this.scale); const base = new THREE.Color(color);
    for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, sp = h * (1 + Math.random() * 3), s = h * 0.07 * (0.6 + Math.random());
      const c = i % 3 === 0 ? this.col.setHSL(Math.random(), 0.9, 0.6) : this.col.copy(base).offsetHSL(0, 0, (Math.random() - 0.5) * 0.3);
      this.addChunk({ x: pos.x, y: h * (0.3 + Math.random() * 0.6), z: pos.z, vx: Math.cos(a) * sp, vy: h * (2 + Math.random() * 4), vz: Math.sin(a) * sp, rx: 0, ry: 0, rz: 0, wx: 12, wy: 9, wz: 7, sx: s, sy: s * 0.2, sz: s, life: 1.8, max: 1.8, g: 9.8 * Math.max(0.5, Math.sqrt(h)), bounce: 0.4 }, c); }
    this.puff(pos.x, h * 0.5, pos.z, 0, h, 0, 0.5, h * 0.6, h * 2.2, 0xffffff, 0.7, true);
  }
  growBurst(pos: THREE.Vector3, h: number, color: number) {
    for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.28; this.puff(pos.x + Math.cos(a) * h * 0.4, h * 0.1, pos.z + Math.sin(a) * h * 0.4, Math.cos(a) * h * 1.2, h * 0.5, Math.sin(a) * h * 1.2, 0.7, h * 0.3, h * 0.9, color, 0.7, true); }
  }
  dust(x: number, z: number, size: number) { this.puff(x, size * 0.3, z, (Math.random() - 0.5) * size * 0.4, size * 0.25, (Math.random() - 0.5) * size * 0.4, 0.9, size * 0.5, size * 1.6, 0x6a655c, 0.35); }
  /** Building collapse: facade slabs topple outward, chunks rain down, a big dust cloud rolls out. Seeded by the server event. */
  collapse(world: World, b: Building, seed: number) {
    const rng = mulberry32(seed); const size = Math.sqrt(b.area);
    const n = Math.min(Math.floor(140 * this.scale), 20 + Math.floor(b.area / 9));
    for (let e = 0; e < b.n; e++) { // falling facade sections
      const ed = world.edge(b, e); const parts = Math.max(1, Math.min(4, Math.floor(ed.len / 8)));
      for (let k = 0; k < parts; k++) { const t = (k + 0.5) / parts; const w = ed.len / parts * 0.5;
        this.addChunk({ x: ed.ax + ed.tx * ed.len * t, y: b.h * 0.5, z: ed.az + ed.tz * ed.len * t, vx: ed.nx * (2 + rng() * 4), vy: -rng() * 2, vz: ed.nz * (2 + rng() * 4), rx: 0, ry: Math.atan2(-ed.tz, ed.tx), rz: 0,
          wx: (rng() - 0.5) * 2.5, wy: 0, wz: (rng() - 0.5) * 2.5, sx: w * 2, sy: b.h * (0.5 + rng() * 0.4), sz: 0.4, life: 2.6, max: 2.6, g: 12, bounce: 0.05 }, this.col.setHSL(0.08, 0.08, 0.2 + rng() * 0.15)); }
    }
    for (let i = 0; i < n; i++) {
      const x = b.minX + rng() * (b.maxX - b.minX), z = b.minZ + rng() * (b.maxZ - b.minZ); const s = Math.max(0.3, size * 0.05 * (0.4 + rng() * 1.2)); const dx = x - b.cx, dz = z - b.cz, dl = Math.hypot(dx, dz) || 1;
      this.addChunk({ x, y: rng() * b.h, z, vx: (dx / dl) * (1 + rng() * 5), vy: rng() * 5, vz: (dz / dl) * (1 + rng() * 5), rx: rng() * 3, ry: rng() * 3, rz: rng() * 3, wx: (rng() - 0.5) * 8, wy: (rng() - 0.5) * 8, wz: (rng() - 0.5) * 8,
        sx: s, sy: s * (0.5 + rng()), sz: s * (0.5 + rng()), life: 3 + rng() * 1.5, max: 4.5, g: 14, bounce: 0.25 }, this.col.setHSL(0.07, 0.1, 0.16 + rng() * 0.22));
    }
    for (let i = 0; i < 12; i++) { const a = rng() * 6.28, d = rng() * size * 0.5; this.puff(b.cx + Math.cos(a) * d, Math.min(b.h, 4) * rng() + 1, b.cz + Math.sin(a) * d, Math.cos(a) * size * 0.35, 1 + b.h * 0.08 * rng(), Math.sin(a) * size * 0.35, 3 + rng() * 2, size * 0.5, size * 1.5 + b.h * 0.3, 0x7a746a, 0.55); }
  }
  /** The match is over: everything this made, the pooled sprites that are not in the scene right now included. */
  dispose() {
    for (const s of this.freeSprites) s.material.dispose();
    for (const p of this.puffs) this.scene.remove(p.s);
    for (const o of [this.inst, ...this.tracers.map((t) => t.m), ...this.flashes.map((f) => f.l), ...this.puffs.map((p) => p.s)]) { this.scene.remove(o); disposeTree(o); }
    this.tracerGeo.dispose(); this.tex.dispose(); this.freeSprites = []; this.puffs = []; this.tracers = []; this.chunks = [];
  }
  update(dt: number) {
    const cs = this.chunks; let n = cs.length;
    for (let i = 0; i < n; i++) {
      const c = cs[i]; c.life -= dt;
      if (c.life <= 0) { n--; if (i < n) { cs[i] = cs[n]; this.inst.getColorAt(n, this.col); this.inst.setColorAt(i, this.col); } cs.length = n; i--; continue; }
      c.vy -= c.g * dt; c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt; c.rx += c.wx * dt; c.ry += c.wy * dt; c.rz += c.wz * dt;
      const floor = Math.min(c.sx, c.sy, c.sz) * 0.5;
      if (c.y < floor) { c.y = floor; if (Math.abs(c.vy) > 1.5) { c.vy = -c.vy * c.bounce; c.vx *= 0.6; c.vz *= 0.6; c.wx *= 0.5; c.wz *= 0.5; } else { c.vy = 0; c.vx *= 0.8; c.vz *= 0.8; c.wx = c.wy = c.wz = 0; } }
      const k = Math.min(1, c.life / 0.5);
      this.dummy.position.set(c.x, c.y, c.z); this.dummy.rotation.set(c.rx, c.ry, c.rz); this.dummy.scale.set(c.sx * k, c.sy * k, c.sz * k); this.dummy.updateMatrix(); this.inst.setMatrixAt(i, this.dummy.matrix);
    }
    this.inst.count = n; this.inst.instanceMatrix.needsUpdate = true; if (this.inst.instanceColor) this.inst.instanceColor.needsUpdate = true;
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i]; p.life -= dt;
      if (p.life <= 0) { this.scene.remove(p.s); this.freeSprites.push(p.s); this.puffs.splice(i, 1); continue; }
      const t = 1 - p.life / p.max; p.s.position.x += p.vx * dt; p.s.position.y += p.vy * dt; p.s.position.z += p.vz * dt; p.vx *= 1 - dt; p.vz *= 1 - dt;
      p.s.scale.setScalar(p.size0 + (p.size1 - p.size0) * t); p.s.material.opacity = p.op * (1 - t) * Math.min(1, t * 12);
    }
    for (const t of this.tracers) if (t.life > 0) { t.life -= dt; (t.m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, t.life / 0.09); if (t.life <= 0) t.m.visible = false; }
    for (const f of this.flashes) { if (f.life > 0) { f.life -= dt; f.l.intensity = f.peak * Math.max(0, f.life / f.max); } else f.l.intensity = 0; }
  }
}

/** Visible light cone for flashlights and headlights - this is what gives your position away in the dark. */
export class Beam {
  mesh: THREE.Mesh; glow: THREE.Sprite;
  private static geo = new THREE.ConeGeometry(1, 1, 14, 1, true).translate(0, -0.5, 0).rotateX(-Math.PI / 2); // apex at origin, opening toward -Z
  private static tex: THREE.Texture | null = null;
  constructor(scene: THREE.Scene, color = 0xfff1c8) {
    this.mesh = new THREE.Mesh(Beam.geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    Beam.tex ??= softTexture();
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: Beam.tex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    this.mesh.visible = this.glow.visible = false; scene.add(this.mesh, this.glow);
  }
  /** Its own two materials (the cone geometry and the glow texture are shared by every beam). */
  dispose() { (this.mesh.material as THREE.Material).dispose(); this.glow.material.dispose(); }
  set(on: boolean, origin: THREE.Vector3, target: THREE.Vector3, length: number, radius: number, glowSize: number) {
    this.mesh.visible = this.glow.visible = on; if (!on) return;
    this.mesh.position.copy(origin); this.mesh.lookAt(target); this.mesh.scale.set(radius, radius, length);
    this.glow.position.copy(origin); this.glow.scale.setScalar(glowSize);
  }
}
