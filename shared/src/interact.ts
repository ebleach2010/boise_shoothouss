/**
 * Shared interaction rules: what the one "use" key means right now, and where a deployed vehicle goes. The client
 * calls these for the prompt it shows, the server calls the SAME functions on authoritative state before it acts, so
 * the prompt never promises something the server refuses for a rule the client could have known. reachFor is live
 * and tested; pickInteraction and deployPose throw until Build 3 (which owns this file). Counters are venues.ts.
 */
import { CONFIG, sizeScale } from './config';
import type { PhysEnv } from './physics/contact';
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

/**
 * The one target the "use" key acts on: among candidates within reachFor(kind, h) and inside the facing cone
 * (CONFIG.interact.faceCos against the look direction `yaw`), the nearest wins; ties go to the kind order seat,
 * counter, crate, item and then the lower id. Line of sight is checked with World.lineOfSight from chest height.
 * Returns false when nothing qualifies. Candidates may be in any order; the result does not depend on it.
 */
export function pickInteraction(x: number, z: number, h: number, yaw: number, cands: readonly InteractCandidate[], world: World, destroyed: Set<number>, out: InteractTarget): boolean {
  void x; void z; void h; void yaw; void cands; void world; void destroyed; void out;
  throw new Error('not implemented: pickInteraction');
}
/**
 * Where a deploy kit puts its vehicle: CONFIG.deploy.distance[kind] ahead of the player along `yaw`, facing the same
 * way, on World.groundBelow. Writes x, y, z, yaw into `out` and returns a DENY index (shared/src/protocol.ts) or -1
 * when the spot is fine. Checked in this order: 'tooBig' above maxOccupantHeight, 'cap' at vehicles.maxLive,
 * 'indoors' when any part of the footprint is inside a building, 'blocked' when boxClear fails against the WORLD with
 * the footprint grown by deploy.clearance (helicopters also need deploy.heliVertical of free height), 'occupied' when
 * it only fails once env.others (every live vehicle, asleep or not) and env.actors (EVERY living character except the
 * deployer, whatever its mass) are included: a kit never lands on a player or a parked vehicle.
 * The client calls it for the prompt with what it knows; the server calls it when the deploy channel STARTS and again
 * when it COMPLETES (1.5 s later someone may stand there): a failure at completion answers `deny` and the kit stays
 * in the bag (Services.bagTake runs only after the vehicle exists).
 */
export function deployPose(kind: number, x: number, z: number, h: number, yaw: number, liveVehicles: number, env: PhysEnv, out: { x: number; y: number; z: number; yaw: number }): number {
  void kind; void x; void z; void h; void yaw; void liveVehicles; void env; void out;
  throw new Error('not implemented: deployPose');
}
