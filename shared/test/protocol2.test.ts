import { describe, it, expect } from 'vitest';
import {
  CONFIG, F, FX, VF, B, CAUSE, PROTOCOL_VERSION, PICKUP_KINDS, VEHICLE_KINDS, SEAT_ROLES, ITEM_KINDS, INV_KINDS, OFFER_KINDS, LOOT_KINDS, EFFECT_KINDS, CHANNEL_KINDS,
  KNOCK_CAUSES, DENY, VENUE_KINDS, SCENE_IDS, HELD_KINDS, type SceneStep, offersAt, venueOpen, generateVenues, reachFor, pickInteraction, deployPose, venueInReach, buildProvingGround, sceneDef,
  type Venue, type Snapshot, type PSnap, type VSnap, type MeSnap, type GameEvent, type ClientMsg,
} from '@dr/shared';

const bitsOk = (o: Record<string, number>) => { const v = Object.values(o); expect(new Set(v).size).toBe(v.length); for (const b of v) { expect(b).toBeGreaterThan(0); expect(b & (b - 1)).toBe(0); } };

describe('protocol v2 is additive', () => {
  it('v1 bit and code values did not move', () => {
    expect(F).toMatchObject({ alive: 1, flash: 2, rampage: 4, cover: 8, protected: 16, connected: 32, reloading: 64, bot: 128, peek: 256 });
    expect(VF).toMatchObject({ engine: 1, lights: 2 }); expect(B).toMatchObject({ sneak: 1, cover: 2, rampage: 4, brake: 8 });
    expect(CAUSE).toMatchObject({ env: -1, collapse: -2, ram: -3, stomp: -4 });
    expect(PICKUP_KINDS).toEqual(['ammo', 'health', 'smg', 'rifle', 'grenade', 'sniper', 'rocket']);
  });
  it('flag sets are distinct single bits and cause codes are distinct negatives', () => {
    bitsOk(F); bitsOk(FX); bitsOk(VF); bitsOk(B); expect(F.sprint).toBe(512); expect(B.sprint).toBe(16); expect(B.roll).toBe(32);
    const c = Object.values(CAUSE); expect(new Set(c).size).toBe(c.length); expect(c.every((v) => v < 0)).toBe(true);
    expect(Math.max(...Object.values(FX))).toBeLessThan(65536); expect(FX.cough).toBe(128); expect(PROTOCOL_VERSION).toBe(2); // FX is a 16-bit mask; the first eight bits did not move
    expect(F.hidden).toBe(1024); expect(HELD_KINDS[0]).toBe('none'); expect(HELD_KINDS).toContain('can'); expect(DENY).toContain('occupied'); expect(DENY.indexOf('blocked')).toBe(7);
  });
  it('index tables have no repeats (the wire carries the index)', () => {
    for (const t of [VEHICLE_KINDS, SEAT_ROLES, ITEM_KINDS, INV_KINDS, OFFER_KINDS, LOOT_KINDS, EFFECT_KINDS, CHANNEL_KINDS, KNOCK_CAUSES, DENY, VENUE_KINDS, SCENE_IDS, HELD_KINDS]) { expect(t.length).toBeGreaterThan(1); expect(new Set(t).size).toBe(t.length); }
    expect(VEHICLE_KINDS[0]).toBe('taxi'); // VSnap.k is omitted for index 0, which must stay the v1 vehicle
    expect(SEAT_ROLES[0]).toBe('driver');
  });
  it('a v1 snapshot is still a valid Snapshot and the v2 fields are all optional', () => {
    const p: PSnap = { i: 0, x: 0, z: 0, yw: 0, pt: 0, h: 1, hp: 1, mh: 1, k: 0, lk: 0, d: 0, f: 1, w: 0, vh: -1, sq: 0, mg: 0, rs: 0, gr: 0, hk: 0, inv: 1, rl: 0 };
    const v: VSnap = { i: 0, x: 0, z: 0, yw: 0, sp: 0, f: 1, dr: -1 };
    const s: Snapshot = { t: 'snap', time: 0, p: [p], v: [v], pr: [] };
    expect(Object.keys(s)).toEqual(['t', 'time', 'p', 'v', 'pr']);
    const me: MeSnap = {}; const full: Snapshot = { ...s, tk: 1, it: [[1, 0, 0, 0]], me }; expect(JSON.parse(JSON.stringify(full)).me).toEqual({});
    const evs: GameEvent[] = [{ k: 'kd', i: 0, by: -1, c: KNOCK_CAUSES.indexOf('trip'), v: [0, 0, 0], t: 27 }, { k: 'deny', a: 'buy', r: DENY.indexOf('broke') }, { k: 'kill', v: 1, by: 0, w: CAUSE.bleed, h: 1, streak: 1 },
      { k: 'crate', id: 4, by: 1 }, { k: 'loot', id: 4, loot: [[LOOT_KINDS.indexOf('kitHeli'), 1]] }, { k: 'dmg', i: 1, by: -1, a: 2, hp: 50, w: CAUSE.bleed }, { k: 'shot', i: 2, w: CAUSE.turret, o: [0, 60, 0], e: [0, 0, 0], hit: -1, tv: 5 }];
    expect('loot' in evs[3]).toBe(false); // the public crate event carries no loot: the opener gets a separate private `loot`
    const msgs: ClientMsg[] = [{ t: 'act', a: 'seat', v: 3, w: -1 }, { t: 'act', a: 'reload' }, { t: 'dbg', c: 'veh', a: VEHICLE_KINDS.indexOf('heli') }, { t: 'echo', n: 1 }];
    expect(evs.length + msgs.length).toBe(11);
    const me2: MeSnap = { mv: new Array(15).fill(0), cv: [3, 1, 0.123456789], ow: 2, tr: 300 }; expect(me2.cv![2]).toBe(0.123456789); // exact, not the rounded PSnap.cv
    const hidden: PSnap = { ...p, f: F.connected | F.alive | F.hidden, hd: HELD_KINDS.indexOf('can') }; expect(hidden.f & F.hidden).toBe(1024);
  });
});

describe('venues, interaction and scenes', () => {
  it('each venue kind sells what the price list says', () => {
    const names = (k: string) => offersAt(VENUE_KINDS.indexOf(k as never)).map((i) => OFFER_KINDS[i]);
    expect(names('bar')).toEqual(['beer', 'whiskey', 'food', 'cigs']); expect(names('shop')).toEqual(['food', 'energy', 'bandage', 'cigs', 'knife', 'ammo']); expect(names('gas')).toEqual(['food', 'energy', 'bandage', 'cigs', 'ammo']);
    expect(offersAt(99)).toEqual([]);
    for (const o of OFFER_KINDS) expect(VENUE_KINDS.some((_, k) => offersAt(k).includes(OFFER_KINDS.indexOf(o)))).toBe(true); // everything is for sale somewhere
  });
  it('a venue closes with its building', () => {
    const v: Venue = { id: 0, kind: 0, b: 12, name: 'BAR', x: 0, z: 0, dx: 0, dz: 0, nx: 0, nz: 1 };
    expect(venueOpen(v, new Set())).toBe(true); expect(venueOpen(v, new Set([11]))).toBe(true); expect(venueOpen(v, new Set([12]))).toBe(false);
  });
  it('reach is the human reach up to human size and grows with giants', () => {
    const R = CONFIG.interact.reach;
    expect(reachFor('seat', 0.1524)).toBe(R.seat); expect(reachFor('counter', 1.7)).toBe(R.counter); expect(reachFor('crate', 39)).toBeCloseTo(R.crate * 39 / 1.7, 9); expect(reachFor('item', 392)).toBeCloseTo(R.item * 392 / 1.7, 9);
    expect(R.seat).toBe(CONFIG.vehicle.enterReach); // boarding reach did not change
  });
  it('builders are contract stubs', () => {
    const none = new Set<number>(); const t = { kind: 'seat' as const, id: 0, sub: 0, x: 0, y: 0, z: 0, dist: 0 };
    expect(() => generateVenues(null as never, 1)).toThrow('not implemented: generateVenues');
    expect(() => pickInteraction(0, 0, 1, 0, [], null as never, none, t)).toThrow('not implemented: pickInteraction');
    expect(() => venueInReach(0, 0, 1, [], null as never, none)).toThrow('not implemented: venueInReach');
    expect(() => deployPose(1, 0, 0, 1, 0, 0, null as never, { x: 0, y: 0, z: 0, yaw: 0 })).toThrow('not implemented: deployPose');
    // a scene can hold an input and assert an outcome, so the vehicle course is a regression test and not just a set-up
    const steps: SceneStep[] = [{ at: 0, who: 0, c: 'veh', a: 1 }, { at: 30, who: 0, inp: { throttle: 1, steer: 0.2 }, ticks: 240 }, { at: 60, who: 0, act: 'lights' }, { at: 90, who: 1, fire: true }, { at: 300, who: 0, expect: { x: 120, z: 0, r: 6, veh: true, maxSpeed: 60 } }];
    expect(steps.filter((s) => 'inp' in s).length).toBe(1); expect(steps.filter((s) => 'expect' in s).length).toBe(1); expect(SCENE_IDS).toContain('slice');
    expect(() => buildProvingGround()).toThrow('not implemented: buildProvingGround'); expect(() => sceneDef('gfx-bench')).toThrow('not implemented: sceneDef');
  });
});
