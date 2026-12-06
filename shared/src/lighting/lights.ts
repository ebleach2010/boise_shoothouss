/**
 * Light sources of the shared lighting model (D7, Build 1). ONE model decides both what the client draws and who the
 * server lets see whom, so "it looked dark to me" and "the server says you were lit" can never disagree.
 *
 *   static lights   street lamps, door and interior lamps, venue signs. Derived from the map and the world seed by
 *                   generateStaticLights (same list on server and client), baked into the LightField (field.ts).
 *   dynamic lights  headlights, tactical flashlights, the always-on under-barrel bulb, muzzle flashes, cigarette
 *                   embers. Rebuilt every evaluation from actor and vehicle state by collectDynamicLights.
 *
 * Only the TACTICAL FLASHLIGHT (`flash`) carries the damage rule (CONFIG.flashlight: x2 dealt, x2 taken) and only its
 * beam exposes the player it hits; the under-barrel bulb is light and nothing else.
 * lightFalloff is live and tested; the generators throw until Build 1. Rule for this folder: exact operations and
 * dmath only (see physics/dmath.ts), no clock, no Math.random. Inside this folder work is counted in rays; the
 * CALLER (server light system, client lighting system) turns its millisecond budget into a ray count.
 */
import type { Venue } from '../venues';
import type { World } from '../world';

export type StaticLightKind = 'street' | 'door' | 'interior' | 'bar' | 'gas' | 'shop';
export interface StaticLight {
  id: number;                           // index in the generated list
  kind: StaticLightKind;
  x: number; y: number; z: number;      // m
  range: number;                        // m; no light beyond it
  cr: number; cg: number; cb: number;   // linear colour x power (may exceed 1)
  bid: number;                          // building it belongs to, -1 = none: it goes dark when that building is destroyed
  inside: boolean;                      // inside a building: lights the interior and spills out through the doors only
}
export type DynLightKind = 'head' | 'flash' | 'bulb' | 'muzzle' | 'ember';
export interface DynLight {
  kind: DynLightKind;
  owner: number;                        // player id; for 'head' the vehicle id
  x: number; y: number; z: number;      // m
  dx: number; dy: number; dz: number;   // unit axis of the cone; unused for an omni light
  cos: number;                          // cosine of the cone's half angle; -1 = omni
  range: number;                        // m
  power: number;                        // intensity at the source
  exposes: boolean;                     // true only for 'flash': being caught in it starts the exposure timer
}
export const newDynLight = (): DynLight => ({ kind: 'bulb', owner: -1, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: -1, cos: -1, range: 0, power: 0, exposes: false });

/** What collectDynamicLights needs to know about a character. */
export interface LightActor {
  id: number; x: number; z: number; h: number; yaw: number; pitch: number;
  y: number;                            // height of the feet above y = 0 (Player.y: 0 on the ground, the seat height for a rider)
  flash: boolean;                       // tactical flashlight on (F.flash)
  firearm: boolean;                     // holding a firearm: the under-barrel bulb is lit
  muzzleTick: number;                   // FIRST TICK THAT SIMULATES the last shot, -1 = never. fire() runs between ticks, so the server stamps tickN + 1 (never the tick already finished: with evalTicks 2 that loses every second flash)
  ember: boolean;                       // cigarette lit
  hidden: boolean;                      // dead, or riding inside a vehicle: emits nothing
}
/** ...and about a vehicle (pose of the body origin; q is body -> world). */
export interface LightVehicle { id: number; kind: number; x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number; lights: boolean }

/**
 * Smooth window falloff: (1 - d2 / range^2)^2 inside the range, 0 outside. `d2` is the SQUARED distance, so the
 * common case needs no square root; 1 at the source, zero value and zero slope at the range, exact arithmetic.
 * The client's shader uses the same expression, which is what keeps the picture and the visibility test in step.
 */
export function lightFalloff(d2: number, range: number): number {
  const r2 = range * range; if (!(d2 < r2)) return 0;
  const k = 1 - d2 / r2; return k * k;
}

/**
 * The static lights of a map, ascending id, identical on every machine. `seed` is the PUBLIC world seed
 * (MatchInit.ws), never the match seed. Random choices use
 * mulberry32(streamSeed(seed, 'lights')) and per-building mulberry32(streamSeed(seed, 'lit') ^ buildingId).
 *  - street: along every road whose class is in light.street.classes, every `spacing` m of arc length, alternating
 *    sides, `setback` m outside the road edge, `height` up; a lamp that would stand inside a building or within
 *    `minGap` of an earlier lamp is skipped. Roads are visited in map order.
 *  - door: one pool `out` m outside each door of an enterable building at light.door.height.
 *  - interior: buildings chosen with probability light.interior.litFrac[category] get lamps `drop` m under the
 *    ceiling on a grid of light.door.every m over the interior spots; `inside` = true, bid = the building.
 *  - bar / gas / shop: one always-on sign light at each venue's door (colour and reach from light.venue).
 * A destroyed building's lights are skipped by LightField, not removed from the list (ids never shift).
 */
export function generateStaticLights(world: World, venues: readonly Venue[], seed: number): StaticLight[] {
  void world; void venues; void seed;
  throw new Error('not implemented: generateStaticLights');
}
/**
 * Rebuilds the dynamic lights for this evaluation into `out` (objects are reused, the list grows as needed) and
 * returns how many there are. Fixed order: vehicles ascending id (two 'head' cones each when `lights`), then actors
 * ascending id, for each: 'flash' (cone along the look direction from muzzle height, y + h x muzzleHeight; range and
 * angle from CONFIG.flashlight x sizeScale(h); exposes), 'bulb' (omni, bulbRange(h)), 'muzzle' (omni, while
 * 0 <= tick - muzzleTick < light.muzzle.ticks), 'ember'. Look directions come from dsin / dcos.
 */
export function collectDynamicLights(actors: readonly LightActor[], vehicles: readonly LightVehicle[], tick: number, out: DynLight[]): number {
  void actors; void vehicles; void tick; void out;
  throw new Error('not implemented: collectDynamicLights');
}
