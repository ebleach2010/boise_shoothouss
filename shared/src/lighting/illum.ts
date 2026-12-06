/**
 * Illumination and visibility (D7, Build 1): how lit a character is, whether an observer can make it out, and the
 * exposure timers. The server evaluates this every CONFIG.exposure.evalTicks for every character and uses the result
 * for the per-recipient "!" markers (MeSnap.ex), the HUD meter (MeSnap.il) and bot perception: bots call canSeeTarget
 * exactly like the marker logic does, so they are blind in the dark and see what a player would see.
 *
 *   illumination (0..1) = min(1, ambient + static x heightFade + sum of dynamic lights)
 *   exposed             = hit by a tactical flashlight beam within the last exposure.flashlightSeconds (38 ticks),
 *                         or fired a firearm within the last exposure.muzzleSeconds (12 ticks)
 *   A sees B            = line of sight, and ( illumination(B) >= seeThreshold(distance)
 *                         or distance <= exposure.nearHeights x A's height or B is at least light.giantVisibleHeight tall )
 *   A sees B's "!"      = B exposed, A sees B's position (line of sight), distance <= exposure.markerMaxDist x max(1, sizeScale(B.h))
 *
 * Every position is 3D: a character stands at base height `y` (0 on the ground; a rider's seat height, so a pilot at
 * 100 m is lit, seen and exposed up there and not at the street below). Eye = y + 0.92 h, body samples = y + 15 %,
 * 50 % and 90 % of h.
 *
 * NEVER THROUGH WALLS, on the client too. The server's test runs from A's EYE to B's CURRENT position; the picture is
 * drawn from a third-person CAMERA (2.5 h behind and beside the eye) with B shown interpDelayMs in the past. So the
 * client (lighting system) must: (1) buffer MeSnap.ex by Snapshot.time and apply it at its render clock
 * (GameCtx.renderTime()), not on arrival, so the marker appears when the drawn B does; (2) draw the marker
 * depth-tested against world geometry, or re-check World.lineOfSight from the camera to the drawn head position
 * each frame, and hide it when that fails. A marker is never a depth-test-off screen-space sprite.
 *
 * The small pure pieces are live and tested (luminance, heightFade, seeThreshold, quantIllum, exposureTicks); the
 * functions that cast rays throw until Build 1.
 */
import { CONFIG, secToTicks } from '../config';
import type { World } from '../world';
import type { LightField } from './field';
import type { DynLight } from './lights';

/** Perceived brightness of a linear colour (Rec. 709 weights). */
export const luminance = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** Static ground light reaching a body sample at height y: full up to light.heightFadeRef, then falling as ref / y (a street lamp does not light a giant's chest). */
export const heightFade = (y: number): number => { const ref = CONFIG.light.heightFadeRef; return y <= ref ? 1 : ref / y; };
/** Illumination a target needs to be made out at `dist` metres: exposure.seeThreshold up close, rising linearly to exposure.seeFar at exposure.farDist and beyond. */
export function seeThreshold(dist: number): number {
  const E = CONFIG.exposure; const k = dist <= 0 ? 0 : dist >= E.farDist ? 1 : dist / E.farDist;
  return E.seeThreshold + (E.seeFar - E.seeThreshold) * k;
}
/** Illumination 0..1 as the 4-bit value of MeSnap.il. */
export const quantIllum = (v: number): number => Math.round((v < 0 ? 0 : v > 1 ? 1 : v) * 15);
/** Length of an exposure in ticks: 38 for a flashlight hit (1.25 s), 12 for a muzzle flash (0.4 s). */
export const exposureTicks = (cause: 'flash' | 'muzzle'): number => secToTicks(cause === 'flash' ? CONFIG.exposure.flashlightSeconds : CONFIG.exposure.muzzleSeconds);

/** A character as the visibility functions see it. `y` is the height of its feet above y = 0 (Player.y), `il` its illumination from actorIllumination. */
export interface Seen { x: number; y: number; z: number; h: number; il: number }

/**
 * Light one dynamic light throws on a point: power x lightFalloff x cone (smooth from the cone edge to 85 % of the
 * half angle; 1 for omni) x 1 if World.lineOfSight from the light to the point is clear, else 0. The owner's own
 * body never blocks its light.
 */
export function dynLightAt(l: DynLight, x: number, y: number, z: number, world: World, destroyed: Set<number>): number {
  void l; void x; void y; void z; void world; void destroyed;
  throw new Error('not implemented: dynLightAt');
}
/** Illumination 0..1 of a point: ambient + luminance(field.sample) x heightFade(y) + the first `nDyn` dynamic lights, capped at 1. */
export function illuminationAt(x: number, y: number, z: number, field: LightField, dyn: readonly DynLight[], nDyn: number, world: World, destroyed: Set<number>, ambient: number): number {
  void x; void y; void z; void field; void dyn; void nDyn; void world; void destroyed; void ambient;
  throw new Error('not implemented: illuminationAt');
}
/**
 * Illumination of a character standing at base height y: the maximum of illuminationAt at y + 15 %, 50 % and 90 % of
 * its height (lights owned by the character itself are skipped, except that holding a lit bulb gives at least
 * light.bulb.self); 1 for anyone at least light.giantVisibleHeight tall. `selfId` is the character's id.
 */
export function actorIllumination(selfId: number, x: number, y: number, z: number, h: number, bulb: boolean, field: LightField, dyn: readonly DynLight[], nDyn: number, world: World, destroyed: Set<number>, ambient: number): number {
  void selfId; void x; void y; void z; void h; void bulb; void field; void dyn; void nDyn; void world; void destroyed; void ambient;
  throw new Error('not implemented: actorIllumination');
}
/** True if an exposing beam (DynLight.exposes) reaches a character standing at base height y: any of the three body samples is inside the cone, in range and in line of sight. */
export function beamHits(l: DynLight, x: number, y: number, z: number, h: number, world: World, destroyed: Set<number>): boolean {
  void l; void x; void y; void z; void h; void world; void destroyed;
  throw new Error('not implemented: beamHits');
}
/** The "A sees B" rule above, from A's eye height to B's three body samples. Used for bots and for exposure.cullHidden. */
export function canSeeTarget(a: Seen, b: Seen, world: World, destroyed: Set<number>): boolean {
  void a; void b; void world; void destroyed;
  throw new Error('not implemented: canSeeTarget');
}
/** The "A sees B's !" rule above (B is known to be exposed). */
export function canSeeMarker(a: Seen, b: Seen, world: World, destroyed: Set<number>): boolean {
  void a; void b; void world; void destroyed;
  throw new Error('not implemented: canSeeMarker');
}
