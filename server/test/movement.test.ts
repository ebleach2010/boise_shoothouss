import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import {
  CONFIG, World, B, F, CAUSE, MODE, buildProvingGround, KNOCK_CAUSES, DENY, DT, type MapData, type MapBuilding, type InputCmd, type GameEvent, type ServerMsg,
  emptyInput, makeMoveState, packMove, stepPlayer2, newMoveOut, playerRadius, playerSpeed, inertiaScale, hitboxHeight,
} from '@dr/shared';
import { Match, type Player } from '../src/gameplay/match';
import { movement } from '../src/gameplay/systems/movement';
import { knockdown } from '../src/gameplay/systems/knockdown';
import { vehicles } from '../src/gameplay/systems/vehicles';
import { LobbyManager } from '../src/rooms/room';
import { BUILTIN_IDS } from '../src/gameplay/systems';
import { world, roster, setSize, sock, run, openSpot } from './helpers';

/**
 * Build 2, server half: movement v2 in a real Match (core runs stepPlayer2, the movement system applies what it
 * reports). Every rule at the four contract sizes on a world scaled to the character (as shared/test/move2.test.ts),
 * plus the switch-off guarantee, the wire fields and bots. CONFIG.features.move2 is switched on inside each test and
 * restored after it.
 */
const features = { ...CONFIG.features };
afterEach(() => { Object.assign(CONFIG.features, features); });

const HEIGHTS = [0.1524, 2.4, 39, 392];
const M = CONFIG.move;
const rect = (x0: number, z0: number, x1: number, z1: number): number[] => [x0, z0, x1, z0, x1, z1, x0, z1];
const unit = (h: number) => Math.max(playerSpeed(h), 4 * playerRadius(h));
const mapOf = (buildings: MapBuilding[], n: number): MapData => ({
  meta: { name: 't', radius: 100000, source: '', license: '', seed: 1, tallest: { i: 0, h: 10, n: 't' }, center: { lon: 0, lat: 0, label: '' } },
  buildings, roads: [], areas: [], waterways: [], cars: [], trees: [], spawns: Array.from({ length: n }, (_, i) => [5000 + 100 * i, 5000, 0]),
});
/** One block north of the line z = 0 (its south face IS z = 0), of the given height; none when top = 0. */
const wallMap = (h: number, top: number, n: number) => mapOf(top > 0 ? [{ h: top, c: 'office', p: rect(-20 * unit(h), -4 * unit(h), 20 * unit(h), 0) }] : [], n);
const TALL = (h: number) => 10 * h, LOW = (h: number) => 0.2 * h;

/** A match of n players of height h on that world, everyone on foot, spread far apart east of the wall, protection off, taxis gone. */
function setup(h: number, top = 0, n = 2, systems = true) {
  const w = new World(wallMap(h, top, n));
  const m = new Match(w, roster(n), { seed: 7, systems: systems ? [movement(), knockdown()] : [] });
  const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  const priv: { id: number; msg: ServerMsg }[] = []; m.onPrivate = (id, msg) => priv.push({ id, msg });
  const ps = [...m.players.values()];
  ps.forEach((p, i) => { m.services.unseat(p); setSize(p, h); p.x = 100 * unit(h) * (i + 1); p.z = 10 * unit(h); p.yaw = 0; p.protectedUntil = 0; });
  for (const v of m.vehicles) v.gone = true;
  let seq = 0;
  /** One tick with this command queued for p (the others are stepped by "who steps when"). */
  const go = (p: Player, inp: Partial<InputCmd> = {}) => { m.queueInput(p.id, { ...emptyInput(++seq), yaw: p.yaw, ...inp }); m.tick(); };
  return { m, w, ps, events, priv, go };
}
const each = (name: string, fn: (h: number) => void) => { for (const h of HEIGHTS) it(`${name} [h = ${h}]`, () => fn(h)); };
const dmgOf = (ev: GameEvent[], id: number) => ev.filter((e): e is Extract<GameEvent, { k: 'dmg' }> => e.k === 'dmg' && e.i === id);
const kdOf = (ev: GameEvent[], id: number) => ev.filter((e): e is Extract<GameEvent, { k: 'kd' }> => e.k === 'kd' && e.i === id);

describe('switch off: nothing of Build 2 runs', () => {
  beforeEach(() => { CONFIG.features.move2 = false; CONFIG.features.chassis = false; }); // the switch-off guarantee (the shipped tree has them on; afterEach restores)
  it('a bot match with the movement and knockdown systems registered is byte-identical to one without them', () => {
    const play = (systems: boolean) => {
      const lps = roster(4).map((l) => ({ ...l, bot: true }));
      const m = new Match(world(), lps, { seed: 11, ...(systems ? { systems: [movement(), knockdown()] } : { builtin: BUILTIN_IDS.filter((id) => id !== 'movement' && id !== 'knockdown') }) });
      const out: string[] = []; m.onEvent = (e) => out.push(JSON.stringify(e));
      for (let t = 0; t < 600; t++) { m.tick(); if (t % 10 === 0) out.push(JSON.stringify(m.snapshot())); }
      return out;
    };
    const a = play(false), b = play(true);
    expect(b.length).toBe(a.length); expect(b).toEqual(a);
  });
  it('core steps v1 (stepPlayer) and never calls postMove; knock is refused; `dbg kd` is not handled', () => {
    const calls: string[] = [];
    const spy = movement(); spy.postMove = () => { calls.push('postMove'); };
    const w = new World(wallMap(2.4, 0, 2)); const m = new Match(w, roster(2), { seed: 7, systems: [spy, knockdown()] });
    const a = [...m.players.values()][0]; m.services.unseat(a); setSize(a, 2.4); for (const v of m.vehicles) v.gone = true;
    const go = (p: Player, inp: Partial<InputCmd>) => { m.queueInput(p.id, { ...emptyInput(1), ...inp }); m.tick(); };
    const before = { ...a };
    go(a, { my: 1, sprint: true, roll: true });
    expect(a.stam).toBe(1); expect(a.mode).toBe(MODE.normal); expect(a.vx).toBe(before.vx); expect(a.ph).toBe(0); // stepPlayer2 would have advanced ph
    expect(m.services.knock(a, 5, 0, 30, 0, -1)).toBe(false); expect(a.mode).toBe(MODE.normal);
    m.debug(a.id, 'kd', 5, 0); expect(a.mode).toBe(MODE.normal);
    expect(calls).toEqual([]);
  });
});

describe('switch on: core runs stepPlayer2, the server state is exactly the shared step', () => {
  each('one command per tick gives the same state, bit for bit, as stepping the shared function alone (what the owner predicts)', (h) => {
    CONFIG.features.move2 = true;
    const { m, w, ps: [a], go } = setup(h);
    const twin = makeMoveState(h); twin.x = a.x; twin.z = a.z;
    const script: Partial<InputCmd>[] = [];
    for (let t = 0; t < 90; t++) script.push({ my: 1, sprint: t < 60, roll: t === 40, mx: t > 70 ? 0.5 : 0, yaw: t * 0.01 });
    for (const inp of script) {
      go(a, inp);
      // the server resets spd and the non-latched mods each tick (compose rule); nothing else touches them here
      twin.spd = 1; twin.mods &= 1;
      stepPlayer2(twin, { ...emptyInput(), ...inp }, DT, w, new Set());
    }
    expect(packMove(a)).toEqual(packMove(twin));
    expect(m.snapshotFor(a.id).me!.mv).toEqual(packMove(twin));
  });
});

describe('sprint, stamina, roll, dive on the server', () => {
  each('sprint: 1.45 x the run, stamina drains, F.sprint is set while sprinting and absent when walking', (h) => {
    CONFIG.features.move2 = true;
    const { m, ps: [a, b], go } = setup(h);
    const n = Math.ceil((M.sprintMult * M.accelTime * inertiaScale(h)) / DT) + 10;
    const ax = a.z, bx = b.z;
    for (let t = 0; t < n; t++) { go(a, { my: 1, sprint: true }); m.queueInput(b.id, { ...emptyInput(t + 1), my: 1 }); }
    for (let t = 0; t < 30; t++) { go(a, { my: 1, sprint: true }); m.queueInput(b.id, { ...emptyInput(n + t + 1), my: 1 }); }
    expect(ax - a.z).toBeGreaterThan(bx - b.z);
    expect(Math.hypot(a.vx, a.vz) / Math.hypot(b.vx, b.vz)).toBeCloseTo(Math.min(CONFIG.player.maxSpeed / playerSpeed(h), M.sprintMult), 6);
    expect(Math.hypot(a.vx, a.vz)).toBeCloseTo(Math.min(CONFIG.player.maxSpeed, playerSpeed(h) * M.sprintMult), 6);
    expect(a.stam).toBeLessThan(1); expect(b.stam).toBe(1);
    const s = m.snapshot().p; const sa = s.find((p) => p.i === a.id)!, sb = s.find((p) => p.i === b.id)!;
    expect(sa.f & F.sprint).toBe(F.sprint); expect(sb.f & F.sprint).toBe(0);
    expect(sa.m).toBeUndefined(); expect(sa.mt).toBeUndefined(); expect('m' in sb).toBe(false);
  });
  each('roll: PSnap.m / mt show it, it lasts roll.ticks states, the hitbox is half height, and it costs stamina', (h) => {
    CONFIG.features.move2 = true;
    const { m, ps: [a], go } = setup(h);
    go(a, { my: 1, roll: true });
    expect(a.mode).toBe(MODE.roll); expect(a.stam).toBeCloseTo(1 - M.roll.cost, 12);
    let s = m.snapshot().p.find((p) => p.i === a.id)!; expect(s.m).toBe(MODE.roll); expect(s.mt).toBe(M.roll.ticks);
    expect(hitboxHeight(a)).toBe(h * M.roll.hitboxFrac);
    let n = 1; while (a.mode === MODE.roll && n < 100) { go(a, { my: 1 }); n++; }
    expect(n - 1).toBe(M.roll.ticks); s = m.snapshot().p.find((p) => p.i === a.id)!; expect(s.m).toBeUndefined();
  });
  each('dive: a roll pressed after move.dive.minSprintTicks of sprint is a dive', (h) => {
    CONFIG.features.move2 = true;
    const { m, ps: [a], go } = setup(h);
    for (let t = 0; t < M.dive.minSprintTicks + 2; t++) go(a, { my: 1, sprint: true });
    go(a, { my: 1, sprint: true, roll: true });
    expect(a.mode).toBe(MODE.dive); expect(m.snapshot().p.find((p) => p.i === a.id)!.m).toBe(MODE.dive);
  });
  it('the input bits reach the step: Room turns B.sprint and B.roll into InputCmd.sprint / roll', () => {
    const room = new LobbyManager(world(), true, {}).create(); const s = [sock(), sock()];
    const mem = s.map((x, i) => room.add(x.ws, 'P' + i) as Exclude<ReturnType<typeof room.add>, string>);
    room.handle(mem[0], { t: 'start' });
    const p = room.match!.players.get(mem[0].id)!;
    room.handle(mem[0], { t: 'in', s: 1, mx: 0, my: 1, yw: 0, pt: 0, b: B.sprint | B.roll, th: 0, st: 0 });
    room.handle(mem[0], { t: 'in', s: 2, mx: 0, my: 1, yw: 0, pt: 0, b: B.sneak, th: 0, st: 0 });
    expect(p.queue.map((q) => [q.sprint, q.roll, q.sneak])).toEqual([[true, true, false], [false, false, true]]);
    room.stop();
  });
});

describe('trips and slams: the server applies what the step reports', () => {
  each('sprinting into a low obstacle trips: down, `kd` (trip), move.trip.damageFrac of max health through damageExact (CAUSE.slam)', (h) => {
    CONFIG.features.move2 = true;
    const { ps: [a], events, go } = setup(h, LOW(h));
    a.x = 0; a.z = playerRadius(h) + 4 * playerSpeed(h);
    for (let t = 0; t < 400 && a.mode === MODE.normal; t++) go(a, { my: 1, sprint: true });
    expect(a.mode).toBe(MODE.down);
    const kd = kdOf(events, a.id); expect(kd.length).toBe(1); expect(kd[0]).toMatchObject({ by: -1, c: KNOCK_CAUSES.indexOf('trip') });
    expect(kd[0].t).toBeGreaterThanOrEqual(M.trip.downTicks);
    expect(kd[0].v).toEqual([Math.round(a.vx * 100) / 100, 0, Math.round(a.vz * 100) / 100]);              // rounded to 0.01 on the wire
    for (const c of kd[0].v!) expect(Math.round(c * 100) / 100).toBe(c);
    const d = dmgOf(events, a.id); expect(d.length).toBe(1); expect(d[0].w).toBe(CAUSE.slam);
    expect(a.hp).toBeCloseTo(a.maxHp * (1 - M.trip.damageFrac), 9); expect(a.alive).toBe(true);
  });
  each('a dive square into a wall knocks out (or stuns): `kd` (slam) and move.dive.slamDamageFrac of max health', (h) => {
    CONFIG.features.move2 = true;
    const { ps: [a], events, go } = setup(h, TALL(h));
    for (let t = 0; t < Math.max(30, Math.ceil((1.45 * M.accelTime * inertiaScale(h)) / DT) + 5); t++) go(a, { my: 1, sprint: true }); // run-up far east of the wall
    a.x = 0; a.z = playerRadius(h) + 0.2 * playerSpeed(h);
    go(a, { my: 1, sprint: true, roll: true }); expect(a.mode).toBe(MODE.dive);
    for (let t = 0; t < 40 && a.mode === MODE.dive; t++) go(a, { my: 1 });
    expect([MODE.ko, MODE.stun]).toContain(a.mode);
    const kd = kdOf(events, a.id); expect(kd.length).toBe(1); expect(kd[0].c).toBe(KNOCK_CAUSES.indexOf('slam'));
    expect(kd[0].v).toEqual([Math.round(a.vx * 100) / 100, 0, Math.round(a.vz * 100) / 100]);
    for (const c of kd[0].v!) expect(Math.round(c * 100) / 100).toBe(c);
    const d = dmgOf(events, a.id); expect(d.length).toBe(1); expect(d[0].w).toBe(CAUSE.slam);
    expect(a.hp).toBeCloseTo(a.maxHp * (1 - M.dive.slamDamageFrac), 9);
  });
  it('walking slowly up to the low obstacle is not a trip (no event, no damage)', () => {
    CONFIG.features.move2 = true;
    const h = 2.4; const { ps: [a], events, go } = setup(h, LOW(h));
    a.x = 0; a.z = playerRadius(h) + 2;
    for (let t = 0; t < 120; t++) go(a, { my: 1, sneak: true });
    expect(a.mode).toBe(MODE.normal); expect(kdOf(events, a.id)).toEqual([]); expect(dmgOf(events, a.id)).toEqual([]);
  });
});

describe('down is not invulnerable: hits use the lower hitbox', () => {
  each('a ray at 0.8 h hits a standing target, misses it lying down, a ray at 0.15 h still hits it; a rewound ray sees the stance it had then', (h) => {
    CONFIG.features.move2 = true;
    const { m, ps: [a, b], go } = setup(h);
    b.x = a.x + 8 * playerRadius(h); b.z = a.z;
    const ray = (y: number, rewind = 0) => { const SH = { t: 0, x: 0, y: 0, z: 0, player: null as Player | null, vehicle: -1 }; m.hitscan(a, a.x, y, a.z, 1, 0, 0, 2 * (b.x - a.x), rewind, SH); return SH.player === b; };
    for (let t = 0; t < 10; t++) go(a);
    expect(ray(0.8 * h)).toBe(true);
    expect(m.services.knock(b, 0, 0, 60, KNOCK_CAUSES.indexOf('debug'), -1)).toBe(true);
    expect(ray(0.8 * h)).toBe(false); expect(ray(0.15 * h)).toBe(true);
    for (let t = 0; t < 6; t++) go(a);
    expect(ray(0.8 * h, 0.25)).toBe(true);    // 0.25 s ago it was still standing: the history entry carries the stance
    expect(ray(0.8 * h, 0.05)).toBe(false);
  });
  each('a weapon hit on a downed character does full damage (same as standing)', (h) => {
    CONFIG.features.move2 = true;
    const { m, ps: [a, b] } = setup(h);
    const hit = () => { const hp = b.hp; m.damage(b, a, 10, 0, 1, 1); const d = hp - b.hp; b.hp = b.maxHp; return d; };
    const standing = hit();
    m.services.knock(b, 0, 0, 60, KNOCK_CAUSES.indexOf('debug'), -1); expect(b.mode).toBe(MODE.down);
    expect(hit()).toBe(standing); expect(standing).toBeGreaterThan(0);
  });
  each('no firing while down, stunned, knocked out or getting up; firing again once standing', (h) => {
    CONFIG.features.move2 = true;
    const { m, ps: [a, b], events, go } = setup(h);
    b.x = a.x + 8 * playerRadius(h);
    const shots = () => events.filter((e) => e.k === 'shot' && e.i === a.id).length;
    m.services.knock(a, 0, 0, 30, KNOCK_CAUSES.indexOf('debug'), -1);
    let fired = 0;
    for (let t = 0; t < 200; t++) {
      const before = shots(); a.nextFireAt = 0; a.ammo.pistol.mag = 8; m.fire(a.id, [1, 0, 0]);
      if (shots() > before) { fired++; expect(a.mode).toBe(MODE.normal); break; }
      expect([MODE.down, MODE.getup]).toContain(a.mode);
      go(a);
    }
    expect(fired).toBe(1);
  });
});

describe('modes and the rest of the life', () => {
  it('`enter` is refused (deny busy) while down; once standing the same action boards the taxi', () => {
    CONFIG.features.move2 = true;
    const h = 1.2192; const { m, ps: [a], priv, go } = setup(h);
    const v = m.vehicles[0]; v.gone = false; v.x = a.x + 2; v.z = a.z; v.speed = 0; v.driver = -1;
    m.services.knock(a, 0, 0, 30, KNOCK_CAUSES.indexOf('debug'), -1);
    m.action(a.id, 'enter'); expect(a.vehicle).toBe(-1);
    expect(priv.map((x) => x.msg)).toContainEqual({ t: 'ev', e: { k: 'deny', a: 'enter', r: DENY.indexOf('busy') } });
    for (let t = 0; t < 300 && a.mode !== MODE.normal; t++) go(a);
    m.action(a.id, 'enter'); expect(a.vehicle).toBe(v.id);
  });
  each('chassis on: `act seat` (pick a vehicle and a seat) is boarding too: refused (deny busy) while down, boards once standing', (h) => {
    CONFIG.features.move2 = true; CONFIG.features.chassis = true;
    const m = new Match(new World(buildProvingGround()), roster(2), { seed: 3, systems: [movement(), knockdown(), vehicles()] });
    const priv: ServerMsg[] = []; m.onPrivate = (id, msg) => { if (id === 0) priv.push(msg); };
    const [a, b] = [...m.players.values()];
    m.services.unseat(a); m.services.unseat(b); setSize(b, h);
    const v = m.vehicles[0]; v.x = 0; v.z = -200; v.yaw = 0; v.speed = 0;
    for (let i = 0; i < 3; i++) m.tick();
    m.debug(a.id, 'tp', 1.6, -200); setSize(a, h); a.protectedUntil = 0;
    for (let i = 0; i < 3; i++) m.tick();
    expect(m.services.knock(a, 0, 0, 60, KNOCK_CAUSES.indexOf('debug'), -1)).toBe(true); expect(a.mode).toBe(MODE.down);
    m.action(a.id, 'seat', v.id, 0); expect(a.vehicle).toBe(-1);
    m.action(a.id, 'seat', v.id, -1); expect(a.vehicle).toBe(-1);
    m.tick(); expect(a.vehicle).toBe(-1); expect(a.mode).not.toBe(MODE.normal);           // still on the ground, still unable to fire
    expect(priv.filter((x) => x.t === 'ev' && x.e.k === 'deny' && x.e.a === 'seat' && x.e.r === DENY.indexOf('busy')).length).toBe(2);
    for (let t = 0; t < 400 && a.mode !== MODE.normal; t++) m.tick();
    expect(a.mode).toBe(MODE.normal);
    priv.length = 0; m.action(a.id, 'seat', v.id, -1);
    // standing, the veto is out of the way: a 6-inch character boards; the taller ones get the vehicle's own answer (too big), not `busy`
    if (h === 0.1524) expect(a.vehicle).toBe(v.id);
    else expect(priv.some((x) => x.t === 'ev' && x.e.k === 'deny' && x.e.r === DENY.indexOf('busy'))).toBe(false);
  });
  each('PSnap.mt is capped at 255 (one byte); the server keeps counting the real ticks', (h) => {
    CONFIG.features.move2 = true;
    const { m, ps: [a] } = setup(h);
    a.mode = MODE.ko; a.mt = 1000;
    expect(m.snapshot().p.find((p) => p.i === a.id)).toMatchObject({ m: MODE.ko, mt: 255 });
    a.mt = 255; expect(m.snapshot().p.find((p) => p.i === a.id)!.mt).toBe(255);
    a.mt = 254; expect(m.snapshot().p.find((p) => p.i === a.id)!.mt).toBe(254);
  });
  it('postMove does nothing for a corpse: a step that reports a trip or a slam for a dead character sends no `kd` and does no damage', () => {
    CONFIG.features.move2 = true;
    const sys = movement();
    const { m, ps: [a], events } = setup(2.4);
    // the hook is called directly: core steps no dead character today, but another system's onInput may kill one before its step
    a.alive = false; const hp = a.hp;
    const out = newMoveOut(); out.trip = true; sys.postMove!(m, a, emptyInput(1), out);
    const out2 = newMoveOut(); out2.started = MODE.ko; sys.postMove!(m, a, emptyInput(2), out2);
    expect(kdOf(events, a.id)).toEqual([]); expect(dmgOf(events, a.id)).toEqual([]); expect(a.hp).toBe(hp);
    a.alive = true; sys.postMove!(m, a, emptyInput(3), out);                                          // the same report for the living does both
    expect(kdOf(events, a.id).length).toBe(1); expect(dmgOf(events, a.id).length).toBe(1);
  });
  it('a rider keeps no walking velocity: out of the car it starts from rest', () => {
    CONFIG.features.move2 = true;
    const h = 1.2192; const { m, ps: [a], go } = setup(h);
    const v = m.vehicles[0]; v.gone = false; v.x = a.x + 2; v.z = a.z; v.speed = 0; v.driver = -1;
    for (let t = 0; t < 20; t++) go(a, { my: 1, sprint: true });
    expect(Math.hypot(a.vx, a.vz)).toBeGreaterThan(0);
    v.x = a.x + 1; v.z = a.z; m.action(a.id, 'enter'); expect(a.vehicle).toBe(v.id);
    go(a); expect([a.vx, a.vz, a.sprintT]).toEqual([0, 0, 0]);
    m.action(a.id, 'exit'); expect(a.vehicle).toBe(-1); expect([a.vx, a.vz]).toEqual([0, 0]);
  });
  it('a new life starts standing, at rest, with full stamina and no knock history', () => {
    CONFIG.features.move2 = true;
    const { m, ps: [a], go } = setup(2.4);
    for (let t = 0; t < 30; t++) go(a, { my: 1, sprint: true });
    m.services.knock(a, 10, 0, 60, KNOCK_CAUSES.indexOf('debug'), -1); go(a); go(a); // neutral commands: the synthetic steps after the respawn repeat the last one received
    expect(a.mode).toBe(MODE.down); expect(a.stam).toBeLessThan(1);
    m.damageExact(a, null, 1e6, CAUSE.env); expect(a.alive).toBe(false);
    run(m, CONFIG.respawn.delay + 0.1); expect(a.alive).toBe(true);
    expect([a.mode, a.mt, a.stam, a.sprintT, a.braceT, a.downT]).toEqual([MODE.normal, 0, 1, 0, 0, 0]);
  });
  it('MeSnap.cv carries the exact cover state while in cover (PSnap.cv is rounded), and nothing when out of it', () => {
    CONFIG.features.move2 = true;
    const h = 2.4; const { m, ps: [a], go } = setup(h, TALL(h));
    a.x = 0.123456; a.z = playerRadius(h) + 0.3;
    go(a, { cover: true }); go(a, { cover: true, mx: 0.37 });
    expect(a.cover).not.toBeNull();
    const s = m.snapshotFor(a.id);
    expect(s.me!.cv).toEqual([a.cover!.b, a.cover!.e, a.cover!.s]);
    expect(s.p.find((p) => p.i === a.id)!.cv![2]).toBe(Math.round(a.cover!.s * 1000) / 1000);
    go(a, { cover: false }); expect(a.cover).toBeNull(); expect(m.snapshotFor(a.id).me!.cv).toBeUndefined();
  });
});

describe('bots keep working with move2 on', () => {
  it('four bots on Boise, 6 m apart, for 60 s: they move, shoot, hurt and kill each other as they do with the switch off; every state stays finite', () => {
    const play = (on: boolean) => {
      CONFIG.features.move2 = on;
      const lps = roster(4).map((l) => ({ ...l, bot: true }));
      const m = new Match(world(), lps, { seed: 5, systems: [movement(), knockdown()] });
      const c: Record<string, number> = {}; m.onEvent = (e) => { c[e.k] = (c[e.k] ?? 0) + 1; };
      const ps = [...m.players.values()]; const sp = openSpot(world());
      ps.forEach((p, i) => { m.services.unseat(p); p.x = sp.x + (i % 2) * 6; p.z = sp.z + (i >> 1) * 6; });
      const start = ps.map((p) => [p.x, p.z]); const moved = [0, 0, 0, 0];
      for (let t = 0; t < 1800; t++) {
        m.tick();
        ps.forEach((p, i) => {
          if (!(Number.isFinite(p.x) && Number.isFinite(p.z) && Number.isFinite(p.vx) && Number.isFinite(p.vz))) throw new Error('not finite');
          if (!(Object.values(MODE) as number[]).includes(p.mode)) throw new Error('bad mode');
          moved[i] = Math.max(moved[i], Math.hypot(p.x - start[i][0], p.z - start[i][1]));
        });
      }
      return { c, moved, ph: ps.map((p) => p.ph) };
    };
    const off = play(false), on = play(true);
    for (const d of on.moved) expect(d).toBeGreaterThan(3);
    expect(on.c.shot).toBeGreaterThan(10); expect(on.c.dmg).toBeGreaterThan(0); expect(on.c.kill).toBeGreaterThan(0);
    expect(on.c.shot).toBeGreaterThanOrEqual(off.c.shot / 2);
    expect(on.ph.some((x) => x !== 0)).toBe(true); expect(off.ph.every((x) => x === 0)).toBe(true); // the v2 step ran only with the switch on
  });
});
