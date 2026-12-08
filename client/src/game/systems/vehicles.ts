/**
 * Rigid-body vehicles, client half (Build 3). Everything here does nothing while CONFIG.features.chassis is off: then
 * Game draws its v1 taxi for every vehicle and predicts with stepVehicle.
 *
 *   views        every taxi, car and motorcycle the server sends with a body (VSnap.q) gets its own model
 *                (createVehicle(kind)) in place of Game's taxi, held and posed here: position and full orientation,
 *                the front wheels at VSnap.sa, wheels spinning with the speed and, where the quality preset allows,
 *                each wheel pressed to the road the simulation's wheel stands on (wheelTelemetry on the drawn pose).
 *                Helicopters are Build 4's.
 *   prediction   my vehicle while I sit in seat 0: the exact state in MeSnap.vs is unpacked and the unacknowledged
 *                commands are replayed with stepChassis, the function the server runs; every 30 Hz tick the command
 *                just sent is stepped. Its surroundings are what the server treats as fixed for that step: resting
 *                vehicles nobody drives (VF.asleep) as boxes, and characters on foot heavy enough to stop it
 *                (solidFor) as cylinders. That makes the prediction exact up to the first touch of another vehicle,
 *                and NOT through it: the server wakes a resting vehicle before a moving one reaches it
 *                (vehicles.wakeReach) and resolves every touching pair itself, both masses counted (its pair pass,
 *                which no client runs). From that tick on the prediction is off (measured against a real server
 *                Match: 0.68 m at most at 3 commands of latency) until the next snapshots correct it (determinism
 *                rule 8): a correction is blended out (VEH_VIEW.errorRate), a large one snaps. In any other seat
 *                nothing is predicted: the rider is where the vehicle is.
 *   camera       inside a ground vehicle (any seat) a chase camera that follows the vehicle, with free look that
 *                swings back behind it; V toggles a cockpit view from the rider's seat.
 *   crashes      `vhit`: sparks and a crunch at the point, dents on the side that was hit, a camera shake when it is my
 *                vehicle; smoke from a vehicle below VEH_VIEW.smoke.below of its hit points; fire and black smoke on a
 *                wreck (VF.wreck); a puff where a wreck is cleared (`veh-` c 1). Skid marks under a sliding wheel.
 *   deploy       while a vehicle kit is the selected bag item and I am on foot: a ghost of the vehicle where it would
 *                land (deployPose, the rule the server applies), green when the spot is free and red with the reason
 *                when the server would refuse; frozen during the deploy channel; the vehicle unfolds when it arrives
 *                (`veh+`). The server's own refusal (`deny`, a = 'item') is shown for VEH_VIEW.denySeconds.
 *   HUD          the dashboard while I drive (panels/vehicles.tsx) and the deploy prompt.
 *
 * The server decides everything: this file never damages, spawns or seats anything. It draws what snapshots and
 * events say, and predicts only my own vehicle, which the next snapshot corrects.
 */
import * as THREE from 'three';
import {
  CONFIG, DT, F, VF, VEHICLE_KINDS, DENY, INV_KINDS, CHANNEL_KINDS, CHASSIS_N, WHEEL_STRIDE,
  chassisDef, unpackChassis, stepChassis, driveInput, chassisBox, wheelTelemetry, solidFor, actorCyl, deployPose, newBody, newStepOut,
  type ChassisState, type ChassisDef, type DriveInput, type PhysEnv, type ObstacleBox, type ActorCyl, type GroundKind,
  type InputCmd, type Snapshot, type VSnap, type GameEvent,
} from '@dr/shared';
import type { GameCtx, GameSystem, HudSlices } from '../system';
import { createVehicle } from '../../vehicles/factory';
import { DIMS, type VehicleDims } from '../../vehicles/dims';
import { PlacementGhost } from '../../vehicles/Deploy';
import type { VehicleView, DamageState, WheelState } from '../../vehicles/view';
import { VehicleFx } from '../../vehicles/fx';
import { type BodySample, type BodyPose, newPose, sampleOf, interpPose, chassisPoint, modelOrigin, wheelCompression, headingOf, nlerpQ } from '../../vehicles/pose';
import { VEH_VIEW, VEH_QUALITY, DENY_WORDS, KIND_WORDS } from '../../config/vehicles';
import { audio } from '../../audio/Audio';

/** The dashboard while I drive (seat 0 of a ground vehicle). Absent otherwise. */
export interface VehHud { kind: string; mph: number; throttle: number; gear: string; engine: boolean; lights: boolean; hand: boolean; health: number }
/**
 * The deploy prompt: what the kit makes, whether the spot works and why not, whether moving elsewhere would help (the
 * spot is taken, walled in or indoors; not when I am too big, carry none or there are too many vehicles), the INV_KINDS
 * kit it was worked out for (the panel draws it only while that kit is still the bag's selection), and the channel's
 * progress (-1 = not deploying). Absent: no kit in hand.
 */
export interface DeployHud { what: string; kind: string; ok: boolean; why: string; move: boolean; kit: number; progress: number }
declare module '../system' { interface HudSlices { veh?: VehHud; deploy?: DeployHud } }

const on = () => CONFIG.features.chassis;
const GROUND: readonly GroundKind[] = ['taxi', 'car', 'moto'];
/** VSnap -> the ground kind it is, or null (helicopter, or a v1 vehicle without a body). */
const groundKind = (v: VSnap): GroundKind | null => { const k = VEHICLE_KINDS[v.k ?? 0]; return v.q && k !== 'heli' ? (k as GroundKind) : null; };
const KIT_KIND: Readonly<Record<number, GroundKind>> = { [INV_KINDS.indexOf('kitCar')]: 'car', [INV_KINDS.indexOf('kitMoto')]: 'moto' };
const DEPLOY_CH = CHANNEL_KINDS.indexOf('deploy');
/** Refusals that moving somewhere else can cure. */
const MOVE_CURES = new Set(['occupied', 'blocked', 'indoors']);
const TICK_MS = DT * 1000;

interface Rec {
  id: number; kind: GroundKind; def: ChassisDef; dims: VehicleDims; view: VehicleView;
  buf: BodySample[]; pose: BodyPose; f: number; hp: number; hpMax: number;
  wheels: WheelState[]; dmg: DamageState; unfold: number; smokeAcc: number; spPrev: number; brake: number;
  skid: Float64Array; skidOn: Uint8Array; // last mark point per wheel (x, y, z) and whether a mark is being laid
}
interface Pose7 { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number }
const p7 = (): Pose7 => ({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 });
const copy7 = (d: Pose7, s: Pose7) => { d.x = s.x; d.y = s.y; d.z = s.z; d.qx = s.qx; d.qy = s.qy; d.qz = s.qz; d.qw = s.qw; return d; };
const blankState = (): ChassisState => ({ ...newBody(), steer: 0, w0: 0, w1: 0, w2: 0, w3: 0, still: 0, flip: 0, engine: false });

// scratch (single thread)
const TELE = new Float32Array(4 * WHEEL_STRIDE);
const ZERO: DriveInput = { throttle: 0, steer: 0, hand: false };
const DI: DriveInput = { throttle: 0, steer: 0, hand: false };
const OUT = newStepOut();
const V3 = { x: 0, y: 0, z: 0 }, O3 = { x: 0, y: 0, z: 0 };
const QA = new THREE.Quaternion(), QB = new THREE.Quaternion(), QI = new THREE.Quaternion();
const VA = new THREE.Vector3(), VB = new THREE.Vector3();
const LOOK = { x: 0, y: 0 };
const DPOSE = { x: 0, y: 0, z: 0, yaw: 0 };

export class Vehicles implements GameSystem {
  readonly id = 'vehicles';
  private recs = new Map<number, Rec>();
  private fx: VehicleFx | null = null;
  private scene: THREE.Scene | null = null;
  private unfoldIds = new Set<number>();
  // ---- my vehicle
  private inVeh = -1; private seat = 0; private alive = false;
  private exact = false; private st = blankState(); private def: ChassisDef | null = null; private kind: GroundKind = 'taxi';
  private prev = p7(); private cur = p7(); private err = { x: 0, y: 0, z: 0, q: new THREE.Quaternion() }; private tickAt = 0;
  private corr = 0; // size of the latest corrections (m), decaying: the debug overlay's measure of how well prediction agrees
  private lastThrottle = 0; private lastHand = false; private lastYaw = 0;
  private others: ObstacleBox[] = []; private actors: ActorCyl[] = []; private boxPool: ObstacleBox[] = []; private cylPool: ActorCyl[] = [];
  private env: PhysEnv | null = null;
  // ---- camera
  private orbitYaw = 0; private orbitPitch = 0; private lookAt = 0; private cockpit = false; private camDist = 6; private shake = 0; private shakeT = 0; private hidden = -1;
  // ---- deploy
  private bagSel = -1; private ghosts: Partial<Record<GroundKind, PlacementGhost>> = {}; private ghostKind: GroundKind | null = null;
  private ghostAt = 0; private ghostOk = false; private ghostWhy = ''; private ghostMove = false; private ghostFor = -1; private chanLeft = -1; private chanTotal = 1;
  private denyText = ''; private denyMove = false; private denyUntil = 0; private bagN: readonly number[] = [];
  private dEnv: PhysEnv | null = null; private dOthers: ObstacleBox[] = []; private dActors: ActorCyl[] = [];

  // ------------------------------------------------------------------ lifecycle
  private g: GameCtx | null = null;
  start(g: GameCtx) { this.reset(); this.g = g; this.scene = g.scene; this.makeFx(g); }
  dispose() { this.fx?.dispose(); this.fx = null; for (const k of GROUND) { this.ghosts[k]?.dispose(); } this.ghosts = {}; this.reset(); this.scene = null; this.g = null; }
  quality(g: GameCtx) { this.fx?.dispose(); this.makeFx(g); }
  private makeFx(g: GameCtx) { if (!on()) return; const q = VEH_QUALITY[g.quality]; this.fx = new VehicleFx(q.particles, q.skids); g.scene.add(this.fx.group); }
  private reset() {
    this.recs.clear(); this.unfoldIds.clear(); this.inVeh = -1; this.seat = 0; this.exact = false; this.def = null; this.alive = false;
    this.orbitYaw = this.orbitPitch = 0; this.cockpit = false; this.shake = 0; this.hidden = -1; this.bagSel = -1; this.ghostKind = null; this.chanLeft = -1; this.denyText = ''; this.err.x = this.err.y = this.err.z = 0; this.err.q.identity();
  }

  // ------------------------------------------------------------------ snapshots: views and buffers
  snapshot(g: GameCtx, s: Snapshot) {
    if (!on()) return;
    const seen = new Set<number>();
    for (const v of s.v) {
      const kind = groundKind(v); if (!kind) continue;
      seen.add(v.i);
      let r = this.recs.get(v.i);
      if (r && r.kind !== kind) { this.recs.delete(v.i); r = undefined; }
      if (!r) r = this.make(g, v, kind);
      r.buf.push(sampleOf(s.time, v, r.def.ride)); if (r.buf.length > 12) r.buf.shift();
      r.f = v.f; r.hp = v.hp ?? r.hp;
    }
    for (const id of [...this.recs.keys()]) if (!seen.has(id)) this.recs.delete(id); // Game already took the vehicle and its view away
    const me = s.p.find((p) => p.i === g.you); this.alive = !!me && !!(me.f & F.alive);
    // Game calls `reconcile` only until one system owns it: on foot with move2 on, movement does, so mine never hears that I
    // got out. The snapshot hook reaches every system: out of my vehicle here (else the chase camera and dashboard stay on it).
    if (this.inVeh >= 0 && (!me || me.vh !== this.inVeh)) this.leave(g);
    if (me) { this.chanLeft = me.ch && me.ch[0] === DEPLOY_CH ? me.ch[1] : -1; }
    if (s.me) this.bagN = s.me.bag ?? [];   // the server's counts: a kit used up hides its ghost at once, before the bag's selection moves on
    this.fillEnv(g, s);
  }
  private make(g: GameCtx, v: VSnap, kind: GroundKind): Rec {
    const view = createVehicle(kind); g.setVehicleView(v.i, view); g.holdVehicle(v.i, true);
    const def = chassisDef(kind), dims = DIMS[kind];
    const r: Rec = { id: v.i, kind, def, dims, view, buf: [], pose: newPose(), f: v.f, hp: v.hp ?? 0, hpMax: def.t.hp, wheels: dims.wheels.map(() => ({ compression: dims.suspension.rest, steer: 0, spin: 0, slip: 0, contact: true })),
      dmg: { front: 0, rear: 0, left: 0, right: 0 }, unfold: 1, smokeAcc: 0, spPrev: v.sp, brake: 0, skid: new Float64Array(dims.wheels.length * 3), skidOn: new Uint8Array(dims.wheels.length) };
    if (this.unfoldIds.delete(v.i)) { r.unfold = 0; view.setDeploy(0); }
    this.recs.set(v.i, r); return r;
  }
  /** The fixed surroundings of my vehicle's step, as the server builds them: resting undriven vehicles, and characters on foot that are solid for it. */
  private fillEnv(g: GameCtx, s: Snapshot) {
    if (!g.world) return;
    const env = (this.env ??= { world: g.world, destroyed: g.destroyed, others: this.others, actors: this.actors }); env.world = g.world; env.destroyed = g.destroyed;
    const mine = this.inVeh; let n = 0;
    for (const v of s.v) {
      if (v.i === mine || !(v.f & VF.asleep) || v.dr >= 0) continue;
      const kind = groundKind(v); if (!kind) continue;
      const b = this.boxPool[n] ??= { id: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0 };
      chassisBox(v.i, bodyOf(v), chassisDef(kind), b); this.others[n++] = b;
    }
    this.others.length = n; n = 0;
    const mass = this.def?.mass ?? 0;
    for (const p of s.p) {
      if (p.i === g.you || !(p.f & F.alive) || p.vh >= 0 || !this.def || !solidFor(p.h, mass)) continue;
      const c = this.cylPool[n] ??= { id: 0, x: 0, y: 0, z: 0, r: 0, h: 0 };
      this.actors[n++] = actorCyl(p.i, p.x, 0, p.z, p.h, c);
    }
    this.actors.length = n; if (n > 1) this.actors.sort((a, b) => a.id - b.id);
  }

  // ------------------------------------------------------------------ prediction of my vehicle
  reconcile(g: GameCtx, s: Snapshot, pending: readonly InputCmd[]): boolean {
    if (!on()) return false;
    const ps = s.p.find((p) => p.i === g.you);
    const v = ps && ps.vh >= 0 ? s.v.find((q) => q.i === ps.vh) : undefined; const kind = v ? groundKind(v) : null;
    if (!ps || !v || !kind) { this.leave(g); return false; }
    if (this.inVeh !== ps.vh) { this.leave(g); this.orbitYaw = this.orbitPitch = 0; }
    this.inVeh = ps.vh; this.seat = ps.se ?? 0; this.kind = kind;
    if (this.seat > 0) { this.exact = false; this.def = chassisDef(kind); g.me.x = ps.x; g.me.z = ps.z; return true; } // a passenger: nothing to predict
    const vs = s.me?.vs;
    if (!Array.isArray(vs) || vs.length < CHASSIS_N) { this.exact = false; return false; }
    const had = this.exact; const old = had ? copy7(OLD, this.cur) : null;
    this.def = chassisDef(kind); this.fillEnv(g, s);
    unpackChassis(this.st, vs);
    for (let i = 0; i < pending.length; i++) stepChassis(this.st, this.def, driveInput(pending[i], DI), this.env!, OUT);
    this.exact = true; take7(this.cur, this.st);
    if (old) {
      const dx = this.cur.x - old.x, dy = this.cur.y - old.y, dz = this.cur.z - old.z; this.corr = Math.max(this.corr * 0.9, Math.hypot(dx, dy, dz));
      if (Math.hypot(dx + this.err.x, dy + this.err.y, dz + this.err.z) > VEH_VIEW.snapError) { copy7(this.prev, this.cur); this.err.x = this.err.y = this.err.z = 0; this.err.q.identity(); }
      else {
        // the state before the last step moves with the corrected one, and the difference is drawn as an error that blends out
        this.prev.x += dx; this.prev.y += dy; this.prev.z += dz; this.err.x -= dx; this.err.y -= dy; this.err.z -= dz;
        QA.set(this.cur.qx, this.cur.qy, this.cur.qz, this.cur.qw).multiply(QB.set(old.qx, old.qy, old.qz, old.qw).invert()); // delta = new * old^-1
        QB.set(this.prev.qx, this.prev.qy, this.prev.qz, this.prev.qw).premultiply(QA); this.prev.qx = QB.x; this.prev.qy = QB.y; this.prev.qz = QB.z; this.prev.qw = QB.w;
        this.err.q.multiply(QA.invert());
      }
    } else { copy7(this.prev, this.cur); this.err.x = this.err.y = this.err.z = 0; this.err.q.identity(); }
    g.me.x = this.st.px; g.me.z = this.st.pz;
    return true;
  }
  predict(g: GameCtx, cmd: InputCmd): boolean {
    if (!on() || this.inVeh < 0) return false;
    if (this.seat > 0) return true;
    if (!this.exact || !this.def || !this.env) return false;
    copy7(this.prev, this.cur);
    stepChassis(this.st, this.def, driveInput(cmd, DI), this.env, OUT);
    take7(this.cur, this.st); this.tickAt = performance.now();
    g.me.x = this.st.px; g.me.z = this.st.pz;
    return true;
  }
  input(_g: GameCtx, cmd: InputCmd) { this.lastThrottle = cmd.throttle; this.lastHand = cmd.brake; this.lastYaw = cmd.yaw; }
  private leave(g: GameCtx) {
    if (this.hidden >= 0) { const r = this.recs.get(this.inVeh); r?.view.setSeatHidden(this.hidden, false); this.hidden = -1; }
    if (this.inVeh >= 0) this.cockpit = false;
    this.inVeh = -1; this.seat = 0; this.exact = false; void g;
  }

  // ------------------------------------------------------------------ events
  event(g: GameCtx, e: GameEvent): boolean | void {
    if (!on()) return;
    if (e.k === 'veh+') { const r = this.recs.get(e.v.i); if (r) { r.unfold = 0; r.view.setDeploy(0); } else this.unfoldIds.add(e.v.i); }
    else if (e.k === 'veh-') { const r = this.recs.get(e.i); if (r && e.c === 1 && this.fx) for (let i = 0; i < 14; i++) this.fx.puff(r.pose.x, r.pose.y + 0.4, r.pose.z, true, VEH_VIEW.smoke.life * 1.5, VEH_VIEW.smoke.rise); }
    else if (e.k === 'vhit') { this.impact(g, e.x, e.y, e.z, e.s); return true; }
    else if (e.k === 'deny' && e.a === 'item' && (this.kitKind() || this.chanLeft >= 0)) { this.denyText = DENY_WORDS[DENY[e.r]] ?? 'NO'; this.denyMove = MOVE_CURES.has(DENY[e.r]); this.denyUntil = performance.now() + VEH_VIEW.denySeconds * 1000; }
    else if (e.k === 'chan' && e.i === g.you && e.c === DEPLOY_CH) this.chanTotal = Math.max(1, e.t);
  }
  /** Sparks, a crunch, dents on the side of every vehicle the point touches, and a shake when it is mine. */
  private impact(g: GameCtx, x: number, y: number, z: number, speed: number) {
    const V = VEH_VIEW; const share = VEH_QUALITY[g.quality].particles / VEH_QUALITY.high.particles;
    this.fx?.sparks(x, y, z, Math.min(V.sparks.max, Math.round(speed * V.sparks.perMps * share)), V.sparks.speed * Math.min(2, 0.4 + speed / 12), V.sparks.life);
    audio.play('crashCrunch', { x, y, z, strength: Math.min(1, speed / 20) });
    for (const r of this.recs.values()) {
      const p = r.pose; QA.set(p.qx, p.qy, p.qz, p.qw).invert(); VA.set(x - p.x, y - p.y, z - p.z).applyQuaternion(QA);
      const hx = r.def.hx, hz = r.def.hz; if (Math.abs(VA.x) > hx + 1.2 || Math.abs(VA.z) > hz + 1.2 || Math.abs(VA.y) > 2.5) continue;
      const add = speed / V.dentPerMps;
      if (Math.abs(VA.z) / hz > Math.abs(VA.x) / hx) { if (VA.z < 0) r.dmg.front = Math.min(1, r.dmg.front + add); else r.dmg.rear = Math.min(1, r.dmg.rear + add); }
      else if (VA.x > 0) r.dmg.right = Math.min(1, r.dmg.right + add); else r.dmg.left = Math.min(1, r.dmg.left + add);
      r.view.setDamage(r.dmg);
      if (r.id === this.inVeh && this.alive) this.shake = Math.min(V.shake.max, this.shake + speed * V.shake.perMps);
    }
  }

  // ------------------------------------------------------------------ frame
  update(g: GameCtx, dt: number) {
    if (!on()) return;
    const rt = g.renderTime(), now = performance.now(), q = VEH_QUALITY[g.quality];
    // the look of this frame belongs to the vehicle camera while I sit in one: it orbits, then swings back behind
    if (this.inVeh >= 0 && this.alive) {
      g.lookDelta(LOOK, true);
      if (LOOK.x !== 0 || LOOK.y !== 0) { this.orbitYaw -= LOOK.x; this.orbitPitch = Math.max(-VEH_VIEW.chase.maxPitch, Math.min(VEH_VIEW.chase.maxPitch, this.orbitPitch - LOOK.y)); this.lookAt = now; }
      else if (now - this.lookAt > VEH_VIEW.chase.returnAfter * 1000 && !this.cockpit) { const k = Math.exp(-dt * VEH_VIEW.chase.returnRate); this.orbitYaw = wrap(this.orbitYaw) * k; this.orbitPitch *= k; }
      if (g.pressed('view')) this.cockpit = !this.cockpit;
    }
    const ek = Math.exp(-dt * VEH_VIEW.errorRate); this.err.x *= ek; this.err.y *= ek; this.err.z *= ek; this.err.q.slerp(QI, 1 - ek);
    for (const r of this.recs.values()) this.pose(g, r, rt, now, dt, q.telemetry);
    // my own seat is hidden in the cockpit view
    const want = this.inVeh >= 0 && this.cockpit && this.alive ? this.seat : -1;
    if (want !== this.hidden) { const r = this.recs.get(this.inVeh); if (this.hidden >= 0) r?.view.setSeatHidden(this.hidden, false); if (want >= 0) r?.view.setSeatHidden(want, true); this.hidden = want; }
    this.deployGhost(g, now);
    if (this.inVeh >= 0 && this.seat > 0) { const r = this.recs.get(this.inVeh); if (r) { g.me.x = r.pose.x; g.me.z = r.pose.z; } }
    this.fx?.update(dt);
  }
  /** Pose, wheels, lights, damage and smoke of one vehicle at render time (mine from the prediction). */
  private pose(g: GameCtx, r: Rec, rt: number, now: number, dt: number, telemetry: boolean) {
    const p = r.pose, mine = r.id === this.inVeh && this.exact && this.alive;
    if (mine) {
      const a = Math.min(1, Math.max(0, (now - this.tickAt) / TICK_MS));
      p.x = this.prev.x + (this.cur.x - this.prev.x) * a + this.err.x; p.y = this.prev.y + (this.cur.y - this.prev.y) * a + this.err.y; p.z = this.prev.z + (this.cur.z - this.prev.z) * a + this.err.z;
      nlerpQ(this.prev.qx, this.prev.qy, this.prev.qz, this.prev.qw, this.cur.qx, this.cur.qy, this.cur.qz, this.cur.qw, a, p);
      QA.copy(this.err.q).multiply(QB.set(p.qx, p.qy, p.qz, p.qw)); p.qx = QA.x; p.qy = QA.y; p.qz = QA.z; p.qw = QA.w;
      p.sa = this.st.steer; p.sp = fwd(this.st);
    } else if (!interpPose(r.buf, rt, p)) return;
    const d = r.dims, v = r.view, wreck = !!(r.f & VF.wreck);
    chassisPoint(p, d.com[1], r.def.ride, V3); v.setChassis(V3, { x: p.qx, y: p.qy, z: p.qz, w: p.qw });
    modelOrigin(p, r.def.ride, O3);
    // wheels: steer, spin, and the road under each one
    const n = r.wheels.length; let tn = 0;
    if (telemetry || mine) {
      const st = mine ? TST_MINE(this.st, p) : TST(p, r.kind);
      if (mine) { DI.throttle = this.lastThrottle; DI.steer = 0; DI.hand = this.lastHand; }
      tn = wheelTelemetry(st, r.def, mine ? DI : ZERO, mine && this.env ? this.env : SOLO(g), TELE);
    }
    for (let i = 0; i < n; i++) {
      const w = r.wheels[i], wd = d.wheels[i];
      w.steer = wd.steered ? p.sa : 0;
      const spin = mine ? wheelSpin(this.st, i) : p.sp / wd.radius;
      w.spin = (w.spin + spin * dt) % (Math.PI * 200);
      if (i < tn) {
        const o = i * WHEEL_STRIDE; w.contact = TELE[o + 7] !== 0;
        w.compression = wheelCompression(d, O3.x, O3.y, O3.z, p.qx, p.qy, p.qz, p.qw, TELE[o + 3], TELE[o + 4], TELE[o + 5]);
        w.slip = Math.min(1, Math.hypot(TELE[o + 8], TELE[o + 9], TELE[o + 10]) / 8);
        const sliding = mine ? Math.hypot(TELE[o + 8], TELE[o + 9], TELE[o + 10]) > VEH_VIEW.skid.slip : (r.f & VF.hand) !== 0 && !wd.steered && Math.abs(p.sp) > VEH_VIEW.skid.handSpeed;
        this.skid(r, i, sliding && w.contact, TELE[o + 3], TELE[o + 4], TELE[o + 5]);
      } else { w.compression = d.suspension.rest; w.contact = true; }
    }
    v.setWheels(r.wheels);
    // lights: headlamps, the taxi sign with the engine, brake lamps when slowing hard or handbraking, reverse lamps
    const decel = (Math.abs(r.spPrev) - Math.abs(p.sp)) / Math.max(dt, 1e-3); r.spPrev = p.sp;
    r.brake = mine ? (this.lastThrottle * p.sp < -0.1 || this.lastHand ? 1 : 0) : Math.max((r.f & VF.hand) ? 1 : 0, decel > 3 ? 1 : r.brake * Math.exp(-dt * 4));
    v.setLights({ head: !wreck && (r.f & VF.lights) !== 0, sign: !wreck && r.kind === 'taxi' && (r.f & VF.engine) !== 0, brake: wreck ? 0 : r.brake, reverse: !wreck && p.sp < -0.3 });
    if (wreck && (r.dmg.front < 1 || r.dmg.rear < 1)) { r.dmg.front = r.dmg.rear = r.dmg.left = r.dmg.right = 1; v.setDamage(r.dmg); }
    if (r.unfold < 1) { r.unfold = Math.min(1, r.unfold + dt / VEH_VIEW.unfoldSeconds); v.setDeploy(r.unfold); }
    v.tick(dt);
    // smoke from a hurt engine, fire on a wreck
    if (this.fx) {
      const hurt = r.hpMax > 0 ? 1 - r.hp / r.hpMax : 0, S = VEH_VIEW.smoke;
      const rate = wreck ? VEH_VIEW.fire.rate : r.hpMax > 0 && r.hp / r.hpMax < S.below ? S.rate * (hurt - (1 - S.below)) / S.below : 0;
      r.smokeAcc += rate * dt;
      if (r.smokeAcc >= 1) {
        // the bonnet: forward of the centre, at the top of the body (model frame), turned into the world
        VA.set(0, d.kind === 'moto' ? 0.75 : 1.05, d.kind === 'moto' ? -0.35 : -d.length * 0.32).applyQuaternion(QA.set(p.qx, p.qy, p.qz, p.qw)).add(VB.set(O3.x, O3.y, O3.z));
        for (; r.smokeAcc >= 1; r.smokeAcc--) {
          if (wreck) { this.fx.flame(VA.x, VA.y, VA.z, VEH_VIEW.fire.life, VEH_VIEW.fire.rise); if (Math.random() < 0.4) this.fx.puff(VA.x, VA.y + 0.6, VA.z, true, S.life * 1.4, S.rise); }
          else this.fx.puff(VA.x, VA.y, VA.z, hurt > 0.85, S.life, S.rise);
        }
      }
    }
  }
  /** Lays rubber behind wheel i while it slides. */
  private skid(r: Rec, i: number, on: boolean, x: number, y: number, z: number) {
    const k = i * 3, s = r.skid;
    if (!on || !this.fx) { r.skidOn[i] = 0; return; }
    if (!r.skidOn[i]) { s[k] = x; s[k + 1] = y; s[k + 2] = z; r.skidOn[i] = 1; return; }
    if (Math.hypot(x - s[k], z - s[k + 2]) < VEH_VIEW.skid.step) return;
    this.fx.skid(s[k], s[k + 1], s[k + 2], x, y, z, VEH_VIEW.skid.width);
    s[k] = x; s[k + 1] = y; s[k + 2] = z;
  }

  // ------------------------------------------------------------------ camera
  camera(g: GameCtx, dt: number): boolean {
    if (!on() || this.inVeh < 0 || !this.alive || !g.world) return false;
    const r = this.recs.get(this.inVeh); if (!r) return false;
    const p = r.pose, C = VEH_VIEW.chase, cam = g.camera;
    const yaw = headingOf(p.qx, p.qy, p.qz, p.qw) + this.orbitYaw, pitch = C.pitch + this.orbitPitch;
    const cp = Math.cos(pitch), dx = -Math.sin(yaw) * cp, dy = Math.sin(pitch), dz = -Math.cos(yaw) * cp;
    if (this.cockpit) {
      const s = r.dims.seats[this.seat] ?? r.dims.seats[0];
      VA.set(s.x, s.y + VEH_VIEW.cockpit.eyeAboveSeat, s.z).applyQuaternion(QA.set(p.qx, p.qy, p.qz, p.qw)); modelOrigin(p, r.def.ride, O3);
      cam.position.set(O3.x + VA.x, O3.y + VA.y, O3.z + VA.z); cam.lookAt(cam.position.x + dx * 50, cam.position.y + dy * 50, cam.position.z + dz * 50);
      return true;
    }
    const c = r.kind === 'moto' ? C.moto : C.car; modelOrigin(p, r.def.ride, O3);
    const px = O3.x, py = O3.y + c.height, pz = O3.z, want = c.dist + Math.abs(p.sp) * c.perMps;
    const hit = g.world.raycast(px, py, pz, -dx, -dy, -dz, want + C.clear, g.destroyed);
    const target = Math.max(0.5, Math.min(want, hit.t - C.clear));
    this.camDist = target < this.camDist ? target : this.camDist + (target - this.camDist) * Math.min(1, dt * 6);
    cam.position.set(px - dx * this.camDist, Math.max(py - dy * this.camDist, O3.y + 0.3), pz - dz * this.camDist);
    cam.lookAt(px + dx * 50, py + dy * 50, pz + dz * 50);
    return true;
  }
  lateUpdate(g: GameCtx, dt: number) {
    if (!on() || this.shake < 0.002) { this.shake = 0; return; }
    this.shakeT += dt; const a = this.shake * VEH_VIEW.shake.metres, t = this.shakeT * 60, c = g.camera.position;
    c.x += a * Math.sin(t * 1.13); c.y += a * 0.6 * Math.sin(t * 1.71 + 1); c.z += a * Math.sin(t * 0.97 + 2);
    this.shake *= Math.exp(-dt * VEH_VIEW.shake.decay);
  }

  // ------------------------------------------------------------------ deploy
  /** The vehicle kind of the selected bag item when it is a kit this build deploys and I still carry one, else null. */
  private kitKind(): GroundKind | null { return (this.bagN[this.bagSel] ?? 0) > 0 ? KIT_KIND[this.bagSel] ?? null : null; }
  private deployGhost(g: GameCtx, now: number) {
    const s = g.latest(); const me = s?.p.find((p) => p.i === g.you);
    const kind = me && this.alive && me.vh < 0 ? this.kitKind() : null;
    for (const k of GROUND) if (k !== kind && this.ghosts[k]) this.ghosts[k]!.group.visible = false;
    this.ghostKind = kind; if (!kind || !s || !me || !g.world) return;
    let gh = this.ghosts[kind]; if (!gh) { gh = this.ghosts[kind] = new PlacementGhost(kind); this.scene?.add(gh.group); }
    gh.group.visible = true; gh.tick(1 / 60);
    if (this.chanLeft >= 0 || (this.ghostFor === this.bagSel && now - this.ghostAt < VEH_VIEW.ghostEvery * 1000)) return; // frozen while the channel runs: the server keeps the pose it started with
    this.ghostAt = now; this.ghostFor = this.bagSel;
    const r = deployPose(VEHICLE_KINDS.indexOf(kind), g.me.x, g.me.z, me.h, this.lastYaw, s.v.length, this.deployEnv(g, s), DPOSE);
    gh.setPose(DPOSE.x, DPOSE.y, DPOSE.z, DPOSE.yaw); this.ghostOk = r < 0; gh.setValid(this.ghostOk);
    this.ghostWhy = r < 0 ? '' : DENY_WORDS[DENY[r]] ?? 'NO ROOM HERE'; this.ghostMove = r >= 0 && MOVE_CURES.has(DENY[r]);
  }
  /** What deployPose must keep clear: every live vehicle (asleep or not) and every living character but me. */
  private deployEnv(g: GameCtx, s: Snapshot): PhysEnv {
    const e = (this.dEnv ??= { world: g.world!, destroyed: g.destroyed, others: this.dOthers, actors: this.dActors }); e.world = g.world!; e.destroyed = g.destroyed;
    let n = 0;
    for (const v of s.v) {
      const kind = groundKind(v); const b = this.dOthers[n] ?? { id: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0 };
      if (kind) chassisBox(v.i, bodyOf(v), chassisDef(kind), b);
      else { const H = CONFIG.heli.half; Object.assign(b, { id: v.i, x: v.x, y: (v.y ?? H[1]), z: v.z, qx: v.q?.[0] ?? 0, qy: v.q?.[1] ?? Math.sin(v.yw / 2), qz: v.q?.[2] ?? 0, qw: v.q?.[3] ?? Math.cos(v.yw / 2), hx: H[0], hy: H[1], hz: H[2] }); }
      this.dOthers[n++] = b;
    }
    this.dOthers.length = n; n = 0;
    for (const p of s.p) { if (p.i === g.you || !(p.f & F.alive)) continue; this.dActors[n] = actorCyl(p.i, p.x, 0, p.z, p.h, this.dActors[n]); n++; }
    this.dActors.length = n; if (n > 1) this.dActors.sort((a, b) => a.id - b.id);
    return e;
  }

  // ------------------------------------------------------------------ HUD and debug
  hud(g: GameCtx, h: HudSlices) {
    this.bagSel = on() ? h.bag?.sel ?? -1 : -1; // the bag system's selection, as it last wrote it
    if (!on()) { h.veh = h.deploy = undefined; return; }
    const r = this.recs.get(this.inVeh);
    if (r && this.alive && this.seat === 0) {
      const sp = r.pose.sp;
      h.veh = { kind: KIND_WORDS[r.kind], mph: Math.round(Math.abs(sp) * 2.23694 * 10) / 10, throttle: Math.round(this.lastThrottle * 100) / 100, gear: sp < -0.3 ? 'R' : 'D', engine: (r.f & VF.engine) !== 0, lights: (r.f & VF.lights) !== 0, hand: this.lastHand, health: r.hpMax > 0 ? Math.round((r.hp / r.hpMax) * 100) / 100 : 1 };
    } else h.veh = undefined;
    // the verdict belongs to the kit it was worked out for: a selection that moved on (or a kit used up) shows nothing until the ghost is redone
    const kind = this.ghostKind && this.ghostFor === this.bagSel && this.kitKind() === this.ghostKind ? this.ghostKind : null; const now = performance.now();
    if (kind) {
      const busy = this.chanLeft >= 0, denied = now < this.denyUntil;
      h.deploy = { what: KIND_WORDS[kind], kind, ok: denied ? false : this.ghostOk, why: denied ? this.denyText : this.ghostWhy, move: denied ? this.denyMove : this.ghostMove, kit: this.bagSel, progress: busy ? Math.round((1 - this.chanLeft / this.chanTotal) * 100) / 100 : -1 };
    } else h.deploy = undefined;
  }
  debug(g: GameCtx, out: Record<string, unknown>) {
    if (!on()) return;
    out.vehIn = this.inVeh; out.vehSeat = this.seat; out.vehExact = this.exact; out.vehCockpit = this.cockpit;
    out.vehCorr = Math.round(this.corr * 1000) / 1000;
    out.vehErr = Math.round(Math.hypot(this.err.x, this.err.y, this.err.z) * 1000) / 1000;
    out.vehViews = [...this.recs.values()].map((r) => `${r.id}:${r.kind}${r.f & VF.wreck ? '!' : ''}`).join(' ');
    if (this.exact) out.vehPred = [round3(this.st.px), round3(this.st.py), round3(this.st.pz), round3(fwd(this.st))];
    // Game's `speed` is its v1 prediction (pred.veh), which nothing steps under the chassis: the speed of the vehicle I
    // ride, as drawn (predicted in seat 0, interpolated in any other), replaces it (m/s, + = forward)
    const mine = this.inVeh >= 0 ? this.recs.get(this.inVeh) : undefined;
    if (mine && 'speed' in out) out.speed = this.exact && this.seat === 0 ? fwd(this.st) : mine.pose.sp;
    if (this.ghostKind) out.vehGhost = `${this.ghostKind} ${this.ghostOk ? 'ok' : this.ghostWhy}`;
    if (this.fx) { const f = this.fx.stats(); out.vehFx = `${f.sparks}/${f.smoke}/${f.skids}`; }
    void g;
  }
  /** The dashboard's switches: the same intents as the X and L keys. */
  toggle(what: 'engine' | 'lights') { this.g?.send({ t: 'act', a: what }); }
}

// ---------------------------------------------------------------------------------------------------- helpers
const OLD = p7();
const BODY = newBody();
/** A replicated vehicle as a Body at rest (pose only): what chassisBox needs. */
function bodyOf(v: VSnap) { BODY.px = v.x; BODY.py = v.y ?? 0; BODY.pz = v.z; BODY.qx = v.q?.[0] ?? 0; BODY.qy = v.q?.[1] ?? 0; BODY.qz = v.q?.[2] ?? 0; BODY.qw = v.q?.[3] ?? 1; return BODY; }
/** Spin rate of wheel i of a state, rad/s. */
const wheelSpin = (s: ChassisState, i: number): number => (i === 0 ? s.w0 : i === 1 ? s.w1 : i === 2 ? s.w2 : s.w3);
function take7(d: Pose7, s: ChassisState) { d.x = s.px; d.y = s.py; d.z = s.pz; d.qx = s.qx; d.qy = s.qy; d.qz = s.qz; d.qw = s.qw; }
/** Forward speed of a body (+ = forward), m/s. */
function fwd(s: ChassisState): number { const { qx: x, qy: y, qz: z, qw: w } = s; return -(s.vx * 2 * (x * z + w * y) + s.vy * 2 * (y * z - w * x) + s.vz * (1 - 2 * (x * x + y * y))); }
const round3 = (v: number) => Math.round(v * 1000) / 1000;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const TS = blankState(), TM = blankState();
/** A remote vehicle drawn at pose p, standing still, for wheelTelemetry (where its wheels meet the road). */
function TST(p: BodyPose, _k: GroundKind): ChassisState { TS.px = p.x; TS.py = p.y; TS.pz = p.z; TS.qx = p.qx; TS.qy = p.qy; TS.qz = p.qz; TS.qw = p.qw; TS.steer = p.sa; return TS; }
/** My vehicle at its drawn pose, with its predicted velocities (the slip of a skid). */
function TST_MINE(s: ChassisState, p: BodyPose): ChassisState { Object.assign(TM, s); TM.px = p.x; TM.py = p.y; TM.pz = p.z; TM.qx = p.qx; TM.qy = p.qy; TM.qz = p.qz; TM.qw = p.qw; return TM; }
let soloEnv: PhysEnv | null = null;
function SOLO(g: GameCtx): PhysEnv { if (!soloEnv) soloEnv = { world: g.world!, destroyed: g.destroyed, others: [], actors: [] }; soloEnv.world = g.world!; soloEnv.destroyed = g.destroyed; return soloEnv; }
export const vehicles = new Vehicles();
