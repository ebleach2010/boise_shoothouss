/**
 * Small physical items: dropped weapons, thrown knives and cans, cash, packs, crates. CONTRACT for Build 5; nothing
 * here is called by the running game. Items are simulated by the SERVER only (clients interpolate ItSnap and take the
 * final pose from the `itr` event), so this never has to agree with a second machine: it still follows the
 * determinism rules so that tests and kill replays are repeatable.
 *
 * Grenades, rockets (`pr`) and static pickups (`pk` / `pkr`) are NOT items: they keep their v1 code paths untouched.
 * CRATES are items on the wire (ItemInit in MatchInit.items, `crate` when opened) but STATIC: placed once by the loot
 * system with boxClear(..., indoor = true), born at rest, never stepped, never evicted and not counted against
 * CONFIG.items.maxWorld. Only things players throw, drop or have knocked from their hands are dynamic.
 *
 * An item is a sphere with a heading. stepItem, one call = one tick:
 *  1. at rest: nothing happens (the caller does not even call it; see ItemBody.rest).
 *  2. n = min(items.maxSubsteps, ceil(|v| * DT / r)) sub-steps so it never travels more than its radius at once.
 *  3. per sub-step: gravity, v *= 1 - drag * h, then the move is SWEPT from the old centre to the new one:
 *       targets (ascending id; skipping `skipId` while the item is younger than items.pickupDelayTicks): the first
 *         upright cylinder (r, from y to y + h) whose side or top the segment crosses -> ItemHit.target, stop there
 *       the world: World.raycast along the segment, lengthened by the item's radius. That one query is the whole
 *         solid world as characters know it: the ground, solid buildings and roofs, and for ENTERABLE buildings
 *         (doorEdges) the outer walls with their door openings, partitions, furniture boxes and the ceiling at
 *         interior.ceiling. An item thrown in a bar bounces off the bar's walls and tables, flies out through an open
 *         door, and is never pushed "out of the footprint". Parked cars and trees come from the same ray.
 *       then World.surfaceHeight under the new centre (kerbs, ramps), env.others (nearest face) and the world edge.
 *     response at a hit: the centre stops one radius short along the normal; v' = v - (1 + bounce) (v . n) n,
 *     tangential part * (1 - friction). An item with `stick` stops dead at its first solid contact: rest = true,
 *     pitch = the angle between its velocity and the surface.
 *  4. heading: yaw follows the planar velocity while it flies; `spin` (rad per tick) decays by friction per bounce.
 *  5. rest: on a surface and slower than items.restSpeed for items.restTicks -> rest = true, velocity zeroed.
 * The server wakes a resting item (rest = false) when the building it lies in or on is destroyed (onDestroy).
 * INVARIANTS (Build 5 unit tests): never below World.groundBelow - 1 mm; never inside a SOLID (non-enterable)
 * building, a wall, a partition or a furniture box; an item dropped indoors stays indoors until something carries it
 * through a door; always comes to rest (kinetic + potential energy strictly decreases across a bounce); finite for
 * any finite input.
 */
import type { ItemTuning } from '../config';
import type { PhysEnv } from './contact';
import type { StrikeResult } from './strike';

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
  speed: number;                        // impact speed, m/s (relative to the ground)
  x: number; y: number; z: number;      // impact point
  nx: number; ny: number; nz: number;   // surface normal at a solid contact (0 0 0 when a character was hit)
  solid: boolean;                       // touched the world this tick (sound; a stuck knife)
  rested: boolean;                      // came to rest this tick: the server sends `itr`
}
export const newItemBody = (): ItemBody => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, spin: 0, rest: false, restT: 0, age: 0 });
export const newItemHit = (): ItemHit => ({ target: -1, speed: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, solid: false, rested: false });

/** Size-scaled definition: radius x scale, mass x scale^3 when the tuning says `sizeScaled`, otherwise unchanged. Exact arithmetic. */
export function itemDef(t: ItemTuning, scale: number, out: ItemDef): ItemDef {
  const s = t.sizeScaled ? scale : 1;
  out.r = t.r * s; out.mass = t.mass * s * s * s; out.bounce = t.bounce; out.friction = t.friction; out.drag = t.drag; out.stick = t.stick;
  return out;
}
/** Advances one tick. See the algorithm at the top of this file. `targets` must be in ascending id order. */
export function stepItem(b: ItemBody, d: ItemDef, env: PhysEnv, targets: readonly ItemTarget[], skipId: number, out: ItemHit): void {
  void b; void d; void env; void targets; void skipId; void out;
  throw new Error('not implemented: stepItem');
}
/**
 * Initial velocity of a throw from a character of height h looking along (yaw, pitch): speed = `speed` x
 * sqrt(sizeScale(h)) along the look direction with items.throw.up added to the vertical part, plus the thrower's own
 * velocity (vx, vz). Uses dsin / dcos. Writes vx, vy, vz into `out`.
 */
export function throwVelocity(h: number, yaw: number, pitch: number, speed: number, vx: number, vz: number, out: ItemBody): ItemBody {
  void h; void yaw; void pitch; void speed; void vx; void vz; void out;
  throw new Error('not implemented: throwVelocity');
}
/**
 * A thrown item of `mass` kg arriving at `speed` m/s hits a character of height h thrown by one of height hThrower.
 * Cans: knock at CONFIG.can.knockSpeed, minor wound at can.bleedSpeed, can.damageFrac of max health, and no effect at
 * all on a target more than can.sizeRatioMax times the thrower's height. damageFrac is a share of MAX health: the
 * caller applies it with MatchHost.damageExact (no size, underdog or flashlight multiplier), like every other
 * StrikeResult. Knives deal weapon damage through MatchHost.damage instead and only use this for the wound severity. Build 5.
 */
export function itemStrike(kind: number, mass: number, speed: number, h: number, hThrower: number, out: StrikeResult): boolean {
  void kind; void mass; void speed; void h; void hThrower; void out;
  throw new Error('not implemented: itemStrike');
}
