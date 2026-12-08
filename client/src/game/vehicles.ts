/**
 * The vehicles as drawn. Game makes a taxi for every vehicle in the snapshot and poses it: my own from the
 * prediction, the others from their interpolation buffer. A system may put its own VehicleView in a taxi's place
 * (GameCtx.setVehicleView) and may hold a vehicle to pose it itself (GameCtx.holdVehicle).
 */
import * as THREE from 'three';
import { CONFIG, Snapshot, VSnap, VF, lerp, clamp, audibleRadiusForSpeed, fwdX, fwdZ } from '@dr/shared';
import { Taxi } from '../vehicles/Taxi';
import { onVehicleMaterial, type VehicleView } from '../vehicles/view';
import { audio } from '../audio/Audio';
import { Beam } from './Effects';
import { noseXZ } from '../vehicles/pose';
const NOSE = [0, 0];
import { disposeTree } from './dispose';
import { type Core, type Sample, sample } from './core';
import type { VehiclePose } from './system';

/** A vehicle's buffer also keeps what a v2 vehicle sends: the height of its body origin and its orientation. */
interface VSample extends Sample { y: number; q: readonly number[] | undefined }
export interface VV { id: number; taxi: Taxi; view: VehicleView | null; held: boolean; buf: VSample[]; s: VSnap | null; beam: Beam; x: number; z: number; yaw: number; steer: number; seen: number }
const v3 = new THREE.Vector3(), v3b = new THREE.Vector3();
const pose: VehiclePose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
/** Game's own taxi counts as a VehicleView once it is built on the view base class. */
const asView = (t: Taxi): VehicleView | null => { const v = t as unknown as VehicleView; return typeof v.setChassis === 'function' ? v : null; };

export class Vehicles {
  readonly map = new Map<number, VV>();
  private tmp: Sample = { t: 0, x: 0, z: 0, yaw: 0, pitch: 0 }; private snapN = 0;
  constructor(private g: Core) {}
  /** A match starts: every material of the vehicle views, alive now or made later, is reported from here on. */
  start() { onVehicleMaterial((m) => this.g.mats.add(m, 'vehicle')); }
  get(id: number) { return this.map.get(id); }
  values() { return this.map.values(); }

  /** Feed the buffers, make a taxi for a vehicle seen for the first time, drop the ones the server no longer sends. */
  snapshot(s: Snapshot) {
    const g = this.g; this.snapN++;
    for (const vs of s.v) {
      let v = this.map.get(vs.i);
      if (!v) { v = { id: vs.i, taxi: new Taxi(), view: null, held: false, buf: [], s: null, beam: new Beam(g.scene, 0xfff3d0), x: vs.x, z: vs.z, yaw: vs.yw, steer: 0, seen: 0 }; g.scene.add(v.taxi.group); g.mats.scan(v.taxi.group, 'vehicle'); this.map.set(vs.i, v); }
      v.s = vs; v.seen = this.snapN; v.buf.push({ t: s.time, x: vs.x, z: vs.z, yaw: vs.yw, pitch: 0, y: vs.y ?? 0, q: vs.q }); if (v.buf.length > 12) v.buf.shift();
    }
    for (const v of this.map.values()) if (v.seen !== this.snapN) this.remove(v);
  }
  private remove(v: VV) {
    const g = this.g; this.map.delete(v.id); v.taxi.setDriver(null); g.scene.remove(v.taxi.group, v.beam.mesh, v.beam.glow);
    disposeTree(v.taxi.group, false); v.beam.dispose(); // mid-match: geometries and the beam's own materials; the taxi's shared materials stay
    if (v.view) { g.scene.remove(v.view.group); v.view.dispose(); }
    if (CONFIG.features.lighting) asView(v.taxi)?.dispose();   // Build 1: Game's own taxi is released too (its lamp texture, geometries and materials leaked one set per vehicle). Behind the switch: off = the base game, leak included
    audio.engine(v.id, v.x, 0.8, v.z, 0, false, 0, false); // lets its engine loop fade out
  }

  /** Where every vehicle is at render time `rt`, its headlight cone and engine sound, and (unless held) the model posed there. */
  update(dt: number, rt: number, alive: boolean) {
    const g = this.g; const pred = g.pred;
    for (const v of this.map.values()) {
      const vs = v.s!; let speed = vs.sp;
      if (v.id === pred.myVeh && alive) { v.x = pred.vx; v.z = pred.vz; v.yaw = pred.vyaw; speed = pred.veh.speed; v.steer = lerp(v.steer, g.input.steer, Math.min(1, dt * 10)); }
      else if (sample(v.buf, rt, this.tmp)) { v.x = this.tmp.x; v.z = this.tmp.z; v.yaw = this.tmp.yaw; v.steer = 0; }
      const engine = !!(vs.f & VF.engine), lights = !!(vs.f & VF.lights);
      if (!v.held) {
        const driver = vs.dr >= 0 ? g.players.get(vs.dr)?.char ?? null : null;
        if (v.view) { this.poseAt(v, rt, pose); v.view.group.position.set(pose.x, pose.y, pose.z); v.view.group.quaternion.set(pose.qx, pose.qy, pose.qz, pose.qw); v.view.setLights({ head: lights, sign: engine }); v.view.setSeat(0, driver); v.view.tick(dt); }
        else {
          v.taxi.group.position.set(v.x, 0, v.z); v.taxi.group.rotation.y = v.yaw;
          v.taxi.update(dt, speed, v.steer, engine, lights);
          v.taxi.setDriver(driver);
        }
      }
      // Aim the beam the way the drawn body points. A rigid-body vehicle (v.view) is posed by its quaternion, so its
      // nose is the model's -Z axis rotated by it; v.yaw (the v1 heading) can disagree with that and threw the beam out
      // of the rear quarter. Without a view the v1 taxi is turned by v.yaw itself.
      let fx = fwdX(v.yaw), fz = fwdZ(v.yaw);
      if (v.view) { const q = v.view.group.quaternion; if (noseXZ(q.x, q.y, q.z, q.w, NOSE)) { fx = NOSE[0]; fz = NOSE[1]; } }
      v.beam.set(lights, v3.set(v.x + fx * 2.3, 0.72, v.z + fz * 2.3), v3b.set(v.x + fx * 30, 0.3, v.z + fz * 30), 34, 7.5, 2.2);
      const radius = Math.max(engine ? CONFIG.vehicle.idleAudibleRadius : 0, audibleRadiusForSpeed(speed));
      audio.engine(v.id, v.x, 0.8, v.z, speed, engine, radius, v.id === pred.myVeh);
    }
  }

  /** GameCtx.vehicleView. */
  view(id: number): VehicleView | null { const v = this.map.get(id); return v ? v.view ?? asView(v.taxi) : null; }
  /** GameCtx.setVehicleView. */
  setView(id: number, view: VehicleView | null) {
    const g = this.g; const v = this.map.get(id); if (!v) throw new Error(`no such vehicle: ${id}`);
    if (v.view === view) return;
    if (v.view) { g.scene.remove(v.view.group); v.view.dispose(); } else { v.taxi.setDriver(null); g.scene.remove(v.taxi.group); }
    v.view = view;
    if (view) { g.scene.add(view.group); for (const m of view.materials) g.mats.add(m, 'vehicle'); } else g.scene.add(v.taxi.group);
  }
  /** GameCtx.vehiclePose: x, z and heading as drawn; height and orientation from what a v2 vehicle sends, else upright on the ground. */
  pose(id: number, rt: number, out: VehiclePose): boolean { const v = this.map.get(id); if (!v?.s) return false; this.poseAt(v, rt, out); return true; }
  private poseAt(v: VV, rt: number, out: VehiclePose) {
    out.x = v.x; out.z = v.z; out.yaw = v.yaw; out.pitch = 0; out.y = 0; out.qx = 0; out.qy = Math.sin(v.yaw / 2); out.qz = 0; out.qw = Math.cos(v.yaw / 2);
    const buf = v.buf; if (!buf.length) return;
    let i = buf.length - 1; while (i > 0 && buf[i].t > rt) i--;
    const a = buf[i], b = buf[Math.min(i + 1, buf.length - 1)]; const k = b.t > a.t ? clamp((rt - a.t) / (b.t - a.t), 0, 1) : 0;
    out.y = lerp(a.y, b.y, k);
    const qa = a.q, qb = b.q; if (!qa || !qb) return;
    const s = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3] < 0 ? -1 : 1; // the short way round
    const x = lerp(qa[0], qb[0] * s, k), y = lerp(qa[1], qb[1] * s, k), z = lerp(qa[2], qb[2] * s, k), w = lerp(qa[3], qb[3] * s, k); const l = Math.hypot(x, y, z, w) || 1;
    out.qx = x / l; out.qy = y / l; out.qz = z / l; out.qw = w / l;
  }
  /** The match is over: release what systems installed, forget the rest, and stop listening for vehicle materials. */
  clear() { for (const v of this.map.values()) { if (v.view) v.view.dispose(); if (!v.taxi.group.parent) disposeTree(v.taxi.group); } this.map.clear(); onVehicleMaterial(null); } // a taxi a view replaced is not in the scene: Game's sweep of the scene does not reach it
}
