/**
 * Regression tests for the vehicle views: one test per defect a review found, each written to FAIL on the build that
 * had the defect. They measure the built geometry, not the numbers the builders were given.
 */
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { CONFIG } from '@dr/shared';
import type { Character } from '../src/player/Character';
import {
  DIMS, HELI_DIMS, TAXI_DIMS, footprint, staticSag, type VehicleDims, type VehicleKind, type VehicleView,
  Taxi, Car, CarView, Motorcycle, Helicopter, createVehicle, PlacementGhost, deployProgress, DEPLOY_CLEARANCE,
} from '../src/vehicles';

const KINDS: VehicleKind[] = ['taxi', 'car', 'moto', 'heli'];
const dummy = (h = 0.1524) => ({ group: new THREE.Group(), displayHeight: h }) as unknown as Character;
const meshOf = (v: VehicleView, name: string) => { let m: THREE.Mesh | undefined; v.group.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.name === name) m = o as THREE.Mesh; }); if (!m) throw new Error(`no mesh ${name}`); return m; };
const drawn = (o: THREE.Object3D) => { for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false; return true; };
/** Every vertex of `m` in the model frame of `v` (the view sits at the origin in these tests, so world = model). */
function verts(v: VehicleView, m: THREE.Mesh, out: THREE.Vector3[] = []) {
  v.group.updateWorldMatrix(true, true); const g = m.geometry, P = g.attributes.position, idx = g.index;
  const n = idx ? idx.count : P.count; for (let i = 0; i < n; i++) out.push(new THREE.Vector3().fromBufferAttribute(P, idx ? idx.getX(i) : i).applyMatrix4(m.matrixWorld));
  return out;
}
/** All meshes that are the vehicle at rest: no capsule or booster, and (helicopter) not the main rotor, which dims.extents leaves out. */
function parts(v: VehicleView, rotor = false) {
  const out: THREE.Mesh[] = []; v.group.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh || o.userData.optional) return; if (!rotor && (o.name === 'rotor-blades' || o.name === 'rotor-disc')) return; out.push(m); });
  return out;
}
const inBox = (p: THREE.Vector3, b: { min: number[]; max: number[] }, e = 0) => p.x >= b.min[0] - e && p.x <= b.max[0] + e && p.y >= b.min[1] - e && p.y <= b.max[1] + e && p.z >= b.min[2] - e && p.z <= b.max[2] + e;
const col = (hex: number) => new THREE.Color(hex);
const same = (C: THREE.BufferAttribute, i: number, c: THREE.Color) => Math.abs(C.getX(i) - c.r) < 2e-3 && Math.abs(C.getY(i) - c.g) < 2e-3 && Math.abs(C.getZ(i) - c.b) < 2e-3;

describe('wheels roll the way the vehicle goes', () => {
  it.each(['taxi', 'car', 'moto'] as VehicleKind[])('%s: +spin carries the top of EVERY wheel forward', (kind) => {
    const v = createVehicle(kind), d = v.dims; const hubs: THREE.Object3D[] = []; v.group.traverse((o) => { if (o.name.startsWith('wheel_')) hubs.push(o); }); expect(hubs.length).toBe(d.wheels.length);
    const quat = (h: THREE.Object3D) => { v.group.updateWorldMatrix(true, true); return (h.children[0] as THREE.Mesh).getWorldQuaternion(new THREE.Quaternion()); };
    v.setWheels(d.wheels.map(() => ({ spin: 0 })));
    // the point of each wheel that is on top now (in the wheel's own frame: the motorcycle's front hub is raked, so that is not its local +Y)
    const tops = hubs.map((h) => new THREE.Vector3(0, d.wheelRadius, 0).applyQuaternion(quat(h).invert()));
    v.setWheels(d.wheels.map(() => ({ spin: 0.2 })));
    hubs.forEach((h, i) => { const p = tops[i].clone().applyQuaternion(quat(h)); expect(p.z, `${h.name} top after +0.2 rad`).toBeCloseTo(-d.wheelRadius * Math.sin(0.2), 4); expect(p.y).toBeCloseTo(d.wheelRadius * Math.cos(0.2), 4); expect(Math.abs(p.x)).toBeLessThan(1e-6); }); // forward is -Z, on the left side as on the right
    v.dispose();
  });
  it('Taxi.update (what Game.ts calls) rolls all four the same way when driving forward', () => {
    const t = new Taxi(); t.update(1 / 60, 10, 0, true, true); t.group.updateWorldMatrix(true, true);
    const z = ['fl', 'fr', 'rl', 'rr'].map((n) => { const m = t.group.getObjectByName(`wheel_${n}`)!.children[0]; return new THREE.Vector3(0, 1, 0).applyQuaternion(m.getWorldQuaternion(new THREE.Quaternion())).z; });
    for (const x of z) { expect(x).toBeLessThan(-0.01); expect(x).toBeCloseTo(z[0], 6); }
    t.dispose();
  });
});

describe('helicopter: the main rotor meets nothing', () => {
  it('no blade enters the fin, the tail rotor disc, the boom, the stabiliser or the cabin at any lean or blade position', () => {
    const h = new Helicopter(), d = h.dims, rot = d.rotor!, blades = meshOf(h, 'rotor-blades'), P = blades.geometry.attributes.position;
    const boxes = d.hull.filter((b) => b.name !== 'engine' && b.name !== 'turret').concat([{ name: 'cowling', min: [-0.5, 2.0, -0.95], max: [0.5, rot.hub[1] - 0.4, 2.1] }]);
    const th = rot.tailHub, p = new THREE.Vector3(); let worst = Infinity, hits = 0;
    for (const pitch of [-rot.tilt, 0, rot.tilt]) for (const roll of [-rot.tilt, 0, rot.tilt]) for (let a = 0; a < 36; a++) {
      h.setRotorTilt(pitch, roll); h.setRotor(0, (a / 36) * Math.PI * 2); h.group.updateWorldMatrix(true, true);
      for (let i = 0; i < P.count; i++) {
        p.fromBufferAttribute(P, i); if (Math.hypot(p.x, p.z) < 0.7) continue; p.applyMatrix4(blades.matrixWorld); // the hub itself sits on the mast
        for (const b of boxes) if (inBox(p, b)) hits++;
        const r = Math.hypot(p.y - th[1], p.z - th[2]); if (Math.abs(p.x - th[0]) < 0.12 && r < rot.tailRadius) hits++; // the tail rotor's disc
        if (p.z > 4) worst = Math.min(worst, p.y);
      }
    }
    expect(hits).toBe(0); expect(worst).toBeLessThan(2.4); // the lean is real: tips come down over the boom, they just have nothing to meet
    h.dispose();
  });
  it('fin and tail rotor stand wholly behind the disc in plan, by construction', () => {
    const h = new Helicopter(), d = h.dims, rot = d.rotor!; expect(rot.tailHub[2] - rot.tailRadius).toBeGreaterThan(rot.radius + 0.1);
    // everything of the airframe that is tall enough for a leaning blade to reach (above 2.25 m, aft of the mast fairing) is outside the blade circle
    let near = Infinity; for (const p of verts(h, meshOf(h, 'body'))) if (p.z > 2.2 && p.y > 2.25) near = Math.min(near, Math.hypot(p.x, p.z));
    expect(near).toBeGreaterThan(rot.radius + 0.2);
    expect(d.length).toBeCloseTo(rot.tailHub[2] + rot.tailRadius - (-3.25), 6);
    h.dispose();
  });
  it('a wreck hangs its tail on the ground, not through it', () => {
    const h = new Helicopter(); h.setCrashed(1); let low = Infinity; for (const m of [meshOf(h, 'body'), meshOf(h, 'tail-rotor-blades')]) for (const p of verts(h, m)) low = Math.min(low, p.y);
    expect(low).toBeGreaterThan(-0.03);
    const b = meshOf(h, 'body').geometry, c = b.boundingSphere!.center, r = b.boundingSphere!.radius; let far = 0; const P = b.attributes.position, q = new THREE.Vector3();
    for (let i = 0; i < P.count; i++) far = Math.max(far, q.fromBufferAttribute(P, i).distanceTo(c));
    expect(far).toBeLessThanOrEqual(r + 1e-4); // the bounds follow the broken boom: frustum culling keeps working
    h.dispose();
  });
});

describe('car doors', () => {
  it.each(['taxi', 'car'] as const)('%s: an open front door is a slab with an inner face, seen from behind', (kind) => {
    for (const side of [0, 1]) {
      const v = createVehicle(kind) as CarView, body = meshOf(v, 'body'), P = body.geometry.attributes.position, shut = Float32Array.from(P.array as Float32Array);
      v.setDoor(side, 1); const open = P.array as Float32Array; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
      // someone standing behind the car, off the open door's side, looks forward and inwards: which moved triangles face them?
      const eye = new THREE.Vector3(side ? 0.45 : -0.45, 0, 0.9).normalize(); let area = 0, outer = 0;
      for (let i = 0; i < P.count; i += 3) {
        let moved = false; for (let k = 0; k < 9; k++) if (Math.abs(open[i * 3 + k] - shut[i * 3 + k]) > 1e-4) moved = true; if (!moved) continue;
        a.fromArray(open, i * 3); b.fromArray(open, i * 3 + 3); c.fromArray(open, i * 3 + 6); n.crossVectors(b.sub(a), c.sub(a)); const ar = n.length() / 2; n.normalize();
        if (n.dot(eye) > 0.5) area += ar; else if (n.dot(eye) < -0.5) outer += ar;
      }
      expect(area, `inner face of door ${side}`).toBeGreaterThan(0.5); expect(outer).toBeGreaterThan(0.5); // about 0.8 m2 of door card, and the skin on the other side
      // the door's window swings with it and is drawn from both sides
      const glass = meshOf(v, 'glass'); expect((glass.material as THREE.Material).side).toBe(THREE.DoubleSide);
      // an opened door reaches outside the shut car's bounds: culling must know
      const s = body.geometry.boundingSphere!, q = new THREE.Vector3(); let far = 0; for (let i = 0; i < P.count; i++) far = Math.max(far, q.fromBufferAttribute(P, i).distanceTo(s.center)); expect(far).toBeLessThanOrEqual(s.radius + 1e-4);
      v.setDoor(side, 0); let off = 0; for (let i = 0; i < shut.length; i++) off = Math.max(off, Math.abs(open[i] - shut[i])); expect(off).toBeLessThan(1e-6);
      v.dispose();
    }
  });
  it('the body keeps a sill and jambs in the opening', () => {
    const v = new Taxi(), body = meshOf(v, 'body'), P = body.geometry.attributes.position, shut = Float32Array.from(P.array as Float32Array); v.setDoor(1, 1); const open = P.array as Float32Array;
    // static (unmoved) triangles inside the door opening that face up or along the car: the step and the two jambs
    let step = 0, jamb = 0; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < P.count; i += 3) {
      let moved = false; for (let k = 0; k < 9; k++) if (Math.abs(open[i * 3 + k] - shut[i * 3 + k]) > 1e-4) moved = true; if (moved) continue;
      a.fromArray(open, i * 3); b.fromArray(open, i * 3 + 3); c.fromArray(open, i * 3 + 6); const cx = (a.x + b.x + c.x) / 3, cy = (a.y + b.y + c.y) / 3, cz = (a.z + b.z + c.z) / 3;
      if (cx < 0.84 || cx > 0.96 || cy < 0.2 || cy > 0.96 || cz < -0.76 || cz > 0.44) continue; n.crossVectors(b.sub(a), c.sub(a)); const ar = n.length() / 2; n.normalize();
      if (n.y > 0.5) step += ar; if (Math.abs(n.z) > 0.9) jamb += ar; // the step slopes from the floor's edge down to the rocker
    }
    expect(step).toBeGreaterThan(0.05); expect(jamb).toBeGreaterThan(0.08); v.dispose();
  });
});

describe('ground clearance is what dims says', () => {
  const lowest = (v: VehicleView, keep: (p: THREE.Vector3) => boolean = () => true) => { let y = Infinity; for (const p of verts(v, meshOf(v, 'body'))) if (keep(p)) y = Math.min(y, p.y); return y; };
  it.each(['taxi', 'car', 'moto'] as VehicleKind[])('%s: the lowest drawn point of the body is dims.clearance, and it stays off the road on the bump stops', (kind) => {
    const v = createVehicle(kind), d = v.dims, low = lowest(v);
    expect(low).toBeGreaterThanOrEqual(d.clearance - 1e-4); expect(low).toBeLessThan(d.clearance + 0.02);
    expect(d.clearance - d.suspension.bump).toBeGreaterThan(0.05);                    // every wheel on its bump stop
    const sag = staticSag(d); expect(sag).toBeGreaterThan(0); expect(sag).toBeLessThanOrEqual(d.suspension.bump); expect(d.clearance - sag).toBeGreaterThan(0.05); // parked, as the tuning predicts
    v.dispose();
  });
  it('helicopter: the turret ball is the lowest thing between the skids, at dims.clearance', () => {
    const h = new Helicopter(), d = h.dims, low = lowest(h, (p) => Math.abs(p.x) < 0.8); expect(low).toBeGreaterThanOrEqual(d.clearance - 1e-3); expect(low).toBeLessThan(d.clearance + 0.02);
    let skid = Infinity; for (const p of verts(h, meshOf(h, 'body'))) skid = Math.min(skid, p.y); expect(skid).toBeCloseTo(0, 2); // and the skids stand on the ground
    for (const p of d.skids!.points) { expect(p[1]).toBe(0); expect(Math.abs(p[0])).toBe(d.skids!.x); }
    h.dispose();
  });
});

describe('dims describe the drawn model', () => {
  it.each(KINDS)('%s: every drawn vertex is inside dims.hull, and dims.extents is tight round them', (kind) => {
    const v = createVehicle(kind), d = v.dims; const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity); const out: Record<string, number> = {};
    for (const m of parts(v)) for (const p of verts(v, m)) { lo.min(p); hi.max(p); if (!d.hull.some((b) => inBox(p, b, 0.003))) out[m.name || m.parent!.name] = (out[m.name || m.parent!.name] ?? 0) + 1; }
    expect(out, `vertices outside every hull box (measured ${lo.toArray().map((x) => x.toFixed(3))} .. ${hi.toArray().map((x) => x.toFixed(3))})`).toEqual({});
    const e = d.extents; for (let k = 0; k < 3; k++) { expect(lo.getComponent(k)).toBeGreaterThanOrEqual(e.min[k] - 0.003); expect(hi.getComponent(k)).toBeLessThanOrEqual(e.max[k] + 0.003); expect(lo.getComponent(k) - e.min[k]).toBeLessThan(0.06); expect(e.max[k] - hi.getComponent(k)).toBeLessThan(0.06); }
    expect(d.length).toBeCloseTo(hi.z - lo.z, 1); expect(Math.abs(d.length - (hi.z - lo.z))).toBeLessThan(0.04);
    if (kind === 'taxi' || kind === 'car') {
      // bumper to bumper is the collision box's length: nothing drawn reaches past the ends of the box
      expect(lo.z).toBeGreaterThanOrEqual(-d.body.half[2] - 1e-3); expect(hi.z).toBeLessThanOrEqual(d.body.half[2] + 1e-3); expect(d.length).toBe(d.body.half[2] * 2);
      let w = 0, roof = 0; for (const p of verts(v, meshOf(v, 'body'))) { if (p.y < 0.9) w = Math.max(w, Math.abs(p.x)); if (Math.abs(p.z - 0.28) > 0.2 || kind === 'car') roof = Math.max(roof, p.y); }
      expect(w * 2).toBeGreaterThanOrEqual(d.width - 1e-3); expect(w * 2).toBeLessThan(d.width + 0.07); // width is the body without mirrors; handles and bumper ends are the few centimetres over
      expect(roof).toBeCloseTo(d.height, 2);
    } else if (kind === 'moto') {
      expect(lo.z).toBeGreaterThanOrEqual(-d.body.half[2]); expect(hi.z).toBeLessThanOrEqual(d.body.half[2]); expect(hi.x - lo.x).toBeCloseTo(d.width, 1); expect(Math.abs(hi.y - d.height)).toBeLessThan(0.02);
    } else {
      expect(Math.abs(hi.x - lo.x - d.width)).toBeLessThan(0.02); let top = 0; for (const p of verts(v, meshOf(v, 'body'))) top = Math.max(top, p.y); expect(top).toBeCloseTo(d.height, 2);
    }
    v.dispose();
  });
  it.each(KINDS)('%s: the deployment footprint covers everything drawn, margin on top', (kind) => {
    const v = createVehicle(kind), d = v.dims, f0 = footprint(d), f = footprint(d, DEPLOY_CLEARANCE);
    for (const m of parts(v)) for (const p of verts(v, m)) { expect(p.x >= f0.minX - 0.003 && p.x <= f0.maxX + 0.003 && p.z >= f0.minZ - 0.003 && p.z <= f0.maxZ + 0.003, `${m.name} at ${p.x.toFixed(3)}, ${p.z.toFixed(3)}`).toBe(true); }
    expect(f.minX).toBeCloseTo(f0.minX - d.body.half[0] * DEPLOY_CLEARANCE, 9); expect(f.maxZ).toBeCloseTo(f0.maxZ + d.body.half[2] * DEPLOY_CLEARANCE, 9);
    expect(f.halfX).toBeCloseTo((f.maxX - f.minX) / 2, 9); expect(f.centreZ).toBeCloseTo((f.minZ + f.maxZ) / 2, 9); expect(f.height).toBeGreaterThanOrEqual(d.extents.max[1]);
    if (kind === 'heli') {
      // the tail is far outside the cabin-sized collision box, and the blades sweep further still
      expect(f0.maxZ).toBeGreaterThan(d.body.half[2] + 3); expect(f0.rotor!.radius).toBe(d.rotor!.radius); expect(f.rotor!.radius).toBeGreaterThan(d.rotor!.radius);
      for (const p of verts(v, meshOf(v, 'rotor-blades'))) expect(Math.hypot(p.x - f0.rotor!.x, p.z - f0.rotor!.z)).toBeLessThanOrEqual(f0.rotor!.radius + 0.01);
    } else expect(f0.rotor).toBeUndefined();
    v.dispose();
  });
  it('driven wheels, mass and seats are the tuning\'s', () => {
    const tun = (CONFIG as unknown as { vehicles: Record<string, { drive: string; mass: number; seats: number[][] }>; heli: { mass: number; seats: number[][] } });
    for (const k of ['taxi', 'car', 'moto'] as const) {
      const d = DIMS[k], drive = tun.vehicles[k].drive;
      for (const w of d.wheels) { const front = w.z < 0; expect(w.driven, `${k} ${w.name} (${drive} wheel drive)`).toBe(drive === 'all' || (drive === 'front') === front); }
      expect(d.mass).toBe(tun.vehicles[k].mass);
      d.seats.forEach((s, i) => { const t = tun.vehicles[k].seats[i]; expect(s.tuned).toEqual([t[1], d.body.y + t[2], t[3]]); expect(s.x).toBe(t[1]); expect(s.z).toBe(t[3]); });
    }
    expect(DIMS.car.wheels.filter((w) => w.driven).map((w) => w.name)).toEqual(['front left', 'front right']); expect(DIMS.taxi.wheels.filter((w) => w.driven).map((w) => w.name)).toEqual(['rear left', 'rear right']);
    expect(HELI_DIMS.mass).toBe(tun.heli.mass); HELI_DIMS.seats.forEach((s, i) => expect(s.tuned).toEqual([tun.heli.seats[i][1], HELI_DIMS.body.y + tun.heli.seats[i][2], tun.heli.seats[i][3]]));
    expect(TAXI_DIMS.inertiaHalf).toEqual(TAXI_DIMS.body.half); expect(HELI_DIMS.inertiaHalf[2]).toBeGreaterThan(HELI_DIMS.body.half[2]);
  });
});

describe('wheels and the body keep out of each other', () => {
  it.each(['taxi', 'car'] as const)('%s: nothing of the body is inside a wheel, straight or on full lock, hanging, at rest or on the bump stops', (kind) => {
    const v = createVehicle(kind), d = v.dims, body = verts(v, meshOf(v, 'body')), R = d.wheelRadius, rim = R * 0.63, inv = new THREE.Matrix4(), q = new THREE.Vector3(); const bad: string[] = [];
    v.setWheels(d.wheels.map(() => ({ steer: 9 }))); for (const w of v.wheels) expect(Math.abs(w.steer)).toBeLessThanOrEqual(d.maxSteer + 1e-12); expect(v.wheels[0].steer).toBe(d.maxSteer); expect(v.wheels[2].steer).toBe(0);
    for (const steer of [0, d.maxSteer, -d.maxSteer]) for (const c of [0, d.suspension.rest, 1]) {
      v.setWheels(d.wheels.map(() => ({ steer, compression: c }))); v.group.updateWorldMatrix(true, true);
      d.wheels.forEach((w, i) => {
        const hub = v.group.getObjectByName(`wheel_${['fl', 'fr', 'rl', 'rr'][i]}`)!.children[0]; inv.copy(hub.matrixWorld).invert(); const hw = w.width / 2;
        for (const p of body) {
          if (Math.abs(p.x - w.x) > 0.5 || Math.abs(p.z - w.z) > 0.5) continue; q.copy(p).applyMatrix4(inv); const r = Math.hypot(q.y, q.z); if (r >= R - 0.002 || Math.abs(q.x) >= hw - 0.002) continue; // wheel frame: axle along X, outer face +X
          // The back of the wheel is a hollow dish (a cone from the back plate out to the rim's edge) with a drum in the
          // middle: the suspension arm ends in there, as on a car. Everything else inside the cylinder is tyre or wheel.
          const cone = rim - 0.03 + 0.03 * Math.min(1, Math.max(0, (-q.x - 0.3 * hw) / (0.5 * hw))), hollow = q.x < -0.3 * hw - 0.003 && r < cone - 0.004 && !(r < R * 0.2 + 0.004 && q.x > -0.55 * hw - 0.004); if (hollow) continue;
          bad.push(`${w.name} steer ${steer.toFixed(2)} c ${c.toFixed(2)}: body vertex ${p.x.toFixed(3)}, ${p.y.toFixed(3)}, ${p.z.toFixed(3)}`);
        }
      });
    }
    expect(bad.slice(0, 8)).toEqual([]); v.dispose();
  });
});

describe('helicopter turret', () => {
  it('cannot be pointed into the ground it stands on, and gets its whole arc back in the air', () => {
    const h = new Helicopter(), g = h.dims.gun!, gun = meshOf(h, 'gun'); let low = Infinity;
    expect(g.pitchMinLanded).toBeGreaterThan(g.pitchMin); expect(g.pitchMinLanded).toBeLessThan(-0.15);
    for (let yaw = -g.yawLimit; yaw <= g.yawLimit + 1e-9; yaw += g.yawLimit / 6) for (let pitch = g.pitchMin; pitch <= g.pitchMax + 1e-9; pitch += 0.1) {
      h.setGun(yaw, pitch); expect(h.gunAim.pitch).toBeGreaterThanOrEqual(g.pitchMinLanded); expect(h.gunAim.yaw).toBeCloseTo(yaw, 9); for (const p of verts(h, gun)) low = Math.min(low, p.y);
    }
    expect(low).toBeGreaterThan(0.02); expect(low).toBeLessThan(0.08); // it comes right down to the ground, and stops
    h.setGun(0.4, -99); expect(h.gunAim.pitch).toBe(g.pitchMinLanded);
    h.setGroundClearance(0.3); const mid = h.gunAim.pitch; expect(mid).toBeLessThan(g.pitchMinLanded); expect(mid).toBeGreaterThan(g.pitchMin); // the request is remembered: the gun follows as the ground falls away
    low = Infinity; for (const p of verts(h, gun)) low = Math.min(low, p.y + 0.3); expect(low).toBeGreaterThan(0.02);
    h.setGroundClearance(5); expect(h.gunAim.pitch).toBe(g.pitchMin);
    h.setInstruments(0, 0, 1); expect(h.gunAim.pitch).toBe(g.pitchMinLanded); h.setInstruments(40, 30, 1); expect(h.gunAim.pitch).toBe(g.pitchMin); // the altimeter feeds it
    h.setGroundClearance(NaN); expect(h.gunAim.pitch).toBe(g.pitchMinLanded); h.setGun(0, 0.2); expect(h.gunAim.pitch).toBeCloseTo(0.2, 9);
    h.dispose();
  });
  it('the pilot looks out through glass: ahead, up over the nose and down past the panel on the gunner\'s side', () => {
    const h = new Helicopter(); h.group.updateWorldMatrix(true, true); const eye = h.anchors.camera_cockpit.getWorldPosition(new THREE.Vector3()), ray = new THREE.Raycaster(); const body = meshOf(h, 'body');
    const firstOpaque = (yawRight: number, up: number) => { const d = new THREE.Vector3(Math.sin(yawRight) * Math.cos(up), Math.sin(up), -Math.cos(yawRight) * Math.cos(up)); ray.set(eye, d); const hit = ray.intersectObject(body, false)[0]; return hit ? hit.distance : Infinity; };
    expect(firstOpaque(0, 0)).toBeGreaterThan(3);                  // straight ahead: through the windscreen
    expect(firstOpaque(0.1, 0.38)).toBeGreaterThan(3);             // up and ahead: the eyebrow strip, where there used to be roof
    expect(firstOpaque(0.45, -0.35)).toBeGreaterThan(1.9);         // down to the right: past where the full-width panel housing used to be, to the chin window
    expect(firstOpaque(-0.1, -0.35)).toBeLessThan(1.3);            // down in front of the pilot: the instruments are still there
    h.dispose();
  });
});

describe('seats', () => {
  it.each(KINDS)('%s: something that is not a character is refused before it can poison the view', (kind) => {
    const v = createVehicle(kind); const things = new Set<THREE.BufferGeometry>(); v.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) things.add(m.geometry); }); let gone = 0; for (const g of things) g.addEventListener('dispose', () => gone++);
    for (const junk of [{}, { group: null }, { group: {} }, 7, 'x', [], { displayHeight: 1 }]) expect(() => v.setSeat(0, junk as never)).not.toThrow();
    expect(v.anchors.seat_0.children.length).toBe(0); expect(() => v.tick(0.016)).not.toThrow(); expect(() => v.setSeat(0, null)).not.toThrow();
    const c = dummy(); v.setSeat(0, c); expect(c.group.parent).toBe(v.anchors.seat_0); v.setSeat(0, {} as never); expect(c.group.parent).toBe(v.anchors.seat_0); // a refused occupant does not evict the real one
    expect(() => v.dispose()).not.toThrow(); expect(gone).toBe(things.size); expect(c.group.parent).toBe(null);
  });
  it('dispose frees the GPU resources even if an occupant blows up on the way out', () => {
    const v = new Taxi(), c = dummy(); v.setSeat(0, c); let gone = 0; v.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.addEventListener('dispose', () => gone++); });
    Object.defineProperty(c, 'group', { get() { throw new Error('gone'); } }); expect(() => v.dispose()).not.toThrow(); expect(gone).toBeGreaterThan(3);
  });
  it('one character, one seat: moving across empties the seat they came from, booster and all', () => {
    const v = new Car(), c = dummy(); v.setSeat(0, c); const b0 = v.group.getObjectByName('booster_0')!; expect(b0.visible).toBe(true); expect(v.anchors.seat_0.position.y).toBeGreaterThan(v.dims.seats[0].y + 0.3);
    v.setSeat(1, c); expect(c.group.parent).toBe(v.anchors.seat_1); expect(v.anchors.seat_0.children.length).toBe(0); expect(b0.visible).toBe(false); expect(v.anchors.seat_0.position.y).toBe(v.dims.seats[0].y);
    expect(v.group.getObjectByName('booster_1')!.visible).toBe(true); v.setSeat(0, null); expect(c.group.parent).toBe(v.anchors.seat_1); // emptying the old seat again leaves them where they are
    v.setSeat(1, null); expect(c.group.parent).toBe(null); v.dispose();
  });
});

describe('deployment', () => {
  it('the placement ghost is whole triangles, the vehicle\'s own, inside the footprint it draws', () => {
    for (const k of KINDS) {
      const g = new PlacementGhost(k), v = createVehicle(k), P = (g.group.getObjectByName('ghost') as THREE.Mesh).geometry.attributes.position, s = g.stats();
      let want = 0; v.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.visible && !o.userData.optional) want += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3; });
      expect(Number.isInteger(s.triangles)).toBe(true); expect(P.count % 3).toBe(0); expect(s.triangles).toBe(want); // every visible triangle of the vehicle, once: an indexed part used to be read as 1 1/3 triangles and shear everything after it
      const f = g.footprint; expect(f).toEqual(footprint(DIMS[k], DEPLOY_CLEARANCE)); const p = new THREE.Vector3(); let out = 0;
      for (let i = 0; i < P.count; i++) { p.fromBufferAttribute(P, i); const inRect = p.x >= f.minX && p.x <= f.maxX && p.z >= f.minZ && p.z <= f.maxZ, inDisc = !!f.rotor && Math.hypot(p.x - f.rotor.x, p.z - f.rotor.z) <= f.rotor.radius; if (!inRect && !inDisc) out++; }
      expect(out).toBe(0);
      // the outline on the ground is that rectangle (and the helicopter's rotor circle)
      const L = (g.group.getObjectByName('ghost-footprint') as THREE.LineSegments).geometry.attributes.position; let zmax = -Infinity, xmax = -Infinity; for (let i = 0; i < 8; i++) { zmax = Math.max(zmax, L.getZ(i)); xmax = Math.max(xmax, L.getX(i)); }
      expect(zmax).toBeCloseTo(f.maxZ, 6); expect(xmax).toBeCloseTo(f.maxX, 6);
      g.dispose(); v.dispose();
    }
  });
  it.each(KINDS)('%s: at t = 0 only the capsule is drawn', (kind) => {
    const v = createVehicle(kind); v.setDeploy(0); const seen: string[] = []; v.group.traverse((o) => { if ((o as THREE.Mesh).isMesh && drawn(o)) seen.push(o.name); });
    expect(seen.sort()).toEqual(['capsule-a', 'capsule-b']); // the motorcycle's fork and swing arm used to stay behind, full size inside a 5 % scale
    v.setDeploy(0.5); let n = 0; v.group.traverse((o) => { if ((o as THREE.Mesh).isMesh && drawn(o)) n++; }); expect(n).toBeGreaterThan(3); v.setDeploy(1); v.dispose();
  });
  it('deployProgress never returns NaN', () => {
    for (const s of [NaN, Infinity, -Infinity, 0, -5, undefined as unknown as number, 'x' as unknown as number]) for (const e of [NaN, -1, 0, 0.7, 1e9]) { const t = deployProgress(e, s); expect(Number.isFinite(t), `deployProgress(${e}, ${s})`).toBe(true); expect(t).toBeGreaterThanOrEqual(0); expect(t).toBeLessThanOrEqual(1); }
    expect(deployProgress(0.75, NaN)).toBeCloseTo(deployProgress(0.75), 9); expect(deployProgress(0.75, 1.5)).toBeCloseTo(0.5, 9);
  });
});

describe('per-frame paths build nothing', () => {
  it('setLights does not enumerate its argument, and Taxi.update hands it one reused object', () => {
    const keys = vi.spyOn(Object, 'keys'), entries = vi.spyOn(Object, 'entries');
    try {
      for (const k of KINDS) { const v = createVehicle(k), l = { head: 1, brake: 0, reverse: 0, sign: 1, interior: 0 }; keys.mockClear(); entries.mockClear(); for (let i = 0; i < 200; i++) { l.brake = i % 2; v.setLights(l); v.tick(1 / 60); } expect(keys.mock.calls.length + entries.mock.calls.length, k).toBe(0); expect(v.lights.brake).toBe(1); v.dispose(); }
      const t = new Taxi(), seen = new Set<unknown>(), orig = t.setLights.bind(t); t.setLights = (l) => { seen.add(l); orig(l); }; keys.mockClear();
      for (let i = 0; i < 120; i++) t.update(1 / 60, 12 - i * 0.2, Math.sin(i), i % 40 < 30, i % 50 < 25);
      expect(seen.size).toBe(1); expect(keys.mock.calls.length).toBe(0); expect(t.lights.sign).toBe(0); t.dispose(); // one scratch object for the life of the view; engine was off on the last call
    } finally { keys.mockRestore(); entries.mockRestore(); }
  });
});

describe('damage you can read', () => {
  it('taxi: stripes, seams and door letters stay ON the crumpled panel, never under it', () => {
    const v = new Taxi(); v.setDamage({ front: 1, rear: 1, left: 1, right: 1 }); const body = meshOf(v, 'body'), P = body.geometry.attributes.position, C = body.geometry.attributes.color as THREE.BufferAttribute;
    const paint = col(0xf2b20a), white = col(0xf4f1e6), black = col(0x0e0e10), seam = col(0xf2b20a).multiplyScalar(0.45); seam.setHex(seam.getHex()); // the builder rounds the seam colour through a hex
    const skin: number[] = [], decal: number[] = [];
    for (let i = 0; i < P.count; i += 3) {
      const x = Math.abs(P.getX(i)), y = P.getY(i);
      if (same(C, i, paint)) { if (x > 0.6) skin.push(i); } else if (x > 0.8 && y > 0.2 && y < 0.96 && (same(C, i, white) || same(C, i, black) || same(C, i, seam))) decal.push(i);
    }
    expect(decal.length).toBeGreaterThan(300); expect(skin.length).toBeGreaterThan(500);
    const A = new THREE.Vector3(), B = new THREE.Vector3(), Cc = new THREE.Vector3(), n = new THREE.Vector3(), o = new THREE.Vector3(), tri = new THREE.Triangle(), ray = new THREE.Ray(), hit = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    let buried = 0, floating = 0, tested = 0;
    for (const i of decal) {
      A.fromBufferAttribute(P, i); B.fromBufferAttribute(P, i + 1); Cc.fromBufferAttribute(P, i + 2); tri.set(A, B, Cc); tri.getNormal(n); if (n.lengthSq() < 0.5) continue; // collapsed crack-style decals have no area
      tri.getMidpoint(o); if (n.x * Math.sign(o.x) < 0.5) continue; // only paint lying on a flank, facing out (the cabin's dark trim faces in)
      let above = Infinity, below = Infinity;
      for (const s of skin) {
        a.fromBufferAttribute(P, s); if (Math.abs(a.z - o.z) > 0.4 || a.x * o.x < 0) continue; b.fromBufferAttribute(P, s + 1); c.fromBufferAttribute(P, s + 2);
        ray.set(o, n); if (ray.intersectTriangle(a, b, c, false, hit)) above = Math.min(above, hit.distanceTo(o));
        ray.direction.negate(); if (ray.intersectTriangle(a, b, c, false, hit)) below = Math.min(below, hit.distanceTo(o));
      }
      tested++; if (above < 0.05) buried++; if (below > 0.02) floating++;
    }
    expect(tested).toBeGreaterThan(600); expect(buried, `decal triangles under the skin, of ${tested}`).toBe(0); expect(floating, `decal triangles more than 2 cm off the skin (or with no skin under them), of ${tested}`).toBe(0);
    v.dispose();
  });
  it('taxi: a hit is a shape, not noise: neighbouring skin vertices move together', () => {
    const v = new Taxi(), body = meshOf(v, 'body'), P = body.geometry.attributes.position, rest = Float32Array.from(P.array as Float32Array); v.setDamage({ front: 1, left: 1 }); const now = P.array as Float32Array;
    // within one triangle the three displacement vectors must be close to each other: crumple, not bristle
    let worst = 0, big = 0; const d = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < P.count; i += 3) {
      let edge = 0; for (let k = 0; k < 3; k++) { d[k].set(now[(i + k) * 3] - rest[(i + k) * 3], now[(i + k) * 3 + 1] - rest[(i + k) * 3 + 1], now[(i + k) * 3 + 2] - rest[(i + k) * 3 + 2]); const j = (k + 1) % 3; edge = Math.max(edge, Math.hypot(rest[(i + k) * 3] - rest[(i + j) * 3], rest[(i + k) * 3 + 1] - rest[(i + j) * 3 + 1], rest[(i + k) * 3 + 2] - rest[(i + j) * 3 + 2])); }
      if (edge < 1e-6 || edge > 0.2) continue; const spread = Math.max(d[0].distanceTo(d[1]), d[1].distanceTo(d[2]), d[2].distanceTo(d[0])); worst = Math.max(worst, spread / edge); big = Math.max(big, d[0].length());
    }
    expect(big).toBeGreaterThan(0.25); expect(worst).toBeLessThan(1.6); // metres of displacement difference per metre of edge; per-vertex noise scored far above this
    v.dispose();
  });
  it('motorcycle: a mirror hangs, the bars and lamp are knocked round, the tail kicks up, the tank shows its scrapes; repair undoes all of it', () => {
    const m = new Motorcycle(), fork = meshOf(m, 'fork'), body = meshOf(m, 'body'), F = fork.geometry.attributes.position, B = body.geometry.attributes.position, f0 = Float32Array.from(F.array as Float32Array), b0 = Float32Array.from(B.array as Float32Array);
    const moved = (P: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, r: Float32Array, keep: (x: number, y: number, z: number) => boolean) => { let far = 0, n = 0; const a = P.array as Float32Array; for (let i = 0; i < P.count; i++) { if (!keep(r[i * 3], r[i * 3 + 1], r[i * 3 + 2])) continue; const dd = Math.hypot(a[i * 3] - r[i * 3], a[i * 3 + 1] - r[i * 3 + 1], a[i * 3 + 2] - r[i * 3 + 2]); far = Math.max(far, dd); if (dd > 0.02) n++; } return { far, n }; };
    const area = () => { let s = 0; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), C = body.geometry.attributes.color as THREE.BufferAttribute, bare = col(0xb9bdc2); for (let i = 0; i < B.count; i += 3) { if (!same(C, i, bare)) continue; a.fromBufferAttribute(B, i); b.fromBufferAttribute(B, i + 1); c.fromBufferAttribute(B, i + 2); if (a.y < 0.7) continue; s += b.sub(a).cross(c.sub(a)).length() / 2; } return s; };
    expect(area()).toBeLessThan(1e-9); // no scrapes on a clean bike
    m.setDamage({ left: 1 });
    expect(moved(F, f0, (x, y) => x < -0.2 && y > 0.17).far).toBeGreaterThan(0.25);   // the left mirror: head swings down off its stalk
    expect(moved(F, f0, (x, y) => x > 0.2 && y > 0.17).far).toBeLessThan(1e-6);        // the right one is untouched
    expect(moved(B, b0, (x, y) => x < -0.1 && y > 0.8 && y < 1.0).far).toBeGreaterThan(0.07); // the tank's left side caves in
    expect(area()).toBeGreaterThan(0.004);
    m.setDamage({ left: 0, front: 1 });
    expect(moved(F, f0, (x, y) => Math.abs(x) > 0.3 && y < 0.2).far).toBeGreaterThan(0.08); // bar ends: twisted round the steering axis
    expect(moved(F, f0, (x, y, z) => Math.abs(x) < 0.11 && y < 0 && z < -0.1).n).toBeGreaterThan(20); // the headlamp
    expect(moved(F, f0, (x, y) => Math.abs(Math.abs(x) - 0.095) < 0.03 && y < -0.2).far).toBeLessThan(1e-6); // the fork legs still run into their sliders
    m.setDamage({ front: 0, rear: 1 });
    expect(moved(B, b0, (x, y, z) => z > 0.95).far).toBeGreaterThan(0.06);          // lamp and plate
    m.setDamage({ front: 0, rear: 0, left: 0, right: 0 });
    expect(moved(F, f0, () => true).far).toBeLessThan(1e-6); expect(moved(B, b0, () => true).far).toBeLessThan(1e-6); m.dispose();
  });
});

describe('light anchors', () => {
  it.each(['taxi', 'car'] as const)('%s: the tail-light spill cannot reach the car it hangs on', (kind) => {
    const v = createVehicle(kind), body = verts(v, meshOf(v, 'body')); v.group.updateWorldMatrix(true, true);
    for (const n of ['taillight_l', 'taillight_r']) {
      const a = v.anchors[n], hint = a.userData.light as { kind: string; angle: number; distance: number }, at = a.getWorldPosition(new THREE.Vector3()), dir = new THREE.Vector3(0, 0, -1).transformDirection(a.matrixWorld);
      expect(hint.kind).toBe('spot'); expect(dir.z).toBeGreaterThan(0.9); expect(at.z).toBeGreaterThan(v.dims.body.half[2]); // behind the bumper, shining backwards
      let lit = 0; const t = new THREE.Vector3(); for (const p of body) { t.copy(p).sub(at); const l = t.length(); if (l < hint.distance && t.dot(dir) / l > Math.cos(hint.angle)) lit++; }
      expect(lit, `${n}: body vertices inside the cone`).toBe(0);
    }
    v.dispose();
  });
});
