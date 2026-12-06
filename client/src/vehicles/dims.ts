/**
 * Vehicle dimensions: the one place that ties what a vehicle LOOKS like to what it collides as.
 *
 * The models in this folder are generated from these numbers (wheel positions, arch sizes, hull size, seat and
 * gun positions), and the numbers themselves are read from the shared tuning (CONFIG.vehicles.taxi / car / moto,
 * CONFIG.heli) wherever that defines them. So when physics changes a wheelbase or a wheel radius, the model follows.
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
 */
import { CONFIG } from '@dr/shared';

export type VehicleKind = 'taxi' | 'car' | 'moto' | 'heli';
export type SeatRole = 'driver' | 'gunner' | 'passenger';
export interface WheelDims { name: string; x: number; z: number; radius: number; width: number; steered: boolean; driven: boolean }
/** Where an occupant goes (model frame). `y` is the top of the cushion; `eye` is the eye height the seat is built for; `yaw` turns the occupant relative to the vehicle. */
export interface SeatDims { name: string; role: SeatRole; x: number; y: number; z: number; yaw: number; eye: number }
export interface VehicleDims {
  kind: VehicleKind;
  /** Overall size of the drawn model (m): bumper to bumper, mirror-less width, ground to roof / rotor hub. */
  length: number; width: number; height: number;
  /** Collision box: half extents (x, y, z) and the height of its centre in the model frame. It is NOT the drawn body: on the cars it starts above the sills and ends above the roof. */
  body: { y: number; half: [number, number, number] };
  wheelbase: number; track: number; wheelRadius: number;
  /** travel = bump + droop (m); rest = normalised compression (0..1) of an unloaded spring; bump / droop = how far a wheel can rise / fall from there; length = hardpoint to hub with the spring unloaded (ChassisTuning.susp.rest); hardpointY = model height of the hardpoint. */
  suspension: { travel: number; rest: number; bump: number; droop: number; length: number; hardpointY: number };
  /** Lowest point of the DRAWN sprung body above the ground on unloaded springs (m). */
  clearance: number;
  /** Centre of mass, model frame: the origin of the physics Body. */
  com: [number, number, number];
  /** Steering lock of the steered wheels (rad). */
  maxSteer: number;
  wheels: WheelDims[];
  seats: SeatDims[];
  /** Motorcycle only: steering head (model frame), fork rake from vertical (rad), swing-arm pivot, lean on the side stand (rad, positive = to the left). */
  fork?: { head: [number, number, number]; rake: number; pivot: [number, number, number]; standLean: number };
  /** Helicopter only. Hub positions in the model frame; `tilt` is how far the drawn disc can lean (rad). */
  rotor?: { radius: number; hub: [number, number, number]; blades: number; tailRadius: number; tailHub: [number, number, number]; maxRpm: number; tilt: number };
  /** Helicopter only: turret pivot (model frame) and its arc. Yaw 0 points forward, positive to the LEFT; pitch positive up. */
  gun?: { pivot: [number, number, number]; yawLimit: number; pitchMin: number; pitchMax: number; barrel: number };
  /** Helicopter only: skid contact line. */
  skids?: { x: number; z0: number; z1: number };
}

interface TuningLike {
  half?: number[]; comY?: number; wheelBase?: number; track?: number; wheelR?: number; rotorR?: number; rotorY?: number; seats?: number[][];
  susp?: { rest?: number; bump?: number; droop?: number }; steer?: { max?: number }; turret?: { x?: number; y?: number; z?: number; yawLimit?: number; pitchMin?: number; pitchMax?: number };
}
// The shared tuning is read loosely on purpose: it is owned by the physics work and may gain or lose fields. Anything
// missing falls back to the number the model was designed around, so this file never fails to load.
const cfg = CONFIG as unknown as { vehicles?: Record<string, TuningLike | undefined>; heli?: TuningLike; vehicle?: { maxSteer?: number } };
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d);
const ROLES: SeatRole[] = ['driver', 'gunner', 'passenger'];
/** x / z of each seat come from the tuning (body frame = model frame in x and z); cushion height and eye level are the model's. */
function seats(t: TuningLike | undefined, fallback: number[][], y: number, eye: number, names: string[]): SeatDims[] {
  const src = Array.isArray(t?.seats) && t!.seats!.length ? t!.seats! : fallback;
  return src.map((s, i) => ({ name: names[i] ?? `seat ${i}`, role: ROLES[s[0]] ?? 'passenger', x: s[1] ?? 0, y, z: s[3] ?? 0, yaw: 0, eye }));
}

function carDims(kind: 'taxi' | 'car', t: TuningLike | undefined): VehicleDims {
  const half: [number, number, number] = [num(t?.half?.[0], 0.95), num(t?.half?.[1], 0.55), num(t?.half?.[2], 2.3)];
  const wheelbase = num(t?.wheelBase, 2.7), track = num(t?.track, 1.6), R = num(t?.wheelR, 0.33), bump = num(t?.susp?.bump, 0.1), droop = num(t?.susp?.droop, 0.14), len = num(t?.susp?.rest, 0.34), clearance = 0.2;
  const by = R + len - (bump + droop) / 2 + half[1]; // see RIDE HEIGHT above: the taxi's box is 0.55 .. 1.65 m
  const w = (name: string, sx: number, sz: number, front: boolean): WheelDims => ({ name, x: (sx * track) / 2, z: (sz * wheelbase) / 2, radius: R, width: 0.215, steered: front, driven: !front });
  return {
    kind, length: half[2] * 2, width: half[0] * 2, height: 1.5, body: { y: by, half }, wheelbase, track, wheelRadius: R,
    suspension: { travel: bump + droop, rest: droop / (bump + droop), bump, droop, length: len, hardpointY: R + len }, clearance,
    com: [0, by - half[1] + num(t?.comY, 0.45), 0], maxSteer: num(t?.steer?.max, num(cfg.vehicle?.maxSteer, 0.62)),
    wheels: [w('front left', -1, -1, true), w('front right', 1, -1, true), w('rear left', -1, 1, false), w('rear right', 1, 1, false)],
    seats: seats(t, [[0, -0.38, 0.1, 0.1], [2, 0.38, 0.1, 0.1], [2, -0.38, 0.1, 1.0], [2, 0.38, 0.1, 1.0]], 0.56, 1.22, ['driver', 'front passenger', 'rear left', 'rear right']),
  };
}
function motoDims(t: TuningLike | undefined): VehicleDims {
  const half: [number, number, number] = [num(t?.half?.[0], 0.3), num(t?.half?.[1], 0.5), num(t?.half?.[2], 1.05)];
  const wheelbase = num(t?.wheelBase, 1.45), R = num(t?.wheelR, 0.31), bump = num(t?.susp?.bump, 0.1), droop = num(t?.susp?.droop, 0.12), len = num(t?.susp?.rest, 0.3), clearance = 0.17;
  const by = R + len - (bump + droop) / 2 + half[1];
  return {
    kind: 'moto', length: wheelbase + 2 * R + 0.06, width: 0.76, height: 1.12, body: { y: by, half }, wheelbase, track: 0, wheelRadius: R,
    suspension: { travel: bump + droop, rest: droop / (bump + droop), bump, droop, length: len, hardpointY: R + len }, clearance,
    com: [0, by - half[1] + num(t?.comY, 0.5), 0], maxSteer: num(t?.steer?.max, 0.5),
    wheels: [{ name: 'front', x: 0, z: -wheelbase / 2, radius: R, width: 0.11, steered: true, driven: false }, { name: 'rear', x: 0, z: wheelbase / 2, radius: R, width: 0.15, steered: false, driven: true }],
    seats: seats(t, [[0, 0, 0.35, 0.15]], 0.8, 1.18, ['rider']), // no booster on a bike: a six-inch rider stands on the tank, eyes just over the clocks
    fork: { head: [0, 0.98, -wheelbase / 2 + (0.98 - R) * Math.tan(0.46)], rake: 0.46, pivot: [0, 0.4, wheelbase / 2 - 0.5], standLean: 0.19 }, // the steering axis passes through the front axle
  };
}
function heliDims(t: TuningLike | undefined): VehicleDims {
  const half: [number, number, number] = [num(t?.half?.[0], 1.1), num(t?.half?.[1], 1.0), num(t?.half?.[2], 3.4)];
  const by = half[1]; const R = num(t?.rotorR, 5.2), hubY = by + num(t?.rotorY, 2.1); const tu = t?.turret ?? {}; // the box stands on the ground: its bottom is the underside of the skids
  const fin = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  return {
    kind: 'heli', length: half[2] + 6.15, width: half[0] * 2, height: hubY + 0.25, body: { y: by, half }, wheelbase: 0, track: 2.0, wheelRadius: 0,
    suspension: { travel: 0, rest: 0, bump: 0, droop: 0, length: 0, hardpointY: 0 }, clearance: 0.55, com: [0, num(t?.comY, 0.9), 0], maxSteer: 0, wheels: [],
    seats: seats(t, [[0, -0.35, 0, -1.2], [1, 0.35, 0, -1.2]], 0.98, 1.72, ['pilot', 'gunner']),
    rotor: { radius: R, hub: [0, hubY, 0], blades: 3, tailRadius: 0.78, tailHub: [-0.3, 2.02, 5.35], maxRpm: 380, tilt: 0.14 },
    gun: { pivot: [fin(tu.x, 0), by + fin(tu.y, -0.6), fin(tu.z, -1.8)], yawLimit: num(tu.yawLimit, 2.4), pitchMin: fin(tu.pitchMin, -1.2), pitchMax: fin(tu.pitchMax, 0.3), barrel: 0.95 },
    skids: { x: 1.0, z0: -2.1, z1: 1.5 },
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
/** Footprint of the collision box on the ground, grown by `margin` (fraction): what deployment has to find clear. */
export const footprint = (d: VehicleDims, margin = 0) => ({ halfX: d.body.half[0] * (1 + margin), halfZ: d.body.half[2] * (1 + margin), height: d.body.y + d.body.half[1] });
/** What each view may cost with everything visible (stats()): checked by client/test/vehicles.test.ts. A seated occupant's booster and the deploy capsule are extra and brief. */
export const VEHICLE_BUDGETS: Record<VehicleKind, { triangles: number; draws: number }> = { taxi: { triangles: 12000, draws: 6 }, car: { triangles: 12000, draws: 6 }, moto: { triangles: 6000, draws: 6 }, heli: { triangles: 8000, draws: 8 } };
