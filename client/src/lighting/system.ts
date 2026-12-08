/**
 * Build 1, the client half of the light model: WHAT LOOKS LIT IS WHAT COUNTS AS LIT.
 *
 * At match start this builds the same static light list and the same LightField as the server
 * (generateStaticLights(world, venues, init.ws) -> new LightField(world, lights)), switches off every light the v1
 * renderer had (they were decoration the model does not know) and from then on draws only what the model holds:
 *   bake.ts      the field, baked a few milliseconds per frame around the player
 *   fieldtex.ts  its bytes as two textures
 *   shader.ts    one patch in every lit material: ambient, field, moon, dynamic lights, fog
 *   dynamic.ts   the model's dynamic lights (collectDynamicLights) as pooled shadowed cones and a uniform list
 *   moon.ts      the moon's shadow cascades            sky.ts   the procedural sky and its environment map
 *   post.ts      float target, bloom, tone map, AA     dressing/, exposure/   the seams two colleagues fill
 * Everything depends on CONFIG.features.lighting: with it false client/src/game/systems/lighting.ts exports nothing,
 * so nothing here is constructed, no material is touched and the game is the v1 game.
 *
 * QUALITY CHANGE IN A MATCH: applied at once, no reload and no new match (shadow maps, cones, cascades, bloom, AA,
 * environment map, field detail). It rebuilds the lit programs, so the frame it happens in is a slow one.
 */
import * as THREE from 'three';
import { CONFIG, F, LightField, actorIllumination, exposureTicks, generateStaticLights, illuminationAt, seeThreshold, type GameEvent, type MatchInit, type Snapshot, type StaticLight, type Venue } from '@dr/shared';
import type { GameCtx, GameSystem, HudSlices, MaterialKind, Pose } from '../game/system';
import { setSceneDrawer } from '../game/passes';
import type { Quality } from '../config/settings';
import { LIGHTING, LOOK, type LightingPreset } from '../config/lighting';
import { BakeScheduler } from './bake';
import { FieldTextures } from './fieldtex';
import { LitMaterials, MAX_SAMPLERS, fattestProgram, isLit, makeUniforms, type LitUniforms, type Surface } from './shader';
import { DynamicLights } from './dynamic';
import { MoonShadows, SMALL_CASTERS, casters } from './moon';
import { NightSky } from './sky';
import { Post } from './post';
import type { LightingApi } from './api';
import * as dressing from './dressing';
import * as exposure from './exposure';

/** Finest field level worth keeping for a player `h` metres tall: a giant cannot see 1 m cells. */
export const lodForHeight = (h: number): 0 | 1 | 2 => (h < 12 ? 0 : h < 60 ? 1 : 2);
/** Exposure multiplier for a camera `y` metres above the ground. */
export const exposureFor = (y: number): number => Math.min(LOOK.exposure.max, 1 + LOOK.exposure.perOctave * Math.max(0, Math.log2(Math.max(y, 0.001) / LOOK.exposure.from)));
/** Which variant of the patch a reported material gets. */
export function surfaceOf(m: THREE.Material, kind: MaterialKind): Surface {
  if (kind !== 'city') return kind;
  if (m.name === 'city-building') return 'building'; if (m.name === 'city-interior') return 'interior';
  const s = m.userData?.surface; return s === 'road' || s === 'water' ? s : 'city';
}

interface Match {
  g: GameCtx; preset: LightingPreset; quality: Quality;
  lights: StaticLight[]; field: LightField; bake: BakeScheduler; tex: FieldTextures; u: LitUniforms; mats: LitMaterials;
  dyn: DynamicLights; moon: MoonShadows; sky: NightSky; post: Post; api: LightingApi;
  moonDir: THREE.Vector3; hidden: THREE.Object3D[];
  saved: { shadows: boolean; shadowType: THREE.ShadowMapType; toneMapping: THREE.ToneMapping; exposure: number; fog: THREE.Color; background: THREE.Scene['background']; environment: THREE.Scene['environment']; autoReset: boolean };
  beams: WeakSet<THREE.Material>; exposure: number; skyGain: number; frame: number; cpu: number; bakeCpu: number; view: 'lit' | 'heat'; samplers: { units: number; name: string; programs: number }; samplersAt: number; drawFailed: boolean;
  /** Per character: how much of its light the picture shows (1, or less when the model says I cannot make it out: conceal()). */
  conceal: Map<number, { k: number; target: number }>;
  lampMats: THREE.Material[]; onRestore: () => void; restored: number;
  /** Debug rows that cost something (program scan, getError, tile counts): refreshed every 2 s, not on every call. */
  dbg: { at: number; bad: number; gl: number; tiles: string };
  /** Milliseconds start() took, by part (debug row lightStartMs). */
  startMs: Record<string, number>;
}

/**
 * How much of a character's light the picture shows, from the viewer's side: the model's "A sees B" light test
 * (shared canSeeTarget without the sight line: B is lit enough for the distance, or within nearHeights of A's height,
 * or a giant). `r` = B's illumination / seeThreshold(distance). Seen: 1. Not seen: LOOK.conceal.floor x r^2, rising
 * to 1 over the last LOOK.conceal.band of the threshold, so a character steps out of the dark instead of popping.
 */
export function concealFactor(il: number, dist: number, viewerH: number, targetH: number): number {
  if (targetH >= CONFIG.light.giantVisibleHeight || dist <= CONFIG.exposure.nearHeights * viewerH) return 1;
  const r = il / seeThreshold(dist); if (r >= 1) return 1;
  const C = LOOK.conceal, t = Math.min(1, Math.max(0, (r - (1 - C.band)) / C.band));
  return C.floor * r * r + (1 - C.floor * r * r) * t * t * (3 - 2 * t);
}

export class Lighting implements GameSystem {
  readonly id = 'lighting';
  private m: Match | null = null;
  private focus = new THREE.Vector3(); private fwd = new THREE.Vector3(); private bulbAt = new THREE.Vector3(); private pose: Pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };

  start(g: GameCtx, init: MatchInit) {
    const world = g.world; if (!world) return; const T0 = performance.now(); const ms: Record<string, number> = {};
    const quality = g.quality, preset = LIGHTING[quality], renderer = g.renderer, scene = g.scene;
    // Venues (bar / gas / shop sign lights) arrive with Build 6: its generator is a stub today, so the list is empty HERE AND ON THE SERVER.
    // Whoever lands it must pass the same list on both sides in the same commit, or the picture and the visibility rule part ways.
    const venues: Venue[] = [];
    if (init.ws === undefined) console.warn('[lighting] MatchInit.ws is missing: this client draws the lights of seed 0. If the server picks another seed, the picture and the visibility rule disagree.');
    const lights = generateStaticLights(world, venues, init.ws ?? 0); ms.lights = performance.now() - T0; const field = new LightField(world, lights);
    const u = makeUniforms(16, 8, 8); const tex = new FieldTextures(renderer, field, world, g.destroyed); ms.fieldAndTextures = performance.now() - T0 - ms.lights;
    const mats = new LitMaterials(u, tex.uniforms as unknown as Record<string, { value: unknown }>, { dyn: preset.dynLights, lamps: preset.lamps, occ: preset.occluders }, renderer);

    // The v1 lights (hemisphere, moon, spot pool, interior and flash point lights) are not in the model: off, and back on in dispose.
    const hidden: THREE.Object3D[] = []; const moonDir = new THREE.Vector3(-0.45, 0.62, -0.64).normalize();
    for (const o of scene.children) {
      if ((o as THREE.Light).isLight && o.visible) { if ((o as THREE.DirectionalLight).isDirectionalLight && o.position.lengthSq() > 0) moonDir.copy(o.position).normalize(); o.visible = false; hidden.push(o); }
      else if (o.name === 'city-sky' && o.visible) { o.visible = false; hidden.push(o); }
    }
    const saved = { shadows: renderer.shadowMap.enabled, shadowType: renderer.shadowMap.type, toneMapping: renderer.toneMapping, exposure: renderer.toneMappingExposure, fog: (scene.fog as THREE.FogExp2 | null)?.color.clone() ?? new THREE.Color(), background: scene.background, environment: scene.environment, autoReset: renderer.info.autoReset };
    const sky = new NightSky(scene, moonDir); const post = new Post(renderer, preset);
    const dyn = new DynamicLights(scene, u, preset, lights); const moon = new MoonShadows(scene, moonDir, preset.moonCascades, preset.moonMap);
    // m.dyn is replaced when the quality changes: the api reads it through `m`, never through a captured copy
    const api: LightingApi = {
      g, scene, field, lights, bloomThreshold: LOOK.bloom.threshold, radianceScale: Math.PI * LOOK.scale,
      lightsInTile: (ix, iz) => m.dyn.lightsInTile(ix, iz),
      dynamicLights: () => m.dyn.list, dynamicCount: () => m.dyn.n,
      illumination: (x, y, z) => illuminationAt(x, y, z, field, m.dyn.list, m.dyn.n, world, g.destroyed, CONFIG.light.ambient),
      concealOf: () => 1,
      lit: (mat, surface = 'prop', inside = false) => { mats.apply(mat, surface, inside); return mat; },
      litObject: (root, surface = 'prop', inside = false) => { root.traverse((o) => { const x = (o as THREE.Mesh).material; if (!x) return; if (Array.isArray(x)) for (const mat of x) mats.apply(mat, surface, inside); else mats.apply(x, surface, inside); o.receiveShadow = true; }); return root; },
      // the dressing appears a piece at a time over the first seconds; compiling its programs up front keeps those frames from stalling (seconds each in software rendering)
      warm: (root) => (m.post.supported && !m.drawFailed ? m.post.warm(renderer, root, scene, g.camera) : renderer.compileAsync(root, g.camera, scene)).then(() => undefined, () => undefined),
    };
    api.concealOf = (id) => m.conceal.get(id)?.k ?? 1;
    const m: Match = this.m = { g, preset, quality, lights, field, bake: new BakeScheduler(field, world.radius), tex, u, mats, dyn, moon, sky, post, api, moonDir, hidden, saved,
      beams: new WeakSet(), exposure: 1, skyGain: 1, frame: 0, cpu: 0, bakeCpu: 0, view: 'lit', samplers: { units: 0, name: '', programs: 0 }, samplersAt: 0, drawFailed: false,
      conceal: new Map(), lampMats: [], restored: 0, dbg: { at: -1e9, bad: 0, gl: 0, tiles: '' }, startMs: ms,
      onRestore: () => this.contextRestored() };
    renderer.domElement.addEventListener('webglcontextrestored', m.onRestore);

    u.drMoonDir.value.copy(moonDir); scene.background = new THREE.Color();
    this.applyLook(m); this.applyRenderer(m);
    g.onMaterial('lighting', (mat, kind) => this.material(mat, kind));
    scene.traverse((o) => { const x = (o as THREE.Mesh).material; for (const mat of Array.isArray(x) ? x : x ? [x] : []) if (isLit(mat) && !mats.has(mat)) mats.apply(mat, 'prop'); });   // lit things Game does not report (debris): without this they would be black
    let t = performance.now(); ms.materials = t - T0 - ms.lights - ms.fieldAndTextures;
    dressing.start(api); ms.dressing = performance.now() - t; t = performance.now(); exposure.start(api); ms.exposure = performance.now() - t;
    ms.total = performance.now() - T0; m.startMs = ms;
  }

  /** Everything that comes from LOOK and never changes during a match (the model's ambient split into sky and moon, never more than CONFIG.light.ambient on any surface). */
  private applyLook(m: Match) {
    const u = m.u, A = LOOK.ambient, S = Math.PI * LOOK.scale, amb = CONFIG.light.ambient * S, scene = m.g.scene;
    u.drSky.value.set(...A.skyTint).multiplyScalar(amb * A.sky); u.drAmbIn.value.set(...A.skyTint).multiplyScalar(amb * A.indoor * 0.8);
    u.drMoonCol.value.set(...A.moonTint).multiplyScalar(amb * A.moon);
    u.drParams.value.set(CONFIG.light.field.maxLum * S, CONFIG.light.heightFadeRef, LOOK.shaping, LOOK.scatter); u.drModel.value.set(CONFIG.light.ambient, 1 / S, 0, 0);
    u.drLook.value.set(LOOK.wall.from, 1 / LOOK.wall.len, LOOK.cityLift, LOOK.glass); u.drLook2.value.set(LOOK.windowGlow, LOOK.wall.albedo, LOOK.ceiling, 0); u.drRoad.value.set(LOOK.road.damp, LOOK.road.wet, LOOK.road.grain, 0); u.drRoof.value.set(...LOOK.roof); u.drFog.value.x = LOOK.fog.thin;
    m.sky.applyLook(); m.post.applyLook(); this.applySkyGain(m);
  }

  /** Sky dome, fog and background follow m.skyGain (LOOK.exposure.sky): the fog colour is the sky at the horizon, so the three move together. No allocation. */
  private applySkyGain(m: Match) {
    const k = m.skyGain, F = LOOK.fog.color, scene = m.g.scene;
    if (scene.fog) (scene.fog as THREE.FogExp2).color.setRGB(F[0] * k, F[1] * k, F[2] * k, THREE.LinearSRGBColorSpace);
    (scene.background as THREE.Color).setRGB(F[0] * k, F[1] * k, F[2] * k, THREE.LinearSRGBColorSpace); m.sky.setGain(k);
  }

  /** Renderer state that depends on the preset. */
  private applyRenderer(m: Match) {
    const r = m.g.renderer, p = m.preset;
    r.shadowMap.enabled = p.moonCascades > 0 || p.spotShadows > 0; r.shadowMap.type = p.moonSoft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    m.g.scene.environment = p.env ? m.sky.env ?? m.sky.bakeEnv(r) : null; if (!p.env) m.sky.disposeEnv();
    if (m.post.supported) { r.toneMapping = THREE.NoToneMapping; r.info.autoReset = false; setSceneDrawer(this.draw); }
    else { r.toneMapping = LOOK.toneMap === 'agx' ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping; }   // no float targets: tone map in the materials, no bloom
  }

  private material(mat: THREE.Material, kind: MaterialKind) {
    const m = this.m; if (!m) return;
    const surface = surfaceOf(mat, kind);
    // v1's ceiling-lamp box in every built interior (dark rooms too, and never on one of the model's lamps): not drawn; the dressing hangs fixtures at the model's interior lamps
    if (mat.name === 'city-lamp') { if (mat.visible) { mat.visible = false; m.lampMats.push(mat); } return; }
    if (!m.mats.apply(mat, surface, surface === 'interior' || mat.userData?.drInside === true)) return;
    const std = mat as THREE.MeshStandardMaterial;
    if (surface === 'interior') std.emissiveIntensity = 0;   // v1 gave rooms a constant glow; a room is now as bright as its lamps
    if (surface === 'character' && std.isMeshStandardMaterial && std.roughnessMap && std.normalMap) {   // the clay body
      const rough = std.roughness, glow = std.emissiveIntensity; std.roughness = LOOK.clay.rough; std.emissiveIntensity = glow * LOOK.characterGlow;
      m.mats.onRestore(mat, () => { std.roughness = rough; std.emissiveIntensity = glow; });
    }
  }

  /** Installed in passes.ts: draws the scene as the lit frame. Never throws: on an error it uninstalls itself and Game's plain render takes over. */
  private draw = (renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) => {
    const m = this.m;
    if (!m || m.drawFailed || m.g.systems.isOff('lighting')) { setSceneDrawer(null); renderer.info.autoReset = true; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.render(scene, camera); return; }
    renderer.info.reset();
    try { m.post.render(renderer, scene, camera, m.exposure); }
    catch (e) { m.drawFailed = true; console.error('[lighting] the lit frame failed; drawing without post from now on:', e); renderer.setRenderTarget(null); renderer.render(scene, camera); }
  };

  event(g: GameCtx, e: GameEvent) {
    const m = this.m; if (!m) return;
    if (e.k === 'shot' && e.w >= 0) m.dyn.shot(e.i);
    else if (e.k === 'destroy') { m.field.invalidate(e.b); m.tex.invalidate(e.b); }   // its lamps go dark and its walls stop casting: the tiles around it leave the screen NOW and are baked again
  }
  snapshot(_g: GameCtx, s: Snapshot) { if (this.m) exposure.snapshot(this.m.api, s); }
  hud(_g: GameCtx, h: HudSlices) { if (this.m) exposure.hud(this.m.api, h); }

  lateUpdate(g: GameCtx, dt: number) {
    const m = this.m; const world = g.world; if (!m || !world) return;
    const t0 = performance.now(); const p = m.preset, me = g.me, cam = g.camera, h = Math.max(0.05, me.h); m.frame++;
    // 1. the field: bake a little, upload what finished
    const lod = Math.max(p.fieldLod, lodForHeight(h)) as 0 | 1 | 2;
    m.bake.step(me.x, me.z, lod, g.destroyed, p.bakeMs, p.near0); m.tex.update(me.x, me.z, lod, p.uploads, p.uploadMs);
    const t1 = performance.now();
    // 2. the model's dynamic lights, the lamps around me and the bodies that shadow them
    m.dyn.update(g, cam.position);
    const here = world.buildingAt(me.x, me.z, g.destroyed); const room = here && here.doorEdges ? here.id : -1;
    if (m.frame % 4 === 1) m.dyn.lamps(me.x, h * 0.6, me.z, room, g.destroyed);
    // 3. each character: is it indoors, does it hold a lit bulb, can I make it out, does it take shadows
    const snap = g.latest(); const S = Math.PI * LOOK.scale, t = LOOK.tint.bulb, G = CONFIG.light.giantVisibleHeight, k = LOOK.ambient.moonTint;
    const iSee = snap ? g.playerPose(g.you, this.pose) : false; const ay = this.pose.y + h * 0.92, ax = this.pose.x, az = this.pose.z;
    const tick = Math.floor(g.renderTime() * CONFIG.tickRate / 1000), listed = exposure.listed();
    if (snap) for (const ps of snap.p) {
      const c = g.character(ps.i); if (!c) continue; const pos = c.group.position; const b = world.buildingAt(pos.x, pos.z, g.destroyed); const inside = b && b.doorEdges ? 1 : 0;
      const bulb = m.dyn.bulbOf(ps.i), own = bulb ? CONFIG.light.bulb.self * S : 0;
      // a giant counts as lit: drawn as moonlit clay at the same apparent brightness at any exposure (the camera's exposure would otherwise blow it out)
      const tall = LOOK.giant.lit * S * Math.min(1, Math.max(0, (ps.h / G - LOOK.giant.from) / (1 - LOOK.giant.from))) / Math.max(1, m.exposure);
      if (bulb) c.weaponPoint('light', this.bulbAt);
      let st = m.conceal.get(ps.i); if (!st) { st = { k: 1, target: 1 }; m.conceal.set(ps.i, st); }
      if (ps.i === g.you || !iSee || !(ps.f & F.alive)) st.target = 1;
      else if ((m.frame + ps.i) % 6 === 0) {   // the model's light test from my eye, every sixth frame per character
        const fired = m.dyn.lastShot(ps.i), exposed = (fired >= 0 && tick - fired < exposureTicks('muzzle')) || listed.includes(ps.i);
        const il = exposed ? 1 : actorIllumination(ps.i, pos.x, pos.y, pos.z, ps.h, bulb, m.field, m.dyn.list, m.dyn.n, world, g.destroyed, CONFIG.light.ambient);
        const d = Math.hypot(pos.x - ax, pos.y + ps.h * 0.5 - ay, pos.z - az);
        st.target = concealFactor(il, d, h, ps.h);
      }
      st.k += (st.target - st.k) * Math.min(1, dt * 5);
      for (const mat of c.materials) {
        const o = m.mats.own(mat); if (!o) continue;
        o.drInside.value = inside; o.drOwn.value.set(t[0] * own, t[1] * own, t[2] * own); o.drTall.value.set(k[0] * tall, k[1] * tall, k[2] * tall); o.drHide.value = st.k;
        if (bulb) o.drOwnAt.value.set(this.bulbAt.x, this.bulbAt.y, this.bulbAt.z, ps.h * 0.9); else o.drOwnAt.value.w = 0;
      }
      if (m.frame % 30 === 2) c.group.traverse(receive);
    }
    if (m.frame % 30 === 3) { const kids = g.scene.children; for (let i = 0; i < kids.length; i++) dimBeam(kids[i], kids[i + 1], m.beams); }
    // 4. the moon's shadow around me, a little ahead of where the camera looks (cars, trees and rubble cast only for a small player)
    const small = h < LOOK.cascade.smallUpTo; if (small !== casters.small) { casters.small = small; g.scene.traverse((o) => { const x = (o as THREE.Mesh).material as THREE.Material | undefined; if (x && !Array.isArray(x) && SMALL_CASTERS.has(x.name)) o.castShadow = small; }); }
    cam.getWorldDirection(this.fwd); const fl = Math.hypot(this.fwd.x, this.fwd.z) || 1;
    m.moon.update(this.focus.set(me.x, 0, me.z), this.fwd.x / fl, this.fwd.z / fl, h, Math.min(world.radius * 1.1, Math.max(60, cam.far * 0.9)));
    // 5. sky, fog, exposure
    m.sky.update(cam); m.u.drFog.value.y = 1 / (LOOK.fog.height * Math.max(2, cam.position.y));
    m.exposure += (exposureFor(cam.position.y) - m.exposure) * Math.min(1, dt * 3);
    const gain = Math.pow(m.exposure, -LOOK.exposure.sky); if (Math.abs(gain - m.skyGain) > 0.002) { m.skyGain = gain; this.applySkyGain(m); }
    if (!m.post.supported) g.renderer.toneMappingExposure = m.exposure;
    dressing.update(m.api, dt); exposure.update(m.api, dt);
    const t2 = performance.now(); m.bakeCpu += (t1 - t0 - m.bakeCpu) * 0.1; m.cpu += (t2 - t1 - m.cpu) * 0.1;
  }

  quality(g: GameCtx, q: Quality) {
    const m = this.m; if (!m || q === m.quality) return;
    const p = m.preset = LIGHTING[q]; m.quality = q;
    m.dyn.dispose(); m.moon.dispose();
    m.dyn = new DynamicLights(g.scene, m.u, p, m.lights); m.moon = new MoonShadows(g.scene, m.moonDir, p.moonCascades, p.moonMap);
    m.post.configure(p); this.applyRenderer(m);
    m.mats.setOptions({ dyn: p.dynLights, lamps: p.lamps, occ: p.occluders });   // light counts and shadow type are compiled into the programs
  }

  /** The WebGL context came back: every GPU texture is empty. Upload the field again, redraw every shadow map, re-make the sky's environment map. */
  private contextRestored() {
    const m = this.m; if (!m) return; m.restored++;
    m.tex.restore(); for (const l of m.moon.lights) l.shadow.needsUpdate = true;
    if (m.preset.env) { m.sky.forgetEnv(); m.g.scene.environment = m.sky.bakeEnv(m.g.renderer); }
    m.mats.refresh(); console.warn('[lighting] WebGL context restored: the light field is being uploaded again');
  }

  /**
   * Capture scripts and benchmarks only: bake and upload everything in reach of the player NOW, for at most `maxMs`
   * (it blocks). The game never calls this; in play the field fills in a few milliseconds per frame. `near` skips
   * the whole-map stage. Returns true when nothing was left to do.
   */
  settle(maxMs = 4000, near = true): boolean {
    const m = this.m; if (!m) return true; const g = m.g, me = g.me, t0 = performance.now();
    const lod = Math.max(m.preset.fieldLod, lodForHeight(Math.max(0.05, me.h))) as 0 | 1 | 2;
    for (;;) {
      m.bake.step(me.x, me.z, lod, g.destroyed, 30, m.preset.near0); m.tex.update(me.x, me.z, lod, 64);
      const idle = m.bake.stage < 0 || (near && m.bake.stage === m.bake.stages - 1);
      if (idle && m.tex.pending === 0) return true;
      if (performance.now() - t0 > maxMs) return false;
    }
  }

  /**
   * Debug and capture scripts only: change LOOK values while a match runs (`{ scale: 1.2, wall: { len: 5 } }`, one
   * level of nesting) and apply them. Whoever tunes the look tries numbers with this and then writes them into
   * client/src/config/lighting.ts. Returns the values now in force for the keys given.
   */
  tune(patch: Record<string, unknown>): Record<string, unknown> {
    const m = this.m; const L = LOOK as unknown as Record<string, unknown>; const out: Record<string, unknown> = {};
    for (const k of Object.keys(patch)) {
      if (!(k in L)) continue; const v = patch[k];
      if (v && typeof v === 'object' && !Array.isArray(v) && L[k] && typeof L[k] === 'object') Object.assign(L[k] as object, v); else L[k] = v;
      out[k] = L[k];
    }
    if (m) { this.applyLook(m); if (m.preset.env && ('sky' in patch || 'fog' in patch)) m.g.scene.environment = m.sky.bakeEnv(m.g.renderer); }
    return out;
  }

  /** 'heat' = false colours of the model's illumination per pixel (black < 0.05, blue < 0.12, violet < 0.3, amber < 0.45, white beyond: the bands of tools/lighting/render.ts --mode=heat). */
  setView(view: 'lit' | 'heat') { const m = this.m; if (!m) return; m.view = view; m.u.drView.value = view === 'heat' ? 1 : 0; m.post.debugView = view === 'heat'; }

  debug(g: GameCtx, out: Record<string, unknown>) {
    const m = this.m; if (!m) return; const now = performance.now(), D = m.dbg;
    // The minimap asks for these rows several times a second in normal play: what costs (a scan of every program, a
    // gl.getError round trip, counting the far map's tiles) is refreshed every 2 s and cached.
    if (now - D.at > 2000) {
      D.at = now; m.samplers = fattestProgram(g.renderer); m.samplersAt = now;
      let bad = 0; for (const p of g.renderer.info.programs ?? []) { const d = (p as unknown as { diagnostics?: { runnable: boolean } }).diagnostics; if (d && !d.runnable) bad++; }
      D.bad = bad; D.gl = g.renderer.getContext().getError(); D.tiles = `1m ${m.tex.shown(0)}  2m ${m.tex.shown(1)}  4m ${m.tex.shown(2)}`;
    }
    const bad = D.bad;
    out.light = `${m.quality}${m.post.supported ? '' : ' (no float target: no bloom)'}${m.view === 'heat' ? ' HEAT VIEW' : ''}`;
    out.lightTiles = `${D.tiles}  waiting ${m.tex.pending}`;
    out.lightBake = `${m.bake.raysFrame} rays ${m.bake.msFrame.toFixed(2)} ms (${m.bake.usPerRay.toFixed(1)} us/ray) stage ${m.bake.stage}`;
    out.lightShadows = `moon ${m.moon.drawn}/${m.moon.lights.length}${m.moon.parked ? ` (${m.moon.parked} not needed at this size)` : ''} cones ${m.dyn.shadowed}/${m.dyn.spots.length}`;
    out.lightDyn = `${m.dyn.n} in model: ${m.dyn.shadowed} shadowed, ${m.dyn.listed} listed (wall-masked, ${m.dyn.maskRays} rays), ${m.dyn.dropped} dropped; lamps ${m.dyn.lampCount}, bodies ${m.dyn.occCount}`;
    out.lightSamplers = `${m.samplers.units}/${MAX_SAMPLERS} ${m.samplers.name}${m.samplers.units > MAX_SAMPLERS ? '  OVER THE LIMIT: that program cannot link' : ''}`;
    out.lightCpuMs = +(m.cpu + m.bakeCpu).toFixed(3);   // this system's lateUpdate, smoothed: lightBakeMs of it is the field (bake + upload, zero once the surroundings are baked)
    out.lightBakeMs = +m.bakeCpu.toFixed(3); out.lightRestMs = +m.cpu.toFixed(3);
    // plain numbers for scripts
    out.lightRays = m.bake.raysFrame; out.lightPending = m.tex.pending; out.lightSamplerUnits = m.samplers.units; out.lightPrograms = m.samplers.programs; out.lightShaderErrors = bad;
    out.lightGlError = D.gl; out.lightRestored = m.restored; out.lightStartMs = m.startMs; out.lightExposure = +m.exposure.toFixed(3); out.lightPasses = m.post.passes; out.lightPatched = m.mats.size;
  }

  dispose(g: GameCtx) {
    const m = this.m; if (!m) return; this.m = null; const r = g.renderer, s = m.saved;
    try { dressing.dispose(m.api); } catch (e) { console.error('[lighting] dressing.dispose', e); }
    try { exposure.dispose(m.api); } catch (e) { console.error('[lighting] exposure.dispose', e); }
    setSceneDrawer(null); g.onMaterial('lighting', null); r.domElement.removeEventListener('webglcontextrestored', m.onRestore);
    for (const mat of m.lampMats) mat.visible = true;
    if (!casters.small) { casters.small = true; g.scene.traverse((o) => { const x = (o as THREE.Mesh).material as THREE.Material | undefined; if (x && !Array.isArray(x) && SMALL_CASTERS.has(x.name)) o.castShadow = true; }); }
    m.mats.dispose(); m.dyn.dispose(); m.moon.dispose(); m.sky.dispose(); m.post.dispose(); m.tex.dispose();
    for (const o of m.hidden) o.visible = true;
    r.shadowMap.enabled = s.shadows; r.shadowMap.type = s.shadowType; r.toneMapping = s.toneMapping; r.toneMappingExposure = s.exposure; r.info.autoReset = s.autoReset;
    if (g.scene.fog) (g.scene.fog as THREE.FogExp2).color.copy(s.fog);
    g.scene.background = s.background; g.scene.environment = s.environment;
  }
}

function receive(o: THREE.Object3D) { if ((o as THREE.Mesh).isMesh) o.receiveShadow = true; }
/** The v1 beam cones (Effects.ts Beam: an additive, unlit cone per flashlight and per vehicle) are kept as a faint shaft; the light on the world now comes from the model's cone. */
function dimBeam(o: THREE.Object3D, next: THREE.Object3D | undefined, seen: WeakSet<THREE.Material>) {
  const mesh = o as THREE.Mesh; const mat = mesh.material as THREE.MeshBasicMaterial | undefined;
  if (!mesh.isMesh || !mat || !mat.isMeshBasicMaterial || mat.blending !== THREE.AdditiveBlending || mesh.geometry?.type !== 'ConeGeometry' || seen.has(mat)) return;
  seen.add(mat); mat.opacity = LOOK.beamOpacity;
  const glow = next as THREE.Sprite | undefined;   // Beam adds its glow sprite right after its cone
  if (glow?.isSprite && glow.material.blending === THREE.AdditiveBlending) glow.material.opacity = LOOK.beamGlow;
}
