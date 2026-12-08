/**
 * Migration step S5, server half: debug scenes and the debug commands. Owns the proof that
 *  - every scene of shared/src/scenes.ts plays headless in a REAL Match on its own map and all its expects hold
 *    (shared/test/scenes.test.ts replays the same definitions with the bare step functions: this is the match);
 *  - a false expect fails the run, with the reason, and an expect that never ran does not count as passed;
 *  - the script keeps the timing rules the definitions are written against (a step at t before tick t, an expect at t
 *    after t ticks, the latest held input, neutral input otherwise);
 *  - the lobby offers scenes only with ALLOW_SCENES and only to the host, casts them in slot order, and that a
 *    client's `dbg` is honoured only with DEBUG_HOOKS;
 *  - each debug command of the scenes and seats systems does what the table in systems/scenes.ts says;
 *  - the command-line runner (tools/scenes/run.ts) says the same with its exit code.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  CONFIG, ITEM_KINDS, SCENE_IDS, VEHICLE_KINDS, WEAPONS, WEAPON_ORDER, fwdX, fwdZ, heightForKills, sceneDef, secToTicks,
  type GameEvent, type ItemInit, type SceneDef, type SceneId, type SceneStep, type ServerMsg,
} from '@dr/shared';
import { Match } from '../src/gameplay/match';
import type { MatchSystem } from '../src/gameplay/system';
import { runScene } from '../src/gameplay/runScene';
import { STATS, scenes } from '../src/gameplay/systems/scenes';
import { LobbyManager, type RoomOpts } from '../src/rooms/room';
import { arena, recorder, roster, run, sock, world } from './helpers';

type Ev<K extends GameEvent['k']> = Extract<GameEvent, { k: K }>;
const of = <K extends GameEvent['k']>(events: GameEvent[], k: K) => events.filter((e): e is Ev<K> => e.k === k);
const checks = (def: SceneDef) => def.steps.filter((s) => 'expect' in s);
const play = (scene: SceneId | SceneDef, systems?: MatchSystem[]) => runScene(scene, { boise: world(), systems });
/** A one-slot scene on the open tarmac of Pit Exit (proving ground), facing north: the smallest thing a script can run on. */
const tiny = (steps: SceneStep[], ticks: number, more: Partial<SceneDef> = {}): SceneDef =>
  ({ id: 'flight-school', title: 'test', map: 'proving', seed: 1, players: [{ x: 0, z: 250, yaw: 0 }], vehicles: [], items: [], steps, ticks, ...more });
const FAR: SceneStep = { at: 0, who: 0, expect: { x: 0, z: 250, r: 1e6 } };

describe('scenes: every scene, headless, in a real match', () => {
  it.each(SCENE_IDS)('%s plays on its map for its whole length and every expect holds', (id) => {
    const r = play(id); const def = sceneDef(id);
    expect(r.def).toEqual(def); expect(def.ticks).toBeGreaterThan(0); expect(r.match.tickN).toBe(def.ticks);
    expect(r.match.world.map.meta.name).toBe(def.map === 'proving' ? 'Proving Ground' : world().map.meta.name);
    expect(r.match.world === world()).toBe(def.map === 'boise'); expect([r.match.seed, r.match.ws]).toEqual([def.seed, def.seed]);
    expect(checks(def).length).toBeGreaterThan(0); expect(r.expects.length).toBe(checks(def).length);
    expect(r.failed.map((f) => `step ${f.step}: ${f.why}`)).toEqual([]); expect(r.ok).toBe(true);
    for (const e of r.expects) { expect(def.steps[e.step]).toHaveProperty('expect'); expect(e.at).toBe(def.steps[e.step].at); expect(e.ok).toBe(true); expect(e.why).toBe(''); }
    // the public record of the script: every step once, in order, then the end marker
    expect(of(r.events, 'scn')).toEqual([...def.steps.map((_, i) => ({ k: 'scn', id, st: i })), { k: 'scn', id, st: def.steps.length }]);
    expect(r.tickMs.max).toBeGreaterThanOrEqual(r.tickMs.p50); expect(r.tickMs.avg).toBeGreaterThan(0);
  });

  it.each(SCENE_IDS)('%s is cast as written: slot order, sizes, places, seats, and no taxi the scene did not ask for', (id) => {
    const def = sceneDef(id); const { match: m } = play({ ...def, steps: [], ticks: 0 }); const ps = [...m.players.values()];
    expect(ps.map((p) => p.id)).toEqual(def.players.map((_, i) => i)); expect(ps.map((p) => p.bot)).toEqual(def.players.map((sp) => !!sp.bot));
    const taxis = def.vehicles.filter((v) => VEHICLE_KINDS[v.kind] === 'taxi');
    taxis.forEach((v, i) => { const mv = m.vehicles[i]; expect([mv.x, mv.z, Math.abs(mv.speed)]).toEqual([v.x, v.z, 0]); expect(mv.yaw).toBeCloseTo(v.yaw, 9); expect(!!mv.gone).toBe(false); }); // with chassis on the yaw comes back through the body's quaternion: equal to 1e-9
    for (let i = taxis.length; i < ps.length; i++) expect(m.vehicles[i].gone).toBe(true);              // a starter taxi nobody wrote into the scene
    expect(m.snapshot().v.length).toBe(m.vehicles.filter((v) => !v.gone).length);
    def.players.forEach((sp, i) => {
      const p = ps[i]; const veh = sp.seat ? def.vehicles[sp.seat[0]] : undefined;
      expect(p.alive).toBe(true); expect(p.h).toBeCloseTo(heightForKills(sp.kills ?? 0), 9); expect(p.kills).toBe(sp.kills ?? 0); expect(p.yaw).toBe(sp.yaw);
      expect(Math.hypot(p.x - sp.x, p.z - sp.z)).toBeLessThan(0.6);                                     // tp pushes a body out of what it stands in, never far
      if (veh && VEHICLE_KINDS[veh.kind] === 'taxi') { const t = m.vehicles[p.vehicle]; expect(t.driver).toBe(p.id); expect([t.x, t.z]).toEqual([veh.x, veh.z]); expect(Math.hypot(p.x - veh.x, p.z - veh.z)).toBeLessThan(1); } // at the wheel: the car's centre (v1) or the driver's seat beside it (chassis)
      else expect(p.vehicle).toBe(-1);                                                                  // on foot: no seat asked for, or a kind nobody can build yet
      expect(!!p.scripted).toBe(sp.bot !== 2);                                                          // headless: the script drives every slot but a normal bot
    });
  });

  it.each(['veh-course', 'slice'] as const)('%s plays out the same way twice', (id) => {
    const a = play(id), b = play(id);
    expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events)); expect(JSON.stringify(a.match.snapshot())).toBe(JSON.stringify(b.match.snapshot()));
    expect(a.expects).toEqual(b.expects);
  });

  it('what a scene asks of systems that do not exist yet goes through their services: vehicles, items, ambient light', () => {
    const def = sceneDef('phys-bench'); const vehicles: number[][] = [], items: Omit<ItemInit, 'id'>[] = [], amb: number[] = [];
    play({ ...def, steps: [], ticks: 0 }, [
      recorder('vehicles', [], { init: (m) => { m.services.spawnVehicle = (...a) => { vehicles.push(a); return -1; }; } }),
      recorder('items', [], { init: (m) => { m.services.spawnItem = (it) => { items.push(it); return items.length - 1; }; } }),
      recorder('light', [], { onDebug: (_m, p, cmd, a) => { if (cmd !== 'amb') return false; amb.push(p.id, a); return true; } }),
    ]);
    expect(vehicles).toEqual(def.vehicles.map((v) => [v.kind, v.x, v.y ?? 0, v.z, v.yaw])); expect(vehicles.length).toBe(3);
    expect(items).toEqual(def.items.map((it) => ({ k: it.kind, s: it.sub, x: it.x, y: 0, z: it.z, yw: 0, ...(it.n === undefined ? {} : { n: it.n }) }))); expect(items.length).toBe(8);
    expect(amb).toEqual([0, def.ambient]);
  });

  it('a slot can be given a weapon, drawn and loaded; a normal bot (2) is left to the bots system', () => {
    const rifle = WEAPON_ORDER.indexOf('rifle');
    const { match: m } = play(tiny([], 0, { players: [{ x: 0, z: 250, yaw: 0, weapon: rifle }, { x: 6, z: 250, yaw: 0, bot: 1 }, { x: 12, z: 250, yaw: 0, bot: 2 }] }));
    const [a, b, c] = [...m.players.values()];
    expect(a.weapon).toBe('rifle'); expect(a.ammo.rifle).toEqual({ mag: WEAPONS.rifle.magazine, reserve: WEAPONS.rifle.maxReserve }); expect(b.weapon).toBe('pistol');
    expect([a.scripted, b.scripted, c.scripted]).toEqual([true, true, undefined]); expect([a.bot, b.bot, c.bot]).toEqual([false, true, true]);
  });

  it('a weapon the slot already owns is drawn too: the blade, and grenades', () => {
    const { match: m } = play(tiny([], 0, { players: [{ x: 0, z: 250, yaw: 0, weapon: WEAPON_ORDER.indexOf('blade') }, { x: 6, z: 250, yaw: 0, weapon: WEAPON_ORDER.indexOf('grenade') }] }));
    const [a, b] = [...m.players.values()];
    expect(a.weapon).toBe('blade'); expect([b.weapon, b.grenades]).toEqual(['grenade', WEAPONS.grenade.maxReserve]);
  });

  it('slots can sit in each other\'s starter taxi: the whole cast is out before anybody is seated', () => {
    const { match: m } = play(tiny([], 0, { players: [{ x: 0, z: 250, yaw: 0, seat: [1, 0] }, { x: 20, z: 250, yaw: 0, seat: [0, 0] }], vehicles: [{ kind: 0, x: 20, z: 250, yaw: 0 }, { kind: 0, x: 0, z: 250, yaw: 0 }] }));
    const [a, b] = [...m.players.values()];
    expect([a.vehicle, b.vehicle, m.vehicles[0].driver, m.vehicles[1].driver]).toEqual([1, 0, b.id, a.id]); expect([Math.abs(a.x - 0) < 1, Math.abs(b.x - 20) < 1]).toEqual([true, true]); // at the wheel: the car's centre (v1) or the driver's seat beside it (chassis)
  });

  it('refuses a roster that is not the scene\'s cast', () => {
    const def = sceneDef('veh-course');
    expect(() => new Match(world(), roster(2), { systems: [scenes(def)] })).toThrow(/4 slots.*2 players/);
  });
});

describe('scenes: a false expect fails the run', () => {
  const pad = (more: object): SceneStep => ({ at: 59, who: 0, expect: { x: 160, z: 110, r: 3, ...more } });

  it('one bent expect among good ones: the run is not ok, the others still pass, and everybody is told which step', () => {
    const def = sceneDef('air-vs-giant'); const bad = def.steps.length;
    def.steps.push({ at: 59, who: 2, expect: { x: 0, z: -200, r: 1, alive: 1 } });                     // the giant is 70 m from there
    const r = play(def);
    expect(r.ok).toBe(false); expect(r.expects.length).toBe(4); expect(r.failed.length).toBe(1);
    expect(r.failed[0]).toMatchObject({ step: bad, at: 59, who: 2, ok: false, why: '70.00 m from the mark', x: 0, z: -270 });
    expect(of(r.events, 'scn').map((e) => e.st)).toEqual([0, 1, 2, -(bad + 1), bad + 1]);              // three held, the fourth failed, the end
    expect(play(sceneDef('air-vs-giant')).ok).toBe(true);                                              // and the definition itself was not what failed
  });

  it.each([
    ['too far', pad({ x: 163.5 }), /^3\.50 m from the mark$/],
    ['not in the vehicle it should be in', pad({ veh: true }), /^not in a vehicle$/],
    ['not high enough', pad({ minY: 5 }), /^only 0\.00 m high$/],
    ['alive when it should be dead', pad({ alive: 0 }), /^alive$/],
  ] as const)('%s', (_name, step, why) => {
    const r = play({ ...sceneDef('flight-school'), steps: [step] });
    expect(r.ok).toBe(false); expect(r.failed.length).toBe(1); expect(r.failed[0].why).toMatch(why); expect(of(r.events, 'scn')[0].st).toBe(-1);
  });

  it('dead when it should be alive, and too fast', () => {
    const dead = play(tiny([{ at: 2, who: 0, c: 'hp', a: 1 }, { at: 3, who: 1, fire: true }, { at: 9, who: 0, expect: { x: 0, z: 250, r: 2, alive: 1 } }, { at: 9, who: 0, expect: { x: 0, z: 250, r: 2, alive: 0 } }], 10,
      { players: [{ x: 0, z: 250, yaw: 0 }, { x: 0, z: 251, yaw: 0 }] }));                             // slot 1 stands a metre behind slot 0 and shoots it in the back
    expect(dead.match.players.get(0)!.alive).toBe(false); expect(dead.expects.map((e) => [e.ok, e.why])).toEqual([[false, 'dead'], [true, '']]); expect(dead.ok).toBe(false);
    const fast = play(tiny([{ at: 0, who: 0, inp: { my: 1 }, ticks: 10 }, { at: 8, who: 0, expect: { x: 0, z: 250, r: 5, maxSpeed: 0.01 } }, { at: 12, who: 0, expect: { x: 0, z: 250, r: 5, maxSpeed: 0.01 } }], 13));
    expect(fast.expects.map((e) => e.ok)).toEqual([false, true]); expect(fast.failed[0].why).toMatch(/^moving at \d+\.\d\d m\/s$/); expect(fast.failed[0].speed).toBeGreaterThan(0.01);
  });

  it('a taxi is judged by where the taxi is and how fast it goes', () => {
    const def = sceneDef('veh-course'); const i = def.steps.findIndex((s) => 'expect' in s && s.who === 3 && s.expect.maxSpeed === undefined);
    const st = def.steps[i]; if (!('expect' in st)) throw new Error('no such step');
    st.expect.maxSpeed = 1;                                                                            // at full throttle abeam the last bump
    const r = play(def); expect(r.failed.length).toBe(1); expect(r.failed[0]).toMatchObject({ step: i, veh: true }); expect(r.failed[0].why).toMatch(/^moving at \d\d\.\d\d m\/s$/);
  });

  it('an expect the run never reaches is not a pass', () => {
    const r = play({ ...sceneDef('flight-school'), ticks: 30 });                                       // its two expects are at tick 59
    expect(r.expects).toEqual([]); expect(r.failed).toEqual([]); expect(r.ok).toBe(false);
    const none = play(tiny([], 5)); expect(none.ok).toBe(true);                                        // nothing asked, nothing failed
  });
});

describe('scenes: the script keeps time', () => {
  // pinned on the v1 core (every switch off): with move2 or chassis on, "who steps when" steps a slot past its held input
  const features = { ...CONFIG.features };
  beforeEach(() => { for (const k of Object.keys(CONFIG.features) as (keyof typeof CONFIG.features)[]) CONFIG.features[k] = false; });
  afterEach(() => { Object.assign(CONFIG.features, features); });
  /** Runs a one-slot script and returns what slot 0 looked like after each tick (index t - 1 = after t ticks). */
  const trace = (steps: SceneStep[], ticks: number) => {
    const after: { x: number; z: number; yaw: number; mag: number }[] = [];
    const r = play(tiny(steps, ticks), [recorder('effects', [], { postTick: (m) => { const p = m.players.get(0)!; after.push({ x: p.x, z: p.z, yaw: p.yaw, mag: p.ammo.pistol.mag }); } })]);
    return { r, after, moved: after.map((s, i) => (i === 0 ? s.x !== 0 || s.z !== 250 : s.x !== after[i - 1].x || s.z !== after[i - 1].z)) };
  };

  it('a step at tick t is applied before simulation tick t; held input lasts exactly its ticks; an expect at t sees the world after t ticks', () => {
    const { r, after, moved } = trace([{ at: 5, who: 0, inp: { my: 1 }, ticks: 10 }, { at: 7, who: 0, fire: true }, { at: 15, who: 0, expect: { x: 0, z: 250, r: 50 } }, { at: 17, who: 0, c: 'tp', a: 30, b: 250 }], 20);
    expect(moved.map((v, i) => (v ? i : -1)).filter((i) => i >= 0)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17]); // simulation ticks 5..14 walk, 17 is the teleport
    expect(after[14].z).toBeLessThan(250 - 0.3); expect(after[14].x).toBeCloseTo(0, 9);                // north is -z; six-inch legs make a third of a metre in ten ticks
    expect(r.expects[0]).toMatchObject({ at: 15, ok: true, x: after[14].x, z: after[14].z });
    expect(after.map((s) => s.mag).indexOf(WEAPONS.pistol.magazine - 1)).toBe(7);                      // the shot of step `at: 7` left during simulation tick 7
    expect(after[17].x).toBeCloseTo(30, 6); expect(after[16].x).toBeCloseTo(0, 9);
  });

  it('the latest held input replaces the one before it, and when it ends the slot is neutral: the earlier one does not come back', () => {
    const { moved, after } = trace([{ at: 0, who: 0, inp: { my: 1 }, ticks: 100 }, { at: 10, who: 0, inp: { mx: 1 }, ticks: 5 }], 25);
    expect(moved).toEqual(Array.from({ length: 25 }, (_, i) => i < 15));
    expect(after[9].x).toBeCloseTo(0, 9); expect(after[14].z).toBeCloseTo(after[9].z, 9); expect(Math.abs(after[14].x)).toBeGreaterThan(0.15); // forwards, then sideways only
  });

  it('the look direction stays where the last step left it', () => {
    const { after } = trace([{ at: 2, who: 0, inp: { yaw: 1.25 }, ticks: 1 }, { at: 8, who: 0, inp: { my: 1 }, ticks: 4 }], 14);
    expect(after.map((s) => s.yaw)).toEqual([0, 0, ...Array.from({ length: 12 }, () => 1.25)]);
    expect(after[13].x).toBeLessThan(-0.1);                                                            // walked the way it was turned: yaw 1.25 is west of north
  });

  it('`act` steps reach the match like a client\'s, and a script cannot fast-forward itself', () => {
    const log: string[] = [];
    const r = play(tiny([{ at: 1, who: 0, act: 'buy', v: 3, w: 2 }, { at: 2, who: 0, c: 'time', a: 5 }, FAR], 6),
      [recorder('effects', log, { onAction: (m, p, a, v, w) => { log.push(`${m.tickN}:${p.id}:${a}:${v}:${w}`); return true; } }, [])]);
    expect(log).toEqual(['2:0:buy:3:2']); expect(r.match.tickN).toBe(6); expect(of(r.events, 'scn').map((e) => e.st)).toEqual([0, 1, 2, 3]);
  });
});

/** A room with n human members in the lobby, and what each of their sockets was sent. */
function lobby(n: number, opts: RoomOpts = {}, allowBots = false) {
  const lm = new LobbyManager(world(), allowBots, opts); const room = lm.create(); const socks = Array.from({ length: n }, () => sock());
  const members = socks.map((s, i) => room.add(s.ws, 'P' + i) as Exclude<ReturnType<typeof room.add>, string>);
  const got = <T extends ServerMsg['t']>(i: number, t: T) => socks[i].out.filter((x): x is Extract<ServerMsg, { t: T }> => x.t === t);
  const evs = (i: number) => got(i, 'ev').map((x) => x.e);
  return { room, socks, members, got, evs };
}

describe('Room: picking a scene', () => {
  it('without ALLOW_SCENES the request is refused, the lobby is the v1 lobby and `start` is the normal match', () => {
    const { room, members: [a, b], got } = lobby(2);
    expect(Object.keys(room.state()).sort()).toEqual(['allowBots', 'code', 'host', 'phase', 'players']);
    room.handle(a, { t: 'scene', id: 'veh-course' });
    expect(got(0, 'err').map((e) => e.code)).toEqual(['scenes_off']); expect(got(1, 'err')).toEqual([]); expect(got(0, 'lobby')).toEqual([]);
    expect(room.scene).toBe(''); expect('scene' in room.state()).toBe(false); expect('scenes' in room.state()).toBe(false);
    room.handle(a, { t: 'start' }); const m = room.match!; room.stop();
    expect(got(0, 'start')[0].scene).toBeUndefined(); expect(got(0, 'start')[0].map).toBeUndefined(); expect(m.world).toBe(world());
    expect(room.members).toEqual([a, b]); expect(m.vehicles.every((v) => !v.gone)).toBe(true);
  });

  it('with ALLOW_SCENES the lobby lists the scenes; the host picks one, picks another, and clears it', () => {
    const { room, members: [a], got } = lobby(2, { allowScenes: true });
    expect(room.state().scenes).toEqual([...SCENE_IDS]); expect('scene' in room.state()).toBe(false);
    room.handle(a, { t: 'scene', id: 'veh-course' }); expect(room.state().scene).toBe('veh-course'); expect(got(1, 'lobby').at(-1)!.state.scene).toBe('veh-course');
    room.handle(a, { t: 'scene', id: 'slice' }); expect(got(1, 'lobby').at(-1)!.state.scene).toBe('slice');
    room.handle(a, { t: 'scene', id: '' }); expect(room.scene).toBe(''); expect('scene' in got(1, 'lobby').at(-1)!.state).toBe(false);
    expect(got(0, 'err')).toEqual([]);
  });

  it('a member who is not the host cannot pick, and nobody can once the match runs', () => {
    const { room, members: [a, b], got } = lobby(2, { allowScenes: true });
    room.handle(b, { t: 'scene', id: 'veh-course' });
    expect(room.scene).toBe(''); expect(got(0, 'lobby')).toEqual([]); expect(got(1, 'lobby')).toEqual([]);
    room.handle(a, { t: 'scene', id: 'slice' }); room.handle(b, { t: 'scene', id: '' }); expect(room.scene).toBe('slice');
    room.handle(a, { t: 'start' }); room.handle(a, { t: 'scene', id: 'veh-course' }); expect(room.scene).toBe('slice'); room.stop();
  });

  it('an id that is not a scene is refused and changes nothing', () => {
    const { room, members: [a], got } = lobby(1, { allowScenes: true }); room.handle(a, { t: 'scene', id: 'slice' });
    for (const id of ['nope', 'constructor', 'SLICE', ' slice', 7, null, undefined, ['slice']]) room.handle(a, { t: 'scene', id: id as string });
    expect(got(0, 'err').map((e) => e.code)).toEqual(Array.from({ length: 8 }, () => 'bad_scene')); expect(room.scene).toBe('slice');
  });

  it('the main mode still needs two players, a scene starts with one', () => {
    const { room, members: [a], got } = lobby(1, { allowScenes: true });
    expect(CONFIG.scenes.minPlayers).toBe(1);
    room.handle(a, { t: 'start' }); expect(room.phase).toBe('lobby'); expect(got(0, 'err').map((e) => e.code)).toEqual(['need_players']);
    room.handle(a, { t: 'scene', id: 'veh-course' }); room.handle(a, { t: 'start' }); expect(room.phase).toBe('match'); room.stop();
    room.handle(a, { t: 'lobby' }); room.handle(a, { t: 'scene', id: '' }); room.handle(a, { t: 'start' });          // back to the main mode: two again
    expect(room.phase).toBe('lobby'); expect(got(0, 'err').map((e) => e.code)).toEqual(['need_players', 'need_players']);
  });
});

describe('Room: playing a scene', () => {
  const cast = (id: SceneId, n: number, opts: RoomOpts = {}, allowBots = false) => {
    const t = lobby(n, { allowScenes: true, ...opts }, allowBots); t.room.handle(t.members[0], { t: 'scene', id }); return t;
  };

  it('the roster is the scene\'s slots in order: humans in lobby order in the human slots, the scene\'s own bots in the rest', () => {
    const t = cast('slice', 2); const [a, b] = t.members;                                              // slots: human, human, idle bot, idle bot
    t.room.handle(a, { t: 'start' }); const m = t.room.match!; const lit = !!m.vehicles[0].lights;
    for (let i = 0; i < 3; i++) m.tick();
    t.room.stop();
    expect(!!m.vehicles[0].lights).toBe(lit); expect(!!play({ ...sceneDef('slice'), ticks: 3 }).match.vehicles[0].lights).toBe(!lit); // `act lights` at tick 0 is the human's to send; headless the script sends it
    expect(t.room.members.map((x) => [x.bot, x.name])).toEqual([[false, 'P0'], [false, 'P1'], [true, '[BOT] Dummy'], [true, '[BOT] Dummy']]);
    expect(t.room.members.slice(0, 2)).toEqual([a, b]); expect(new Set(t.room.members.map((x) => x.color)).size).toBe(4); expect(new Set(t.room.members.map((x) => x.id)).size).toBe(4);
    expect([...m.players.keys()]).toEqual(t.room.members.map((x) => x.id));
    const def = sceneDef('slice'); const ps = [...m.players.values()];
    def.players.forEach((sp, i) => expect(Math.hypot(ps[i].x - sp.x, ps[i].z - sp.z)).toBeLessThan(0.6));
    expect(ps.map((p) => p.scripted)).toEqual([undefined, undefined, true, true]);                     // the humans play themselves
    const init = t.got(1, 'start')[0];
    expect(init).toMatchObject({ you: b.id, scene: 'slice', ws: def.seed }); expect(init.map).toBeUndefined(); expect(init.players.length).toBe(4);
    expect(m.world).toBe(world()); expect(m.seed).toBe(def.seed);
  });

  it('a scene on the proving ground says so in MatchInit and plays there, bots without ALLOW_BOTS and all', () => {
    const t = cast('veh-course', 1); t.room.handle(t.members[0], { t: 'start' }); const m = t.room.match!; t.room.stop();
    expect(t.room.members.map((x) => x.bot)).toEqual([false, true, true, true]);
    expect(t.got(0, 'start')[0]).toMatchObject({ scene: 'veh-course', map: 'proving', tallestName: 'Win Tower' });
    expect(m.world.map.meta.name).toBe('Proving Ground'); expect(m.world).not.toBe(world());
    expect(t.got(0, 'lobby').at(-1)!.state).toMatchObject({ phase: 'match', scene: 'veh-course' }); expect(t.got(0, 'lobby').at(-1)!.state.players.length).toBe(4);
  });

  it('a human slot nobody fills gets a stand-in, and the lobby\'s own bots make room for the scene\'s', () => {
    const t = cast('flight-school', 1, {}, true); const [a] = t.members;                               // two human slots
    t.room.handle(a, { t: 'bot', add: true }); t.room.handle(a, { t: 'bot', add: true }); expect(t.room.members.length).toBe(3);
    t.room.handle(a, { t: 'start' }); const m = t.room.match!; t.room.stop();
    expect(t.room.members.map((x) => x.name)).toEqual(['P0', '[BOT] Stand-in']); expect([...m.players.values()].map((p) => p.scripted)).toEqual([undefined, true]);
  });

  it('humans go to the human slots wherever those are in the list', () => {
    const t = lobby(2, { allowScenes: true });
    const def = tiny([], 0, { players: [{ x: 0, z: 250, yaw: 0, bot: 1 }, { x: 5, z: 250, yaw: 0 }, { x: 10, z: 250, yaw: 0, bot: 2 }, { x: 15, z: 250, yaw: 0 }] });
    // none of today's six scenes has a bot slot before a human one, so this asks the casting itself
    expect((t.room as unknown as { castScene(d: SceneDef): boolean }).castScene(def)).toBe(true);
    expect(t.room.members.map((x) => x.name)).toEqual(['[BOT] Dummy', 'P0', '[BOT] Dummy', 'P1']); expect(t.room.members.map((x) => !!x.cast)).toEqual([true, false, true, false]);
  });

  it('more humans than the scene has human slots: refused, and the lobby is as it was', () => {
    const t = cast('flight-school', 3); const before = [...t.room.members];
    t.room.handle(t.members[0], { t: 'start' });
    expect(t.got(0, 'err').map((e) => e.code)).toEqual(['scene_full']); expect(t.got(1, 'err')).toEqual([]);
    expect(t.room.phase).toBe('lobby'); expect(t.room.match).toBeNull(); expect(t.room.members).toEqual(before);
  });

  it('back in the lobby the scene\'s bots are gone and the scene is still picked; starting again casts it afresh', () => {
    const t = cast('veh-course', 1); const [a] = t.members;
    t.room.handle(a, { t: 'start' }); const first = t.room.members.map((x) => x.id);
    t.room.handle(a, { t: 'lobby' }); expect(t.room.members).toEqual([a]); expect(t.room.state()).toMatchObject({ phase: 'lobby', scene: 'veh-course' });
    t.room.handle(a, { t: 'start' }); expect(t.room.members.length).toBe(4); expect(t.room.members[0]).toBe(a);
    t.room.phase = 'ended'; t.room.handle(a, { t: 'again' });                                           // "play again" after a scene that ended
    expect(t.room.phase).toBe('match'); expect(t.room.members.length).toBe(4); expect(t.room.match!.players.size).toBe(4);
    expect(new Set([...first, ...t.room.members.map((x) => x.id)]).size).toBe(1 + 3 + 3);              // never an id twice: a's, and three new bots each time (the middle cast too)
    t.room.stop();
  });

  it('live, the script drives the bots and leaves the human to play; every step and every failed expect is broadcast', () => {
    const t = cast('veh-course', 1); t.room.handle(t.members[0], { t: 'start' }); const m = t.room.match!; const def = sceneDef('veh-course');
    const [h, b1, b2, b3] = [...m.players.values()]; const z0 = [h, b1, b2, b3].map((p) => m.vehicles[p.vehicle].z);
    for (let i = 0; i < 200; i++) m.tick();
    t.room.stop();
    const z = [h, b1, b2, b3].map((p) => m.vehicles[p.vehicle].z);
    expect(z[0]).toBe(z0[0]); for (const i of [1, 2, 3]) expect(z[i]).toBeLessThan(z0[i] - 20);       // the human's taxi waits for the human; the three bots are well up their lanes
    const due = def.steps.map((s, i) => [s, i] as const).filter(([s]) => s.at < 200);
    const st = of(t.evs(0), 'scn').map((e) => e.st);
    expect(st).toEqual(due.map(([s, i]) => ('expect' in s && s.who === 0 ? -(i + 1) : i)));            // slot 0's own checkpoints fail: nobody drove
    expect(st.some((v) => v < 0)).toBe(true); expect(st.some((v) => v > 0)).toBe(true);
  });

  it('a scene needs no DEBUG_HOOKS for its own steps, and a client\'s `dbg` stays refused in it', () => {
    const t = cast('gfx-bench', 1); const [a] = t.members; t.room.handle(a, { t: 'start' }); const m = t.room.match!; const p = m.players.get(a.id)!;
    for (let i = 0; i < 245; i++) m.tick();                                                            // tick 240: the script's own grow + tp to the first pose
    expect(p.vehicle).toBe(-1); expect(Math.hypot(p.x - 47.8, p.z + 36.18)).toBeLessThan(0.3);
    const at = [p.x, p.z, p.h];
    t.room.handle(a, { t: 'dbg', c: 'tp', a: 0, b: 0 }); t.room.handle(a, { t: 'dbg', c: 'grow', a: 5 });
    t.room.stop(); expect([p.x, p.z, p.h]).toEqual(at);
  });
});

describe('Room: `dbg` needs DEBUG_HOOKS', () => {
  const started = (opts: RoomOpts) => { const t = lobby(2, opts, true); t.room.handle(t.members[0], { t: 'bot', add: true }); t.room.handle(t.members[0], { t: 'start' }); return { ...t, m: t.room.match! }; };
  const ALL = [['tp', 5, 5], ['grow', 4, 0], ['give', 0, 0], ['hp', 1, 0], ['seat', 1, 0], ['time', 2, 0], ['stat', 0, 0], ['bot', 0, 0], ['veh', 1, 0], ['money', 100, 0], ['item', 2, 0], ['wound', 1, 0]] as const;

  it('without it every command is dropped: nothing moves, grows, is given, answered or fast-forwarded', () => {
    const { room, m, members: [a], evs } = started({}); const p = m.players.get(a.id)!; const calls: string[] = [];
    for (const k of ['spawnVehicle', 'addMoney', 'spawnItem', 'wound'] as const) m.services[k] = ((): never => { calls.push(k); throw new Error(k); }) as never;
    const before = JSON.stringify(m.snapshotFor(a.id));
    for (const [c, x, y] of ALL) room.handle(a, { t: 'dbg', c, a: x, b: y });
    room.stop();
    expect(JSON.stringify(m.snapshotFor(a.id))).toBe(before); expect(m.tickN).toBe(0); expect(calls).toEqual([]);
    expect(p.vehicle).toBe(a.id); expect(evs(0)).toEqual([]); expect([...m.players.values()].some((q) => q.scripted)).toBe(false);
  });

  it('with it they are honoured: tp, time, stat (to the asker alone), bot', () => {
    const { room, m, members: [a, b], evs } = started({ debugHooks: true }); const p = m.players.get(a.id)!;
    room.handle(a, { t: 'dbg', c: 'tp', a: 5, b: 5 }); expect(p.vehicle).toBe(-1); expect(Math.hypot(p.x - 5, p.z - 5)).toBeLessThan(10);
    room.handle(a, { t: 'dbg', c: 'time', a: 2 }); expect(m.tickN).toBe(60);
    room.handle(b, { t: 'dbg', c: 'stat', a: 0 }); expect(of(evs(1), 'stat')).toEqual([{ k: 'stat', n: 'tick', v: 60 }]); expect(of(evs(0), 'stat')).toEqual([]);
    room.handle(a, { t: 'dbg', c: 'bot', a: 0, b: 0 }); expect([...m.players.values()].map((q) => !!q.scripted)).toEqual([false, false, true]);
    room.stop();
  });
});

describe('debug commands of the scenes and seats systems', () => {
  // pinned on the v1 core (every switch off): with move2 or chassis on, "who steps when" steps a slot past its held input
  const features = { ...CONFIG.features };
  beforeEach(() => { for (const k of Object.keys(CONFIG.features) as (keyof typeof CONFIG.features)[]) CONFIG.features[k] = false; });
  afterEach(() => { Object.assign(CONFIG.features, features); });
  it('stat: every id of the table answers its number, privately; an id that is not in it answers nothing', () => {
    const { m, ps: [a, b], events } = arena(2); const got: [number, ServerMsg][] = []; m.onPrivate = (id, msg) => got.push([id, msg]);
    m.debug(a.id, 'give', 0, 0); m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('rocket')); run(m, 0.5); m.fire(a.id, [0, 0.8, -0.6]); // one rocket in the air
    expect(m.projectiles.length).toBe(1);
    b.alive = false; b.respawnAt = Infinity; m.vehicles[1].gone = true; m.destroyedSet.add(3); m.destroyedSet.add(9);
    STATS.forEach((_, i) => m.debug(a.id, 'stat', i, 0)); m.debug(a.id, 'stat', STATS.length, 0); m.debug(a.id, 'stat', -1, 0);
    expect(got).toEqual([['tick', 15], ['players', 1], ['vehicles', 1], ['projectiles', 1], ['destroyed', 2], ['step', 0], ['failed', 0]].map(([n, v]) => [a.id, { t: 'ev', e: { k: 'stat', n, v } }]));
    expect(of(events, 'stat')).toEqual([]);
  });

  it('stat `step` and `failed` count the scene\'s script', () => {
    const got: number[] = []; const ask: SceneStep[] = [5, 6].map((a) => ({ at: 4, who: 0, c: 'stat', a }));
    const r = play(tiny([FAR, { at: 1, who: 0, expect: { x: 99, z: 99, r: 1 } }, { at: 2, who: 0, expect: { x: 99, z: 99, r: 1 } }, ...ask], 6));
    r.match.onPrivate = (_id, msg) => { if (msg.t === 'ev' && msg.e.k === 'stat') got.push(msg.e.v); };
    r.match.debug(0, 'stat', 5, 0); r.match.debug(0, 'stat', 6, 0);
    expect(got).toEqual([5, 2]); expect(r.failed.length).toBe(2);
  });

  it('time: fast-forwards whole ticks, at most scenes.warpMaxSeconds, never backwards, and stops when the match is over', () => {
    const { m, ps: [a] } = arena(2);
    m.debug(a.id, 'time', 1.5, 0); expect(m.tickN).toBe(45); expect(m.time).toBeCloseTo(1.5, 9);
    m.debug(a.id, 'time', -5, 0); m.debug(a.id, 'time', 0, 0); m.debug(a.id, 'time', NaN, 0); expect(m.tickN).toBe(45);
    m.debug(a.id, 'time', 1e9, 0); expect(m.tickN).toBe(45 + secToTicks(CONFIG.scenes.warpMaxSeconds)); expect(secToTicks(CONFIG.scenes.warpMaxSeconds)).toBe(5400);
    m.over = true; m.debug(a.id, 'time', 3, 0); expect(m.tickN).toBe(5445);
  });

  it('bot: 0 makes every bot stand idle (it keeps its look direction and does nothing), 1 gives them back to the bots system', () => {
    const m = new Match(world(), roster(3).map((r, i) => ({ ...r, bot: i > 0 })), { seed: 11 }); const [h, b1, b2] = [...m.players.values()];
    const state = () => [b1, b2].map((b) => [b.x, b.z, b.yaw, m.vehicles[b.id].x, m.vehicles[b.id].z, b.vehicle]);
    m.debug(h.id, 'bot', 0, 0); expect([h.scripted, b1.scripted, b2.scripted]).toEqual([undefined, true, true]);
    const still = state(); run(m, 6); expect(state()).toEqual(still);
    m.debug(h.id, 'bot', 0, 1); expect([b1.scripted, b2.scripted]).toEqual([false, false]);
    run(m, 6); expect(state()).not.toEqual(still);
  });

  it('veh, money, item and wound hand over to the service of the system that owns the thing, with the asker\'s place and facing', () => {
    const { m, ps: [a] } = arena(2); const S = m.services; const calls: unknown[][] = [];
    S.spawnVehicle = (...x) => { calls.push(['veh', ...x]); return -1; }; S.addMoney = (p, n) => { calls.push(['money', p.id, n]); return n; };
    S.spawnItem = (it) => { calls.push(['item', it]); return -1; }; S.wound = (p, sev, by) => { calls.push(['wound', p.id, sev, by]); };
    a.yaw = 0.7; const D = CONFIG.deploy.distance;
    m.debug(a.id, 'veh', VEHICLE_KINDS.indexOf('heli'), 0); m.debug(a.id, 'veh', VEHICLE_KINDS.indexOf('moto'), 0); m.debug(a.id, 'money', 250, 0);
    m.debug(a.id, 'item', ITEM_KINDS.indexOf('pack'), 2, 3); m.debug(a.id, 'item', ITEM_KINDS.indexOf('can'), 0, 0); m.debug(a.id, 'wound', 2, 0);
    expect(calls).toEqual([
      ['veh', 3, a.x + fwdX(0.7) * D.heli, 0, a.z + fwdZ(0.7) * D.heli, 0.7], ['veh', 2, a.x + fwdX(0.7) * D.moto, 0, a.z + fwdZ(0.7) * D.moto, 0.7], ['money', a.id, 250],
      ['item', { k: 5, s: 2, x: a.x, y: 0, z: a.z, yw: 0.7, n: 3 }], ['item', { k: 2, s: 0, x: a.x, y: 0, z: a.z, yw: 0.7 }], ['wound', a.id, 2, null],
    ]);
    expect(Math.hypot(fwdX(0.7) * D.heli, fwdZ(0.7) * D.heli)).toBeCloseTo(9, 9);
  });

  it('a command nobody answers yet does nothing and breaks nothing; a system that arrives later can take it', () => {
    const got: string[] = [];
    const { m, ps: [a] } = arena(2, { systems: [recorder('loot', [], { onDebug: (_m, _p, cmd) => { if (cmd !== 'crate') return false; got.push(cmd); return true; } })] });
    const before = JSON.stringify(m.snapshotFor(a.id));
    for (const c of ['fx', 'kd', 'crate', 'amb', 'nonsense', '']) m.debug(a.id, c, 1, 2, 3);
    expect(JSON.stringify(m.snapshotFor(a.id))).toBe(before); expect(got).toEqual(['crate']);
  });

  it('seat: sits in the driver\'s seat of an empty taxi however far away, leaving the one it was in; never in a taken, gone or unknown one', () => {
    const { m, ps: [a, b] } = arena(3); const [t0, t1, t2] = m.vehicles;
    m.debug(a.id, 'seat', 2, 0); expect([a.vehicle, t2.driver, a.x, a.z]).toEqual([2, a.id, t2.x, t2.z]);
    m.debug(a.id, 'seat', 1, 0); expect([a.vehicle, t1.driver, t2.driver]).toEqual([1, a.id, -1]);           // moved over: the old seat is free
    m.debug(b.id, 'seat', 1, 0); expect([b.vehicle, t1.driver]).toEqual([-1, a.id]);                         // taken
    m.debug(b.id, 'seat', 0, 1); expect(b.vehicle).toBe(-1);                                                 // a taxi has one seat
    t0.gone = true; m.debug(b.id, 'seat', 0, 0); m.debug(b.id, 'seat', 7, 0); m.debug(b.id, 'seat', -1, 0); m.debug(b.id, 'seat', 0.5, 0);
    expect(b.vehicle).toBe(-1); expect(t0.driver).toBe(-1);
    const snap = m.snapshot(); expect(snap.p.find((s) => s.i === a.id)!.vh).toBe(1); expect(snap.v.find((v) => v.i === 1)!.dr).toBe(a.id);
  });
});

describe('tools/scenes/run.ts', () => {
  const root = path.resolve(__dirname, '../..');
  const cli = (...args: string[]) => spawnSync(path.join(root, 'node_modules/.bin/tsx'), ['tools/scenes/run.ts', ...args], { cwd: root, encoding: 'utf8', timeout: 110_000 });

  it('prints every expect and exits 0 when all held, 1 when one did not, 2 for a scene it does not know', () => {
    const good = cli('air-vs-giant');
    expect(good.status).toBe(0); expect(good.stdout.match(/^ {2}PASS /gm)?.length).toBe(3); expect(good.stdout).toContain('ok: 3/3 expects held');
    const dir = mkdtempSync(path.join(tmpdir(), 'dr-scene-')); const file = path.join(dir, 'bent.json');
    const def = sceneDef('air-vs-giant'); def.steps.push({ at: 59, who: 2, expect: { x: 0, z: -200, r: 1 } }); writeFileSync(file, JSON.stringify(def));
    const bad = cli(file); rmSync(dir, { recursive: true });
    expect(bad.status).toBe(1); expect(bad.stdout.match(/^ {2}PASS /gm)?.length).toBe(3);
    expect(bad.stdout).toMatch(/^ {2}FAIL {2}step 3 {2}tick 59 {2}slot 2: .*\[70\.00 m from the mark\]$/m); expect(bad.stdout).toContain('FAILED: 3/4 expects held');
    const unknown = cli('nope'); expect(unknown.status).toBe(2); expect(unknown.stderr).toContain('unknown scene: nope'); expect(unknown.stdout).toBe('');
  }, 120_000);
});
