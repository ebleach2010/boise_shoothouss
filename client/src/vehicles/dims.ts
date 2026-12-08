/**
 * Vehicle dimensions: the one place that ties what a vehicle LOOKS like to what it collides as.
 *
 * The models in this folder are generated from these numbers (wheel positions, arch sizes, hull size, seat and
 * gun positions), and the numbers themselves are read from the shared tuning (CONFIG.vehicles.taxi / car / moto,
 * CONFIG.heli) wherever that defines them. So when physics changes a wheelbase or a wheel radius, the model follows.
 * Everything here that describes the DRAWN model (length, width, height, extents, hull, clearance) is checked against
 * the built geometry by client/test/vehicles.test.ts: a number in this file that the mesh does not obey fails a test.
 *
 * MODEL FRAME (what VehicleView.group is): origin ON THE GROUND under the centre of the collision box with the
 * vehicle standing on unloaded springs (chassis.ts compression 0); +X right, +Y up, forward is -Z (yaw 0 faces -Z, as
 * everywhere in the game).
 * TUNING FRAME (ChassisTuning seats, heli turret): same axes, origin at the centre of the collision box = model point
 * (0, body.y, 0).
 * PHYSICS BODY (shared/src/physics Body: px py pz q): same axes, origin at the CENTRE OF MASS = model point `com`.
 * VehicleView.setChassis takes exactly that pose.
 *
 * RIDE HEIGHT follows the sentence in chassis.ts: "the unloaded wheel just touches the ground when the box bottom is
 * wheelR + rest - half-travel above it". So in the model frame the box bottom is at wheelR + susp.rest - (bump +
 * droop) / 2, the suspension hardpoint at `suspension.hardpointY` = wheelR + susp.rest, and a WheelDef.y in the
 * physics body frame should equal suspension.hardpointY - com[1]. If the chassis ends up with other hardpoints, only
 * body.y and com in this file move; the drawn car does not.
 *
 * SUSPENSION, as the views draw it: a wheel moves along the chassis' own Y axis. VehicleView.setWheels takes the
 * compression NORMALISED to 0..1 (0 = hanging at full droop, 1 = on the bump stop): from the chassis' compression in
 * metres (-droop .. +bump) that is compression01(d, metres). The wheel CENTRE is at model (wheel.x, wheelY(d, c),
 * wheel.z) with wheelY = wheelRadius + (c - suspension.rest) * suspension.travel, so at c = suspension.rest (0 m) on
 * flat ground the tyre just touches y = 0.
 * GROUND CLEARANCE: `clearance` is the lowest drawn point of the sprung body on unloaded springs; the body comes
 * down by the spring compression in metres, so `clearance - suspension.bump` is what is left on the bump stops (kept
 * positive, see the tests). staticSag() is the compression the tuning predicts at rest under the vehicle's own weight.
 */
import { CONFIG } from '@dr/shared';

export type VehicleKind = 'taxi' | 'car' | 'moto' | 'heli';
export type SeatRole = 'driver' | 'gunner' | 'passenger';
export type Vec3 = [number, number, number];
export interface WheelDims { name: string; x: number; z: number; radius: number; width: number; steered: boolean; driven: boolean }
/**
 * Where an occupant goes (model frame). `y` is the top of the cushion; `eye` is the eye height the seat is built for;
 * `yaw` turns the occupant relative to the vehicle. `tuned` is the same seat as the SHARED TUNING has it (its x, y, z
 * moved from the box-centre frame into the model frame): the point the server reports as the occupant's position and
 * tests hits against. The views place the drawn occupant from y / eye (see VehicleBase.fitSeat), not from tuned[1]:
 * the tuning's height is the eye line in the cars (1.2 against eye 1.22), the cushion in the helicopter (1.0 against
 * 0.98) and neither on the motorcycle (1.35; saddle 0.8, eye 1.18). x and z always agree.
 */
export interface SeatDims { name: string; role: SeatRole; x: number; y: number; z: number; yaw: number; eye: number; tuned: Vec3 }
/** An axis-aligned box in the model frame. */
export interface HullBox { name: string; min: Vec3; max: Vec3 }
export interface VehicleDims {
  kind: VehicleKind;
  /**
   * Overall size of the drawn model (m). length: front-most to rear-most point (cars: bumper to bumper; helicopter:
   * nose to the aft tip of the tail rotor disc, main rotor not counted). width: across the body without mirrors
   * (motorcycle: across the bars and mirrors; helicopter: across the skids). height: ground to roof on unloaded
   * springs (motorcycle: top of the mirrors; helicopter: top of the rotor mast). The taxi's roof sign is extra: see extents.
   */
  length: number; width: number; height: number;
  /** Smallest box round everything drawn at rest (model frame) except the main rotor blades: mirrors, roof sign, turret and tail rotor disc included. */
  extents: { min: Vec3; max: Vec3 };
  /**
   * The drawn vehicle as a few boxes (model frame); together they contain every vertex `extents` counts. For hit
   * tests, deployment and anyone who wants a compound collision shape: `body` below is one box and, on the
   * helicopter, covers the cabin only.
   */
  hull: HullBox[];
  /** Collision box of the shared physics: half extents (x, y, z) and the height of its centre in the model frame. It is NOT the drawn body: on the cars it starts above the sills and ends above the roof; on the helicopter it stops 3 m short of the tail. */
  body: { y: number; half: Vec3 };
  /** kg, from the tuning. `inertiaHalf` is the half size of the solid box whose inertia matches the drawn mass best (the helicopter's includes the tail boom). */
  mass: number; inertiaHalf: Vec3;
  wheelbase: number; track: number; wheelRadius: number;
  /** travel = bump + droop (m); rest = normalised compression (0..1) of an unloaded spring; bump / droop = how far a wheel can rise / fall from there; length = hardpoint to hub with the spring unloaded (ChassisTuning.susp.rest); hardpointY = model height of the hardpoint. */
  suspension: { travel: number; rest: number; bump: number; droop: number; length: number; hardpointY: number };
  /** Lowest point of the DRAWN sprung body above the ground on unloaded springs (m): sump and exhaust on the cars, the engine cases on the motorcycle, the turret ball on the helicopter (skids excluded). */
  clearance: number;
  /** Centre of mass, model frame: the origin of the physics Body. */
  com: Vec3;
  /** Steering lock of the steered wheels (rad). The wheel wells are cut for exactly this; setWheels clamps to it. */
  maxSteer: number;
  wheels: WheelDims[];
  seats: SeatDims[];
  /** Motorcycle only: steering head (model frame), fork rake from vertical (rad), swing-arm pivot, lean on the side stand (rad, positive = to the left). */
  fork?: { head: Vec3; rake: number; pivot: Vec3; standLean: number };
  /** Helicopter only. Hub positions in the model frame; `tilt` is how far the drawn disc can lean (rad). The tail rotor sits wholly aft of the main disc: tailHub z = radius + tailRadius + a gap. */
  rotor?: { radius: number; hub: Vec3; blades: number; tailRadius: number; tailHub: Vec3; maxRpm: number; tilt: number };
  /** Helicopter only: turret pivot (model frame) and its arc. Yaw 0 points forward, positive to the LEFT; pitch positive up. `reach` = pivot to the lowest point of the muzzle; pitchMinLanded = how far the gun can depress with the skids on the ground before the muzzle would touch it. */
  gun?: { pivot: Vec3; yawLimit: number; pitchMin: number; pitchMax: number; barrel: number; reach: number; pitchMinLanded: number };
  /** Helicopter only: the two skid tubes (centre line x = +-x, from z0 to z1, `radius` thick, resting on y = 0) and the four points to use as contacts (model frame). */
  skids?: { x: number; z0: number; z1: number; radius: number; points: Vec3[] };
}

interface TuningLike {
  mass?: number; half?: number[]; comY?: number; wheelBase?: number; track?: number; wheelR?: number; rotorR?: number; rotorY?: number; seats?: number[][]; drive?: string;
  susp?: { rest?: number; bump?: number; droop?: number; k?: number }; steer?: { max?: number }; turret?: { x?: number; y?: number; z?: number; yawLimit?: number; pitchMin?: number; pitchMax?: number };
}
// The shared tuning is read loosely on purpose: it is owned by the physics work and may gain or lose fields. Anything
// missing falls back to the number the model was designed around, so this file never fails to load.
const cfg = CONFIG as unknown as { vehicles?: Record<string, TuningLike | undefined>; heli?: TuningLike; vehicle?: { maxSteer?: number } };
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d);
const fin = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const ROLES: SeatRole[] = ['driver', 'gunner', 'passenger'];
/** x / z of each seat come from the tuning (body frame = model frame in x and z); cushion height and eye level are the model's. */
function seats(t: TuningLike | undefined, fallback: number[][], by: number, y: number, eye: number, names: string[]): SeatDims[] {
  const src = Array.isArray(t?.seats) && t!.seats!.length ? t!.seats! : fallback;
  return src.map((s, i) => ({ name: names[i] ?? `seat ${i}`, role: ROLES[s[0]] ?? 'passenger', x: fin(s[1], 0), y, z: fin(s[3], 0), yaw: 0, eye, tuned: [fin(s[1], 0), by + fin(s[2], 0), fin(s[3], 0)] }));
}
const box = (name: string, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): HullBox => ({ name, min: [x0, y0, z0], max: [x1, y1, z1] });
function bounds(h: HullBox[]): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const b of h) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], b.min[k]); max[k] = Math.max(max[k], b.max[k]); }
  return { min, max };
}

/**
 * Shape numbers the car builder and this file share (m). `bumper`: how far the bumpers and plates stand proud of
 * the body shell at each end - the shell is built that much shorter than the collision box, so the car ends where
 * the box ends. `mirror`: how far a door mirror reaches beyond the body side. `sign`: height of the taxi's roof sign
 * above the roof. `sill`: underside of the sills above the lowest point of the underbody.
 */
export const CAR_SHAPE = { bumper: 0.16, mirror: 0.145, sign: 0.21, sill: 0.04, roof: 1.5, cowl: -0.74, deck: 1.52 } as const;
function carDims(kind: 'taxi' | 'car', t: TuningLike | undefined): VehicleDims {
  const half: Vec3 = [num(t?.half?.[0], 0.95), num(t?.half?.[1], 0.55), num(t?.half?.[2], 2.3)];
  const wheelbase = num(t?.wheelBase, 2.7), track = num(t?.track, 1.6), R = num(t?.wheelR, 0.33), bump = num(t?.susp?.bump, 0.1), droop = num(t?.susp?.droop, 0.14), len = num(t?.susp?.rest, 0.34);
  const by = R + len - (bump + droop) / 2 + half[1]; // see RIDE HEIGHT above: the taxi's box is 0.55 .. 1.65 m
  // the underbody hangs to bump + 0.07 above the road on unloaded springs: 7 cm are left with every wheel on its bump stop
  const clearance = bump + 0.07, drive = t?.drive === 'front' || t?.drive === 'all' ? t.drive : 'rear', S = CAR_SHAPE, top = S.roof + (kind === 'taxi' ? S.sign : 0);
  const w = (name: string, sx: number, sz: number, front: boolean): WheelDims => ({ name, x: (sx * track) / 2, z: (sz * wheelbase) / 2, radius: R, width: 0.215, steered: front, driven: drive === 'all' || (drive === 'front') === front });
  const hull = [
    box('body', -half[0] - 0.03, clearance, -half[2], half[0] + 0.03, 1.03, half[2]), box('cabin', -half[0] + 0.03, 0.9, S.cowl - 0.02, half[0] - 0.03, S.roof + 0.005, S.deck + 0.02),
    box('mirrors', -half[0] - S.mirror, 0.96, S.cowl + 0.08, half[0] + S.mirror, 1.1, S.cowl + 0.32),
    box('wheels', -track / 2 - 0.11, 0, -wheelbase / 2 - R, track / 2 + 0.11, 2 * R, wheelbase / 2 + R),
  ];
  if (kind === 'taxi') hull.push(box('sign', -0.34, S.roof - 0.01, 0.16, 0.34, top, 0.4));
  return {
    kind, length: half[2] * 2, width: half[0] * 2, height: S.roof, extents: bounds(hull), hull, body: { y: by, half }, mass: num(t?.mass, 1500), inertiaHalf: [half[0], half[1], half[2]], wheelbase, track, wheelRadius: R,
    suspension: { travel: bump + droop, rest: droop / (bump + droop), bump, droop, length: len, hardpointY: R + len }, clearance,
    com: [0, by - half[1] + num(t?.comY, 0.45), 0], maxSteer: num(t?.steer?.max, num(cfg.vehicle?.maxSteer, 0.62)),
    wheels: [w('front left', -1, -1, true), w('front right', 1, -1, true), w('rear left', -1, 1, false), w('rear right', 1, 1, false)],
    seats: seats(t, [[0, -0.38, 0.1, 0.1], [2, 0.38, 0.1, 0.1], [2, -0.38, 0.1, 1.0], [2, 0.38, 0.1, 1.0]], by, 0.56, 1.22, ['driver', 'front passenger', 'rear left', 'rear right']),
  };
}
function motoDims(t: TuningLike | undefined): VehicleDims {
  const half: Vec3 = [num(t?.half?.[0], 0.3), num(t?.half?.[1], 0.5), num(t?.half?.[2], 1.05)];
  const wheelbase = num(t?.wheelBase, 1.45), R = num(t?.wheelR, 0.31), bump = num(t?.susp?.bump, 0.1), droop = num(t?.susp?.droop, 0.12), len = num(t?.susp?.rest, 0.3), clearance = 0.22;
  const by = R + len - (bump + droop) / 2 + half[1], zf = -wheelbase / 2, zr = wheelbase / 2, drive = t?.drive === 'front' || t?.drive === 'all' ? t.drive : 'rear';
  const hull = [box('frame', -0.28, clearance, zf + 0.3, 0.28, 1.07, zr + R + 0.015), box('front', -0.39, 0, zf - R, 0.39, 1.3, zf + 0.52), box('rear wheel', -0.17, 0, zr - R, 0.17, 2 * R + 0.01, zr + R)];
  const ext = bounds(hull);
  return {
    kind: 'moto', length: ext.max[2] - ext.min[2], width: 0.78, height: 1.3, extents: ext, hull, body: { y: by, half }, mass: num(t?.mass, 220), inertiaHalf: [half[0], half[1], half[2]], wheelbase, track: 0, wheelRadius: R,
    suspension: { travel: bump + droop, rest: droop / (bump + droop), bump, droop, length: len, hardpointY: R + len }, clearance,
    com: [0, by - half[1] + num(t?.comY, 0.5), 0], maxSteer: num(t?.steer?.max, 0.5),
    wheels: [{ name: 'front', x: 0, z: zf, radius: R, width: 0.11, steered: true, driven: drive !== 'rear' }, { name: 'rear', x: 0, z: zr, radius: R, width: 0.15, steered: false, driven: drive !== 'front' }],
    seats: seats(t, [[0, 0, 0.35, 0.15]], by, 0.8, 1.18, ['rider']), // no booster on a bike: a six-inch rider stands on the tank, eyes just over the clocks
    fork: { head: [0, 0.98, zf + (0.98 - R) * Math.tan(0.46)], rake: 0.46, pivot: [0, 0.4, zr - 0.5], standLean: 0.19 }, // the steering axis passes through the front axle
  };
}
/** Shape numbers the helicopter builder and this file share (m, model frame): nose tip, end of the cabin pod, top of the cabin, top of the fin. */
export const HELI_SHAPE = { nose: -3.25, podEnd: 1.9, cabinTop: 2.16, finTop: 2.98, rotorGap: 0.17, gunHead: 0.09 } as const;
function heliDims(t: TuningLike | undefined): VehicleDims {
  const half: Vec3 = [num(t?.half?.[0], 1.1), num(t?.half?.[1], 1.0), num(t?.half?.[2], 3.4)];
  const by = half[1]; const R = num(t?.rotorR, 5.2), hubY = by + num(t?.rotorY, 2.1); const tu = t?.turret ?? {}, S = HELI_SHAPE; // the box stands on the ground: its bottom is the underside of the skids
  // The tail rotor turns wholly BEHIND the main disc (a gap of rotorGap in plan), and the fin starts behind it too: the
  // main rotor can lean any way it likes without meeting either. The boom is as long as that takes.
  const tailR = 0.78, tz = R + tailR + S.rotorGap, tail = tz + tailR;
  const pivot: Vec3 = [fin(tu.x, 0), by + fin(tu.y, -0.6), fin(tu.z, -1.8)], barrel = 0.95, reach = barrel + 0.04, pitchMin = fin(tu.pitchMin, -1.2);
  const sk = { x: 1.0, z0: -2.1, z1: 1.5, radius: 0.05 };
  const hull = [
    box('cabin', -half[0], 0, S.nose - 0.01, half[0], S.cabinTop + 0.04, S.podEnd + 0.05), box('engine', -0.5, 2.0, -0.95, 0.5, hubY + 0.02, 2.1), box('boom', -0.4, 1.2, S.podEnd, 0.4, 2.15, tz + 0.2),
    box('stabiliser', -0.9, 1.6, tz - 1.75, 0.9, 2.02, tz - 1.25), box('fin', -0.45, 1.2, tz - 0.9, 0.2, S.finTop + 0.01, tail + 0.01), box('turret', -0.3, pivot[1] - 0.2, pivot[2] - reach - 0.07, 0.3, pivot[1] + 0.3, pivot[2] + 0.62),
  ];
  return {
    kind: 'heli', length: tail - S.nose, width: half[0] * 2, height: hubY + 0.01, extents: bounds(hull), hull, body: { y: by, half }, mass: num(t?.mass, 1800), inertiaHalf: [half[0], half[1], (tz + 0.2 - S.nose) / 2], wheelbase: 0, track: 2.0, wheelRadius: 0,
    suspension: { travel: 0, rest: 0, bump: 0, droop: 0, length: 0, hardpointY: 0 }, clearance: pivot[1] - 0.18, com: [0, num(t?.comY, 0.9), 0], maxSteer: 0, wheels: [],
    seats: seats(t, [[0, -0.35, 0, -1.2], [1, 0.35, 0, -1.2]], by, 0.98, 1.72, ['pilot', 'gunner']),
    rotor: { radius: R, hub: [0, hubY, 0], blades: 3, tailRadius: tailR, tailHub: [-0.3, 2.02, tz], maxRpm: 380, tilt: 0.14 },
    gun: { pivot, yawLimit: num(tu.yawLimit, 2.4), pitchMin, pitchMax: fin(tu.pitchMax, 0.3), barrel, reach, pitchMinLanded: Math.max(pitchMin, -Math.asin(Math.min(1, Math.max(0, (pivot[1] - S.gunHead - 0.03) / reach)))) },
    skids: { ...sk, points: [[-sk.x, 0, sk.z0], [sk.x, 0, sk.z0], [-sk.x, 0, sk.z1], [sk.x, 0, sk.z1]] },
  };
}

/** The starter taxi. Footprint 4.6 x 1.9 m, as CONFIG.vehicle has always had it. */
export const TAXI_DIMS: VehicleDims = carDims('taxi', cfg.vehicles?.taxi);
/** The deployable car: the same platform as the taxi with its own tuning. */
export const CAR_DIMS: VehicleDims = carDims('car', cfg.vehicles?.car);
export const MOTO_DIMS: VehicleDims = motoDims(cfg.vehicles?.moto);
export const HELI_DIMS: VehicleDims = heliDims(cfg.heli);
export const DIMS: Record<VehicleKind, VehicleDims> = { taxi: TAXI_DIMS, car: CAR_DIMS, moto: MOTO_DIMS, heli: HELI_DIMS };

/** Height of a wheel centre above the model origin at suspension compression c (0 = full droop .. 1 = bump stop). */
export const wheelY = (d: VehicleDims, c: number) => d.wheelRadius + (c - d.suspension.rest) * d.suspension.travel;
/** chassis.ts compression in metres (-droop .. +bump, 0 = unloaded) to the 0..1 that VehicleView.setWheels takes. */
export const compression01 = (d: VehicleDims, metres: number) => (d.suspension.travel > 0 ? Math.min(1, Math.max(0, (metres + d.suspension.droop) / d.suspension.travel)) : 0);
/** Spring compression (m) the shared tuning predicts for the vehicle at rest under its own weight: mass * g / (wheels * k), limited to the bump travel. 0 when the tuning has no spring rate. */
export function staticSag(d: VehicleDims): number {
  const t = d.kind === 'heli' ? undefined : cfg.vehicles?.[d.kind]; const k = num(t?.susp?.k, 0);
  return k > 0 && d.wheels.length ? Math.min(d.suspension.bump, (d.mass * 9.81) / (d.wheels.length * k)) : 0;
}
export interface Footprint {
  /** Rectangle on the ground, model frame (forward is -Z): the plan view of everything drawn, grown by the margin. */
  minX: number; maxX: number; minZ: number; maxZ: number;
  /** Its half size and centre, for callers that want a centred box. centreX is 0 for every vehicle today. */
  halfX: number; halfZ: number; centreX: number; centreZ: number;
  /** Free height needed above the ground: top of the drawn vehicle. */
  height: number;
  /** Helicopter: the circle the blades sweep (centre, radius, height of the disc). It reaches beyond the rectangle on three sides. */
  rotor?: { x: number; z: number; radius: number; y: number };
}
/**
 * What deployment has to find clear: the plan view of the DRAWN vehicle (dims.extents: on the helicopter that is
 * nose to tail rotor, not the cabin-sized collision box), each side grown by `margin` times the collision box's half
 * size on that axis - the same absolute growth the server's rule (CONFIG.deploy.clearance, a fraction of the box)
 * gives. The helicopter also needs its rotor circle.
 */
export function footprint(d: VehicleDims, margin = 0): Footprint {
  const gx = d.body.half[0] * margin, gz = d.body.half[2] * margin, e = d.extents;
  const minX = e.min[0] - gx, maxX = e.max[0] + gx, minZ = e.min[2] - gz, maxZ = e.max[2] + gz;
  const f: Footprint = { minX, maxX, minZ, maxZ, halfX: (maxX - minX) / 2, halfZ: (maxZ - minZ) / 2, centreX: (minX + maxX) / 2, centreZ: (minZ + maxZ) / 2, height: e.max[1] };
  if (d.rotor) { f.rotor = { x: d.rotor.hub[0], z: d.rotor.hub[2], radius: d.rotor.radius * (1 + margin * 0.2), y: d.rotor.hub[1] }; f.height = Math.max(f.height, d.rotor.hub[1] + 0.3); }
  return f;
}
/** What each view may cost with everything visible (stats()): checked by client/test/vehicles.test.ts. A seated occupant's booster and the deploy capsule are extra and brief. */
export const VEHICLE_BUDGETS: Record<VehicleKind, { triangles: number; draws: number }> = { taxi: { triangles: 12000, draws: 6 }, car: { triangles: 12000, draws: 6 }, moto: { triangles: 6000, draws: 6 }, heli: { triangles: 8000, draws: 8 } };
