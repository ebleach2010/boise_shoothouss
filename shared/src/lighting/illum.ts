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
 * 50 % and 90 % of h. A beam is also tested against the stretch of the body axis it lights between those samples
 * (beamHits), so a human's flashlight on a giant's ankle exposes the giant.
 *
 * NEVER THROUGH WALLS, on the client too. The server's test runs from A's EYE to B's CURRENT position; the picture is
 * drawn from a third-person CAMERA (2.5 h behind and beside the eye) with B shown interpDelayMs in the past. So the
 * client (lighting system) must: (1) buffer MeSnap.ex by Snapshot.time and apply it at its render clock
 * (GameCtx.renderTime()), not on arrival, so the marker appears when the drawn B does; (2) draw the marker
 * depth-tested against world geometry, or re-check World.lineOfSight from the camera to the drawn head position
 * each frame, and hide it when that fails. A marker is never a depth-test-off screen-space sprite.
 *
 * Nothing in here allocates; the functions share module-level scratch and are not re-entrant. (World.lineOfSight,
 * which every ray goes through, does: a few small arrays per box it tests. That is world.ts's to fix.)
 */
import { CONFIG, secToTicks, sizeScale } from '../config';
import type { World } from '../world';
import type { LightField, RGB } from './field';
import { lightFalloff, type DynLight } from './lights';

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

const BODY = [0.5, 0.9, 0.15];           // body samples as shares of the height, the likeliest to be seen first
const EYE = 0.92;
const CONE_CORE = 0.85 * 0.85;          // a cone is at full strength inside 85 % of its half angle a. In cosines, with 1 - cos a = a^2 / 2 (2 % off at the angles used): 1 - cos(core) = 0.85^2 x (1 - cos a)
const rgb: RGB = { r: 0, g: 0, b: 0 };

/** Range and cone only, no ray: the share 0..1 of a light's power that reaches a point in the open. */
function reach(l: DynLight, x: number, y: number, z: number): number {
  const dx = x - l.x, dy = y - l.y, dz = z - l.z, d2 = dx * dx + dy * dy + dz * dz; const f = lightFalloff(d2, l.range);
  if (f === 0 || l.cos <= -1 || d2 < 1e-8) return f;
  const c = (dx * l.dx + dy * l.dy + dz * l.dz) / Math.sqrt(d2); if (c <= l.cos) return 0;
  const core = 1 - CONE_CORE * (1 - l.cos); if (c >= core) return f;
  const t = (c - l.cos) / (core - l.cos); return f * t * t * (3 - 2 * t);
}
/**
 * Light one dynamic light throws on a point: power x lightFalloff x cone (smooth from the cone edge to 85 % of the
 * half angle; 1 for omni) x 1 if World.lineOfSight from the light to the point is clear, else 0. The owner's own
 * body never blocks its light (no character does: only the world casts shadows).
 */
export function dynLightAt(l: DynLight, x: number, y: number, z: number, world: World, destroyed: Set<number>): number {
  const k = reach(l, x, y, z);
  return k > 0 && world.lineOfSight(l.x, l.y, l.z, x, y, z, destroyed) ? l.power * k : 0;
}
/** Illumination 0..1 of a point: ambient + luminance(field.sample) x heightFade(y) + the first `nDyn` dynamic lights, capped at 1. */
export function illuminationAt(x: number, y: number, z: number, field: LightField, dyn: readonly DynLight[], nDyn: number, world: World, destroyed: Set<number>, ambient: number): number {
  field.sample(x, z, destroyed, rgb);
  let v = ambient + luminance(rgb.r, rgb.g, rgb.b) * heightFade(y);
  for (let i = 0; i < nDyn && v < 1; i++) v += dynLightAt(dyn[i], x, y, z, world, destroyed);
  return v < 1 ? v : 1;
}
/**
 * Illumination of a character standing at base height y: the maximum of illuminationAt at y + 15 %, 50 % and 90 % of
 * its height (lights owned by the character itself are skipped, except that holding a lit bulb gives at least
 * light.bulb.self); 1 for anyone at least light.giantVisibleHeight tall. `selfId` is the character's id. A 'head'
 * light is owned by a vehicle, whose ids are another series: it is never skipped.
 */
export function actorIllumination(selfId: number, x: number, y: number, z: number, h: number, bulb: boolean, field: LightField, dyn: readonly DynLight[], nDyn: number, world: World, destroyed: Set<number>, ambient: number): number {
  if (h >= CONFIG.light.giantVisibleHeight) return 1;
  field.sample(x, z, destroyed, rgb); const ground = luminance(rgb.r, rgb.g, rgb.b);
  let best = bulb ? CONFIG.light.bulb.self : 0;
  for (let s = 0; s < 3 && best < 1; s++) {
    const sy = y + h * BODY[s]; let v = ambient + ground * heightFade(sy);
    for (let i = 0; i < nDyn && v < 1; i++) { const l = dyn[i]; if (l.owner !== selfId || l.kind === 'head') v += dynLightAt(l, x, sy, z, world, destroyed); }
    if (v > best) best = v;
  }
  return best < 1 ? best : 1;
}
/**
 * The stretch of a body axis (the vertical segment from y0 to y1 above (x, z)) that is in range and inside the cone of
 * light l: the height of its middle, or NaN if the light reaches no part of the axis. Exact for a cone narrower than
 * a right angle (every exposing light is); for a wider one, and for an omni light, only the range is applied.
 * With w = height above the light, p2 = squared plan distance and g = the plan part of (point - light) . axis, a point
 * is in the cone where g + w dy > cos x sqrt(p2 + w^2): where q(w) = (dy^2 - cos^2) w^2 + 2 g dy w + g^2 - cos^2 p2 is
 * positive, on the side the beam points to.
 */
function litStretch(l: DynLight, x: number, y0: number, y1: number, z: number): number {
  const vx = x - l.x, vz = z - l.z, p2 = vx * vx + vz * vz, hc2 = l.range * l.range - p2; if (!(hc2 > 0)) return NaN;
  const hc = Math.sqrt(hc2); let lo = Math.max(y0 - l.y, -hc), hi = Math.min(y1 - l.y, hc);
  if (l.cos > 0) {
    const g = vx * l.dx + vz * l.dz, c2 = l.cos * l.cos, a = l.dy * l.dy - c2, b = g * l.dy, c = g * g - c2 * p2, disc = b * b - a * c;
    if (a < 0 && !(disc > 0 && g > 0)) return NaN;                        // a flat beam lights the axis between the roots of q, and only ahead of the holder
    const s = Math.sqrt(disc > 0 ? disc : 0), t = b < 0 ? s - b : -b - s, near = t !== 0 ? c / t : 0, far = a !== 0 ? t / a : near;   // the roots, without cancellation as a -> 0
    if (a < 0) { lo = Math.max(lo, Math.min(near, far)); hi = Math.min(hi, Math.max(near, far)); }
    else if (l.dy > 0) lo = Math.max(lo, Math.max(near, far));            // a steep beam: everything above the upper root when it points up,
    else hi = Math.min(hi, Math.min(near, far));                          // below the lower root when it points down
  }
  return lo < hi ? l.y + (lo + hi) / 2 : NaN;
}
/**
 * True if an exposing beam (DynLight.exposes) reaches a character standing at base height y: one of the three body
 * samples is inside the cone, in range and in line of sight; or, failing those, the middle of the stretch of the body
 * axis that is inside the cone and in range (a narrow or a short beam can light a body between its samples: a
 * flashlight on a giant's shin, a grazing hit at the edge of the range). At most four rays. The caller leaves out the
 * beam's own holder.
 */
export function beamHits(l: DynLight, x: number, y: number, z: number, h: number, world: World, destroyed: Set<number>): boolean {
  if (!l.exposes) return false;
  for (let s = 0; s < 3; s++) { const sy = y + h * BODY[s]; if (reach(l, x, sy, z) > 0 && world.lineOfSight(l.x, l.y, l.z, x, sy, z, destroyed)) return true; }
  const sy = litStretch(l, x, y, y + h, z);   // NaN where there is none: `reach` is 0 for it
  return reach(l, x, sy, z) > 0 && world.lineOfSight(l.x, l.y, l.z, x, sy, z, destroyed);
}
/** Line of sight from A's eye to any of B's three body samples. */
function sightLine(a: Seen, b: Seen, world: World, destroyed: Set<number>): boolean {
  const ey = a.y + a.h * EYE;
  for (let s = 0; s < 3; s++) if (world.lineOfSight(a.x, ey, a.z, b.x, b.y + b.h * BODY[s], b.z, destroyed)) return true;
  return false;
}
/** Distance from A's eye to the middle of B's body: the `distance` of the rules at the top. */
function eyeDist(a: Seen, b: Seen): number {
  const dx = b.x - a.x, dy = b.y + b.h * 0.5 - a.y - a.h * EYE, dz = b.z - a.z; return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
/** The "A sees B" rule above, from A's eye height to B's three body samples. Used for bots and for exposure.cullHidden. */
export function canSeeTarget(a: Seen, b: Seen, world: World, destroyed: Set<number>): boolean {
  if (b.h < CONFIG.light.giantVisibleHeight) { const d = eyeDist(a, b); if (d > CONFIG.exposure.nearHeights * a.h && b.il < seeThreshold(d)) return false; }
  return sightLine(a, b, world, destroyed);
}
/** The "A sees B's !" rule above (B is known to be exposed). */
export function canSeeMarker(a: Seen, b: Seen, world: World, destroyed: Set<number>): boolean {
  return eyeDist(a, b) <= CONFIG.exposure.markerMaxDist * sizeScale(b.h) && sightLine(a, b, world, destroyed);
}
