/**
 * Build 3, server half: the v2 half of the seats system (systems/seats.ts) with CONFIG.features.chassis on. Owns the
 * proof that
 *  - seats are replicated (PSnap.se, VSnap.se), passengers ride, and only seat 0 drives (step, engine, lights);
 *  - `act seat` / `enter` board by the server's own rules (reach, wall, size, speed, wreck, full) and refuse with a
 *    private `deny`; a seat change inside the vehicle; `exit` puts the rider beside the vehicle on its own side, and
 *    knocks it down out of a fast vehicle; eject / unseat on death, growth and removal;
 *  - the size rules at h = 0.1524, 2.4, 39 and 392 m;
 *  - with the switch off the v1 half is what runs (`seat` is nobody's action, PSnap / VSnap carry no `se`).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONFIG, DENY, KNOCK_CAUSES, World, buildProvingGround, emptyInput, heightForKills, type GameEvent } from '@dr/shared';
import { Match } from '../src/gameplay/match';
import { setup, drive, idle, put } from './vehicles.kit';
import { roster, setSize } from './helpers';

type Ev<K extends GameEvent['k']> = Extract<GameEvent, { k: K }>;
const of = <K extends GameEvent['k']>(events: GameEvent[], k: K) => events.filter((e): e is Ev<K> => e.k === k);
const denied = (ev: GameEvent[], id: number) => (ev as (GameEvent & { to?: number })[]).filter((e) => e.k === 'deny' && e.to === id).map((e) => DENY[(e as Ev<'deny'>).r]);
const HEIGHTS = [0.1524, 2.4, 39, 392];
const CAR = 1, MOTO = 2;

beforeEach(() => { CONFIG.features.chassis = true; });
const features = { ...CONFIG.features };
afterEach(() => { Object.assign(CONFIG.features, features); }); // restores the switches as the tree has them

/** Two players: a drives taxi 0 parked at (0, -200) facing north, b stands 1.5 m off its right side (passenger door). */
function pair() {
  const r = setup(2); const { m, ps } = r; const [a, b] = ps;
  put(m, 0, 0, -200, 0); m.services.unseat(b); m.vehicles[1].gone = true; idle(m, 2);
  m.debug(b.id, 'tp', 1.6, -200); r.ev.length = 0;
  return { ...r, a, b };
}

describe('seats v2: passengers and the driver', () => {
  it('the starting line-up fills Vehicle.seats; a passenger boards seat 1: PSnap.se, VSnap.se, `door`', () => {
    const { m, ev, a, b } = pair();
    expect(m.vehicles[0].seats).toEqual([a.id, -1]); expect(a.seat).toBeUndefined();
    m.action(b.id, 'seat', 0, 1);
    expect(b.vehicle).toBe(0); expect(b.seat).toBe(1); expect(m.vehicles[0].seats).toEqual([a.id, b.id]); expect(m.vehicles[0].driver).toBe(a.id);
    const s = m.snapshot(); expect(s.p.find((p) => p.i === b.id)!.se).toBe(1); expect(s.p.find((p) => p.i === a.id)!.se).toBeUndefined();
    expect(s.v.find((v) => v.i === 0)!.se).toEqual([a.id, b.id]); expect(s.v.find((v) => v.i === 0)!.dr).toBe(a.id);
    expect(of(ev, 'snd')).toContainEqual({ k: 'snd', s: 'door', i: b.id });
  });
  it('only seat 0 drives: a passenger\'s throttle, engine and lights do nothing; the driver\'s do; riders ride at their seats', () => {
    const { m, vs, a, b } = pair(); m.action(b.id, 'seat', 0, 1);
    for (let t = 0; t < 60; t++) { m.queueInput(b.id, { ...emptyInput(t + 1), throttle: 1, steer: 1 }); m.queueInput(a.id, { ...emptyInput(t + 1) }); m.tick(); }
    expect(Math.hypot(vs.body(0)!.vx, vs.body(0)!.vz)).toBeLessThan(0.01);
    m.action(b.id, 'engine'); m.action(b.id, 'lights'); expect(m.vehicles[0].engine).toBe(true); expect(m.vehicles[0].lights).toBe(false);
    m.action(a.id, 'lights'); expect(m.vehicles[0].lights).toBe(true);
    for (let t = 0; t < 90; t++) { m.queueInput(b.id, { ...emptyInput(100 + t), throttle: -1 }); m.queueInput(a.id, { ...emptyInput(100 + t), throttle: 1 }); m.tick(); }
    const v = m.vehicles[0]; expect(v.speed).toBeGreaterThan(10);
    // the passenger sits right of the driver, both inside the body, above the road
    const right = { x: Math.cos(v.yaw), z: -Math.sin(v.yaw) };
    expect((b.x - a.x) * right.x + (b.z - a.z) * right.z).toBeCloseTo(0.76, 1); expect(b.y).toBeCloseTo(a.y!, 3); expect(a.y).toBeGreaterThan(0.4);
    expect(Math.hypot(a.x - v.x, a.z - v.z)).toBeLessThan(1);
    expect(m.snapshotFor(a.id).me!.vs).toBeDefined(); expect(m.snapshotFor(b.id).me!.vs).toBeUndefined(); // a passenger predicts nothing
  });
  it('a seat change inside: `seat` sound, the driver seat empties, and the new driver drives', () => {
    const { m, vs, ev, a, b } = pair(); m.action(b.id, 'seat', 0, 1); m.action(a.id, 'exit'); ev.length = 0;
    m.action(b.id, 'seat', 0, 0);
    expect(b.seat).toBeUndefined(); expect(m.vehicles[0].seats).toEqual([b.id, -1]); expect(m.vehicles[0].driver).toBe(b.id);
    expect(of(ev, 'snd')).toEqual([{ k: 'snd', s: 'seat', i: b.id }]);
    drive(m, b, { throttle: 1 }, 30); expect(Math.hypot(vs.body(0)!.vx, vs.body(0)!.vz)).toBeGreaterThan(3);
  });
  it('`enter` takes the nearest free seat in reach (the driver\'s if it is free); seat -1 likewise', () => {
    const { m, a, b } = pair(); m.action(b.id, 'enter'); expect([b.vehicle, b.seat]).toEqual([0, 1]);
    m.action(a.id, 'exit'); m.action(b.id, 'exit'); m.debug(b.id, 'tp', -1.6, -200); m.action(b.id, 'seat', 0, -1); expect([b.vehicle, b.seat]).toEqual([0, undefined]);
  });
});

describe('seats v2: refusals (private `deny`)', () => {
  it('full, far, noLos-free reach, nothing in reach', () => {
    const { m, ev, b } = pair();
    m.action(b.id, 'seat', 0, 0); expect(denied(ev, b.id)).toEqual(['full']);
    m.debug(b.id, 'tp', 6, -200); ev.length = 0; m.action(b.id, 'seat', 0, 1); expect(denied(ev, b.id)).toEqual(['far']); expect(b.vehicle).toBe(-1);
    ev.length = 0; m.action(b.id, 'enter'); expect(denied(ev, b.id)).toEqual(['far']);
    m.debug(b.id, 'tp', 60, -250); ev.length = 0; m.action(b.id, 'enter'); expect(denied(ev, b.id)).toEqual(['far']);
    ev.length = 0; m.action(b.id, 'seat', 99, 0); expect(denied(ev, b.id)).toEqual(['nothing']);
    expect(ev.filter((e) => e.k === 'deny' && !('to' in e)).length).toBe(0); // private: never on the public stream
  });
  it('too fast to board: `busy`; from inside one vehicle into another: `busy`', () => {
    const { m, ev, a, b } = pair(); drive(m, a, { throttle: 1 }, 40); expect(m.vehicles[0].speed).toBeGreaterThan(CONFIG.vehicles.boardMaxSpeed);
    const v = m.vehicles[0]; m.debug(b.id, 'tp', v.x + 1.6, v.z); ev.length = 0; m.action(b.id, 'seat', 0, 1); expect(denied(ev, b.id)).toContain('busy'); expect(b.vehicle).toBe(-1);
    const id = m.services.spawnVehicle(CAR, 30, 0, -250, 0); m.debug(b.id, 'seat', id, 0); ev.length = 0; m.action(b.id, 'seat', 0, 1); expect(denied(ev, b.id)).toEqual(['busy']);
  });
  it('a wall between the player and the seat: `noLos`', () => {
    const { m, ev, b } = pair(); const id = m.services.spawnVehicle(MOTO, 40, 0, -119.2, Math.PI / 2); idle(m, 5); // just north of the Crash Wall (z -121..-120), b just south of it: 2.1 m apart, in reach
    m.debug(b.id, 'tp', 40, -121.3); ev.length = 0; m.action(b.id, 'seat', id, 0);
    expect(denied(ev, b.id)).toEqual(['noLos']); expect(b.vehicle).toBe(-1);
  });
  it('sizes: 0.1524 m boards; 2.4, 39 and 392 m are `tooBig` for every kind', () => {
    for (const h of HEIGHTS) {
      const { m, ev, b } = pair(); setSize(b, h); m.debug(b.id, 'tp', 1.6 + h * 0.28, -200); ev.length = 0; m.action(b.id, 'seat', 0, 1);
      if (h <= CONFIG.vehicles.taxi.maxOccupantHeight) { expect(b.vehicle).toBe(0); expect(denied(ev, b.id)).toEqual([]); }
      else { expect(b.vehicle).toBe(-1); expect(denied(ev, b.id)).toEqual(['tooBig']); }
    }
  });
});

describe('seats v2: getting out', () => {
  it('`exit` puts the rider beside the vehicle on its own seat\'s side, feet on the ground, with `door`', () => {
    const { m, ev, a, b } = pair(); m.action(b.id, 'seat', 0, 1); ev.length = 0;
    m.action(b.id, 'exit'); m.action(a.id, 'exit');
    const v = m.vehicles[0], right = { x: Math.cos(v.yaw), z: -Math.sin(v.yaw) }, side = (p: typeof a) => (p.x - v.x) * right.x + (p.z - v.z) * right.z;
    expect(side(b)).toBeGreaterThan(1.2); expect(side(a)).toBeLessThan(-1.2); expect(a.y).toBeUndefined(); expect(b.y).toBeUndefined();
    expect(v.seats).toEqual([-1, -1]); expect(v.driver).toBe(-1); expect([a.vehicle, b.vehicle]).toEqual([-1, -1]);
    expect(of(ev, 'snd').map((e) => [e.s, e.i])).toEqual([['door', b.id], ['door', a.id]]);
  });
  it('`exit` with every side shut (walls or a building on all four): a private `deny` exit blocked, still seated; a forced exit (eject) still gets out', () => {
    const { m, ev, a } = pair();
    put(m, 0, -60, 369, 0);   // inside the Pit Shop (x -70..-50, z 362..376): every exit spot is in the building
    m.action(a.id, 'exit');
    expect(a.vehicle).toBe(0); expect(m.vehicles[0].driver).toBe(a.id); expect(denied(ev, a.id)).toEqual(['blocked']);
    const d = (ev as (GameEvent & { to?: number })[]).find((e) => e.k === 'deny')!; expect((d as Ev<'deny'>).a).toBe('exit'); expect((ev as (GameEvent & { to?: number })[]).some((e) => e.k === 'deny' && e.to === undefined)).toBe(false);
    m.services.eject(a, true); expect(a.vehicle).toBe(-1);
  });
  it('out of a vehicle faster than vehicles.exitKnockSpeed: knocked down with its velocity (cause crash); slower: on its feet', () => {
    const { m, knocks, a, b } = pair(); m.action(b.id, 'seat', 0, 1);
    drive(m, a, { throttle: 1 }, 30); const v0 = m.vehicles[0].speed; expect(v0).toBeLessThan(CONFIG.vehicles.exitKnockSpeed);
    m.action(b.id, 'exit'); expect(knocks).toEqual([]);
    drive(m, a, { throttle: 1 }, 60); expect(m.vehicles[0].speed).toBeGreaterThan(CONFIG.vehicles.exitKnockSpeed);
    m.action(a.id, 'exit'); expect(knocks.length).toBe(1); expect(knocks[0]).toMatchObject({ id: a.id, cause: KNOCK_CAUSES.indexOf('crash'), by: -1 });
    expect(Math.hypot(knocks[0].vx, knocks[0].vz)).toBeCloseTo(m.vehicles[0].speed, 0);
  });
  it('death clears the seat (VSnap.se back to absent); growth past the seat limit throws the rider out (`eject`)', () => {
    const { m, ev, knocks, a, b } = pair(); m.action(b.id, 'seat', 0, 1);
    expect(m.snapshot().v.find((v) => v.i === 0)!.se).toBeDefined();
    b.hp = 1; m.damageExact(b, null, 5, -1); expect(b.alive).toBe(false); expect(b.vehicle).toBe(-1); expect(m.vehicles[0].seats).toEqual([a.id, -1]);
    expect(m.snapshot().v.find((v) => v.i === 0)!.se).toBeUndefined();
    ev.length = 0; m.debug(a.id, 'grow', 4, 0); expect(heightForKills(4)).toBeGreaterThan(CONFIG.vehicles.taxi.maxOccupantHeight);
    expect(a.vehicle).toBe(-1); expect(m.vehicles[0].driver).toBe(-1); expect(knocks.map((k) => k.id)).toContain(a.id);
  });
  it('leaving the match clears the seat', () => {
    const { m, a } = pair(); m.removePlayer(a.id); expect(m.vehicles[0].seats).toEqual([-1, -1]); expect(m.vehicles[0].driver).toBe(-1);
  });
  it('`dbg seat`: any free seat of any live vehicle, no checks; a taken seat or a bad index does nothing', () => {
    const { m, a, b } = pair(); const id = m.services.spawnVehicle(CAR, 50, 0, -250, 0);
    m.debug(b.id, 'seat', id, 3); expect([b.vehicle, b.seat]).toEqual([id, 3]);
    m.debug(a.id, 'seat', id, 3); expect(a.vehicle).toBe(0); m.debug(a.id, 'seat', id, 4); expect(a.vehicle).toBe(0);
  });
});

describe('seats: the switch off', () => {
  it('v1 runs: `seat` is nobody\'s action and nothing carries `se`', () => {
    CONFIG.features.chassis = false;
    const m = new Match(new World(buildProvingGround()), roster(2), { seed: 3 }); const [a, b] = [...m.players.values()];
    m.action(b.id, 'exit'); b.x = m.vehicles[0].x + 1.6; b.z = m.vehicles[0].z;
    m.action(b.id, 'seat', 0, 1); expect(b.vehicle).toBe(-1); expect(m.vehicles[0].seats).toBeUndefined();
    const s = JSON.stringify(m.snapshot()); expect(s).not.toContain('"se"'); expect(a.vehicle).toBe(0);
  });
});
