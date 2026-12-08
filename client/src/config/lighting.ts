/**
 * Build 1, client lighting: the per-preset numbers (LIGHTING, indexed by GameCtx.quality) and the client-only look
 * tunables (LOOK). Nothing here changes what counts as lit: that is CONFIG.light / CONFIG.exposure in shared/, which
 * the server reads too. These numbers only decide how much of the model the picture can afford to show and how the
 * model's light is turned into pixels.
 *
 * MEASURED COST (1.2 m player at the street spawn, one frame; measured on a machine WITHOUT a GPU, SwiftShader
 * software rasteriser, so these are counts and main-thread times, not frame rates):
 *   low    50 draw calls,  97k triangles, 24 programs,  8 textures,  9 of 16 sampler units; system 1.5 ms/frame
 *   medium 82 draw calls, 151k triangles, 34 programs, 16 textures, 12 of 16 sampler units; system 3.3 ms/frame
 *   high   71 draw calls, 148k triangles, 33 programs, 17 textures, 13 of 16 sampler units; system 4.0 ms/frame
 * (system = this module's own lateUpdate, mean, bake included: 1.3-1.7 ms of it.) High by player size: 0.15 m 67-97
 * calls, 2.4 m 106-193, 39 m 625-911, 312 m 1107-1937; a 312 m giant looking down 1665 calls / 486k triangles and
 * 624 m 2340 / 739k (base commit: about 1666 and 2036 calls). Match start: 220-280 ms on the main thread, 190-210 of
 * it generateStaticLights (shared, the server runs the same). Every dressing program is compiled before any of it is
 * shown (api.warm), so nothing compiles mid-match. In software rendering a lit high frame is 3-4x the base frame.
 */
import type { Quality } from './settings';

export interface LightingPreset {
  /** Moon shadow: number of cascades (0 = the moon lights but casts no shadow), map size per cascade, soft (PCF soft) or plain PCF. */
  moonCascades: 0 | 1 | 2 | 3; moonMap: number; moonSoft: boolean;
  /** Cones (own flashlight first, then headlights) that get a real shadow map this frame, and its size. Fixed per match-quality so programs do not recompile mid-match. */
  spotShadows: number; spotMap: number;
  /** Dynamic lights without a shadow map evaluated per pixel (bulbs, muzzle flashes, embers, cones beyond the pool). The model may hold more; the nearest / strongest win. */
  dynLights: number;
  /** Static lamps nearest the player given a direction: shaping, highlights on glossy surfaces and the soft shadows of characters and vehicles. 0 = the baked field only. */
  lamps: number;
  /** Characters and vehicles that cast those soft lamp shadows. */
  occluders: number;
  /** Bloom mip levels (0 = off). */
  bloom: number;
  /** Antialiasing of the lit frame: none, fxaa (one extra pass) or msaa (multisampled HDR target, `msaa` samples). */
  aa: 'none' | 'fxaa' | 'msaa'; msaa: number;
  /** Sky reflections on glossy surfaces (prefiltered environment map made from the procedural sky). */
  env: boolean;
  /** Light-field detail kept around the camera: 0 = 1 m cells near, 2 m mid, 4 m far; 1 = 2 m and 4 m; 2 = 4 m only. */
  fieldLod: 0 | 1 | 2;
  /**
   * How far (m) the 1 m cells reach. Never less than a room: the light INSIDE enterable buildings exists only at the
   * 1 m level, so a preset without it would draw lit rooms the model counts as lit from the outdoor layer, i.e. dark.
   */
  near0: number;
  /** Main-thread milliseconds per frame the bake may take, finished tiles uploaded per frame, and the most milliseconds those uploads may take (checked after each tile). */
  bakeMs: number; uploads: number; uploadMs: number;
}

export const LIGHTING: Record<Quality, LightingPreset> = {
  low:    { moonCascades: 0, moonMap: 0,    moonSoft: false, spotShadows: 4, spotMap: 256,  dynLights: 6,  lamps: 0, occluders: 0, bloom: 0, aa: 'none', msaa: 0, env: false, fieldLod: 0, near0: 40,  bakeMs: 1.2, uploads: 2, uploadMs: 1.0 },
  medium: { moonCascades: 2, moonMap: 1024, moonSoft: false, spotShadows: 4, spotMap: 512,  dynLights: 10, lamps: 4, occluders: 4, bloom: 4, aa: 'fxaa', msaa: 0, env: true,  fieldLod: 0, near0: 120, bakeMs: 2.0, uploads: 3, uploadMs: 1.5 },
  high:   { moonCascades: 3, moonMap: 2048, moonSoft: true,  spotShadows: 4, spotMap: 1024, dynLights: 16, lamps: 8, occluders: 8, bloom: 5, aa: 'msaa', msaa: 4, env: true,  fieldLod: 0, near0: 120, bakeMs: 2.0, uploads: 4, uploadMs: 1.5 },
};

/** Client-only look. Changing one of these changes the picture, never who can see whom. */
export const LOOK = {
  /**
   * Model units to scene-linear: a white surface under illumination 1 has radiance `scale` before tone mapping.
   * The tone map then rolls that off, so a lamp pool (illumination 0.5 to 0.8) is bright without clipping and the
   * model's ambient (0.035) stays a dark you can just read shapes in.
   */
  scale: 0.95,
  /** Exposure grows with the camera's height above the ground (a giant looks down on small pools of light): x1 below `from` m, + `perOctave` per doubling, capped. Exposure changes what the picture shows, not the light. */
  exposure: { from: 4, perOctave: 0.5, max: 4.5, sky: 0.65 },
  // `sky`: the sky dome and the fog colour (which is the sky at the horizon) are divided by exposure^sky, so a giant's raised exposure shows the city's light without turning the night sky into dusk. Picture only.
  /** 'aces' or 'agx'. ACES was chosen by looking at street-1m and storefront-1m rendered with both: AgX turned the lamp-lit walls and the dark side of the street the same flat grey; ACES keeps the dark side dark and the lit wall warm. */
  toneMap: 'aces' as 'aces' | 'agx',
  /** The v1 city palette was painted for an unlit renderer and is far darker than real surfaces (asphalt 1 %). Albedo of city surfaces = pow(colour, lift). */
  cityLift: 0.72,
  /**
   * How the model's ambient (CONFIG.light.ambient, one number) is drawn: a sky part from above and a moon part with a
   * direction and shadows. sky + moon x N.L never exceeds the model's ambient on any surface; in the moon's shadow a
   * surface gets the sky part only. Indoors there is no moon.
   */
  ambient: { sky: 0.7, moon: 0.43, indoor: 0.7, skyTint: [0.82, 0.95, 1.42] as const, moonTint: [0.86, 0.98, 1.2] as const },
  /** Part of a dynamic cone or bulb that reaches a surface whatever way it faces (dust, bounce). The rest follows N.L. */
  scatter: 0.35,
  /** Static (baked) light on a surface that is not the ground: weight of its facing against the direction the light comes from. 0 = flat. */
  shaping: 0.45,
  /** Colours of the dynamic lights (the model has only a power). Each has luminance 1, so the picture's brightness is the model's number. */
  tint: { flash: [1.02, 1.0, 0.93] as const, head: [1.08, 0.99, 0.82] as const, bulb: [1.25, 0.95, 0.6] as const, muzzle: [1.5, 0.93, 0.35] as const, ember: [1.9, 0.82, 0.2] as const },
  /** A v1 vehicle reports no body height, which would put its headlights on the road surface. Drawn at this height instead (m). */
  v1HeadY: 0.62,
  /** Surfaces. `rough` is the roughness of the layer; on roads `wet` is how much of the way the darker patches go to roughness `damp` (0 = one even roughness). Worn asphalt with a dull sheen under a lamp, not a wet street: it has not rained. */
  road: { rough: 0.74, wet: 0.3, damp: 0.42, grain: 0.22 }, water: { rough: 0.12 }, clay: { rough: 0.85 },
  /** Share of a room's baked light its ceiling shows: the lamps hang under it and shine down. */
  ceiling: 0.45,
  /**
   * Emissive v1 surfaces. CityRenderer lights 4.5 % of the windows of EVERY building, lit tonight in the model or
   * not: off (0) while lighting is on. A glowing window then always means a room the model lights (the dressing's
   * window glass, dressing/surface.ts, from the same seeded draw as the model). The v1 ceiling-lamp box in each built
   * interior is not drawn either (system.ts): it was not on any of the model's lamps and glowed in dark rooms too.
   */
  windowGlow: 0, characterGlow: 0,
  /**
   * The model counts anyone at least CONFIG.light.giantVisibleHeight tall as fully lit (they stand above the roofs, in
   * the moon and the city's glow). So they must look lit: a character's own surface gets this much illumination from
   * that height on, fading in from `from` x that height.
   */
  giant: { lit: 0.4, from: 0.6 },
  /**
   * A character the model says I cannot make out (its illumination below seeThreshold at our distance, beyond
   * exposure.nearHeights of my height, not a giant, not exposed) is drawn with its own light x floor x (il / threshold)^2:
   * a dim shape, a silhouette against a lit wall. Over the last `band` of the threshold it rises to fully drawn.
   * Picture only: the model is not changed, and nothing is hidden that the model says I see.
   */
  conceal: { floor: 0.3, band: 0.08 },
  /** Least albedo of a roof (the v1 palette paints roofs nearly black, 2 %; gravel and roofing felt are 12 to 20 %). Under the model's ambient alone a roof is then a dark shape a giant can read, not a hole. */
  roof: [0.15, 0.16, 0.18] as const,
  /** Facades: albedo of the v1 window glass (x). */
  glass: 0.4,
  /**
   * Facades take the baked light at their foot. Door and shopfront lamps hang at 2.6 m and street lamps at 7.5 m, so a
   * wall is lit at street level and darker floor by floor: full up to `from` m, then x exp(-(y - from) / len). Picture
   * only, and never brighter than the model's heightFade. `albedo` scales the v1 facade palette (painted for an unlit
   * renderer, where a pale wall under a lamp would otherwise be the brightest thing in the street).
   */
  wall: { from: 1.2, len: 4.5, albedo: 0.7 },
  /** The v1 additive beam cones were tuned for an 8-bit frame; in linear light they would be a wall of fog. Opacity (v1: 0.05). */
  beamOpacity: 0.0012,
  /** The v1 glow sprite at the head of each beam, same reason. Opacity (v1: 1). */
  beamGlow: 0.3,
  /**
   * BLOOM CONVENTION (for anyone who adds a glowing thing): radiance is scene-linear and 1.0 is "paper white under
   * a street lamp". Only what exceeds `threshold` blooms, with a soft `knee`. So an emissive of 1 or less never
   * blooms; 2 to 5 blooms (client/src/props/kit.ts GLOW already follows this).
   */
  bloom: { threshold: 1.15, knee: 0.5, strength: 0.55 },
  vignette: 0.22,
  /** Fog: the far city fades into this colour (scene-linear), which is also the sky at the horizon. Above the camera it thins out by `thin` over `height` camera heights. */
  fog: { color: [0.022, 0.027, 0.042] as const, thin: 0.3, height: 6 },
  /** Sky zenith (scene-linear) and the warm city glow low on the horizon. */
  sky: { zenith: [0.0035, 0.005, 0.011] as const, glow: [0.03, 0.02, 0.011] as const, stars: 1.0 },
  /** Moon shadow cascade radii in player heights (first cascade), growth per cascade, and the smallest first cascade in metres. */
  cascade: { heights: 7, grow: 4.5, min: 2.5, coarse: 0.5, coarseEvery: 4, smallUpTo: 12 },
  /**
   * How often the cascades are redrawn (frames): the first one every frame. A cascade whose texel is over
   * `cascade.coarse` m (a giant's) is redrawn `coarseEvery` times less often: nothing that moves is a texel wide in it
   * but the giant. Cars, trees and rubble cast only for a player under `smallUpTo` m (moon.ts casters).
   */
  cascadeEvery: [1, 3, 6] as const,
  /** A cone gets a shadow map only if its range is at least this share of its distance from the camera: a 30 m headlight seen from 600 m up goes in the plain list. */
  coneShadowMin: 0.04,
} as const;
