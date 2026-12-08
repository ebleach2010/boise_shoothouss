/**
 * What the lighting system hands to the two modules that build on it (dressing/ and exposure/): the model itself
 * and the few helpers that keep anything they add in step with it. They get this object as an argument and never
 * import the system, the textures or the shader patch.
 */
import type * as THREE from 'three';
import type { DynLight, LightField, StaticLight } from '@dr/shared';
import type { GameCtx } from '../game/system';
import type { Surface } from './shader';

export interface LightingApi {
  /** The game, for scene, camera, world, destroyed set, snapshots and g.decorate. */
  readonly g: GameCtx;
  readonly scene: THREE.Scene;
  /** The SAME field and light list the server builds: generateStaticLights(world, venues, init.ws) -> new LightField. Never add a light that is not in `lights`. */
  readonly field: LightField;
  readonly lights: readonly StaticLight[];
  /** Static lights standing in tile (ix, iz) of the field's 40 m grid (tile = floor(coordinate / 40)). Do not modify the array. */
  lightsInTile(ix: number, iz: number): readonly StaticLight[];
  /**
   * This frame's dynamic lights exactly as the model holds them (shared collectDynamicLights: flashlight cones,
   * headlights, under-barrel bulbs, muzzle flashes): the first dynamicCount() entries of dynamicLights(). Read only,
   * rewritten every frame, never keep an entry. For a visible beam or a glow at the lamp: draw it where one of these
   * is, never where none is.
   */
  dynamicLights(): readonly DynLight[];
  dynamicCount(): number;
  /**
   * The model's illumination 0..1 at a world point right now: ambient + baked static light x heightFade + this
   * frame's dynamic lights (shared illuminationAt). It bakes the four field samples it reads if they are not baked
   * yet (a few hundred rays at worst) and casts one ray per dynamic light in reach, so call it for a handful of
   * points per frame, not per vertex.
   */
  illumination(x: number, y: number, z: number): number;
  /**
   * 0..1: how much of player `id`'s light the picture shows to this viewer. 1 = the model says I can make the player
   * out (or it is me); less when the model's light test (seeThreshold at this distance) says I cannot. Anything drawn
   * AT a player that would give them away (the glow of their bulb, the start of their flashlight shaft) is scaled by it.
   */
  concealOf(id: number): number;
  /**
   * Make a material take the model's light (field, moon, cones, bulbs, fog). Call it once for every lit material you
   * create (MeshLambertMaterial or MeshStandardMaterial; anything else is returned untouched and stays unlit).
   * `inside: true` for surfaces inside an enterable building. Materials given to g.decorate are patched for you:
   * call this only for things you add to the scene yourself. The patch is taken off again when the match ends; the
   * material is still yours to dispose.
   */
  lit<T extends THREE.Material>(m: T, surface?: Surface, inside?: boolean): T;
  /** The same for every lit material under `root` (and the meshes take the moon's and the cones' shadows). */
  litObject<T extends THREE.Object3D>(root: T, surface?: Surface, inside?: boolean): T;
  /**
   * Compile the programs of every object under `root` (hidden ones too) for the lit frame as it is drawn now, without
   * drawing anything. Resolves when they are ready (in parallel off the main thread where the browser has
   * KHR_parallel_shader_compile). Call it before showing objects that appear only later in the match, so the first
   * frame that shows them does not stall on a compile.
   */
  warm(root: THREE.Object3D): Promise<void>;
  /**
   * BLOOM CONVENTION: radiance is scene-linear, 1.0 = paper white under a street lamp. Only what exceeds
   * `bloomThreshold` blooms. An emissive lamp head or neon tube should sit between 2 and 5; a lit window or screen
   * that must not bloom stays at or below 1. A glow casts NOTHING: light on the world comes from `lights` only.
   */
  readonly bloomThreshold: number;
  /** pi x LOOK.scale: multiply a model power by this to get the radiance three's materials expect, should you need a matching emissive. */
  readonly radianceScale: number;
}
