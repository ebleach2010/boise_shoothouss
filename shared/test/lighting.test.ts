import { describe, it, expect } from 'vitest';
import {
  CONFIG, lightFalloff, luminance, heightFade, seeThreshold, quantIllum, exposureTicks, newDynLight, LightField, generateStaticLights, collectDynamicLights,
  illuminationAt, actorIllumination, dynLightAt, beamHits, canSeeTarget, canSeeMarker, bulbRange, sizeScale,
} from '@dr/shared';

const HEIGHTS = [0.1524, 2.4, 39, 392];

describe('lighting: live pure pieces', () => {
  it('falloff is 1 at the source, 0 at the range and beyond, smooth and monotone in between', () => {
    expect(lightFalloff(0, 17)).toBe(1); expect(lightFalloff(17 * 17, 17)).toBe(0); expect(lightFalloff(400, 17)).toBe(0); expect(lightFalloff(NaN, 17)).toBe(0);
    expect(lightFalloff(8.5 * 8.5, 17)).toBeCloseTo(0.5625, 12);
    let prev = 1; for (let d = 0.5; d <= 17; d += 0.5) { const v = lightFalloff(d * d, 17); expect(v).toBeLessThan(prev); expect(v).toBeGreaterThanOrEqual(0); prev = v; }
    expect(lightFalloff(16.99 * 16.99, 17)).toBeLessThan(1e-5); // zero slope at the edge: no visible ring
  });
  it('the under-barrel bulb reaches past the holder at every size and scales with it', () => {
    for (const h of HEIGHTS) { const r = bulbRange(h); expect(lightFalloff((h * 0.5) ** 2, r)).toBeGreaterThan(0.5); expect(lightFalloff(r * r, r)).toBe(0); }
    expect(bulbRange(392) / bulbRange(39)).toBeCloseTo(392 / 39, 9);
  });
  it('luminance weights sum to 1; static light fades with sample height', () => {
    expect(luminance(1, 1, 1)).toBeCloseTo(1, 12); expect(luminance(0, 1, 0)).toBeGreaterThan(luminance(1, 0, 0)); expect(luminance(1, 0, 0)).toBeGreaterThan(luminance(0, 0, 1));
    const ref = CONFIG.light.heightFadeRef;
    expect(heightFade(0)).toBe(1); expect(heightFade(ref)).toBe(1); expect(heightFade(2 * ref)).toBe(0.5);
    // chest height of each test size: small and human bodies get the full street light, giants almost none
    expect(HEIGHTS.map((h) => heightFade(h * 0.5))).toEqual([1, 1, ref / 19.5, ref / 196]);
  });
  it('visibility threshold rises with distance between its two configured ends', () => {
    const E = CONFIG.exposure;
    expect(seeThreshold(0)).toBe(E.seeThreshold); expect(seeThreshold(-5)).toBe(E.seeThreshold); expect(seeThreshold(E.farDist)).toBe(E.seeFar); expect(seeThreshold(1e6)).toBe(E.seeFar);
    expect(seeThreshold(E.farDist / 2)).toBeCloseTo((E.seeThreshold + E.seeFar) / 2, 12);
    expect(CONFIG.light.ambient).toBeLessThan(E.seeThreshold); // an unlit player in the open is NOT visible by ambient light alone
    expect(CONFIG.light.bulb.self).toBeGreaterThan(E.seeThreshold); // holding a lit firearm makes you visible up close
  });
  it('quantised illumination and exposure lengths', () => {
    expect(quantIllum(0)).toBe(0); expect(quantIllum(1)).toBe(15); expect(quantIllum(7)).toBe(15); expect(quantIllum(-1)).toBe(0); expect(quantIllum(0.5)).toBe(8);
    expect(exposureTicks('flash')).toBe(38); expect(exposureTicks('muzzle')).toBe(12);
    expect(sizeScale(392) * CONFIG.exposure.markerMaxDist).toBeGreaterThan(392); // a giant's marker carries farther than it is tall
  });
  it('tile sizes match the world grid', () => {
    const F = CONFIG.light.field; expect(F.tile).toBe(40); expect(F.cells).toEqual([40, 20, 10]); for (const n of F.cells) expect(F.tile % n).toBe(0);
  });
  it('a muzzle flash stamped with the first tick that simulates it is seen by an evaluation, whichever tick it was fired after', () => {
    const ticks = CONFIG.light.muzzle.ticks, every = CONFIG.exposure.evalTicks; expect(ticks).toBeGreaterThanOrEqual(every);
    for (let tickN = 0; tickN < 12; tickN++) { // fire() runs between ticks: tickN ticks are done, the shot is stamped tickN + 1
      const muzzleTick = tickN + 1; let seen = 0;
      for (let t = tickN + 1; t <= tickN + 8; t++) if (t % every === 0 && t - muzzleTick >= 0 && t - muzzleTick < ticks) seen++;
      expect(seen).toBeGreaterThanOrEqual(1);
    }
    // the bake budgets are milliseconds for the caller to convert; one first-touch sample (12 raw corners x some tens of lights) stays far below a tick
    const F = CONFIG.light.field; expect(F.serverMsPerTick).toBeLessThan(CONFIG.bench.tickBudgetMs); expect(F.clientMsPerFrame).toBeLessThan(1000 / 60 / 2);
    expect((12 * 30 * F.rayCostUs) / 1000).toBeLessThan(CONFIG.bench.tickBudgetMs);
  });
});

describe('lighting: contract stubs', () => {
  it('construct, and throw "not implemented" from everything that needs Build 1', () => {
    const f = new LightField(null as never, []); expect(f.version).toBe(0); expect(f.rays).toBe(0); const none = new Set<number>(); const l = newDynLight();
    expect(l).toMatchObject({ cos: -1, exposes: false, owner: -1 });
    expect(() => f.sample(0, 0, none, { r: 0, g: 0, b: 0 })).toThrow('not implemented: LightField.sample');
    expect(() => f.tile(0, 0, 0, none)).toThrow('not implemented: LightField.tile');
    expect(() => f.bake(0, 0, 100, 0, none, 1000)).toThrow('not implemented: LightField.bake');
    expect(() => f.invalidate(1)).toThrow('not implemented: LightField.invalidate');
    expect(() => generateStaticLights(null as never, [], 1)).toThrow('not implemented: generateStaticLights');
    expect(() => collectDynamicLights([], [], 0, [])).toThrow('not implemented: collectDynamicLights');
    expect(() => dynLightAt(l, 0, 0, 0, null as never, none)).toThrow('not implemented: dynLightAt');
    expect(() => illuminationAt(0, 0, 0, f, [], 0, null as never, none, 0)).toThrow('not implemented: illuminationAt');
    expect(() => actorIllumination(0, 0, 0, 0, 1, false, f, [], 0, null as never, none, 0)).toThrow('not implemented: actorIllumination');
    expect(() => beamHits(l, 0, 0, 0, 1, null as never, none)).toThrow('not implemented: beamHits');
    const s = { x: 0, y: 0, z: 0, h: 1, il: 0 };
    expect(() => canSeeTarget(s, s, null as never, none)).toThrow('not implemented: canSeeTarget');
    expect(() => canSeeMarker(s, s, null as never, none)).toThrow('not implemented: canSeeMarker');
  });
});
