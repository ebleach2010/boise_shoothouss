/**
 * Build 1, server half, at every size the game tests (h = 0.1524, 2.4, 39 and 392 m): muzzle exposure, the tactical
 * flashlight's reach (range x sizeScale(holder)), a beam on a body of that size (a human's flashlight on a giant's
 * shin exposes the giant), how lit a giant is (always: silhouette against the sky), the "!" range (markerMaxDist x
 * sizeScale(target)) and what a bot of that size makes out in the dark (nearHeights x its own height).
 * Far outside the map (x < -10000), where nothing stands in the way and no static light reaches: every number below
 * is the rule, not an accident of the street. Out there the light system is run without a tick (evalNow): a step
 * would move a player back inside the world's edge. Everybody but the player under test is 1.7 m tall.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { CONFIG, actorIllumination, quantIllum, sizeScale } from '@dr/shared';
import type { Player } from '../src/gameplay/match';
import { setSize } from './helpers';
import { EAST, MUZZLE, L, evalNow, litArena, me, park, place, settle } from './light.kit';

const features = { ...CONFIG.features };
beforeEach(() => { CONFIG.features.lighting = true; });
afterEach(() => { Object.assign(CONFIG.features, features); });

const SIZES = [0.1524, 2.4, 39, 392];
const X0 = -20000, Z0 = 0;
const mid = (p: Player) => (p.y ?? 0) + p.h * 0.5;
/** Point `a`'s look (yaw, pitch) at `b`'s middle from a's muzzle. */
function aimAt(a: Player, b: Player) {
  const dx = b.x - a.x, dz = b.z - a.z, dy = mid(b) - a.h * CONFIG.player.muzzleHeight, d = Math.hypot(dx, dz);
  place(a, a.x, a.z, Math.atan2(-dx, -dz), Math.atan2(dy, d));
}
function trio() { const t = litArena(3); park(t.ps[2], 9); return t; }

describe.each(SIZES)('h = %s m', (h) => {
  it('a shot exposes the shooter for 12 ticks whatever its size', () => {
    const { m, ps: [a, b] } = trio(); setSize(a, h); place(a, X0, Z0, EAST); park(b, 1); settle(m);
    a.ammo.pistol.mag = 8; a.nextFireAt = 0; a.reloadUntil = 0; m.fire(a.id, [1, 0, 0]); m.tick();
    expect(me(m, a.id).xp).toBe(MUZZLE);
  });

  it('a holder of this size exposes an ordinary player inside its flashlight range and not beyond it', () => {
    const range = CONFIG.flashlight.range * sizeScale(h);
    for (const [k, want] of [[0.5, true], [1.08, false]] as const) {
      const { m, ps: [a, b] } = trio(); setSize(a, h);
      place(a, X0, Z0); place(b, X0 + Math.max(range * k, 0.6 * h * CONFIG.player.radiusPerHeight + 1), Z0); aimAt(a, b);
      m.action(a.id, 'flash'); expect(a.flash).toBe(true); evalNow(m);
      expect((me(m, b.id).xp ?? 0) > 0, `at ${k} x range`).toBe(want);
    }
  });

  it('an ordinary flashlight aimed level exposes a body of this size 6 m away (its shin, if that is all the cone reaches)', () => {
    const { m, ps: [a, b] } = trio(); setSize(b, h);
    place(a, X0, Z0, EAST); place(b, X0 + 6 + h * CONFIG.player.radiusPerHeight, Z0);
    m.action(a.id, 'flash'); evalNow(m);
    expect(me(m, b.id).xp ?? 0).toBeGreaterThan(0);
  });

  it('illumination in the dark: a giant (>= light.giantVisibleHeight) is always lit; anyone smaller only by its own bulb', () => {
    const { m, ps: [a, b] } = trio(); setSize(a, h); place(a, X0, Z0); park(b, 1); evalNow(m);
    const il = L(m).state(a.id)!.il;
    if (h >= CONFIG.light.giantVisibleHeight) expect(il).toBe(1);
    else expect(il).toBe(actorIllumination(a.id, a.x, 0, a.z, a.h, true, L(m).field!, [], 0, m.world, m.destroyedSet, CONFIG.light.ambient));
    expect(me(m, a.id).il).toBe(quantIllum(il));
  });

  it('the "!" over an exposed body of this size reaches markerMaxDist x sizeScale(h) from the observer\'s eye', () => {
    const max = CONFIG.exposure.markerMaxDist * sizeScale(h);
    for (const [k, want] of [[max - 2, true], [max + 4, false]] as const) {
      const { m, ps: [t, o] } = trio(); setSize(t, h); place(t, X0, Z0); place(o, X0, Z0);
      const dy = mid(t) - o.h * 0.92; o.z = Z0 + Math.sqrt(k * k - dy * dy);
      m.services.expose(t, 60); evalNow(m);
      expect(me(m, o.id).ex ?? [], `at ${k.toFixed(1)} m`).toEqual(want ? [t.id] : []);
    }
  });

  it('a bot\'s eyes (services.canSee) at this size: an unlit ordinary player is made out only within nearHeights x its height; a giant always', () => {
    const near = CONFIG.exposure.nearHeights * h;
    for (const [d, want] of [[near * 0.8, true], [near * 1.25 + 40, false]] as const) {
      const { m, ps: [a, b] } = trio(); setSize(a, h); place(a, X0, Z0); place(b, X0, Z0);
      m.action(a.id, 'weapon', 1); m.action(b.id, 'weapon', 1);        // blades: no bulb on either, nothing lights b out here
      const dy = mid(b) - a.h * 0.92; const dd = Math.max(d, Math.abs(dy) + 0.01); b.z = Z0 + Math.sqrt(dd * dd - dy * dy); evalNow(m);
      expect(L(m).state(b.id)!.il).toBeLessThan(CONFIG.exposure.seeThreshold);
      expect(m.services.canSee(a, b), `at ${dd.toFixed(1)} m`).toBe(want);
    }
    const { m, ps: [a, b] } = trio(); setSize(b, h); place(a, X0, Z0); place(b, X0 + 600, Z0); m.action(b.id, 'weapon', 1); evalNow(m);
    expect(m.services.canSee(a, b)).toBe(h >= CONFIG.light.giantVisibleHeight);
  });
});
