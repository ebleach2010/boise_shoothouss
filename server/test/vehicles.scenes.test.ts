/**
 * Build 3 headless scenes: whole matches on the proving ground with chassis on, the vehicles and deploy systems, and
 * stand-ins for the loot (a car kit on spawn) and knockdown (accepts every knock) systems, which are other builds'.
 * Every expect is judged by the scenes system itself (runScene); the numbers below were measured once and are held
 * here with a margin, so a change of feel shows up as a failed expect, not as a silent drift.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONFIG, INV_KINDS, type SceneDef, type SceneStep } from '@dr/shared';
import { runScene } from '../src/gameplay/runScene';
import { vehicles } from '../src/gameplay/systems/vehicles';
import { deploy } from '../src/gameplay/systems/deploy';
import type { MatchSystem } from '../src/gameplay/system';
import { world } from './helpers';

const kits = (): MatchSystem => ({ id: 'loot', onSpawn(m, p) { m.services.bagAdd(p, INV_KINDS.indexOf('kitCar'), 1); } });
const knock = (): MatchSystem => ({ id: 'knockdown', init(m) { m.services.knock = () => true; } });
const hold = (at: number, who: number, ticks: number, inp: object): SceneStep => ({ at, who, inp, ticks });
const run = (def: SceneDef) => runScene(def, { boise: world(), systems: [vehicles(), deploy(), kits(), knock()] });

const course = (): SceneDef => ({
  id: 'veh-course', title: 'b3 course', map: 'proving', seed: 5, ticks: 540,
  players: [{ x: 4, z: 150, yaw: 0, seat: [0, 0] }, { x: 56, z: -80, yaw: 0, seat: [1, 0] },
    { x: 0, z: -120, yaw: 0, seat: [2, 0] }, { x: 0, z: -185, yaw: Math.PI / 2, seat: [3, 0] }],
  vehicles: [{ kind: 0, x: 4, z: 150, yaw: 0 }, { kind: 1, x: 56, z: -80, yaw: 0 },
    { kind: 0, x: 0, z: -120, yaw: 0 }, { kind: 2, x: 0, z: -185, yaw: Math.PI / 2 }],
  items: [],
  steps: ([
    hold(30, 0, 420, { throttle: 0.5 }), hold(450, 0, 60, { throttle: -1 }),
    hold(30, 1, 160, { throttle: 1 }), hold(30, 2, 200, { throttle: 1 }),
    // the taxi on the feature lane climbs the 1 m ramp and leaves it in the air (1.6 m past its end, its lowest point,
    // wheels included: services.vehicleBody's box reaches the road, is still 0.99 m above the flat road), then brakes to a stop
    { at: 420, who: 0, expect: { x: 4, z: -47.6, r: 1.5, veh: true, minY: 0.9 } },
    { at: 520, who: 0, expect: { x: 4, z: -79.5, r: 3, veh: true } },
    // the car runs into the Crash Wall and stays against it
    { at: 190, who: 1, expect: { x: 56, z: -117.7, r: 1.5, veh: true } },
    // the moto rider is hit broadside by the taxi and thrown off, on foot next to where the moto stood
    { at: 200, who: 3, expect: { x: 0, z: -184.9, r: 2, veh: false } },
    { at: 230, who: 2, expect: { x: 0, z: -210.8, r: 4, veh: true } },
  ] as SceneStep[]).sort((a, b) => a.at - b.at),
});

const kit = (): SceneDef => ({
  id: 'veh-course', title: 'b3 kit', map: 'proving', seed: 5, ticks: 270,
  players: [{ x: -60, z: 250, yaw: 0 }, { x: -58.3, z: 245, yaw: 0 }], vehicles: [], items: [],
  steps: ([
    { at: 10, who: 0, act: 'item', v: INV_KINDS.indexOf('kitCar') },
    hold(60, 0, 75, { my: 1 }), { at: 140, who: 0, act: 'enter' }, { at: 70, who: 1, act: 'seat', v: 2, w: 1 },
    hold(145, 0, 90, { throttle: 1 }), hold(0, 1, 300, { throttle: -1 }), { at: 236, who: 0, act: 'exit' },
    { at: 56, who: 0, expect: { x: -60, z: 250, r: 0.5, veh: false } },
    { at: 71, who: 1, expect: { x: -60, z: 245, r: 1, veh: true } },
    { at: 235, who: 1, expect: { x: -60, z: 226.4, r: 2, veh: true } },
    { at: 237, who: 0, expect: { x: -60, z: 226, r: 4, veh: false } },
  ] as SceneStep[]).sort((a, b) => a.at - b.at),
});

describe('Build 3 headless scenes (chassis on)', () => {
  beforeEach(() => { CONFIG.features.chassis = true; });
  const features = { ...CONFIG.features };
  afterEach(() => { Object.assign(CONFIG.features, features); }); // restores the switches as the tree has them

  it('course: ramp, wall crash, taxi throws a moto rider and the driver who hit him is credited', () => {
    const r = run(course());
    expect(r.failed.map((f) => `${f.at}/${f.who}: ${f.why}`)).toEqual([]);
    expect(r.ok).toBe(true);
    const wall = r.events.find((e) => e.k === 'vhit' && e.i === 4)!;                 // the car (id 4) against the wall
    expect(wall.s).toBeGreaterThan(15);
    const dm = r.events.filter((e) => e.k === 'dmg' && e.w === -9);
    expect(dm.some((e) => e.i === 1 && e.by === -1)).toBe(true);                    // car driver hurt by the wall
    expect(dm.some((e) => e.i === 3 && e.by === 2)).toBe(true);                     // moto rider hurt by the taxi driver
    expect(dm.some((e) => e.i === 2)).toBe(false);                                  // the heavy taxi's driver is not
    const thrown = r.events.findIndex((e) => e.k === 'snd' && e.s === 'door' && e.i === 3);
    expect(thrown).toBeGreaterThan(-1);
  });

  it('course is deterministic', () => {
    expect(JSON.stringify(run(course()).events)).toBe(JSON.stringify(run(course()).events));
  });

  it('kit: deploy, a passenger takes a back seat, the deployer drives off and jumps out', () => {
    const r = run(kit());
    expect(r.failed.map((f) => `${f.at}/${f.who}: ${f.why}`)).toEqual([]);
    expect(r.ok).toBe(true);
    const add = r.events.find((e) => e.k === 'veh+')!;
    expect(add.v.i).toBe(2);
    expect(Math.hypot(add.v.x + 60, add.v.z - 245)).toBeLessThan(0.5);
    expect(r.events.some((e) => e.k === 'deny')).toBe(false);
    expect(r.match.players.get(1)!.seat).toBe(1);
  });
});
