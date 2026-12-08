/**
 * Incremental bake of the shared LightField around the player: a few milliseconds per frame, nearest and coarsest
 * first, so there is light on screen within the first frames and detail arrives where the player stands.
 *
 * LightField.bake takes a RAY budget (there is no clock in shared/). This file measures its own bake calls and turns
 * the preset's milliseconds into rays, starting from CONFIG.light.field.rayCostUs. A stage that reports "nothing left"
 * is remembered for the tile the player stands in and the field's version, so a finished neighbourhood costs nothing
 * per frame until the player crosses a tile edge or a building is destroyed.
 */
import { CONFIG, type LightField } from '@dr/shared';

export interface BakeStage { lod: 0 | 1 | 2; radius: number; map: boolean }   // map: centred on the map's origin (the whole city), else on the player

/**
 * What to bake, in order, when `lod` is the finest level wanted (0: a small player, 2: a giant or the low preset's far
 * range). `r0` = how far the 1 m level reaches (CONFIG.light.field.lodDist[0] unless the preset keeps it smaller: the
 * low preset keeps 1 m cells only close by, because the light inside rooms exists only at that level).
 */
export function bakeStages(lod: 0 | 1 | 2, mapRadius: number, r0: number = CONFIG.light.field.lodDist[0]): BakeStage[] {
  const [d0, d1] = CONFIG.light.field.lodDist; const out: BakeStage[] = [];
  out.push({ lod: 2, radius: lod === 2 ? d1 : 160, map: false });       // something everywhere near, fast (4 m cells)
  if (lod === 0) out.push({ lod: 0, radius: Math.min(30, r0), map: false });   // the ground under my feet at full detail
  if (lod <= 1) out.push({ lod: 1, radius: d0, map: false });
  if (lod === 0 && r0 > 30) out.push({ lod: 0, radius: r0, map: false });
  if (lod <= 1) out.push({ lod: 1, radius: d1, map: false });
  out.push({ lod: 2, radius: mapRadius + CONFIG.light.field.tile, map: true });   // the rest of the city, for the horizon and for giants
  return out;
}

const PATCH = 300;   // radius of one whole-map patch, m: patches 400 m apart cover everything

/** Rays for a millisecond budget at a measured cost, kept inside sane bounds (a first frame must make progress, a hiccup must not ask for seconds). */
export const raysFor = (ms: number, usPerRay: number): number => Math.max(24, Math.min(6000, Math.floor(ms * 1000 / Math.max(0.5, usPerRay))));

export class BakeScheduler {
  /** Charged rays in the last frame (LightField.bake's unit: rays plus one per 8 empty corners), its milliseconds, and the running cost estimate. */
  raysFrame = 0; msFrame = 0; usPerRay = CONFIG.light.field.rayCostUs;
  // Cost per charged ray, per stage: open country at 4 m is mostly corners that cast no ray, charged at an eighth of one but not that cheap
  private us: number[] = [];
  /** Index of the stage that still had work last frame, -1 = everything in reach is baked. */
  stage = -1;
  private list: BakeStage[] = []; private lod: 0 | 1 | 2 | -1 = -1; private r0 = -1; private done: number[] = [];
  /** How many stages the current list has (the last one is the whole map). */
  get stages() { return this.list.length; }
  // The whole-map stage is asked for in patches: LightField.bake looks at every tile of a request each time it picks
  // the next one, which for all 5,244 tiles at once would cost more than the rays themselves.
  private patches: number[] = []; private patch = 0; private patchVersion = -1;

  constructor(private field: LightField, private mapRadius: number, private now: () => number = () => performance.now()) {
    const step = 400, n = Math.ceil((mapRadius + PATCH) / step);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) if (Math.hypot(i * step, j * step) < mapRadius + PATCH) this.patches.push(i * step, j * step);
  }

  /** One frame's share. `lod` = finest level wanted now, `r0` the reach of the 1 m level (bakeStages). */
  step(x: number, z: number, lod: 0 | 1 | 2, destroyed: Set<number>, ms: number, r0: number = CONFIG.light.field.lodDist[0]): void {
    if (lod !== this.lod || r0 !== this.r0) { this.lod = lod; this.r0 = r0; this.list = bakeStages(lod, this.mapRadius, r0); this.done = this.list.map(() => -1); this.us = this.list.map((s) => CONFIG.light.field.rayCostUs * (s.map ? 3 : 1.2)); }
    const T = CONFIG.light.field.tile, here = ((Math.floor(x / T) + 4096) * 8192 + Math.floor(z / T) + 4096) * 64 + (this.field.version & 63);
    let msLeft = ms; this.raysFrame = 0; this.msFrame = 0; this.stage = -1;
    for (let i = 0; i < this.list.length && msLeft > 0.15; i++) {
      const s = this.list[i], key = s.map ? this.field.version : here; if (this.done[i] === key) continue;
      const left = raysFor(s.map ? Math.min(msLeft, ms * 0.5) : msLeft, this.us[i]);   // the far city is background work: half the budget at most
      const t0 = this.now(); let used = 0;
      if (s.map) {
        if (this.patchVersion !== this.field.version) { this.patchVersion = this.field.version; this.patch = 0; this.sortPatches(x, z); }
        const slice = Math.max(24, left >> 2);
        while (this.patch < this.patches.length && left - used > 20 && this.now() - t0 < msLeft) {
          const u = this.field.bake(this.patches[this.patch], this.patches[this.patch + 1], PATCH, 2, destroyed, Math.min(slice, left - used));
          if (u === 0) this.patch += 2; else used += u;
        }
        if (this.patch >= this.patches.length && used === 0) { this.done[i] = key; continue; }
      } else {
        // In slices, with a look at the clock between them: the ray estimate is only an estimate (a first frame at a new size, a busy machine), the clock is what the frame feels.
        const slice = Math.max(24, left >> 3);   // eighths: the clock is read between slices, and one slice is the longest the bake can run past its budget
        for (;;) { const u = this.field.bake(x, z, s.radius, s.lod, destroyed, Math.min(slice, left - used)); used += u; if (u === 0 || left - used < 8 || this.now() - t0 >= msLeft) break; }
      }
      const dt = this.now() - t0;
      this.msFrame += dt; this.raysFrame += used; msLeft -= Math.max(dt, used * this.us[i] / 1000);
      if (used === 0) { if (!s.map) this.done[i] = key; continue; }
      if (used > 30 && dt > 0) { this.us[i] += (dt * 1000 / used - this.us[i]) * 0.3; this.usPerRay = this.us[i]; }
      if (this.stage < 0) this.stage = i;
    }
  }

  /** Patches nearest the player first (once per field version: it allocates). */
  private sortPatches(x: number, z: number): void {
    const p: [number, number][] = []; for (let i = 0; i < this.patches.length; i += 2) p.push([this.patches[i], this.patches[i + 1]]);
    p.sort((a, b) => Math.hypot(a[0] - x, a[1] - z) - Math.hypot(b[0] - x, b[1] - z));
    for (let i = 0; i < p.length; i++) { this.patches[i * 2] = p[i][0]; this.patches[i * 2 + 1] = p[i][1]; }
  }
}
