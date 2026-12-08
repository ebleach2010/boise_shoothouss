/**
 * Authority limits of the core, each pinned by the cheat it stops: what a client can gain by sending more, sending
 * later or sending nonsense (the input queue, the command credit, the per-tick cap), and the rules of combat.ts,
 * wire.ts, taxi.ts and Match.debug that no other file would notice breaking (a review's mutation run found them
 * unguarded), and the fixed step: a tick is DT whoever calls it. Everything here runs the real Match with every
 * switch off unless a test says otherwise.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { CAUSE, CONFIG, DT, WEAPON_ORDER, emptyInput, type InputCmd } from '@dr/shared';
import type { HitCyl, MatchSystem } from '../src/gameplay/system';
import { arena, eliminate, run, recorder, world } from './helpers';

const features = { ...CONFIG.features };
afterEach(() => { Object.assign(CONFIG.features, features); });
beforeEach(() => { for (const k of Object.keys(CONFIG.features) as (keyof typeof CONFIG.features)[]) CONFIG.features[k] = false; }); // this file is about the v1 core: every switch off unless a test turns one on
const BLADE = WEAPON_ORDER.indexOf('blade'), ROCKET = WEAPON_ORDER.indexOf('rocket');

describe('input limits (the v1 rule: no command, no step)', () => {
  it('the queue keeps the newest 10 commands, silence banks at most 6 credits, and at most 4 commands run in one tick', () => {
    const cmds: InputCmd[] = [];
    const { m, ps: [a] } = arena(2, { systems: [recorder('movement', [], { onInput: (_m, p, inp) => { if (p.id === 0) cmds.push({ ...inp }); } })] });
    for (let i = 0; i < 20; i++) m.tick();
    expect(cmds.length).toBe(0); expect(a.credit).toBe(6);                                           // twenty silent ticks are worth six commands, not twenty
    for (let s = 1; s <= 15; s++) m.queueInput(a.id, { ...emptyInput(s), my: 1 });
    expect(a.queue.map((c) => c.seq)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);                 // a flood pushes its own oldest commands out
    const perTick: number[] = [];
    for (let i = 0; i < 6; i++) { const n = cmds.length; m.tick(); perTick.push(cmds.length - n); }
    expect(perTick).toEqual([4, 3, 1, 1, 1, 0]);                                                     // 4 at most at once; the banked 6 (+1 a tick) are spent after two ticks; then one a tick
    expect(cmds.map((c) => c.seq)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  });

  it('a flood never moves a player further than the credit allows: 300 ticks of five commands a tick run 300 + 6 steps at most', () => {
    let steps = 0;
    const { m, ps: [a] } = arena(2, { systems: [recorder('movement', [], { onInput: (_m, p) => { if (p.id === 0) steps++; } })] });
    let seq = 0;
    for (let t = 0; t < 300; t++) { for (let k = 0; k < 5; k++) m.queueInput(a.id, { ...emptyInput(++seq), my: 1, yaw: t / 50 }); m.tick(); }
    expect(steps).toBeGreaterThanOrEqual(300); expect(steps).toBeLessThanOrEqual(306);
  });
});

describe('the fixed step', () => {
  it('a tick is always DT: a time handed to Match.tick changes nothing, for the clock, a rocket in flight or a coasting taxi', () => {
    const play = (dt?: number) => {
      const { m, ps: [a] } = arena(2); const taxi = m.vehicles[0];
      m.debug(a.id, 'give', 0, 0); m.action(a.id, 'weapon', ROCKET); a.nextFireAt = 0; m.fire(a.id, [0, 0.6, 0.8]); taxi.speed = 6;
      const from = { y: m.projectiles[0].y, x: taxi.x, z: taxi.z };
      for (let i = 0; i < 5; i++) (m.tick as (dt?: number) => void)(dt);                             // what a caller with the old signature would still write
      return { from, time: m.time, rocket: m.projectiles.map((p) => [p.x, p.y, p.z]), taxi: [taxi.x, taxi.z] };
    };
    const plain = play();
    expect(plain.time).toBeCloseTo(5 * DT, 12); expect(plain.rocket.length).toBe(1);
    expect(plain.rocket[0][1]).toBeGreaterThan(plain.from.y + 1); expect(Math.hypot(plain.taxi[0] - plain.from.x, plain.taxi[1] - plain.from.z)).toBeGreaterThan(0.5); // both really moved
    expect(play(0.5)).toEqual(plain); expect(play(0)).toEqual(plain);                                // v1 stepped the clock, the taxis and (before the move to a system) the projectiles by the argument
  });
});

describe('a life, a match and a roster end cleanly', () => {
  it('a respawn starts a new lag-compensation history: a rewound shot finds the player where it stands, not where it died', () => {
    const { m, ps: [, b] } = arena(2); const cyl: HitCyl = { x: 0, y: 0, z: 0, r: 0, h: 0 };
    run(m, 0.5); expect(b.hist.length).toBe(14); const died = { x: b.x, z: b.z };
    m.damageExact(b, null, 1e6, CAUSE.env); expect(b.alive).toBe(false);
    for (let i = 0; i < 600 && !b.alive; i++) m.tick();
    expect(b.alive).toBe(true); expect(Math.hypot(b.x - died.x, b.z - died.z)).toBeGreaterThan(5);   // somewhere else
    expect(b.hist.length).toBe(1);
    expect(m.hitCylinder(b, 0.25, cyl)).toBe(true); expect([cyl.x, cyl.z]).toEqual([b.x, b.z]);      // 250 ms ago it was dead: there is nothing to rewind to
  });

  it('once the match is over nothing a client asks for happens: no action, no shot, no debug command', () => {
    const { m, ps: [a, b], events } = arena(2, { winHeight: 0.3 });                                  // the first kill wins
    eliminate(m, a, b); expect(m.over).toBe(true); expect(a.alive).toBe(true);
    events.length = 0; a.nextFireAt = 0; const was = [a.flash, a.weapon, a.vehicle, a.ammo.pistol.mag];
    m.action(a.id, 'flash'); m.action(a.id, 'weapon', BLADE); m.action(a.id, 'enter'); m.action(a.id, 'reload'); m.fire(a.id, [1, 0, 0]);
    expect([a.flash, a.weapon, a.vehicle, a.ammo.pistol.mag]).toEqual(was); expect(events).toEqual([]);
  });

  it('a player who left is in no snapshot, public or tailored', () => {
    const { m, ps: [a, b, c] } = arena(3);
    m.removePlayer(b.id);
    expect(m.snapshot().p.map((s) => s.i)).toEqual([a.id, c.id]);
    for (const id of [a.id, b.id, c.id]) expect(m.snapshotFor(id).p.map((s) => s.i)).toEqual([a.id, c.id]);
  });
});

describe('combat rules', () => {
  it.each([-50, NaN])('damage a system turned into %s is no damage: nothing heals through a hit', (bad) => {
    const twist: Partial<MatchSystem> = { modifyDamage: (_m, d) => { d.amount = bad; } };
    const { m, ps: [a, b], events } = arena(2, { systems: [recorder('effects', [], twist)] });
    b.hp = 40;
    expect(m.damageExact(b, a, 10, CAUSE.env)).toBe(0); expect(m.damage(b, a, 10, 0, 1)).toBe(0);
    expect(b.hp).toBe(40); expect(events).toEqual([{ k: 'dmg', i: b.id, by: a.id, a: 0, hp: 40, w: CAUSE.env }, { k: 'dmg', i: b.id, by: a.id, a: 0, hp: 40 }]);
  });

  it('a killer who is already dead grows nobody: the kill counts as one without a killer', () => {
    const { m, ps: [a, b], events } = arena(2);
    m.damageExact(a, null, 1e6, CAUSE.env); expect(a.alive).toBe(false); events.length = 0;         // a's grenade is still in the air, say
    m.damageExact(b, a, 1e6, CAUSE.env);
    expect(b.alive).toBe(false); expect([a.kills, a.lifetimeKills, a.baseH]).toEqual([0, 0, CONFIG.growth.startHeight]);
    expect(events.find((e) => e.k === 'kill')).toEqual({ k: 'kill', v: b.id, by: -1, w: CAUSE.env, h: 0, streak: 0 });
  });

  it('the blade does not reach a driver through the taxi: the same swing that cuts a player on foot finds nobody in the seat', () => {
    const { m, ps: [a, b], events } = arena(2); const taxi = m.vehicles[1];
    m.action(a.id, 'weapon', BLADE); b.x = a.x + 0.1; b.z = a.z;
    const swing = () => { events.length = 0; a.nextFireAt = 0; m.fire(a.id, [1, 0, 0]); return events.find((e) => e.k === 'melee'); };
    expect(swing()).toEqual({ k: 'melee', i: a.id, hit: b.id }); expect(b.hp).toBeLessThan(100);     // in reach and faced: the set-up is a hit
    b.hp = 100; taxi.x = b.x; taxi.z = b.z; taxi.driver = b.id; b.vehicle = taxi.id;                 // the same spot, now behind the wheel
    expect(swing()).toEqual({ k: 'melee', i: a.id, hit: -1 }); expect(b.hp).toBe(100);
  });
});

describe('the v1 ram and the debug teleport', () => {
  /** b drives its taxi over a, who stands on the road ahead. Returns the damage events a took from b. */
  const runOver = () => {
    const { m, ps: [a, b], events, spot } = arena(2); const taxi = m.vehicles[1];
    taxi.x = spot.x; taxi.z = spot.z + 6; taxi.yaw = 0; taxi.speed = 15; taxi.driver = b.id; b.vehicle = taxi.id; b.x = taxi.x; b.z = taxi.z; // yaw 0 drives towards -z
    a.x = spot.x; a.z = spot.z;
    for (let i = 0; i < 30; i++) { m.queueInput(b.id, { ...emptyInput(i + 1), throttle: 1 }); m.tick(); }
    return events.filter((e) => e.k === 'dmg' && e.i === a.id && e.by === b.id);
  };

  it('a driven v1 taxi hurts who it runs over; with move2 on core leaves that to the knockdown system (one damage path, never two)', () => {
    expect(runOver().length).toBe(1);                                                                 // one hit per pass (ramUntil)
    CONFIG.features.move2 = true;
    const hit = runOver(); expect(hit.length).toBe(1); expect(hit[0]).toMatchObject({ w: CAUSE.ram });   // knockdown's strike: the v1 form (no w) never comes
  });

  it('`dbg tp` clamps its target: a coordinate of 1e21 lands on the world edge like any other far one, and the grid walk is never asked about it', () => {
    const { m, ps: [a] } = arena(2); const w = world(); const real = w.collideCircle; const asked: number[] = [];
    // a wrapper instead of the bare call: unclamped, World's cell loop would count from 1e21 forever and hang the run instead of failing it
    w.collideCircle = function (pos, ...rest) { asked.push(pos.x, pos.z); if (!(Math.abs(pos.x) <= 1e9 && Math.abs(pos.z) <= 1e9)) throw new Error(`unclamped teleport target ${pos.x}, ${pos.z}`); return real.call(this, pos, ...rest); };
    try {
      m.debug(a.id, 'tp', 0, 1e6); const edge = { x: a.x, z: a.z }; expect(Math.hypot(a.x, a.z)).toBeLessThan(w.radius);
      m.debug(a.id, 'tp', 12, -30); expect(Math.hypot(a.x - 12, a.z + 30)).toBeLessThan(40);         // an ordinary target is not touched by the clamp
      m.debug(a.id, 'tp', 0, 1e21); expect({ x: a.x, z: a.z }).toEqual(edge);
      m.debug(a.id, 'tp', -1e300, -Infinity); expect(Number.isFinite(a.x) && Number.isFinite(a.z)).toBe(true); expect(Math.hypot(a.x, a.z)).toBeLessThan(w.radius);
      expect(asked.every((v) => Math.abs(v) <= 1e6)).toBe(true);
    } finally { w.collideCircle = real; }
  });
});
