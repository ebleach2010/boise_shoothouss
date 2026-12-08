/**
 * Build 1, exposure: what the player is TOLD about light. The lighting system calls the functions below.
 *   markers.ts  the "!" over exposed players the server says I may see (MeSnap.ex), held back to the render clock by
 *               buffer.ts and drawn depth-tested over the head
 *   self.ts     my own state: how lit I am (MeSnap.il) and how long I stay exposed (MeSnap.xp); the sting
 *   beams.ts    the model's flashlight cones, bulbs and muzzle flashes made visible (shaft, glow, flash sprite)
 * The HUD panel is client/src/ui/panels/lighting.tsx; it reads the one field written here (`exposure`).
 *
 * The server decides who is seen (server/src/gameplay/systems/light.ts fills MeSnap.il / xp / ex). Nothing here
 * guesses: without them (a server whose light system is off) this writes no HUD field and draws no marker.
 * api.illumination is not used for any of it.
 */
import { CONFIG, type Snapshot } from '@dr/shared';
import type { HudSlices } from '../../game/system';
import type { LightingApi } from '../api';
import { audio } from '../../audio/Audio';
import { ExposureBuffer } from './buffer';
import { Markers } from './markers';
import { ReadableLights } from './beams';
import { SelfLight, type ExposureCause } from './self';

/** The HUD field of this module: present once the server has sent MeSnap.il this match. */
export interface ExposureHud {
  il: number;                  // 0..15, MeSnap.il
  xp: number;                  // seconds of exposure left, one decimal; 0 = not exposed
  cause: ExposureCause;        // 'beam' = somebody's flashlight, 'shot' = my own muzzle flash, null when not exposed
}
declare module '../../game/system' { interface HudSlices { exposure?: ExposureHud } }

interface State { buf: ExposureBuffer; markers: Markers; lights: ReadableLights; self: SelfLight; hud: ExposureHud; ids: readonly number[]; cpu: number }
let st: State | null = null;
const NONE: readonly number[] = [];

/** The match started. */
export function start(api: LightingApi): void {
  if (st) dispose(api);
  st = { buf: new ExposureBuffer(), markers: new Markers(api.scene), lights: new ReadableLights(api), self: new SelfLight(), hud: { il: 0, xp: 0, cause: null }, ids: NONE, cpu: 0 };
}

/** Every snapshot: buffer MeSnap.ex by Snapshot.time; take il / xp as they come (they are about me, not drawn in the past). */
export function snapshot(_api: LightingApi, s: Snapshot): void {
  if (!st) return; const me = s.me; if (!me) return;
  // ex is omitted when empty: once the server has shown it sends the private block (il), every snapshot with `me` is a list, empty or not
  if (me.ex !== undefined || me.il !== undefined || st.self.known) st.buf.push(s.time, me.ex);
  if (st.self.apply(me.il, me.xp, performance.now())) audio.play('exposureSting');
}

/** Every frame after the camera is final. */
export function update(api: LightingApi, dt: number): void {
  if (!st) return; const t0 = performance.now();
  st.ids = st.buf.at(api.g.renderTime());
  st.markers.update(api.g, st.ids, Math.min(dt, 0.1));
  st.lights.update();
  st.cpu += (performance.now() - t0 - st.cpu) * 0.1;
  api.scene.userData.drExposureMs = st.cpu;   // this module's CPU per frame, smoothed: read by capture scripts until the system's debug hook calls debug()
}

/** The ids whose "!" the server lists for me at the render clock (empty without the server half). */
export function listed(): readonly number[] { return st ? st.ids : NONE; }

/** About 12 times a second. */
export function hud(_api: LightingApi, h: HudSlices): void {
  if (!st || !st.self.known) { h.exposure = undefined; return; }
  const left = st.self.remaining(performance.now()), o = st.hud;
  o.il = st.self.il; o.xp = left > 0 ? Math.max(0.1, Math.ceil(left * 10) / 10) : 0; o.cause = left > 0 ? st.self.cause : null;
  h.exposure = o;
}

/**
 * For the lighting system's `debug` hook (debug overlay, capture scripts): plain numbers. Not called by the system
 * yet; capture scripts read the scene objects named exposure-marker / exposure-beam / exposure-bulb / exposure-muzzle.
 */
export function debug(out: Record<string, unknown>): void {
  if (!st) return;
  out.exMarkers = st.markers.shown; out.exListed = st.ids.length; out.exHeld = st.buf.size;
  out.exBeams = st.lights.beams; out.exBulbs = st.lights.bulbsShown; out.exMuzzles = st.lights.muzzles;
  out.exCpuMs = +st.cpu.toFixed(3);
  out.exIl = st.self.known ? st.self.il : -1; out.exLeft = +st.self.remaining(performance.now()).toFixed(2); out.exStings = st.self.stings;
}

/** The match ended: release everything made here. */
export function dispose(api: LightingApi): void {
  if (!st) return; const s = st; st = null; delete api.scene.userData.drExposureMs;
  s.markers.dispose(); s.lights.dispose(); s.buf.clear(); s.self.reset();
}

/** Seconds a flashlight hit and a shot expose for (CONFIG.exposure), for the panel's words. */
export const EXPOSE_SECONDS = { beam: CONFIG.exposure.flashlightSeconds, shot: CONFIG.exposure.muzzleSeconds };
