/**
 * Repeatable scenes for benchmarks and before/after captures.
 *
 * A scene is a place, a body size and a camera pose derived from the map itself, so every build of the game is
 * measured and photographed from exactly the same spots. Used by tools/bench/graphics.mjs, tools/capture/capture.mjs
 * and the desktop app's --bench flag (window.__dr.bench).
 * Needs a running match on a server started with DEBUG_HOOKS=1: scenes move the player with the test-only
 * teleport / grow commands, which a normal server ignores.
 */
import { heightForKills } from '@dr/shared';
import { game } from './instance';
import { net } from '../network/net';
import { hud } from './store';
import { perf, PerfStats } from './perf';
import { settings } from '../config/settings';

export interface Scene { name: string; what: string; kills: number; x: number; z: number; yaw: number; pitch: number; taxi?: boolean; flashlight?: boolean }
export interface SceneResult extends PerfStats { scene: string; what: string; height: number; draws: number; tris: number; chunks: number; skipped?: string }
export interface Place { door: { x: number; z: number; nx: number; nz: number }; building: string; facing: number; street: { x: number; z: number; yaw: number } }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const g = () => game as any;

/** The reference spot: the restaurant with a door nearest the centre of the map, plus a service road well away from it. */
export function place(): Place {
  const w = g().world; if (!w) throw new Error('no world loaded - start a match first');
  let best: { d: number; b: { name?: string } } | null = null;
  for (const b of w.buildings) { if (!b.doorEdges || b.cat !== 'restaurant') continue; const d = Math.hypot(b.cx, b.cz); if (!best || d < best.d) best = { d, b }; }
  if (!best) throw new Error('map has no enterable restaurant');
  const dr = w.getInterior(best.b).doors[0];
  let street = { d: 0, x: 0, z: 0, yaw: 0 };
  for (const r of w.map.roads) {
    if (r.c !== 'service') continue; const i = Math.floor(r.p.length / 4) * 2; const x = r.p[i], z = r.p[i + 1]; const d = Math.hypot(x, z); if (d < 60) continue;
    if (!street.d || d < street.d) street = { d, x, z, yaw: Math.atan2(-(r.p[i + 2] - x || 1), -(r.p[i + 3] - z || 0)) };
  }
  return { door: { x: dr.x, z: dr.z, nx: dr.nx, nz: dr.nz }, building: best.b.name ?? '', facing: Math.atan2(dr.nx, dr.nz), street };
}

export function scenes(): Scene[] {
  const p = place(); const d = p.door; const out = (m: number) => ({ x: d.x + d.nx * m, z: d.z + d.nz * m });
  return [
    { name: 'taxi-spawn', what: 'in the starter taxi where the match put it, headlights on', kills: 0, x: 0, z: 0, yaw: NaN, pitch: -0.12, taxi: true },
    { name: 'storefront-6in', what: `six inches tall on the pavement outside ${p.building || 'a restaurant'}, facing its door`, kills: 0, ...out(3.5), yaw: p.facing, pitch: 0.12 },
    { name: 'interior-6in', what: 'six inches tall just inside that door, looking in', kills: 0, ...out(-2.2), yaw: p.facing, pitch: 0.12 },
    { name: 'street-1m', what: '1.2 m tall (3 kills) in the street outside, looking along it', kills: 3, ...out(6), yaw: p.facing + Math.PI / 2, pitch: 0.02 },
    { name: 'storefront-1m', what: '1.2 m tall, facing the storefront', kills: 3, ...out(6), yaw: p.facing, pitch: 0.05 },
    { name: 'flashlight-1m', what: '1.2 m tall, tactical flashlight on, looking along the street', kills: 3, ...out(6), yaw: p.facing + Math.PI / 2, pitch: -0.02, flashlight: true },
    { name: 'service-road-1m', what: '1.2 m tall on a service road away from the centre', kills: 3, x: p.street.x, z: p.street.z, yaw: p.street.yaw, pitch: 0 },
    { name: 'giant-19m', what: '19.5 m tall (7 kills) over downtown', kills: 7, x: -40, z: 60, yaw: 2.4, pitch: -0.1 },
    { name: 'giant-156m', what: '156 m tall (10 kills), the whole skyline in view', kills: 10, x: -40, z: 60, yaw: 2.4, pitch: -0.25 },
  ];
}

/** Put the local player into a scene and wait for the world around it to load. Resolves false if the scene cannot be entered right now. */
export async function goto(name: string, settleMs = 3000): Promise<boolean> {
  const s = scenes().find((x) => x.name === name); if (!s) throw new Error('unknown scene ' + name);
  const G = g(); G.input.enabled = true; G.input.locked = true; hud.pointerLocked = true; // behave as "playing" without needing pointer lock
  net.send({ t: 'dbg', c: 'hp', a: 1e12 });
  if (hud.flash !== !!s.flashlight) net.send({ t: 'act', a: 'flash' });
  if (s.taxi) {
    if (!hud.inVehicle) return false;
    if (!hud.lights) net.send({ t: 'act', a: 'lights' });
    G.camPitch = s.pitch;
  } else {
    net.send({ t: 'dbg', c: 'grow', a: s.kills }); net.send({ t: 'dbg', c: 'tp', a: s.x, b: s.z });
    G.camYaw = s.yaw; G.camPitch = s.pitch;
  }
  await sleep(settleMs);
  if (!s.taxi) { G.camYaw = s.yaw; G.camPitch = s.pitch; await sleep(200); }
  return true;
}

export function environment() {
  const c = document.createElement('canvas').getContext('webgl2'); const ext = c?.getExtension('WEBGL_debug_renderer_info');
  return { renderer: ext && c ? String(c.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown', viewport: [innerWidth, innerHeight], pixelRatio: devicePixelRatio, quality: settings.quality, userAgent: navigator.userAgent };
}

/** Visit every scene (or the named ones), measure frame times in each, and return one row per scene. */
export async function run(opts: { seconds?: number; settleMs?: number; only?: string[] } = {}) {
  const seconds = opts.seconds ?? 5; const results: SceneResult[] = [];
  for (const s of scenes()) {
    if (opts.only && !opts.only.includes(s.name)) continue;
    const ok = await goto(s.name, opts.settleMs ?? 3000);
    const base = { scene: s.name, what: s.what, height: s.taxi ? heightForKills(0) : heightForKills(s.kills) };
    if (!ok) { results.push({ ...base, ...perf.stats(0), draws: 0, tris: 0, chunks: 0, skipped: 'not in a taxi' }); continue; }
    perf.reset(); await sleep(seconds * 1000);
    results.push({ ...base, ...perf.stats(), draws: hud.draws, tris: hud.tris, chunks: hud.chunks });
  }
  if (hud.flash) net.send({ t: 'act', a: 'flash' });
  return { environment: environment(), seconds, results };
}

/** Create a lobby, add bots and start a match through the normal protocol, without touching the menus. Resolves with the lobby code once the match is running. */
export async function quickStart(opts: { bots?: number; name?: string } = {}): Promise<string> {
  const until = async (fn: () => unknown, ms: number, what: string) => { const t0 = performance.now(); while (!fn()) { if (performance.now() - t0 > ms) throw new Error('timed out waiting for ' + what); await sleep(50); } };
  net.connect(); net.send({ t: 'create', name: opts.name ?? 'Bench' });
  await until(() => hud.lobby?.code, 15000, 'a lobby code');
  const n = Math.max(1, Math.min(3, opts.bots ?? 1));
  for (let i = 0; i < n; i++) net.send({ t: 'bot', add: true });
  await until(() => (hud.lobby?.players.length ?? 0) >= n + 1, 10000, 'the bots to join (does the server allow bots?)');
  net.send({ t: 'start' });
  await until(() => g().running && g().debugState().snap, 90000, 'the match to start');
  await sleep(1000);
  return hud.lobby!.code;
}

export const bench = { place, scenes, goto, run, environment, quickStart };
