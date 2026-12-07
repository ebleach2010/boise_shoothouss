/**
 * Build 3, server half: the deploy system (systems/deploy.ts) with CONFIG.features.chassis on. Owns the proof that
 *  - `act item` with a kit runs a deploy channel, and only when it completes builds the vehicle (`veh+`) where
 *    interact.ts deployPose says, and then takes the kit (give before take);
 *  - the spot is the server's: never onto a player or a vehicle ('occupied'), a wall ('indoors' / 'blocked'), over
 *    the cap ('cap'), by a character too big to ride ('tooBig' at 2.4, 39 and 392 m; a 39 m bystander's legs fill
 *    the spot of a six-inch deployer), checked when the channel starts AND when it completes;
 *  - an interrupted or refused deploy costs nothing; every refusal is a private `deny`;
 *  - kits of a kind that is off (the helicopter) and every other `item` are left to other systems.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CHANNEL_KINDS, CONFIG, DENY, INV_KINDS, VEHICLE_KINDS, secToTicks, type GameEvent } from '@dr/shared';
import type { Player } from '../src/gameplay/match';
import { setup, idle, put } from './vehicles.kit';
import { setSize } from './helpers';
import type { MatchSystem } from '../src/gameplay/system';

type Ev<K extends GameEvent['k']> = Extract<GameEvent, { k: K }>;
type Tagged = GameEvent & { to?: number };
const of = <K extends GameEvent['k']>(events: GameEvent[], k: K) => events.filter((e): e is Ev<K> => e.k === k && !('to' in e));
const denied = (ev: GameEvent[], id: number) => (ev as Tagged[]).filter((e) => e.k === 'deny' && e.to === id).map((e) => [(e as Ev<'deny'>).a, DENY[(e as Ev<'deny'>).r]]);
const KIT_CAR = INV_KINDS.indexOf('kitCar'), KIT_MOTO = INV_KINDS.indexOf('kitMoto'), KIT_HELI = INV_KINDS.indexOf('kitHeli');
const CAR = VEHICLE_KINDS.indexOf('car'), MOTO = VEHICLE_KINDS.indexOf('moto');
const TICKS = secToTicks(CONFIG.deploy.seconds);
const HEIGHTS = [0.1524, 2.4, 39, 392];

beforeEach(() => { CONFIG.features.chassis = true; });
const features = { ...CONFIG.features };
afterEach(() => { Object.assign(CONFIG.features, features); }); // restores the switches as the tree has them

/** b on foot at (x, z) facing north with one kit of each kind; a in its taxi parked far away. */
function field(x = 0, z = -250) {
  const r = setup(2); const { m, ps } = r; const [a, b] = ps;
  put(m, 0, -100, -250, 0); m.services.unseat(b); m.vehicles[1].gone = true; idle(m, 2);
  m.debug(b.id, 'tp', x, z); b.yaw = 0;
  for (const k of [KIT_CAR, KIT_MOTO, KIT_HELI]) m.services.bagAdd(b, k, 1);
  r.ev.length = 0; return { ...r, a, b };
}
const kits = (r: ReturnType<typeof field>, p: Player) => [KIT_CAR, KIT_MOTO].map((k) => r.m.services.bagCount(p, k));

describe('deploy: a kit becomes a vehicle', () => {
  it('a channel of deploy.seconds, then the car 5 m ahead (`veh+`), then the kit leaves the bag', () => {
    const r = field(); const { m, ev, b } = r; const n0 = m.vehicles.length;
    m.action(b.id, 'item', KIT_CAR);
    expect(of(ev, 'chan')).toEqual([{ k: 'chan', i: b.id, c: CHANNEL_KINDS.indexOf('deploy'), t: TICKS }]);
    expect(kits(r, b)).toEqual([1, 1]); expect(m.vehicles.length).toBe(n0);
    idle(m, TICKS - 1); expect(m.vehicles.length).toBe(n0); expect(of(ev, 'veh+')).toEqual([]); expect(m.snapshot().p.find((p) => p.i === b.id)!.ch).toEqual([CHANNEL_KINDS.indexOf('deploy'), 1]);
    idle(m, 1);
    const add = of(ev, 'veh+'); expect(add.length).toBe(1); expect(add[0].v).toMatchObject({ i: n0, k: CAR, dr: -1 });
    expect(add[0].v.x).toBeCloseTo(0, 2); expect(add[0].v.z).toBeCloseTo(-250 - CONFIG.deploy.distance.car, 2); expect(add[0].v.yw).toBeCloseTo(0, 3);
    expect(of(ev, 'chanx')).toEqual([{ k: 'chanx', i: b.id, c: CHANNEL_KINDS.indexOf('deploy'), ok: 1 }]);
    expect(ev.indexOf(add[0])).toBeLessThan(ev.indexOf(of(ev, 'chanx')[0]));
    expect(kits(r, b)).toEqual([0, 1]); expect(m.snapshotFor(b.id).me!.bag![KIT_CAR]).toBe(0);
    expect(denied(ev, b.id)).toEqual([]);
    // and it is a vehicle like any other: b gets in and drives it
    m.debug(b.id, 'tp', -1.6, -255); m.action(b.id, 'seat', n0, 0); expect(b.vehicle).toBe(n0);
  });
  it('a motorcycle kit: deploy.distance.moto ahead, along the deployer\'s heading', () => {
    const r = field(); const { m, ev, b } = r; b.yaw = 0.7; b.lastInput = { ...b.lastInput, yaw: 0.7 }; m.action(b.id, 'item', KIT_MOTO); idle(m, TICKS); // the server keeps stepping b with its last command: its look direction
    const v = of(ev, 'veh+')[0].v; expect(v.k).toBe(MOTO);
    expect(v.x).toBeCloseTo(-Math.sin(0.7) * CONFIG.deploy.distance.moto, 2); expect(v.z).toBeCloseTo(-250 - Math.cos(0.7) * CONFIG.deploy.distance.moto, 2);
    expect(kits(r, b)).toEqual([1, 0]);
  });
});

describe('deploy: refusals when the channel starts (private `deny`, nothing spent, no channel)', () => {
  it('no kit: nothing; in a vehicle: busy', () => {
    const r = field(); const { m, ev, a, b } = r; m.services.bagTake(b, KIT_CAR, 1);
    m.action(b.id, 'item', KIT_CAR); m.services.bagAdd(a, KIT_CAR, 1); m.action(a.id, 'item', KIT_CAR);
    expect(denied(ev, b.id)).toEqual([['item', 'nothing']]); expect(denied(ev, a.id)).toEqual([['item', 'busy']]); expect(of(ev, 'chan')).toEqual([]);
    expect(ev.filter((e) => e.k === 'deny' && !('to' in e))).toEqual([]);
  });
  it('a player standing on the spot: occupied; a parked vehicle there: occupied', () => {
    const r = field(); const { m, ev, a, b } = r; m.services.unseat(a); m.debug(a.id, 'tp', 0.5, -255);
    m.action(b.id, 'item', KIT_CAR); expect(denied(ev, b.id)).toEqual([['item', 'occupied']]);
    m.debug(a.id, 'tp', 40, -300); put(m, 0, 1, -256, 1.2); idle(m, 2); ev.length = 0;
    m.action(b.id, 'item', KIT_CAR); expect(denied(ev, b.id)).toEqual([['item', 'occupied']]);
    expect(of(ev, 'chan')).toEqual([]); expect(kits(r, b)).toEqual([1, 1]);
  });
  it('facing a wall: indoors; facing a tree or a parked car: blocked', () => {
    const r = field(40, -116); const { m, ev, b } = r; // the Crash Wall (z -121..-120) 4 m ahead: the car would stand in it
    m.action(b.id, 'item', KIT_CAR); expect(denied(ev, b.id)).toEqual([['item', 'indoors']]);
    m.debug(b.id, 'tp', -40, 86); ev.length = 0; m.action(b.id, 'item', KIT_CAR); // the first slalom tree (-40, 81) 5 m ahead
    expect(denied(ev, b.id)).toEqual([['item', 'blocked']]);
    m.debug(b.id, 'tp', 40, -55); ev.length = 0; m.action(b.id, 'item', KIT_MOTO); // the parked cars at z = -60, 3.5 m ahead
    expect(denied(ev, b.id)).toEqual([['item', 'blocked']]); expect(kits(r, b)).toEqual([1, 1]);
  });
  it('vehicles.maxLive vehicles in the match: cap', () => {
    const { m, ev, b } = field();
    for (let k = 0; m.vehicles.filter((v) => !v.gone).length < CONFIG.vehicles.maxLive; k++) m.services.spawnVehicle(CAR, -150 + 8 * k, 0, -150, 0);
    m.action(b.id, 'item', KIT_CAR); expect(denied(ev, b.id)).toEqual([['item', 'cap']]);
  });
  it('sizes: a six-inch deployer is fine; 2.4, 39 and 392 m are tooBig to ride and may not deploy', () => {
    for (const h of HEIGHTS) {
      const r = field(0, -270); const { m, ev, b } = r; setSize(b, h); m.debug(b.id, 'tp', 0, -270); b.yaw = 0;
      m.action(b.id, 'item', KIT_CAR); idle(m, TICKS);
      if (h <= CONFIG.vehicles.car.maxOccupantHeight) { expect(denied(ev, b.id)).toEqual([]); expect(of(ev, 'veh+').length).toBe(1); }
      else { expect(denied(ev, b.id)).toEqual([['item', 'tooBig']]); expect(of(ev, 'veh+').length).toBe(0); expect(kits(r, b)).toEqual([1, 1]); }
    }
  });
  it('a 39 m bystander whose legs cover the spot: occupied for a six-inch deployer (every character counts, whatever its mass)', () => {
    const r = field(0, -250); const { m, ev, a, b } = r; m.services.unseat(a); setSize(a, 39); m.debug(a.id, 'tp', 8, -258);
    expect(Math.hypot(a.x - 0, a.z + 255)).toBeLessThan(39 * CONFIG.player.radiusPerHeight + 2);
    m.action(b.id, 'item', KIT_CAR); expect(denied(ev, b.id)).toEqual([['item', 'occupied']]);
  });
  it('the helicopter kit while the helicopter is off, and any other `item`, are not this system\'s', () => {
    const { m, ev, b } = field(); m.action(b.id, 'item', KIT_HELI); m.services.bagAdd(b, INV_KINDS.indexOf('bandage'), 1); m.action(b.id, 'item', INV_KINDS.indexOf('bandage'));
    expect(denied(ev, b.id)).toEqual([]); expect(of(ev, 'chan')).toEqual([]);
  });
});

describe('deploy: checked again when the channel completes', () => {
  it('somebody walks onto the spot during the channel: occupied at the end, chanx ok 0, no vehicle, the kit stays', () => {
    const r = field(); const { m, ev, a, b } = r; m.services.unseat(a); m.debug(a.id, 'tp', 30, -300);
    m.action(b.id, 'item', KIT_CAR); expect(of(ev, 'chan').length).toBe(1);
    idle(m, 10); m.debug(a.id, 'tp', 0, -255); idle(m, TICKS);
    expect(denied(ev, b.id)).toEqual([['item', 'occupied']]); expect(of(ev, 'chanx')).toEqual([{ k: 'chanx', i: b.id, c: CHANNEL_KINDS.indexOf('deploy'), ok: 0 }]);
    expect(of(ev, 'veh+')).toEqual([]); expect(kits(r, b)).toEqual([1, 1]);
  });
  it('a vehicle rolls onto the spot during the channel: occupied at the end', () => {
    const r = field(); const { m, ev, b } = r; m.action(b.id, 'item', KIT_CAR); idle(m, 5); put(m, 0, 0, -255.5, 0); idle(m, TICKS);
    expect(denied(ev, b.id)).toEqual([['item', 'occupied']]); expect(of(ev, 'veh+')).toEqual([]); expect(kits(r, b)).toEqual([1, 1]);
  });
  it('the kit is gone by the end (used elsewhere): nothing, and no vehicle', () => {
    const r = field(); const { m, ev, b } = r; m.action(b.id, 'item', KIT_CAR); idle(m, 5); m.services.bagTake(b, KIT_CAR, 1); idle(m, TICKS);
    expect(denied(ev, b.id)).toEqual([['item', 'nothing']]); expect(of(ev, 'veh+')).toEqual([]);
  });
  it('give before take: when the spawn itself is refused at completion (a later spawnVehicle provider says no), deny cap and the kit stays', () => {
    // deployPose already checks the cap, so with vehicles alone this branch cannot be reached; a stand-in provider
    // registered after vehicles (id 'loot', a later system) refuses every spawn to reach it
    const refuse: MatchSystem = { id: 'loot', init(m) { m.services.spawnVehicle = () => -1; } };
    const r = setup(2, { systems: [refuse] }); const { m, ev, ps } = r; const [a, b] = ps;
    put(m, 0, -100, -250, 0); m.services.unseat(b); m.vehicles[1].gone = true; idle(m, 2); void a;
    m.debug(b.id, 'tp', 0, -250); b.yaw = 0; m.services.bagAdd(b, KIT_CAR, 1); ev.length = 0;
    m.action(b.id, 'item', KIT_CAR); expect(of(ev, 'chan').length).toBe(1); idle(m, TICKS);
    expect(denied(ev, b.id)).toEqual([['item', 'cap']]); expect(of(ev, 'veh+')).toEqual([]); expect(m.services.bagCount(b, KIT_CAR)).toBe(1);
  });
  it('interrupted (firing, a hit): chanx ok 0, nothing spent; a second deploy while one runs: busy', () => {
    const r = field(); const { m, ev, b } = r; m.action(b.id, 'item', KIT_CAR); m.action(b.id, 'item', KIT_MOTO);
    expect(denied(ev, b.id)).toEqual([['item', 'busy']]);
    idle(m, 5); m.damageExact(b, null, 1, -1); idle(m, TICKS);
    expect(of(ev, 'chanx').map((e) => e.ok)).toEqual([0]); expect(of(ev, 'veh+')).toEqual([]); expect(kits(r, b)).toEqual([1, 1]);
  });
});
