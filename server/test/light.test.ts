/**
 * Build 1, server half: the light system (server/src/gameplay/systems/light.ts) with CONFIG.features.lighting on.
 * The rows "1" of docs/BUILD_CONTRACTS.md: the field baked from the map and MatchInit.ws, muzzle (0.4 s = 12 ticks) and
 * flashlight-beam (1.25 s = 38 ticks) exposure in integer ticks, MeSnap.il / xp / ex, the "!" never through walls,
 * bots that see by canSeeTarget, x2 only on the tactical flashlight, destroyed buildings dropping their lights.
 * Every size rule is tested at h = 0.1524, 2.4, 39 and 392 m (light.sizes.test.ts). The real Boise map throughout.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import {
  CONFIG, LightField, WEAPONS, WEAPON_ORDER, actorIllumination, canSeeTarget, emptyInput, exposureTicks, generateStaticLights, luminance, quantIllum,
  beamHits, seeThreshold, type GameEvent, type LobbyPlayer, type RGB, type World,
} from '@dr/shared';
import { Match, type MatchOpts, type Player } from '../src/gameplay/match';
import { inertServices } from '../src/gameplay/system';
import { light, type LightSystem } from '../src/gameplay/systems/light';
import { world, run } from './helpers';
import { EAST, FLASH, L, MUZZLE, darkPair, evalNow, litArena, litWallPair, me, park, place, settle, wallPair } from './light.kit';
import { setSize } from './helpers';

const features = { ...CONFIG.features };
const budget = CONFIG.light.field.serverMsPerTick;
beforeEach(() => { CONFIG.features.lighting = true; });
afterEach(() => { Object.assign(CONFIG.features, features); CONFIG.light.field.serverMsPerTick = budget; });

describe('switch off', () => {
  it('the system is inert: no field, no service, nothing in MeSnap, no work', () => {
    CONFIG.features.lighting = false;
    const { m, ps: [a, b], L } = litArena(2);
    expect(L.field).toBeNull();
    const inert = inertServices();
    expect(m.services.canSee(a, b)).toBe(inert.canSee(a, b)); expect(m.services.illumination(a)).toBe(1);
    a.flash = true; a.yaw = EAST; m.fire(a.id, [1, 0, 0]); run(m, 0.5);
    for (const p of [a, b]) { const s = me(m, p.id); expect(s.il).toBeUndefined(); expect(s.xp).toBeUndefined(); expect(s.ex).toBeUndefined(); }
    expect(L.stats.evals).toBe(0); expect(L.state(a.id)).toBeUndefined();
  });
});

describe('the field: the map and the public world seed (MatchInit.ws)', () => {
  it('is generateStaticLights(world, no venues, m.ws): the very list and bytes a client builds from MatchInit.ws', () => {
    const { m, L } = litArena(1, { ws: 77 });
    expect(m.init(0, []).ws).toBe(77);
    const w = world(); const mine = generateStaticLights(w, [], 77);
    expect(L.lights).toEqual(mine);
    const other = generateStaticLights(w, [], 78); expect(other).not.toEqual(mine);   // the seed matters: a client that used another seed would draw other lamps
    const f = new LightField(w, mine), a: RGB = { r: 0, g: 0, b: 0 }, b: RGB = { r: 0, g: 0, b: 0 };
    let lit = 0;
    for (const l of mine.filter((x) => x.kind === 'street').slice(0, 25)) {
      L.field!.sample(l.x + 1.5, l.z + 0.5, m.destroyedSet, a); f.sample(l.x + 1.5, l.z + 0.5, new Set(), b);
      expect(a).toEqual(b); if (luminance(a.r, a.g, a.b) > 0.05) lit++;
    }
    expect(lit).toBeGreaterThan(10);
  });
});

describe('muzzle exposure (afterFire)', () => {
  it('a firearm shot exposes the shooter for exactly 12 ticks (0.4 s), counted in ticks from the first tick that simulates it', () => {
    const { m, ps: [a, b, c] } = litArena(3); place(a, a.x, a.z, EAST); park(b, 1); park(c, 2); settle(m);
    expect(me(m, a.id).xp).toBeUndefined();
    a.ammo.pistol.mag = 8; a.nextFireAt = 0; m.fire(a.id, [1, 0, 0]);
    const xs: number[] = [];
    for (let i = 0; i < MUZZLE + 3; i++) { m.tick(); xs.push(me(m, a.id).xp ?? 0); }
    expect(MUZZLE).toBe(12);
    expect(xs).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0, 0]);
  });
  it('a blade swing and a grenade throw expose nobody; every firearm does', () => {
    for (const w of WEAPON_ORDER) {
      const { m, ps: [a, b, c] } = litArena(3); place(a, a.x, a.z, EAST); park(b, 1); park(c, 2);
      m.debug(a.id, 'give', 0, 0); m.action(a.id, 'weapon', WEAPON_ORDER.indexOf(w)); settle(m);
      for (const k of Object.keys(a.ammo)) { a.ammo[k].mag = 10; a.ammo[k].reserve = 10; } a.grenades = 3; a.reloadUntil = 0; a.nextFireAt = 0;
      expect(a.weapon).toBe(w);
      let fired = 0; const orig = m.fired.bind(m); m.fired = (...x: Parameters<Match['fired']>) => { fired++; orig(...x); };
      m.fire(a.id, [1, 0, 0]); m.tick();
      const firearm = WEAPONS[w].flashlight;
      expect(fired, w).toBe(1);                                         // the shot (swing, throw) really left: afterFire ran
      expect(me(m, a.id).xp ?? 0, w).toBe(firearm ? MUZZLE : 0);
    }
  });
});

describe('flashlight beam exposure (postTick)', () => {
  it('a beam on a player exposes it, renewed at every evaluation that finds it lit, then counting down one per tick once the light is off; the holder aimed level is not exposed', () => {
    const { m, ps: [a, b, c] } = litArena(3); park(c, 2);
    place(a, a.x, a.z, EAST); place(b, a.x + 8, a.z, EAST);
    settle(m); expect(me(m, b.id).xp).toBeUndefined();
    m.action(a.id, 'flash'); expect(a.flash).toBe(true);
    settle(m);
    expect(FLASH).toBe(38);
    const first = me(m, b.id).xp!; expect(first).toBeGreaterThanOrEqual(FLASH - CONFIG.exposure.evalTicks + 1); expect(first).toBeLessThanOrEqual(FLASH);
    expect(me(m, a.id).xp).toBeUndefined();                           // its own beam does not expose the holder
    m.action(a.id, 'flash');                                           // off: the exposure runs out by the tick
    const left: number[] = []; for (let i = 0; i < FLASH + 2; i++) { m.tick(); left.push(me(m, b.id).xp ?? 0); }
    const lastLit = left.findIndex((x) => x === 0);
    expect(lastLit).toBeGreaterThan(FLASH - 2 * CONFIG.exposure.evalTicks); expect(lastLit).toBeLessThanOrEqual(FLASH);
    for (let i = 1; i < lastLit; i++) expect(left[i]).toBe(left[i - 1] - 1);   // counts down one per tick
  });
  it('the beam time is exactly 38 ticks: xp = 38 on the evaluation tick that found the target lit, then 37, 36, ... 1, 0', () => {
    const { m, ps: [a, b, c] } = litArena(3); park(c, 2);
    place(a, a.x, a.z, EAST); place(b, a.x + 8, a.z, EAST); settle(m);
    m.action(a.id, 'flash'); settle(m);
    while (m.tickN % CONFIG.exposure.evalTicks !== 0) m.tick();         // the last tick simulated ran an evaluation
    expect(me(m, b.id).xp).toBe(FLASH);
    m.action(a.id, 'flash'); expect(a.flash).toBe(false);              // off: no evaluation renews it
    const left: number[] = []; for (let i = 0; i < FLASH + 3; i++) { m.tick(); left.push(me(m, b.id).xp ?? 0); }
    expect(left).toEqual([...Array.from({ length: FLASH - 1 }, (_, i) => FLASH - 1 - i), 0, 0, 0, 0]);
  });
  it('the holder\'s own beam never exposes the holder, even aimed at its own feet, at every size', () => {
    for (const h of [0.1524, CONFIG.player.refHeight, 2.4, 39, 392]) for (const pitch of [0, -0.6, -1.2, -1.5]) {
      const { m, ps: [a, b, c] } = litArena(3); park(b, 1); park(c, 2); setSize(a, h);
      place(a, -20000, 0, EAST, pitch); m.action(a.id, 'flash'); expect(a.flash).toBe(true);
      evalNow(m); evalNow(m);
      expect(me(m, a.id).xp ?? 0, `h=${h} pitch=${pitch}`).toBe(0);
      // not vacuous: aimed down, the holder's body is inside its own lit, exposing cone; only the holder rule keeps it out
      const own = L(m).dynamic().find((l) => l.exposes && l.owner === a.id)!; expect(own, `h=${h}`).toBeDefined();
      if (pitch <= -1.2) expect(beamHits(own, a.x, a.y ?? 0, a.z, a.h, m.world, m.destroyedSet), `h=${h} pitch=${pitch}`).toBe(true);
    }
  });
  it('a beam pointed away exposes nobody; a beam blocked by a building neither', () => {
    const w = world(); const { a: pa, c: pc } = wallPair(w);
    const { m, ps: [a, b, c] } = litArena(3); park(c, 2);
    place(a, b.x, b.z, -EAST); place(b, b.x + 8, b.z); a.x = b.x - 8;    // facing west, b is east of it
    m.action(a.id, 'flash'); run(m, 0.3);
    expect(me(m, b.id).xp).toBeUndefined();
    place(a, pc.x, pc.z, Math.atan2(-(pa.x - pc.x), -(pa.z - pc.z))); place(b, pa.x, pa.z); run(m, 0.3);
    expect(m.world.lineOfSight(a.x, a.h * 0.62, a.z, b.x, b.h * 0.5, b.z, m.destroyedSet)).toBe(false);
    expect(me(m, b.id).xp).toBeUndefined();
  });
});

describe('MeSnap.ex: the "!" of exposed players, per observer, never through walls', () => {
  it('lists an exposed player for an observer in sight and leaves it out for one behind a building; nobody is listed for himself', () => {
    const w = world(); const { a: pa, c: pc, s: ps } = wallPair(w);
    const { m, ps: [shooter, behind, beside] } = litArena(3);
    place(shooter, pa.x, pa.z, EAST); place(behind, pc.x, pc.z); place(beside, ps.x, ps.z);
    shooter.ammo.pistol.mag = 8; shooter.nextFireAt = 0; m.fire(shooter.id, [1, 0, 0]); settle(m);
    expect(me(m, shooter.id).xp).toBeGreaterThan(0);
    expect(me(m, beside.id).ex).toEqual([shooter.id]);
    expect(me(m, behind.id).ex).toBeUndefined();
    expect(me(m, shooter.id).ex).toBeUndefined();
    run(m, (MUZZLE + 2) / 30);                                         // the exposure ran out: the "!" goes
    expect(me(m, beside.id).ex).toBeUndefined();
  });
  it('at every tick, ex lists only players still exposed at that tick (an exposure that ends between two evaluations is not shown for the rest of the gap)', () => {
    const w = world(); const { a: pa, s: ps } = wallPair(w);
    for (const offset of [0, 1]) {                                     // fired on an even and on an odd tick: one of them ends between evaluations
      const { m, ps: [shooter, obs, c] } = litArena(3); park(c, 3);
      place(shooter, pa.x, pa.z, EAST); place(obs, ps.x, ps.z); settle(m); for (let i = 0; i < offset; i++) m.tick();
      shooter.ammo.pistol.mag = 8; shooter.nextFireAt = 0; m.fire(shooter.id, [1, 0, 0]);
      let shown = 0;
      for (let i = 0; i < MUZZLE + 4; i++) {
        m.tick(); const xp = me(m, shooter.id).xp ?? 0, ex = me(m, obs.id).ex ?? [];
        if (ex.includes(shooter.id)) { shown++; expect(xp, `tick ${i}`).toBeGreaterThan(0); }
      }
      expect(shown).toBeGreaterThanOrEqual(MUZZLE - CONFIG.exposure.evalTicks);
    }
  });
  it('the marker range is exposure.markerMaxDist x sizeScale(target): an exposed player beyond it is not listed', () => {
    const { m, ps: [s, o, c] } = litArena(3); park(c, 3);
    const max = CONFIG.exposure.markerMaxDist;
    place(s, -10000, 0, EAST); place(o, -10000 - (max - 5), 0);             // far outside the map: nothing in the way
    s.ammo.pistol.mag = 8; s.nextFireAt = 0; m.fire(s.id, [1, 0, 0]); settle(m);
    expect(me(m, o.id).ex).toEqual([s.id]);
    place(o, -10000 - (max + 5), 0); s.nextFireAt = 0; m.fire(s.id, [1, 0, 0]); settle(m);
    expect(me(m, s.id).xp).toBeGreaterThan(0); expect(me(m, o.id).ex).toBeUndefined();
  });
  it('a player who dies while exposed leaves every list at the next evaluation (no "!" over a body)', () => {
    const { m, ps: [s, o, c] } = litArena(3); park(c, 2);
    place(s, -10000, 0, EAST); place(o, -10010, 0); s.ammo.pistol.mag = 8; s.nextFireAt = 0; m.fire(s.id, [1, 0, 0]); evalNow(m);
    expect(me(m, o.id).ex).toEqual([s.id]);
    s.alive = false; evalNow(m);
    expect(L(m).state(s.id)!.xpEnd).toBeGreaterThan(m.tickN);           // still within its exposure time: only death leaves it out
    expect(me(m, o.id).ex).toBeUndefined();
  });
  it('il is always sent while the switch is on (0..15), from the evaluation', () => {
    const { m, ps: [a], L: sys } = litArena(1); settle(m);
    const s = me(m, a.id); expect(typeof s.il).toBe('number'); expect(s.il).toBe(quantIllum(sys.state(a.id)!.il));
    expect(s.il! >= 0 && s.il! <= 15).toBe(true);
  });
});

describe('bots see by canSeeTarget (services.canSee)', () => {
  const bot = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'B' + i, color: i, ready: true, connected: true, bot: i === 0 }));
  /** Bot 0 and target 1 `d` m apart, target in the dark (or in its own light), for `seconds`: the shots the bot fired. */
  function duel(on: boolean, d: number, lit = false) {
    CONFIG.features.lighting = on;
    const w = world(); const f = new LightField(w, generateStaticLights(w, [], 4242));
    const pair = lit ? darkPair(f, w, d, 2, seeThreshold(d) + 0.1) : darkPair(f, w, d, 0.06);
    const m = new Match(w, bot(2), { seed: 7, ws: 4242, systems: [light()] });
    const shots: GameEvent[] = []; m.onEvent = (e) => { if (e.k === 'shot' && e.i === 0) shots.push(e); };
    const [b, t] = [m.players.get(0)!, m.players.get(1)!];
    m.action(b.id, 'exit'); m.action(t.id, 'exit');
    place(b, pair.ox, pair.oz); place(t, pair.tx, pair.tz); t.protectedUntil = 0; b.protectedUntil = 0;
    const pin = { x: t.x, z: t.z };
    const saw: boolean[] = [];
    for (let i = 0; i < 75; i++) { m.tick(); place(t, pin.x, pin.z); t.hp = t.maxHp; if (i % 15 === 0) saw.push(m.services.canSee(b, t)); }
    return { shots: shots.length, saw, m, b, t, dist: Math.hypot(b.x - t.x, b.z - t.z) };
  }
  it('a bot does not see, chase or shoot a player standing in the dark in plain line of sight; with the switch off the v1 bot does', () => {
    const dark = duel(true, 30);
    expect(dark.saw.every((x) => !x)).toBe(true);
    expect(dark.shots).toBe(0);
    expect(dark.dist).toBeGreaterThan(CONFIG.exposure.nearHeights * CONFIG.player.refHeight);
    const v1 = duel(false, 30);
    expect(v1.shots).toBeGreaterThan(0);
  });
  it('the same bot sees and shoots a player under a street lamp at 30 m, and one in the dark within arm\'s reach (nearHeights)', () => {
    const lit = duel(true, 30, true);
    expect(L(lit.m).state(lit.t.id)!.il).toBeGreaterThan(seeThreshold(30));
    expect(lit.saw.every((x) => x)).toBe(true); expect(lit.shots).toBeGreaterThan(0);
    const near = duel(true, 7);
    expect(near.saw.every((x) => x)).toBe(true); expect(near.shots).toBeGreaterThan(0);
  });
  it('services.canSee never sees through walls: a player under a lamp is seen from open ground, not from behind a building', () => {
    const w = world(); const P = litWallPair(new LightField(w, generateStaticLights(w, [], 4242)), w);
    const { m, ps: [t, behind, open] } = litArena(3);
    place(t, P.a.x, P.a.z); place(behind, P.c.x, P.c.z); place(open, P.s.x, P.s.z); settle(m);
    const il = L(m).state(t.id)!.il;
    expect(il).toBeGreaterThan(seeThreshold(Math.hypot(t.x - behind.x, t.z - behind.z) + 2));   // bright enough: only the wall can hide it
    expect(Math.hypot(t.x - behind.x, t.z - behind.z)).toBeGreaterThan(CONFIG.exposure.nearHeights * behind.h);
    expect(m.services.canSee(open, t)).toBe(true);
    expect(m.services.canSee(behind, t)).toBe(false);
  });
  it('services.canSee is canSeeTarget from the observer\'s eye with the target\'s measured illumination', () => {
    const { m, ps: [a, b, c] } = litArena(3); park(c, 2);
    place(a, a.x, a.z); place(b, a.x + 20, a.z); settle(m);
    const il = L(m).state(b.id)!.il;
    const want = canSeeTarget({ x: a.x, y: 0, z: a.z, h: a.h, il: 0 }, { x: b.x, y: 0, z: b.z, h: b.h, il }, m.world, m.destroyedSet);
    expect(m.services.canSee(a, b)).toBe(want);
    expect(m.services.illumination(b)).toBe(il);
  });
});

describe('x2 dealt / taken stays on the tactical flashlight', () => {
  it('the light system has no damage hook; damageExact ignores a lit flashlight, a weapon hit doubles it', () => {
    const sys = light(); expect(sys.modifyDamage).toBeUndefined(); expect(sys.modifyShot).toBeUndefined();
    const { m, ps: [a, b] } = litArena(2); place(a, a.x, a.z, EAST); place(b, a.x + 3, a.z);
    b.maxHp = b.hp = 1000;                                            // nobody dies of the test
    m.action(b.id, 'flash'); expect(b.flash).toBe(true); settle(m);
    let hp = b.hp; m.damageExact(b, a, 10, -1); expect(hp - b.hp).toBe(10);
    hp = b.hp; m.damage(b, a, 5, 0, 1); const lit = hp - b.hp;
    m.action(b.id, 'flash'); expect(b.flash).toBe(false); settle(m);
    hp = b.hp; m.damageExact(b, a, 10, -1); expect(hp - b.hp).toBe(10);
    hp = b.hp; m.damage(b, a, 5, 0, 1); const dark = hp - b.hp;
    expect(dark).toBeGreaterThan(0); expect(lit).toBeCloseTo(dark * CONFIG.flashlight.damageTakenMult, 9);
  });
});

describe('destroyed buildings drop their lights (onDestroy -> LightField.invalidate)', () => {
  it('after a giant flattens a lit building the ground at its door reads as a field baked with that building gone', () => {
    const { m, ps: [g, x], L: sys } = litArena(2); const w = m.world;
    const door = sys.lights.find((l) => l.kind === 'door' && !l.inside && l.bid >= 0 && w.buildings[l.bid].h < 30 && luminance(l.cr, l.cg, l.cb) > 0.3)!;
    expect(door).toBeDefined();
    const at = { x: door.x, z: door.z }, before: RGB = { r: 0, g: 0, b: 0 }, after: RGB = { r: 0, g: 0, b: 0 }, fresh: RGB = { r: 0, g: 0, b: 0 };
    sys.field!.sample(at.x, at.z, m.destroyedSet, before);              // baked (and cached) with the building standing
    g.baseH = g.h = 60; park(x, 1);
    (m as unknown as { destroyBuilding(id: number, by: Player): void }).destroyBuilding(door.bid, g);
    expect(m.destroyedSet.has(door.bid)).toBe(true);
    sys.field!.sample(at.x, at.z, m.destroyedSet, after);
    new LightField(w, sys.lights).sample(at.x, at.z, m.destroyedSet, fresh);
    expect(after).toEqual(fresh);
    expect(luminance(after.r, after.g, after.b)).toBeLessThan(luminance(before.r, before.g, before.b));
  });
});

describe('determinism', () => {
  it('the prefetch budget changes how much is baked ahead, never an answer: il, xp and ex are the same', () => {
    const play = (ms: number) => {
      CONFIG.light.field.serverMsPerTick = ms;
      const { m, ps, L: sys } = litArena(3); ps.forEach((p, i) => place(p, p.x + i * 6, p.z, EAST));
      const log: string[] = [];
      for (let i = 0; i < 90; i++) {
        const p = ps[i % 3]; p.x += 0.7; p.yaw += 0.2;
        if (i % 17 === 0) m.action(ps[0].id, 'flash');
        if (i % 11 === 0) { ps[1].ammo.pistol.mag = 8; ps[1].nextFireAt = 0; m.fire(ps[1].id, [1, 0, 0]); }
        m.tick(); log.push(JSON.stringify(ps.map((q) => [q.id, me(m, q.id).il, me(m, q.id).xp, me(m, q.id).ex])));
      }
      return { log, pre: sys.stats.prefetchRays };
    };
    const lo = play(0.0001), hi = play(20);
    expect(hi.pre).toBeGreaterThan(lo.pre);
    expect(hi.log).toEqual(lo.log);
  });
});
