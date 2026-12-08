/**
 * Deployment visuals that are not the vehicle itself.
 *
 * The unfolding animation lives on every view: VehicleView.setDeploy(t), t = 0 (the capsule item lying on the
 * ground) .. 1 (the finished vehicle). deployProgress() turns elapsed seconds into that t with the shared channel time.
 *
 * PlacementGhost is what the player sees while choosing the spot: the vehicle's real silhouette in translucent green
 * (fits) or red (blocked), with the ground it needs drawn round it: footprint(dims, DEPLOY_CLEARANCE), which is the plan
 * view of the DRAWN vehicle plus the clearance margin (on the helicopter: nose to tail rotor, and the rotor's circle). It is the real model flattened
 * into one geometry, so it costs one vehicle build when it is made and three draw calls while it shows: a depth-only
 * pass (so the far side of the hull does not show through the near side in patches), the tinted pass, the outline.
 */
import * as THREE from 'three';
import { CONFIG } from '@dr/shared';
import { DIMS, Footprint, VehicleDims, VehicleKind, footprint } from './dims';
import { createVehicle } from './factory';
import { clamp, fin } from './view';

const deployCfg = (CONFIG as unknown as { deploy?: { seconds?: number; clearance?: number } }).deploy;
/** Footprint margin the server keeps clear (fraction of the box), and how long the deploy channel takes. */
export const DEPLOY_CLEARANCE = fin(deployCfg?.clearance, 0.25), DEPLOY_SECONDS = fin(deployCfg?.seconds, 1.5);
/** Seconds since the kit was thrown down -> the t for VehicleView.setDeploy. */
export const deployProgress = (elapsed: number, seconds = DEPLOY_SECONDS) => clamp(fin(elapsed, 0) / Math.max(1e-3, fin(seconds, DEPLOY_SECONDS)), 0, 1); // never NaN, whatever it is handed

const OK = 0x35ff7a, BAD = 0xff3b30;
export class PlacementGhost {
  readonly group = new THREE.Group(); readonly dims: VehicleDims; readonly materials: THREE.Material[];
  /** The ground this ghost marks out (model frame): what a placement test should keep clear. */
  readonly footprint: Footprint;
  valid = true;
  private fill: THREE.MeshBasicMaterial; private line: THREE.LineBasicMaterial; private geos: THREE.BufferGeometry[] = []; private clock = 0;
  constructor(readonly kind: VehicleKind) {
    const d = (this.dims = DIMS[kind]);
    // flatten the real model: positions into the model frame, a fixed top-left light baked into vertex colours so the
    // shape reads without any scene light
    const src = createVehicle(kind); src.group.updateWorldMatrix(true, true); const inv = new THREE.Matrix4().copy(src.group.matrixWorld).invert(), m = new THREE.Matrix4(), nm = new THREE.Matrix3();
    // every part as a plain triangle list: an indexed part (the helicopter's instrument panel is one) is expanded first,
    // or its four corners would be read as one and a third triangles and shift everything after it
    let count = 0; const parts: [THREE.Mesh, THREE.BufferGeometry][] = [];
    src.group.traverse((o) => { const me = o as THREE.Mesh; if (me.isMesh && me.visible && !o.userData.optional && !o.userData.ghostSkip) { const g = me.geometry.index ? me.geometry.toNonIndexed() : me.geometry; parts.push([me, g]); count += g.attributes.position.count - (g.attributes.position.count % 3); } });
    const pos = new Float32Array(count * 3), col = new Float32Array(count * 3), v = new THREE.Vector3(), n = new THREE.Vector3(); let k = 0;
    for (const [me, g] of parts) {
      m.multiplyMatrices(inv, me.matrixWorld); nm.getNormalMatrix(m); const P = g.attributes.position, N = g.attributes.normal, c = P.count - (P.count % 3);
      for (let i = 0; i < c; i++, k += 3) {
        v.fromBufferAttribute(P, i).applyMatrix4(m); pos[k] = v.x; pos[k + 1] = v.y; pos[k + 2] = v.z;
        n.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); const s = 0.42 + 0.58 * Math.max(0, n.x * -0.35 + n.y * 0.8 + n.z * -0.48); col[k] = col[k + 1] = col[k + 2] = s;
      }
      if (g !== me.geometry) g.dispose();
    }
    src.dispose();
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); this.geos.push(g);
    const depth = new THREE.MeshBasicMaterial({ colorWrite: false });
    this.fill = new THREE.MeshBasicMaterial({ color: OK, vertexColors: true, transparent: true, opacity: 0.42, depthWrite: false, depthFunc: THREE.LessEqualDepth, toneMapped: false, fog: false });
    const a = new THREE.Mesh(g, depth), b = new THREE.Mesh(g, this.fill); a.renderOrder = 20; b.renderOrder = 21; a.name = 'ghost-depth'; b.name = 'ghost';
    // the ground it needs: the drawn vehicle's plan view grown by the clearance margin (not centred on the helicopter,
    // whose tail is much longer than its nose), a chevron at the front, and the circle the blades sweep
    const f = (this.footprint = footprint(d, DEPLOY_CLEARANCE)), y = 0.03, L: number[] = [], seg = (ax: number, az: number, bx: number, bz: number) => L.push(ax, y, az, bx, y, bz);
    seg(f.minX, f.minZ, f.maxX, f.minZ); seg(f.maxX, f.minZ, f.maxX, f.maxZ); seg(f.maxX, f.maxZ, f.minX, f.maxZ); seg(f.minX, f.maxZ, f.minX, f.minZ);
    seg(f.centreX - f.halfX * 0.5, f.minZ - 0.15, f.centreX, f.minZ - 0.15 - f.halfX * 0.5); seg(f.centreX + f.halfX * 0.5, f.minZ - 0.15, f.centreX, f.minZ - 0.15 - f.halfX * 0.5);
    if (f.rotor) for (let i = 0; i < 48; i += 2) { const a0 = (i / 48) * Math.PI * 2, a1 = ((i + 1) / 48) * Math.PI * 2, R = f.rotor.radius; seg(Math.cos(a0) * R + f.rotor.x, Math.sin(a0) * R + f.rotor.z, Math.cos(a1) * R + f.rotor.x, Math.sin(a1) * R + f.rotor.z); }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(L), 3)); this.geos.push(lg);
    this.line = new THREE.LineBasicMaterial({ color: OK, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false, fog: false });
    const outline = new THREE.LineSegments(lg, this.line); outline.renderOrder = 22; outline.name = 'ghost-footprint';
    this.group.add(a, b, outline); this.group.name = `ghost-${kind}`; this.materials = [depth, this.fill, this.line];
  }
  /** Green when the spot is free, red when the server would refuse it. */
  setValid(ok: boolean) { this.valid = !!ok; const c = ok ? OK : BAD; this.fill.color.setHex(c); this.line.color.setHex(c); }
  /** Where it would land: ground position and the game's yaw (0 faces -Z). */
  setPose(x: number, y: number, z: number, yaw: number) { if (Number.isFinite(x + y + z + yaw)) { this.group.position.set(x, y, z); this.group.rotation.set(0, yaw, 0); } }
  /** Optional slow pulse so it reads as "not real yet". */
  tick(dt: number) { this.clock += clamp(fin(dt, 0), 0, 0.1); this.fill.opacity = 0.4 + 0.08 * Math.sin(this.clock * 4.2); }
  stats() { return { triangles: this.geos[0].attributes.position.count / 3, draws: 3 }; }
  dispose() { for (const g of this.geos) g.dispose(); for (const m of this.materials) m.dispose(); this.geos.length = 0; this.group.removeFromParent(); }
}
