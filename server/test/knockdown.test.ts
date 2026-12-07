import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import {
  CONFIG, World, CAUSE, MODE, KNOCK_CAUSES, CHANNEL_KINDS, type MapData, type InputCmd, type GameEvent,
  emptyInput, playerRadius, playerSpeed, charMass,
} from '@dr/shared';
import { Match } from '../src/gameplay/match';
import { movement } from '../src/gameplay/systems/movement';
import { knockdown } from '../src/gameplay/systems/knockdown';
import { arena, roster, setSize } from './helpers';

/**
 * Build 2, server half: knockdowns and vehicle strikes. Run over = knock + capped damage through damageExact with
 * CAUSE.ram, never an automatic kill; the anti-lock window holds for any caller of services.knock; at the four
 * contract sizes the mass ratio decides. CONFIG.features.move2 is switched on inside each test and restored after it.
 */
const features = { ...CONFIG.features };
afterEach(() => { Object.assign(CONFIG.features, features); });
beforeEach(() => { CONFIG.features.chassis = false; }); // these strikes come from the v1 taxi this file sets up by hand (taxi.speed, yaw); chassis bodies striking: vehicles.test.ts

const HEIGHTS = [0.1524, 2.4, 39, 392];
const S = CONFIG.strike, K = CONFIG.move.knock, D = CONFIG.move.down;
const DEBUG = KNOCK_CAUSES.indexOf('debug'), VEH = KNOCK_CAUSES.indexOf('vehicle');
const open = (): MapData => ({
  meta: { name: 't', radius: 100000, source: '', license: '', seed: 1, tallest: { i: 0, h: 10, n: 't' }, center: { lon: 0, lat: 0, label: '' } },
  buildings: [], roads: [], areas: [], waterways: [], cars: [], trees: [], spawns: [[5000, 5000, 0], [5100, 5000, 0], [5200, 5000, 0]],
});

/**
 * Victim `a` of height h stands at the origin; `b` (1.2 m) drives taxi 1 north (yaw 0 = towards -z) from far enough
 * south that the box starts clear of a, at `speed` m/s, holding `throttle`. Taxis 0 and 2 are gone.
 */
function road(h: number, speed: number, throttle = 1) {
  const m = new Match(new World(open()), roster(3), { seed: 7, systems: [movement(), knockdown()] });
  const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  const [a, b, c] = [...m.players.values()];
  for (const p of [a, b, c]) { m.services.unseat(p); p.protectedUntil = 0; }
  setSize(a, h); a.x = 0; a.z = 0; setSize(b, 1.2192); c.x = 9000; c.z = 9000;
  m.vehicles[0].gone = true; m.vehicles[2].gone = true;
  const taxi = m.vehicles[1]; taxi.x = 0; taxi.z = playerRadius(h) + CONFIG.vehicle.length / 2 + 1; taxi.yaw = 0; taxi.speed = speed;
  taxi.driver = b.id; b.vehicle = taxi.id; b.x = taxi.x; b.z = taxi.z;
  let seq = 0;
  const drive = (n: number, inp: Partial<InputCmd> = { throttle }) => { for (let i = 0; i < n; i++) { m.queueInput(b.id, { ...emptyInput(++seq), ...inp }); m.tick(); } };
  return { m, a, b, taxi, events, drive };
}
const dmgOf = (ev: GameEvent[], id: number) => ev.filter((e): e is Extract<GameEvent, { k: 'dmg' }> => e.k === 'dmg' && e.i === id);
const kdOf = (ev: GameEvent[], id: number) => ev.filter((e): e is Extract<GameEvent, { k: 'kd' }> => e.k === 'kd' && e.i === id);

describe('run over: knock + capped damage, never an automatic kill', () => {
  for (const h of HEIGHTS) it(`a taxi at 15 m/s into a character of h = ${h}: the mass ratio decides`, () => {
    CONFIG.features.move2 = true;
    const { a, b, events, drive } = road(h, 15, 0.3);
    drive(60);
    const kd = kdOf(events, a.id), dmg = dmgOf(events, a.id);
    const share = CONFIG.vehicles.taxi.mass / (CONFIG.vehicles.taxi.mass + charMass(h));
    if (share * 15 * (1 + S.restitution) >= S.knockDvFrac * playerSpeed(h)) {                     // 0.1524 m and 2.4 m
      expect(kd.length).toBe(1); expect(kd[0]).toMatchObject({ by: b.id, c: VEH });
      expect(dmg.length).toBe(1); expect(dmg[0]).toMatchObject({ by: b.id, w: CAUSE.ram });
      expect(a.maxHp - a.hp).toBeGreaterThan(0); expect(a.maxHp - a.hp).toBeLessThanOrEqual(S.maxDamageFrac * a.maxHp + 1e-9);
    } else {                                                                                       // 39 m and 392 m: the taxi bounces off an ankle
      expect(kd).toEqual([]); expect(dmg).toEqual([]); expect(a.hp).toBe(a.maxHp); expect(a.mode).toBe(MODE.normal);
    }
    expect(a.alive).toBe(true);
    expect(events.filter((e) => e.k === 'dmg' && e.w === undefined)).toEqual([]);                  // core's v1 ram (a weapon-path dmg without `w`) never ran
  });

  for (const h of HEIGHTS) it(`flat out (${CONFIG.vehicle.maxSpeed} m/s) into a character of h = ${h} at full health: at most strike.maxDamageFrac, alive`, () => {
    CONFIG.features.move2 = true;
    const { a, drive } = road(h, CONFIG.vehicle.maxSpeed);
    drive(40);
    expect(a.alive).toBe(true); expect(a.hp).toBeGreaterThanOrEqual(a.maxHp * (1 - S.maxDamageFrac) - 1e-9);
  });

  it('a strike can still finish a character that was already hurt, and the driver is credited with CAUSE.ram', () => {
    CONFIG.features.move2 = true;
    const { a, b, events, drive } = road(2.4, 30);
    a.hp = a.maxHp * 0.3;
    drive(20);
    expect(a.alive).toBe(false);
    expect(events).toContainEqual(expect.objectContaining({ k: 'kill', v: a.id, by: b.id, w: CAUSE.ram }));
    expect(kdOf(events, a.id)).toEqual([]);                                                        // no knockdown event for a corpse
  });

  it('one strike per (vehicle, character) pair per strike.pairCooldownTicks, however long they stay in contact', () => {
    CONFIG.features.move2 = true;
    const { m, a, taxi, events } = road(2.4, 4);
    for (let t = 0; t < 3 * S.pairCooldownTicks; t++) {
      a.x = 0; a.z = 0; a.mode = MODE.normal; a.mt = 0; a.vx = 0; a.vz = 0; a.braceT = 0; a.downT = 0;
      taxi.x = 0; taxi.z = playerRadius(2.4) + CONFIG.vehicle.length / 2 - 0.1; taxi.speed = 4;
      m.tick();
    }
    expect(dmgOf(events, a.id).length).toBe(3);
  });

  it('a character lying on the ground takes strike.downedDamageMult of the damage', () => {
    CONFIG.features.move2 = true;
    const hurt = (down: boolean) => {
      const { m, a, taxi } = road(2.4, 8, 0);
      if (down) expect(m.services.knock(a, 0, 0, 90, DEBUG, -1)).toBe(true);
      for (let t = 0; t < 15; t++) { taxi.speed = 8; m.tick(); }                                    // the same closing speed whenever the contact starts
      return a.maxHp - a.hp;
    };
    const up = hurt(false), down = hurt(true);
    expect(up).toBeGreaterThan(0); expect(down).toBeCloseTo(up * S.downedDamageMult, 6);
  });

  it('riders are not struck: a taxi driving through a parked one leaves its driver alone', () => {
    CONFIG.features.move2 = true;
    const { m, a, events, drive } = road(1.2192, 15);
    const parked = m.vehicles[0]; parked.gone = false; parked.x = 0; parked.z = 0; parked.speed = 0; parked.yaw = 0; parked.driver = a.id; a.vehicle = parked.id;
    drive(30);
    expect(dmgOf(events, a.id)).toEqual([]); expect(kdOf(events, a.id)).toEqual([]);
  });

  it('switch off: the knockdown system strikes nobody and core\'s v1 ram is the one damage path (one dmg, v1 form)', () => {
    CONFIG.features.move2 = false; // the shipped tree has it on; afterEach restores
    const { a, events, drive } = road(1.2192, 15);
    drive(30);
    const dmg = dmgOf(events, a.id); expect(dmg.length).toBe(1); expect(dmg[0].w).toBeUndefined();
    expect(kdOf(events, a.id)).toEqual([]); expect(a.mode).toBe(MODE.normal);
  });
});

describe('services.knock: the one way to knock a character down', () => {
  it('applies applyKnock, emits `kd`, interrupts a channel that lists knock; refused for riders, the dead and the braced', () => {
    CONFIG.features.move2 = true;
    const { m, ps: [a, b], events } = arena(2, { systems: [movement(), knockdown()] });
    expect(m.services.startChannel(a, CHANNEL_KINDS.indexOf('bandage'), 90, { interrupt: ['knock'], done: () => true })).toBe(true);
    expect(m.services.knock(a, 3, -4, 40, DEBUG, b.id)).toBe(true);
    expect(a.mode).toBe(MODE.down);
    const kd = kdOf(events, a.id); expect(kd.length).toBe(1);
    expect(kd[0]).toEqual({ k: 'kd', i: a.id, by: b.id, c: DEBUG, v: [Math.round(a.vx * 100) / 100, 0, Math.round(a.vz * 100) / 100], t: a.mt });
    expect(events).toContainEqual({ k: 'chanx', i: a.id, c: CHANNEL_KINDS.indexOf('bandage'), ok: 0 });
    b.vehicle = 0; expect(m.services.knock(b, 3, 0, 40, DEBUG, -1)).toBe(false); b.vehicle = -1;
    b.alive = false; expect(m.services.knock(b, 3, 0, 40, DEBUG, -1)).toBe(false); b.alive = true;
    a.braceT = 5; a.mode = MODE.normal; expect(m.services.knock(a, 3, 0, 40, DEBUG, -1)).toBe(false);
    expect(kdOf(events, a.id).length).toBe(1);
  });

  it('`dbg kd` knocks me down with the launch velocity asked for (cause debug)', () => {
    CONFIG.features.move2 = true;
    const { m, ps: [a], events } = arena(2, { systems: [movement(), knockdown()] });
    m.debug(a.id, 'kd', 2, 0);
    expect(a.mode).toBe(MODE.down); expect(a.vx).toBe(2);
    expect(kdOf(events, a.id)[0]).toMatchObject({ by: -1, c: DEBUG });
    expect(m.snapshot().p.find((p) => p.i === a.id)).toMatchObject({ m: MODE.down, mt: a.mt });
  });

  for (const h of HEIGHTS) it(`anti-lock at h = ${h}: knocked whenever possible for 30 s, never more than knock.maxDownInWindow helpless states in any knock.windowTicks`, () => {
    CONFIG.features.move2 = true;
    const { m, ps: [a] } = arena(2, { systems: [movement(), knockdown()] });
    setSize(a, h);
    const helpless: number[] = []; let accepted = 0;
    for (let t = 0; t < 900; t++) {
      if (m.services.knock(a, playerSpeed(h), 0, D.maxTicks, DEBUG, -1)) accepted++;
      m.tick();
      helpless.push(a.mode === MODE.down || a.mode === MODE.getup ? 1 : 0);
    }
    let worst = 0;
    for (let i = 0; i + K.windowTicks <= helpless.length; i++) { let s = 0; for (let j = i; j < i + K.windowTicks; j++) s += helpless[j]; worst = Math.max(worst, s); }
    expect(worst).toBeLessThanOrEqual(K.maxDownInWindow); expect(accepted).toBeGreaterThanOrEqual(5);
    expect(a.alive).toBe(true);                                                                    // a knock alone never hurts
  });
});

describe('the vehicle strike sees the hitbox', () => {
  it('a character lying in the road is struck (lower hitbox, no invulnerability); one standing well beside the lane is not', () => {
    CONFIG.features.move2 = true;
    const { m, a, events, drive } = road(2.4, 10, 0);
    m.services.knock(a, 0, 0, 120, DEBUG, -1);
    drive(20);
    expect(dmgOf(events, a.id).length).toBe(1);
    const side = road(2.4, 10, 0); side.a.x = CONFIG.vehicle.width / 2 + playerRadius(2.4) + 0.05;
    side.drive(20); expect(dmgOf(side.events, side.a.id)).toEqual([]);
  });
});

describe('the gates of a strike (review fixes)', () => {
  /** road(), with the taxi's body as heavy as `massX` x the victim (so the mass ratio never decides) and lifted by `lift` metres. */
  const heavy = (h: number, speed: number, lift: number) => {
    const r = road(h, speed, 0);
    const orig = r.m.services.vehicleBody;
    r.m.services.vehicleBody = (v, out) => { if (!orig(v, out)) return false; out.mass = 1e4 * charMass(h); out.y += lift; return true; };
    return r;
  };
  const hold = (r: ReturnType<typeof road>, speed: number, n: number) => { for (let t = 0; t < n; t++) { r.taxi.speed = speed; r.m.tick(); } };

  for (const h of HEIGHTS) it(`a body slower than strike.minSpeed strikes nobody, even when the character runs into it fast (running into a parked car is not being run over) [h = ${h}]`, () => {
    CONFIG.features.move2 = true;
    // the character closes at 2 x minSpeed on its own (set after its step, as a sprint or a slide would leave it), so
    // vehicleStrike's own closing-speed test would pass: only the gate on the BODY's speed keeps this from being a strike
    const into = (body: number) => {
      const r = road(h, body, 0);
      const orig = r.m.services.vehicleBody;
      r.m.services.vehicleBody = (v, out) => { if (!orig(v, out)) return false; out.mass = 1e4 * charMass(h); return true; };
      r.m.systems.add({ id: 'wounds', playerPost: (_m, p) => { if (p === r.a) { p.vx = 0; p.vz = 2 * S.minSpeed; } } });
      const n = Math.ceil(((playerRadius(h) * 2 + CONFIG.vehicle.length + 2) / (body + 2 * S.minSpeed)) * 30) + 10;
      hold(r, body, n);
      return kdOf(r.events, r.a.id).length + dmgOf(r.events, r.a.id).length;
    };
    expect(into(0.5 * S.minSpeed)).toBe(0);
    expect(into(1.5 * S.minSpeed)).toBeGreaterThan(0);
  });

  for (const h of HEIGHTS) it(`a body whose lowest point is above the character's head strikes nobody (a helicopter hovering over it) [h = ${h}]`, () => {
    CONFIG.features.move2 = true;
    const low = heavy(h, 15, 0); hold(low, 15, 90);
    expect(dmgOf(low.events, low.a.id).length).toBeGreaterThan(0);                                   // a giant's leg stays in contact for more than one pair cooldown
    const lift = h + 2 * CONFIG.vehicle.length;                                                       // well clear of the head whatever the body's half height
    const high = heavy(h, 15, lift); hold(high, 15, 90);
    expect(kdOf(high.events, high.a.id)).toEqual([]); expect(dmgOf(high.events, high.a.id)).toEqual([]); expect(high.a.hp).toBe(high.a.maxHp);
  });

  for (const h of HEIGHTS) it(`kd carries the launch velocity rounded to 0.01 (the exact one is the server's) [h = ${h}]`, () => {
    CONFIG.features.move2 = true;
    const { m, ps: [a], events } = arena(2, { systems: [movement(), knockdown()] });
    setSize(a, h);
    expect(m.services.knock(a, 0.123456 * playerSpeed(h), -0.0987654 * playerSpeed(h), 40, DEBUG, -1)).toBe(true);
    const v = kdOf(events, a.id)[0].v!;
    expect(v).toEqual([Math.round(a.vx * 100) / 100, 0, Math.round(a.vz * 100) / 100]);
    for (const c of v) expect(Math.round(c * 100) / 100).toBe(c);
    expect(a.vx === v[0] && a.vz === v[2]).toBe(false);                                               // the exact velocity has more digits than the wire's
  });
});
