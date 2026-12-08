/**
 * Shared set-up of the light system tests (light.test.ts, light.sizes.test.ts): a match with the light system and the
 * switch on, placing players, and finding dark / lit / walled-off spots on the real Boise map.
 */
import { CONFIG, LightField, actorIllumination, emptyInput, exposureTicks, seeThreshold, type World } from '@dr/shared';
import type { Match, MatchOpts, Player } from '../src/gameplay/match';
import { light, type LightSystem } from '../src/gameplay/systems/light';
import { arena, setSize } from './helpers';

export const EAST = Math.atan2(-1, 0);          // the yaw that faces +x (lights.ts: forward = (-sin yaw, -cos yaw))
export const MUZZLE = exposureTicks('muzzle'), FLASH = exposureTicks('flash');

/** A match with the light system, everyone on foot in an open spot, 1.7 m tall, protection off. */
export function litArena(n = 3, opts: MatchOpts = {}) {
  const t = arena(n, { ws: 4242, systems: [light()], ...opts });
  for (const p of t.ps) setSize(p, CONFIG.player.refHeight);           // ordinary people (a match starts everyone at 0.1524 m)
  const L = t.m.systems.get<LightSystem>('light')!;
  return { ...t, L };
}
/** Put a player somewhere, standing still, facing `yaw`, pitch 0. */
export function place(p: Player, x: number, z: number, yaw = 0, pitch = 0) { p.x = x; p.z = z; p.yaw = yaw; p.pitch = pitch; p.vx = 0; p.vz = 0; const i = emptyInput(); i.yaw = yaw; i.pitch = pitch; p.lastInput = i; p.queue.length = 0; }   // the look of the synthetic steps (sim.ts, "who steps when") is the last command's
/** Tick until the light system has run an evaluation on the current state (evalTicks apart). */
export function settle(m: Match) { for (let i = 0; i < CONFIG.exposure.evalTicks; i++) m.tick(); }
export const me = (m: Match, id: number) => m.snapshotFor(id).me ?? {};
/** Anywhere far from every one of the given points, out of the way. */
export const park = (p: Player, k: number) => place(p, 5000 + 50 * k, 5000);

/** Static light at a point (luminance of the field sample) + ambient: the illumination of a body there with no dynamic light. */
export const staticIl = (f: LightField, w: World, x: number, z: number, h = 1.7) => actorIllumination(-1, x, 0, z, h, false, f, [], 0, w, new Set(), CONFIG.light.ambient);
/** Open, unlit ground (illumination under `max` for a 1.7 m body) with another open spot `d` m away in clear sight: the place a bot must not see into. */
export function darkPair(f: LightField, w: World, d: number, max: number, min = -1) {
  for (let x = -700; x < 700; x += 9) for (let z = -700; z < 700; z += 9) {
    if (w.buildingAt(x, z) || w.collideCircle({ x, z }, 0.6, 1.7) || staticIl(f, w, x, z) >= max || staticIl(f, w, x, z) < min) continue;
    for (let a = 0; a < 8; a++) {
      const ox = x + Math.cos(a * 0.785) * d, oz = z + Math.sin(a * 0.785) * d;
      if (w.buildingAt(ox, oz) || w.collideCircle({ x: ox, z: oz }, 0.6, 1.7)) continue;
      if (w.lineOfSight(ox, 1.56, oz, x, 0.85, z) && w.lineOfSight(ox, 1.56, oz, x, 1.53, z) && w.lineOfSight(ox, 1.56, oz, x, 0.26, z)) return { tx: x, tz: z, ox, oz };
    }
  }
  throw new Error('no dark pair');
}
/** Two open spots on either side of a building, with no line of sight between them, and a third beside the first with clear sight. */
export function wallPair(w: World) {
  for (const b of w.buildings) {
    if (b.h < 6 || b.doorEdges) continue;
    const r = Math.max(8, Math.min(30, Math.sqrt(b.area) * 0.5 + 6));
    const a = { x: b.cx + r + 4, z: b.cz }, c = { x: b.cx - r - 4, z: b.cz }, s = { x: a.x + 6, z: a.z + 2 };
    const open = (p: { x: number; z: number }) => !w.buildingAt(p.x, p.z) && !w.collideCircle({ ...p }, 0.6, 1.7);
    if (!open(a) || !open(c) || !open(s)) continue;
    if (Math.hypot(a.x - c.x, a.z - c.z) > 80) continue;
    const blocked = [0.26, 0.85, 1.53].every((y) => !w.lineOfSight(c.x, 1.56, c.z, a.x, y, a.z));
    const clear = [0.26, 0.85, 1.53].every((y) => w.lineOfSight(s.x, 1.56, s.z, a.x, y, a.z));
    if (blocked && clear) return { a, c, s, b };
  }
  throw new Error('no wall pair');
}

export const L = (m: Match) => m.systems.get<LightSystem>('light')!;
/**
 * One evaluation of the light system on the state as it is, without a tick (nothing moves: off the map a step would
 * put a player back inside the world's edge). Advances m.tickN to the next evaluation tick, as a tick would.
 */
export function evalNow(m: Match) { const e = CONFIG.exposure.evalTicks; m.tickN += e - (m.tickN % e); L(m).postTick!(m); }
/**
 * Like wallPair, but `a` is lit by the map's static lights (a street lamp, a lit door) brightly enough to be made out
 * from `c`'s distance were the building not in the way, and `c` is beyond arm's reach (nearHeights): from `c` only the
 * wall can hide `a`. `s` is an open spot just as far from `a`, in clear sight of it.
 */
export function litWallPair(f: LightField, w: World) {
  const open = (p: { x: number; z: number }) => !w.buildingAt(p.x, p.z) && !w.collideCircle({ ...p }, 0.6, 1.7);
  const sees = (o: { x: number; z: number }, t: { x: number; z: number }) => [0.26, 0.85, 1.53].some((y) => w.lineOfSight(o.x, 1.56, o.z, t.x, y, t.z));
  const near = CONFIG.exposure.nearHeights * CONFIG.player.refHeight;
  for (const b of w.buildings) {
    if (b.h < 6 || b.doorEdges) continue;
    const r = Math.max(8, Math.min(30, Math.sqrt(b.area) * 0.5 + 6));
    for (let k = 0; k < 16; k++) {
      const ux = Math.cos(k * Math.PI / 8), uz = Math.sin(k * Math.PI / 8);
      const a = { x: b.cx + ux * (r + 4), z: b.cz + uz * (r + 4) }, c = { x: b.cx - ux * (r + 4), z: b.cz - uz * (r + 4) };
      const d = Math.hypot(a.x - c.x, a.z - c.z);
      if (d <= near + 4 || d > 60 || !open(a) || !open(c) || sees(c, a)) continue;
      if (staticIl(f, w, a.x, a.z) < seeThreshold(d + 2) + 0.05) continue;
      for (let j = 0; j < 16; j++) {                                   // an open spot as far away, in clear sight
        const s = { x: a.x + Math.cos(j * Math.PI / 8) * d, z: a.z + Math.sin(j * Math.PI / 8) * d };
        if (open(s) && [0.26, 0.85, 1.53].every((y) => w.lineOfSight(s.x, 1.56, s.z, a.x, y, a.z))) return { a, c, s, b, d };
      }
    }
  }
  throw new Error('no lit wall pair');
}
