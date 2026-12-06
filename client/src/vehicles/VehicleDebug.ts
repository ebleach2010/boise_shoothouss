/**
 * Physics overlay for vehicles: every line of every vehicle in ONE LineSegments (one draw call, drawn over everything).
 * It reads plain number arrays, so the chassis / helicopter code can fill a Float32Array it already owns and nothing
 * here knows about their types. Nothing is allocated after construction; hiding it (`visible = false`) costs nothing.
 *
 *   const dbg = new VehicleDebug(); scene.add(dbg.object);
 *   each frame:  dbg.begin(); for (const v of vehicles) dbg.add(v.telemetry); dbg.end();      (or dbg.update(one))
 *
 * WHAT IS DRAWN (all positions and vectors in WORLD space):
 *   suspension ray   hardpoint -> contact point; cyan on the ground, grey in the air
 *   compression bar  beside the hardpoint, along the chassis' up axis: dim = full travel, bright = how much is used
 *                    (green -> red towards the bump stop)
 *   contact point    white cross
 *   slip vector      magenta arrow from the contact point, slipScale metres per m/s
 *   load             orange arrow up from the contact point, loadScale metres per newton
 *   centre of mass   yellow cross; velocity = green arrow from it, velocityScale metres per m/s
 *   collision box    blue edges
 *   helicopter       red thrust arrow from the hub (thrustScale metres per g); cyan rotor disc circle with its normal
 */
import * as THREE from 'three';
import type { VehicleView } from './view';

/** Numbers per wheel in VehicleTelemetry.wheels: hardpoint x y z, contact x y z, compression 0..1, contact 0 / 1, slip x y z (m/s), load (N). */
export const WHEEL_STRIDE = 12;
export interface VehicleTelemetry {
  /** Centre of mass, [x, y, z]. */
  com: ArrayLike<number>;
  /** The chassis' up axis (unit); defaults to world up. Used for the compression bars and load arrows. */
  up?: ArrayLike<number>;
  /** m/s. */
  velocity?: ArrayLike<number>;
  /** WHEEL_STRIDE numbers per wheel. */
  wheels?: ArrayLike<number>;
  /** Collision box: centre x y z, half extents x y z, orientation quaternion x y z w. */
  box?: ArrayLike<number>;
  /** Helicopter: hub x y z, thrust vector x y z in g (length 1 = holds its own weight), rotor disc normal x y z, rotor radius. */
  heli?: ArrayLike<number>;
}

const RING = 28;
export class VehicleDebug {
  readonly object: THREE.LineSegments; readonly material: THREE.LineBasicMaterial;
  velocityScale = 0.15; slipScale = 0.25; loadScale = 1 / 8000; thrustScale = 2;
  private pos: Float32Array; private col: Float32Array; private n = 0; private max: number; private geo: THREE.BufferGeometry;
  constructor(maxSegments = 512) {
    this.max = maxSegments * 2; this.pos = new Float32Array(this.max * 3); this.col = new Float32Array(this.max * 3);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)); this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    this.material = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false, transparent: true, toneMapped: false, fog: false });
    this.object = new THREE.LineSegments(this.geo, this.material); this.object.name = 'vehicle-debug'; this.object.frustumCulled = false; this.object.renderOrder = 999;
  }
  get visible() { return this.object.visible; }
  set visible(v: boolean) { this.object.visible = v; }
  /** Number of line segments in the last finished frame. */
  get segments() { return this.geo.drawRange.count / 2; }

  /** One vehicle (or none): the same as begin / add / end. */
  update(t: VehicleTelemetry | null | undefined) { this.begin(); if (t) this.add(t); this.end(); }
  begin() { this.n = 0; }
  end() { this.geo.setDrawRange(0, this.n); if (this.n) { (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true; (this.geo.attributes.color as THREE.BufferAttribute).needsUpdate = true; } }
  add(t: VehicleTelemetry) {
    if (!this.object.visible || !t || !t.com) return;
    const u = t.up, ux = u ? f(u[0]) : 0, uy = u ? f(u[1], 1) : 1, uz = u ? f(u[2]) : 0, cx = f(t.com[0]), cy = f(t.com[1]), cz = f(t.com[2]);
    if (t.box && t.box.length >= 10) this.box(t.box);
    const w = t.wheels;
    if (w) for (let o = 0; o + WHEEL_STRIDE <= w.length; o += WHEEL_STRIDE) {
      const hx = f(w[o]), hy = f(w[o + 1]), hz = f(w[o + 2]), px = f(w[o + 3]), py = f(w[o + 4]), pz = f(w[o + 5]), c = Math.min(1, Math.max(0, f(w[o + 6]))), on = w[o + 7] > 0.5;
      if (on) this.seg(hx, hy, hz, px, py, pz, 0.2, 0.9, 1); else this.seg(hx, hy, hz, px, py, pz, 0.45, 0.45, 0.5);
      // the bar stands 0.12 m outboard of the hardpoint (away from the centre of mass, across the up axis)
      let ox = hx - cx, oy = hy - cy, oz = hz - cz; const d = ox * ux + oy * uy + oz * uz; ox -= ux * d; oy -= uy * d; oz -= uz * d; const ol = Math.hypot(ox, oy, oz) || 1, k = 0.12 / ol;
      const bx = hx + ox * k, by = hy + oy * k, bz = hz + oz * k, L = 0.4;
      this.seg(bx, by, bz, bx + ux * L, by + uy * L, bz + uz * L, 0.25, 0.28, 0.3);
      this.seg(bx + ox * k * 0.25, by + oy * k * 0.25, bz + oz * k * 0.25, bx + ox * k * 0.25 + ux * L * c, by + oy * k * 0.25 + uy * L * c, bz + oz * k * 0.25 + uz * L * c, 0.2 + 0.8 * c, 1 - 0.75 * c * c, 0.15);
      if (on) {
        this.cross(px, py, pz, 0.07, 1, 1, 1);
        const sx = f(w[o + 8]) * this.slipScale, sy = f(w[o + 9]) * this.slipScale, sz = f(w[o + 10]) * this.slipScale;
        if (sx * sx + sy * sy + sz * sz > 1e-6) this.arrow(px, py + 0.02, pz, px + sx, py + 0.02 + sy, pz + sz, 1, 0.25, 0.9);
        const n = Math.max(0, f(w[o + 11])) * this.loadScale; if (n > 1e-3) this.arrow(px, py, pz, px + ux * n, py + uy * n, pz + uz * n, 1, 0.6, 0.1);
      }
    }
    this.cross(cx, cy, cz, 0.16, 1, 0.9, 0.1);
    const v = t.velocity; if (v) { const s = this.velocityScale, vx = f(v[0]) * s, vy = f(v[1]) * s, vz = f(v[2]) * s; if (vx * vx + vy * vy + vz * vz > 1e-6) this.arrow(cx, cy, cz, cx + vx, cy + vy, cz + vz, 0.25, 1, 0.3); }
    const h = t.heli;
    if (h && h.length >= 10) {
      const x = f(h[0]), y = f(h[1]), z = f(h[2]), s = this.thrustScale, R = Math.max(0, f(h[9]));
      let nx = f(h[6]), ny = f(h[7], 1), nz = f(h[8]); const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      this.arrow(x, y, z, x + f(h[3]) * s, y + f(h[4]) * s, z + f(h[5]) * s, 1, 0.2, 0.15);
      this.seg(x, y, z, x + nx * 0.8, y + ny * 0.8, z + nz * 0.8, 0.2, 0.9, 1);
      // disc: a ring of RING chords in the plane across the normal, plus two spokes so its tilt reads from the side
      let ax = ny * 0 - nz * 1, ay = nz * 0 - nx * 0, az = nx * 1 - ny * 0; // n x (0, 1, 0) ... degenerate when the disc is level, so:
      if (ax * ax + ay * ay + az * az < 1e-6) { ax = 1; ay = 0; az = 0; } const al = Math.hypot(ax, ay, az); ax /= al; ay /= al; az /= al;
      const bx = ny * az - nz * ay, by = nz * ax - nx * az, bz = nx * ay - ny * ax;
      let qx = x + ax * R, qy = y + ay * R, qz = z + az * R;
      for (let i = 1; i <= RING; i++) { const a = (i / RING) * Math.PI * 2, c = Math.cos(a) * R, sn = Math.sin(a) * R, rx = x + ax * c + bx * sn, ry = y + ay * c + by * sn, rz = z + az * c + bz * sn; this.seg(qx, qy, qz, rx, ry, rz, 0.2, 0.9, 1); qx = rx; qy = ry; qz = rz; }
      this.seg(x - ax * R, y - ay * R, z - az * R, x + ax * R, y + ay * R, z + az * R, 0.1, 0.45, 0.5); this.seg(x - bx * R, y - by * R, z - bz * R, x + bx * R, y + by * R, z + bz * R, 0.1, 0.45, 0.5);
    }
  }
  dispose() { this.geo.dispose(); this.material.dispose(); this.object.removeFromParent(); }

  private seg(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, g: number, b: number) {
    if (this.n + 2 > this.max) return; const p = this.pos, c = this.col; let i = this.n * 3;
    p[i] = ax; p[i + 1] = ay; p[i + 2] = az; c[i] = r; c[i + 1] = g; c[i + 2] = b; i += 3;
    p[i] = bx; p[i + 1] = by; p[i + 2] = bz; c[i] = r; c[i + 1] = g; c[i + 2] = b; this.n += 2;
  }
  private cross(x: number, y: number, z: number, s: number, r: number, g: number, b: number) {
    this.seg(x - s, y, z, x + s, y, z, r, g, b); this.seg(x, y - s, z, x, y + s, z, r, g, b); this.seg(x, y, z - s, x, y, z + s, r, g, b);
  }
  private arrow(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, g: number, b: number) {
    this.seg(ax, ay, az, bx, by, bz, r, g, b);
    let dx = bx - ax, dy = by - ay, dz = bz - az; const L = Math.hypot(dx, dy, dz); if (L < 1e-4) return; dx /= L; dy /= L; dz /= L;
    // a side vector: d x up, or d x right when the arrow itself points up
    let sx = -dz, sy = 0, sz = dx; if (sx * sx + sz * sz < 1e-4) { sx = 0; sy = -dz; sz = dy; } const sl = Math.hypot(sx, sy, sz) || 1, hd = Math.min(0.22, Math.max(0.05, L * 0.25)), w = hd * 0.45 / sl;
    this.seg(bx, by, bz, bx - dx * hd + sx * w, by - dy * hd + sy * w, bz - dz * hd + sz * w, r, g, b); this.seg(bx, by, bz, bx - dx * hd - sx * w, by - dy * hd - sy * w, bz - dz * hd - sz * w, r, g, b);
  }
  private box(a: ArrayLike<number>) {
    const cx = f(a[0]), cy = f(a[1]), cz = f(a[2]), hx = f(a[3]), hy = f(a[4]), hz = f(a[5]); let x = f(a[6]), y = f(a[7]), z = f(a[8]), w = f(a[9], 1); const l = Math.hypot(x, y, z, w) || 1; x /= l; y /= l; z /= l; w /= l;
    // rotation matrix columns scaled by the half extents
    const Xx = (1 - 2 * (y * y + z * z)) * hx, Xy = 2 * (x * y + w * z) * hx, Xz = 2 * (x * z - w * y) * hx, Yx = 2 * (x * y - w * z) * hy, Yy = (1 - 2 * (x * x + z * z)) * hy, Yz = 2 * (y * z + w * x) * hy, Zx = 2 * (x * z + w * y) * hz, Zy = 2 * (y * z - w * x) * hz, Zz = (1 - 2 * (x * x + y * y)) * hz;
    for (let i = 0; i < 4; i++) { // i picks the signs of the two axes that stay fixed along each edge
      const s = i & 1 ? 1 : -1, t = i & 2 ? 1 : -1;
      this.seg(cx - Xx + s * Yx + t * Zx, cy - Xy + s * Yy + t * Zy, cz - Xz + s * Yz + t * Zz, cx + Xx + s * Yx + t * Zx, cy + Xy + s * Yy + t * Zy, cz + Xz + s * Yz + t * Zz, 0.3, 0.45, 1);
      this.seg(cx + s * Xx - Yx + t * Zx, cy + s * Xy - Yy + t * Zy, cz + s * Xz - Yz + t * Zz, cx + s * Xx + Yx + t * Zx, cy + s * Xy + Yy + t * Zy, cz + s * Xz + Yz + t * Zz, 0.3, 0.45, 1);
      this.seg(cx + s * Xx + t * Yx - Zx, cy + s * Xy + t * Yy - Zy, cz + s * Xz + t * Yz - Zz, cx + s * Xx + t * Yx + Zx, cy + s * Xy + t * Yy + Zy, cz + s * Xz + t * Yz + Zz, 0.3, 0.45, 1);
    }
  }
}
const f = (v: number, d = 0) => (Number.isFinite(v) ? v : d);

/**
 * Stand-in telemetry read back from a view's own pose, so the overlay can be looked at before the chassis exists
 * (the viewer page and the contact sheet use it). Hardpoints, contact points, compression, the box and the centre of
 * mass are the view's real geometry; slip, load, velocity and thrust are whatever `o` says, or plausible fakes.
 * Allocates: not for the game loop. There the physics fills the arrays itself.
 */
export function telemetryFromView(view: VehicleView, o: { velocity?: number[]; slip?: number; load?: number; thrust?: number } = {}): VehicleTelemetry {
  const d = view.dims, g = view.group; g.updateWorldMatrix(true, true); const m = g.matrixWorld, e = m.elements, p = new THREE.Vector3(), q = new THREE.Quaternion();
  const up = new THREE.Vector3(e[4], e[5], e[6]).normalize(), right = new THREE.Vector3(e[0], e[1], e[2]).normalize();
  const com = p.set(d.com[0], d.com[1], d.com[2]).applyMatrix4(m).toArray();
  g.getWorldQuaternion(q); const bc = p.set(0, d.body.y, 0).applyMatrix4(m);
  const t: VehicleTelemetry = { com, up: up.toArray(), velocity: o.velocity ?? [0, 0, 0], box: [bc.x, bc.y, bc.z, d.body.half[0], d.body.half[1], d.body.half[2], q.x, q.y, q.z, q.w] };
  const names = Object.keys(view.anchors).filter((k) => k.startsWith('contact_')); const w: number[] = [];
  d.wheels.forEach((wd, i) => {
    const st = view.wheels[i]; p.set(wd.x, d.suspension.hardpointY, wd.z).applyMatrix4(m); w.push(p.x, p.y, p.z);
    const a = view.anchors[names[i]]; if (a) a.getWorldPosition(p); else p.set(wd.x, 0, wd.z).applyMatrix4(m); w.push(p.x, p.y, p.z);
    const slip = (o.slip ?? st.slip) * 4 * (wd.z > 0 ? 1.3 : 0.6); w.push(st.compression, st.contact ? 1 : 0, right.x * slip, right.y * slip, right.z * slip - slip * 0.3, o.load ?? 2500 + 6000 * st.compression);
  });
  if (w.length) t.wheels = w;
  if (d.rotor) { const hub = view.anchors.rotor_hub; const n = new THREE.Vector3(0, 1, 0); if (hub) { hub.getWorldPosition(p); n.setFromMatrixColumn(hub.matrixWorld, 1).normalize(); } else p.set(d.rotor.hub[0], d.rotor.hub[1], d.rotor.hub[2]).applyMatrix4(m); const k = o.thrust ?? 1; t.heli = [p.x, p.y, p.z, n.x * k, n.y * k, n.z * k, n.x, n.y, n.z, d.rotor.radius]; }
  return t;
}
