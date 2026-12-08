/**
 * Build 1 end to end without a socket: the server's light system (server/src/gameplay/systems/light.ts) fills
 * MeSnap.il / xp / ex in Match.snapshotFor, and the client's exposure half (ExposureBuffer, SelfLight) reads exactly
 * that. The "!" list the client draws from is the server's list for that observer, held to the render clock: an
 * observer behind a building is never given the shooter; my own HUD learns a shot from xp <= 12 ticks and a beam from
 * a longer one. (The markers themselves, drawn only for listed ids, are exposure.test.ts's.)
 */
import { describe, it, expect, afterEach } from 'vitest';
import { CONFIG, exposureTicks, type Snapshot } from '@dr/shared';
import { ExposureBuffer } from '../src/lighting/exposure/buffer';
import { SelfLight } from '../src/lighting/exposure/self';
import { EAST, litArena, place, settle, wallPair } from '../../server/test/light.kit';
import { world } from '../../server/test/helpers';

const features = { ...CONFIG.features };
afterEach(() => { Object.assign(CONFIG.features, features); });

describe('MeSnap.il / xp / ex from the server into the client exposure half', () => {
  it('the observer in sight gets the shooter in its list at the snapshot\'s time; the one behind a building never does', () => {
    CONFIG.features.lighting = true;
    const w = world(); const { a, c, s } = wallPair(w);
    const { m, ps: [shooter, behind, beside] } = litArena(3);
    place(shooter, a.x, a.z, EAST); place(behind, c.x, c.z); place(beside, s.x, s.z); settle(m);
    const bufs = new Map([[behind.id, new ExposureBuffer()], [beside.id, new ExposureBuffer()]]);
    const self = new SelfLight(); const snaps: Snapshot[] = [];
    shooter.ammo.pistol.mag = 8; shooter.nextFireAt = 0; m.fire(shooter.id, [1, 0, 0]);
    for (let i = 0; i < 20; i++) {
      m.tick();
      for (const [id, b] of bufs) { const sn = m.snapshotFor(id); b.push(sn.time, sn.me?.ex); if (id === beside.id) snaps.push(sn); }
      const mine = m.snapshotFor(shooter.id).me!; expect(typeof mine.il).toBe('number'); self.apply(mine.il, mine.xp, i * 33);
      if (i === 1) expect(self.cause).toBe('shot');
    }
    const shown = snaps.filter((sn) => bufs.get(beside.id)!.at(sn.time).includes(shooter.id)).length;
    expect(shown).toBeGreaterThanOrEqual(exposureTicks('muzzle') - CONFIG.exposure.evalTicks);
    for (const sn of snaps) expect(bufs.get(behind.id)!.at(sn.time)).not.toContain(shooter.id);
  });
  it('a flashlight beam on me reads as a beam (the sting\'s cause), my own shot as a shot', () => {
    CONFIG.features.lighting = true;
    const { m, ps: [a, b, c] } = litArena(3); c.x += 4000;
    place(a, a.x, a.z, EAST); place(b, a.x + 8, a.z); settle(m);
    const self = new SelfLight(); m.action(a.id, 'flash'); settle(m);
    const me = m.snapshotFor(b.id).me!;
    expect(me.xp).toBeGreaterThan(exposureTicks('muzzle'));
    expect(self.apply(me.il, me.xp, 0)).toBe(true); expect(self.cause).toBe('beam');
  });
  it('switch off: the server sends no il, and the client shows nothing', () => {
    CONFIG.features.lighting = false;
    const { m, ps: [a] } = litArena(2); settle(m);
    const me = m.snapshotFor(a.id).me ?? {}; const self = new SelfLight();
    expect(me.il).toBeUndefined(); expect(self.apply(me.il, me.xp, 0)).toBe(false); expect(self.known).toBe(false);
  });
});
