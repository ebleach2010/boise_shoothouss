/**
 * The player character: an articulated clay figure, built and animated entirely in code.
 *
 *   rig/skeleton.ts   the bone table (plain data: rest pose, masses, joint limits), FK, two-bone IK
 *   rig/animator.ts   procedural motion on that skeleton: planted-foot gait, aim, recoil, hit flinch, seats, ragdoll blend
 *   rig/actions.ts    the action library (bandage, drink, smoke, throw, buy, crate, inject ...), their marks and props
 *   rig/fullbody.ts   whole-body clips (dodge roll, dive, wall hit, knocked out, get-up, trip)
 *   rig/weaponrig.ts  how each weapon is held;  weapons.ts  what each weapon looks like;  props.ts  what the hands hold
 *   body.ts           the clay body, one skinned mesh;  clay.ts  the sculpting kit and the clay material
 *
 * Everything is authored one unit tall and scaled by the player's height, so the same rig works at six inches and at
 * three hundred metres; the animator's clock is scaled by the game's speed law, so a giant moves like a giant.
 *
 * Drawing: the body is ONE SkinnedMesh and the weapon is one more mesh (two draw calls, four with the shadow pass).
 * A prop is one more while it is in a hand (the weapon is put away then, so most actions still cost two; lighting a
 * cigarette is the most at five: body, cigarette, ember, lighter, flame). A bandage that has been wound on stays on
 * the arm as one more.
 * The skinning matrices are our own, in model space; no THREE.Bone ever enters the scene graph, so there is no bone
 * hierarchy to update and the vertices are skinned in small numbers around the origin (float precision is the same
 * at 0.15 m and at 312 m, wherever in the city the player stands).
 *
 * update() creates no objects, arrays or closures (a test reads its source for that). It is not free of garbage: the
 * JavaScript engine still boxes some of the numbers it stores, about three and a half kilobytes of short-lived heap a call (the sampling heap profiler's count).
 */
import * as THREE from 'three';
import { WEAPON_ORDER, WeaponId, playerSpeed } from '@dr/shared';
import { Animator, AnimInput, SeatKind, PALM, timeScale } from './rig/animator';
import { ACTION_INFO, MOUTH, LIPS } from './rig/actions';
import { rollAction } from './rig/fullbody';
import { CIG_LEN, WICK, PROP_NAMES, propGeometry, makeBandageStrip, setBandageStrip } from './props';
import { BoneName, J, N, Pose, skinMatrices } from './rig/skeleton';
import { WEAPON_RIGS, WeaponRig } from './rig/weaponrig';
import { makeBodyGeometry } from './body';
import { clayMaterial } from './clay';
import { weaponGeometry } from './weapons';

export { makeWeaponModel, weaponAnchors } from './weapons';
export type { WeaponModel, WeaponAnchors } from './weapons';
export type { SeatKind } from './rig/animator';
export type { Pose, BoneName } from './rig/skeleton';
export { ACTION_INFO, markTime, registerAction } from './rig/actions';
export type { ActionInfo, PropName } from './rig/actions';
export { rollAction } from './rig/fullbody';

export interface CharPose {
  h: number; speed01: number; pitch: number; cover: boolean; peek: boolean; alive: boolean; protectedNow: boolean; weapon: number; hidden: boolean;
  // ---- optional extras: leave them out and the character behaves as before
  /** Crouched sneak. Left out: worked out from the speed (steadily slower than 0.62 of a run reads as sneaking). */
  sneak?: boolean;
  /** Which way a peek leans: -1 = to its left (the default), +1 = to its right. */
  peekSide?: number;
  /** Driver's steering, -1..1: turns the hands on the wheel. */
  steer?: number;
  /** 0..1: the muzzle is against a wall, pull the weapon in. */
  blocked?: number;
  /**
   * Walk on the spot (viewers, menus): do not read the group's own movement, move at speed01 * playerSpeed(h) along
   * moveDir instead. Normally the character measures how far its group moved and turned since the last update, which
   * is what keeps the feet from sliding and makes strafing and back-pedalling come out right without being told.
   */
  inPlace?: boolean;
  /** Direction of travel relative to facing, radians: 0 = forward, + = towards its right, pi = backwards. Only read with inPlace. */
  moveDir?: number;
  /** An action and its progress 0..1, the same as calling setAction(action, actionT) before update; null lets go. Left out: setAction / play decide. */
  action?: string | null; actionT?: number;
  /** false = disarmed: no weapon in the hands, fists up. Left out: disarm() / rearm() decide. */
  armed?: boolean;
  /** Motorcycle rider: lean into the turn, -1..1 (+ = to its right). */
  lean?: number;
  /** Gunner: where the mounted gun points relative to the seat, radians, + = to its left (up and down is `pitch`). */
  aimYaw?: number;
  /** Pilot: cyclic -1..1 (x + = right, y + = forward) and collective 0..1. */
  stickX?: number; stickY?: number; collective?: number;
}

/** Skinning matrices straight from the animator: three.js calls update() once per frame per skeleton before drawing. */
class ClaySkeleton extends THREE.Skeleton {
  readonly m = new Float32Array(N * 16);
  constructor() { const b: THREE.Bone[] = [], inv: THREE.Matrix4[] = []; for (let i = 0; i < N; i++) { b.push(new THREE.Bone()); inv.push(new THREE.Matrix4()); } super(b, inv); for (let i = 0; i < N; i++) this.m[i * 16] = this.m[i * 16 + 5] = this.m[i * 16 + 10] = this.m[i * 16 + 15] = 1; }
  update() { this.boneMatrices.set(this.m); if (this.boneTexture) this.boneTexture.needsUpdate = true; }
}

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), UP = new THREE.Vector3(0, 1, 0);
const PROP_INDEX: Record<string, number> = Object.fromEntries(PROP_NAMES.map((n, i) => [n, i]));
const wrapPi = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
type SocketName = BoneName | 'weapon';

export class Character {
  /** positioned at the feet (or on the seat), rotation.y = yaw; everything below it is in body heights */
  group = new THREE.Group();
  /**
   * [body, weapon, props, glow]: every material this character draws with, all standard, the first three
   * vertex-coloured. Patch them (onBeforeCompile) if the lighting needs to; they belong to this character.
   * `props` is two-sided (the bandage is a ribbon); `glow` is the cigarette's ember and the lighter's flame.
   */
  readonly materials: THREE.MeshStandardMaterial[];
  /** the pose engine: gait read-outs (phase, stride, speed01, planted feet), the finished pose (wp / wq, model space) and the action / ragdoll hooks */
  readonly animator = new Animator();
  /** called once for every footfall (a six-inch player takes about nine steps a second at a run, a 300 m one a step every two seconds) */
  onStep: (() => void) | null = null;
  /**
   * called when an action passes one of its marks (ACTION_INFO[name].marks): 'release' on the frame a thrown can or
   * knife leaves the hand (spawn the real one at heldPoint()), 'gulp', 'burp', 'exhale' (a puff at mouth()), 'cough',
   * 'light', 'inject', 'take', 'pay', 'open', 'thud' ... Each fires once per time the action's clock passes it.
   */
  onEvent: ((action: string, mark: string) => void) | null = null;
  /** the height being drawn, metres (springs towards the real height after a growth) */
  displayHeight = 0.1524;

  private rig = new THREE.Group(); // scaled by height
  private mesh: THREE.SkinnedMesh; private skel = new ClaySkeleton(); private weapon: THREE.Mesh;
  private weaponIdx = -1; private wrig: WeaponRig = WEAPON_RIGS.pistol; private weaponId: WeaponId = 'pistol';
  private shownH = 0.1524; private vel = 0; private goalH = 0.1524; // goalH: the last height that was a height
  private lastParent: THREE.Object3D | null | undefined = undefined; private lastX = 0; private lastZ = 0; private lastYaw = 0;
  private seat: SeatKind | null = null;
  private inp: AnimInput = { dt: 0, h: 0.1524, moveX: 0, moveZ: 0, turn: 0, pitch: 0, cover: false, peek: 0, sneak: -1, weapon: WEAPON_RIGS.pistol, seat: null, steer: 0, block: 0 };
  private handT = [new THREE.Vector3(), new THREE.Vector3()]; private handW = [0, 0]; // world-space hand targets (left, right) and their weights
  private sockets: { i: number; o: THREE.Object3D }[] = [];
  private props: (THREE.Mesh | null)[] = PROP_NAMES.map(() => null); private held = [-1, -1]; // one mesh per kind of prop, made the first time it is held; which prop is in each hand (left, right) right now
  private ember: THREE.Mesh | null = null; private flame: THREE.Mesh | null = null; private strip: THREE.Mesh | null = null;
  private wrap = 0; private wrapHeld = false; // how much bandage is on the arm, and whether the caller pinned it
  private clip: string | null = null; private clipT = 0; private clipFrom = -1; private clipLen = 1; // an action the character is clocking itself (play): where its clock is, and where it was when the animator last saw it (-1 = not yet)

  constructor(color: number) {
    const body = clayMaterial(); body.emissive.setHex(color); body.emissiveIntensity = 0.012; // never quite lost in the dark
    const tin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.2 });
    const cloth = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.05, side: THREE.DoubleSide });
    const glow = new THREE.MeshStandardMaterial({ color: 0x2a1408, emissive: 0xff6a1e, emissiveIntensity: 2, roughness: 0.9 });
    this.materials = [body, tin, cloth, glow];
    this.mesh = new THREE.SkinnedMesh(makeBodyGeometry(color), body); this.mesh.bind(this.skel, new THREE.Matrix4()); this.mesh.bindMode = THREE.DetachedBindMode;
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.5, 0), 1.4); this.mesh.boundingBox = new THREE.Box3(new THREE.Vector3(-1.2, -0.6, -1.2), new THREE.Vector3(1.2, 1.6, 1.2)); // fixed and generous: culling must not depend on the pose
    this.mesh.castShadow = true; this.mesh.name = 'clay_body';
    this.weapon = new THREE.Mesh(weaponGeometry('pistol'), tin); this.weapon.castShadow = true; this.weapon.name = 'clay_weapon';
    this.rig.add(this.mesh, this.weapon); this.group.add(this.rig);
    this.setWeapon(0); this.pose();
  }

  /** Which weapon is in the hand: an index into WEAPON_ORDER. Out of range gets the nearest there is; not a number changes nothing. */
  setWeapon(idx: number) {
    if (!(idx > -1e9 && idx < 1e9)) return; idx = Math.min(WEAPON_ORDER.length - 1, Math.max(0, Math.round(idx)));
    if (idx === this.weaponIdx) return; this.weaponIdx = idx;
    this.weaponId = WEAPON_ORDER[idx] ?? 'pistol'; this.wrig = WEAPON_RIGS[this.weaponId]; this.weapon.geometry = weaponGeometry(this.weaponId);
  }
  /** Recoil. `amount` is the weapon's kick (WEAPONS[..].recoil). A grenade has no kick: it is thrown, and plays the throw. */
  kick(amount: number) { this.animator.kick(amount, this.weaponId === 'grenade'); }
  slash() { this.animator.slash(); }
  /**
   * A hit reaction: an additive flinch away from the blow, from any direction, over whatever else the body is doing.
   * (dirX, dirZ) is the way the blow is travelling in the world (attacker -> victim); strength about 0.3 (a graze),
   * 1 (a bullet, a punch), 3 (a car). bump() is the softer shove (sway only).
   */
  hit(dirX: number, dirZ: number, strength = 1) { const yaw = this.yaw(), c = Math.cos(yaw), s = Math.sin(yaw); this.animator.hit(dirX * c - dirZ * s, dirX * s + dirZ * c, strength); }
  /** Shove the upper body (a hit, a blast): world-space direction of the push, strength about 1 (a punch) to 6 (an explosion). */
  bump(dirX: number, dirZ: number, strength = 1) {
    const yaw = this.yaw(), l = Math.hypot(dirX, dirZ) || 1, x = (dirX / l) * strength, z = (dirZ / l) * strength;
    this.animator.bump(x * Math.cos(yaw) - z * Math.sin(yaw), x * Math.sin(yaw) + z * Math.cos(yaw));
  }
  /** world position of the muzzle: the tip of the barrel (blade tip, front of the grenade). Tracers, flashes and flashlight beams start here. */
  muzzle(out: THREE.Vector3) { return this.weaponPoint('muzzle', out); }
  /** world position of a point on the held weapon; with the weapon put away (driving, mid-action) it is the trigger hand instead */
  weaponPoint(which: 'grip' | 'support' | 'muzzle' | 'light', out: THREE.Vector3) {
    const a = this.animator, p = this.wrig[which];
    if (a.weaponShown && p) { out.set(p[0], p[1], p[2]).applyQuaternion(_q.set(a.weaponQ[0], a.weaponQ[1], a.weaponQ[2], a.weaponQ[3])); out.x += a.weaponP[0]; out.y += a.weaponP[1]; out.z += a.weaponP[2]; }
    else { const i = J.hand_r * 3; out.set(a.wp[i], a.wp[i + 1], a.wp[i + 2]); }
    this.rig.updateWorldMatrix(true, false); return out.applyMatrix4(this.rig.matrixWorld);
  }
  /** world position of a joint (the bone's origin: 'hand_r' is the wrist, 'head' the base of the skull, 'foot_l' the ankle) */
  bonePosition(name: BoneName, out: THREE.Vector3) { const i = J[name] * 3, wp = this.animator.wp; this.rig.updateWorldMatrix(true, false); return out.set(wp[i], wp[i + 1], wp[i + 2]).applyMatrix4(this.rig.matrixWorld); }
  /** world orientation of a bone (ignores the brief squash of a growth spurt) */
  boneQuaternion(name: BoneName, out: THREE.Quaternion) { const i = J[name] * 4, wq = this.animator.wq; this.group.getWorldQuaternion(out); return out.multiply(_q.set(wq[i], wq[i + 1], wq[i + 2], wq[i + 3])); }
  /** model space (body heights, the space poses and bone positions are in) -> world. For a ragdoll solver: invert it to bring world-space bodies back into a Pose. */
  modelMatrix(out: THREE.Matrix4) { this.rig.updateWorldMatrix(true, false); return out.copy(this.rig.matrixWorld); }
  /**
   * An empty Object3D that rides on a bone (or on the weapon): parent props to it (a bandage, a can, a cigarette).
   * Its space is the bone's: origin at the joint, units of body heights, so a prop sized 0.05 is a twentieth of the body.
   */
  socket(name: SocketName): THREE.Object3D {
    const i = name === 'weapon' ? -1 : J[name]; let s = this.sockets.find((k) => k.i === i);
    if (!s) { s = { i, o: new THREE.Object3D() }; s.o.name = 'socket_' + name; this.rig.add(s.o); this.sockets.push(s); this.placeSockets(); }
    return s.o;
  }

  /**
   * Hand the bones to a physics solver: `pose` holds one local rotation per bone and the pelvis position, in model
   * space (see rig/skeleton.ts: makePose, localFromWorld). blend 0..1 fades between animation and ragdoll, so a
   * knock-down can ease in and a get-up can ease out. null (or blend 0) gives the bones back. The pose is read every
   * update, not copied: keep writing into the same object.
   */
  setRagdoll(pose: Pose | null, blend01 = 1) { this.animator.setRagdoll(pose, blend01); }
  /**
   * Play an action over whatever the body is doing, at progress t (0..1): the caller owns the clock, so a 3-second
   * bandage is setAction('bandage', elapsed / 3) every frame and setAction(null) when done (it eases in and out by
   * itself). Actions live in rig/actions.ts (registerAction adds more); unknown names are ignored.
   */
  setAction(name: string | null, t01 = 0) { this.clip = null; this.animator.setAction(name, t01); }
  /**
   * Sit. The group's origin becomes the seat surface under the hips (eyes about 0.5 heights above it) and the
   * character stops walking. 'driver' holds a wheel, 'pilot' a stick and a lever, 'gunner' keeps the weapon up with
   * legs over the sill, 'passenger' rests hands on knees. `true` is accepted for older callers: driver if the group
   * hangs under a node called seat_0 (or nothing recognisable), passenger otherwise. null / false stands up.
   */
  setSeated(kind: SeatKind | boolean | null) {
    const n = this.group.parent?.name ?? ''; let k: SeatKind | null = kind === true ? (/^seat_[1-9]/.test(n) ? 'passenger' : 'driver') : kind || null;
    if (k === 'driver') for (let o = this.group.parent; o; o = o.parent) if (o.name === 'vehicle:moto') { k = 'rider'; break; } // the vehicles call every front seat 'driver': on a motorcycle that is astride, hands on the bars
    if (k !== this.seat) { this.seat = k; if (!k) this.animator.reset(); }
  }
  /**
   * Let the character clock an action itself: play('roll_l'), play('drink_can'), play('getup_front'). `seconds`
   * defaults to the action's own length (stretched by the scale law for body moves, so a giant rolls slowly; fixed for
   * game-rule timings such as the 3.0 s bandage). When it runs out the action ends, holds its last frame (knock-downs)
   * or loops (ko_*, smoke_hold), as ACTION_INFO says. setAction() or play(null) takes over at any time.
   */
  play(name: string | null, seconds?: number) {
    const info = name ? ACTION_INFO[name] : undefined; if (!info) { this.clip = null; this.animator.setAction(null, 0); return; }
    this.clip = info.name; this.clipT = 0; this.clipFrom = -1; this.clipLen = Math.max(0.02, seconds ?? info.seconds * (info.scaled ? timeScale(this.displayHeight) : 1)); this.animator.setAction(info.name, 0, -1);
  }
  /** the action being asked for right now (by setAction, play or CharPose.action), or null */
  get action(): string | null { return this.animator.action; }
  /** A dodge roll in the direction of travel relative to facing (radians: 0 forward, + to its right, pi back) at progress t01: picks roll_f / roll_r / roll_b / roll_l. */
  setRoll(dir: number, t01: number) { this.setAction(rollAction(dir), t01); }
  /**
   * The weapon has been knocked out of the hands: it disappears at once (the game spawns the real one where
   * weaponPoint('grip') was), the arm is flung open (unless `react` is false) and the figure carries on empty-handed,
   * fists up, until rearm() (or CharPose.armed = true, or setWeapon() to a different weapon).
   */
  disarm(react = true) { if (!this.animator.armed) return; this.animator.setArmed(false); if (react) this.play('disarm'); }
  rearm() { this.animator.setArmed(true); }
  /** world position of the mouth: where a puff of smoke, a burp or a spit starts */
  mouth(out: THREE.Vector3) { const a = this.animator, i = J.head; out.set(MOUTH[0], MOUTH[1], MOUTH[2]).applyQuaternion(_q.set(a.wq[i * 4], a.wq[i * 4 + 1], a.wq[i * 4 + 2], a.wq[i * 4 + 3])); out.x += a.wp[i * 3]; out.y += a.wp[i * 3 + 1]; out.z += a.wp[i * 3 + 2]; this.rig.updateWorldMatrix(true, false); return out.applyMatrix4(this.rig.matrixWorld); }
  /** world direction the face points (unit): the way breath leaves the mouth */
  mouthDir(out: THREE.Vector3) { this.boneQuaternion('head', _q); return out.set(0, -0.12, -1).normalize().applyQuaternion(_q); }
  /** world position of whatever a hand is holding (the can, the knife): the centre of the prop, or of the palm when the hand is empty. Spawn a thrown thing here on 'release'. */
  heldPoint(out: THREE.Vector3, hand: 'l' | 'r' = 'r') { const i = hand === 'r' ? 1 : 0, m = this.held[i] >= 0 ? this.props[this.held[i]] : null; this.rig.updateWorldMatrix(true, false); if (m) out.copy(m.position); else this.palm(i, out); return out.applyMatrix4(this.rig.matrixWorld); }
  /** How much bandage is on the left forearm, 0..1. While the bandage action plays this follows it; afterwards a finished bandage stays on and an interrupted one unravels. setBandage(0) takes it off, setBandage(x) pins it, setBandage(null) hands it back. */
  get bandage(): number { return this.wrap; }
  setBandage(amount: number | null) { this.wrapHeld = amount !== null; if (amount !== null) this.wrap = Math.max(0, Math.min(1, amount)) || 0; }
  /** Pull a hand to a world-space point (a door handle, a wheel rim, another player's wrist). weight 0, or null, lets go. Wins over weapon grips and actions. */
  setHandTarget(hand: 'l' | 'r', world: THREE.Vector3 | null, weight = 1) { const i = hand === 'r' ? 1 : 0; if (world) this.handT[i].copy(world); this.handW[i] = world ? Math.max(0, Math.min(1, weight)) || 0 : 0; if (!this.handW[i]) this.animator.setHand(i === 1, 0, 0, 0, 0); }

  update(dt: number, p: CharPose) {
    const g = this.group; g.visible = p.alive && !p.hidden; if (!(dt > 0 && dt < 1e9)) dt = 0; // a frame that is not a length of time (NaN, negative) is no frame
    const ph = p.h > 0 && p.h < 1e9 ? p.h : this.goalH; this.goalH = ph; // a height that is not a size (NaN, Infinity, zero) is ignored: one bad packet must not blank the body for good
    if (!g.visible) { this.shownH = ph; this.vel = 0; this.lastParent = undefined; if (!this.wrapHeld) this.wrap = 0; this.clip = null; this.animator.setAction(null, 0); return; } // dead or hidden: whatever it was doing is over, and the bandage goes with the body
    const had = this.weaponIdx; this.setWeapon(p.weapon); if (this.weaponIdx !== had && had >= 0 && p.armed === undefined) this.animator.setArmed(true); // a different weapon in the hand is a weapon in the hand
    if (p.armed !== undefined) this.animator.setArmed(p.armed);
    if (p.action !== undefined) { this.clip = null; this.animator.setAction(p.action, p.actionT ?? 0); }
    else if (this.clip !== null) { // an action on the character's own clock
      const info = ACTION_INFO[this.clip], from = this.clipFrom; let t = this.clipT + dt / this.clipLen;
      if (t >= 1 && info.after === 'loop') t -= Math.floor(t); else if (t > 1) t = 1;
      // the animator is told where the clock was, so every mark between there and here is reported once however long the frame was; a clip
      // that is over still gets its last frame (t = 1, and the marks up to it) before it is let go
      if (from >= 1 && info.after === 'end') { this.clip = null; this.animator.setAction(null, 0); } else { this.clipT = this.clipFrom = t; this.animator.setAction(this.clip, t, from); }
    }
    // springy growth: overshoot, wobble, settle
    const k = 90, damp = 9, sdt = Math.min(dt, 0.05); this.vel += ((ph - this.shownH) * k - this.vel * damp) * sdt; this.shownH += this.vel * sdt;
    if ((Math.abs(ph - this.shownH) < ph * 0.002 && Math.abs(this.vel) < ph * 0.01) || !(Math.abs(this.shownH) < 1e9 && Math.abs(this.vel) < 1e12)) { this.shownH = ph; this.vel = 0; }
    const h = Math.max(0.02, this.shownH); this.displayHeight = h;
    const squash = 1 + Math.max(-0.25, Math.min(0.25, (this.vel / Math.max(h, 0.01)) * 0.06));
    this.rig.scale.set(h / squash, h * squash, h / squash);

    // how the body moved since last time, in its own axes (x = to its right, z = backwards)
    const inp = this.inp, par = g.parent, free = par === null || (par as THREE.Scene).isScene === true, yaw = this.yaw(); let mx = 0, mz = 0, turn = 0;
    if (par !== this.lastParent) { this.lastParent = par; this.animator.reset(); } // spawned, re-parented (in or out of a vehicle) or back from hidden: start clean
    else if (p.inPlace) { const v = p.speed01 * playerSpeed(h) * dt, d = p.moveDir ?? 0; mx = v * Math.sin(d); mz = -v * Math.cos(d); }
    else if (free) { const dx = g.position.x - this.lastX, dz = g.position.z - this.lastZ, c = Math.cos(yaw), s = Math.sin(yaw); mx = dx * c - dz * s; mz = dx * s + dz * c; turn = wrapPi(yaw - this.lastYaw); }
    this.lastX = g.position.x; this.lastZ = g.position.z; this.lastYaw = yaw;
    inp.dt = dt > 0 ? dt : 0; inp.h = h; inp.moveX = mx; inp.moveZ = mz; inp.turn = turn; inp.pitch = p.pitch; inp.cover = p.cover; inp.peek = p.peek ? (p.peekSide ?? -1) : 0;
    inp.sneak = p.sneak === undefined ? -1 : p.sneak ? 1 : 0; inp.weapon = this.wrig; inp.seat = this.seat; inp.steer = p.steer ?? 0; inp.block = p.blocked ?? 0;
    inp.lean = p.lean ?? 0; inp.aimYaw = p.aimYaw ?? 0; inp.stickX = p.stickX ?? 0; inp.stickY = p.stickY ?? 0; inp.collective = p.collective ?? 0.3;
    if (this.handW[0] > 0 || this.handW[1] > 0) { // world-space hand targets -> model space, every frame because the body moves under them
      this.rig.updateWorldMatrix(true, false); _m.copy(this.rig.matrixWorld).invert();
      for (let i = 0; i < 2; i++) if (this.handW[i] > 0) { _v.copy(this.handT[i]).applyMatrix4(_m); this.animator.setHand(i === 1, _v.x, _v.y, _v.z, this.handW[i]); }
    }
    this.animator.update(inp);
    // the bandage on the arm: follows the wrap while it is being wound; a finished one stays, a part-done one unravels
    const an = this.animator, winding = an.playing !== null && an.playing.name === 'bandage';
    if (!this.wrapHeld) { if (winding) this.wrap = Math.max(this.wrap < 1 ? this.wrap : 0, an.out.wrap); else if (this.wrap < 1 && this.wrap > 0) this.wrap = Math.max(0, this.wrap - dt * 1.6); }
    this.pose();
    const steps = an.steps; if (steps && this.onStep) { if (steps & 1) this.onStep(); if (steps & 2) this.onStep(); }
    if (an.evN > 0 && this.onEvent && an.action !== null) for (let i = 0; i < an.evN; i++) this.onEvent(an.action, an.events[i]);

    const op = p.protectedNow ? 0.45 + 0.25 * Math.sin(performance.now() * 0.02) : 1;
    for (let i = 0; i < this.materials.length; i++) { const m = this.materials[i]; m.transparent = op < 1; m.opacity = op; }
  }

  /** copy the animator's pose into the things three.js draws */
  private pose() {
    const a = this.animator; skinMatrices(a.wp, a.wq, this.skel.m);
    this.weapon.visible = a.weaponShown; this.weapon.position.set(a.weaponP[0], a.weaponP[1], a.weaponP[2]); this.weapon.quaternion.set(a.weaponQ[0], a.weaponQ[1], a.weaponQ[2], a.weaponQ[3]);
    if (this.sockets.length) this.placeSockets();
    this.placeProps();
  }
  /** model-space centre of a palm (0 = left, 1 = right) */
  private palm(i: number, out: THREE.Vector3) { const a = this.animator, h = i ? J.hand_r : J.hand_l; out.set(0, -PALM, 0).applyQuaternion(_q.set(a.wq[h * 4], a.wq[h * 4 + 1], a.wq[h * 4 + 2], a.wq[h * 4 + 3])); out.x += a.wp[h * 3]; out.y += a.wp[h * 3 + 1]; out.z += a.wp[h * 3 + 2]; return out; }
  private propMesh(k: number): THREE.Mesh { // made on first use: most characters never smoke
    let m = this.props[k]; if (!m) { m = this.props[k] = this.extra(propGeometry(PROP_NAMES[k]), 2, 'prop_' + PROP_NAMES[k]); } return m;
  }
  /** Put what the hands hold into them: the props of the action that is playing, where and which way up the action says. */
  private placeProps() {
    const a = this.animator, o = a.out, info = a.action !== null ? a.playing : null, t = a.playT, c = J.chest * 4; let smoke: THREE.Mesh | null = null, fire: THREE.Mesh | null = null;
    for (let k = 0; k < this.props.length; k++) { const m = this.props[k]; if (m) m.visible = false; } this.held[0] = this.held[1] = -1;
    if (info !== null) for (let n = 0; n < info.props.length; n++) {
      const pr = info.props[n]; if (t < pr.from || t >= pr.to) continue;
      const k = PROP_INDEX[pr.prop], m = this.propMesh(k), i = pr.hand, off = i ? o.offR : o.offL, ax = i ? o.axisR : o.axisL; m.visible = true; this.held[i] = k;
      this.palm(i, m.position); _q.set(a.wq[c], a.wq[c + 1], a.wq[c + 2], a.wq[c + 3]); m.position.add(_v.set(off[0], off[1], off[2]).applyQuaternion(_q)); // (palm() borrows _q: set it after)
      _v.set(ax[0], ax[1], ax[2]); if (_v.lengthSq() > 1e-4) _v.applyQuaternion(_q).normalize(); else { const h = (i ? J.hand_r : J.hand_l) * 4; _v.set(0, -1, 0).applyQuaternion(_q.set(a.wq[h], a.wq[h + 1], a.wq[h + 2], a.wq[h + 3])); }
      if (pr.prop === 'cigarette') { // in the lips it belongs to the head, not the hand
        smoke = m; const hd = J.head, k = o.lips;
        if (k > 0) { _q.set(a.wq[hd * 4], a.wq[hd * 4 + 1], a.wq[hd * 4 + 2], a.wq[hd * 4 + 3]); _w.set(MOUTH[0], MOUTH[1], MOUTH[2]).applyQuaternion(_q); _w.x += a.wp[hd * 3]; _w.y += a.wp[hd * 3 + 1]; _w.z += a.wp[hd * 3 + 2]; m.position.lerp(_w, k); _v.lerp(_w.set(LIPS[0], LIPS[1], LIPS[2]).applyQuaternion(_q), k).normalize(); }
      } else if (pr.prop === 'lighter') fire = m;
      m.quaternion.setFromUnitVectors(UP, _v);
    }
    // ember on the end of the cigarette, flame on the lighter: the same glowing material, as bright as the action says
    const lit = smoke !== null && o.glow > 0.02, burning = fire !== null && o.flame > 0.02;
    if (lit || burning) this.materials[3].emissiveIntensity = 1.2 + 3.2 * Math.max(lit ? o.glow : 0, burning ? o.flame : 0);
    if (lit) { const e = this.ember ??= this.extra(propGeometry('ember'), 3, 'prop_ember'); e.visible = true; e.quaternion.copy(smoke!.quaternion); e.position.copy(smoke!.position).add(_v.set(0, CIG_LEN, 0).applyQuaternion(e.quaternion)); e.scale.setScalar(0.85 + 0.5 * o.glow); } else if (this.ember) this.ember.visible = false;
    if (burning) { const f = this.flame ??= this.extra(propGeometry('flame'), 3, 'prop_flame'); f.visible = true; f.quaternion.identity(); f.position.copy(fire!.position).add(_v.set(0, WICK, 0).applyQuaternion(fire!.quaternion)); f.scale.set(1, 0.4 + 0.8 * o.flame, 1); } else if (this.flame) this.flame.visible = false;
    // the bandage rides on the left forearm; its loose end runs to the roll while that is in the other hand
    if (this.wrap > 0 || this.strip?.visible) {
      const s = this.strip ??= this.extra(makeBandageStrip(), 2, 'prop_bandage'), f = J.forearm_l, roll = this.held[1] === PROP_INDEX.roll ? this.props[PROP_INDEX.roll] : null; s.visible = this.wrap > 0;
      s.position.set(a.wp[f * 3], a.wp[f * 3 + 1], a.wp[f * 3 + 2]); s.quaternion.set(a.wq[f * 4], a.wq[f * 4 + 1], a.wq[f * 4 + 2], a.wq[f * 4 + 3]);
      if (roll) _w.copy(roll.position).sub(s.position).applyQuaternion(_q.copy(s.quaternion).invert()); // the roll, in the forearm's frame
      if (s.visible) setBandageStrip(s.geometry, this.wrap, roll !== null && this.wrap < 1, _w.x, _w.y, _w.z);
    }
  }
  private placeSockets() {
    const a = this.animator;
    for (let k = 0; k < this.sockets.length; k++) {
      const s = this.sockets[k], i = s.i;
      if (i < 0) { s.o.position.set(a.weaponP[0], a.weaponP[1], a.weaponP[2]); s.o.quaternion.set(a.weaponQ[0], a.weaponQ[1], a.weaponQ[2], a.weaponQ[3]); }
      else { s.o.position.set(a.wp[i * 3], a.wp[i * 3 + 1], a.wp[i * 3 + 2]); s.o.quaternion.set(a.wq[i * 4], a.wq[i * 4 + 1], a.wq[i * 4 + 2], a.wq[i * 4 + 3]); }
    }
  }
  /** heading of the group about Y, whichever way it was set (rotation.y or a quaternion) */
  private yaw() { const q = this.group.quaternion; return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)); }

  dispose() { this.mesh.geometry.dispose(); this.skel.dispose(); this.strip?.geometry.dispose(); for (const m of this.materials) m.dispose(); } // weapon and prop geometries and the clay textures are shared: left alone
  /** One more mesh under the rig, hidden until something shows it. Down here on purpose: nothing above this line, in the per-frame path, creates anything (a test reads the source to make sure). */
  private extra(g: THREE.BufferGeometry, mat: number, name: string): THREE.Mesh { const m = new THREE.Mesh(g, this.materials[mat]); m.name = name; m.castShadow = true; m.visible = false; this.rig.add(m); return m; }
}
