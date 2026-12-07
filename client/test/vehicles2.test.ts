/**
 * Build 3, client half: the vehicles system (views by kind, chassis prediction from MeSnap.vs, drawn pose on the
 * physics body, crash feedback, deploy ghost, dashboard) and its pure helpers (client/src/vehicles/pose.ts).
 * CONFIG.features.chassis is switched on inside these tests only and put back after each.
 * Sizes: every rule that depends on the character's size is checked at h = 0.1524, 2.4, 39 and 392 m.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  CONFIG, DT, F, VF, World, DENY, VEHICLE_KINDS, INV_KINDS, CHANNEL_KINDS, chassisDef, makeChassis, stepChassis, packChassis, driveInput, deployPose, wheelTelemetry, WHEEL_STRIDE, chassisBox,
  solidFor, type InputCmd, type MapData, type PSnap, type Snapshot, type VSnap, type PhysEnv, type ChassisState, type GroundKind, type GameEvent,
} from '@dr/shared';
import { Prediction } from '../src/game/predict';
import { hudPanels, type GameCtx, type HudSlices } from '../src/game/system';
import { Vehicles } from '../src/game/systems/vehicles';
import type { VehicleView } from '../src/vehicles/view';
import { DIMS, wheelY } from '../src/vehicles/dims';
import { interpPose, newPose, sampleOf, chassisPoint, modelOrigin, wheelCompression, headingOf, seatOccupant, nextFreeSeat, type BodySample } from '../src/vehicles/pose';
import { VehicleFx } from '../src/vehicles/fx';
import type { ControlId } from '../src/config/controls';
import '../src/ui/panels/vehicles';
import { V1Drive } from '../src/ui/v1drive';
import { Match } from '../../server/src/gameplay/match';
import { vehicles as serverVehicles } from '../../server/src/gameplay/systems/vehicles';

const SIZES = [0.1524, 2.4, 39, 392];
const KINDS: GroundKind[] = ['taxi', 'car', 'moto'];
const w = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const none = new Set<number>();
function open(): [number, number] {
  for (let gx = -400; gx < 400; gx += 9) for (let gz = -400; gz < 400; gz += 9) {
    if (w.buildingAt(gx, gz)) continue;
    if ([0, 1, 2, 3, 4, 5, 6, 7].every((k) => w.raycast(gx, 0.5, gz, Math.cos(k * 0.785), 0, Math.sin(k * 0.785), 40, none).kind === 'none')) return [gx, gz];
  }
  throw new Error('no open spot');
}
const [OX, OZ] = open();
const ENV: PhysEnv = { world: w, destroyed: none, others: [], actors: [] };

let saved = false;
beforeEach(() => { saved = CONFIG.features.chassis; CONFIG.features.chassis = true; });
afterEach(() => { CONFIG.features.chassis = saved; });

const cmd = (seq: number, o: Partial<InputCmd> = {}): InputCmd => ({ seq, mx: 0, my: 0, yaw: 0, pitch: 0, sneak: false, cover: false, rampage: false, throttle: 0, steer: 0, brake: false, ...o });
const psnap = (i: number, o: Partial<PSnap> = {}): PSnap => ({ i, x: OX, z: OZ, yw: 0, pt: 0, h: 0.1524, hp: 100, mh: 100, k: 0, lk: 0, d: 0, f: F.alive | F.connected, w: 0, vh: -1, sq: 0, mg: 0, rs: 0, gr: 0, hk: 0, inv: 1, rl: 0, ...o });
/** A VSnap from an exact body, rounded as the server writes it. */
function vsnap(i: number, s: ChassisState, kind: GroundKind, o: Partial<VSnap> = {}): VSnap {
  const r2 = (v: number) => Math.round(v * 100) / 100, r3 = (v: number) => Math.round(v * 1000) / 1000;
  const v: VSnap = { i, x: r2(s.px), z: r2(s.pz), yw: r2(headingOf(s.qx, s.qy, s.qz, s.qw)), sp: 0, f: VF.engine, dr: -1, y: r2(s.py), q: [r3(s.qx), r3(s.qy), r3(s.qz), r3(s.qw)], ...o };
  if (kind !== 'taxi') v.k = VEHICLE_KINDS.indexOf(kind);
  return v;
}
const snapOf = (p: PSnap[], v: VSnap[], me?: Snapshot['me'], time = 0): Snapshot => ({ t: 'snap', time, p, v, pr: [], tk: 1, ...(me ? { me } : {}) });

/** A GameCtx as far as the vehicles system uses it, with Game's own Prediction behind `me`. */
function ctx(you = 0) {
  const pred = new Prediction(); const down = new Set<ControlId>();
  const views = new Map<number, VehicleView | null>(), held = new Set<number>(), sent: unknown[] = [];
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const st = { latest: null as Snapshot | null, rt: 0, look: { x: 0, y: 0 } };
  const g = {
    you, get me() { return pred.me; }, world: w, destroyed: none, scene, camera, quality: 'high',
    latest: () => st.latest, renderTime: () => st.rt,
    setVehicleView: (id: number, v: VehicleView | null) => { views.set(id, v); if (v) scene.add(v.group); },
    vehicleView: (id: number) => views.get(id) ?? null,
    holdVehicle: (id: number, h: boolean) => { if (h) held.add(id); else held.delete(id); },
    character: () => null, send: (m: unknown) => sent.push(m),
    pressed: (a: ControlId) => down.has(a), held: () => false,
    lookDelta: (out: { x: number; y: number }) => { out.x = st.look.x; out.y = st.look.y; },
  } as unknown as GameCtx;
  return { g, pred, down, views, held, sent, scene, camera, st };
}
/** Feeds a snapshot the way Game does: reconcile (with Game's ack first), then the snapshot hook. Tests that hand in
 *  pending commands are already in the vehicle (pred.myVeh set), as after the snapshot that put me in it. */
function feed(c: ReturnType<typeof ctx>, sys: Vehicles, s: Snapshot) {
  c.st.latest = s; const mine = s.p.find((p) => p.i === c.g.you); if (mine) c.pred.ack(mine, s.me?.ow ?? 0);
  const owned = sys.reconcile(c.g, s, c.pred.pending); sys.snapshot(c.g, s); return owned;
}
const pack = (s: ChassisState) => { const a: number[] = []; packChassis(s, a); return a; };

// ----------------------------------------------------------------------------------------------------- pose helpers
describe('pose helpers', () => {
  it('interpolates position, speed and steer linearly and the orientation along the short arc', () => {
    const a: BodySample = { t: 0, x: 0, y: 1, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, sa: 0, sp: 0, f: 0, hp: 0 };
    const h = Math.PI / 4; const b: BodySample = { ...a, t: 100, x: 10, sa: 0.4, sp: 8, qy: -Math.sin(h), qw: -Math.cos(h) }; // the same 90 degree turn written as -q
    const out = newPose(); expect(interpPose([a, b], 50, out)).toBe(true);
    expect(out.x).toBeCloseTo(5, 9); expect(out.sa).toBeCloseTo(0.2, 9); expect(out.sp).toBeCloseTo(4, 9);
    expect(headingOf(out.qx, out.qy, out.qz, out.qw)).toBeCloseTo(Math.PI / 4, 6); // 45 degrees, not the long way round
    interpPose([a, b], 500, out); expect(out.x).toBe(10); interpPose([a, b], -5, out); expect(out.x).toBe(0);
    expect(interpPose([], 0, out)).toBe(false);
  });
  for (const kind of KINDS) it(`${kind}: the drawn model stands on the road under the body, and every drawn tyre touches the road the simulation's tyre touches`, () => {
    const d = chassisDef(kind), dims = DIMS[kind];
    for (const tilt of [0, 0.12]) {
      const s = makeChassis(d, OX, OZ, 0.7, ENV);
      for (let i = 0; i < 90; i++) stepChassis(s, d, { throttle: 0, steer: 0, hand: false }, ENV); // settled on its springs
      if (tilt) { const q = new THREE.Quaternion(s.qx, s.qy, s.qz, s.qw).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), tilt)); s.qx = q.x; s.qy = q.y; s.qz = q.z; s.qw = q.w; }
      const p = { x: s.px, y: s.py, z: s.pz, qx: s.qx, qy: s.qy, qz: s.qz, qw: s.qw }, o = modelOrigin(p, d.ride, { x: 0, y: 0, z: 0 });
      if (!tilt) expect(Math.abs(o.y - w.surfaceHeight(OX, OZ))).toBeLessThan(0.03); // at rest the model's ground is the road (static sag only)
      // setChassis(chassisPoint) puts the model origin exactly at modelOrigin
      const c = chassisPoint(p, dims.com[1], d.ride, { x: 0, y: 0, z: 0 }), up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(p.qx, p.qy, p.qz, p.qw));
      expect(Math.hypot(c.x - up.x * dims.com[1] - o.x, c.y - up.y * dims.com[1] - o.y, c.z - up.z * dims.com[1] - o.z)).toBeLessThan(1e-9);
      const T = new Float32Array(4 * WHEEL_STRIDE), n = wheelTelemetry(s, d, { throttle: 0, steer: 0, hand: false }, ENV, T);
      const R = new THREE.Quaternion(p.qx, p.qy, p.qz, p.qw);
      for (let i = 0; i < n; i++) {
        const k = i * WHEEL_STRIDE; if (!T[k + 7]) continue;
        const comp = wheelCompression(dims, o.x, o.y, o.z, p.qx, p.qy, p.qz, p.qw, T[k + 3], T[k + 4], T[k + 5]);
        // bottom of the drawn tyre, in the world
        const bottom = new THREE.Vector3(dims.wheels[i].x, wheelY(dims, comp) - dims.wheelRadius, dims.wheels[i].z).applyQuaternion(R).add(new THREE.Vector3(o.x, o.y, o.z));
        expect(Math.abs(bottom.y - T[k + 4]), `${kind} wheel ${i} tilt ${tilt}`).toBeLessThan(0.02);
      }
    }
  });
  it('seat arithmetic: VSnap.se when sent, else the driver alone; the next free seat wraps round and skips taken ones', () => {
    const v = { i: 3, x: 0, z: 0, yw: 0, sp: 0, f: 0, dr: 7 } as VSnap;
    expect(seatOccupant(v, 0)).toBe(7); expect(seatOccupant(v, 1)).toBe(-1);
    const s = { ...v, se: [7, -1, 9, -1] }; expect(seatOccupant(s, 2)).toBe(9);
    expect(nextFreeSeat(s, 4, 0)).toBe(1); expect(nextFreeSeat(s, 4, 1)).toBe(3); expect(nextFreeSeat(s, 4, 3)).toBe(1);
    expect(nextFreeSeat({ ...v, se: [7, 8, 9, 10] }, 4, 1)).toBe(-1);
  });
});

// -------------------------------------------------------------------------------------------------- prediction
describe('prediction: exact replay from MeSnap.vs', () => {
  for (const kind of KINDS) it(`${kind}: the state after a snapshot and a replay of the pending commands is the server's, bit for bit, and each predicted step matches the server's next step`, () => {
    const d = chassisDef(kind), cmds = Array.from({ length: 90 }, (_, i) => cmd(i + 1, { throttle: i < 50 ? 1 : -0.6, steer: i > 20 && i < 45 ? 0.7 : 0, brake: i > 60 && i < 70 }));
    for (const k of [6, 30, 64]) {
      const server = makeChassis(d, OX, OZ, 0.3, ENV); server.engine = true;
      for (let i = 0; i < k; i++) stepChassis(server, d, driveInput(cmds[i], { throttle: 0, steer: 0, hand: false }), ENV);
      const vs = pack(server), v = vsnap(0, server, kind, { dr: 0 });
      const c = ctx(); const sys = new Vehicles(); sys.start(c.g);
      c.pred.pending = cmds.map((q) => ({ ...q })); c.pred.myVeh = 0;
      expect(feed(c, sys, snapOf([psnap(0, { vh: 0, sq: k })], [v], { vs }))).toBe(true);
      for (let i = k; i < k + 10; i++) stepChassis(server, d, driveInput(cmds[i], { throttle: 0, steer: 0, hand: false }), ENV);
      // replayed up to cmds.length, then: the server's state after the same commands
      const ref = makeChassis(d, OX, OZ, 0.3, ENV); ref.engine = true; for (let i = 0; i < cmds.length; i++) stepChassis(ref, d, driveInput(cmds[i], { throttle: 0, steer: 0, hand: false }), ENV);
      const dbg: Record<string, unknown> = {}; sys.debug(c.g, dbg);
      expect(dbg.vehPred).toEqual([ref.px, ref.py, ref.pz].map((x) => Math.round(x * 1000) / 1000).concat([dbg.vehPred as number[]][0][3]));
      // one more command: predict == the server's step
      const next = cmd(91, { throttle: 1, steer: -0.4 }); expect(sys.predict(c.g, next)).toBe(true); stepChassis(ref, d, driveInput(next, { throttle: 0, steer: 0, hand: false }), ENV);
      expect(c.g.me.x).toBe(ref.px); expect(c.g.me.z).toBe(ref.pz);
      sys.dispose();
    }
  });
  it('debugState\'s `speed` (Game\'s v1 prediction, never stepped under the chassis) is replaced by the speed of my vehicle: predicted in seat 0, drawn in another seat', () => {
    const d = chassisDef('car'), s = makeChassis(d, OX, OZ, 0, ENV); s.engine = true; const c = ctx(); const sys = new Vehicles(); sys.start(c.g);
    for (let i = 0; i < 40; i++) stepChassis(s, d, { throttle: 1, steer: 0, hand: false }, ENV);
    c.pred.myVeh = 1; feed(c, sys, snapOf([psnap(0, { vh: 1 })], [vsnap(1, s, 'car', { dr: 0, k: 1 })], { vs: pack(s) }));
    const out: Record<string, unknown> = { speed: 0 }; sys.debug(c.g, out);
    const vfwd = -(s.vx * 2 * (s.qx * s.qz + s.qw * s.qy) + s.vy * 2 * (s.qy * s.qz - s.qw * s.qx) + s.vz * (1 - 2 * (s.qx * s.qx + s.qy * s.qy)));
    expect(vfwd).toBeGreaterThan(5); expect(out.speed).toBe(vfwd);
    const rows: Record<string, unknown> = {}; sys.debug(c.g, rows); expect('speed' in rows).toBe(false);   // the overlay's own rows gain nothing
    const c2 = ctx(); const s2 = new Vehicles(); s2.start(c2.g); const o2: Record<string, unknown> = { speed: 7 }; s2.debug(c2.g, o2); expect(o2.speed).toBe(7); // on foot: left alone
  });
  it('a passenger owns the prediction (nothing is replayed on foot) but steps nothing, and gets no MeSnap.vs', () => {
    const d = chassisDef('car'), s = makeChassis(d, OX, OZ, 0, ENV), c = ctx(); const sys = new Vehicles(); sys.start(c.g);
    c.pred.pending = [cmd(1, { throttle: 1 }), cmd(2, { throttle: 1 })]; c.pred.myVeh = 4;
    const v = vsnap(4, s, 'car', { dr: 9, se: [9, 0, -1, -1] });
    expect(feed(c, sys, snapOf([psnap(0, { vh: 4, se: 1, x: 10, z: 20 }), psnap(9, { vh: 4 })], [v]))).toBe(true);
    expect(c.g.me.x).toBe(10); expect(c.g.me.z).toBe(20);
    expect(sys.predict(c.g, cmd(3, { throttle: 1 }))).toBe(true); expect(c.g.me.x).toBe(10);
    const dbg: Record<string, unknown> = {}; sys.debug(c.g, dbg); expect(dbg.vehExact).toBe(false); expect(dbg.vehSeat).toBe(1);
  });
  it('a resting undriven vehicle is a fixed box in my vehicle\'s surroundings (as in the server\'s PhysEnv), a driven or moving one is not', () => {
    const d = chassisDef('taxi'), me = makeChassis(d, OX, OZ, 0, ENV); me.engine = true; const park = makeChassis(d, OX, OZ - 9, 0, ENV), c = ctx(); const sys = new Vehicles(); sys.start(c.g);
    const cmds = Array.from({ length: 150 }, (_, i) => cmd(i + 1, { throttle: 1 })); c.pred.pending = cmds.map((q) => ({ ...q })); c.pred.myVeh = 0;
    const parked = vsnap(1, park, 'taxi', { f: VF.asleep }), mine = vsnap(0, me, 'taxi', { dr: 0 });
    feed(c, sys, snapOf([psnap(0, { vh: 0 })], [mine, parked], { vs: pack(me) }));
    // the server's step with the parked taxi as an obstacle box
    const ref = makeChassis(d, OX, OZ, 0, ENV); ref.engine = true; const env: PhysEnv = { world: w, destroyed: none, others: [{ id: 1, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0 }], actors: [] };
    const pb = { ...park, py: parked.y!, qx: parked.q![0], qy: parked.q![1], qz: parked.q![2], qw: parked.q![3], px: parked.x, pz: parked.z };
    chassisBox(1, pb, d, env.others[0] as never);
    for (const q of cmds) stepChassis(ref, d, driveInput(q, { throttle: 0, steer: 0, hand: false }), env);
    expect(c.g.me.z).toBe(ref.pz);
    const free = makeChassis(d, OX, OZ, 0, ENV); free.engine = true; for (const q of cmds) stepChassis(free, d, driveInput(q, { throttle: 0, steer: 0, hand: false }), ENV);
    expect(free.pz).toBeLessThan(OZ - 12); expect(ref.pz).toBeGreaterThan(OZ - 9 + 3); // it was stopped by the parked taxi
    // the same without VF.asleep: driven straight through (the server resolves moving pairs itself)
    const c2 = ctx(); const s2 = new Vehicles(); s2.start(c2.g); c2.pred.pending = cmds.map((q) => ({ ...q })); c2.pred.myVeh = 0;
    feed(c2, s2, snapOf([psnap(0, { vh: 0 })], [mine, { ...parked, f: 0 }], { vs: pack(me) }));
    expect(c2.g.me.z).toBe(free.pz);
  });
  /**
   * A real server Match (vehicles system), its per-player snapshots through a JSON round trip, `lat` snapshots in flight,
   * this system reconciling and predicting as Game does. Every acknowledged command's predicted state is compared with
   * the server's MeSnap.vs for it. Returns the sequence numbers that differ and the first command after which the
   * server touched the parked car (it moved, or a `vhit`).
   */
  function againstServer(lat: number, park: boolean) {
    const m = new Match(w, [{ id: 0, name: 'A', color: 0, ready: true, connected: true, bot: false }], { seed: 4, systems: [serverVehicles()] });
    const v0 = m.vehicles[0]; v0.x = OX; v0.z = OZ; v0.yaw = 0; v0.speed = 0;
    const parkId = park ? m.services.spawnVehicle(1, OX + 0.4, 0, OZ - 30, 0.3) : -1;
    let seq = 1; const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
    for (let i = 0; i < 70; i++) { m.queueInput(0, cmd(seq++)); m.tick(); }   // the parked car falls asleep
    const c = ctx(0); const sys = new Vehicles(); sys.start(c.g); c.pred.myVeh = 0;
    const inflight: Snapshot[] = [], predicted = new Map<number, string>(), bad: number[] = []; let checks = 0, contact = -1;
    for (let k = 0; k < 160; k++) {
      const q = cmd(seq++, { throttle: k < 100 ? 1 : -1, brake: k > 130 });
      c.pred.pending.push({ ...q }); m.queueInput(0, { ...q }); m.tick();
      if (park && contact < 0) { const b = m.snapshot().v.find((v) => v.i === parkId)!; if (Math.abs(b.sp) > 0.01 || ev.some((e) => e.k === 'vhit')) contact = q.seq; }
      inflight.push(JSON.parse(JSON.stringify(m.snapshotFor(0))) as Snapshot);
      if (inflight.length <= lat) continue;
      const s = inflight.shift()!; feed(c, sys, s);
      const was = predicted.get(s.p[0].sq); if (was !== undefined && s.me?.vs) { checks++; if (was !== JSON.stringify(s.me.vs)) bad.push(s.p[0].sq); }
      const dbg: Record<string, unknown> = {}; sys.debug(c.g, dbg); expect(dbg.vehExact).toBe(true);
      predicted.set(c.pred.pending.at(-1)!.seq, JSON.stringify(pack((sys as unknown as { st: ChassisState }).st)));
    }
    sys.dispose();
    return { checks, bad, contact };
  }
  for (const lat of [3, 12]) it(`against a real server Match (${lat} snapshots in flight): bit-exact on an open road; into a parked car exact up to the touch, off for the ticks the server's pair pass decides, then exact again`, () => {
    const open = againstServer(lat, false); expect(open.checks).toBeGreaterThan(100); expect(open.bad).toEqual([]);
    const r = againstServer(lat, true); expect(r.contact).toBeGreaterThan(0);
    expect(r.bad.length).toBeGreaterThan(0); expect(r.bad[0]).toBe(r.contact);                // nothing differs before the server touches it
    expect(r.bad.every((sq) => sq >= r.contact && sq < r.contact + lat + 1)).toBe(true);      // and the snapshots that follow correct it
  });
  for (const h of SIZES) it(`a character on foot is a solid cylinder for my vehicle exactly when solidFor says so (h = ${h} m)`, () => {
    const d = chassisDef('car'), me = makeChassis(d, OX, OZ, 0, ENV); me.engine = true; const c = ctx(); const sys = new Vehicles(); sys.start(c.g);
    const cmds = Array.from({ length: 150 }, (_, i) => cmd(i + 1, { throttle: 1 })); c.pred.pending = cmds.map((q) => ({ ...q })); c.pred.myVeh = 0;
    feed(c, sys, snapOf([psnap(0, { vh: 0 }), psnap(5, { x: OX, z: OZ - 8, h })], [vsnap(0, me, 'car', { dr: 0, k: 1 })], { vs: pack(me) }));
    const free = makeChassis(d, OX, OZ, 0, ENV); free.engine = true; for (const q of cmds) stepChassis(free, d, driveInput(q, { throttle: 0, steer: 0, hand: false }), ENV);
    expect(free.pz).toBeLessThan(OZ - 12); // unhindered it drives through the spot
    if (solidFor(h, d.mass)) expect(c.g.me.z).toBeGreaterThan(OZ - 8); else expect(c.g.me.z).toBe(free.pz);
  });
});

// ------------------------------------------------------------------------------------------------------- views
describe('views and drawing', () => {
  it('every ground vehicle with a body gets the model of its kind, held; a helicopter and a v1 vehicle are left to Game; switch off = nothing', () => {
    const c = ctx(); const sys = new Vehicles(); sys.start(c.g);
    const mk = (kind: GroundKind, i: number) => vsnap(i, makeChassis(chassisDef(kind), OX + i * 8, OZ, 0, ENV), kind);
    const s = snapOf([psnap(0)], [mk('taxi', 0), mk('car', 1), mk('moto', 2), { i: 3, x: 0, z: 0, yw: 0, sp: 0, f: 0, dr: -1, k: 3, y: 1, q: [0, 0, 0, 1] }, { i: 4, x: 0, z: 0, yw: 0, sp: 0, f: 0, dr: -1 }]);
    feed(c, sys, s);
    expect([0, 1, 2].map((i) => c.views.get(i)?.kind)).toEqual(['taxi', 'car', 'moto']);
    expect([...c.held].sort()).toEqual([0, 1, 2]); expect(c.views.has(3)).toBe(false); expect(c.views.has(4)).toBe(false);
    CONFIG.features.chassis = false; const c2 = ctx(), s2 = new Vehicles(); s2.start(c2.g); feed(c2, s2, s); expect(c2.views.size).toBe(0); expect(s2.reconcile(c2.g, s, [])).toBe(false);
  });
  it('a remote vehicle is drawn where its snapshots put it at render time, front wheels at VSnap.sa', () => {
    const c = ctx(); const sys = new Vehicles(); sys.start(c.g); const d = chassisDef('car');
    const a = makeChassis(d, OX, OZ, 0, ENV), b = makeChassis(d, OX + 4, OZ, 0, ENV);
    feed(c, sys, snapOf([psnap(0)], [vsnap(1, a, 'car', { sa: 0.3 })], undefined, 1000)); feed(c, sys, snapOf([psnap(0)], [vsnap(1, b, 'car', { sa: 0.3 })], undefined, 1100));
    c.st.rt = 1050; sys.update(c.g, 1 / 60);
    const v = c.views.get(1)!; const o = modelOrigin({ x: OX + 2, y: a.py, z: OZ, qx: a.qx, qy: a.qy, qz: a.qz, qw: a.qw }, d.ride, { x: 0, y: 0, z: 0 });
    expect(v.group.position.x).toBeCloseTo(o.x, 1); expect(v.group.position.y).toBeCloseTo(o.y, 1);
    expect(v.wheels[0].steer).toBeCloseTo(0.3, 6); expect(v.wheels[2].steer).toBe(0);
  });
  it('vhit: sparks at the point, a dent on the side that was hit, a shake only when I sit in that vehicle', () => {
    const c = ctx(); const sys = new Vehicles(); sys.start(c.g); const d = chassisDef('car'), s = makeChassis(d, OX, OZ, 0, ENV);
    feed(c, sys, snapOf([psnap(0)], [vsnap(1, s, 'car')]));
    sys.update(c.g, 1 / 60);
    const e: GameEvent = { k: 'vhit', i: 1, x: OX, y: s.py, z: OZ - d.hz, s: 14 };
    expect(sys.event(c.g, e)).toBe(true);
    const v = c.views.get(1)!; expect(v.damage.front).toBeGreaterThan(0.3); expect(v.damage.rear).toBe(0); expect(v.damage.left + v.damage.right).toBe(0);
    const dbg: Record<string, unknown> = {}; sys.debug(c.g, dbg); expect(String(dbg.vehFx).split('/')[0]).not.toBe('0');
    sys.lateUpdate(c.g, 1 / 60); expect(c.camera.position.length()).toBe(0); // on foot: no shake
    // now in it
    feed(c, sys, snapOf([psnap(0, { vh: 1 })], [vsnap(1, s, 'car', { dr: 0 })], { vs: pack(s) })); sys.update(c.g, 1 / 60); sys.event(c.g, e); sys.lateUpdate(c.g, 1 / 60);
    expect(c.camera.position.length()).toBeGreaterThan(0);
  });
  it('a vehicle below its smoke share of hit points smokes, a healthy one does not, a wreck burns and is drawn fully crushed with its lamps out', () => {
    const c = ctx(); const sys = new Vehicles(); sys.start(c.g); const d = chassisDef('car'), s = makeChassis(d, OX, OZ, 0, ENV), hp = d.t.hp;
    const run = (o: Partial<VSnap>) => { feed(c, sys, snapOf([psnap(0)], [vsnap(1, s, 'car', { f: VF.lights | VF.engine, ...o })])); for (let i = 0; i < 30; i++) sys.update(c.g, 1 / 30); const dbg: Record<string, unknown> = {}; sys.debug(c.g, dbg); return String(dbg.vehFx).split('/').map(Number); };
    expect(run({ hp })[1]).toBe(0);
    expect(run({ hp: Math.floor(hp * 0.2) })[1]).toBeGreaterThan(0);
    const f = run({ hp: 0, f: VF.wreck }); expect(f[0]).toBeGreaterThan(0);
    const v = c.views.get(1)!; expect(v.damage.front).toBe(1); expect(v.lights.head).toBe(0);
  });
  it('skid marks: a sliding rear wheel of a handbraking remote vehicle lays rubber, a rolling one does not', () => {
    const fx = new VehicleFx(10, 10); fx.skid(0, 0, 0, 1, 0, 0, 0.2); expect(fx.stats().skids).toBe(1); fx.dispose();
    const c = ctx(); const sys = new Vehicles(); sys.start(c.g); const d = chassisDef('car');
    const at = (x: number) => makeChassis(d, x, OZ, Math.PI / 2, ENV); // facing -X
    let t = 0; for (let k = 0; k < 8; k++) { feed(c, sys, snapOf([psnap(0)], [vsnap(1, at(OX - k * 0.5), 'car', { sp: 12, f: VF.hand })], undefined, t)); c.st.rt = t; sys.update(c.g, 1 / 30); t += 33; }
    const dbg: Record<string, unknown> = {}; sys.debug(c.g, dbg); expect(Number(String(dbg.vehFx).split('/')[2])).toBeGreaterThan(0);
    const c2 = ctx(); const s2 = new Vehicles(); s2.start(c2.g); t = 0;
    for (let k = 0; k < 8; k++) { feed(c2, s2, snapOf([psnap(0)], [vsnap(1, at(OX - k * 0.5), 'car', { sp: 12 })], undefined, t)); c2.st.rt = t; s2.update(c2.g, 1 / 30); t += 33; }
    const d2: Record<string, unknown> = {}; s2.debug(c2.g, d2); expect(Number(String(d2.vehFx).split('/')[2])).toBe(0);
  });
  it('a vehicle announced by veh+ unfolds from its capsule', () => {
    const c = ctx(); const sys = new Vehicles(); sys.start(c.g); const s = makeChassis(chassisDef('moto'), OX, OZ, 0, ENV), v = vsnap(6, s, 'moto');
    sys.event(c.g, { k: 'veh+', v, tm: 0 }); feed(c, sys, snapOf([psnap(0)], [v])); sys.update(c.g, 0.1);
    const view = c.views.get(6) as unknown as { deployT: number }; expect(view.deployT).toBeGreaterThan(0); expect(view.deployT).toBeLessThan(1);
    for (let i = 0; i < 30; i++) sys.update(c.g, 0.1); expect(view.deployT).toBe(1);
  });
});

// ------------------------------------------------------------------------------------------------------- deploy
describe('deploy ghost', () => {
  const kitCar = INV_KINDS.indexOf('kitCar'), kitMoto = INV_KINDS.indexOf('kitMoto');
  const ALL = INV_KINDS.map(() => 1);
  /** The ghost's verdict for a player of height h at (x, z) looking along yaw, with these other players and vehicles. */
  function ghost(h: number, others: PSnap[] = [], vs: VSnap[] = [], x = OX, z = OZ, yaw = 0) {
    const c = ctx(); const sys = new Vehicles(); sys.start(c.g); c.pred.me.x = x; c.pred.me.z = z;
    feed(c, sys, snapOf([psnap(0, { h, x, z }), ...others], vs, { bag: ALL }));
    sys.input(c.g, cmd(1, { yaw })); const h0: HudSlices = { bag: { n: INV_KINDS.map((_, i) => (i === kitCar ? 1 : 0)), sel: kitCar } } as HudSlices; sys.hud(c.g, h0);
    sys.update(c.g, 1 / 60); const out: HudSlices = { ...h0 }; sys.hud(c.g, out);
    const g = c.scene.getObjectByName('ghost-car');
    return { hud: out.deploy, ghost: g, c, sys };
  }
  for (const h of SIZES) it(`the ghost says what the server's rule (deployPose) would say, in words (h = ${h} m)`, () => {
    const r = ghost(h); const want = deployPose(1, OX, OZ, h, 0, 0, ENV, { x: 0, y: 0, z: 0, yaw: 0 });
    expect(r.hud?.ok).toBe(want < 0); expect(r.ghost?.visible).toBe(true);
    if (h > CONFIG.vehicles.car.maxOccupantHeight) expect(r.hud?.why).toBe('YOU ARE TOO BIG'); else expect(r.hud?.why).toBe('');
  });
  it('a player standing where the car would land turns it red with the reason; the car lands 5 m ahead along my look', () => {
    const at = { x: OX, z: OZ - CONFIG.deploy.distance.car };
    const r = ghost(0.1524, [psnap(3, { x: at.x, z: at.z, h: 0.1524 })]);
    expect(r.hud?.ok).toBe(false); expect(r.hud?.why).toBe('SOMEONE IS IN THE WAY');
    expect(r.ghost!.position.x).toBeCloseTo(at.x, 6); expect(r.ghost!.position.z).toBeCloseTo(at.z, 6);
    const v = vsnap(2, makeChassis(chassisDef('taxi'), at.x, at.z, 0, ENV), 'taxi');
    expect(ghost(0.1524, [], [v]).hud?.why).toBe('SOMEONE IS IN THE WAY');
  });
  it('no kit selected, in a vehicle or dead: no ghost and no prompt; during the channel the prompt shows its progress', () => {
    const c = ctx(); const sys = new Vehicles(); sys.start(c.g); c.pred.me.x = OX; c.pred.me.z = OZ;
    feed(c, sys, snapOf([psnap(0)], [], { bag: ALL })); const h: HudSlices = { bag: { n: INV_KINDS.map(() => 1), sel: 0 } } as HudSlices; sys.hud(c.g, h); sys.update(c.g, 1 / 60); sys.hud(c.g, h);
    expect(h.deploy).toBeUndefined();
    h.bag = { n: INV_KINDS.map(() => 1), sel: kitCar }; sys.hud(c.g, h); sys.update(c.g, 1 / 60); sys.hud(c.g, h); expect(h.deploy?.progress).toBe(-1);
    sys.event(c.g, { k: 'chan', i: 0, c: CHANNEL_KINDS.indexOf('deploy'), t: 45 });
    feed(c, sys, snapOf([psnap(0, { ch: [CHANNEL_KINDS.indexOf('deploy'), 15] })], [], { bag: ALL })); sys.update(c.g, 1 / 60); sys.hud(c.g, h);
    expect(h.deploy?.progress).toBeCloseTo(30 / 45, 2);
    feed(c, sys, snapOf([psnap(0, { f: F.connected })], [], { bag: ALL })); sys.update(c.g, 1 / 60); sys.hud(c.g, h); expect(h.deploy).toBeUndefined();
  });
  it('the car kit used up (MeSnap.bag), the bag still selecting it: no ghost and no prompt at once, before the selection moves on', () => {
    const r = ghost(0.1524); expect(r.hud?.what).toBe('CAR'); expect(r.ghost?.visible).toBe(true);
    const left = INV_KINDS.map((_, i) => (i === kitCar ? 0 : 1));
    feed(r.c, r.sys, snapOf([psnap(0)], [], { bag: left })); r.sys.update(r.c.g, 1 / 60);
    const h: HudSlices = { bag: { n: INV_KINDS.map(() => 1), sel: kitCar } } as HudSlices; r.sys.hud(r.c.g, h);   // the bag's slice of the pass before
    expect(h.deploy).toBeUndefined(); expect(r.ghost?.visible).toBe(false);
  });
  it('the selection moves from the car kit to the motorcycle kit: the next HUD pass shows no stale DEPLOY CAR; the frame after, the motorcycle', () => {
    const r = ghost(0.1524); expect(r.hud?.what).toBe('CAR');
    const h: HudSlices = { bag: { n: INV_KINDS.map(() => 1), sel: kitMoto } } as HudSlices; r.sys.hud(r.c.g, h);
    expect(h.deploy).toBeUndefined();
    r.sys.update(r.c.g, 1 / 60); r.sys.hud(r.c.g, h); expect(h.deploy?.what).toBe('MOTORCYCLE'); expect(h.deploy?.kit).toBe(kitMoto);
    expect(r.c.scene.getObjectByName('ghost-car')?.visible).toBe(false); expect(r.c.scene.getObjectByName('ghost-moto')?.visible).toBe(true);
  });
  it('the panel: "move somewhere open" only when moving helps (someone in the way, no room, indoors); too big says just why; a prompt for a kit no longer selected is not drawn', () => {
    const panel = hudPanels('bottom').find((p) => p.id === 'vehicles')!;
    const draw = (d: Partial<NonNullable<HudSlices['deploy']>>, sel = kitCar) => renderToStaticMarkup(createElement(panel.view, { hud: { bag: { n: INV_KINDS.map(() => 1), sel }, deploy: { what: 'CAR', kind: 'car', ok: false, why: '', move: false, kit: kitCar, progress: -1, ...d } } as HudSlices }));
    const tooBig = ghost(39).hud!; expect(tooBig.why).toBe('YOU ARE TOO BIG'); expect(tooBig.move).toBe(false);
    const blocked = ghost(0.1524, [psnap(3, { x: OX, z: OZ - CONFIG.deploy.distance.car, h: 0.1524 })]).hud!; expect(blocked.move).toBe(true);
    const big = draw(tooBig); expect(big).toContain('YOU ARE TOO BIG'); expect(big).not.toContain('MOVE SOMEWHERE OPEN');
    expect(draw(blocked)).toContain('MOVE SOMEWHERE OPEN'); expect(draw(blocked)).toContain('SOMEONE IS IN THE WAY');
    expect(draw({ ok: true, why: '' })).not.toContain('MOVE SOMEWHERE OPEN');
    expect(draw({ ok: true }, kitMoto)).toBe('');
    for (const r of ['cap', 'nothing', 'busy'] as const) { const x = ghost(0.1524); x.sys.event(x.c.g, { k: 'deny', a: 'item', r: DENY.indexOf(r) }); const h: HudSlices = { bag: { n: INV_KINDS.map(() => 1), sel: kitCar } } as HudSlices; x.sys.hud(x.c.g, h); expect(h.deploy?.move).toBe(false); expect(draw(h.deploy!)).not.toContain('MOVE SOMEWHERE OPEN'); }
    for (const r of ['occupied', 'blocked', 'indoors'] as const) { const x = ghost(0.1524); x.sys.event(x.c.g, { k: 'deny', a: 'item', r: DENY.indexOf(r) }); const h: HudSlices = { bag: { n: INV_KINDS.map(() => 1), sel: kitCar } } as HudSlices; x.sys.hud(x.c.g, h); expect(h.deploy?.move).toBe(true); }
  });
  it('the server\'s refusal of a deploy is shown in words while the kit is in hand', () => {
    const r = ghost(0.1524); r.sys.event(r.c.g, { k: 'deny', a: 'item', r: DENY.indexOf('indoors') }); const h: HudSlices = { bag: { n: INV_KINDS.map(() => 1), sel: kitCar } } as HudSlices; r.sys.hud(r.c.g, h);
    expect(h.deploy?.ok).toBe(false); expect(h.deploy?.why).toBe('NOT INDOORS');
  });
});

// ----------------------------------------------------------------------------------------------------- HUD
describe('dashboard and panel', () => {
  it('one speedometer: with the chassis on, the v1 drive block (fed by the v1 prediction nothing steps) draws nothing; off, it is the v1 block', () => {
    const el = createElement(V1Drive, { speedMph: 0, throttle: 0, engine: true, lights: false });
    expect(renderToStaticMarkup(el)).toBe('');
    CONFIG.features.chassis = false; expect(renderToStaticMarkup(el)).toContain('MPH'); expect(renderToStaticMarkup(el)).toContain('HEADLIGHTS OFF');
  });
  it('getting out is heard from the snapshot alone: with on-foot prediction owned by another system (Game stops at the first owner), my reconcile is never called, yet the dashboard and chase camera leave the car', () => {
    const d = chassisDef('car'), s = makeChassis(d, OX, OZ, 0, ENV); s.vx = 0; const c = ctx(); const sys = new Vehicles(); sys.start(c.g);
    feed(c, sys, snapOf([psnap(0, { vh: 1 })], [vsnap(1, s, 'car', { dr: 0 })], { vs: pack(s) })); sys.update(c.g, 1 / 60);
    const h: HudSlices = {}; sys.hud(c.g, h); expect(h.veh?.kind).toBe('CAR'); expect(sys.camera(c.g, 1 / 60)).toBe(true);
    const out = snapOf([psnap(0, { vh: -1, x: OX + 3 })], [vsnap(1, s, 'car', { dr: -1 })]); c.st.latest = out;
    sys.snapshot(c.g, out); sys.update(c.g, 1 / 60);   // what Game does when movement's reconcile owns the snapshot
    const h2: HudSlices = {}; sys.hud(c.g, h2); expect(h2.veh).toBeUndefined(); expect(sys.camera(c.g, 1 / 60)).toBe(false);
    const dbg: Record<string, unknown> = {}; sys.debug(c.g, dbg); expect(dbg.vehIn).toBe(-1);
  });
  it('the dashboard shows while I drive (seat 0) and not as a passenger; the panel draws it, and nothing with the switch off', () => {
    const d = chassisDef('car'), s = makeChassis(d, OX, OZ, 0, ENV); s.vx = 0; const c = ctx(); const sys = new Vehicles(); sys.start(c.g);
    feed(c, sys, snapOf([psnap(0, { vh: 1 })], [vsnap(1, s, 'car', { dr: 0, hp: d.t.hp / 2 })], { vs: pack(s) })); sys.update(c.g, 1 / 60);
    const h: HudSlices = {}; sys.hud(c.g, h); expect(h.veh?.kind).toBe('CAR'); expect(h.veh?.health).toBe(0.5);
    const panel = hudPanels('bottom').find((p) => p.id === 'vehicles')!;
    expect(renderToStaticMarkup(createElement(panel.view, { hud: h }))).toContain('veh-dash');
    feed(c, sys, snapOf([psnap(0, { vh: 1, se: 1 }), psnap(4, { vh: 1 })], [vsnap(1, s, 'car', { dr: 4, se: [4, 0, -1, -1] })])); sys.update(c.g, 1 / 60);
    const h2: HudSlices = {}; sys.hud(c.g, h2); expect(h2.veh).toBeUndefined();
    expect(renderToStaticMarkup(createElement(panel.view, { hud: {} }))).toBe('');
    CONFIG.features.chassis = false; const h3: HudSlices = { veh: h.veh }; sys.hud(c.g, h3); expect(h3.veh).toBeUndefined();
  });
});
