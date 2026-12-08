/**
 * Rigid bodies against the static world: the environment every step function receives, the contact type, the narrow
 * phase and the impulse solver (Build 3). Nothing here is called by the running game until CONFIG.features.chassis.
 *
 * Who collides with what:
 *  - a body collides with the ground and MapData.surf features, buildings (always solid for vehicles, like
 *    `vehicle: true` in World.collideCircle), parked cars, trees, the world edge, `env.others` and `env.actors`;
 *  - vehicle against vehicle. On the SERVER two AWAKE vehicles are resolved only by the pair pass (resolveBodyPair:
 *    both masses, real impulses, run after every vehicle has stepped, pairs in ascending (id, id) order; it also
 *    wakes a sleeper that is hit hard enough, and throws a motorcycle's rider when the closing speed it returns
 *    exceeds CONFIG.vehicles.moto.throwHitSpeed: chassis.ts motoThrownByHit). `env.others` on the server therefore holds ONLY bodies that do not
 *    move this tick: asleep vehicles and wrecks. The caller rebuilds `others` from current poses before EACH step
 *    (driven vehicles step inside the player loop, one after another), never once per tick.
 *    On the CLIENT every remote vehicle is in `others` as an immovable box at its interpolated pose: prediction never
 *    drives through one and never has to agree with the server about a two-body impulse (the snapshot corrects it);
 *  - characters: one heavier than CONFIG.strike.solidMassRatio x the body's mass (solidFor) is a static upright
 *    cylinder in `env.actors` on BOTH sides (a taxi against a 39 m player's ankle, a helicopter against a 392 m body),
 *    so the driver predicts the bounce. Lighter characters are not in `actors`: the vehicle passes and the server
 *    alone runs shared/src/physics/strike.ts on them (knockdown system).
 *
 * No allocation per call: results go into the caller's arrays, everything else is module-level scratch (single thread,
 * not re-entrant). The one exception is not ours: World.gather empties its lists with `length = 0`, which makes V8
 * drop their storage, so a gather that finds something allocates. The candidates are therefore gathered for a padded
 * rectangle and kept until a query leaves it (a superset of what is needed: every candidate is tested exactly, so the
 * answer never depends on what the cache holds).
 */
import { CONFIG, charMass, playerRadius } from '../config';
import { type World, type Nearby, type Building, type Box, type SurfaceFeature, SURFACE_KINDS } from '../world';
import { type Body, type BodyDef, applyImpulse, kineticEnergy } from './body';
import { dsin, dcos } from './dmath';

/** An immovable oriented box for this step (another vehicle). Pose of the box CENTRE, half extents in its own frame. */
export interface ObstacleBox { id: number; x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number; hx: number; hy: number; hz: number }
/** An immovable upright cylinder for this step (a character): axis at (x, z), from y to y + h, radius r. */
export interface ActorCyl { id: number; x: number; y: number; z: number; r: number; h: number }
/** Everything a step function may read besides its own state and CONFIG. A step never writes to it. */
export interface PhysEnv {
  world: World;
  destroyed: Set<number>;            // collapsed buildings: not solid
  others: readonly ObstacleBox[];    // ascending id; see "vehicle against vehicle" above for what each side puts here
  actors: readonly ActorCyl[];       // ascending id; server: current positions, owner's client: interpolated ones. For boxClear / deployPose the caller lists EVERY living character
}
export type ContactKind = 'ground' | 'building' | 'car' | 'tree' | 'vehicle' | 'actor' | 'edge';
export interface Contact {
  px: number; py: number; pz: number;   // world point on the body
  nx: number; ny: number; nz: number;   // unit normal, from the obstacle into the body
  depth: number;                        // penetration along the normal, m (> 0)
  kind: ContactKind; id: number;        // building / car / tree / vehicle / player id, -1 for ground and edge
}
export const newContact = (): Contact => ({ px: 0, py: 0, pz: 0, nx: 0, ny: 1, nz: 0, depth: 0, kind: 'ground', id: -1 });
/** What a vehicle step reports to the server (crash damage, `vhit`, ejecting riders). The client ignores it. Reset by the callee. */
export interface StepOut {
  hitSpeed: number;                     // largest closing speed of a contact resolved this tick, m/s; 0 = none
  hx: number; hy: number; hz: number;   // world point of that contact
  hitKind: ContactKind; hitId: number;
  flipped: boolean;                     // the self-right timer fired: the body was set back on its wheels this tick
  thrown: boolean;                      // motorcycle leaned past ChassisTuning.lean.fall: the rider is knocked off
  crashed: boolean;                     // helicopter: rotor strike, or a touchdown harder / more tilted than CONFIG.heli.landing
}
export const newStepOut = (): StepOut => ({ hitSpeed: 0, hx: 0, hy: 0, hz: 0, hitKind: 'ground', hitId: -1, flipped: false, thrown: false, crashed: false });

/** True when a character of height h is a solid cylinder for a body of `mass` kg: the rule both sides use to fill PhysEnv.actors for a step. */
export const solidFor = (h: number, mass: number): boolean => charMass(h) > CONFIG.strike.solidMassRatio * mass;
/** The cylinder of a character of height h whose feet are at (x, y, z): radius playerRadius(h). Fills `out` when given. */
export function actorCyl(id: number, x: number, y: number, z: number, h: number, out?: ActorCyl): ActorCyl {
  const o = out ?? { id: 0, x: 0, y: 0, z: 0, r: 0, h: 0 };
  o.id = id; o.x = x; o.y = y; o.z = z; o.r = playerRadius(h); o.h = h; return o;
}

// ---- scratch ------------------------------------------------------------------------------------------------------
const TRUNK_R = 0.3, TRUNK_H = 0.6;      // a tree is solid as a trunk of radius 0.3 m up to 0.6 of its height: World.raycast and World.collideCircle use the same two numbers
const NEAR_PAD = 6;                      // m the candidate rectangle is grown by, so a moving body gathers once every few metres instead of every sub-step
const MAXC = 48;                         // contacts one resolveContacts call can hold
const EPS = 1e-9;
const SURF_BUMP = SURFACE_KINDS.indexOf('bump'), SURF_RAMP = SURFACE_KINDS.indexOf('ramp');

/** Rows = the body's right, up and back axes in world coordinates. toWorld is a sum of rows, toLocal three dot products. */
export function quatAxes(qx: number, qy: number, qz: number, qw: number, M: Float64Array): Float64Array {
  M[0] = 1 - 2 * (qy * qy + qz * qz); M[1] = 2 * (qx * qy + qz * qw); M[2] = 2 * (qx * qz - qy * qw);
  M[3] = 2 * (qx * qy - qz * qw); M[4] = 1 - 2 * (qx * qx + qz * qz); M[5] = 2 * (qy * qz + qx * qw);
  M[6] = 2 * (qx * qz + qy * qw); M[7] = 2 * (qy * qz - qx * qw); M[8] = 1 - 2 * (qx * qx + qy * qy);
  return M;
}
export const bodyAxes = (b: Body, M: Float64Array): Float64Array => quatAxes(b.qx, b.qy, b.qz, b.qw, M);

const MA = new Float64Array(9), MB = new Float64Array(9);   // axes of the body being tested, and of the other box
// Scratch NUMBERS live in typed arrays, never in module-level `let`s: V8 boxes every double stored into such a variable (16 bytes a store, measured
// 640 bytes per collideBodyWorld call when these were variables), while a store into a Float64Array allocates nothing. Small integers are not boxed.
const T = new Float64Array(3);                              // result of toLocal / toWorld
function toLocal(M: Float64Array, x: number, y: number, z: number) { T[0] = x * M[0] + y * M[1] + z * M[2]; T[1] = x * M[3] + y * M[4] + z * M[5]; T[2] = x * M[6] + y * M[7] + z * M[8]; }
function toWorld(M: Float64Array, x: number, y: number, z: number) { T[0] = x * M[0] + y * M[3] + z * M[6]; T[1] = x * M[1] + y * M[4] + z * M[7]; T[2] = x * M[2] + y * M[5] + z * M[8]; }

// the 12 sample points of a box: 8 corners (x fastest, then y, then z: bottom front left first), then the middles of the 4 bottom edges (front, rear, left, right)
const SX = [-1, 1, -1, 1, -1, 1, -1, 1, 0, 0, -1, 1], SY = [-1, -1, 1, 1, -1, -1, 1, 1, -1, -1, -1, -1], SZ = [-1, -1, -1, -1, 1, 1, 1, 1, -1, 1, 0, 0];
const PX = new Float64Array(12), PY = new Float64Array(12), PZ = new Float64Array(12);
const G = new Float64Array(7);   // the body under test: box centre in the world (0-2), half extents (3-5), bounding radius (6). Each function reads what it needs into locals of the same names

const near: Nearby = { b: [], c: [], t: [] };
let nearWorld: World | null = null; const NR = new Float64Array(4);   // the rectangle the kept candidates cover: x0, z0, x1, z1
/** Broad-phase candidates for a rectangle, from the kept gather when it still covers it. */
function nearby(world: World, x0: number, z0: number, x1: number, z1: number): Nearby {
  if (world !== nearWorld || x0 < NR[0] || z0 < NR[1] || x1 > NR[2] || z1 > NR[3]) {
    nearWorld = world; NR[0] = x0 - NEAR_PAD; NR[1] = z0 - NEAR_PAD; NR[2] = x1 + NEAR_PAD; NR[3] = z1 + NEAR_PAD;
    world.gather(NR[0], NR[1], NR[2], NR[3], near);
  }
  return near;
}

let cOut: Contact[] = [], cN = 0, cMax = 0;
function put(px: number, py: number, pz: number, nx: number, ny: number, nz: number, depth: number, kind: ContactKind, id: number) {
  if (cN >= cMax || !(depth > 0)) return;
  let c = cOut[cN]; if (!c) cOut[cN] = c = newContact();
  c.px = px; c.py = py; c.pz = pz; c.nx = nx; c.ny = ny; c.nz = nz; c.depth = depth; c.kind = kind; c.id = id; cN++;
}

let efAxis = 0, efSign = 1; const EF = new Float64Array(1);   // entryFace's answer: axis 0..2, side -1 / 1, and the depth in EF[0]
/**
 * A point Q inside an axis-aligned box (half extents hx, hy, hz, centred on the origin) that got there from O: the
 * face the segment O -> Q came in through, and how far Q is behind it. With O inside as well, Q's nearest face.
 * This is what keeps a fast body from being pushed out through the FAR side of something thin.
 */
function entryFace(ox: number, oy: number, oz: number, qx: number, qy: number, qz: number, hx: number, hy: number, hz: number) {
  let tb = -1; efAxis = -1;
  if (ox > hx) { const t = (ox - hx) / (ox - qx); if (t > tb) { tb = t; efAxis = 0; efSign = 1; } } else if (ox < -hx) { const t = (-hx - ox) / (qx - ox); if (t > tb) { tb = t; efAxis = 0; efSign = -1; } }
  if (oy > hy) { const t = (oy - hy) / (oy - qy); if (t > tb) { tb = t; efAxis = 1; efSign = 1; } } else if (oy < -hy) { const t = (-hy - oy) / (qy - oy); if (t > tb) { tb = t; efAxis = 1; efSign = -1; } }
  if (oz > hz) { const t = (oz - hz) / (oz - qz); if (t > tb) { tb = t; efAxis = 2; efSign = 1; } } else if (oz < -hz) { const t = (-hz - oz) / (qz - oz); if (t > tb) { tb = t; efAxis = 2; efSign = -1; } }
  if (efAxis < 0) {
    const dx = hx - Math.abs(qx), dy = hy - Math.abs(qy), dz = hz - Math.abs(qz);
    if (dx <= dy && dx <= dz) { efAxis = 0; efSign = qx < 0 ? -1 : 1; } else if (dy <= dz) { efAxis = 1; efSign = qy < 0 ? -1 : 1; } else { efAxis = 2; efSign = qz < 0 ? -1 : 1; }
  }
  EF[0] = efAxis === 0 ? hx - efSign * qx : efAxis === 1 ? hy - efSign * qy : hz - efSign * qz;
}

const tmpOut = { e: 0, x: 0, z: 0, s: 0 };
/** Pass A2: the body's sample points against one building. Walls push a point back out through the edge the line from the box centre crossed to reach it; a point that came in over the wall top stands on the roof. */
function pointsVsBuilding(world: World, bd: Building) {
  const p = bd.pts, n = bd.n, sign = bd.sign, h = bd.h, CX = G[0], CY = G[1], CZ = G[2], RB = G[6];
  const over = world.pointInBuilding(bd, CX, CZ);
  if (over && CY < h) { // the centre itself is inside the solid (it was put there): leave through the nearest wall
    const dist = world.closestOnOutline(bd, CX, CZ, tmpOut); const e = tmpOut.e, j = e + 1 === n ? 0 : e + 1;
    const ex = p[j * 2] - p[e * 2], ez = p[j * 2 + 1] - p[e * 2 + 1], len = Math.sqrt(ex * ex + ez * ez);
    if (len > EPS) put(CX, CY, CZ, (ez * sign) / len, 0, (-ex * sign) / len, dist + RB, 'building', bd.id);
    return;
  }
  for (let i = 0; i < 12; i++) {
    const px = PX[i], py = PY[i], pz = PZ[i];
    if (py >= h) continue;
    if ((px < bd.minX && CX < bd.minX) || (px > bd.maxX && CX > bd.maxX) || (pz < bd.minZ && CZ < bd.minZ) || (pz > bd.maxZ && CZ > bd.maxZ)) continue;
    if (over) { if (world.pointInBuilding(bd, px, pz)) put(px, py, pz, 0, 1, 0, h - py, 'building', bd.id); continue; } // the centre is above the roof
    const dx = px - CX, dz = pz - CZ; let tb = -1, eb = -1;
    for (let e = 0; e < n; e++) {
      const ax = p[e * 2], az = p[e * 2 + 1], j = e + 1 === n ? 0 : e + 1, ex = p[j * 2] - ax, ez = p[j * 2 + 1] - az;
      const den = dx * ez - dz * ex; if (den * sign >= 0) continue;   // parallel, or crossing this edge on the way OUT
      const t = ((ax - CX) * ez - (az - CZ) * ex) / den; if (t < 0 || t > 1 || t <= tb) continue;
      const s = ((ax - CX) * dz - (az - CZ) * dx) / den; if (s < 0 || s > 1) continue;
      tb = t; eb = e;                                                 // the LAST way in: the one that leads to where the point is now
    }
    if (eb < 0) continue;
    if (CY + tb * (py - CY) > h) { if (world.pointInBuilding(bd, px, pz)) put(px, py, pz, 0, 1, 0, h - py, 'building', bd.id); continue; }
    const ax = p[eb * 2], az = p[eb * 2 + 1], j = eb + 1 === n ? 0 : eb + 1, ex = p[j * 2] - ax, ez = p[j * 2 + 1] - az, len = Math.sqrt(ex * ex + ez * ez);
    if (len < EPS) continue;
    const nx = (ez * sign) / len, nz = (-ex * sign) / len;
    put(px, py, pz, nx, 0, nz, -((px - ax) * nx + (pz - az) * nz), 'building', bd.id);
  }
}

const SE = new Float64Array(8);   // surfEdgesVsBox: the feature's four top corners in plan (x, z pairs, corner order around the outline)
const SEH = new Float64Array(4);  // and their heights
/**
 * Pass A1b: the four top edges of one surface feature (World.surf) as 3D segments against the body box. The ground
 * points of A1 only feel the surface under them: a box lying across the lip of a 1 m step (a ramp's high end) rests on
 * whichever sample is nearest, and when that sample is the middle of a bottom edge, right under the centre of mass,
 * it balances there for good, wheels in the air. Here the part of an edge inside the box pushes it straight up (as A1
 * does) from its deepest point, so the box pivots on the lip itself and tips off the side its centre of mass is on.
 * Edges with no height (a bump's, a ramp's low end) are skipped.
 */
function surfEdgesVsBox(f: SurfaceFeature) {
  const CX = G[0], CY = G[1], CZ = G[2], HX = G[3], HY = G[4], HZ = G[5], RB = G[6], dx = f.x - CX, dz = f.z - CZ, reach = RB + f.hu + f.hv;
  if (dx * dx + dz * dz > reach * reach || CY - RB > f.h || f.kind === SURF_BUMP) return;
  for (let q = 0; q < 4; q++) {
    const su = q === 1 || q === 2 ? 1 : -1, sv = q < 2 ? -1 : 1, lu = su * f.hu, lv = sv * f.hv;
    SE[q * 2] = f.x + lu * f.ux - lv * f.uz; SE[q * 2 + 1] = f.z + lu * f.uz + lv * f.ux; SEH[q] = f.kind === SURF_RAMP ? (f.h * (lu + f.hu)) / (2 * f.hu) : f.h;
  }
  const up = MA[4]; if (up < EPS) return;
  for (let e = 0; e < 4; e++) {
    const j = e === 3 ? 0 : e + 1; if (SEH[e] <= 0 && SEH[j] <= 0) continue;
    toLocal(MA, SE[e * 2] - CX, SEH[e] - CY, SE[e * 2 + 1] - CZ); const ax = T[0], ay = T[1], az = T[2];
    toLocal(MA, SE[j * 2] - CX, SEH[j] - CY, SE[j * 2 + 1] - CZ); const ex = T[0] - ax, ey = T[1] - ay, ez = T[2] - az;
    let t0 = 0, t1 = 1;   // the segment clipped to the box's three slabs
    for (let k = 0; k < 3 && t0 < t1; k++) {
      const a = k === 0 ? ax : k === 1 ? ay : az, d = k === 0 ? ex : k === 1 ? ey : ez, h = k === 0 ? HX : k === 1 ? HY : HZ;
      if (Math.abs(d) < EPS) { if (a <= -h || a >= h) t1 = -1; continue; }
      let u = (-h - a) / d, v = (h - a) / d; if (u > v) { const w = u; u = v; v = w; }
      if (u > t0) t0 = u; if (v < t1) t1 = v;
    }
    if (t0 >= t1) continue;
    const y0 = ay + ey * t0, y1 = ay + ey * t1, t = y0 > y1 ? t0 : t1, yl = y0 > y1 ? y0 : y1;   // the deepest end of what is inside: the highest above the bottom face
    toWorld(MA, ax + ex * t, yl, az + ez * t);
    put(CX + T[0], CY + T[1], CZ + T[2], 0, 1, 0, (yl + HY) / up, 'ground', -1);
  }
}
let lpAxis = 0; const LP = new Float64Array(4);   // lineProbe's answer: the point in the box frame (0-2) and its squared distance (3)
/** Squared distance from the body box to the point at height u on a vertical line; the point is left in T[0], T[1], T[2] (box frame). */
function lineAt(bx: number, by: number, bz: number, u: number): number {
  T[0] = bx + MA[1] * u; T[1] = by + MA[4] * u; T[2] = bz + MA[7] * u;
  const ex = Math.abs(T[0]) - G[3], ey = Math.abs(T[1]) - G[4], ez = Math.abs(T[2]) - G[5];
  return (ex > 0 ? ex * ex : 0) + (ey > 0 ? ey * ey : 0) + (ez > 0 ? ez * ez : 0);
}
/**
 * The point of the vertical world segment (x, z, y0..y1) nearest to the body box, in the box frame (LP[0], LP[1], LP[2]), and
 * its squared distance LP[3] (0 = inside). Tried where the segment meets the middle and the two faces of the box along
 * the body axis most nearly vertical (lpAxis): exact for a box standing on any of its faces, close enough between.
 */
function lineProbe(x: number, z: number, y0: number, y1: number) {
  const dxw = x - G[0], dzw = z - G[2], HX = G[3], HY = G[4], HZ = G[5];
  toLocal(MA, dxw, y0 - G[1], dzw); const bx = T[0], by = T[1], bz = T[2], L = y1 - y0;
  const ax = Math.abs(MA[1]), ay = Math.abs(MA[4]), az = Math.abs(MA[7]);   // world up in the box frame is (MA[1], MA[4], MA[7])
  let b0: number, dk: number, hk: number;
  if (ay >= ax && ay >= az) { lpAxis = 1; b0 = by; dk = MA[4]; hk = HY; } else if (ax >= az) { lpAxis = 0; b0 = bx; dk = MA[1]; hk = HX; } else { lpAxis = 2; b0 = bz; dk = MA[7]; hk = HZ; }
  let u = -b0 / dk; u = u < 0 ? 0 : u > L ? L : u;
  LP[3] = lineAt(bx, by, bz, u); LP[0] = T[0]; LP[1] = T[1]; LP[2] = T[2];
  for (let k = -1; k <= 1 && LP[3] > 0; k += 2) {
    u = (k * hk - b0) / dk; u = u < 0 ? 0 : u > L ? L : u;
    const d2 = lineAt(bx, by, bz, u); if (d2 < LP[3]) { LP[3] = d2; LP[0] = T[0]; LP[1] = T[1]; LP[2] = T[2]; }
  }
}
/** Pass B, a vertical cylinder (tree trunk, character) against the body box: the axis is the feature, so nothing that narrow slips between two sample points. */
function cylVsBox(x: number, z: number, y0: number, y1: number, r: number, kind: ContactKind, id: number) {
  const CX = G[0], CY = G[1], CZ = G[2], HX = G[3], HY = G[4], HZ = G[5], RB = G[6], dxw = x - CX, dzw = z - CZ, reach = RB + r;
  if (dxw * dxw + dzw * dzw > reach * reach || y1 < CY - RB || y0 > CY + RB) return;
  lineProbe(x, z, y0, y1);
  if (LP[3] >= r * r && LP[3] > 0) return;
  if (LP[3] > EPS * EPS) { // the axis is outside the box: push along the shortest way between them
    const qx = LP[0] < -HX ? -HX : LP[0] > HX ? HX : LP[0], qy = LP[1] < -HY ? -HY : LP[1] > HY ? HY : LP[1], qz = LP[2] < -HZ ? -HZ : LP[2] > HZ ? HZ : LP[2];
    const d = Math.sqrt(LP[3]), nx = (qx - LP[0]) / d, ny = (qy - LP[1]) / d, nz = (qz - LP[2]) / d;
    toWorld(MA, qx, qy, qz); const wx = CX + T[0], wy = CY + T[1], wz = CZ + T[2];
    if (wy > y1 + EPS || wy < y0 - EPS) return;   // the box is over the top (or under the foot): a flat end, not a rounded one. Body points landing on a character's head are pass B9
    toWorld(MA, nx, ny, nz); put(wx, wy, wz, T[0], T[1], T[2], r - d, kind, id);
    return;
  }
  // the axis is inside the box: out through the nearest face that is not one the axis runs through
  const dx = lpAxis === 0 ? 1e9 : HX - Math.abs(LP[0]), dy = lpAxis === 1 ? 1e9 : HY - Math.abs(LP[1]), dz = lpAxis === 2 ? 1e9 : HZ - Math.abs(LP[2]);
  let nx = 0, ny = 0, nz = 0, depth: number;
  if (dx <= dy && dx <= dz) { nx = LP[0] < 0 ? 1 : -1; depth = dx; } else if (dy <= dz) { ny = LP[1] < 0 ? 1 : -1; depth = dy; } else { nz = LP[2] < 0 ? 1 : -1; depth = dz; }
  toWorld(MA, LP[0], LP[1], LP[2]); const wx = CX + T[0], wy = CY + T[1], wz = CZ + T[2];
  toWorld(MA, nx, ny, nz); put(wx, wy, wz, T[0], T[1], T[2], depth + r, kind, id);
}
/** Pass B7: the vertical corner edges of a building against the body box. The push is away from the building (the mean of the two wall normals at the corner), as far as it takes for the edge to leave the box. */
function vertsVsBox(bd: Building) {
  const p = bd.pts, n = bd.n, sign = bd.sign, CX = G[0], CY = G[1], CZ = G[2], HX = G[3], HY = G[4], HZ = G[5], RB = G[6];
  for (let j = 0; j < n; j++) {
    const vx = p[j * 2], vz = p[j * 2 + 1], dxw = vx - CX, dzw = vz - CZ;
    if (dxw * dxw + dzw * dzw > RB * RB) continue;
    lineProbe(vx, vz, 0, bd.h); if (LP[3] > 0) continue;
    const i = j === 0 ? n - 1 : j - 1, k = j + 1 === n ? 0 : j + 1;
    const ax = vx - p[i * 2], az = vz - p[i * 2 + 1], bx = p[k * 2] - vx, bz = p[k * 2 + 1] - vz;
    const la = Math.sqrt(ax * ax + az * az), lb = Math.sqrt(bx * bx + bz * bz); if (la < EPS || lb < EPS) continue;
    let nx = ((az / la + bz / lb) * sign), nz = (-(ax / la + bx / lb) * sign); const ln = Math.sqrt(nx * nx + nz * nz); if (ln < 1e-6) continue;
    nx /= ln; nz /= ln;
    const qx = LP[0], qy = LP[1], qz = LP[2];
    toLocal(MA, nx, 0, nz); // the edge leaves the box along -n as the box moves along +n
    let depth = 1e9;
    if (T[0] > EPS) depth = Math.min(depth, (qx + HX) / T[0]); else if (T[0] < -EPS) depth = Math.min(depth, (qx - HX) / T[0]);
    if (T[1] > EPS) depth = Math.min(depth, (qy + HY) / T[1]); else if (T[1] < -EPS) depth = Math.min(depth, (qy - HY) / T[1]);
    if (T[2] > EPS) depth = Math.min(depth, (qz + HZ) / T[2]); else if (T[2] < -EPS) depth = Math.min(depth, (qz - HZ) / T[2]);
    toWorld(MA, qx, qy, qz); put(CX + T[0], CY + T[1], CZ + T[2], nx, 0, nz, depth, 'building', bd.id);
  }
}

/**
 * Narrow phase of a box-shaped body against the static world. The box has half extents (hx, hy, hz) and its centre
 * sits `cy` metres above the body's centre of mass along the body's up axis.
 *
 * Two passes, both in a fixed order. Generation order is the resolution order; nothing is sorted by depth.
 * A. BODY POINTS against large things. 12 sample points (the 8 corners, then the mid-points of the 4 bottom edges):
 *   1. the ground: y < World.surfaceHeight(x, z)                      -> normal +y
 *   1b. the top edges of MapData.surf features (a kerb, the lip of a ramp's high end) as segments against the box: the
 *      deepest point of the part inside pushes up (+y), so a box lying across a lip pivots on it (surfEdgesVsBox)
 *   2. buildings from World.gather (ascending id, destroyed skipped). A point is in the solid when the straight line
 *      from the box centre to it crosses the outline INWARDS below the roof: it is pushed back out through THAT wall
 *      (its normal, the distance behind it), not through the nearest one, so a nose 0.7 m deep in a 1 m wall never
 *      leaves by the far side, and a point that has gone clean through something thin still comes back. A line that
 *      crosses above the wall top (the body came over it) puts the point on the roof instead: normal +y. A centre
 *      that is itself inside the solid leaves through the nearest wall
 *   3. env.others: a point inside an oriented box leaves through the face the line from the box centre entered by
 *   4. the world edge: a cylinder of radius World.radius
 * B. OBSTACLE FEATURES against the body box (things narrower than the sample spacing would slip between the points:
 *    a 0.3 m trunk meets a 1.9 m bumper between two samples a quarter of the time):
 *   5. trees (World.gather, ascending id): the trunk axis as a vertical segment of radius 0.3 from 0 to 0.6 h against
 *      the box: closer than the radius = contact along the shortest way; axis inside = out through the nearest side
 *   6. parked cars (ascending id): their 4 top corners and 4 bottom corners (bottom at `clear`) against the body box,
 *      then the body's 12 points against the car box (both directions, so neither can spear the other); each leaves
 *      through the face the line from the other box's centre entered by
 *   7. building outline VERTICES (ascending building id, then vertex index) as vertical edges from the ground to the
 *      roof: a wall corner entering a flank between two samples. Pushed away from the building, along the mean of the
 *      corner's two wall normals
 *   8. the corners of env.others boxes (ascending id, corner index)
 *   9. env.actors (ascending id): the cylinder axis against the box with radius r, as trees; and the body's points
 *      inside the cylinder: nearer its top than its side they stand on it (normal +y), otherwise they are pushed out
 *      sideways. An ankle 20 m across is a wall to a car: one contact on the axis line alone would let the body turn
 *      about it and sink its corners in
 * Writes up to `max` contacts into `out` (objects are reused, missing ones are created once) and returns how many.
 */
export function collideBodyWorld(b: Body, hx: number, hy: number, hz: number, cy: number, env: PhysEnv, out: Contact[], max: number): number {
  BOX[0] = hx; BOX[1] = hy; BOX[2] = hz; BOX[3] = cy; return collideBodyWorldB(b, env, out, max);
}
/** What collideBodyWorldB reads: hx, hy, hz, cy. */
export const BOX = new Float64Array(4);
/** collideBodyWorld with the box in BOX: a step function calls this so that no double is boxed on the way in (see integrateBodyF in body.ts). */
export function collideBodyWorldB(b: Body, env: PhysEnv, out: Contact[], max: number): number {
  const hx = BOX[0], hy = BOX[1], hz = BOX[2], cy = BOX[3], world = env.world, dead = env.destroyed;
  bodyAxes(b, MA);
  const RB = Math.sqrt(hx * hx + hy * hy + hz * hz), CX = b.px + MA[3] * cy, CY = b.py + MA[4] * cy, CZ = b.pz + MA[5] * cy;
  G[0] = CX; G[1] = CY; G[2] = CZ; G[3] = hx; G[4] = hy; G[5] = hz; G[6] = RB;
  cOut = out; cN = 0; cMax = max;
  for (let i = 0; i < 12; i++) { toWorld(MA, SX[i] * hx, SY[i] * hy, SZ[i] * hz); PX[i] = CX + T[0]; PY[i] = CY + T[1]; PZ[i] = CZ + T[2]; }
  // A1 ground
  const flat = world.surf.length === 0;
  if (CY - RB < 0 || !flat) for (let i = 0; i < 12; i++) { const g = flat ? 0 : world.surfaceHeight(PX[i], PZ[i]); if (PY[i] < g) put(PX[i], PY[i], PZ[i], 0, 1, 0, g - PY[i], 'ground', -1); }
  // A1b the top edges of raised surface features (a pad's kerb, the lip at the high end of a ramp) against the body box
  if (!flat) for (let k = 0; k < world.surf.length; k++) surfEdgesVsBox(world.surf[k]);
  // A2 buildings
  const nb = nearby(world, CX - RB, CZ - RB, CX + RB, CZ + RB), bs = nb.b;
  for (let k = 0; k < bs.length; k++) {
    const bd = world.buildings[bs[k]];
    if (CX + RB < bd.minX || CX - RB > bd.maxX || CZ + RB < bd.minZ || CZ - RB > bd.maxZ || CY - RB >= bd.h || dead.has(bd.id)) continue;
    pointsVsBuilding(world, bd);
  }
  // A3 other vehicles
  const others = env.others;
  for (let k = 0; k < others.length; k++) {
    const o = others[k], ro = RB + Math.sqrt(o.hx * o.hx + o.hy * o.hy + o.hz * o.hz), dx = o.x - CX, dy = o.y - CY, dz = o.z - CZ;
    if (dx * dx + dy * dy + dz * dz > ro * ro) continue;
    quatAxes(o.qx, o.qy, o.qz, o.qw, MB); toLocal(MB, -dx, -dy, -dz); const ox = T[0], oy = T[1], oz = T[2];
    for (let i = 0; i < 12; i++) {
      toLocal(MB, PX[i] - o.x, PY[i] - o.y, PZ[i] - o.z); const qx = T[0], qy = T[1], qz = T[2];
      if (Math.abs(qx) >= o.hx || Math.abs(qy) >= o.hy || Math.abs(qz) >= o.hz) continue;
      entryFace(ox, oy, oz, qx, qy, qz, o.hx, o.hy, o.hz);
      put(PX[i], PY[i], PZ[i], efSign * MB[efAxis * 3], efSign * MB[efAxis * 3 + 1], efSign * MB[efAxis * 3 + 2], EF[0], 'vehicle', o.id);
    }
  }
  // A4 the edge of the world
  const edge = world.radius - RB;
  if (CX * CX + CZ * CZ > edge * edge) for (let i = 0; i < 12; i++) {
    const d2 = PX[i] * PX[i] + PZ[i] * PZ[i]; if (d2 <= world.radius * world.radius) continue;
    const d = Math.sqrt(d2); put(PX[i], PY[i], PZ[i], -PX[i] / d, 0, -PZ[i] / d, d - world.radius, 'edge', -1);
  }
  // B5 trees
  const ts = nb.t;
  for (let k = 0; k < ts.length; k++) { const t = world.trees[ts[k]]; cylVsBox(t.x, t.z, 0, t.h * TRUNK_H, TRUNK_R, 'tree', ts[k]); }
  // B6 parked cars: upright boxes from `clear` to h, long axis (ux, uz)
  const cs = nb.c;
  for (let k = 0; k < cs.length; k++) {
    const c = world.cars[cs[k]], dx = c.x - CX, dz = c.z - CZ, rc = RB + c.hu + c.hv;
    if (dx * dx + dz * dz > rc * rc || CY - RB > c.h) continue;
    const hyc = (c.h - c.clear) / 2, yc = (c.h + c.clear) / 2;
    toLocal(MA, dx, yc - CY, dz); const ox = T[0], oy = T[1], oz = T[2];   // the car's centre in the body box frame
    for (let i = 0; i < 8; i++) {                                   // its corners: top four, then bottom four
      const su = i & 1 ? 1 : -1, sv = i & 2 ? 1 : -1, wy = i < 4 ? c.h : c.clear;
      const wx = c.x + su * c.hu * c.ux - sv * c.hv * c.uz, wz = c.z + su * c.hu * c.uz + sv * c.hv * c.ux;
      toLocal(MA, wx - CX, wy - CY, wz - CZ); const qx = T[0], qy = T[1], qz = T[2];
      if (Math.abs(qx) >= hx || Math.abs(qy) >= hy || Math.abs(qz) >= hz) continue;
      entryFace(ox, oy, oz, qx, qy, qz, hx, hy, hz);
      put(wx, wy, wz, -efSign * MA[efAxis * 3], -efSign * MA[efAxis * 3 + 1], -efSign * MA[efAxis * 3 + 2], EF[0], 'car', cs[k]);
    }
    const bu = -dx * c.ux - dz * c.uz, bv = dx * c.uz - dz * c.ux, by = CY - yc;   // the body box centre in the car's frame (along, up, across)
    for (let i = 0; i < 12; i++) {
      const ex = PX[i] - c.x, ez = PZ[i] - c.z, qu = ex * c.ux + ez * c.uz, qv = -ex * c.uz + ez * c.ux, qy = PY[i] - yc;
      if (Math.abs(qu) >= c.hu || Math.abs(qy) >= hyc || Math.abs(qv) >= c.hv) continue;
      entryFace(bu, by, bv, qu, qy, qv, c.hu, hyc, c.hv);
      if (efAxis === 0) put(PX[i], PY[i], PZ[i], efSign * c.ux, 0, efSign * c.uz, EF[0], 'car', cs[k]);
      else if (efAxis === 1) put(PX[i], PY[i], PZ[i], 0, efSign, 0, EF[0], 'car', cs[k]);
      else put(PX[i], PY[i], PZ[i], -efSign * c.uz, 0, efSign * c.ux, EF[0], 'car', cs[k]);
    }
  }
  // B7 building corners
  for (let k = 0; k < bs.length; k++) {
    const bd = world.buildings[bs[k]];
    if (CX + RB < bd.minX || CX - RB > bd.maxX || CZ + RB < bd.minZ || CZ - RB > bd.maxZ || CY - RB >= bd.h || dead.has(bd.id)) continue;
    if (world.pointInBuilding(bd, CX, CZ)) continue;   // on the roof, or inside: pass A2 has dealt with it
    vertsVsBox(bd);
  }
  // B8 corners of other vehicles
  for (let k = 0; k < others.length; k++) {
    const o = others[k], ro = RB + Math.sqrt(o.hx * o.hx + o.hy * o.hy + o.hz * o.hz), dx = o.x - CX, dy = o.y - CY, dz = o.z - CZ;
    if (dx * dx + dy * dy + dz * dz > ro * ro) continue;
    quatAxes(o.qx, o.qy, o.qz, o.qw, MB); toLocal(MA, dx, dy, dz); const ox = T[0], oy = T[1], oz = T[2];
    for (let i = 0; i < 8; i++) {
      toWorld(MB, SX[i] * o.hx, SY[i] * o.hy, SZ[i] * o.hz); const wx = o.x + T[0], wy = o.y + T[1], wz = o.z + T[2];
      toLocal(MA, wx - CX, wy - CY, wz - CZ); const qx = T[0], qy = T[1], qz = T[2];
      if (Math.abs(qx) >= hx || Math.abs(qy) >= hy || Math.abs(qz) >= hz) continue;
      entryFace(ox, oy, oz, qx, qy, qz, hx, hy, hz);
      put(wx, wy, wz, -efSign * MA[efAxis * 3], -efSign * MA[efAxis * 3 + 1], -efSign * MA[efAxis * 3 + 2], EF[0], 'vehicle', o.id);
    }
  }
  // B9 characters
  const actors = env.actors;
  for (let k = 0; k < actors.length; k++) {
    const a = actors[k], top = a.y + a.h;
    cylVsBox(a.x, a.z, a.y, top, a.r, 'actor', a.id);
    for (let i = 0; i < 12; i++) {
      const dx = PX[i] - a.x, dz = PZ[i] - a.z, d2 = dx * dx + dz * dz;
      if (d2 >= a.r * a.r || PY[i] >= top || PY[i] < a.y) continue;
      const d = Math.sqrt(d2);
      if (top - PY[i] < a.r - d) put(PX[i], PY[i], PZ[i], 0, 1, 0, top - PY[i], 'actor', a.id);
      else if (d > EPS) put(PX[i], PY[i], PZ[i], dx / d, 0, dz / d, a.r - d, 'actor', a.id);
    }
  }
  return cN;
}

// ---- impulses -----------------------------------------------------------------------------------------------------
/** 1 / effective mass of a body for an impulse along the unit vector n applied at offset r from its centre of mass. */
function invMassAt(M: Float64Array, d: BodyDef, rx: number, ry: number, rz: number, nx: number, ny: number, nz: number): number {
  toLocal(M, ry * nz - rz * ny, rz * nx - rx * nz, rx * ny - ry * nx);
  return 1 / d.mass + (T[0] * T[0]) / d.ix + (T[1] * T[1]) / d.iy + (T[2] * T[2]) / d.iz;
}
const JN = new Float64Array(MAXC), BIAS = new Float64Array(MAXC), KN = new Float64Array(MAXC), JTX = new Float64Array(MAXC), JTY = new Float64Array(MAXC), JTZ = new Float64Array(MAXC);
const IW = new Float64Array(9), RN = new Float64Array(3 * MAXC), KE = new Float64Array(1);   // inverse inertia in the world frame; per contact IW (r x n); energy()'s answer
/** Kinetic energy of b into KE[0] (kineticEnergy in body.ts, with the axes in MA: a returned double would be boxed). */
function energy(b: Body, d: BodyDef): void {
  const lx = MA[0] * b.wx + MA[1] * b.wy + MA[2] * b.wz, ly = MA[3] * b.wx + MA[4] * b.wy + MA[5] * b.wz, lz = MA[6] * b.wx + MA[7] * b.wy + MA[8] * b.wz;
  KE[0] = 0.5 * d.mass * (b.vx * b.vx + b.vy * b.vy + b.vz * b.vz) + 0.5 * (d.ix * lx * lx + d.iy * ly * ly + d.iz * lz * lz);
}

/**
 * Impulse resolution of `n` contacts of one body against immovable things. Sequential impulses in contact order,
 * CONFIG.physics.contactPasses passes with the impulses ACCUMULATED (a contact may take back part of what an earlier
 * pass gave it, never pull): a car that meets a wall with two corners at once stops square instead of being spun by
 * whichever corner was listed first. Per contact the normal impulse aims at the closing speed it started with times
 * -restitution (no bounce below CONFIG.physics.restSpeed, so a body lying on something lies still), and a Coulomb
 * friction impulse opposes the tangential velocity, capped at friction x the normal impulse. Then the body is moved out
 * by CONFIG.physics.correction x the deepest penetration (no velocity added). Records the largest closing speed in `out`.
 * Invariant: never increases kinetic energy when restitution <= 1. The passes cannot in theory promise that for every
 * arrangement of contacts, so it is enforced: if the energy went up, the impulses are scaled back to where it did not.
 */
export function resolveContacts(b: Body, d: BodyDef, contacts: readonly Contact[], n: number, restitution: number, friction: number, out?: StepOut): void {
  if (n <= 0) return; if (n > MAXC) n = MAXC;
  // Everything below is written out in place, without calls: V8 boxes every double passed to a function it did not inline (16 bytes each), and this
  // loop is too large for it to inline applyImpulse. The orientation does not change inside this call, so the inverse inertia in the world frame is
  // computed once: IW = A^T diag(1 / i) A with A's rows the body axes
  const P = CONFIG.physics, A = bodyAxes(b, MA), im = 1 / d.mass, I0 = 1 / d.ix, I1 = 1 / d.iy, I2 = 1 / d.iz;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) IW[r * 3 + c] = A[r] * A[c] * I0 + A[3 + r] * A[3 + c] * I1 + A[6 + r] * A[6 + c] * I2;
  const vx0 = b.vx, vy0 = b.vy, vz0 = b.vz, wx0 = b.wx, wy0 = b.wy, wz0 = b.wz; energy(b, d); const ke0 = KE[0];
  let deep = 0;
  for (let i = 0; i < n; i++) {
    const c = contacts[i], rx = c.px - b.px, ry = c.py - b.py, rz = c.pz - b.pz, o = i * 3;
    const vn = (b.vx + b.wy * rz - b.wz * ry) * c.nx + (b.vy + b.wz * rx - b.wx * rz) * c.ny + (b.vz + b.wx * ry - b.wy * rx) * c.nz;
    const tx = ry * c.nz - rz * c.ny, ty = rz * c.nx - rx * c.nz, tz = rx * c.ny - ry * c.nx;   // r x n, and the spin one unit of impulse along n adds: IW (r x n)
    RN[o] = IW[0] * tx + IW[1] * ty + IW[2] * tz; RN[o + 1] = IW[3] * tx + IW[4] * ty + IW[5] * tz; RN[o + 2] = IW[6] * tx + IW[7] * ty + IW[8] * tz;
    KN[i] = im + tx * RN[o] + ty * RN[o + 1] + tz * RN[o + 2]; JN[i] = 0; JTX[i] = 0; JTY[i] = 0; JTZ[i] = 0;
    BIAS[i] = vn < -P.restSpeed ? -restitution * vn : 0;
    if (out && -vn > out.hitSpeed) { out.hitSpeed = -vn; out.hx = c.px; out.hy = c.py; out.hz = c.pz; out.hitKind = c.kind; out.hitId = c.id; }
    if (c.depth > contacts[deep].depth) deep = i;
  }
  for (let pass = 0; pass < P.contactPasses; pass++) for (let i = 0; i < n; i++) {
    const c = contacts[i], rx = c.px - b.px, ry = c.py - b.py, rz = c.pz - b.pz, o = i * 3;
    let ux = b.vx + b.wy * rz - b.wz * ry, uy = b.vy + b.wz * rx - b.wx * rz, uz = b.vz + b.wx * ry - b.wy * rx;
    const vn = ux * c.nx + uy * c.ny + uz * c.nz, j0 = JN[i]; let j = j0 + (BIAS[i] - vn) / KN[i]; if (j < 0) j = 0;
    JN[i] = j; const dj = j - j0;
    if (dj !== 0) { const k = dj * im; b.vx += c.nx * k; b.vy += c.ny * k; b.vz += c.nz * k; b.wx += RN[o] * dj; b.wy += RN[o + 1] * dj; b.wz += RN[o + 2] * dj; }
    if (friction <= 0) continue;
    ux = b.vx + b.wy * rz - b.wz * ry; uy = b.vy + b.wz * rx - b.wx * rz; uz = b.vz + b.wx * ry - b.wy * rx;
    const un = ux * c.nx + uy * c.ny + uz * c.nz; ux -= un * c.nx; uy -= un * c.ny; uz -= un * c.nz;
    const ut = Math.sqrt(ux * ux + uy * uy + uz * uz);
    let fx = JTX[i], fy = JTY[i], fz = JTZ[i];
    if (ut > EPS) { // what would stop the sliding: -u / (1 / effective mass along u)
      const ex = ux / ut, ey = uy / ut, ez = uz / ut, tx = ry * ez - rz * ey, ty = rz * ex - rx * ez, tz = rx * ey - ry * ex;
      const kt = im + tx * (IW[0] * tx + IW[1] * ty + IW[2] * tz) + ty * (IW[3] * tx + IW[4] * ty + IW[5] * tz) + tz * (IW[6] * tx + IW[7] * ty + IW[8] * tz), k = -1 / kt;
      fx += ux * k; fy += uy * k; fz += uz * k;
    }
    const fl = Math.sqrt(fx * fx + fy * fy + fz * fz), cap = friction * j;
    if (fl > cap) { const k = fl > EPS ? cap / fl : 0; fx *= k; fy *= k; fz *= k; }
    const ax = fx - JTX[i], ay = fy - JTY[i], az = fz - JTZ[i]; JTX[i] = fx; JTY[i] = fy; JTZ[i] = fz;
    if (ax !== 0 || ay !== 0 || az !== 0) {
      const tx = ry * az - rz * ay, ty = rz * ax - rx * az, tz = rx * ay - ry * ax;
      b.vx += ax * im; b.vy += ay * im; b.vz += az * im;
      b.wx += IW[0] * tx + IW[1] * ty + IW[2] * tz; b.wy += IW[3] * tx + IW[4] * ty + IW[5] * tz; b.wz += IW[6] * tx + IW[7] * ty + IW[8] * tz;
    }
  }
  energy(b, d); const ke1 = KE[0];
  if (ke1 > ke0) { // scale every impulse back by the same factor: the energy along that line is a parabola through ke0 and ke1
    const vx1 = b.vx, vy1 = b.vy, vz1 = b.vz, wx1 = b.wx, wy1 = b.wy, wz1 = b.wz;
    b.vx -= vx0; b.vy -= vy0; b.vz -= vz0; b.wx -= wx0; b.wy -= wy0; b.wz -= wz0;
    energy(b, d); const kd = KE[0], s = kd > 0 ? Math.max(0, (kd - (ke1 - ke0)) / kd) : 0;
    b.vx = vx0 + (vx1 - vx0) * s; b.vy = vy0 + (vy1 - vy0) * s; b.vz = vz0 + (vz1 - vz0) * s;
    b.wx = wx0 + (wx1 - wx0) * s; b.wy = wy0 + (wy1 - wy0) * s; b.wz = wz0 + (wz1 - wz0) * s;
  }
  const c = contacts[deep], k = c.depth * P.correction;
  b.px += c.nx * k; b.py += c.ny * k; b.pz += c.nz * k;
}

const QX = new Float64Array(16), QY = new Float64Array(16), QZ = new Float64Array(16);   // the pair's contact points (they share the normal in SAT)
let qN = 0;
const PC = new Float64Array(12);   // the pair: box centres a (0-2), b (3-5), half extents a (6-8), b (9-11)
const RR = new Float64Array(9), RA = new Float64Array(9), TA = new Float64Array(3), TB = new Float64Array(3);   // a's axes on b's (R[i * 3 + j] = a_i . b_j), |R| + eps, the centre offset on a's and on b's axes
const SAT = new Float64Array(5);   // boxSat's answer: depth, normal (from b into a), axis code (0-2 a's faces, 3-5 b's faces, 6 + 3 i + j the edge pair a_i x b_j)
const EDGE_BIAS = 1.02;            // an edge pair must be this much (and PAIR_SLOP) shallower than the best face axis to be chosen: faces give steadier normals, and
                                   // two crossed horizontal edges have the same vertical axis as a face
/** Takes axis (nx, ny, nz) (unit, any sign) with overlap `o` if it is the shallowest so far; the normal is turned to point from b into a. */
function satTake(o: number, nx: number, ny: number, nz: number, code: number): void {
  if (o >= SAT[0]) return;
  const dx = PC[3] - PC[0], dy = PC[4] - PC[1], dz = PC[5] - PC[2], k = dx * nx + dy * ny + dz * nz < 0 ? 1 : -1;
  SAT[0] = o; SAT[1] = nx * k; SAT[2] = ny * k; SAT[3] = nz * k; SAT[4] = code;
}
/**
 * Separating-axis test of the pair in PC with axes MA (a) and MB (b): the 3 + 3 face normals and the 9 edge-pair
 * cross products. Returns false when an axis separates them; otherwise SAT holds the axis of least overlap.
 */
function boxSat(): boolean {
  const dx = PC[3] - PC[0], dy = PC[4] - PC[1], dz = PC[5] - PC[2];
  for (let i = 0; i < 3; i++) {
    TA[i] = dx * MA[i * 3] + dy * MA[i * 3 + 1] + dz * MA[i * 3 + 2]; TB[i] = dx * MB[i * 3] + dy * MB[i * 3 + 1] + dz * MB[i * 3 + 2];
    for (let j = 0; j < 3; j++) { const r = MA[i * 3] * MB[j * 3] + MA[i * 3 + 1] * MB[j * 3 + 1] + MA[i * 3 + 2] * MB[j * 3 + 2]; RR[i * 3 + j] = r; RA[i * 3 + j] = Math.abs(r) + 1e-9; }
  }
  SAT[0] = Infinity;
  for (let i = 0; i < 3; i++) { // a's faces
    const o = PC[6 + i] + PC[9] * RA[i * 3] + PC[10] * RA[i * 3 + 1] + PC[11] * RA[i * 3 + 2] - Math.abs(TA[i]); if (o <= 0) return false;
    satTake(o, MA[i * 3], MA[i * 3 + 1], MA[i * 3 + 2], i);
  }
  for (let j = 0; j < 3; j++) { // b's faces
    const o = PC[6] * RA[j] + PC[7] * RA[3 + j] + PC[8] * RA[6 + j] + PC[9 + j] - Math.abs(TB[j]); if (o <= 0) return false;
    satTake(o, MB[j * 3], MB[j * 3 + 1], MB[j * 3 + 2], 3 + j);
  }
  const face = SAT[0];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { // a_i x b_j, measured in a's frame: its components there are e_i x (R[0][j], R[1][j], R[2][j])
    const i1 = i === 0 ? 1 : 0, i2 = i === 2 ? 1 : 2, j1 = j === 0 ? 1 : 0, j2 = j === 2 ? 1 : 2;
    const len2 = 1 - RR[i * 3 + j] * RR[i * 3 + j]; if (len2 < 1e-6) continue;   // parallel edges: the face axes have it
    const len = Math.sqrt(len2), ra = PC[6 + i1] * RA[i2 * 3 + j] + PC[6 + i2] * RA[i1 * 3 + j], rb = PC[9 + j1] * RA[i * 3 + j2] + PC[9 + j2] * RA[i * 3 + j1];
    const o = (ra + rb - Math.abs(TA[i2] * RR[i1 * 3 + j] - TA[i1] * RR[i2 * 3 + j])) / len; if (o <= 0) return false;
    if (o * EDGE_BIAS + PAIR_SLOP >= face) continue;
    const ax = MA[i * 3], ay = MA[i * 3 + 1], az = MA[i * 3 + 2], bx = MB[j * 3], by = MB[j * 3 + 1], bz = MB[j * 3 + 2];
    satTake(o, (ay * bz - az * by) / len, (az * bx - ax * bz) / len, (ax * by - ay * bx) / len, 6 + i * 3 + j);
  }
  return true;
}
const PG = new Float64Array(24), PH2 = new Float64Array(24);   // the incident face while it is clipped: up to 8 points, x y z
let pgN = 0;
/** Sutherland-Hodgman: keeps the part of the polygon in PG where (tx, ty, tz) . p <= lim, writing it back into PG. */
function clipPlane(tx: number, ty: number, tz: number, lim: number): void {
  let n = 0;
  for (let i = 0; i < pgN; i++) {
    const j = i + 1 === pgN ? 0 : i + 1, ax = PG[i * 3], ay = PG[i * 3 + 1], az = PG[i * 3 + 2], bx = PG[j * 3], by = PG[j * 3 + 1], bz = PG[j * 3 + 2];
    const da = ax * tx + ay * ty + az * tz - lim, db = bx * tx + by * ty + bz * tz - lim;
    if (da <= 0 && n < 8) { PH2[n * 3] = ax; PH2[n * 3 + 1] = ay; PH2[n * 3 + 2] = az; n++; }
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) if (n < 8) { const t = da / (da - db); PH2[n * 3] = ax + (bx - ax) * t; PH2[n * 3 + 1] = ay + (by - ay) * t; PH2[n * 3 + 2] = az + (bz - az) * t; n++; }
  }
  for (let i = 0; i < n * 3; i++) PG[i] = PH2[i];
  pgN = n;
}
/**
 * Contact points of a pair whose axis of least overlap is a FACE normal: the face of the other box that looks most
 * nearly back at that face (the incident face) is clipped to the sides of the reference face, and every clipped point
 * that is behind the reference face (or within PAIR_SLOP of it) is a contact, put halfway between the two faces. This is the whole patch where
 * the boxes meet: a taxi's nose against a motorcycle's flank pushes over the flank's full height, not only at the two
 * nose corners that happen to be inside it (which roll the motorcycle over instead of moving it).
 */
function faceContacts(): void {
  const code = SAT[4], ra = code < 3, fi = ra ? code : code - 3, MR = ra ? MA : MB, MI = ra ? MB : MA, cr = ra ? 0 : 3, ci = ra ? 3 : 0, hr = ra ? 6 : 9, hi = ra ? 9 : 6;
  const k = ra ? -1 : 1, Nx = SAT[1] * k, Ny = SAT[2] * k, Nz = SAT[3] * k;   // the reference face's outward normal: towards the other box
  let best = 0, bd = -1;   // incident face: the other box's axis most nearly along N, on the side that faces back
  for (let j = 0; j < 3; j++) { const dd = Math.abs(MI[j * 3] * Nx + MI[j * 3 + 1] * Ny + MI[j * 3 + 2] * Nz); if (dd > bd) { bd = dd; best = j; } }
  const sg = MI[best * 3] * Nx + MI[best * 3 + 1] * Ny + MI[best * 3 + 2] * Nz > 0 ? -1 : 1, u = best === 0 ? 1 : 0, v = best === 2 ? 1 : 2;
  const fx = PC[ci] + MI[best * 3] * PC[hi + best] * sg, fy = PC[ci + 1] + MI[best * 3 + 1] * PC[hi + best] * sg, fz = PC[ci + 2] + MI[best * 3 + 2] * PC[hi + best] * sg;
  const ux = MI[u * 3] * PC[hi + u], uy = MI[u * 3 + 1] * PC[hi + u], uz = MI[u * 3 + 2] * PC[hi + u], vx = MI[v * 3] * PC[hi + v], vy = MI[v * 3 + 1] * PC[hi + v], vz = MI[v * 3 + 2] * PC[hi + v];
  for (let q = 0; q < 4; q++) { const su = q === 0 || q === 3 ? -1 : 1, sv = q < 2 ? -1 : 1; PG[q * 3] = fx + ux * su + vx * sv; PG[q * 3 + 1] = fy + uy * su + vy * sv; PG[q * 3 + 2] = fz + uz * su + vz * sv; }
  pgN = 4;
  for (let t = 0; t < 3 && pgN > 0; t++) {
    if (t === fi) continue;
    const tx = MR[t * 3], ty = MR[t * 3 + 1], tz = MR[t * 3 + 2], c = PC[cr] * tx + PC[cr + 1] * ty + PC[cr + 2] * tz, h = PC[hr + t];
    clipPlane(tx, ty, tz, c + h); clipPlane(-tx, -ty, -tz, h - c);
  }
  const face = PC[cr] * Nx + PC[cr + 1] * Ny + PC[cr + 2] * Nz + PC[hr + fi];
  qN = 0;
  for (let q = 0; q < pgN; q++) {
    const px = PG[q * 3], py = PG[q * 3 + 1], pz = PG[q * 3 + 2], dep = face - (px * Nx + py * Ny + pz * Nz); if (dep <= -PAIR_SLOP) continue;
    QX[qN] = px + Nx * dep * 0.5; QY[qN] = py + Ny * dep * 0.5; QZ[qN] = pz + Nz * dep * 0.5; qN++;
  }
}
/**
 * The one contact of a pair that meets edge across edge (or, as a fallback, on a face axis whose clipping left no
 * point): on the axis of least overlap, at the middle of the overlap along it. For an edge pair the point is the
 * middle of the closest points of the two edges that meet (each box's edge nearest the other); for a face axis, the
 * midpoint of the two centres moved onto the middle of the overlap.
 */
function satContact(): void {
  const nx = SAT[1], ny = SAT[2], nz = SAT[3], code = SAT[4];
  let px: number, py: number, pz: number;
  if (code >= 6) {
    const i = Math.floor((code - 6) / 3), j = code - 6 - i * 3;
    let ax = PC[0], ay = PC[1], az = PC[2], bx = PC[3], by = PC[4], bz = PC[5];
    for (let k = 0; k < 3; k++) {   // a's edge: on the side of a that faces b (along -n); b's: on the side facing a (along +n)
      if (k !== i) { const s = MA[k * 3] * nx + MA[k * 3 + 1] * ny + MA[k * 3 + 2] * nz > 0 ? -PC[6 + k] : PC[6 + k]; ax += MA[k * 3] * s; ay += MA[k * 3 + 1] * s; az += MA[k * 3 + 2] * s; }
      if (k !== j) { const s = MB[k * 3] * nx + MB[k * 3 + 1] * ny + MB[k * 3 + 2] * nz > 0 ? PC[9 + k] : -PC[9 + k]; bx += MB[k * 3] * s; by += MB[k * 3 + 1] * s; bz += MB[k * 3 + 2] * s; }
    }
    const ux = MA[i * 3], uy = MA[i * 3 + 1], uz = MA[i * 3 + 2], vx = MB[j * 3], vy = MB[j * 3 + 1], vz = MB[j * 3 + 2], r = RR[i * 3 + j];
    const dx = bx - ax, dy = by - ay, dz = bz - az, du = dx * ux + dy * uy + dz * uz, dv = dx * vx + dy * vy + dz * vz, den = 1 - r * r;
    let sa = (du - r * dv) / den, sb = (r * du - dv) / den; const ha = PC[6 + i], hb = PC[9 + j];
    sa = sa < -ha ? -ha : sa > ha ? ha : sa; sb = sb < -hb ? -hb : sb > hb ? hb : sb;
    px = (ax + ux * sa + bx + vx * sb) / 2; py = (ay + uy * sa + by + vy * sb) / 2; pz = (az + uz * sa + bz + vz * sb) / 2;
  } else {
    const mx = (PC[0] + PC[3]) / 2, my = (PC[1] + PC[4]) / 2, mz = (PC[2] + PC[5]) / 2;
    const pa = PC[0] * nx + PC[1] * ny + PC[2] * nz, pb = PC[3] * nx + PC[4] * ny + PC[5] * nz;   // a lies on the +n side: its low end meets b's high end
    let ra = 0, rb = 0; for (let k = 0; k < 3; k++) { ra += PC[6 + k] * Math.abs(MA[k * 3] * nx + MA[k * 3 + 1] * ny + MA[k * 3 + 2] * nz); rb += PC[9 + k] * Math.abs(MB[k * 3] * nx + MB[k * 3 + 1] * ny + MB[k * 3 + 2] * nz); }
    const k = (pa - ra + pb + rb) / 2 - (mx * nx + my * ny + mz * nz);
    px = mx + nx * k; py = my + ny * k; pz = mz + nz * k;
  }
  QX[0] = px; QY[0] = py; QZ[0] = pz; qN = 1;
}
const PAIR_BISECT = 5;   // halvings of the slice in which a fast pair met: the contact is found within 1/32 of a slice
const PAIR_SLOP = 1e-3;  // m: a clipped point this close in front of the reference face still touches it. The meeting is found within a few mm, where two flat faces are
                         // touching all over and rounding alone decides which corners are "behind": one corner alone would take the whole impulse and spin the body
const PAIR_ROUNDS = 3;   // narrow phase and impulses per call: the meeting itself, then up to two more at the end of the tick while the boxes still overlap
/** Puts the pair's box centres `back` seconds before the end of the tick (along their velocities) into PC and runs the separating-axis test there. */
function pairAt(cax: number, cay: number, caz: number, cbx: number, cby: number, cbz: number, a: Body, b: Body, back: number): boolean {
  PC[0] = cax - a.vx * back; PC[1] = cay - a.vy * back; PC[2] = caz - a.vz * back; PC[3] = cbx - b.vx * back; PC[4] = cby - b.vy * back; PC[5] = cbz - b.vz * back;
  return boxSat();
}
/**
 * Server only: collision of two moving bodies (vehicle against vehicle), the one place where both masses count. Box a
 * (half extents, centre `cy` above its centre of mass, as collideBodyWorld) against box b.
 * Narrow phase: a separating-axis test on the 15 axes (3 + 3 faces, 9 edge pairs) decides whether they overlap at all.
 * If they do, every contact shares ONE normal, the axis of least overlap (each corner with its own entry face, as
 * first written, gave a corner deep inside a normal across the other box, and the pair kept closing through it; and
 * edge across edge, with no corner inside, was no contact at all). On a face axis the points are the clipped patch of
 * faceContacts (at most 8); on an edge pair, the one point of satContact.
 * Fast pairs: one call covers the whole tick, and at 50 m/s closing two boxes move 1.7 m between looks, more than a
 * motorcycle is wide. So when the closing distance in one tick, |va - vb| x DT, exceeds the thinnest half extent of
 * the two boxes, the tick is cut into that many slices (at most CONFIG.physics.pairSplit): both boxes are put back
 * along their velocities to each slice's end in turn, and in the first slice where they overlap the moment they met
 * is found by bisection (unless they already overlapped at the start of the tick: a resting or pushing pair). They are
 * resolved there and carried forward to the end of the tick with their new velocities. Orientation is not rewound.
 * Rounds: if the boxes still overlap at the end of the tick after that (an impulse on one corner of a light body goes
 * mostly into spin, and the heavy one drives on into it), the narrow phase and the resolution below run again there,
 * at most PAIR_ROUNDS times in all. The hit reported is the largest closing speed of any round, measured before its impulses.
 * Resolution: for each contact, in order, CONFIG.physics.contactPasses times: when the two points close along the
 * normal, an equal and opposite impulse j = -(1 + restitution) vn / (1/ma + 1/mb + angular terms), then Coulomb
 * friction against the sliding that is left, capped at friction x j (plain sequential impulses, nothing accumulated:
 * each one on its own cannot add energy and the pair's momentum is untouched by construction). Then both are moved
 * apart along the normal by CONFIG.physics.correction x the overlap on it, split by inverse mass (the light one moves more).
 * Returns the largest closing speed (0 = they do not touch, or touch without closing: two vehicles parked against
 * each other do not keep waking each other); `outA` / `outB` receive it as a hit of kind 'vehicle' (the caller fills hitId: this function does not know
 * ids). A 1500 kg taxi shoves a 220 kg motorcycle aside and barely slows; momentum is conserved and kinetic energy
 * never grows. Flush faces are pushed apart by the patch as a whole, so a side hit does not roll a motorcycle over
 * (its lean controller holds it): the CALLER throws a motorcycle's rider when the returned closing speed exceeds
 * CONFIG.vehicles.moto.throwHitSpeed (chassis.ts motoThrownByHit).
 */
export function resolveBodyPair(a: Body, da: BodyDef, ahx: number, ahy: number, ahz: number, acy: number, b: Body, db: BodyDef, bhx: number, bhy: number, bhz: number, bcy: number, restitution: number, friction: number, outA?: StepOut, outB?: StepOut): number {
  bodyAxes(a, MA); bodyAxes(b, MB);
  PC[6] = ahx; PC[7] = ahy; PC[8] = ahz; PC[9] = bhx; PC[10] = bhy; PC[11] = bhz;
  const ra = Math.sqrt(ahx * ahx + ahy * ahy + ahz * ahz), rb = Math.sqrt(bhx * bhx + bhy * bhy + bhz * bhz);
  const P = CONFIG.physics, dt = 1 / CONFIG.tickRate, rvx = a.vx - b.vx, rvy = a.vy - b.vy, rvz = a.vz - b.vz, travel = Math.sqrt(rvx * rvx + rvy * rvy + rvz * rvz) * dt;
  const thin = Math.min(ahx, ahy, ahz, bhx, bhy, bhz), n = travel > thin ? Math.min(P.pairSplit, Math.ceil(travel / thin)) : 1;
  // broad phase over the whole tick: the two bounding spheres against the relative motion
  let cax = a.px + MA[3] * acy, cay = a.py + MA[4] * acy, caz = a.pz + MA[5] * acy, cbx = b.px + MB[3] * bcy, cby = b.py + MB[4] * bcy, cbz = b.pz + MB[5] * bcy;
  { const dx = cbx - cax, dy = cby - cay, dz = cbz - caz, reach = ra + rb + travel; if (dx * dx + dy * dy + dz * dz > reach * reach) return 0; }
  let back = 0, k = 1;
  for (; k <= n; k++) { back = (dt * (n - k)) / n; if (pairAt(cax, cay, caz, cbx, cby, cbz, a, b, back)) break; }
  if (k > n) return 0;
  // the first slice that overlaps: if the boxes were apart at its start, find when they met (bisection), so the axis of least overlap is the face or
  // edge that met first, not a side the pair has slid deep along; already overlapping at the start of the tick (resting, pushing), resolve as they are
  let lo = back + dt / n;
  if (k > 1 || !pairAt(cax, cay, caz, cbx, cby, cbz, a, b, lo)) {
    for (let it = 0; it < PAIR_BISECT; it++) { const mid = (lo + back) / 2; if (pairAt(cax, cay, caz, cbx, cby, cbz, a, b, mid)) back = mid; else lo = mid; }
    pairAt(cax, cay, caz, cbx, cby, cbz, a, b, back);
  } else { back = lo; pairAt(cax, cay, caz, cbx, cby, cbz, a, b, back); }
  let hit = 0;
  for (let round = 0; round < PAIR_ROUNDS; round++) {
    if (round > 0) { // the end of the tick: the first round's impulse may have gone mostly into spin (one corner of a light body), and the pair still closes there
      cax = a.px + MA[3] * acy; cay = a.py + MA[4] * acy; caz = a.pz + MA[5] * acy; cbx = b.px + MB[3] * bcy; cby = b.py + MB[4] * bcy; cbz = b.pz + MB[5] * bcy;
      back = 0; if (!pairAt(cax, cay, caz, cbx, cby, cbz, a, b, 0)) break;
    }
    if (back > 0) { a.px -= a.vx * back; a.py -= a.vy * back; a.pz -= a.vz * back; b.px -= b.vx * back; b.py -= b.vy * back; b.pz -= b.vz * back; }
    qN = 0; if (SAT[4] < 6) faceContacts();
    if (qN === 0) satContact();
    const h = pairImpulses(a, da, b, db, restitution, friction, round === 0 ? outA : undefined, round === 0 ? outB : undefined); if (h > hit) hit = h;
    if (back > 0) { a.px += a.vx * back; a.py += a.vy * back; a.pz += a.vz * back; b.px += b.vx * back; b.py += b.vy * back; b.pz += b.vz * back; }
  }
  if (outA && hit > outA.hitSpeed) { outA.hitSpeed = hit; outA.hitKind = 'vehicle'; }
  if (outB && hit > outB.hitSpeed) { outB.hitSpeed = hit; outB.hitKind = 'vehicle'; }
  return hit;
}
/** The impulses and the push-apart of one round of resolveBodyPair, at the poses the bodies have, on the points QX / QY / QZ with the normal in SAT. Returns the largest closing speed before any impulse; writes the hit point of `outA` / `outB` when given. */
function pairImpulses(a: Body, da: BodyDef, b: Body, db: BodyDef, restitution: number, friction: number, outA?: StepOut, outB?: StepOut): number {
  const P = CONFIG.physics, nx = SAT[1], ny = SAT[2], nz = SAT[3]; let hit = 0;
  const v0 = PV0; v0[0] = a.vx; v0[1] = a.vy; v0[2] = a.vz; v0[3] = a.wx; v0[4] = a.wy; v0[5] = a.wz; v0[6] = b.vx; v0[7] = b.vy; v0[8] = b.vz; v0[9] = b.wx; v0[10] = b.wy; v0[11] = b.wz;
  const ke0 = kineticEnergy(a, da) + kineticEnergy(b, db);
  for (let i = 0; i < qN; i++) { // the closing speed is read before any impulse: one point's impulse spins the body and would make the next one look faster
    const rax = QX[i] - a.px, ray = QY[i] - a.py, raz = QZ[i] - a.pz, rbx = QX[i] - b.px, rby = QY[i] - b.py, rbz = QZ[i] - b.pz;
    const vn = ((a.vx + a.wy * raz - a.wz * ray) - (b.vx + b.wy * rbz - b.wz * rby)) * nx + ((a.vy + a.wz * rax - a.wx * raz) - (b.vy + b.wz * rbx - b.wx * rbz)) * ny + ((a.vz + a.wx * ray - a.wy * rax) - (b.vz + b.wx * rby - b.wy * rbx)) * nz;
    if (-vn > hit) { hit = -vn; if (outA) { outA.hx = QX[i]; outA.hy = QY[i]; outA.hz = QZ[i]; } if (outB) { outB.hx = QX[i]; outB.hy = QY[i]; outB.hz = QZ[i]; } }
    KN[i] = invMassAt(MA, da, rax, ray, raz, nx, ny, nz) + invMassAt(MB, db, rbx, rby, rbz, nx, ny, nz); JN[i] = 0; JTX[i] = 0; JTY[i] = 0; JTZ[i] = 0;
    BIAS[i] = vn < -P.restSpeed ? -restitution * vn : 0;
  }
  for (let pass = 0; pass < P.contactPasses; pass++) for (let i = 0; i < qN; i++) {
    const rax = QX[i] - a.px, ray = QY[i] - a.py, raz = QZ[i] - a.pz, rbx = QX[i] - b.px, rby = QY[i] - b.py, rbz = QZ[i] - b.pz;
    let ux = (a.vx + a.wy * raz - a.wz * ray) - (b.vx + b.wy * rbz - b.wz * rby), uy = (a.vy + a.wz * rax - a.wx * raz) - (b.vy + b.wz * rbx - b.wx * rbz), uz = (a.vz + a.wx * ray - a.wy * rax) - (b.vz + b.wx * rby - b.wy * rbx);
    const vn = ux * nx + uy * ny + uz * nz, j0 = JN[i]; let j = j0 + (BIAS[i] - vn) / KN[i]; if (j < 0) j = 0;
    JN[i] = j; const dj = j - j0;
    if (dj !== 0) { applyImpulse(a, da, nx * dj, ny * dj, nz * dj, rax, ray, raz); applyImpulse(b, db, -nx * dj, -ny * dj, -nz * dj, rbx, rby, rbz); }
    if (friction <= 0) continue;
    ux = (a.vx + a.wy * raz - a.wz * ray) - (b.vx + b.wy * rbz - b.wz * rby); uy = (a.vy + a.wz * rax - a.wx * raz) - (b.vy + b.wz * rbx - b.wx * rbz); uz = (a.vz + a.wx * ray - a.wy * rax) - (b.vz + b.wx * rby - b.wy * rbx);
    const un = ux * nx + uy * ny + uz * nz; ux -= un * nx; uy -= un * ny; uz -= un * nz;
    const ut = Math.sqrt(ux * ux + uy * uy + uz * uz);
    let fx = JTX[i], fy = JTY[i], fz = JTZ[i];
    if (ut > EPS) { const sx = ux / ut, sy = uy / ut, sz = uz / ut, kt = -ut / (invMassAt(MA, da, rax, ray, raz, sx, sy, sz) + invMassAt(MB, db, rbx, rby, rbz, sx, sy, sz)); fx += sx * kt; fy += sy * kt; fz += sz * kt; }
    const fl = Math.sqrt(fx * fx + fy * fy + fz * fz), cap = friction * j;
    if (fl > cap) { const k = fl > EPS ? cap / fl : 0; fx *= k; fy *= k; fz *= k; }
    const ex = fx - JTX[i], ey = fy - JTY[i], ez = fz - JTZ[i]; JTX[i] = fx; JTY[i] = fy; JTZ[i] = fz;
    if (ex !== 0 || ey !== 0 || ez !== 0) { applyImpulse(a, da, ex, ey, ez, rax, ray, raz); applyImpulse(b, db, -ex, -ey, -ez, rbx, rby, rbz); }
  }
  const ke1 = kineticEnergy(a, da) + kineticEnergy(b, db);
  if (ke1 > ke0) { // as resolveContacts: every velocity change scaled back by one factor (equal and opposite impulses stay so: momentum is kept)
    const s1 = PV1; s1[0] = a.vx; s1[1] = a.vy; s1[2] = a.vz; s1[3] = a.wx; s1[4] = a.wy; s1[5] = a.wz; s1[6] = b.vx; s1[7] = b.vy; s1[8] = b.vz; s1[9] = b.wx; s1[10] = b.wy; s1[11] = b.wz;
    setPairVel(a, b, PZERO, PV0, PV1, 1); const kd = kineticEnergy(a, da) + kineticEnergy(b, db), s = kd > 0 ? Math.max(0, (kd - (ke1 - ke0)) / kd) : 0;   // the energy of the change alone
    setPairVel(a, b, PV0, PV0, PV1, s);
  }
  const kc = (SAT[0] * P.correction) / (1 / da.mass + 1 / db.mass), ka = kc / da.mass, kb = kc / db.mass;
  a.px += nx * ka; a.py += ny * ka; a.pz += nz * ka; b.px -= nx * kb; b.py -= ny * kb; b.pz -= nz * kb;
  return hit;
}
const PV0 = new Float64Array(12), PV1 = new Float64Array(12), PZERO = new Float64Array(12);   // the pair's velocities (a: v, w; b: v, w) before and after the impulses
/** Velocities of the pair = base + s x (after - before), in the PV0 layout. */
function setPairVel(a: Body, b: Body, base: Float64Array, before: Float64Array, after: Float64Array, s: number): void {
  const V = PV2; for (let i = 0; i < 12; i++) V[i] = base[i] + s * (after[i] - before[i]);
  a.vx = V[0]; a.vy = V[1]; a.vz = V[2]; a.wx = V[3]; a.wy = V[4]; a.wz = V[5]; b.vx = V[6]; b.vy = V[7]; b.vz = V[8]; b.wx = V[9]; b.wy = V[10]; b.wz = V[11];
}
const PV2 = new Float64Array(12);

/**
 * Anti-tunnelling guard, called after each sub-step: if the segment from the previous centre (x0, y0, z0) to the
 * current one crosses INTO a standing building (through a wall below the roof line, or down through the roof), puts
 * the centre back `radius` short of the crossing (never behind where it started) and removes the velocity component
 * into the surface. Returns true if it had to. With maxLinVel 90 m/s and 120 Hz sub-steps a body moves at most 0.75 m
 * per sub-step and collideBodyWorld stops it at the wall, so this is the backstop for what the sample points miss.
 * It tests the outlines itself instead of calling World.raycast, which allocates its result on every call.
 */
export function sweepGuard(b: Body, x0: number, y0: number, z0: number, radius: number, env: PhysEnv): boolean {
  SWEEP[0] = x0; SWEEP[1] = y0; SWEEP[2] = z0; SWEEP[3] = radius; return sweepGuardF(b, env);
}
/** What sweepGuardF reads: the previous centre x y z, then the radius. */
export const SWEEP = new Float64Array(4);
/** sweepGuard with its four numbers in SWEEP: a step function calls this so that no double is boxed on the way in (see integrateBodyF in body.ts). */
export function sweepGuardF(b: Body, env: PhysEnv): boolean {
  const x0 = SWEEP[0], y0 = SWEEP[1], z0 = SWEEP[2], radius = SWEEP[3];
  const world = env.world, dx = b.px - x0, dy = b.py - y0, dz = b.pz - z0, len2 = dx * dx + dy * dy + dz * dz;
  if (len2 === 0) return false;
  const lx0 = Math.min(x0, b.px), lx1 = Math.max(x0, b.px), lz0 = Math.min(z0, b.pz), lz1 = Math.max(z0, b.pz), ylo = Math.min(y0, b.py);
  const bs = nearby(world, lx0, lz0, lx1, lz1).b;
  let tb = 2, nx = 0, ny = 0, nz = 0;
  for (let k = 0; k < bs.length; k++) {
    const bd = world.buildings[bs[k]];
    if (lx1 < bd.minX || lx0 > bd.maxX || lz1 < bd.minZ || lz0 > bd.maxZ || ylo >= bd.h || env.destroyed.has(bd.id)) continue;
    const p = bd.pts, n = bd.n, sign = bd.sign;
    for (let e = 0; e < n; e++) {
      const ax = p[e * 2], az = p[e * 2 + 1], j = e + 1 === n ? 0 : e + 1, ex = p[j * 2] - ax, ez = p[j * 2 + 1] - az;
      const den = dx * ez - dz * ex; if (den * sign >= 0) continue;
      const t = ((ax - x0) * ez - (az - z0) * ex) / den; if (t < 0 || t > 1 || t >= tb) continue;
      const s = ((ax - x0) * dz - (az - z0) * dx) / den; if (s < 0 || s > 1 || y0 + dy * t > bd.h) continue;
      const len = Math.sqrt(ex * ex + ez * ez); if (len < EPS) continue;
      tb = t; nx = (ez * sign) / len; ny = 0; nz = (-ex * sign) / len;
    }
    if (y0 >= bd.h && b.py < bd.h) { const t = (y0 - bd.h) / (y0 - b.py); if (t < tb && world.pointInBuilding(bd, x0 + dx * t, z0 + dz * t)) { tb = t; nx = 0; ny = 1; nz = 0; } }
  }
  if (tb > 1) return false;
  const len = Math.sqrt(len2), k = Math.max(0, tb * len - radius) / len;
  b.px = x0 + dx * k; b.py = y0 + dy * k; b.pz = z0 + dz * k;
  const vn = b.vx * nx + b.vy * ny + b.vz * nz; if (vn < 0) { b.vx -= vn * nx; b.vy -= vn * ny; b.vz -= vn * nz; }
  return true;
}

// ---- clearance (deploying, placing, leaving a seat) -----------------------------------------------------------------
let bcX = 0, bcZ = 0, bfx = 0, bfz = 0, brx = 0, brz = 0, bhl = 0, bhw = 0;   // the box under test in plan: centre, unit heading, unit right, half length, half width
const RX4 = new Float64Array(4), RZ4 = new Float64Array(4);
/** Does the plan segment touch the rectangle grown by `pad`? Clipped in the rectangle's own frame. */
function segHitsRect(ax: number, az: number, bx: number, bz: number, pad: number): boolean {
  const a0 = (ax - bcX) * bfx + (az - bcZ) * bfz, a1 = (ax - bcX) * brx + (az - bcZ) * brz, d0 = (bx - ax) * bfx + (bz - az) * bfz, d1 = (bx - ax) * brx + (bz - az) * brz;
  let t0 = 0, t1 = 1; const h0 = bhl + pad, h1 = bhw + pad;
  if (Math.abs(d0) < EPS) { if (Math.abs(a0) >= h0) return false; } else { let u = (-h0 - a0) / d0, v = (h0 - a0) / d0; if (u > v) { const s = u; u = v; v = s; } if (u > t0) t0 = u; if (v < t1) t1 = v; if (t0 >= t1) return false; }
  if (Math.abs(d1) < EPS) { if (Math.abs(a1) >= h1) return false; } else { let u = (-h1 - a1) / d1, v = (h1 - a1) / d1; if (u > v) { const s = u; u = v; v = s; } if (u > t0) t0 = u; if (v < t1) t1 = v; if (t0 >= t1) return false; }
  return true;
}
/** Plan overlap with an upright oriented rectangle (a parked car, a piece of furniture): separating axes of both. */
function rectHitsBox(o: Box): boolean {
  const dx = o.x - bcX, dz = o.z - bcZ, c = bfx * o.ux + bfz * o.uz, s = brx * o.ux + brz * o.uz;   // o's long axis in our frame: (c along the heading, s along the right)
  const ac = Math.abs(c), as = Math.abs(s);
  if (Math.abs(dx * bfx + dz * bfz) >= bhl + o.hu * ac + o.hv * as) return false;
  if (Math.abs(dx * brx + dz * brz) >= bhw + o.hu * as + o.hv * ac) return false;
  if (Math.abs(dx * o.ux + dz * o.uz) >= o.hu + bhl * ac + bhw * as) return false;
  return Math.abs(-dx * o.uz + dz * o.ux) < o.hv + bhl * as + bhw * ac;
}
function circleHitsRect(x: number, z: number, r: number): boolean {
  const a = Math.abs((x - bcX) * bfx + (z - bcZ) * bfz) - bhl, c = Math.abs((x - bcX) * brx + (z - bcZ) * brz) - bhw;
  if (a >= r || c >= r) return false;
  return a <= 0 || c <= 0 || a * a + c * c < r * r;
}
function rectHitsFootprint(world: World, bd: Building): boolean {
  if (bcX + bhl + bhw < bd.minX || bcX - bhl - bhw > bd.maxX || bcZ + bhl + bhw < bd.minZ || bcZ - bhl - bhw > bd.maxZ) return false;
  for (let i = 0; i < 4; i++) if (world.pointInBuilding(bd, RX4[i], RZ4[i])) return true;
  const p = bd.pts, n = bd.n;
  for (let e = 0; e < n; e++) { const j = e + 1 === n ? 0 : e + 1; if (segHitsRect(p[e * 2], p[e * 2 + 1], p[j * 2], p[j * 2 + 1], 0)) return true; }
  return false;
}
const SR = new Float64Array(9), SA = new Float64Array(9);
/** Our upright box (centre height yc, half height hh) against an oriented box: the 15 separating axes. */
function uprightHitsObb(yc: number, hh: number, o: ObstacleBox): boolean {
  quatAxes(o.qx, o.qy, o.qz, o.qw, MB);
  const dx = o.x - bcX, dy = o.y - yc, dz = o.z - bcZ, a0 = bhw, a1 = hh, a2 = bhl;            // our axes: right (brx, 0, brz), up, back (-bfx, 0, -bfz)
  const t0 = dx * brx + dz * brz, t1 = dy, t2 = -dx * bfx - dz * bfz;
  for (let j = 0; j < 3; j++) { const ox = MB[j * 3], oy = MB[j * 3 + 1], oz = MB[j * 3 + 2]; SR[j] = brx * ox + brz * oz; SR[3 + j] = oy; SR[6 + j] = -bfx * ox - bfz * oz; }
  for (let i = 0; i < 9; i++) SA[i] = Math.abs(SR[i]) + 1e-9;
  const b0 = o.hx, b1 = o.hy, b2 = o.hz;
  if (Math.abs(t0) > a0 + b0 * SA[0] + b1 * SA[1] + b2 * SA[2]) return false;
  if (Math.abs(t1) > a1 + b0 * SA[3] + b1 * SA[4] + b2 * SA[5]) return false;
  if (Math.abs(t2) > a2 + b0 * SA[6] + b1 * SA[7] + b2 * SA[8]) return false;
  if (Math.abs(t0 * SR[0] + t1 * SR[3] + t2 * SR[6]) > a0 * SA[0] + a1 * SA[3] + a2 * SA[6] + b0) return false;
  if (Math.abs(t0 * SR[1] + t1 * SR[4] + t2 * SR[7]) > a0 * SA[1] + a1 * SA[4] + a2 * SA[7] + b1) return false;
  if (Math.abs(t0 * SR[2] + t1 * SR[5] + t2 * SR[8]) > a0 * SA[2] + a1 * SA[5] + a2 * SA[8] + b2) return false;
  if (Math.abs(t2 * SR[3] - t1 * SR[6]) > a1 * SA[6] + a2 * SA[3] + b1 * SA[2] + b2 * SA[1]) return false;
  if (Math.abs(t2 * SR[4] - t1 * SR[7]) > a1 * SA[7] + a2 * SA[4] + b0 * SA[2] + b2 * SA[0]) return false;
  if (Math.abs(t2 * SR[5] - t1 * SR[8]) > a1 * SA[8] + a2 * SA[5] + b0 * SA[1] + b1 * SA[0]) return false;
  if (Math.abs(t0 * SR[6] - t2 * SR[0]) > a0 * SA[6] + a2 * SA[0] + b1 * SA[5] + b2 * SA[4]) return false;
  if (Math.abs(t0 * SR[7] - t2 * SR[1]) > a0 * SA[7] + a2 * SA[1] + b0 * SA[5] + b2 * SA[3]) return false;
  if (Math.abs(t0 * SR[8] - t2 * SR[2]) > a0 * SA[8] + a2 * SA[2] + b0 * SA[4] + b1 * SA[3]) return false;
  if (Math.abs(t1 * SR[0] - t0 * SR[3]) > a0 * SA[3] + a1 * SA[0] + b1 * SA[8] + b2 * SA[7]) return false;
  if (Math.abs(t1 * SR[1] - t0 * SR[4]) > a0 * SA[4] + a1 * SA[1] + b0 * SA[8] + b2 * SA[6]) return false;
  return !(Math.abs(t1 * SR[2] - t0 * SR[5]) > a0 * SA[5] + a1 * SA[2] + b0 * SA[7] + b1 * SA[6]);
}
const clearNear: Nearby = { b: [], c: [], t: [] };
/** Makes (x, z, yaw, hl, hw) the plan rectangle under test and returns what the world holds around it. */
function planRect(x: number, z: number, yaw: number, hl: number, hw: number, world: World): Nearby {
  const sn = dsin(yaw), cs = dcos(yaw), reach = hl + hw;
  bcX = x; bcZ = z; bfx = -sn; bfz = -cs; brx = cs; brz = -sn; bhl = hl; bhw = hw;
  for (let i = 0; i < 4; i++) { const a = i & 1 ? hl : -hl, c = i & 2 ? hw : -hw; RX4[i] = x + bfx * a + brx * c; RZ4[i] = z + bfz * a + brz * c; }
  return world.gather(x - reach, z - reach, x + reach, z + reach, clearNear);
}
/** True if any part of the plan rectangle (centre x, z; heading yaw; half length hl, half width hw) lies inside a standing building's footprint: what deployPose calls 'indoors'. */
export function boxInBuilding(x: number, z: number, yaw: number, hl: number, hw: number, env: PhysEnv): boolean {
  const world = env.world, nb = planRect(x, z, yaw, hl, hw, world);
  for (let k = 0; k < nb.b.length; k++) { const bd = world.buildings[nb.b[k]]; if (!env.destroyed.has(bd.id) && rectHitsFootprint(world, bd)) return true; }
  return false;
}
/**
 * True if an upright box (centre x, z; heading yaw; half length hl along the heading, half width hw; from y0 to y1) is
 * free of everything and lies inside the world. Used before a vehicle is deployed, a crate is placed, or a rider
 * leaves a seat. Tested: parked cars, trees, env.others (oriented boxes), env.actors (cylinders), and buildings:
 *  - `indoor` false (vehicles): no part of the box may be inside ANY standing building footprint (in plan, whatever
 *    the heights: nothing is deployed onto a roof);
 *  - `indoor` true (crates, a character stepping out, items): inside an ENTERABLE building (one with doorEdges) the
 *    box may stand on the floor as long as it clears the interior's walls and partitions (interior.wall thick), its
 *    furniture boxes and the ceiling (y1 <= interior.ceiling); solid buildings still block.
 * Touching is not overlapping. Writes nothing. A false result does not say why: deployPose maps the cause to DENY
 * 'blocked' / 'occupied' by calling this twice (once with empty `others` / `actors`).
 */
export function boxClear(x: number, z: number, yaw: number, hl: number, hw: number, y0: number, y1: number, env: PhysEnv, indoor = false): boolean {
  const world = env.world, nb = planRect(x, z, yaw, hl, hw, world), I = CONFIG.interior;
  for (let i = 0; i < 4; i++) if (RX4[i] * RX4[i] + RZ4[i] * RZ4[i] > world.radius * world.radius) return false;
  for (let k = 0; k < nb.b.length; k++) {
    const bd = world.buildings[nb.b[k]]; if (env.destroyed.has(bd.id) || !rectHitsFootprint(world, bd)) continue;
    if (!indoor || !bd.doorEdges || y1 > I.ceiling) return false;
    const it = world.getInterior(bd);
    for (const w of it.walls) if (segHitsRect(w.ax, w.az, w.bx, w.bz, I.wall / 2)) return false;
    for (const f of it.boxes) if (y1 > f.clear && y0 < f.h && rectHitsBox(f)) return false;
  }
  for (let k = 0; k < nb.c.length; k++) { const c = world.cars[nb.c[k]]; if (y1 > c.clear && y0 < c.h && rectHitsBox(c)) return false; }
  for (let k = 0; k < nb.t.length; k++) { const t = world.trees[nb.t[k]]; if (y0 < t.h * TRUNK_H && circleHitsRect(t.x, t.z, TRUNK_R)) return false; }
  const yc = (y0 + y1) / 2, hh = (y1 - y0) / 2;
  for (const o of env.others) if (uprightHitsObb(yc, hh, o)) return false;
  for (const a of env.actors) if (y1 > a.y && y0 < a.y + a.h && circleHitsRect(a.x, a.z, a.r)) return false;
  return true;
}
