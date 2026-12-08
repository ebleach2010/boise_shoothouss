import { describe, it, expect } from 'vitest';
import {
  CONFIG, WEAPONS, WEAPON_ORDER, secToTicks, charMass, kneeHeight, stepHeight, sprintSpeed, bulbRange, configHash, playerSpeed, playerRadius, sizeScale, DT,
  fnv1a, streamSeed, mulberry32, PROTOCOL_VERSION, VEHICLE_KINDS, ITEM_KINDS, INV_KINDS, OFFER_KINDS, LOOT_KINDS, VENUE_KINDS, SEAT_ROLES,
} from '@dr/shared';

const HEIGHTS = [0.1524, 2.4, 39, 392];
const keys = (o: object) => Object.keys(o).sort();
const sorted = (a: readonly string[]) => [...a].sort();

describe('v2 config helpers at 0.1524, 2.4, 39 and 392 m', () => {
  it('timers are whole ticks', () => {
    expect(secToTicks(1.25)).toBe(38); expect(secToTicks(0.4)).toBe(12); expect(secToTicks(3.0)).toBe(90); expect(secToTicks(0)).toBe(0); expect(secToTicks(DT)).toBe(1);
    expect(secToTicks(CONFIG.exposure.flashlightSeconds)).toBe(38); expect(secToTicks(CONFIG.exposure.muzzleSeconds)).toBe(12); expect(secToTicks(CONFIG.wounds.bandage.seconds)).toBe(90);
  });
  it('mass follows the cube law through 70 kg at 1.7 m', () => {
    expect(charMass(1.7)).toBeCloseTo(70, 10);
    const want = [0.050431998306533686, 196.96315896600856, 845171.9926725016, 858241432.9330349];
    HEIGHTS.forEach((h, i) => expect(charMass(h) / want[i]).toBeCloseTo(1, 12));
    expect(charMass(392) / charMass(39)).toBeCloseTo((392 / 39) ** 3, 6);
  });
  it('knee and step heights, sprint speed and bulb range scale with the character', () => {
    for (const h of HEIGHTS) {
      expect(kneeHeight(h)).toBeCloseTo(h * 0.28, 12); expect(stepHeight(h)).toBeCloseTo(h * 0.12, 12); expect(stepHeight(h)).toBeLessThan(kneeHeight(h));
      expect(sprintSpeed(h)).toBeCloseTo(playerSpeed(h) * CONFIG.move.sprintMult, 10); expect(sprintSpeed(h)).toBeLessThanOrEqual(CONFIG.player.maxSpeed);
      expect(bulbRange(h)).toBeGreaterThanOrEqual(CONFIG.light.bulb.minRange); expect(bulbRange(h)).toBeGreaterThan(playerRadius(h));
      // a roll or dive never moves farther in one sub-step than the collision radius can catch
      const perTick = playerSpeed(h) * Math.max(CONFIG.move.roll.speedFrac, CONFIG.move.dive.speedFrac, CONFIG.move.sprintMult) * DT;
      expect(perTick / CONFIG.move.maxSubsteps).toBeLessThan(Math.max(0.03, playerRadius(h) * 0.9));
    }
    expect(bulbRange(0.1524)).toBe(0.35); expect(bulbRange(392)).toBe(588); expect(sprintSpeed(2.4)).toBeCloseTo(8.259970048431281, 10);
    expect(sizeScale(0.1524)).toBe(1);
  });
  it('configHash is a stable fingerprint that moves with any tunable', () => {
    const a = configHash(); expect(a).toBe(configHash()); expect(Number.isInteger(a)).toBe(true); expect(a).toBeGreaterThanOrEqual(0); expect(a).toBeLessThan(2 ** 32);
    const keep = CONFIG.strike.minSpeed; CONFIG.strike.minSpeed = keep + 0.5; const b = configHash(); CONFIG.strike.minSpeed = keep;
    expect(b).not.toBe(a); expect(configHash()).toBe(a);
  });
  it('named random streams are independent of each other and repeatable', () => {
    expect(fnv1a('')).toBe(0x811c9dc5); expect(fnv1a('a')).toBe(0xe40c292c); expect(fnv1a('foobar')).toBe(0xbf9cf968);
    expect(streamSeed(7, 'loot')).toBe(streamSeed(7, 'loot')); expect(streamSeed(7, 'loot')).not.toBe(streamSeed(7, 'light')); expect(streamSeed(7, 'loot')).not.toBe(streamSeed(8, 'loot'));
    const r1 = mulberry32(streamSeed(7, 'loot')), r2 = mulberry32(streamSeed(7, 'loot')); for (let i = 0; i < 5; i++) expect(r1()).toBe(r2());
  });
  it('a stream seed does not give the match seed or another stream away', () => {
    // the old mix was seed XOR fnv1a(name): one known stream seed undid to the match seed and from there to every other stream
    for (const seed of [7, 12345, 0x7fffffff, 0xdeadbeef]) {
      const leaked = streamSeed(seed, 'world'); const guess = (leaked ^ fnv1a('world')) >>> 0;
      expect(guess).not.toBe(seed >>> 0); expect(streamSeed(guess, 'loot')).not.toBe(streamSeed(seed, 'loot'));
      expect(Number.isInteger(leaked)).toBe(true); expect(leaked).toBeGreaterThanOrEqual(0); expect(leaked).toBeLessThan(2 ** 32);
    }
    expect([streamSeed(7, 'loot'), streamSeed(7, 'light'), streamSeed(8, 'loot')]).toEqual([1770429227, 156838690, 1487232725]); // pinned: these seed content, so the mix is part of the game's data
  });
});

describe('v2 config sections', () => {
  it('only the switches of the builds that landed are on (lighting: Build 1, move2: Build 2, chassis: Build 3); the others change no behaviour', () => {
    expect(Object.entries(CONFIG.features).filter(([, v]) => v).map(([k]) => k)).toEqual(['lighting', 'move2', 'chassis']);
    expect(WEAPON_ORDER.length).toBe(7); expect(keys(WEAPONS)).toEqual(sorted(WEAPON_ORDER)); // the knife joins in Build 5's switch-on commit
    expect(CONFIG.net.protocol).toBe(PROTOCOL_VERSION);
  });
  it('is plain finite data (it is hashed and may be sent)', () => {
    const walk = (v: unknown, at: string): void => {
      if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error('not finite: ' + at); }
      else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`));
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${at}.${k}`);
      else if (typeof v !== 'string' && typeof v !== 'boolean') throw new Error('unexpected value at ' + at);
    };
    walk(CONFIG, 'CONFIG'); expect(JSON.parse(JSON.stringify(CONFIG))).toEqual(CONFIG);
  });
  it('tables keyed by a protocol enumeration cover exactly that enumeration', () => {
    expect(keys(CONFIG.items.defs)).toEqual(sorted(ITEM_KINDS)); expect(keys(CONFIG.items.despawn)).toEqual(sorted(ITEM_KINDS));
    expect(keys(CONFIG.economy.offers)).toEqual(sorted(OFFER_KINDS)); expect(keys(CONFIG.economy.bagMax)).toEqual(sorted(INV_KINDS));
    expect(keys(CONFIG.loot.table)).toEqual(sorted(LOOT_KINDS)); expect(keys(CONFIG.light.venue)).toEqual(sorted(VENUE_KINDS));
    for (const k of VEHICLE_KINDS) if (k !== 'heli') expect(CONFIG.vehicles[k].mass).toBeGreaterThan(0);
    for (const o of Object.values(CONFIG.economy.offers)) { expect(o.price).toBeGreaterThan(0); for (const v of o.at) expect(VENUE_KINDS).toContain(v); }
    for (const w of [...CONFIG.disarm.neverDrop, ...CONFIG.replay.weapons.filter((x) => x !== 'knife')]) expect(WEAPON_ORDER).toContain(w);
  });
  it('the item cap can always make room: crates are outside it and every kind that never despawns can be evicted', () => {
    const I = CONFIG.items; const evict: readonly string[] = I.evict;
    for (const k of evict) expect(ITEM_KINDS).toContain(k as never);
    expect(evict).not.toContain('crate'); expect(new Set(evict).size).toBe(evict.length); expect(evict[0]).toBe('can');
    for (const k of ITEM_KINDS) if (k !== 'crate' && I.despawn[k] === 0) expect(evict).toContain(k); // 0 = never despawns on its own
    // the crate population alone is larger than the cap: it must not be counted against it
    const crates = CONFIG.loot.cityCount + CONFIG.loot.perVenue * (CONFIG.venues.minBars + CONFIG.venues.minGas + CONFIG.venues.shopCount);
    expect(crates).toBeGreaterThan(I.maxWorld);
  });
  it('the starvation rule has its numbers and the old vehicle-only one is gone', () => {
    const N = CONFIG.net as Record<string, unknown>; expect(N.starveTicks).toBeUndefined();
    expect(CONFIG.net.holdTicks).toBeGreaterThan(0); expect(CONFIG.net.owedMax).toBeGreaterThanOrEqual(CONFIG.net.holdTicks); expect(CONFIG.net.owedMax).toBeLessThanOrEqual(CONFIG.net.maxReplayTicks);
  });
  it('vehicle tunings are self-consistent', () => {
    const { taxi, car, moto } = CONFIG.vehicles;
    expect(taxi.engine.topSpeed).toBe(CONFIG.vehicle.maxSpeed); expect(taxi.hp).toBe(0); expect(car.hp).toBeGreaterThan(0);
    expect(car.seats.length).toBe(4); expect(taxi.seats.length).toBe(2); expect(moto.seats.length).toBe(1); expect(moto.wheels).toBe(2); expect(moto.lean).toBeDefined();
    expect(car.engine).not.toBe(taxi.engine); // each kind owns its numbers: tuning one never moves another
    for (const t of [taxi, car, moto]) {
      expect(t.seats[0][0]).toBe(SEAT_ROLES.indexOf('driver')); for (const s of t.seats) { expect(s.length).toBe(4); expect(SEAT_ROLES[s[0]]).toBeDefined(); }
      expect(t.comY).toBeLessThan(t.half[1] * 2); expect(t.wheelBase).toBeLessThan(t.half[2] * 2);
      const zeta = t.susp.c / (2 * Math.sqrt(t.susp.k * (t.mass / t.wheels))); expect(zeta).toBeGreaterThan(0.25); expect(zeta).toBeLessThan(1); // damped, not dead
      const drag = 0.6 * t.cdA * t.engine.topSpeed ** 3; expect(t.engine.powerKw * 1000).toBeGreaterThan(drag); // enough power to reach the governed top speed
      // the exact throttle curve stays close to v1's pow(t, 1.6)
      for (let x = 0.1; x <= 1; x += 0.1) expect(Math.abs(x * (t.engine.throttleLow + (1 - t.engine.throttleLow) * x) - Math.pow(x, 1.6))).toBeLessThan(0.03);
    }
    const H = CONFIG.heli; expect(H.hoverCollective * H.thrustG).toBeCloseTo(1, 1); expect(H.ceiling[1]).toBeGreaterThan(392); expect(H.seats.map((s) => SEAT_ROLES[s[0]])).toEqual(['driver', 'gunner']);
  });
  it('bleeding, growth and replay rules the directive fixed', () => {
    const W = CONFIG.wounds; expect(W.minor.floorFrac).toBeGreaterThan(0); expect(W.major.lethal).toBe(true); expect(W.bandage.healFrac).toBe(0);
    const G = CONFIG.effects.growth; expect(G.factor).toBe(2); expect(G.affectsDamage || G.affectsMaxHp || G.countsForVictory || G.stack).toBe(false);
    const A = CONFIG.effects.alcohol; expect(A.spreadMult).toBe(2); expect(A.damageMult).toBe(3);
    expect(CONFIG.flashlight.damageDealtMult).toBe(2); expect(CONFIG.flashlight.damageTakenMult).toBe(2); expect(CONFIG.move.roll.damageTakenMult).toBe(1);
    expect(CONFIG.strike.maxDamageFrac).toBeLessThan(1); expect(CONFIG.replay.seconds).toBe(5); expect(CONFIG.smoke.credits).toBe(2);
    expect(Object.values(CONFIG.loot.table).every((w) => w > 0)).toBe(true);
    expect(CONFIG.loot.table.kitCar).toBeGreaterThan(CONFIG.loot.table.kitMoto); expect(CONFIG.loot.table.kitMoto).toBeGreaterThan(CONFIG.loot.table.kitHeli);
  });
});
