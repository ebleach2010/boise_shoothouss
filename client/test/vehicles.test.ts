import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { CONFIG } from '@dr/shared';
import type { Character } from '../src/player/Character';
import {
  DIMS, TAXI_DIMS, VEHICLE_BUDGETS, compression01, footprint, wheelY, type VehicleKind, type VehicleView,
  Taxi, Car, CarView, Motorcycle, Helicopter, createVehicle, VehicleDebug, telemetryFromView, WHEEL_STRIDE, PlacementGhost, deployProgress,
} from '../src/vehicles';

const KINDS: VehicleKind[] = ['taxi', 'car', 'moto', 'heli'];
const ANCHORS: Record<VehicleKind, string[]> = {
  taxi: ['headlight_l', 'headlight_r', 'taillight_l', 'taillight_r', 'exhaust', 'smoke', 'interior', 'sign', 'door_fl', 'door_fr', 'door_rl', 'door_rr', 'seat_0', 'seat_1', 'contact_fl', 'contact_fr', 'contact_rl', 'contact_rr'],
  car: ['headlight_l', 'headlight_r', 'taillight_l', 'taillight_r', 'exhaust', 'smoke', 'interior', 'door_fl', 'door_fr', 'door_rl', 'door_rr', 'seat_0', 'seat_1', 'seat_2', 'seat_3', 'contact_fl', 'contact_fr', 'contact_rl', 'contact_rr'],
  moto: ['headlight', 'taillight', 'exhaust', 'smoke', 'stand', 'seat_0', 'contact_f', 'contact_r'],
  heli: ['searchlight', 'nav_l', 'nav_r', 'nav_tail', 'beacon', 'interior', 'gun', 'muzzle', 'camera_gun', 'camera_cockpit', 'rotor_hub', 'tail_rotor', 'exhaust', 'smoke', 'skid_l', 'skid_r', 'door_l', 'door_r', 'seat_0', 'seat_1'],
};
/** A stand-in for the player model: the views only use `group` and `displayHeight`. */
const dummy = (h = 0.1524) => ({ group: new THREE.Group(), displayHeight: h }) as unknown as Character;
/** Position of `o` in the view's model frame. */
const local = (v: VehicleView, o: THREE.Object3D) => { v.group.updateWorldMatrix(true, true); return v.group.worldToLocal(o.getWorldPosition(new THREE.Vector3())); };
const meshes = (root: THREE.Object3D) => { const out: THREE.Mesh[] = []; root.traverse((o) => { if ((o as THREE.Mesh).isMesh || (o as THREE.LineSegments).isLineSegments) out.push(o as THREE.Mesh); }); return out; };
function allFinite(v: VehicleView) {
  v.group.updateWorldMatrix(true, true);
  v.group.traverse((o) => {
    for (const e of o.matrixWorld.elements) expect(Number.isFinite(e), `matrix of ${o.name}`).toBe(true);
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined; if (!g) return; const p = g.attributes.position.array as ArrayLike<number>;
    let bad = 0; for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) bad++; expect(bad, `vertices of ${o.name}`).toBe(0);
  });
}

describe('vehicle dims', () => {
  it('the taxi keeps the footprint the game has always had', () => {
    expect(TAXI_DIMS.length).toBeCloseTo(4.6, 6); expect(TAXI_DIMS.width).toBeCloseTo(1.9, 6); expect(TAXI_DIMS.wheelbase).toBeCloseTo(2.7, 6);
    expect(TAXI_DIMS.length).toBeCloseTo(CONFIG.vehicle.length, 6); expect(TAXI_DIMS.width).toBeCloseTo(CONFIG.vehicle.width, 6); expect(TAXI_DIMS.wheelbase).toBeCloseTo(CONFIG.vehicle.wheelBase, 6);
  });
  it('every kind is self-consistent', () => {
    for (const k of KINDS) {
      const d = DIMS[k]; expect(d.kind).toBe(k); expect(d.seats.length).toBeGreaterThan(0); expect(d.seats[0].role).toBe('driver');
      for (const n of [d.length, d.width, d.height, d.body.y, ...d.body.half, ...d.com]) expect(Number.isFinite(n)).toBe(true);
      // the footprint is the plan view of the DRAWN vehicle (dims.extents), each side grown by the margin times the collision box's half size
      const f = footprint(d, 0.25), e = d.extents; expect(f.halfX).toBeCloseTo((e.max[0] - e.min[0]) / 2 + d.body.half[0] * 0.25, 6); expect(f.halfZ).toBeCloseTo((e.max[2] - e.min[2]) / 2 + d.body.half[2] * 0.25, 6); expect(f.halfX).toBeGreaterThanOrEqual(d.body.half[0] * 1.25 - 1e-9);
      if (d.wheels.length) {
        expect(d.suspension.travel).toBeCloseTo(d.suspension.bump + d.suspension.droop, 9); expect(wheelY(d, d.suspension.rest)).toBeCloseTo(d.wheelRadius, 9);
        expect(wheelY(d, 1) - wheelY(d, 0)).toBeCloseTo(d.suspension.travel, 9); expect(compression01(d, 0)).toBeCloseTo(d.suspension.rest, 9); expect(compression01(d, d.suspension.bump)).toBe(1); expect(compression01(d, -9)).toBe(0);
        expect(d.suspension.hardpointY).toBeCloseTo(d.wheelRadius + d.suspension.length, 9);
        for (const s of d.seats) { expect(Math.abs(s.x)).toBeLessThan(d.body.half[0]); expect(Math.abs(s.z)).toBeLessThan(d.body.half[2]); }
      }
    }
    expect(DIMS.car.seats.length).toBe(4); expect(DIMS.moto.wheels.length).toBe(2); expect(DIMS.heli.seats.map((s) => s.role)).toEqual(['driver', 'gunner']);
    expect(DIMS.heli.rotor!.radius).toBeGreaterThan(3); expect(DIMS.heli.gun!.pitchMin).toBeLessThan(0);
  });
});

describe.each(KINDS)('%s view', (kind) => {
  it('has every anchor, attached to the model', () => {
    const v = createVehicle(kind);
    for (const name of ANCHORS[kind]) {
      const a = v.anchors[name]; expect(a, name).toBeInstanceOf(THREE.Object3D);
      let p: THREE.Object3D | null = a; while (p && p !== v.group) p = p.parent; expect(p, `${name} hangs off the group`).toBe(v.group);
      const at = local(v, a); expect(Number.isFinite(at.x + at.y + at.z)).toBe(true);
    }
    for (let i = 0; i < v.dims.seats.length; i++) { const s = v.dims.seats[i], at = local(v, v.anchors[`seat_${i}`]); expect(at.x).toBeCloseTo(s.x, 5); expect(at.y).toBeCloseTo(s.y, 5); expect(at.z).toBeCloseTo(s.z, 5); }
    for (const m of v.materials) expect(m).toBeInstanceOf(THREE.Material);
    expect(v.materials.length).toBeGreaterThan(0); expect(v.kind).toBe(kind); expect(v.dims).toBe(DIMS[kind]);
    v.dispose();
  });

  it('puts the wheels where dims says, at compression 0, rest and 1', () => {
    const v = createVehicle(kind), d = v.dims; const names = Object.keys(v.anchors).filter((n) => n.startsWith('contact_')); expect(names.length).toBe(d.wheels.length);
    for (const c of [0, d.suspension.rest, 1]) {
      v.setWheels(d.wheels.map(() => ({ compression: c, steer: 0, spin: 1.3, slip: 0, contact: true })));
      d.wheels.forEach((w, i) => {
        const hub = local(v, v.group.getObjectByName(`wheel_${['fl', 'fr', 'rl', 'rr', 'f', 'r'][d.wheels.length === 2 ? i + 4 : i]}`)!), ground = local(v, v.anchors[names[i]]);
        // cars: straight up and down. The motorcycle's fork slides along its rake and its rear wheel swings on an arm, so only the height is exact there.
        const tol = kind === 'moto' ? 0.13 : 1e-5;
        expect(hub.y, `${w.name} hub height at c=${c}`).toBeCloseTo(wheelY(d, c), 4); expect(ground.y).toBeCloseTo(wheelY(d, c) - w.radius, 4);
        expect(Math.abs(hub.x - w.x)).toBeLessThan(1e-5); expect(Math.abs(hub.z - w.z)).toBeLessThan(tol); expect(Math.abs(ground.z - hub.z)).toBeLessThan(1e-4);
      });
      expect(v.wheels.every((w) => w.compression === c)).toBe(true);
    }
    v.dispose();
  });

  it('steers left for a positive angle and only on steered wheels', () => {
    const v = createVehicle(kind), d = v.dims; if (!d.wheels.length) { v.dispose(); return; }
    v.setWheels(d.wheels.map(() => ({ steer: 0.4, compression: d.suspension.rest })));
    d.wheels.forEach((w, i) => { expect(v.wheels[i].steer).toBe(w.steered ? 0.4 : 0); });
    // the front wheel's axle (its mesh's local X) swings so that its forward side points to -X (left)
    const hub = v.group.getObjectByName(d.wheels.length === 2 ? 'wheel_f' : 'wheel_fl')!; v.group.updateWorldMatrix(true, true);
    const fwd = new THREE.Vector3(0, 0, -1).transformDirection(hub.matrixWorld); expect(fwd.x).toBeLessThan(-0.2);
    v.dispose();
  });

  it('follows the rigid body: position is the centre of mass', () => {
    const v = createVehicle(kind), c = v.dims.com;
    v.setChassis({ x: 3, y: 5, z: -2 }, { x: 0, y: 0, z: 0, w: 1 }); expect(v.group.position.x).toBeCloseTo(3, 6); expect(v.group.position.y).toBeCloseTo(5 - c[1], 6); expect(v.group.position.z).toBeCloseTo(-2, 6);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 1.1, -0.7)); v.setChassis({ x: 3, y: 5, z: -2 }, q);
    const com = new THREE.Vector3(c[0], c[1], c[2]); v.group.updateWorldMatrix(true, false); com.applyMatrix4(v.group.matrixWorld);
    expect(com.x).toBeCloseTo(3, 5); expect(com.y).toBeCloseTo(5, 5); expect(com.z).toBeCloseTo(-2, 5);
    v.dispose();
  });

  it('shrugs off NaN, nonsense and out-of-range input', () => {
    const v = createVehicle(kind), junk = [NaN, Infinity, -Infinity, 1e9, -1e9, undefined, null, 'x'] as unknown as number[];
    v.setChassis({ x: 1, y: 2, z: 3 }, { x: 0, y: 0.6, z: 0, w: 0.8 }); const at = v.group.position.clone();
    v.setChassis({ x: NaN, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }); v.setChassis({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 0 }); v.setChassis({ x: 0, y: 0, z: 0 }, { x: NaN, y: 0, z: 0, w: 1 });
    v.setChassis(null as never, undefined as never); expect(v.group.position.equals(at)).toBe(true);
    for (const j of junk) {
      v.setWheels(v.dims.wheels.map(() => ({ compression: j, steer: j, spin: j, slip: j, contact: j as unknown as boolean }))); v.setWheels([undefined, null] as never); v.setWheels(null as never);
      v.setLights({ head: j, brake: j, reverse: j, sign: j, interior: j, damageLeft: j, damageRight: j }); v.setLights(null as never);
      v.setDamage({ front: j, rear: j, left: j, right: j }); v.setDamage(null as never);
      v.setDeploy(j); v.tick(j); v.setSeat(j, null); v.setSeat(99, dummy()); v.setSeat(-1, null); v.setSeatHidden(j, true);
      if (v instanceof Helicopter) { v.setRotor(j, j); v.setRotorTilt(j, j); v.setGun(j, j); v.setInstruments(j, j, j, true); v.setGroundClearance(j); v.setCrashed(j); }
      if (v instanceof Motorcycle) v.setStand(j);
      if (v instanceof CarView) { v.setDoor(0, j); v.setDoor(j, 1); v.update(j, j, j, true, true); }
    }
    v.setWheels(v.dims.wheels.map(() => ({ compression: 7, steer: 40, slip: -3 }))); v.setLights({ head: 9, brake: -4 }); v.setDamage({ front: 12, left: -1 }); v.setDeploy(0.5); v.setDeploy(1); v.tick(0.016);
    for (const w of v.wheels) { expect(w.compression).toBeGreaterThanOrEqual(0); expect(w.compression).toBeLessThanOrEqual(1); expect(Math.abs(w.steer)).toBeLessThanOrEqual(v.dims.maxSteer + 1e-12); expect(w.slip).toBe(0); expect(Number.isFinite(w.spin)).toBe(true); }
    for (const x of Object.values(v.lights)) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); }
    expect(v.lights.head).toBe(1); expect(v.lights.brake).toBe(0); expect(v.damage.front).toBe(1); expect(v.damage.left).toBe(0);
    if (v instanceof Helicopter) { const g = v.dims.gun!; v.setGroundClearance(0); v.setGun(99, -99); expect(v.gunAim.yaw).toBe(g.yawLimit); expect(v.gunAim.pitch).toBe(g.pitchMinLanded); v.setGroundClearance(50); expect(v.gunAim.pitch).toBe(g.pitchMin); v.setCrashed(5); expect(v.crash).toBe(1); v.setRotor(3); v.tick(0.05); } // on the skids the gun stops short of the ground
    if (v instanceof Motorcycle) { v.setStand(4); expect(v.standDown).toBe(1); }
    allFinite(v); v.dispose();
  });

  it('stays inside its triangle and draw-call budget', () => {
    const v = createVehicle(kind), s = v.stats(), b = VEHICLE_BUDGETS[kind];
    expect(s.triangles).toBeLessThanOrEqual(b.triangles); expect(s.draws).toBeLessThanOrEqual(b.draws); expect(s.triangles).toBeGreaterThan(b.triangles * 0.35); // and is not a placeholder box either
    expect(Number.isInteger(s.triangles)).toBe(true);
    // passengers, their boosters and the deploy capsule are not the vehicle's own cost
    v.setSeat(0, dummy()); v.setDeploy(0.4); v.setDeploy(1); expect(v.stats()).toEqual(s);
    v.dispose();
  });

  it('lights are dark when off and switch one by one', () => {
    const v = createVehicle(kind), mat = v.materials[0] as THREE.MeshStandardMaterial, data = () => Array.from(mat.emissiveMap!.image.data as Uint8Array), lit = () => data().reduce((a, b, i) => a + (i % 4 === 3 ? 0 : b), 0);
    v.setLights({ head: 0, brake: 0, reverse: 0, sign: 0, interior: 0 }); v.tick(0); const off = lit();
    if (kind !== 'heli') expect(off).toBe(0); // the helicopter's position lights follow `sign`, its beacon blinks on its own clock
    v.setLights({ head: 1 }); const head = lit(); expect(head).toBeGreaterThan(off);
    v.setLights({ brake: 1 }); if (kind !== 'heli') expect(lit()).toBeGreaterThan(head);
    v.setLights({ head: 1, damageLeft: 1, damageRight: 1 }); if (kind === 'taxi' || kind === 'car') expect(lit()).toBeLessThan(head + 1);
    for (const m of v.materials) if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial !== true) expect(m.type).toMatch(/Mesh(Standard|Basic)Material/);
    v.dispose();
  });

  it('damage moves metal and repair puts every vertex back', () => {
    const v = createVehicle(kind), body = meshes(v.group).find((m) => m.name === 'body')!; expect(body).toBeTruthy();
    const p = body.geometry.attributes.position, before = Float32Array.from(p.array as Float32Array);
    v.setDamage({ front: 1, rear: 0.6, left: 0.8, right: 0.2 }); let moved = 0; for (let i = 0; i < before.length; i++) if (Math.abs((p.array as Float32Array)[i] - before[i]) > 1e-4) moved++;
    expect(moved).toBeGreaterThan(before.length * 0.02); expect(v.anchors.smoke.userData.amount).toBeGreaterThan(0);
    v.setDamage({ front: 0, rear: 0, left: 0, right: 0 }); let off = 0; for (let i = 0; i < before.length; i++) off = Math.max(off, Math.abs((p.array as Float32Array)[i] - before[i]));
    expect(off).toBeLessThan(1e-5); allFinite(v); v.dispose();
  });

  it('seats and releases an occupant', () => {
    const v = createVehicle(kind), c = dummy(), seat = v.anchors.seat_0, d = v.dims.seats[0], outside = new THREE.Group(); outside.add(c.group);
    v.setSeat(0, c); expect(c.group.parent).toBe(seat);
    const feet = local(v, c.group); expect(feet.y + 0.1524 * 0.9).toBeCloseTo(Math.max(d.eye, d.y - 0.26 + 0.1524 * 0.9), 3); // a six-inch occupant is lifted to the seat's eye line
    const tall = dummy(1.9); v.setSeat(0, tall); expect(c.group.parent).toBe(null); expect(tall.group.parent).toBe(seat); expect(local(v, tall.group).y).toBeLessThan(d.y);
    v.setSeatHidden(0, true); expect(seat.visible).toBe(false); v.setSeatHidden(0, false); expect(seat.visible).toBe(true);
    v.setSeat(0, null); expect(tall.group.parent).toBe(null); v.setSeat(0, c); v.dispose(); expect(c.group.parent).toBe(null);
  });

  it('asks a character that can sit for the right pose and sits it on the cushion', () => {
    const v = createVehicle(kind), calls: unknown[] = [];
    const sitter = (h: number) => ({ group: new THREE.Group(), displayHeight: h, setSeated: (k: unknown) => { calls.push(k); } }) as unknown as Character;
    const adult = sitter(1.4), last = v.dims.seats.length - 1, d = v.dims.seats[0];
    v.setSeat(0, adult); expect(calls).toEqual([kind === 'heli' ? 'pilot' : 'driver']); expect(local(v, adult.group).y).toBeCloseTo(Math.max(d.y, d.eye - 0.7), 4); // origin = seat surface, never below the cushion
    v.setSeat(0, null); expect(calls[1]).toBe(null);
    if (last > 0) { const p = sitter(1.4); v.setSeat(last, p); expect(calls[2]).toBe(kind === 'heli' ? 'gunner' : 'passenger'); }
    const tiny = sitter(0.1524); v.setSeat(0, tiny); const y = local(v, tiny.group).y; expect(y).toBeGreaterThan(d.y); expect(y).toBeLessThan(d.eye);
    v.dispose(); expect(calls[calls.length - 1]).toBe(null);
  });

  it('deploys from a capsule: small at 0, exactly itself at 1', () => {
    const v = createVehicle(kind); v.setDeploy(0); const s0 = v.group.scale.clone(); expect(Math.max(s0.x, s0.y, s0.z)).toBeLessThan(0.12); expect(v.group.getObjectByName('capsule')!.visible).toBe(true);
    let last = 0; for (let i = 1; i <= 10; i++) { v.setDeploy(i / 10); const s = v.group.scale; expect(s.x > 0 && s.y > 0 && s.z > 0).toBe(true); last = s.z; }
    expect(last).toBe(1); expect(v.group.scale.equals(new THREE.Vector3(1, 1, 1))).toBe(true); expect(v.group.getObjectByName('capsule')!.visible).toBe(false); allFinite(v); v.dispose();
  });

  it('dispose releases every geometry, material and texture it made', () => {
    const v = createVehicle(kind); v.setDeploy(0.5); v.setDeploy(1); v.setSeat(0, dummy()); v.setDamage({ front: 1 }); v.tick(0.05);
    const things = new Set<THREE.EventDispatcher<{ dispose: object }>>();
    for (const m of meshes(v.group)) { things.add(m.geometry as never); for (const mat of Array.isArray(m.material) ? m.material : [m.material]) { things.add(mat as never); const s = mat as THREE.MeshStandardMaterial; for (const t of [s.map, s.emissiveMap]) if (t) things.add(t as never); } }
    for (const m of v.materials) things.add(m as never);
    let gone = 0; for (const t of things) t.addEventListener('dispose', () => { gone++; });
    expect(things.size).toBeGreaterThan(3); v.dispose(); expect(gone).toBe(things.size); expect(v.group.parent).toBe(null);
  });
});

describe('the surface Game.ts uses', () => {
  it('new Taxi() / group / update / setDriver still work', () => {
    const t = new Taxi(); expect(t.group).toBeInstanceOf(THREE.Group); expect(t.kind).toBe('taxi'); expect(t.dims).toBe(TAXI_DIMS);
    t.group.position.set(4, 0, 9); t.group.rotation.y = 1.2;
    const c = dummy(); t.setDriver(c); expect(c.group.parent).toBe(t.anchors.seat_0); t.setDriver(null); expect(c.group.parent).toBe(null);
    for (let i = 0; i < 30; i++) t.update(1 / 60, i * 0.4, 0.5, true, true);
    expect(t.lights.head).toBe(1); expect(t.wheels[0].spin).not.toBe(0); expect(t.wheels[0].steer).toBeLessThan(0); expect(t.wheels[2].steer).toBe(0); // Game's steer is positive = right, the view's is positive = left
    for (let i = 0; i < 10; i++) t.update(1 / 60, 12 - i * 1.2, 0, true, true); expect(t.lights.brake).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) t.update(1 / 60, -2, 0, true, false); expect(t.lights.reverse).toBeGreaterThan(0); expect(t.lights.head).toBe(0);
    expect(t.group.position.x).toBe(4); expect(t.group.rotation.y).toBe(1.2); allFinite(t); t.dispose();
    const car = new Car(0x2f5d8a); expect(car.kind).toBe('car'); expect(car.anchors.sign).toBeUndefined(); car.dispose();
  });
});

describe('VehicleDebug', () => {
  it('draws every vehicle in one preallocated LineSegments', () => {
    const dbg = new VehicleDebug(256), pos = dbg.object.geometry.attributes.position.array; expect(dbg.object).toBeInstanceOf(THREE.LineSegments); expect(dbg.segments).toBe(0);
    const counts: number[] = [];
    for (const k of KINDS) { const v = createVehicle(k), t = telemetryFromView(v, { velocity: [1, 0, -6], slip: 0.5 }); if (t.wheels) expect(t.wheels.length).toBe(v.dims.wheels.length * WHEEL_STRIDE); dbg.update(t); counts.push(dbg.segments); expect(dbg.segments).toBeGreaterThan(15); v.dispose(); }
    expect(counts[3]).toBeGreaterThan(40); // the helicopter adds its thrust arrow and rotor disc
    dbg.update({ com: [NaN, 0, 0], velocity: [NaN, Infinity, 1], wheels: new Array(WHEEL_STRIDE * 2).fill(NaN), box: new Array(10).fill(NaN), heli: new Array(10).fill(NaN) });
    const p = dbg.object.geometry.attributes.position.array as Float32Array; for (let i = 0; i < dbg.segments * 6; i++) expect(Number.isFinite(p[i])).toBe(true);
    const many = createVehicle('taxi'), t = telemetryFromView(many); dbg.begin(); for (let i = 0; i < 40; i++) dbg.add(t); dbg.end(); expect(dbg.segments).toBeLessThanOrEqual(256); // full: extra lines are dropped, nothing grows
    expect(dbg.object.geometry.attributes.position.array).toBe(pos);
    dbg.visible = false; dbg.update(t); expect(dbg.segments).toBe(0); dbg.update(null); many.dispose();
    let gone = 0; dbg.object.geometry.addEventListener('dispose', () => gone++); dbg.material.addEventListener('dispose', () => gone++); dbg.dispose(); expect(gone).toBe(2);
  });
});

describe('PlacementGhost', () => {
  it('is the vehicle in three draw calls, green or red', () => {
    for (const k of KINDS) {
      const g = new PlacementGhost(k), ms = meshes(g.group); expect(ms.length).toBe(3); expect(g.stats().draws).toBe(3); expect(g.stats().triangles).toBeLessThanOrEqual(VEHICLE_BUDGETS[k].triangles);
      const fill = g.materials[1] as THREE.MeshBasicMaterial; expect(fill.transparent).toBe(true); expect(fill.opacity).toBeLessThan(0.6);
      const ok = fill.color.getHex(); g.setValid(false); expect(fill.color.getHex()).not.toBe(ok); expect(fill.color.r).toBeGreaterThan(fill.color.g); g.setValid(true); expect(fill.color.getHex()).toBe(ok); expect(fill.color.g).toBeGreaterThan(fill.color.r);
      g.setPose(3, 0, 4, 1); g.setPose(NaN, 0, 0, 0); expect(g.group.position.x).toBe(3); g.tick(NaN); g.tick(0.1);
      const box = new THREE.Box3().setFromObject(ms[1]); expect(box.max.y - box.min.y).toBeGreaterThan(0.8);
      let gone = 0; const things = new Set<THREE.EventDispatcher<{ dispose: object }>>(); for (const m of ms) { things.add(m.geometry as never); things.add(m.material as never); }
      for (const t of things) t.addEventListener('dispose', () => gone++); g.dispose(); expect(gone).toBe(things.size);
    }
    expect(deployProgress(0)).toBe(0); expect(deployProgress(1e9)).toBe(1); expect(deployProgress(NaN)).toBe(0); expect(deployProgress(0.75, 1.5)).toBeCloseTo(0.5, 9);
  });
});
