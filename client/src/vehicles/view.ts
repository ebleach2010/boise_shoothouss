/**
 * VehicleView: the surface the game, the physics and the lighting drive a vehicle model through, and the shared
 * machinery behind every model in this folder.
 *
 * A view never simulates anything. Physics tells it where the chassis is and what each wheel is doing; the view
 * draws that. The cosmetic extras a view does on its own (rotor phase, beacon blink, instrument refresh) run from
 * tick(dt) and nothing in the per-frame paths allocates.
 *
 * Frames and conventions (see dims.ts): group = MODEL frame, origin on the ground under the collision box at rest,
 * forward -Z, +X right. Anchors are empty named Object3Ds; an anchor's local -Z is the way it faces. Light anchors
 * carry userData.light, a suggestion for the real light the lighting system attaches there.
 */
import * as THREE from 'three';
import type { Character } from '../player/Character';
import { CELLS, DECAL, PART, SURF, Sculpt, ormTexture, smooth } from './sculpt';
import { VehicleDims, VehicleKind, wheelY } from './dims';

/** compression 0 (full droop) .. 1 (bump stop), see compression01 in dims.ts; steer rad about the chassis' +Y, positive = to the LEFT (ChassisState.steer as it is), limited to dims.maxSteer; spin = wheel angle in rad, positive = rolling forward on EVERY wheel, left and right (integrate w0..w3); slip 0..1. */
export interface WheelState { compression: number; steer: number; spin: number; slip: number; contact: boolean }
/** Every channel is a level 0..1 (booleans accepted). damageLeft / damageRight kill the lamps on that side (1 = smashed, dark). */
export interface LightState { head: number; brake: number; reverse: number; sign: number; interior: number; damageLeft: number; damageRight: number }
export type LightInput = { [K in keyof LightState]?: number | boolean };
export interface DamageState { front: number; rear: number; left: number; right: number }
export interface LightHint { kind: 'point' | 'spot'; color: number; intensity: number; distance: number; angle?: number }
export interface Vec3Like { x: number; y: number; z: number }
export interface QuatLike { x: number; y: number; z: number; w: number }

export interface VehicleView {
  readonly kind: VehicleKind;
  readonly dims: VehicleDims;
  /** Model-frame root. Add it to the scene; setChassis (or the caller) places it. */
  readonly group: THREE.Group;
  /** Every material this view draws with, for the lighting pass to patch. */
  readonly materials: THREE.Material[];
  readonly anchors: Record<string, THREE.Object3D>;
  /** Last accepted input, readable by effects (tyre smoke wants slip, lights want levels). Do not write. */
  readonly wheels: readonly WheelState[]; readonly lights: Readonly<LightState>; readonly damage: Readonly<DamageState>;
  /** Pose of the rigid body, exactly as shared/src/physics Body has it: `position` = centre of mass in the world (px, py, pz), `quaternion` = (qx, qy, qz, qw). The model origin ends up dims.com below it. */
  setChassis(position: Vec3Like, quaternion: QuatLike): void;
  /** One entry per dims.wheels, same order. Missing or non-finite fields keep their previous value. */
  setWheels(wheels: readonly Partial<WheelState>[]): void;
  setLights(l: LightInput): void;
  setDamage(d: Partial<DamageState>): void;
  /** Put a character in a seat (index into dims.seats) or empty it with null. The character's group is re-parented to the seat anchor. */
  setSeat(index: number, character: Character | null): void;
  /** First person: stop drawing one seat's occupant (and whatever they stand on) so the camera at their eyes is not inside them. */
  setSeatHidden(index: number, hidden: boolean): void;
  /** Deployment animation, 0 = still the capsule item on the ground, 1 = the finished vehicle. */
  setDeploy(t: number): void;
  /** Time-driven cosmetics only (seconds). Safe to skip. */
  tick(dt: number): void;
  /** Triangles and draw calls with everything visible, counted from the geometry. */
  stats(): { triangles: number; draws: number };
  dispose(): void;
}

export const fin = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** A level from a boolean or a number; anything else (undefined, NaN) keeps `d`. */
export const level = (v: unknown, d: number): number => (v === true ? 1 : v === false ? 0 : typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 1) : d);

// ---------------------------------------------------------------- lighting hook
type MatHook = (m: THREE.Material) => void;
let hook: MatHook | null = null; const liveMats = new Set<THREE.Material>();
/** `fn` is called for every vehicle material alive now and every one created later (same idea as the prop kit's hook). */
export function onVehicleMaterial(fn: MatHook | null) { hook = fn; if (fn) for (const m of liveMats) fn(m); }
export function registerMaterial<T extends THREE.Material>(m: T): T { liveMats.add(m); m.addEventListener('dispose', () => liveMats.delete(m)); hook?.(m); return m; }

// ---------------------------------------------------------------- lamps
/** Emissive strength of a lamp at level 1 is its colour times its own gain; LAMP_MAX is the brightest a texel can encode. */
export const LAMP_MAX = 8;
const enc = (x: number) => Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
const _c = new THREE.Color();
/** One texel of emissive light per lamp cell. Written only when a lamp changes. */
export class LampBank {
  readonly tex: THREE.DataTexture; private d = new Uint8Array(CELLS * 4);
  constructor() {
    for (let i = 0; i < CELLS; i++) this.d[i * 4 + 3] = 255;
    this.tex = new THREE.DataTexture(this.d, CELLS, 1, THREE.RGBAFormat, THREE.UnsignedByteType); this.tex.magFilter = this.tex.minFilter = THREE.NearestFilter; this.tex.generateMipmaps = false;
    this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.needsUpdate = true; this.tex.name = 'vehicle-lamps';
  }
  /** Lamp n glows `hex` at `gain` (linear multiplier, up to LAMP_MAX). */
  set(n: number, hex: number, gain: number) {
    _c.setHex(hex); const k = clamp(gain, 0, LAMP_MAX) / LAMP_MAX, o = (SURF.lamp + n) * 4; const r = enc(Math.min(1, _c.r * k)), g = enc(Math.min(1, _c.g * k)), b = enc(Math.min(1, _c.b * k));
    if (this.d[o] === r && this.d[o + 1] === g && this.d[o + 2] === b) return; this.d[o] = r; this.d[o + 1] = g; this.d[o + 2] = b; this.tex.needsUpdate = true;
  }
  /** Linear emissive of lamp n as last set (tests and debugging). */
  get(n: number): number { const o = (SURF.lamp + n) * 4; return Math.max(this.d[o], this.d[o + 1], this.d[o + 2]) / 255; }
}

// ---------------------------------------------------------------- vertex re-posing (damage, doors, crash)
const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3(), _f = new THREE.Vector3();
/** `pose` moves a vertex (and turns its normal) from its rest place, given its part tag (without the DECAL bit); it returns how crumpled the metal is there (0..1). */
export type PoseFn = (p: THREE.Vector3, n: THREE.Vector3, tag: number) => number;
/** How far a decal (lettering, seam, stripe) is lifted off a fully crumpled panel (m). The panel bends between ITS vertices and the decal between its own; this keeps the decal on top where the two disagree. */
const DECAL_LIFT = 0.003;
export class Deform {
  private rest: Float32Array; private restN: Float32Array; private w: Float32Array;
  constructor(readonly geo: THREE.BufferGeometry, private tags: Uint8Array) {
    this.rest = (geo.attributes.position.array as Float32Array).slice(); this.restN = (geo.attributes.normal.array as Float32Array).slice(); this.w = new Float32Array(tags.length);
  }
  apply(pose: PoseFn) {
    const P = this.geo.attributes.position as THREE.BufferAttribute, N = this.geo.attributes.normal as THREE.BufferAttribute; const pa = P.array as Float32Array, na = N.array as Float32Array; const n = this.tags.length;
    for (let i = 0; i < n; i++) {
      const o = i * 3; _p.set(this.rest[o], this.rest[o + 1], this.rest[o + 2]); _n.set(this.restN[o], this.restN[o + 1], this.restN[o + 2]);
      const t = this.tags[i], w = (this.w[i] = pose(_p, _n, t & PART));
      if (t & DECAL && w > 0) _p.addScaledVector(_n, DECAL_LIFT * Math.min(1, w * 2)); // _n is unit: the rest normal, turned by the part's own pose at most
      pa[o] = _p.x; pa[o + 1] = _p.y; pa[o + 2] = _p.z; na[o] = _n.x; na[o + 1] = _n.y; na[o + 2] = _n.z;
    }
    // crumpled metal is faceted: blend the normals of bent triangles towards their new flat normal
    for (let i = 0; i < n; i += 3) {
      const w = Math.max(this.w[i], this.w[i + 1], this.w[i + 2]); if (w < 0.02) continue; const a = i * 3, b = a + 3, c = a + 6;
      _e1.set(pa[b] - pa[a], pa[b + 1] - pa[a + 1], pa[b + 2] - pa[a + 2]); _e2.set(pa[c] - pa[a], pa[c + 1] - pa[a + 1], pa[c + 2] - pa[a + 2]); _f.crossVectors(_e1, _e2); const l = _f.length(); if (l < 1e-12) continue; _f.multiplyScalar(1 / l);
      const k = Math.min(1, w * 3);
      for (let q = a; q <= c; q += 3) { _n.set(na[q], na[q + 1], na[q + 2]).lerp(_f, k).normalize(); na[q] = _n.x; na[q + 1] = _n.y; na[q + 2] = _n.z; }
    }
    P.needsUpdate = true; N.needsUpdate = true;
    this.geo.computeBoundingSphere(); this.geo.computeBoundingBox(); // an opened door or a broken tail reaches outside the old bounds: frustum culling must know
  }
}
/**
 * Repeatable SMOOTH field in -1..1 over a position (three crossed waves, wavelengths about 0.9 to 1.6 m at s = 1):
 * what crumples metal. Neighbouring vertices get nearly the same value, so a panel folds instead of bristling, and
 * anything lying on it moves with it. The same on every client. Pass 0 for an axis the result must not depend on
 * (the axis a panel faces: its decals sit a few millimetres off along it).
 */
export const dent = (x: number, y: number, z: number, s = 1) => (Math.sin((x * 5.1 + y * 2.3 + z * 4.3) * s + 1.3) + 0.8 * Math.sin((x * -3.1 + y * 5.9 + z * 2.2) * s + 4.1) + 0.6 * Math.sin((x * 2.2 - y * 3.4 - z * 6.7) * s + 0.7)) / 2.4;
/** A rigid move for one tagged part: rotate by euler (rx, ry, rz) about `pivot`, then shift. Reused, never allocated per call. */
export class PartPose {
  readonly m = new THREE.Matrix4(); active = false; private q = new THREE.Quaternion(); private e = new THREE.Euler(); private t = new THREE.Vector3(); private a = new THREE.Matrix4(); private one = new THREE.Vector3(1, 1, 1);
  set(px: number, py: number, pz: number, rx: number, ry: number, rz: number, dx = 0, dy = 0, dz = 0) {
    this.active = !!(rx || ry || rz || dx || dy || dz); if (!this.active) { this.m.identity(); return this; }
    this.m.compose(this.t.set(px + dx, py + dy, pz + dz), this.q.setFromEuler(this.e.set(rx, ry, rz)), this.one); this.a.makeTranslation(-px, -py, -pz); this.m.multiply(this.a); return this;
  }
  /** Same, with the rotation given as a quaternion (slerp between two set-ups of a part). */
  setQ(px: number, py: number, pz: number, q: THREE.Quaternion, dx = 0, dy = 0, dz = 0) {
    this.active = true; this.m.compose(this.t.set(px + dx, py + dy, pz + dz), q, this.one); this.a.makeTranslation(-px, -py, -pz); this.m.multiply(this.a); return this;
  }
  apply(p: THREE.Vector3, n: THREE.Vector3) { if (this.active) { p.applyMatrix4(this.m); n.transformDirection(this.m); } }
}

// ---------------------------------------------------------------- seats
const SEAT_DROP = 0.26;
/** The Character API as it is today has no seated pose; if a later build adds one under any of these names it is used. */
/** Character.setSeated(kind) exists since the rigged character; older or stand-in characters may only have sit / setSitting, or nothing. */
type SeatPose = 'driver' | 'passenger' | 'pilot' | 'gunner';
interface SeatedPose { setSeated?: (kind: SeatPose | null) => void; sit?: (on: boolean) => void; setSitting?: (on: boolean) => void }
const canSit = (c: Character) => typeof (c as unknown as SeatedPose).setSeated === 'function';
function seated(c: Character, kind: SeatPose | null) { const s = c as unknown as SeatedPose; try { if (s.setSeated) s.setSeated(kind); else if (s.sit) s.sit(!!kind); else if (s.setSitting) s.setSitting(!!kind); } catch { /* a pose is a nicety, never a reason to fail boarding */ } }

// ---------------------------------------------------------------- the deploy capsule
/** The item a deployable vehicle unfolds from: a two-part pill with a coloured band. Local origin at its centre, long axis along Z. */
export function sculptCapsule(s: Sculpt, kind: VehicleKind, half: 0 | 1 | 2 = 0) {
  const band = kind === 'heli' ? 0x7a3cff : kind === 'moto' ? 0x2a8cff : kind === 'taxi' ? 0xf2b705 : 0xe9eef2; const r = 0.11, L = 0.2;
  const shell: [number, number][] = [[0, L / 2 + r]]; for (let i = 1; i <= 5; i++) { const a = (i / 5) * Math.PI / 2; shell.push([r * Math.sin(a), L / 2 + r * Math.cos(a)]); } shell.reverse(); // dome, walked upwards on the outside
  const m = new THREE.Matrix4();
  for (const side of [1, -1] as const) {
    if ((half === 1 && side < 0) || (half === 2 && side > 0)) continue;
    m.makeRotationX((side * Math.PI) / 2); // +Y of the profile -> +Z / -Z
    s.ink(side > 0 ? 0xd7dde3 : 0x2b3138, SURF.satin).revolve([[r, 0.012], [r, L / 2], ...shell.slice(1)], 12, m);
    s.ink(band, SURF.paint).revolve([[r + 0.006, 0.012], [r + 0.006, 0.05], [r, 0.05]], 12, m);
    s.ink(0x15181c, SURF.matte).revolve([[0, 0.012], [r + 0.006, 0.012]], 12, m);
  }
  return s;
}

// ---------------------------------------------------------------- base class
const ZERO_L = (): LightState => ({ head: 0, brake: 0, reverse: 0, sign: 0, interior: 0, damageLeft: 0, damageRight: 0 });
const LIGHT_KEYS: readonly (keyof LightState)[] = ['head', 'brake', 'reverse', 'sign', 'interior', 'damageLeft', 'damageRight']; // a fixed list: setLights runs every frame and must not build one
const back = (t: number) => { const c = 1.9; const u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; }; // ease out with a little overshoot

export abstract class VehicleBase implements VehicleView {
  abstract readonly kind: VehicleKind;
  readonly group = new THREE.Group();
  /** Everything bolted to the chassis. Stays at identity under setChassis; the legacy Taxi.update() leans it for show. */
  readonly body = new THREE.Group();
  readonly materials: THREE.Material[] = [];
  readonly anchors: Record<string, THREE.Object3D> = {};
  readonly wheels: WheelState[] = []; readonly lights: LightState = ZERO_L(); readonly damage: DamageState = { front: 0, rear: 0, left: 0, right: 0 };
  deployT = 1;
  protected lamps = new LampBank();
  protected mat: THREE.MeshStandardMaterial; protected glassMat: THREE.MeshStandardMaterial;
  protected geos: THREE.BufferGeometry[] = []; protected textures: THREE.Texture[] = [this.lamps.tex];
  protected wheelNodes: THREE.Object3D[] = []; protected wheelMeshes: THREE.Object3D[] = []; protected contacts: THREE.Object3D[] = [];
  protected seatNodes: THREE.Object3D[] = []; protected occupants: (Character | null)[] = [];
  protected deforms: Deform[] = [];
  private capsule: THREE.Group | null = null; private capA: THREE.Mesh | null = null; private capB: THREE.Mesh | null = null;

  constructor(readonly dims: VehicleDims) {
    this.group.name = `vehicle:${dims.kind}`; this.body.name = 'chassis'; this.group.add(this.body);
    // one material paints the whole vehicle: colour per vertex, roughness / metalness / lamp light per surface cell
    this.mat = this.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, roughnessMap: ormTexture(), metalnessMap: ormTexture(), emissive: 0xffffff, emissiveMap: this.lamps.tex, emissiveIntensity: LAMP_MAX }));
    this.mat.name = `${dims.kind}-body`;
    this.glassMat = this.own(new THREE.MeshStandardMaterial({ color: 0x1c2a33, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.38, depthWrite: false }));
    this.glassMat.name = `${dims.kind}-glass`;
    for (let i = 0; i < dims.wheels.length; i++) this.wheels.push({ compression: dims.suspension.rest, steer: 0, spin: 0, slip: 0, contact: true });
  }
  protected own<T extends THREE.Material>(m: T): T { this.materials.push(m); return registerMaterial(m); }
  /** Turn a Sculpt into a mesh under `parent`. Tagged sculpts become re-posable (damage, doors). */
  protected mesh(s: Sculpt, parent: THREE.Object3D, name: string, m: THREE.Material = this.mat, deformable = false): THREE.Mesh {
    const g = s.build(); this.geos.push(g); const o = new THREE.Mesh(g, m); o.name = name; o.castShadow = m !== this.glassMat; o.receiveShadow = m !== this.glassMat; parent.add(o);
    if (deformable) this.deforms.push(new Deform(g, Uint8Array.from(s.tags)));
    return o;
  }
  protected anchor(name: string, parent: THREE.Object3D, x: number, y: number, z: number, yaw = 0, pitch = 0, light?: LightHint): THREE.Object3D {
    const a = new THREE.Object3D(); a.name = name; a.position.set(x, y, z); a.rotation.set(pitch, yaw, 0, 'YXZ'); if (light) a.userData.light = light; parent.add(a); this.anchors[name] = a; return a;
  }
  /** Wheel i: a steer pivot on the chassis holding the spinning mesh. `flip` turns the mesh so its outer face looks away from the car. */
  protected addWheel(i: number, geo: THREE.BufferGeometry, name: string, parent: THREE.Object3D = this.group) {
    const w = this.dims.wheels[i]; const node = new THREE.Object3D(); node.name = `wheel_${name}`; node.position.set(w.x, wheelY(this.dims, this.dims.suspension.rest), w.z);
    const m = new THREE.Mesh(geo, this.mat); m.castShadow = m.receiveShadow = true; if (w.x < 0) m.rotation.y = Math.PI; node.add(m); parent.add(node);
    this.wheelNodes[i] = node; this.wheelMeshes[i] = m;
    this.contacts[i] = this.anchor(`contact_${name}`, this.group, w.x, 0, w.z);
  }
  protected addSeats() {
    this.dims.seats.forEach((s, i) => { this.seatNodes[i] = this.anchor(`seat_${i}`, this.body, s.x, s.y, s.z, s.yaw); this.occupants[i] = null; });
  }

  setChassis(p: Vec3Like, q: QuatLike) {
    if (!p || !q) return; let { x, y, z, w } = q; const l = Math.hypot(x, y, z, w);
    if (!Number.isFinite(l) || l < 1e-9 || !Number.isFinite(p.x + p.y + p.z)) return; x /= l; y /= l; z /= l; w /= l;
    const by = this.dims.com[1]; this.group.quaternion.set(x, y, z, w);
    // model origin = centre of mass - R * (0, com.y, 0); the middle column of R is the chassis' up axis
    this.group.position.set(p.x - 2 * (x * y - w * z) * by, p.y - (1 - 2 * (x * x + z * z)) * by, p.z - 2 * (y * z + w * x) * by);
    this.body.position.set(0, 0, 0); this.body.rotation.set(0, 0, 0);
  }
  setWheels(ws: readonly Partial<WheelState>[]) {
    if (!ws) return; const d = this.dims;
    for (let i = 0; i < this.wheels.length; i++) {
      const s = ws[i]; if (!s) continue; const st = this.wheels[i], wd = d.wheels[i];
      st.compression = clamp(fin(s.compression, st.compression), 0, 1); st.steer = wd.steered ? clamp(fin(s.steer, st.steer), -d.maxSteer, d.maxSteer) : 0; // the wells are cut for this lock and no more
      st.spin = fin(s.spin, st.spin); st.slip = clamp(fin(s.slip, st.slip), 0, 1); if (typeof s.contact === 'boolean') st.contact = s.contact;
      this.placeWheel(i);
    }
  }
  /** Default: a wheel hanging straight under the chassis (cars). The motorcycle overrides this for its fork and swing arm. */
  protected placeWheel(i: number) {
    const st = this.wheels[i], y = wheelY(this.dims, st.compression); const n = this.wheelNodes[i]; if (!n) return;
    // A left wheel's mesh is the right one turned half a turn about Y. Euler order is XYZ, so rotation.x is applied
    // AFTER that turn, in the hub's frame: the same sign rolls both sides forward. (Negating it for the flipped side
    // made the left wheels turn backwards.)
    n.position.y = y; n.rotation.y = st.steer; this.wheelMeshes[i].rotation.x = -st.spin; this.contacts[i].position.y = y - this.dims.wheelRadius;
  }
  setLights(l: LightInput) {
    if (!l) return; const s = this.lights; let ch = false;
    for (let i = 0; i < LIGHT_KEYS.length; i++) { const k = LIGHT_KEYS[i], v = level(l[k], s[k]); if (v !== s[k]) { s[k] = v; ch = true; } }
    if (ch) this.applyLights();
  }
  protected abstract applyLights(): void;
  setDamage(d: Partial<DamageState>) {
    if (!d) return; const s = this.damage; let ch = false;
    for (const k of ['front', 'rear', 'left', 'right'] as const) { const v = Math.round(level(d[k], s[k]) * 32) / 32; if (v !== s[k]) { s[k] = v; ch = true; } } // 32 steps: no re-posing for changes nobody can see
    if (ch) this.applyDamage();
  }
  protected applyDamage() { this.repose(); const worst = Math.max(this.damage.front, this.damage.rear, this.damage.left, this.damage.right); this.glassMat.opacity = 0.38 + 0.34 * smooth(0.25, 1, worst); this.glassMat.color.setHex(0x1c2a33).lerp(_c.setHex(0xb9c4c9), 0.75 * smooth(0.25, 1, worst)); }
  /** Re-pose every deformable mesh from rest. Called when damage, a door or the crash state changes - never per frame. */
  protected repose() { for (const d of this.deforms) d.apply(this.pose); }
  protected pose: PoseFn = () => 0;

  setSeat(i: number, c: Character | null) {
    const a = this.seatNodes[i]; if (!a) return;
    // Anything that is not a character with a scene node is refused BEFORE it is stored: a bad occupant must not be
    // able to poison the seat, tick() or dispose().
    if (c != null && !(c.group as THREE.Object3D | undefined)?.isObject3D) return;
    c = c ?? null; const old = this.occupants[i];
    if (old !== c) {
      // one character, one seat: moving along the bench empties the seat they came from (booster and all)
      if (c) for (let k = 0; k < this.occupants.length; k++) if (k !== i && this.occupants[k] === c) { this.occupants[k] = null; this.fitSeat(k); }
      if (old) { if (old.group.parent === a) a.remove(old.group); seated(old, null); }
      this.occupants[i] = c;
      if (c) { c.group.position.set(0, 0, 0); c.group.rotation.set(0, 0, 0); a.add(c.group); const r = this.dims.seats[i].role; seated(c, r === 'driver' ? (this.kind === 'heli' ? 'pilot' : 'driver') : r); }
    }
    this.fitSeat(i);
  }
  /**
   * Players are six inches tall at the start and the cabins are full size, so a seat lifts its occupant until their
   * eyes reach the level the seat was built for (the taxi does it with a stack of phone books). A character that can
   * sit (Character.setSeated: origin on the seat surface, eyes about half a height above it) never goes below the
   * cushion; one that can only stand is dropped into the footwell when tall, so it does not go through the roof.
   */
  setSeatHidden(i: number, hidden: boolean) { const a = this.seatNodes[i]; if (!a) return; a.visible = !hidden; this.fitSeat(i); }
  protected fitSeat(i: number) {
    const a = this.seatNodes[i], s = this.dims.seats[i], c = this.occupants[i]; if (!a) return;
    const h = c ? fin(c.displayHeight, 0.15) : 0, sits = !!c && canSit(c); a.position.y = c ? (sits ? Math.max(s.y, s.eye - h * 0.5) : Math.max(s.y - SEAT_DROP, s.eye - h * 0.9)) : s.y; this.onSeatFit(i, a.position.y - s.y); // tall occupants sink towards the floor instead of going through the roof
  }
  /** If a view provides a booster (unit height, origin at its base) it is stood on the seat under a small occupant: +1 draw per occupied seat. */
  protected boosterGeo: THREE.BufferGeometry | null = null; private boosters: (THREE.Mesh | null)[] = [];
  protected onSeatFit(i: number, lift: number) {
    let b = this.boosters[i] ?? null;
    if (lift < 0.04 || !this.boosterGeo || this.seatNodes[i].visible === false) { if (b) b.visible = false; return; }
    if (!b) { b = new THREE.Mesh(this.boosterGeo, this.mat); b.name = `booster_${i}`; b.userData.optional = true; b.castShadow = false; const s = this.dims.seats[i]; b.position.set(s.x, s.y, s.z); b.rotation.y = s.yaw; this.body.add(b); this.boosters[i] = b; }
    b.visible = true; b.scale.y = lift;
  }

  setDeploy(t: number) {
    t = clamp(fin(t, this.deployT), 0, 1); this.deployT = t; const done = t >= 1;
    if (done) { this.group.scale.set(1, 1, 1); this.body.visible = true; for (const n of this.wheelNodes) n.visible = true; if (this.capsule) this.capsule.visible = false; this.deployParts(1); return; }
    if (!this.capsule) { // built on first use: the starter taxi never pays for it
      this.capsule = new THREE.Group(); this.capsule.name = 'capsule';
      this.capA = this.mesh(sculptCapsule(new Sculpt(), this.kind, 1), this.capsule, 'capsule-a'); this.capB = this.mesh(sculptCapsule(new Sculpt(), this.kind, 2), this.capsule, 'capsule-b'); this.capA.userData.optional = this.capB.userData.optional = true; this.group.add(this.capsule);
    }
    // the hull unfolds lengthways first, then spreads, then stands up; each axis lands with a small overshoot
    const sz = 0.05 + 0.95 * back(smooth(0.06, 0.6, t)), sx = 0.05 + 0.95 * back(smooth(0.28, 0.78, t)), sy = 0.05 + 0.95 * back(smooth(0.5, 0.97, t));
    const show = t > 0.04; this.body.visible = show; for (const n of this.wheelNodes) n.visible = show; this.group.scale.set(sx, sy, sz);
    // the capsule lies on the ground, splits along its length and its halves are pushed apart and swallowed
    const open = smooth(0.0, 0.3, t), gone = 1 - smooth(0.3, 0.62, t); const cap = this.capsule; cap.visible = gone > 0.001; cap.scale.set(gone / sx, gone / sy, gone / sz); cap.position.set(0, (0.116 * gone) / sy, 0);
    this.capA!.position.z = (open * 0.55) / 1; this.capB!.position.z = -open * 0.55; this.capA!.rotation.x = -open * 0.9; this.capB!.rotation.x = open * 0.9;
    this.deployParts(t);
  }
  /** Vehicle-specific part of the unfolding (rotor blades fanning out, the stand coming down ...). */
  protected deployParts(_t: number) { /* nothing by default */ }

  tick(_dt: number) { for (let i = 0; i < this.occupants.length; i++) if (this.occupants[i]) this.fitSeat(i); }
  stats() {
    let triangles = 0, draws = 0; const occ = this.occupants;
    const walk = (o: THREE.Object3D) => { // the vehicle only: not its passengers, not the optional boosters and capsule
      if (o.userData.optional) return; for (let i = 0; i < occ.length; i++) if (occ[i]?.group === o) return;
      const m = o as THREE.Mesh; if (m.isMesh) { draws++; const g = m.geometry; triangles += (g.index ? g.index.count : g.attributes.position.count) / 3; }
      for (let i = 0; i < o.children.length; i++) walk(o.children[i]);
    };
    walk(this.group); return { triangles, draws };
  }
  dispose() {
    // occupants first, and whatever one of them does on the way out, the GPU resources below are still released
    for (let i = 0; i < this.occupants.length; i++) { try { this.setSeat(i, null); } catch { /* a broken occupant is not our leak */ } this.occupants[i] = null; }
    for (const g of this.geos) g.dispose(); for (const m of this.materials) m.dispose(); for (const t of this.textures) t.dispose();
    this.geos.length = 0; this.group.removeFromParent();
  }
}
