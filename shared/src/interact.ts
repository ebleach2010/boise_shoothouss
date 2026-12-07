/**
 * Shared interaction rules: what the one "use" key means right now, and where a deployed vehicle goes. The client
 * calls these for the prompt it shows, the server calls the SAME functions on authoritative state before it acts, so
 * the prompt never promises something the server refuses for a rule the client could have known. Counters are
 * venues.ts. Neither function runs inside a predicted step: they may allocate (World.raycast does).
 */
import { CONFIG, sizeScale } from './config';
import { VEHICLE_KINDS } from './protocol';
import { chassisDef } from './physics/chassis';
import { type PhysEnv, boxClear, boxInBuilding } from './physics/contact';
import { dsin, dcos } from './physics/dmath';
import type { World } from './world';

export type InteractKind = 'seat' | 'counter' | 'crate' | 'item';
export interface InteractTarget {
  kind: InteractKind;
  id: number;             // vehicle id, venue id or item id
  sub: number;            // seat index for 'seat', otherwise 0
  x: number; y: number; z: number; // where the prompt is drawn
  dist: number;           // planar distance from the player, m
}
/** A candidate offered to pickInteraction. */
export interface InteractCandidate { kind: InteractKind; id: number; sub: number; x: number; y: number; z: number }

/** Reach for a kind of interaction, m: the configured human reach, scaled up for characters larger than a human. */
export const reachFor = (kind: InteractKind, h: number): number => CONFIG.interact.reach[kind] * sizeScale(h);

/** Kinds in tie-break order. */
const KIND_ORDER: readonly InteractKind[] = ['seat', 'counter', 'crate', 'item'];
/**
 * The one target the "use" key acts on, for a character of height h standing with its feet at (x, y, z) and looking
 * along `yaw`: among candidates within reachFor(kind, h) in plan and inside the facing cone (CONFIG.interact.faceCos
 * against the look direction; a candidate at the character's own position is always inside), the nearest wins; ties
 * go to the kind order seat, counter, crate, item, then the lower id, then the lower sub. Line of sight is checked
 * with World.lineOfSight from chest height (y + h * player.muzzleHeight) to the candidate's point.
 * Returns false when nothing qualifies and leaves `out` alone. Candidates may be in any order; the result does not
 * depend on it. (y is part of the signature because a character on a roof, next to a helicopter on the Landing
 * Deck, has its chest 12 m above the street: from street level every sight line there starts inside the building.)
 */
export function pickInteraction(x: number, y: number, z: number, h: number, yaw: number, cands: readonly InteractCandidate[], world: World, destroyed: Set<number>, out: InteractTarget): boolean {
  const fx = -dsin(yaw), fz = -dcos(yaw), ey = y + h * CONFIG.player.muzzleHeight;
  let best: InteractCandidate | null = null, bd = 0, bk = 0;
  for (const c of cands) {
    const dx = c.x - x, dz = c.z - z, d = Math.sqrt(dx * dx + dz * dz), k = KIND_ORDER.indexOf(c.kind);
    if (d > reachFor(c.kind, h) || dx * fx + dz * fz < CONFIG.interact.faceCos * d) continue;
    if (best && (d > bd || (d === bd && (k > bk || (k === bk && (c.id > best.id || (c.id === best.id && c.sub >= best.sub))))))) continue;
    if (!world.lineOfSight(x, ey, z, c.x, c.y, c.z, destroyed)) continue;   // last: it is the expensive test
    best = c; bd = d; bk = k;
  }
  if (!best) return false;
  out.kind = best.kind; out.id = best.id; out.sub = best.sub; out.x = best.x; out.y = best.y; out.z = best.z; out.dist = bd;
  return true;
}
const SOLO: PhysEnv = { world: null as never, destroyed: new Set<number>(), others: [], actors: [] };   // the world alone: what deployPose asks boxClear about first
const D_TOO_BIG = 6, D_BLOCKED = 7, D_INDOORS = 8, D_CAP = 9, D_OCCUPIED = 13;   // DENY indices (shared/src/protocol.ts; shared/test/interact.test.ts checks them against the table)
/**
 * Where a deploy kit puts its vehicle: CONFIG.deploy.distance (a taxi uses the car's) ahead of the player along `yaw`,
 * facing the same way, on the drivable surface. `kind` is a VEHICLE_KINDS index. Writes x, y, z, yaw into `out`
 * (y = World.surfaceHeight there: an accepted spot is never on a roof or on top of anything, and World.groundBelow
 * would report the top of the tree or car that blocks a spot as its ground) and returns a DENY index
 * (shared/src/protocol.ts) or -1 when the spot is fine. Checked in this order:
 *   'tooBig'    the deployer is taller than the kind's maxOccupantHeight
 *   'cap'       liveVehicles has reached vehicles.maxLive
 *   'indoors'   any part of the vehicle's footprint is inside a standing building's outline (roofs included)
 *   'blocked'   boxClear fails against the WORLD (buildings, parked cars, trees, the edge of the map) with the
 *               footprint grown by deploy.clearance; a helicopter's footprint is the square around its rotor disc
 *               and it needs deploy.heliVertical of free height above it
 *   'occupied'  it only fails once env.others (every live vehicle, asleep or not) and env.actors (EVERY living
 *               character except the deployer, whatever its mass) are included: a kit never lands on a player or
 *               on a vehicle.
 * The client calls it for the prompt with what it knows; the server calls it when the deploy channel STARTS and again
 * when it COMPLETES (1.5 s later someone may stand there): a failure at completion answers `deny` and the kit stays
 * in the bag (Services.bagTake runs only after the vehicle exists).
 */
export function deployPose(kind: number, x: number, z: number, h: number, yaw: number, liveVehicles: number, env: PhysEnv, out: { x: number; y: number; z: number; yaw: number }): number {
  const name = VEHICLE_KINDS[kind], D = CONFIG.deploy, H = CONFIG.heli, grow = 1 + D.clearance;
  let hl: number, hw: number, top: number, tall: number, dist: number;
  if (name === 'heli') { hl = hw = Math.max(H.rotorR, H.half[0], H.half[2]); top = 2 * H.half[1] + D.heliVertical; tall = H.maxOccupantHeight; dist = D.distance.heli; }
  else { const d = chassisDef(name); hl = d.hz; hw = d.hx; top = d.ride + d.cy + d.hy; tall = d.t.maxOccupantHeight; dist = name === 'moto' ? D.distance.moto : D.distance.car; }
  const px = x - dsin(yaw) * dist, pz = z - dcos(yaw) * dist, py = env.world.surfaceHeight(px, pz);
  out.x = px; out.y = py; out.z = pz; out.yaw = yaw;
  if (h > tall) return D_TOO_BIG;
  if (liveVehicles >= CONFIG.vehicles.maxLive) return D_CAP;
  if (boxInBuilding(px, pz, yaw, hl, hw, env)) return D_INDOORS;
  SOLO.world = env.world; SOLO.destroyed = env.destroyed;
  if (!boxClear(px, pz, yaw, hl * grow, hw * grow, py, py + top, SOLO)) return D_BLOCKED;
  return boxClear(px, pz, yaw, hl * grow, hw * grow, py, py + top, env) ? -1 : D_OCCUPIED;
}
