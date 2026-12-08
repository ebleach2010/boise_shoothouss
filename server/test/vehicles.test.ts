/**
 * Build 3, server half: the vehicles system (systems/vehicles.ts) with CONFIG.features.chassis on, in real matches on
 * the proving ground. Owns the proof that
 *  - with the switch off the system is inert (bytes and events of a match are those of a match without it);
 *  - the starter taxis are chassis taxis, a driver's commands step them (one stepChassis per command) and MeSnap.vs is
 *    the exact state the driver's prediction replays from (bit-identical next state);
 *  - the handbrake locks the rear wheels (a sharper turn, VF.hand);
 *  - pairs are resolved with both masses (a taxi shoves a motorcycle, a motorcycle bounces off a taxi), a resting
 *    vehicle is woken and pushed, never driven through;
 *  - a motorcycle's rider is thrown by a hard pair hit (motoThrownByHit) and not by a soft one;
 *  - crashes: `vhit`, hit points off a destructible vehicle, a share of max health off its occupants (CAUSE.crash);
 *  - weapon hits: `shot.v`, hp x attack scale at h = 0.1524, 2.4, 39 and 392 m, the armour share to the occupant;
 *  - wrecks (VF.wreck, riders thrown out, `veh-` c 1 after crash.wreckSeconds), the cap of services.spawnVehicle,
 *    `veh+`, sleep (VF.asleep), the snapshot fields, and that the same match plays out the same way twice.
 * The switch is turned on per test and restored; the committed tree keeps it off.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CAUSE, CHASSIS_N, CONFIG, KNOCK_CAUSES, VF, WEAPONS, WEAPON_ORDER, World, buildProvingGround, chassisDef, driveInput, emptyInput, packChassis, unpackChassis, makeChassis,
  stepChassis, secToTicks, type GameEvent, type InputCmd, type PhysEnv, type VSnap,
} from '@dr/shared';
import { Match } from '../src/gameplay/match';
import { vehicles, type Vehicles } from '../src/gameplay/systems/vehicles';
import { deploy } from '../src/gameplay/systems/deploy';
import { movement } from '../src/gameplay/systems/movement';
import { knockdown } from '../src/gameplay/systems/knockdown';
import type { MatchSystem } from '../src/gameplay/system';
import { roster, setSize } from './helpers';
import { setup, drive, idle, put, nextSeq } from './vehicles.kit';

type Ev<K extends GameEvent['k']> = Extract<GameEvent, { k: K }>;
const of = <K extends GameEvent['k']>(events: GameEvent[], k: K) => events.filter((e): e is Ev<K> => e.k === k);
const HEIGHTS = [0.1524, 2.4, 39, 392];
const TAXI = 0, CAR = 1, MOTO = 2;

const speed = (vs: Vehicles, id: number) => { const s = vs.body(id)!; return Math.hypot(s.vx, s.vz); };
const vsnap = (m: Match, id: number): VSnap => m.snapshot().v.find((v) => v.i === id)!;

beforeEach(() => { CONFIG.features.chassis = true; });
const features = { ...CONFIG.features };
afterEach(() => { Object.assign(CONFIG.features, features); }); // restores the switches as the tree has them

describe('vehicles: the switch', () => {
  it('off: registering vehicles and deploy changes no byte and no event of a match', () => {
    CONFIG.features.chassis = false;
    const play = (systems: MatchSystem[]) => {
      const m = new Match(new World(buildProvingGround()), roster(2), { seed: 11, systems }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
      const [a, b] = [...m.players.values()]; const snaps: string[] = [];
      for (let t = 1; t <= 120; t++) {
        m.queueInput(a.id, { ...emptyInput(t), throttle: 1, steer: t > 60 ? 0.5 : 0, yaw: 0.3 }); m.queueInput(b.id, { ...emptyInput(t), throttle: -1 });
        if (t === 90) m.action(b.id, 'exit'); if (t === 100) m.action(b.id, 'seat', 0, 1); if (t === 101) m.action(b.id, 'item', 5);
        m.tick(); if (t % 10 === 0) snaps.push(JSON.stringify(m.snapshot()) + JSON.stringify(m.snapshotFor(a.id).me));
      }
      return { snaps, ev: JSON.stringify(ev) };
    };
    const without = play([]), withIt = play([vehicles(), deploy()]);
    expect(withIt.snaps).toEqual(without.snaps); expect(withIt.ev).toBe(without.ev);
    const m = new Match(new World(buildProvingGround()), roster(1), { systems: [vehicles()] });
    expect(m.vehicles[0].kind).toBeUndefined(); expect(m.services.spawnVehicle(CAR, 0, 0, 0, 0)).toBe(-1);
  });
});

describe('vehicles: driving a chassis', () => {
  it('the starter taxis become chassis taxis with the engine running; seat 0 drives one stepChassis per command', () => {
    const { m, vs, ps } = setup(2); const [a] = ps; const v = m.vehicles[a.vehicle];
    expect(m.vehicles.map((x) => x.kind)).toEqual([TAXI, TAXI]); expect(v.engine).toBe(true); expect(vs.body(v.id)!.engine).toBe(true);
    const d = chassisDef('taxi'), copy = makeChassis(d, 0, 0, 0, { world: m.world, destroyed: new Set(), others: [], actors: [] });
    const env: PhysEnv = { world: m.world, destroyed: m.destroyedSet, others: [], actors: [] };
    drive(m, a, { throttle: 1 }, 1);
    // three commands in one tick: three steps, exactly what stepping the body three times gives
    const before: number[] = []; packChassis(vs.body(v.id)!, before); unpackChassis(copy, before);
    const cmds = [0.2, 0.6, 1].map((th) => ({ ...emptyInput(nextSeq()), throttle: th, steer: 0.3, yaw: a.yaw }));
    for (const c of cmds) m.queueInput(a.id, c);
    m.tick();
    for (const c of cmds) stepChassis(copy, d, driveInput(c, { throttle: 0, steer: 0, hand: false }), env);
    const after: number[] = [], want: number[] = []; packChassis(vs.body(v.id)!, after); packChassis(copy, want);
    expect(after).toEqual(want);
    drive(m, a, { throttle: 1 }, 120);
    expect(speed(vs, v.id)).toBeGreaterThan(15); expect([v.x, v.z]).toEqual([vs.body(v.id)!.px, vs.body(v.id)!.pz]);
    expect(Math.abs(v.speed - speed(vs, v.id))).toBeLessThan(0.05);
    expect(Math.hypot(a.x - v.x, a.z - v.z)).toBeLessThan(1.5); expect(a.y).toBeGreaterThan(0.3); // the driver rides in its seat
  });

  it('a pose written into the Vehicle by somebody else (scene, test, dbg) is taken over: rebuilt there on its wheels, moving ahead at the Vehicle.speed written with it', () => {
    const { m, vs } = setup(1); const id = m.services.spawnVehicle(CAR, 0, 0, -250, 0); idle(m, 2);
    const v = m.vehicles[id]; v.x = 10; v.z = -260; v.yaw = Math.PI / 2; v.speed = 12;   // facing -x (yaw + = left of north)
    idle(m, 1); const s = vs.body(id)!;
    expect(s.pz).toBeCloseTo(-260, 1); expect(s.px).toBeLessThan(10); expect(s.vx).toBeLessThan(-11); expect(Math.abs(s.vz)).toBeLessThan(0.5); expect(v.speed).toBeGreaterThan(11);
    put(m, id, 20, -260, 0); idle(m, 1); expect(Math.hypot(vs.body(id)!.vx, vs.body(id)!.vz)).toBeLessThan(0.1);   // speed 0: at rest
  });
  it('MeSnap.vs is the exact body: the driver replaying its next command from it lands on the next MeSnap.vs bit for bit', () => {
    const { m, ps } = setup(1); const [a] = ps; const d = chassisDef('taxi');
    const env: PhysEnv = { world: m.world, destroyed: m.destroyedSet, others: [], actors: [] };
    const cli = makeChassis(d, 0, 0, 0, env); const DI = { throttle: 0, steer: 0, hand: false };
    for (let k = 0; k < 90; k++) {
      const vs0 = m.snapshotFor(a.id).me!.vs!; expect(vs0.length).toBe(CHASSIS_N);
      const c: InputCmd = { ...emptyInput(nextSeq()), throttle: k < 60 ? 1 : -1, steer: k % 30 < 15 ? 0.6 : -0.4, brake: k > 75, yaw: a.yaw };
      m.queueInput(a.id, c); m.tick();
      unpackChassis(cli, vs0); stepChassis(cli, d, driveInput(c, DI), env);
      const mine: number[] = []; packChassis(cli, mine); expect(m.snapshotFor(a.id).me!.vs).toEqual(mine);
    }
    expect(m.snapshotFor(a.id).me!.vs!.some((x) => !Number.isInteger(x * 1000))).toBe(true); // unrounded
  });

  it('only the driver gets MeSnap.vs; public VSnap carries k y q sa, rounded', () => {
    const { m, vs, ps } = setup(2); const [a, b] = ps;
    drive(m, a, { throttle: 1, steer: 1 }, 20);
    expect(m.snapshotFor(a.id).me!.vs).toBeDefined(); expect(m.snapshotFor(b.id).me!.vs).toBeDefined(); // b drives its own taxi
    m.action(b.id, 'exit'); expect(m.snapshotFor(b.id).me!.vs).toBeUndefined();
    const s = vsnap(m, a.vehicle), body = vs.body(a.vehicle)!;
    expect(s.k).toBeUndefined(); expect(s.y).toBe(Math.round(body.py * 100) / 100); expect(s.q).toEqual([body.qx, body.qy, body.qz, body.qw].map((q) => Math.round(q * 1000) / 1000));
    expect(s.sa).toBe(Math.round(body.steer * 100) / 100); expect(s.sa).toBeLessThan(-0.05); // steer input + = right, the wheel angle + = left
    expect(s.hp).toBeUndefined(); expect(s.f & VF.grounded).toBe(VF.grounded); expect(s.f & VF.engine).toBe(VF.engine);
  });

  it('handbrake: VF.hand while held, and the locked rear wheels turn the car much harder than the same steer without it', () => {
    const turn = (hand: boolean) => {
      const { m, vs, ps } = setup(1); const [a] = ps; put(m, 0, 0, -200, 0); idle(m, 2);
      drive(m, a, { throttle: 0.7 }, 120); const y0 = m.vehicles[0].yaw, v0 = speed(vs, 0);
      drive(m, a, { throttle: 0, steer: -0.5, brake: hand }, 25);
      return { dyaw: Math.abs(m.vehicles[0].yaw - y0), v0, hand: vsnap(m, 0).f & VF.hand };
    };
    const plain = turn(false), hand = turn(true);
    expect(plain.v0).toBeGreaterThan(12); expect(hand.v0).toBe(plain.v0);
    expect(hand.hand).toBe(VF.hand); expect(plain.hand).toBe(0);
    expect(hand.dyaw).toBeGreaterThan(plain.dyaw * 1.3);
  });
});

describe('vehicles: the pair pass (mass matters)', () => {
  /** A taxi (slot 0 drives) going north at about `v` m/s into a driverless vehicle of `kind` parked broadside 25 m ahead. */
  const ram = (kind: number, v: number, wreck = false) => {
    const r = setup(1); const { m, vs, ps } = r; const a = ps[0]; put(m, 0, 0, -150, 0);
    const id = m.services.spawnVehicle(kind, 0, 0, -185, Math.PI / 2);
    if (wreck) expect(m.services.damageVehicle(id, 1e4, null, 0, 0, 1, -185)).toBeGreaterThan(0);
    idle(m, 60);
    expect(vsnap(m, id).f & VF.asleep).toBe(VF.asleep);
    let t = 0; while (speed(vs, 0) < v && t++ < 300) drive(m, a, { throttle: 1 }, 1);
    const vTaxi = speed(vs, 0);
    for (let k = 0; k < 60 && speed(vs, id) < 0.5; k++) drive(m, a, { throttle: 0 }, 1);
    drive(m, a, { throttle: 0 }, 2);
    return { ...r, id, vTaxi, after: speed(vs, 0), other: speed(vs, id) };
  };
  it('a 1500 kg taxi at 12 m/s shoves a 220 kg motorcycle away and barely slows; momentum is shared, not created', () => {
    const r = ram(MOTO, 12);
    expect(r.other).toBeGreaterThan(r.after);                       // the light one leaves faster than the heavy one goes on
    expect(r.vTaxi - r.after).toBeLessThan(0.35 * r.vTaxi);         // the taxi keeps most of its speed
    expect(1500 * r.after + 220 * r.other).toBeLessThan(1500 * r.vTaxi * 1.02);
    expect(of(r.ev, 'vhit').length).toBeGreaterThan(0);
    expect(r.m.vehicles[r.id].z).toBeLessThan(-185.5);              // pushed, not driven through
  });
  it('a wreck is still a body with its mass: the taxi shoves a burnt-out motorcycle like a live one, not a wall', () => {
    const r = ram(MOTO, 12, true); expect(r.m.vehicles[r.id].wreck).toBe(true);
    expect(r.other).toBeGreaterThan(r.after); expect(r.vTaxi - r.after).toBeLessThan(0.35 * r.vTaxi);
    expect(r.m.vehicles[r.id].z).toBeLessThan(-185.5);
  });
  it('the same taxi into a parked taxi stops far more, and the parked one moves off slower than a motorcycle did', () => {
    const moto = ram(MOTO, 12), taxi = ram(TAXI, 12);
    expect(taxi.vTaxi - taxi.after).toBeGreaterThan(2 * (moto.vTaxi - moto.after));
    expect(taxi.other).toBeLessThan(moto.other);
  });
  it('without the pair pass the taxi would pass through: the boxes never overlap by more than a few centimetres', () => {
    const r = ram(MOTO, 12); const a = r.vs.body(0)!, b = r.vs.body(r.id)!;
    expect(Math.abs(a.pz - b.pz)).toBeGreaterThan(chassisDef('taxi').hz + chassisDef('moto').hx - 0.1);
  });
});

describe('vehicles: a motorcycle rider thrown by a hit', () => {
  /** b rides a motorcycle across the road; a's taxi hits its side at about `v` m/s. */
  const sideHit = (v: number, from: number) => {
    const r = setup(2); const { m, vs, ps } = r; const [a, b] = ps;
    put(m, 0, 0, from, 0); m.vehicles[1].gone = true; m.services.unseat(b);
    const id = m.services.spawnVehicle(MOTO, 0, 0, -185, Math.PI / 2); m.debug(b.id, 'seat', id, 0); idle(m, 30);
    let t = 0; while (speed(vs, 0) < v && t++ < 300) { m.queueInput(b.id, { ...emptyInput(nextSeq()), yaw: b.yaw }); drive(m, a, { throttle: 1 }, 1); }
    for (let k = 0; k < 200 && speed(vs, id) < 0.5; k++) { m.queueInput(b.id, { ...emptyInput(nextSeq()), yaw: b.yaw }); drive(m, a, { throttle: 0 }, 1); }
    for (let k = 0; k < 30; k++) { m.queueInput(b.id, { ...emptyInput(nextSeq()), yaw: b.yaw }); drive(m, a, { throttle: 0 }, 1); }
    return { ...r, a, b, id };
  };
  it('at 20 m/s the rider is thrown off with the motorcycle\'s velocity (knocked down, crash), at 8 m/s he stays on', () => {
    const hard = sideHit(20, -120);
    expect(hard.b.vehicle).toBe(-1); expect(hard.knocks.some((k) => k.id === hard.b.id && k.cause === KNOCK_CAUSES.indexOf('crash') && Math.hypot(k.vx, k.vz) > 3)).toBe(true);
    expect(of(hard.ev, 'snd').some((e) => e.s === 'door' && e.i === hard.b.id)).toBe(true);
    // mass matters for the occupants too: the 220 kg motorcycle's rider takes the crash, the 1500 kg taxi's driver hardly feels it
    const crash = (id: number) => of(hard.ev, 'dmg').filter((e) => e.i === id && e.w === CAUSE.crash);
    expect(crash(hard.b.id).length).toBe(1); expect(crash(hard.b.id)[0].by).toBe(hard.a.id); expect(crash(hard.a.id)).toEqual([]);
    expect(of(hard.ev, 'vhit').filter((e) => e.i === hard.id).length).toBe(0); // one `vhit` per pair: the lower id's
    const soft = sideHit(8, -170);
    expect(soft.b.vehicle).toBe(soft.id); expect(soft.knocks.length).toBe(0); expect(of(soft.ev, 'vhit').length).toBeGreaterThan(0);
  });
});

describe('vehicles: crashes and hit points', () => {
  /** p drives a fresh car north from (56, -80) at full throttle into the Crash Wall (z = -120). */
  const wall = (ticks = 150) => {
    const r = setup(1); const { m, ps } = r; const a = ps[0]; m.debug(a.id, 'tp', 56, -60);
    const id = m.services.spawnVehicle(CAR, 56, 0, -80, 0); m.debug(a.id, 'seat', id, 0); r.ev.length = 0;
    drive(m, a, { throttle: 1 }, ticks); return { ...r, a, id };
  };
  it('a car into a wall at 17 m/s: one `vhit`, hit points off the car, a share of the driver\'s max health (CAUSE.crash)', () => {
    const { m, vs, ev, a, id } = wall();
    const hits = of(ev, 'vhit'); expect(hits.length).toBeGreaterThanOrEqual(1); const h = hits[0]; expect(h.i).toBe(id); expect(h.s).toBeGreaterThan(12); expect(h.z).toBeCloseTo(-120, 0);
    const over = h.s - CONFIG.crash.minSpeed;
    expect(vs.hp(id)).toBeCloseTo(CONFIG.vehicles.car.hp - over * CONFIG.crash.hpPerMps, 0);
    const dmg = of(ev, 'dmg').filter((e) => e.i === a.id); expect(dmg.length).toBe(1); expect(dmg[0].w).toBe(CAUSE.crash); expect(dmg[0].by).toBe(-1);
    expect(dmg[0].a).toBe(Math.round(a.maxHp * over * CONFIG.crash.occupantFracPerMps));
    expect(vsnap(m, id).hp).toBe(Math.ceil(vs.hp(id)!)); expect(vsnap(m, id).k).toBe(CAR);
  });
  it('no `vhit` below crash.vhitMinSpeed: a car creeping into the wall at 1 m/s stops against it silently; at 2.1 m/s it sends one', () => {
    const creep = (throttle: number) => {
      const r = setup(1); const { m, ps, vs } = r; const a = ps[0]; m.debug(a.id, 'tp', 56, -110);
      const id = m.services.spawnVehicle(CAR, 56, 0, -115.5, 0); m.debug(a.id, 'seat', id, 0); r.ev.length = 0;
      let top = 0; for (let t = 0; t < 90; t++) { drive(m, a, { throttle }, 1); top = Math.max(top, Math.abs(m.vehicles[id].speed)); }
      return { top, z: vs.body(id)!.pz, hits: of(r.ev, 'vhit') };
    };
    const slow = creep(0.05); expect(slow.top).toBeGreaterThan(0.5); expect(slow.top).toBeLessThan(CONFIG.crash.vhitMinSpeed);
    expect(slow.z).toBeCloseTo(-117.7, 1); expect(slow.hits).toEqual([]);                 // it did touch the wall (stopped against it)
    const firm = creep(0.1); expect(firm.hits.length).toBe(1); expect(firm.hits[0].s).toBeGreaterThanOrEqual(CONFIG.crash.vhitMinSpeed);
  });
  it('the crash share scales with max health: the same crash at four sizes takes the same fraction (riders up to the seat limit)', () => {
    for (const h of HEIGHTS) {
      const r = setup(1); const { m, ps } = r; const a = ps[0]; setSize(a, h); a.maxHp = 100 * h / 0.1524; a.hp = a.maxHp; m.debug(a.id, 'tp', 56, -60);
      const id = m.services.spawnVehicle(CAR, 56, 0, -80, 0); m.debug(a.id, 'seat', id, 0);
      expect(a.vehicle).toBe(id); // `dbg seat` has no size limit: the rule under test is the damage share
      r.ev.length = 0; drive(m, a, { throttle: 1 }, 150);
      const s = of(r.ev, 'vhit')[0].s, d = of(r.ev, 'dmg').find((e) => e.i === a.id)!;
      expect(d.a / a.maxHp).toBeCloseTo((s - CONFIG.crash.minSpeed) * CONFIG.crash.occupantFracPerMps, 2);
    }
  });
  it('sniper shots hit the body (`shot.v`): hp x the shooter\'s attack scale at 0.1524, 2.4, 39 and 392 m; the driver takes the armour share', () => {
    for (const h of HEIGHTS) {
      const r = setup(2); const { m, vs, ev, ps } = r; const [a, b] = ps; put(m, 0, 0, -200, 0); m.services.unseat(a); m.services.unseat(b);
      const id = m.services.spawnVehicle(CAR, 30, 0, -200, 0); m.debug(b.id, 'seat', id, 0); idle(m, 30);
      setSize(a, h); m.debug(a.id, 'tp', 30, -200 + 6 + h * 0.3); m.debug(a.id, 'give', 0, 0); m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('sniper')); // the sniper's spread misses by less than a car from 300 m
      const base = WEAPONS.sniper.damage; idle(m, 45);
      const box = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0, vx: 0, vy: 0, vz: 0, mass: 0 }; m.services.vehicleBody(m.vehicles[id], box);
      const oy = a.h * CONFIG.player.muzzleHeight, dx = box.x - a.x, dy = box.y - oy, dz = box.z - a.z, l = Math.hypot(dx, dy, dz);
      ev.length = 0; const hp0 = vs.hp(id)!, bh = b.hp; m.fire(a.id, [dx / l, dy / l, dz / l]);
      const shot = of(ev, 'shot')[0]; expect(shot.v, `h = ${h}: ${JSON.stringify([shot, a.x, a.z])}`).toBe(id); expect(shot.hit).toBe(-1);
      const scale = h / CONFIG.growth.startHeight;
      expect(hp0 - vs.hp(id)!).toBeCloseTo(Math.min(hp0, base * scale), 6);
      expect(bh - b.hp).toBeCloseTo(Math.min(bh, base * CONFIG.vehicles.car.armor * scale), 4);
      if (vs.hp(id)! <= 0) { expect(m.vehicles[id].wreck).toBe(true); expect(vsnap(m, id).f & VF.wreck).toBe(VF.wreck); }
    }
  });
  it('the starter taxi has no hit points: a shot passes half to its driver and the taxi stays whole', () => {
    const { m, vs, ev, ps } = setup(2); const [a, b] = ps; put(m, b.vehicle, 0, -200, 0); idle(m, 30); m.services.unseat(a); m.debug(a.id, 'tp', 0, -192);
    const bh = b.hp; m.fire(a.id, [0, 0.05, -1].map((x) => x / Math.hypot(0, 0.05, 1)));
    expect(of(ev, 'shot').at(-1)!.v).toBe(b.vehicle); expect(vs.hp(b.vehicle)).toBe(0); expect(m.vehicles[b.vehicle].wreck).toBeUndefined();
    expect(bh - b.hp).toBeCloseTo(20 * CONFIG.vehicles.taxi.armor, 6); expect(vsnap(m, b.vehicle).hp).toBeUndefined();
  });
  it('hp 0: a wreck (VF.wreck, engine dead, riders thrown out, cannot be boarded), removed after crash.wreckSeconds with `veh-` c 1', () => {
    const { m, vs, ev, ps, knocks } = setup(2); const [a, b] = ps; put(m, 0, 0, -200, 0); m.services.unseat(b);
    const id = m.services.spawnVehicle(CAR, 30, 0, -200, 0); m.debug(b.id, 'seat', id, 0); m.action(a.id, 'exit'); idle(m, 5); b.maxHp = b.hp = 1e6;
    expect(m.services.damageVehicle(id, 1000, null, 0, 30, 1, -200)).toBe(CONFIG.vehicles.car.hp); const gone = m.tickN + secToTicks(CONFIG.crash.wreckSeconds);
    expect(m.vehicles[id].wreck).toBe(true); expect(m.vehicles[id].engine).toBe(false); expect(b.vehicle).toBe(-1); expect(knocks.map((k) => k.id)).toContain(b.id);
    expect(vsnap(m, id).f & (VF.wreck | VF.engine)).toBe(VF.wreck); expect(vsnap(m, id).hp).toBe(0);
    m.debug(b.id, 'tp', 27, -200); ev.length = 0; m.action(b.id, 'seat', id, 0); expect(b.vehicle).toBe(-1);
    expect(ev).toContainEqual({ k: 'deny', a: 'seat', r: 5, to: b.id });   // DENY 'closed'
    expect(m.services.damageVehicle(id, 50, null, 0, 30, 1, -200)).toBe(0);
    idle(m, gone - 1 - m.tickN); expect(m.vehicles[id].gone).toBeUndefined();
    idle(m, 1); expect(m.vehicles[id].gone).toBe(true); expect(of(ev, 'veh-')).toEqual([{ k: 'veh-', i: id, tm: expect.any(Number), c: 1 }]);
    expect(m.snapshot().v.some((v) => v.i === id)).toBe(false); expect(vs.body(id)).toBeDefined();
  });
});

describe('vehicles: spawning, sleep, determinism', () => {
  it('spawnVehicle: `veh+` with the snapshot form, ids never reused, refused at vehicles.maxLive', () => {
    const { m, ev } = setup(2); ev.length = 0;
    const id = m.services.spawnVehicle(MOTO, 10, 0, -200, 0.5); expect(id).toBe(2);
    const e = of(ev, 'veh+')[0]; expect(e.v).toMatchObject({ i: 2, k: MOTO, dr: -1, f: VF.engine | VF.grounded }); expect(e.v.hp).toBe(CONFIG.vehicles.moto.hp); expect(e.tm).toBe(0);
    expect(e.v.x).toBe(10); expect(e.v.z).toBe(-200); expect(e.v.yw).toBeCloseTo(0.5, 6);
    for (let k = m.vehicles.length; k < CONFIG.vehicles.maxLive; k++) expect(m.services.spawnVehicle(CAR, 10 + 8 * k, 0, -150, 0)).toBe(k);
    expect(m.services.spawnVehicle(CAR, 10, 0, -100, 0)).toBe(-1); expect(m.services.spawnVehicle(3, 10, 0, -100, 0)).toBe(-1); // heli: not this system's
    m.vehicles[2].gone = true; expect(m.services.spawnVehicle(CAR, 10, 0, -100, 0)).toBe(CONFIG.vehicles.maxLive);
  });
  it('a driverless vehicle falls asleep (VF.asleep, pose frozen) and is woken by a vehicle coming near', () => {
    const { m, vs, ps } = setup(1); const a = ps[0]; put(m, 0, 0, -150, 0);
    const id = m.services.spawnVehicle(CAR, 0, 0, -190, Math.PI / 2); idle(m, CONFIG.physics.sleepTicks + 5);
    expect(vsnap(m, id).f & VF.asleep).toBe(VF.asleep); const p0: number[] = []; packChassis(vs.body(id)!, p0);
    idle(m, 30); const p1: number[] = []; packChassis(vs.body(id)!, p1); expect(p1).toEqual(p0);
    let t = 0; while (vs.body(0)!.pz > -183 && t++ < 300) drive(m, a, { throttle: 0.6 }, 1);
    expect(vs.body(0)!.pz).toBeLessThan(-182); expect(vsnap(m, id).f & VF.asleep).toBe(0); expect(vs.body(id)!.still).toBeLessThan(CONFIG.physics.sleepTicks);
  });
  it('VF.asleep only without a driver: a driven car at rest is asleep inside but not flagged; once its driver gets out it is', () => {
    const { m, vs, ps } = setup(1); const a = ps[0]; put(m, 0, 0, -150, 0);
    drive(m, a, { throttle: 0 }, CONFIG.physics.sleepTicks + 10);
    expect(vs.body(0)!.still).toBeGreaterThanOrEqual(CONFIG.physics.sleepTicks); expect(m.vehicles[0].driver).toBe(a.id);
    expect(vsnap(m, 0).f & VF.asleep).toBe(0);
    m.action(a.id, 'exit'); idle(m, 1); expect(m.vehicles[0].driver).toBe(-1); expect(vsnap(m, 0).f & VF.asleep).toBe(VF.asleep);
  });
  it('the same match with the same commands plays out the same way twice, bit for bit', () => {
    const play = () => {
      const { m, ev, ps } = setup(2); const [a, b] = ps; put(m, 0, -2, -150, 0); put(m, 1, 2, -260, Math.PI);
      m.services.spawnVehicle(MOTO, 0, 0, -205, Math.PI / 2); m.services.spawnVehicle(CAR, 6, 0, -200, 0);
      for (let t = 0; t < 240; t++) { m.queueInput(b.id, { ...emptyInput(t + 1), throttle: 1, steer: 0.05 }); m.queueInput(a.id, { ...emptyInput(t + 1), throttle: 1, steer: t > 100 ? -0.2 : 0, brake: t > 200 }); m.tick(); }
      return JSON.stringify(m.snapshot()) + JSON.stringify(ev) + JSON.stringify(m.snapshotFor(a.id).me);
    };
    const x = play(); expect(play()).toBe(x); expect(x).toContain('"vhit"');
  });
});

describe('vehicles: running people over', () => {
  /** Taxi 0 driven by a at full throttle north from (0, -150); b stands in its lane at (0, -190) at size h. */
  const lane = (h: number, b2 = false) => {
    let r: { m: Match; ev: GameEvent[]; ps: ReturnType<typeof setup>['ps'] };
    if (!b2) r = setup(2);
    else { // Build 2's real movement and knockdown instead of the kit's knock recorder
      const m = new Match(new World(buildProvingGround()), roster(2), { seed: 3, systems: [vehicles(), deploy(), movement(), knockdown()] });
      const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e); const ps = [...m.players.values()]; for (const p of ps) p.protectedUntil = 0; r = { m, ev, ps };
    }
    const { m, ps } = r; const [a, b] = ps;
    put(m, 0, 0, -150, 0); m.vehicles[1].gone = true; m.services.unseat(b); idle(m, 2);
    m.debug(b.id, 'tp', 0, -190); setSize(b, h); b.protectedUntil = 0; idle(m, 2); r.ev.length = 0;
    const hp0 = b.hp;
    for (let t = 0; t < 150; t++) { m.queueInput(b.id, { ...emptyInput(nextSeq()), yaw: b.yaw }); m.queueInput(a.id, { ...emptyInput(nextSeq()), throttle: 1, yaw: a.yaw }); m.tick(); }
    return { ...r, a, b, hp0 };
  };
  it('the reported body reaches the road: services.vehicleBody\'s box bottom is at the road at rest for taxi, car and motorcycle', () => {
    const { m } = setup(1);
    for (const kind of [TAXI, CAR, MOTO]) {
      const id = m.services.spawnVehicle(kind, 30 + kind * 8, 0, -190, 0); idle(m, 40);
      const b = { id: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0, vx: 0, vy: 0, vz: 0, mass: 0 };
      expect(m.services.vehicleBody(m.vehicles[id], b)).toBe(true);
      const ground = m.world.surfaceHeight(b.x, b.z);
      expect(b.y - b.hy).toBeLessThan(ground + 0.03);          // the body box alone sits 0.25-0.36 m up
      expect(b.y + b.hy).toBeCloseTo(m.world.surfaceHeight(b.x, b.z) + chassisDef((['taxi', 'car', 'moto'] as const)[kind]).ride + chassisDef((['taxi', 'car', 'moto'] as const)[kind]).cy + chassisDef((['taxi', 'car', 'moto'] as const)[kind]).hy, 1);
    }
  });
  it('move2 off: a driven chassis rams like the v1 taxi (characters up to 3 m, h = 0.1524 and 2.4), the driver credited', () => {
    CONFIG.features.move2 = false; // the shipped tree has it on
    for (const h of [0.1524, 2.4]) {
      const { ev, a, b, hp0 } = lane(h);
      const d = of(ev, 'dmg').filter((e) => e.i === b.id); expect(d.length).toBeGreaterThanOrEqual(1); expect(d[0].by).toBe(a.id); expect(d[0].w).toBeUndefined(); // the v1 ram's event, as core's
      expect(b.hp).toBeLessThan(hp0);
    }
  });
  it('move2 off: a 39 m or 392 m character is no v1 ram target; it is solid and the taxi crashes into it instead', () => {
    for (const h of [39, 392]) {
      const { ev, b, hp0 } = lane(h);
      expect(of(ev, 'dmg').filter((e) => e.i === b.id && e.w === undefined)).toEqual([]); expect(b.hp).toBe(hp0); expect(of(ev, 'vhit').length).toBeGreaterThanOrEqual(1);
    }
  });
  it('move2 on (Build 2 knockdown): a 0.1524 m character is struck, not driven over, because the reported body reaches the road', () => {
    CONFIG.features.move2 = true;
    try {
      for (const h of [0.1524, 2.4]) {
        const { ev, b, hp0, a } = lane(h, true);
        const d = of(ev, 'dmg').filter((e) => e.i === b.id && e.w === CAUSE.ram); expect(d.length).toBeGreaterThanOrEqual(1); expect(d[0].by).toBe(a.id);
        expect(b.hp).toBeLessThan(hp0); expect(b.alive).toBe(true);           // never an instant kill
        expect(of(ev, 'dmg').some((e) => e.i === b.id && e.w === undefined)).toBe(false); // and no v1 ram on top of it
      }
    } finally { CONFIG.features.move2 = false; }
  });
});
