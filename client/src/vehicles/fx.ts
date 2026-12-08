/**
 * What crashes and rough driving leave in the world, drawn by the vehicles system (Build 3): sparks where metal meets
 * metal, smoke from a damaged engine, fire on a wreck, black skid marks on the road. Purely visual: nothing here is
 * read by the simulation, and every piece comes from a server event or from a vehicle's replicated state.
 *
 * Cost: two draw calls for every particle alive (one additive Points for sparks and fire, one blended Points for
 * smoke) and one for every skid mark kept. Pools are fixed at construction (VEH_QUALITY); when one is full the oldest
 * entry is reused. Nothing in the per-frame paths allocates.
 */
import * as THREE from 'three';

const VERT = `
attribute vec4 tint; attribute float size;
varying vec4 vTint;
void main() {
  vTint = tint; vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * 900.0 / max(0.05, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = `
varying vec4 vTint;
void main() {
  vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0; if (r > 1.0) discard;
  gl_FragColor = vec4(vTint.rgb, vTint.a * (1.0 - r));
}`;

/** One pool of point particles: position, velocity, age, colour ramp and size per particle. */
class Pool {
  readonly points: THREE.Points; private geo = new THREE.BufferGeometry(); private mat: THREE.ShaderMaterial;
  private pos: Float32Array; private tint: Float32Array; private size: Float32Array;
  private vel: Float32Array; private age: Float32Array; private life: Float32Array; private kind: Uint8Array; private s0: Float32Array;
  private next = 0; private live = 0;
  constructor(readonly n: number, additive: boolean, name: string) {
    this.pos = new Float32Array(n * 3); this.tint = new Float32Array(n * 4); this.size = new Float32Array(n); this.vel = new Float32Array(n * 3);
    this.age = new Float32Array(n).fill(1); this.life = new Float32Array(n).fill(1); this.kind = new Uint8Array(n); this.s0 = new Float32Array(n);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('tint', new THREE.BufferAttribute(this.tint, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    this.mat.name = name;
    this.points = new THREE.Points(this.geo, this.mat); this.points.frustumCulled = false; this.points.name = name; this.points.renderOrder = additive ? 12 : 11; this.points.visible = false;
  }
  /** kind 0 spark (white -> orange, falls), 1 smoke (grey, grows, rises), 2 fire (yellow -> red, rises), 3 dark smoke */
  emit(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number) {
    if (this.n === 0) return;
    const i = this.next; this.next = (i + 1) % this.n;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z; this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.age[i] = 0; this.life[i] = life; this.kind[i] = kind; this.s0[i] = size; this.live = this.n;
  }
  update(dt: number) {
    if (this.live === 0) { this.points.visible = false; return; }
    let alive = 0;
    for (let i = 0; i < this.n; i++) {
      const a = this.age[i] + dt / this.life[i]; this.age[i] = a; const o = i * 3, c = i * 4;
      if (a >= 1) { this.tint[c + 3] = 0; this.size[i] = 0; continue; }
      alive++; const k = this.kind[i];
      if (k === 0) { this.vel[o + 1] -= 9.8 * dt; this.vel[o] *= 1 - dt * 1.5; this.vel[o + 2] *= 1 - dt * 1.5; }
      else { const drag = 1 - dt * 1.2; this.vel[o] *= drag; this.vel[o + 2] *= drag; }
      this.pos[o] += this.vel[o] * dt; this.pos[o + 1] = Math.max(0.02, this.pos[o + 1] + this.vel[o + 1] * dt); this.pos[o + 2] += this.vel[o + 2] * dt;
      const f = 1 - a;
      if (k === 0) { this.tint[c] = 1; this.tint[c + 1] = 0.55 + 0.45 * f; this.tint[c + 2] = 0.2 + 0.6 * f * f; this.tint[c + 3] = f; this.size[i] = this.s0[i]; }
      else if (k === 2) { this.tint[c] = 1; this.tint[c + 1] = 0.35 + 0.5 * f; this.tint[c + 2] = 0.08; this.tint[c + 3] = f * 0.9; this.size[i] = this.s0[i] * (0.6 + 0.6 * f); }
      else { const g = k === 3 ? 0.07 : 0.42; this.tint[c] = g; this.tint[c + 1] = g; this.tint[c + 2] = g * 1.05; this.tint[c + 3] = (k === 3 ? 0.55 : 0.4) * f * Math.min(1, a * 6); this.size[i] = this.s0[i] * (0.5 + 1.6 * a); }
    }
    this.live = alive; this.points.visible = alive > 0;
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true; (this.geo.attributes.tint as THREE.BufferAttribute).needsUpdate = true; (this.geo.attributes.size as THREE.BufferAttribute).needsUpdate = true;
  }
  count() { return this.live; }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.points.removeFromParent(); }
}

/** Black rubber on the road: a ring of quads, one per piece of a skidding wheel's path. */
class Skids {
  readonly mesh: THREE.Mesh; private geo = new THREE.BufferGeometry(); private mat: THREE.MeshBasicMaterial; private pos: Float32Array; private next = 0; private used = 0;
  constructor(readonly n: number) {
    this.pos = new Float32Array(Math.max(1, n) * 6 * 3);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)); this.geo.setDrawRange(0, 0);
    this.mat = new THREE.MeshBasicMaterial({ color: 0x050505, transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mat.name = 'vehicle-skid';
    this.mesh = new THREE.Mesh(this.geo, this.mat); this.mesh.frustumCulled = false; this.mesh.name = 'skid-marks'; this.mesh.renderOrder = 2;
  }
  /** A piece of mark from (ax, ay, az) to (bx, by, bz), `w` wide, lying on the road. */
  add(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number) {
    if (this.n === 0) return;
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz); if (l < 1e-4) return;
    const px = (-dz / l) * w * 0.5, pz = (dx / l) * w * 0.5, y0 = ay + 0.012, y1 = by + 0.012, o = this.next * 18, p = this.pos;
    p[o] = ax - px; p[o + 1] = y0; p[o + 2] = az - pz; p[o + 3] = ax + px; p[o + 4] = y0; p[o + 5] = az + pz; p[o + 6] = bx + px; p[o + 7] = y1; p[o + 8] = bz + pz;
    p[o + 9] = ax - px; p[o + 10] = y0; p[o + 11] = az - pz; p[o + 12] = bx + px; p[o + 13] = y1; p[o + 14] = bz + pz; p[o + 15] = bx - px; p[o + 16] = y1; p[o + 17] = bz - pz;
    this.next = (this.next + 1) % this.n; this.used = Math.min(this.n, this.used + 1);
    this.geo.setDrawRange(0, this.used * 6); (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
  count() { return this.used; }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.mesh.removeFromParent(); }
}

export class VehicleFx {
  readonly group = new THREE.Group();
  private hot: Pool; private smoke: Pool; private skids: Skids;
  constructor(particles: number, skids: number) {
    this.hot = new Pool(particles, true, 'vehicle-sparks'); this.smoke = new Pool(particles, false, 'vehicle-smoke'); this.skids = new Skids(skids);
    this.group.name = 'vehicle-fx'; this.group.add(this.skids.mesh, this.smoke.points, this.hot.points);
  }
  /** A burst of `n` sparks at a point, thrown out at about `speed` m/s. */
  sparks(x: number, y: number, z: number, n: number, speed: number, life: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, u = Math.random(), s = speed * (0.35 + 0.65 * Math.random());
      this.hot.emit(0, x, y, z, Math.cos(a) * s * (1 - u * 0.5), s * (0.25 + u), Math.sin(a) * s * (1 - u * 0.5), life * (0.5 + Math.random()), 0.035 + Math.random() * 0.03);
    }
  }
  /** One puff of smoke (dark: a wreck's) rising at `rise` m/s. */
  puff(x: number, y: number, z: number, dark: boolean, life: number, rise: number) {
    this.smoke.emit(dark ? 3 : 1, x + (Math.random() - 0.5) * 0.3, y, z + (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.4, rise * (0.7 + Math.random() * 0.6), (Math.random() - 0.5) * 0.4, life * (0.7 + Math.random() * 0.6), dark ? 0.9 : 0.55);
  }
  /** One tongue of flame. */
  flame(x: number, y: number, z: number, life: number, rise: number) {
    this.hot.emit(2, x + (Math.random() - 0.5) * 0.9, y, z + (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 0.5, rise * (0.6 + Math.random() * 0.8), (Math.random() - 0.5) * 0.5, life * (0.6 + Math.random() * 0.8), 0.35 + Math.random() * 0.25);
  }
  skid(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number) { this.skids.add(ax, ay, az, bx, by, bz, w); }
  update(dt: number) { this.hot.update(dt); this.smoke.update(dt); }
  /** Live particles and skid pieces (debug overlay, tests). */
  stats() { return { sparks: this.hot.count(), smoke: this.smoke.count(), skids: this.skids.count() }; }
  dispose() { this.hot.dispose(); this.smoke.dispose(); this.skids.dispose(); this.group.removeFromParent(); }
}
