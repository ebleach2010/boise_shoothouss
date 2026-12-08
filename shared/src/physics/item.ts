/**
 * Small physical items: dropped weapons, thrown knives and cans, cash, packs, crates (Build 5). Nothing here is called
 * by the running game until CONFIG.features.items. Items are simulated by the SERVER only (clients interpolate ItSnap
 * and take the final pose from the `itr` event), so this never has to agree with a second machine: it still follows
 * the determinism rules so that tests and kill replays are repeatable.
 *
 * Grenades, rockets (`pr`) and static pickups (`pk` / `pkr`) are NOT items: they keep their v1 code paths untouched.
 * CRATES are items on the wire (ItemInit in MatchInit.items, `crate` when opened) but STATIC: placed once by the loot
 * system with boxClear(..., indoor = true), born at rest, never stepped, never evicted and not counted against
 * CONFIG.items.maxWorld. Only things players throw, drop or have knocked from their hands are dynamic.
 *
 * An item is a sphere of radius r with a heading. stepItem, one call = one tick:
 *  1. at rest: nothing happens (the caller does not even call it; see ItemBody.rest).
 *  2. n = min(items.maxSubsteps, ceil(|v| * DT / r)) sub-steps. The sub-steps are for accuracy only: tunnelling is
 *     prevented by the sweep below, whatever the speed, because the centre only ever moves along segments that were
 *     tested clear.
 *  3. per sub-step: gravity and v *= 1 - drag * h (the move is the chord of the exact parabola), then the move is
 *     SWEPT from the old centre to the new one against everything at once; the earliest contact wins:
 *       targets (ascending id; skipping `skipId` while the item is younger than items.pickupDelayTicks): upright
 *         cylinders (r, from y to y + h) hit on the side, top or bottom at a closing speed of at least
 *         items.hitMinSpeed -> ItemHit.target, and the item stops moving for this tick (it rebounds from there next tick)
 *       the world, the solids World.raycast knows: the ground and MapData.surf features (World.surfaceHeight), solid
 *         buildings (walls and roof), ENTERABLE buildings (doorEdges) as their outer walls with door openings and a
 *         lintel above World's door height, partitions, furniture boxes and the ceiling at interior.ceiling (and the
 *         roof above); parked cars, tree trunks, env.others (oriented boxes) and the world edge. An item thrown in a bar
 *         bounces off the bar's walls and tables, flies out through an open door, and is never pushed "out of the
 *         footprint". Destroyed buildings (env.destroyed) are not solid. env.actors is not read: characters are targets.
 *     Every solid is grown by r, so the centre stops one radius short of the surface. A centre that starts closer than
 *     r (a step up onto a kerb next to a wall, a target that moved) may not get any closer. Where the segment meets
 *     the grown surface outside its extent (sliding past a door jamb or off a roof edge) the REAL surface is tested
 *     too: the centre never crosses it. Walls are two-sided zero-thickness segments, like World.raycast's.
 *     Response: v' = v - (1 + bounce) (v . n) n with the tangential part x (1 - friction), when the closing speed is at
 *     least items.bounceMin; slower contacts do not bounce and slide with Coulomb friction (`friction` as the
 *     coefficient), which is what lets an item come to rest on a ramp or skid to a stop. The rest of the sub-step's
 *     motion continues from the contact (at most items.maxBounces contacts per sub-step) and may no longer push into
 *     the surfaces touched in it: it slides along one, or down the crease of two (an item wedged between two walls
 *     falls). The velocity at a contact is interpolated along the leg, so a bounce never gains energy.
 *     An item with `stick` stops dead at its first solid contact: rest = true, pitch = the angle between its velocity
 *     and the surface. The world edge is the exception: it is an invisible wall of no height, so a knife bounces off
 *     it like any item and falls (stuck in it, a giant's knife would hang in the sky out of everyone's reach for good).
 *     Kerbs and ramps have no side walls (world.ts): a centre that ends below surface + r is lifted onto it.
 *  4. heading: yaw follows the planar velocity while it flies (forward = (-sin yaw, -cos yaw), as sim.ts);
 *     `spin` (rad per tick) decays by friction per bounce and stops at rest.
 *  5. rest: touching a surface whose normal has an up component of at least items.supportNy and slower than
 *     items.restSpeed for items.restTicks ticks -> rest = true, velocity zeroed, ItemHit.rested.
 * The server wakes a resting item (rest = false, restT = 0) when the building it lies in or on is destroyed
 * (onDestroy): its next stepItem lets it fall.
 * RELEASE POINT (every throw, drop and disarm): the server never creates an item straight at the hand, which can be
 * beyond a wall or a partition the thrower is pressed against. It calls launchItem with the point on the thrower's
 * body axis at hand height (movement keeps the centre clear of every wall) and the hand point: the item starts where a
 * sweep between the two stops, the same sweep stepItem uses. Then throwVelocity, and stepItem from the next tick.
 * OUT OF REACH: an item can come to rest where nobody can pick it up: on a roof or a tall box (characters have no
 * vertical movement), and a knife or a weapon never despawns. When CONFIG.items.maxWorld is reached, the server evicts
 * such an item first: one resting with its bottom (y - r) higher above World.groundBelow than
 * reachFor('item', h) of the tallest living player (interact.ts), before items.evict's own order.
 * INVARIANTS (shared/test/item.test.ts): never below World.groundBelow - 1 mm; never inside a SOLID (non-enterable)
 * building, a wall, a partition or a furniture box; no sub-step segment crosses a wall; an item dropped indoors stays
 * indoors until something carries it through a door; always comes to rest (kinetic + potential energy strictly
 * decreases across a bounce); finite for any finite input.
 * No allocation per call: module-level scratch only (single thread, not re-entrant). World.gather may allocate when
 * it refills its lists, so the candidates of a padded rectangle are kept until a sweep leaves it (as contact.ts).
 * What remains is V8's: short-lived boxed numbers around calls it does not inline (tools/physics/item.ts --alloc).
 */
import { CONFIG, sizeScale, charMass, playerSpeed, type ItemTuning } from '../config';
import type { World, Nearby, Building, Box } from '../world';
import { ITEM_KINDS } from '../protocol';
import type { PhysEnv } from './contact';
import type { StrikeResult } from './strike';
import { dsin, dcos, datan2 } from './dmath';

export interface ItemBody {
  x: number; y: number; z: number;      // centre, m
  vx: number; vy: number; vz: number;   // m/s
  yaw: number; pitch: number;           // rad; pitch is only meaningful for a stuck knife
  spin: number;                         // visual tumble, rad per tick
  rest: boolean;                        // at rest: not stepped, not in snapshots
  restT: number;                        // ticks spent slower than items.restSpeed on a surface
  age: number;                          // ticks since it was thrown or dropped
}
/** ItemTuning after size scaling (a giant's knife is a girder). */
export interface ItemDef { r: number; mass: number; bounce: number; friction: number; drag: number; stick: boolean }
/** An upright cylinder the item can hit: a character's current hitbox (hitboxRadius / hitboxHeight in sim.ts) standing at base height y (0 on the ground, the seat height for a rider). */
export interface ItemTarget { id: number; x: number; y: number; z: number; r: number; h: number }
/** What happened during one stepItem call. Reset by the callee. */
export interface ItemHit {
  target: number;                       // id of the character hit, -1 = none
  speed: number;                        // impact speed, m/s (relative to the ground): of the character hit, else of the hardest solid contact
  vx: number; vy: number; vz: number;   // the item's velocity at that impact, m/s: closing speed on a character = (v - its velocity) . -n
  x: number; y: number; z: number;      // impact point (on the surface: the centre minus r along the normal)
  nx: number; ny: number; nz: number;   // unit normal at the impact, from what was hit towards the item (horizontal on a character's side)
  solid: boolean;                       // touched the world this tick (sound; a stuck knife)
  rested: boolean;                      // came to rest this tick: the server sends `itr`
}
export const newItemBody = (): ItemBody => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, spin: 0, rest: false, restT: 0, age: 0 });
export const newItemHit = (): ItemHit => ({ target: -1, speed: 0, vx: 0, vy: 0, vz: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, solid: false, rested: false });

/** Numbers in a packed ItemBody: x y z vx vy vz yaw pitch spin rest(0 / 1) restT age. Exact: unpack(pack(b)) steps identically. */
export const ITEM_N = 12;
export function packItem(b: ItemBody, out: number[], at = 0): number {
  out[at] = b.x; out[at + 1] = b.y; out[at + 2] = b.z; out[at + 3] = b.vx; out[at + 4] = b.vy; out[at + 5] = b.vz;
  out[at + 6] = b.yaw; out[at + 7] = b.pitch; out[at + 8] = b.spin; out[at + 9] = b.rest ? 1 : 0; out[at + 10] = b.restT; out[at + 11] = b.age; return at + ITEM_N;
}
export function unpackItem(b: ItemBody, a: readonly number[], at = 0): number {
  b.x = a[at]; b.y = a[at + 1]; b.z = a[at + 2]; b.vx = a[at + 3]; b.vy = a[at + 4]; b.vz = a[at + 5];
  b.yaw = a[at + 6]; b.pitch = a[at + 7]; b.spin = a[at + 8]; b.rest = a[at + 9] !== 0; b.restT = a[at + 10]; b.age = a[at + 11]; return at + ITEM_N;
}

const NO_TARGETS: readonly ItemTarget[] = [];
/**
 * Places a new item for a throw, a drop or a disarm (RELEASE POINT above): from (x, y, z), on the thrower's body axis
 * at hand height, towards the hand (hx, hy, hz), stopping BACK short of the first solid the sweep meets (walls,
 * partitions, furniture, cars, env.others, the ground; not characters). Writes b.x / y / z and makes it a fresh item
 * (rest false, restT 0, age 0); velocity, yaw and spin are the caller's (throwVelocity). Same scratch as stepItem.
 */
export function launchItem(b: ItemBody, d: ItemDef, env: PhysEnv, x: number, y: number, z: number, hx: number, hy: number, hz: number): ItemBody {
  W = env.world; ENV = env; Q.RAD = d.r;
  Q.PX = x; Q.PY = y; Q.PZ = z; Q.DX = hx - x; Q.DY = hy - y; Q.DZ = hz - z; Q.VX = 0; Q.VY = 0; Q.VZ = 0;
  sweep(NO_TARGETS, -1);
  const dl = Math.sqrt(Q.DX * Q.DX + Q.DY * Q.DY + Q.DZ * Q.DZ), s = HK === NONE ? 1 : dl > 0 ? Math.max(0, Q.HS - BACK / dl) : 0;
  b.x = x + Q.DX * s; b.y = y + Q.DY * s; b.z = z + Q.DZ * s; b.rest = false; b.restT = 0; b.age = 0;
  return b;
}

/** Size-scaled definition: radius x scale, mass x scale^3 when the tuning says `sizeScaled`, otherwise unchanged. Exact arithmetic. */
export function itemDef(t: ItemTuning, scale: number, out: ItemDef): ItemDef {
  const s = t.sizeScaled ? scale : 1;
  out.r = t.r * s; out.mass = t.mass * s * s * s; out.bounce = t.bounce; out.friction = t.friction; out.drag = t.drag; out.stick = t.stick;
  return out;
}

/**
 * The polyline the centre followed during the last stepItem call: ITEM_PATH.n points (x, y, z) in ITEM_PATH.p, the
 * start first. For tests and tools (the tunnelling test checks every segment against every wall); the server ignores it.
 */
export const ITEM_PATH = { n: 0, p: new Float64Array(3 * (2 + CONFIG.items.maxSubsteps * (CONFIG.items.maxBounces + 2))) };

// ---- scratch ------------------------------------------------------------------------------------------------------
const DT = 1 / CONFIG.tickRate;
const TRUNK_R = 0.3, TRUNK_H = 0.6;      // a tree is solid as a trunk of radius 0.3 m up to 0.6 of its height: World.raycast uses the same two numbers
const BACK = 1e-6;                       // m the centre stops short of a contact, so the next sweep starts outside it
const LOW = -1e9;                        // m: "no lower end" of a wall
const NONE = 0, SOLID = 1, TARGET = 2, EDGE = 3;   // EDGE: the world boundary, solid but nothing sticks in it
const KNIFE = ITEM_KINDS.indexOf('knife');

let W: World; let ENV: PhysEnv;
let HK = NONE, HID = -1, NC = 0;   // earliest contact's kind and id; surfaces touched in this sub-step (0..2)
/**
 * Fractional scratch lives in one object, not in module-level `let`s: V8 boxes every fractional number stored in a
 * module variable (a new heap number per store), while an object field of double representation is updated in place.
 */
const Q = {
  PX: 0.5, PY: 0.5, PZ: 0.5, DX: 0.5, DY: 0.5, DZ: 0.5, RAD: 0.5,   // the segment being swept: start, displacement; the item's radius
  VX: 0.5, VY: 0.5, VZ: 0.5,                                        // the item's velocity during the sweep (closing speed on characters)
  HS: 2.5, HNX: 0.5, HNY: 0.5, HNZ: 0.5,                            // earliest contact: segment parameter 0..1, normal (also the normal respond / report / touched use)
  HARD: 0.5, LOST: 0.5, SH: 0.5,                                    // closing speed of the hardest contact this tick; speed constrain() removed; surfAt's height
  SGX: 0.5, SGZ: 0.5,                                               // slope of the surface feature surfAt found (dy/dx, dy/dz)
  CX: 0.5, CY: 0.5, CZ: 0.5,                                        // the vector constrain() works on
  N1X: 0.5, N1Y: 0.5, N1Z: 0.5, N2X: 0.5, N2Y: 0.5, N2Z: 0.5,       // the last two surfaces touched in this sub-step
};
// Shapes are handed to the narrow phase through these arrays rather than as fractional arguments, which V8 boxes
// (a heap number each) whenever it does not inline the call.
const AX = new Float64Array(15);   // box: axes as three rows of world vectors (0-8), centre (9-11), half extents (12-14)
const WL = new Float64Array(6);    // wall: ax, az, bx, bz, lowest y, highest y
const CY = new Float64Array(5);    // upright cylinder: cx, cz, radius, bottom y, top y
const near: Nearby = { b: [], c: [], t: [] };
let nearWorld: World | null = null; const NR = new Float64Array(4);

function nearby(x0: number, z0: number, x1: number, z1: number): Nearby {
  if (W !== nearWorld || x0 < NR[0] || z0 < NR[1] || x1 > NR[2] || z1 > NR[3]) {
    const pad = CONFIG.items.gatherPad; nearWorld = W; NR[0] = x0 - pad; NR[1] = z0 - pad; NR[2] = x1 + pad; NR[3] = z1 + pad;
    W.gather(NR[0], NR[1], NR[2], NR[3], near);
  }
  return near;
}
function take(s: number, nx: number, ny: number, nz: number, kind: number, id: number) { Q.HS = s; Q.HNX = nx; Q.HNY = ny; Q.HNZ = nz; HK = kind; HID = id; }
/**
 * Segment parameter at which the centre comes within c of a surface, or 2. d0 / d1 = signed distance of the two ends
 * from the REAL surface along its normal (positive = the free side). Callers try c = grow(d0) first: the surface grown
 * by r, or from inside that skin the distance the centre already has (it may not get any closer). Where that point
 * misses the surface's extent (a door jamb, a roof edge, a box corner) they try c = 0, the real surface, which the
 * centre must never cross wherever the segment meets it.
 */
function cross(d0: number, d1: number, c: number): number { return d0 < c || d1 >= c ? 2 : (d0 - c) / (d0 - d1); }
const grow = (d0: number) => (d0 < Q.RAD ? d0 : Q.RAD);
/** Height Q.SH of the ground and MapData.surf features at (x, z), as World.surfaceHeight (same arithmetic), with the slope of the winning feature in Q.SGX / Q.SGZ. */
function surfAt(x: number, z: number) {
  let top = 0; Q.SGX = 0; Q.SGZ = 0; const S = W.surf;
  for (let i = 0; i < S.length; i++) {
    const f = S[i]; const dx = x - f.x, dz = z - f.z; const lu = dx * f.ux + dz * f.uz, lv = -dx * f.uz + dz * f.ux;
    if (lu < -f.hu || lu > f.hu || lv < -f.hv || lv > f.hv) continue;
    const k = lv / f.hv; const y = f.kind === 1 ? f.h * (1 - k * k) : f.kind === 2 ? (f.h * (lu + f.hu)) / (2 * f.hu) : f.h;
    if (y > top) {
      top = y;
      if (f.kind === 1) { const g = (-2 * f.h * k) / f.hv; Q.SGX = -g * f.uz; Q.SGZ = g * f.ux; }   // bump: d/dlv, and lv = -dx uz + dz ux
      else if (f.kind === 2) { const g = f.h / (2 * f.hu); Q.SGX = g * f.ux; Q.SGZ = g * f.uz; }   // ramp: d/dlu
      else { Q.SGX = 0; Q.SGZ = 0; }
    }
  }
  Q.SH = top;
}

// ---- narrow phase: each function lowers Q.HS when it finds an earlier contact ---------------------------------------
/** Vertical wall WL from (ax, az) to (bx, bz), solid from yLo to yHi; two-sided unless `outward` (then only from the side its normal (tz, -tx) x outward points to). */
function wallHit(outward: number, id: number) {
  const ax = WL[0], az = WL[1], bx = WL[2], bz = WL[3], yLo = WL[4], yHi = WL[5];
  const ex = bx - ax, ez = bz - az; const len = Math.sqrt(ex * ex + ez * ez); if (len < 1e-9) return;
  const tx = ex / len, tz = ez / len; let nx = tz, nz = -tx; if (outward < 0) { nx = -nx; nz = -nz; }
  let d0 = (Q.PX - ax) * nx + (Q.PZ - az) * nz, dd = Q.DX * nx + Q.DZ * nz;
  if (outward === 0 && (d0 < 0 || (d0 === 0 && dd > 0))) { nx = -nx; nz = -nz; d0 = -d0; dd = -dd; }
  if (d0 < 0) return;
  for (let c = grow(d0); ; c = 0) {
    const s = cross(d0, d0 + dd, c); if (s >= Q.HS) return;
    const u = (Q.PX + Q.DX * s - ax) * tx + (Q.PZ + Q.DZ * s - az) * tz, y = Q.PY + Q.DY * s;
    if (u >= -Q.RAD && u <= len + Q.RAD && y <= yHi + Q.RAD && y >= yLo - Q.RAD) { take(s, nx, 0, nz, SOLID, id); return; }
    if (c === 0) return;
  }
}
/** Horizontal face of a building over its footprint: its roof (up = 1) or the ceiling of its interior (up = -1). */
function capHit(b: Building, up: number) {
  const y0 = up > 0 ? b.h : CONFIG.interior.ceiling; const d0 = (Q.PY - y0) * up; if (d0 < 0) return;
  for (let c = grow(d0); ; c = 0) {
    const s = cross(d0, d0 + Q.DY * up, c); if (s >= Q.HS) return;
    if (W.pointInBuilding(b, Q.PX + Q.DX * s, Q.PZ + Q.DZ * s)) { take(s, 0, up, 0, SOLID, b.id); return; }
    if (c === 0) return;
  }
}
/** Box AX: axes (rows), centre (cx, cy, cz), half extents (e0, e1, e2). A centre inside the real box may leave it. */
function boxHit(id: number) {
  const cx = AX[9], cy = AX[10], cz = AX[11], e0 = AX[12], e1 = AX[13], e2 = AX[14];
  const rx = Q.PX - cx, ry = Q.PY - cy, rz = Q.PZ - cz;
  const p0 = rx * AX[0] + ry * AX[1] + rz * AX[2], p1 = rx * AX[3] + ry * AX[4] + rz * AX[5], p2 = rx * AX[6] + ry * AX[7] + rz * AX[8];
  const q0 = Q.DX * AX[0] + Q.DY * AX[1] + Q.DZ * AX[2], q1 = Q.DX * AX[3] + Q.DY * AX[4] + Q.DZ * AX[5], q2 = Q.DX * AX[6] + Q.DY * AX[7] + Q.DZ * AX[8];
  for (let f = 0; f < 6; f++) {
    const ax = f >> 1, sg = f & 1 ? -1 : 1;
    const p = ax === 0 ? p0 : ax === 1 ? p1 : p2, q = ax === 0 ? q0 : ax === 1 ? q1 : q2, e = ax === 0 ? e0 : ax === 1 ? e1 : e2;
    const d0 = sg * p - e; if (d0 < 0) continue;
    for (let c = grow(d0); ; c = 0) {
      const s = cross(d0, sg * (p + q) - e, c); if (s >= Q.HS) break;
      if ((ax === 0 || Math.abs(p0 + q0 * s) <= e0 + Q.RAD) && (ax === 1 || Math.abs(p1 + q1 * s) <= e1 + Q.RAD) && (ax === 2 || Math.abs(p2 + q2 * s) <= e2 + Q.RAD)) {
        take(s, sg * AX[ax * 3], sg * AX[ax * 3 + 1], sg * AX[ax * 3 + 2], SOLID, id); break;
      }
      if (c === 0) break;
    }
  }
}
/** A World Box (furniture, parked car): long axis (ux, uz), from y = clear to h. */
function worldBoxHit(o: Box, id: number) {
  AX[0] = o.ux; AX[1] = 0; AX[2] = o.uz; AX[3] = 0; AX[4] = 1; AX[5] = 0; AX[6] = -o.uz; AX[7] = 0; AX[8] = o.ux;
  AX[9] = o.x; AX[10] = (o.clear + o.h) * 0.5; AX[11] = o.z; AX[12] = o.hu; AX[13] = (o.h - o.clear) * 0.5; AX[14] = o.hv; boxHit(id);
}
/** Upright cylinder CY at (cx, cz), radius R, from y0 to y1: side and both caps. A character counts only when hit at items.hitMinSpeed or faster. */
function cylHit(kind: number, id: number) {
  const cx = CY[0], cz = CY[1], R = CY[2], y0 = CY[3], y1 = CY[4], minV = kind === TARGET ? CONFIG.items.hitMinSpeed : -Infinity;
  const ox = Q.PX - cx, oz = Q.PZ - cz; const d0 = Math.sqrt(ox * ox + oz * oz) - R;
  const a = Q.DX * Q.DX + Q.DZ * Q.DZ, bq = ox * Q.DX + oz * Q.DZ;
  if (d0 >= 0 && a > 1e-18 && bq < 0) for (let c = grow(d0); ; c = 0) {   // side: |(o + D s)| = R + c, the first root
    const rr = R + c; const disc = bq * bq - a * (ox * ox + oz * oz - rr * rr); if (disc < 0) break;
    let s = (-bq - Math.sqrt(disc)) / a; if (s < 0) s = 0; if (s > 1 || s >= Q.HS) break;
    const y = Q.PY + Q.DY * s;
    if (y >= y0 - Q.RAD && y <= y1 + Q.RAD) {
      const hx = ox + Q.DX * s, hz = oz + Q.DZ * s; const hl = Math.sqrt(hx * hx + hz * hz);
      if (hl > 1e-12 && -(Q.VX * hx + Q.VZ * hz) / hl >= minV) take(s, hx / hl, 0, hz / hl, kind, id);
      break;
    }
    if (c === 0) break;
  }
  for (let up = 1; up >= -1; up -= 2) {   // top, and the bottom of a cylinder that does not stand on the ground (a rider)
    if (up < 0 && !(y0 > 0)) break;
    const e0 = (Q.PY - (up > 0 ? y1 : y0)) * up; if (e0 < 0) continue;
    for (let c = grow(e0); ; c = 0) {
      const s = cross(e0, e0 + Q.DY * up, c); if (s >= Q.HS) break;
      const hx = ox + Q.DX * s, hz = oz + Q.DZ * s;
      if (hx * hx + hz * hz <= (R + Q.RAD) * (R + Q.RAD)) { if (-Q.VY * up >= minV) take(s, 0, up, 0, kind, id); break; }
      if (c === 0) break;
    }
  }
}
function solidBuilding(b: Building) {
  const p = b.pts, n = b.n;
  for (let e = 0; e < n; e++) { const j = e + 1 < n ? e + 1 : 0; WL[0] = p[e * 2]; WL[1] = p[e * 2 + 1]; WL[2] = p[j * 2]; WL[3] = p[j * 2 + 1]; WL[4] = LOW; WL[5] = b.h; wallHit(b.sign, b.id); }
  capHit(b, 1);
}
function hollowBuilding(b: Building) {
  // the kept rooms directly: World.getInterior allocates its closures' context on every call, even when it only returns them
  const I = CONFIG.interior; const it = b.interior ?? W.getInterior(b); const walls = it.walls, nOuter = walls.length - it.partitions.length;
  for (let i = 0; i < walls.length; i++) { const w = walls[i]; WL[0] = w.ax; WL[1] = w.az; WL[2] = w.bx; WL[3] = w.bz; WL[4] = LOW; WL[5] = i < nOuter ? b.h : I.ceiling; wallHit(0, b.id); }
  const p = b.pts, n = b.n;
  for (let i = 0; i < it.doors.length; i++) {   // the wall above a door opening
    const d = it.doors[i]; const e = d.edge, j = e + 1 < n ? e + 1 : 0;
    const ax = p[e * 2], az = p[e * 2 + 1], ex = p[j * 2] - ax, ez = p[j * 2 + 1] - az; const l = Math.sqrt(ex * ex + ez * ez); if (l < 1e-9) continue;
    WL[0] = ax + (ex * d.t0) / l; WL[1] = az + (ez * d.t0) / l; WL[2] = ax + (ex * d.t1) / l; WL[3] = az + (ez * d.t1) / l; WL[4] = I.doorHeight; WL[5] = b.h; wallHit(0, b.id);
  }
  capHit(b, -1); capHit(b, 1);
  for (let i = 0; i < it.boxes.length; i++) worldBoxHit(it.boxes[i], b.id);
}
/** Earliest contact of the segment (Q.PX..DZ) with targets and the world: Q.HS (2 = none), HN*, HK, HID. */
function sweep(targets: readonly ItemTarget[], skipId: number) {
  Q.HS = 2; HK = NONE; HID = -1;
  for (let i = 0; i < targets.length; i++) { const t = targets[i]; if (t.id === skipId) continue; CY[0] = t.x; CY[1] = t.z; CY[2] = t.r; CY[3] = t.y; CY[4] = t.y + t.h; cylHit(TARGET, t.id); }
  // ground and surface features, as a plane at their height under the end point (a step up is lifted after the move)
  surfAt(Q.PX + Q.DX, Q.PZ + Q.DZ); const fE = Q.SH, gx = Q.SGX, gz = Q.SGZ;
  const g0 = Q.PY - fE; const s0 = g0 < 0 ? 2 : cross(g0, Q.PY + Q.DY - fE, grow(g0));
  if (s0 < Q.HS) { const l = Math.sqrt(gx * gx + 1 + gz * gz); take(s0, -gx / l, 1 / l, -gz / l, SOLID, -1); }
  // world edge: the distance to the rim, taken as linear along the segment (sub-steps are short against the map radius)
  const ex = Q.PX + Q.DX, ez = Q.PZ + Q.DZ; const e0 = W.radius - Math.sqrt(Q.PX * Q.PX + Q.PZ * Q.PZ); const s1 = e0 < 0 ? 2 : cross(e0, W.radius - Math.sqrt(ex * ex + ez * ez), grow(e0));
  if (s1 < Q.HS) { const hx = Q.PX + Q.DX * s1, hz = Q.PZ + Q.DZ * s1; const l = Math.sqrt(hx * hx + hz * hz) || 1; take(s1, -hx / l, 0, -hz / l, EDGE, -1); }
  const x0 = (Q.DX < 0 ? Q.PX + Q.DX : Q.PX) - Q.RAD, x1 = (Q.DX < 0 ? Q.PX : Q.PX + Q.DX) + Q.RAD, z0 = (Q.DZ < 0 ? Q.PZ + Q.DZ : Q.PZ) - Q.RAD, z1 = (Q.DZ < 0 ? Q.PZ : Q.PZ + Q.DZ) + Q.RAD;
  const y0 = (Q.DY < 0 ? Q.PY + Q.DY : Q.PY) - Q.RAD;
  const nb = nearby(x0, z0, x1, z1);
  for (let i = 0; i < nb.b.length; i++) {
    const id = nb.b[i]; if (ENV.destroyed.has(id)) continue; const b = W.buildings[id];
    if (x1 < b.minX || x0 > b.maxX || z1 < b.minZ || z0 > b.maxZ || y0 > b.h) continue;
    if (b.doorEdges) hollowBuilding(b); else solidBuilding(b);
  }
  for (let i = 0; i < nb.c.length; i++) worldBoxHit(W.cars[nb.c[i]], nb.c[i]);
  for (let i = 0; i < nb.t.length; i++) { const t = W.trees[nb.t[i]]; CY[0] = t.x; CY[1] = t.z; CY[2] = TRUNK_R; CY[3] = 0; CY[4] = t.h * TRUNK_H; cylHit(SOLID, nb.t[i]); }
  const O = ENV.others;
  for (let i = 0; i < O.length; i++) {
    const o = O[i]; const qx = o.qx, qy = o.qy, qz = o.qz, qw = o.qw;   // rows: the box's right, up and back axes (contact.ts quatAxes)
    AX[0] = 1 - 2 * (qy * qy + qz * qz); AX[1] = 2 * (qx * qy + qz * qw); AX[2] = 2 * (qx * qz - qy * qw);
    AX[3] = 2 * (qx * qy - qz * qw); AX[4] = 1 - 2 * (qx * qx + qz * qz); AX[5] = 2 * (qy * qz + qx * qw);
    AX[6] = 2 * (qx * qz + qy * qw); AX[7] = 2 * (qy * qz - qx * qw); AX[8] = 1 - 2 * (qx * qx + qy * qy);
    AX[9] = o.x; AX[10] = o.y; AX[11] = o.z; AX[12] = o.hx; AX[13] = o.hy; AX[14] = o.hz; boxHit(o.id);
  }
}

/** Adds the contact normal Q.HN* to the surfaces touched in this sub-step. */
function touched() {
  const nx = Q.HNX, ny = Q.HNY, nz = Q.HNZ;
  if (NC > 0 && nx * Q.N1X + ny * Q.N1Y + nz * Q.N1Z > 0.999) { Q.N1X = nx; Q.N1Y = ny; Q.N1Z = nz; return; }
  if (NC === 2) { Q.N1X = Q.N2X; Q.N1Y = Q.N2Y; Q.N1Z = Q.N2Z; }
  if (NC === 0) { Q.N1X = nx; Q.N1Y = ny; Q.N1Z = nz; NC = 1; } else { Q.N2X = nx; Q.N2Y = ny; Q.N2Z = nz; NC = 2; }
}
/** Removes from (Q.CX, Q.CY, Q.CZ) what points into the touched surfaces; two at once leave only their crease. Q.LOST = the speed removed. */
function constrain() {
  let lost = 0; Q.LOST = 0;
  if (NC === 0) return;
  const a = Q.CX * Q.N1X + Q.CY * Q.N1Y + Q.CZ * Q.N1Z; if (a < 0) { Q.CX -= a * Q.N1X; Q.CY -= a * Q.N1Y; Q.CZ -= a * Q.N1Z; lost -= a; }
  Q.LOST = lost; if (NC === 1) return;
  const q = Q.CX * Q.N2X + Q.CY * Q.N2Y + Q.CZ * Q.N2Z; if (!(q < 0)) return;
  Q.CX -= q * Q.N2X; Q.CY -= q * Q.N2Y; Q.CZ -= q * Q.N2Z; Q.LOST = lost - q;
  if (Q.CX * Q.N1X + Q.CY * Q.N1Y + Q.CZ * Q.N1Z >= -1e-12) return;
  const ex = Q.N1Y * Q.N2Z - Q.N1Z * Q.N2Y, ey = Q.N1Z * Q.N2X - Q.N1X * Q.N2Z, ez = Q.N1X * Q.N2Y - Q.N1Y * Q.N2X; const el = Math.sqrt(ex * ex + ey * ey + ez * ez);
  const k = el > 1e-9 ? (Q.CX * ex + Q.CY * ey + Q.CZ * ez) / (el * el) : 0; Q.CX = ex * k; Q.CY = ey * k; Q.CZ = ez * k;
}
function mark(b: ItemBody) { const i = ITEM_PATH.n * 3; if (i + 2 < ITEM_PATH.p.length) { ITEM_PATH.p[i] = b.x; ITEM_PATH.p[i + 1] = b.y; ITEM_PATH.p[i + 2] = b.z; ITEM_PATH.n++; } }
/** Contact response against the normal Q.HN* when the velocity points into it: bounce, or slide with Coulomb friction. */
function respond(b: ItemBody, d: ItemDef) {
  const nx = Q.HNX, ny = Q.HNY, nz = Q.HNZ; const vn = b.vx * nx + b.vy * ny + b.vz * nz; if (!(vn < 0)) return;
  const tx = b.vx - vn * nx, ty = b.vy - vn * ny, tz = b.vz - vn * nz;
  if (-vn >= CONFIG.items.bounceMin) {
    const k = 1 - d.friction; b.vx = tx * k - d.bounce * vn * nx; b.vy = ty * k - d.bounce * vn * ny; b.vz = tz * k - d.bounce * vn * nz; b.spin *= k;
  } else {
    const tl = Math.sqrt(tx * tx + ty * ty + tz * tz); const k = tl > 0 ? Math.max(0, tl + d.friction * vn) / tl : 0;
    b.vx = tx * k; b.vy = ty * k; b.vz = tz * k;
  }
}
/** Records a world contact (normal Q.HN*) in `out` when it is the hardest of the tick so far (Q.HARD). */
function report(b: ItemBody, out: ItemHit) {
  const nx = Q.HNX, ny = Q.HNY, nz = Q.HNZ; const vn = b.vx * nx + b.vy * ny + b.vz * nz;
  out.solid = true; if (-vn <= Q.HARD) return; Q.HARD = -vn;
  out.speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz); out.vx = b.vx; out.vy = b.vy; out.vz = b.vz;
  out.x = b.x - nx * Q.RAD; out.y = b.y - ny * Q.RAD; out.z = b.z - nz * Q.RAD; out.nx = nx; out.ny = ny; out.nz = nz;
}

/** Advances one tick. See the algorithm at the top of this file. `targets` must be in ascending id order. */
export function stepItem(b: ItemBody, d: ItemDef, env: PhysEnv, targets: readonly ItemTarget[], skipId: number, out: ItemHit): void {
  out.target = -1; out.speed = 0; out.vx = 0; out.vy = 0; out.vz = 0; out.x = 0; out.y = 0; out.z = 0; out.nx = 0; out.ny = 0; out.nz = 0;
  out.solid = false; out.rested = false; ITEM_PATH.n = 0;
  if (b.rest) return;
  const I = CONFIG.items, g = CONFIG.physics.gravity;
  W = env.world; ENV = env; Q.RAD = d.r;
  const skip = b.age < I.pickupDelayTicks ? skipId : -1e9;
  const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  let n = Math.ceil((sp * DT) / d.r); n = n < 1 ? 1 : n > I.maxSubsteps ? I.maxSubsteps : n;
  const h = DT / n;
  let support = false, stuck = false; Q.HARD = -1;
  mark(b);
  for (let k = 0; k < n && !stuck && out.target < 0; k++) {
    // one leg = the rest of the sub-step from b.v (the velocity now) to V*: the end velocity if nothing is hit
    let tau = h; NC = 0;   // time left in the sub-step; no surface touched in it yet
    for (let c = 0; ; c++) {
      // after a contact, neither the velocity nor gravity may push into the surfaces touched in this sub-step again:
      // the item slides along them, or down the crease between two (without this, an item lying in its skin would meet
      // the floor at s = 0 on every leg and never move, and one wedged between two walls would never fall)
      Q.CX = b.vx; Q.CY = b.vy; Q.CZ = b.vz; constrain(); const ux = Q.CX, uy = Q.CY, uz = Q.CZ;
      const damp = 1 - d.drag * tau; Q.CX = ux * damp; Q.CY = (uy - g * tau) * damp; Q.CZ = uz * damp;
      constrain(); const lost = Q.LOST, cl = Math.sqrt(Q.CX * Q.CX + Q.CY * Q.CY + Q.CZ * Q.CZ);
      const fk = cl > 0 ? Math.max(0, cl - d.friction * lost) / cl : 0;   // the surfaces take that push: Coulomb friction on what is left
      const wx = Q.CX * fk, wy = Q.CY * fk, wz = Q.CZ * fk;
      Q.DX = (ux + wx) * 0.5 * tau; Q.DY = (uy + wy) * 0.5 * tau; Q.DZ = (uz + wz) * 0.5 * tau;
      Q.PX = b.x; Q.PY = b.y; Q.PZ = b.z; Q.VX = (ux + wx) * 0.5; Q.VY = (uy + wy) * 0.5; Q.VZ = (uz + wz) * 0.5;
      sweep(targets, skip);
      if (HK === NONE) { b.x += Q.DX; b.y += Q.DY; b.z += Q.DZ; b.vx = wx; b.vy = wy; b.vz = wz; mark(b); break; }
      const dl = Math.sqrt(Q.DX * Q.DX + Q.DY * Q.DY + Q.DZ * Q.DZ); const s = dl > 0 ? Math.max(0, Q.HS - BACK / dl) : 0;
      b.x += Q.DX * s; b.y += Q.DY * s; b.z += Q.DZ * s; mark(b);
      // the velocity at the contact, and the time left: the chord is close to uniform in time over one short leg
      b.vx = ux + (wx - ux) * Q.HS; b.vy = uy + (wy - uy) * Q.HS; b.vz = uz + (wz - uz) * Q.HS; tau *= 1 - Q.HS;
      const nx = Q.HNX, ny = Q.HNY, nz = Q.HNZ; const vn = b.vx * nx + b.vy * ny + b.vz * nz;
      if (HK === TARGET) {   // stop there: the server applies the hit, the item rebounds from here next tick
        out.target = HID; out.speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz); out.vx = b.vx; out.vy = b.vy; out.vz = b.vz;
        out.x = b.x - nx * Q.RAD; out.y = b.y - ny * Q.RAD; out.z = b.z - nz * Q.RAD; out.nx = nx; out.ny = ny; out.nz = nz;
        if (d.stick) { b.vx = 0; b.vy = 0; b.vz = 0; } else respond(b, d);
        break;
      }
      report(b, out);
      if (ny >= I.supportNy) support = true;
      if (d.stick && HK !== EDGE) {   // a knife stays where it struck, at the angle it came in; off the invisible world edge it falls like anything else
        const tl = Math.sqrt(Math.max(0, b.vx * b.vx + b.vy * b.vy + b.vz * b.vz - vn * vn));
        b.pitch = datan2(-vn, tl); b.vx = 0; b.vy = 0; b.vz = 0; b.spin = 0; stuck = true; break;
      }
      respond(b, d); touched();
      if (c + 1 >= I.maxBounces || !(tau > 0)) break;
    }
    if (stuck) break;
    // kerbs and ramps have no side walls: a centre that ended below the surface is lifted onto it
    surfAt(b.x, b.z);
    if (b.y < Q.SH + Q.RAD) {
      b.y = Q.SH + Q.RAD; mark(b);
      const l = Math.sqrt(Q.SGX * Q.SGX + 1 + Q.SGZ * Q.SGZ); Q.HNX = -Q.SGX / l; Q.HNY = 1 / l; Q.HNZ = -Q.SGZ / l;
      if (b.vx * Q.HNX + b.vy * Q.HNY + b.vz * Q.HNZ < 0) { report(b, out); respond(b, d); }
      if (Q.HNY >= I.supportNy) support = true;
    }
  }
  b.age++;
  if (stuck) { b.rest = true; b.restT = 0; out.rested = true; return; }
  if (!support && b.vx * b.vx + b.vz * b.vz > 1e-6) b.yaw = datan2(-b.vx, -b.vz);
  if (support && b.vx * b.vx + b.vy * b.vy + b.vz * b.vz < I.restSpeed * I.restSpeed) {
    if (++b.restT >= I.restTicks) { b.rest = true; b.vx = 0; b.vy = 0; b.vz = 0; b.spin = 0; out.rested = true; }
  } else b.restT = 0;
}

/**
 * Initial velocity of a throw from a character of height h looking along (yaw, pitch): speed = `speed` x
 * sqrt(sizeScale(h)) along the look direction (-sin yaw cos pitch, sin pitch, -cos yaw cos pitch) with
 * items.throw.up x that speed added to the vertical part, plus the thrower's own velocity (vx, vz). Uses dsin / dcos.
 * Writes vx, vy, vz into `out`. `speed` is CONFIG.items.throw.speed for a can, CONFIG.knife.speed for a knife.
 */
export function throwVelocity(h: number, yaw: number, pitch: number, speed: number, vx: number, vz: number, out: ItemBody): ItemBody {
  const s = speed * Math.sqrt(sizeScale(h)); const cp = dcos(pitch);
  out.vx = -dsin(yaw) * cp * s + vx; out.vy = (dsin(pitch) + CONFIG.items.throw.up) * s; out.vz = -dcos(yaw) * cp * s + vz;
  return out;
}

/**
 * A thrown item (ITEM_KINDS index `kind`) of `mass` kg arriving at `speed` m/s (closing speed: ItemHit's velocity minus
 * the target's, along -ItemHit.n) hits a character of height h, thrown by one of height hThrower. (nx, nz) is the unit
 * horizontal direction from the item towards the character (-ItemHit.nx, -ItemHit.nz normalised), the push direction.
 * Returns false with a zeroed result when nothing happens:
 *   - the target is more than can.sizeRatioMax times the thrower's height (every kind: a toothpick on a giant's foot);
 *   - a blunt item (everything but the knife) slower than can.minSpeed.
 * KNIFE: wound = wounds.triggers.knife and nothing else: the knife deals weapon damage through MatchHost.damage.
 * BLUNT (can, dropped weapon, cash, pack):
 *   felt      = share x speed x (1 + strike.restitution), share = mass / (mass + charMass(h))   (as vehicleStrike)
 *   jolt      = felt >= can.feltFrac x playerSpeed(h): the hit is felt at all
 *   knock     = jolt and speed >= can.knockSpeed; launch = n x min(felt, strike.maxDvFrac x playerSpeed(h)); down = move.down.minTicks
 *   damage    = can.damageFrac x min(1, (speed - can.minSpeed) / (can.knockSpeed - can.minSpeed)): never more than can.damageFrac
 *   wound     = 1 (minor) when jolt and speed >= can.bleedSpeed, never major
 * damageFrac is a share of MAX health: the caller applies it with MatchHost.damageExact (no size, underdog or
 * flashlight multiplier), like every other StrikeResult. The speed thresholds are absolute: a can from a six-inch
 * thrower (16 m/s) knocks another six-inch player down. Size enters through the throw speed and the masses, by the
 * felt gate: the push a can gives a same-size body is small (0.011 to 0.021 x playerSpeed above 1.7 m, where the can
 * grows with its thrower; much more below, where it does not), and it is still a knockdown and a minor wound on
 * purpose (the owner's thrown-can gag). A body one kill bigger (8 times the mass) feels about a twelfth of that, under
 * can.feltFrac: no knockdown, no wound, only the damage, up to can.sizeRatioMax.
 */
export function itemStrike(kind: number, mass: number, speed: number, h: number, hThrower: number, nx: number, nz: number, out: StrikeResult): boolean {
  const C = CONFIG.can, S = CONFIG.strike;
  out.felt = 0; out.knock = false; out.vx = 0; out.vz = 0; out.downTicks = 0; out.damageFrac = 0; out.wound = 0; out.slow = 0;
  if (!(speed > 0) || !(h <= C.sizeRatioMax * hThrower)) return false;
  if (kind === KNIFE) { out.wound = CONFIG.wounds.triggers.knife; return true; }
  if (!(speed >= C.minSpeed)) return false;
  const share = mass / (mass + charMass(h)); const felt = share * speed * (1 + S.restitution);
  out.felt = felt; out.slow = (1 - share) * speed * (1 + S.restitution);
  const jolt = felt >= C.feltFrac * playerSpeed(h);
  out.knock = jolt && speed >= C.knockSpeed;
  if (out.knock) { const dv = Math.min(felt, S.maxDvFrac * playerSpeed(h)); out.vx = nx * dv; out.vz = nz * dv; out.downTicks = CONFIG.move.down.minTicks; }
  out.damageFrac = C.damageFrac * Math.min(1, (speed - C.minSpeed) / (C.knockSpeed - C.minSpeed));
  out.wound = jolt && speed >= C.bleedSpeed ? 1 : 0;
  return true;
}
