/**
 * The things that make the model's lights readable in the world (Build 1, dressing):
 *   fixtures.ts  a lamp post under every street lamp, a bracket or a shopfront canopy at every door lamp, a pendant at
 *                every ceiling lamp of the rooms the player can be in, glowing heads exactly where the lights are,
 *                lit signs over some lit shops, damp patches near some lamps; far lamps as points of light
 *   surface.ts   lit window glass on the buildings lit tonight; kerbs, gutters and lane paint
 *   plan.ts      where all of it goes, read from the model's light list and the map (pure, tested)
 *   geometry.ts  shapes (prop kit posts and neon, a few boxes) and the three unlit materials (heads, glass, neon)
 *   presets.ts   per-quality numbers and the reach of each layer for the player's height
 *
 * THE RULE: a fitting may GLOW (emissive, bloom: see LightingApi.bloomThreshold) but may not cast light. Light on the
 * world comes only from api.lights (the list the server has too). Every lamp head here is centred on a StaticLight;
 * nothing here adds a light, and every lit surface here goes through api.lit (it takes the model's light like the
 * city does).
 *
 * Scale: what is drawn and how far follows the player's height (presets.ts reachFor): a six-inch player sees kit posts
 * and kerbs up close; a 39 m giant stand-in posts over a kilometre and no kerbs; over 60 m every lamp is a point of light.
 * Cost per frame: no allocation in update() once everything is built; the planning, sector building and refills run
 * under time budgets (about 1 ms, 1.5 ms). Statistics for scripts: scene object 'dressing', userData.stats.
 * Everything created here is released in dispose(); renderer.info.memory returns to the same counts match after match.
 */
import * as THREE from 'three';
import type { LightingApi } from '../api';
import { LitFacts, RoadIndex } from './plan';
import { Fixtures, spiral } from './fixtures';
import { lampShape, type LampShape } from './geometry';
import { CONFIG } from '@dr/shared';
import { Surfaces } from './surface';
import { DRESS, reachFor, type Reach } from './presets';

interface State { api: LightingApi; root: THREE.Group; roads: RoadIndex; facts: LitFacts | null; fx: Fixtures | null; arm: LampShape | null; post: LampShape | null; warm: boolean; surf: Surfaces | null; compiled: 0 | 1 | 2; reach: Reach; cpu: number; maxCpu: number; frames: number; stats: Record<string, unknown>; init: Record<string, number> }
let st: State | null = null;
/** Main-thread milliseconds the dressing may take in one frame, all stages together (the build steps check the clock between pieces; one piece is the smallest step). */
const FRAME_MS = 1.5;

/** The match started: the field and the light list exist, nothing is baked yet. Only an empty index is made here; the rest is built over the first frames. */
export function start(api: LightingApi): void {
  const world = api.g.world; if (!world) return;
  const root = new THREE.Group(); root.name = 'dressing'; api.scene.add(root);
  st = { api, root, roads: new RoadIndex(world), facts: null, fx: null, arm: null, post: null, warm: false, surf: null, compiled: 0, reach: { detail: 0, posts: 0, doors: 0, puddles: 0, street: 0, rooms: 0 }, cpu: 0, maxCpu: 0, frames: 0, stats: {}, init: {} };
  root.userData.stats = st.stats; st.stats.initMs = st.init;
}

/** Every frame, after the lighting system has updated its uniforms. dt in seconds. */
export function update(api: LightingApi, dt: number): void {
  const s = st; if (!s || s.api !== api) return; const g = api.g, world = g.world; if (!world) return;
  const t0 = performance.now();
  if (!s.roads.done) { while (!s.roads.step(60) && performance.now() - t0 < FRAME_MS); }   // a few frames for Boise's 5,015 roads
  else if (!s.facts || !s.facts.done) { s.facts ??= new LitFacts(world, api.lights, false); while (!s.facts.step(400) && performance.now() - t0 < FRAME_MS); s.init.facts = Math.max(s.init.facts ?? 0, +(performance.now() - t0).toFixed(2)); }
  else if (!s.arm) { s.arm = lampShape('arm', CONFIG.light.street.height); s.init.arm = +(performance.now() - t0).toFixed(2); }
  else if (!s.post) { s.post = lampShape('post', CONFIG.light.street.height); s.init.post = +(performance.now() - t0).toFixed(2); }
  else if (!s.warm) { spiral(); s.warm = true; s.init.spiral = +(performance.now() - t0).toFixed(2); }
  else if (!s.fx) { s.fx = new Fixtures(api, s.roads, s.facts, s.arm, s.post); s.init.fixtures = +(performance.now() - t0).toFixed(2); }
  else if (!s.surf) { s.surf = new Surfaces(api, world, s.roads, s.facts); s.init.surfaces = +(performance.now() - t0).toFixed(2); }
  else if (s.compiled !== 2) {   // compile every dressing program before anything of it is shown (one stall here instead of one per new kind of piece later)
    if (s.compiled === 0) {
      s.compiled = 1; const fx = s.fx, w = s.surf.warmers(), neon = fx.neonWarmer(); w.root.add(neon); fx.group.visible = false; const t = performance.now();
      void Promise.all([api.warm(fx.group), api.warm(w.root)]).then(() => { w.geo.dispose(); neon.geometry.dispose(); neon.dispose(); if (st !== s) return; fx.group.visible = true; s.compiled = 2; s.init.compileMs = +(performance.now() - t).toFixed(1); });
    }
  }
  else {
    const me = g.me, h = Math.max(0.05, me.h), R = reachFor(h, DRESS[g.quality], s.reach), fog = g.scene.fog as THREE.FogExp2 | null;
    const view = fog && fog.density > 0 ? 1.75 / fog.density : 2000;   // Game's view range (fog density = 1.75 / view range)
    s.fx.update(dt);
    s.surf.update(me.x, me.z, view, DRESS[g.quality].street ? R.street : 0, Math.max(0.25, FRAME_MS - (performance.now() - t0)));   // one budget for the frame: what the fixtures took, the surfaces do not get
  }
  const ms = performance.now() - t0; s.frames++; s.cpu += (ms - s.cpu) * 0.1; if (s.frames > 60) s.maxCpu = Math.max(s.maxCpu * 0.995, ms);
  if (s.frames % 15 === 0) {
    const o = s.stats, f = s.fx?.stats, u = s.surf?.stats;
    o.ready = !!s.surf; o.cpuMs = +s.cpu.toFixed(3); o.cpuMaxMs = +s.maxCpu.toFixed(2); o.reach = { ...s.reach };
    if (f) Object.assign(o, { instances: f.instances, fixtureDraws: f.draws, fixtureTris: Math.round(f.tris), signs: f.signs, farPoints: f.points, planned: f.planned, tilesPlanned: f.tiles, poolsFull: f.full, assembleMs: +f.assembleMs.toFixed(2), assemblies: f.assemblies, planMs: +f.planMs.toFixed(3), peakMs: { plan: +f.peak.plan.toFixed(2), word: +f.peak.word.toFixed(2), asm: +f.peak.asm.toFixed(2), surf: +(s.surf?.stats.buildMs ?? 0).toFixed(2) } });
    if (u) Object.assign(o, { sectors: u.sectors, sectorsBuilt: u.built, surfaceDraws: u.draws, surfaceTris: u.tris, sectorBuildMs: +u.buildMs.toFixed(2), litBuildings: u.windowsBuildings });
    o.draws = (f?.draws ?? 0) + (u?.draws ?? 0); o.tris = Math.round((f?.tris ?? 0) + (u?.tris ?? 0));
  }
}

/** The match ended: release every geometry, material and texture made here. */
export function dispose(api: LightingApi): void {
  const s = st; if (!s || s.api !== api) return; st = null;
  if (s.fx) s.fx.dispose(); else for (const l of [s.arm, s.post]) if (l) { l.metal.dispose(); l.simple.dispose(); }
  s.surf?.dispose(); s.root.removeFromParent();
}
