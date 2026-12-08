/**
 * Migration step S1: Match is the MatchHost of system.ts. These tests own the proof that every hook is called at its
 * documented point and in SYSTEMS order, that "first true" hooks stop at their owner, that the two damage paths do
 * what they promise, and that core's v1 services answer for v1 taxis. The instrument is helpers.recorder (a system
 * that logs every hook); no build's real system is involved. Byte identity with v1 is golden.test.ts's job.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { CONFIG, CAUSE, MM, WEAPON_ORDER, WEAPONS, emptyInput, rayBox, mulberry32, streamSeed, heightForKills, type GameEvent, type InputCmd, type ServerMsg } from '@dr/shared';
import { Match, type Vehicle } from '../src/gameplay/match';
import { rayObb } from '../src/gameplay/combat';
import { vehBox } from '../src/gameplay/taxi';
import type { DamageCtx, HitCyl, KillCtx, MatchSystem, ShotHit, VehicleBody } from '../src/gameplay/system';
import { arena, world, roster, aim, run, recorder, setSize, priv, HOOKS } from './helpers';

const both = (h: string, ...ids: string[]) => ids.map((id) => `${id}.${h}`);
const newShot = (): ShotHit => ({ t: 0, x: 0, y: 0, z: 0, player: null, vehicle: -1 });
const newBody = (): VehicleBody => ({ id: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0, vx: 0, vy: 0, vz: 0, mass: 0 });
const features = { ...CONFIG.features };
afterEach(() => { Object.assign(CONFIG.features, features); });
beforeEach(() => { for (const k of Object.keys(CONFIG.features) as (keyof typeof CONFIG.features)[]) CONFIG.features[k] = false; }); // the hook points are pinned on the v1 core: every switch off unless a test turns one on

describe('Match.tick calls the hooks at their documented points', () => {
  it('preTick, then each player in roster order (playerPre, per command onInput and move, playerPost), then tick and postTick: all in SYSTEMS order', () => {
    const log: string[] = [];
    const { m, ps: [a] } = arena(2, { systems: [recorder('light', log), recorder('movement', log)] }); // registered backwards: the order must come from SYSTEMS
    log.length = 0;
    m.queueInput(a.id, { ...emptyInput(1), my: 1 }); m.tick();
    const ids = ['movement', 'light'];
    expect(log).toEqual([
      ...both('preTick', ...ids),
      ...both('playerPre', ...ids), ...both('onInput', ...ids), ...both('move', ...ids), ...both('playerPost', ...ids), // player 0: one command, stepped by core's v1 movement (so no postMove)
      ...both('playerPre', ...ids), ...both('playerPost', ...ids),                                                     // player 1: nothing queued, and v1 does not step without a command
      ...both('tick', ...ids), ...both('postTick', ...ids),
    ]);
  });

  it('each hook sees the state its place in the tick promises', () => {
    const seen: Record<string, unknown> = {}; let z0 = 0;
    const probe: Partial<MatchSystem> = {
      preTick: (m) => { seen.preTick = [m.tickN, m.time > 0]; },
      playerPre: (_m, p) => { if (p.id === 0) seen.playerPre = [p.credit, p.queue.length, p.z === z0]; },
      onInput: (_m, p, inp) => { seen.onInput = [inp.seq, p.lastSeq, p.z === z0]; },
      move: (_m, p) => { seen.move = [p.z === z0]; return false; },
      playerPost: (_m, p) => { if (p.id === 0) seen.playerPost = [p.lastSeq, p.z !== z0, p.hist.length]; },
      tick: (m) => { seen.tick = [...m.players.values()].map((p) => p.hist.length); },
      postTick: () => { seen.postTick = 'tick' in seen; },
    };
    const { m, ps: [a] } = arena(2, { systems: [recorder('movement', [], probe)] }); z0 = a.z; // yaw 0 faces -z
    m.queueInput(a.id, { ...emptyInput(1), my: 1 }); m.tick();
    expect(seen).toEqual({
      preTick: [1, true],            // time and the tick counter have advanced, nothing has been consumed
      playerPre: [3, 1, true],       // the tick's credit is in, the command is still queued
      onInput: [1, 0, true],         // the command is about to run: not acknowledged, not moved
      move: [true],                  // nobody took it: core stepped the character afterwards
      playerPost: [1, true, 0],      // after the commands, before the lag-compensation entry of this tick
      tick: [1, 1],                  // whole-roster phase: every player's turn is over
      postTick: true,
    });
    expect(a.hist.length).toBe(1);
  });

  it('a bot has already thought when playerPre runs; a disconnected human gets its neutral command after it', () => {
    const queued: Record<number, number> = {}; const inputs: Record<number, InputCmd> = {};
    const sys = recorder('channel', [], { playerPre: (_m, p) => { queued[p.id] = p.queue.length; }, onInput: (_m, p, inp) => { inputs[p.id] = inp; } });
    const lps = roster(3); lps[1].bot = true;
    const m = new Match(world(), lps, { seed: 3, systems: [sys] }); m.players.get(2)!.connected = false;
    m.tick();
    expect(queued).toEqual({ 0: 0, 1: 1, 2: 0 });                // the v1 bot stands where the `bots` system will be: first
    expect(inputs[0]).toBeUndefined();                           // connected, nothing sent: no step (v1 rule)
    expect(inputs[2]).toMatchObject({ seq: 0, mx: 0, my: 0, throttle: 0 }); // a dropped player is stepped with neutral input, as before
  });

  it('the constructor runs init once and then onSpawn for every player; a respawn runs onSpawn after the spawn event', () => {
    const log: string[] = [];
    const t = arena(2, { systems: [recorder('light', log, {}, ['init', 'onSpawn', 'playerPre']), recorder('bag', log, {}, ['init', 'onSpawn', 'playerPre'])] });
    expect(log.slice(0, 6)).toEqual(['bag.init', 'light.init', 'bag.onSpawn', 'light.onSpawn', 'bag.onSpawn', 'light.onSpawn']);
    const { m, ps: [a, b] } = t; m.onEvent = (e) => log.push('ev.' + e.k);
    m.damageExact(b, a, 1e6, CAUSE.env); expect(b.alive).toBe(false);
    log.length = 0; m.tick();
    expect(log).toEqual(['bag.playerPre', 'light.playerPre']);  // only the living player has a turn
    log.length = 0; run(m, CONFIG.respawn.delay);
    const at = log.indexOf('ev.spawn'); expect(at).toBeGreaterThan(0);
    expect(log.slice(at, at + 5)).toEqual(['ev.spawn', 'bag.onSpawn', 'light.onSpawn', 'bag.playerPre', 'light.playerPre']); // b spawns, then takes its turn in the same tick
  });

  it('a building flattened by a rampaging giant: core does its bookkeeping, then onDestroy names the building and who did it', () => {
    const log: string[] = []; const got: unknown[] = [];
    const t = arena(2, { systems: [recorder('items', log, { onDestroy: (m, id, by) => { got.push(id, by?.id, m.destroyedSet.has(id)); } }, ['onDestroy'])] });
    const { m, w, ps: [a] } = t; m.onEvent = (e) => { if (e.k === 'destroy') log.push('ev.destroy'); };
    const b = w.buildings.find((x) => x.h > 6 && x.h < 9 && x.area > 150 && Math.hypot(x.cx, x.cz) < 500)!; const e = w.edge(b, 0);
    a.x = e.ax + e.tx * e.len / 2 + e.nx * 6; a.z = e.az + e.tz * e.len / 2 + e.nz * 6; setSize(a, 9.7536);
    for (let i = 0; i < 90 && !m.destroyedSet.has(b.id); i++) { m.queueInput(a.id, { ...emptyInput(i + 1), my: 1, yaw: Math.atan2(e.nx, e.nz), rampage: true }); m.tick(); }
    expect(log.slice(0, 2)).toEqual(['ev.destroy', 'items.onDestroy']); expect(got.slice(0, 3)).toEqual([b.id, a.id, true]);
  });

  it('leaving and rejoining reach onRemove (seat already cleared) and onRejoin', () => {
    const log: string[] = []; let seat = 0;
    const m = new Match(world(), roster(2), { systems: [recorder('deploy', log, { onRemove: (_m, p) => { seat = p.vehicle; } }, ['onRemove', 'onRejoin'])] });
    m.rejoined(1); expect(log).toEqual(['deploy.onRejoin']);
    expect(m.players.get(0)!.vehicle).toBe(0); m.removePlayer(0);
    expect(log).toEqual(['deploy.onRejoin', 'deploy.onRemove']); expect(seat).toBe(-1); expect(m.vehicles[0].driver).toBe(-1); expect(m.players.get(0)!.gone).toBe(true);
  });

  it('a plain match runs the six v1 systems, the three of the foundation and those of the builds switched on, and with every switch off nothing of them leaks into the state', () => {
    const { m, ps: [a, b] } = arena(2);
    expect(m.systems.ids()).toEqual(['bots', 'channel', 'bag', 'movement', 'weapons', 'vehicles', 'seats', 'deploy', 'projectiles', 'pickups', 'rampage', 'knockdown', 'light', 'scenes']); expect(HOOKS.length).toBe(28);
    m.queueInput(a.id, { ...emptyInput(1), my: 1 }); m.fire(a.id, aim(a, b)); m.tick();
    expect(m.tickN).toBe(1); expect(b.hp).toBe(80);
    for (const k of ['owed', 'idle', 'rollOwed', 'y', 'seat', 'hMult', 'scripted']) expect(k in a).toBe(false);
  });

  it('a system given in MatchOpts takes the place of the built-in with its id; the others stay', () => {
    const mine = recorder('bag', []);
    const m = new Match(world(), roster(2), { systems: [mine] });
    expect(m.systems.get('bag')).toBe(mine); expect(m.systems.ids()).toEqual(arena(2).m.systems.ids());
    expect(m.services.bagAdd(m.players.get(0)!, 0, 1)).toBe(0);                                       // the stand-in installs nothing, so the service is the inert one again
    expect(new Match(world(), roster(2), { builtin: [], systems: [mine] }).systems.ids()).toEqual(['bag']);
  });

  it('with no system at all every hook point is a no-op: core alone still moves, shoots and counts', () => {
    const { m, ps: [a, b] } = arena(2, { builtin: [] }); const z0 = a.z;
    expect(m.systems.ids()).toEqual([]); expect([a.vehicle, m.vehicles[0].driver]).toEqual([-1, -1]);      // nobody seats anyone: on foot from the start
    m.queueInput(a.id, { ...emptyInput(1), my: 1 }); m.fire(a.id, aim(a, b)); m.tick();
    expect(m.tickN).toBe(1); expect(b.hp).toBe(80); expect(a.z).toBeLessThan(z0); expect(a.hist.length).toBe(1);
  });
});

describe('move: the first system that returns true owns the command', () => {
  it('systems are asked in SYSTEMS order until one takes it; core then only records pitch, lastSeq and lastInput', () => {
    const log: string[] = []; let driver = true;
    const { m, ps: [a] } = arena(2, { systems: [recorder('heli', log, { move: () => true }, ['move']), recorder('vehicles', log, { move: () => driver }, ['move'])] });
    const x0 = a.x, z0 = a.z;
    m.queueInput(a.id, { ...emptyInput(1), my: 1, pitch: 0.3 }); m.tick();
    expect(log).toEqual(['vehicles.move']);                                  // vehicles is before heli in SYSTEMS: heli is never asked
    expect([a.x, a.z]).toEqual([x0, z0]); expect([a.lastSeq, a.pitch, a.lastInput.my]).toEqual([1, 0.3, 1]);
    driver = false; log.length = 0; m.queueInput(a.id, { ...emptyInput(2), my: 1 }); m.tick();
    expect(log).toEqual(['vehicles.move', 'heli.move']); expect([a.x, a.z]).toEqual([x0, z0]); expect(a.lastSeq).toBe(2);
    m.systems.off.add('heli'); log.length = 0; m.queueInput(a.id, { ...emptyInput(3), my: 1 }); m.tick();
    expect(log).toEqual(['vehicles.move']); expect(Math.hypot(a.x - x0, a.z - z0)).toBeGreaterThan(0.001); // nobody: core stepped the character
  });
});

describe('Match.fire calls the hooks in the documented order', () => {
  const shooter = (act: Partial<MatchSystem> = {}, act2: Partial<MatchSystem> = {}) => {
    const log: string[] = [];
    const t = arena(2, { systems: [recorder('items', log, act2), recorder('heli', log, act)] }); // heli is before items in SYSTEMS
    t.m.onEvent = (e) => { log.push('ev.' + e.k); t.events.push(e); }; log.length = 0;
    return { ...t, log };
  };

  it('a core shot: allowFire, onFire, modifyShot, the trace and its damage, then afterFire with the weapon and the muzzle', () => {
    let fired: number[] = [];
    const { m, ps: [a, b], log } = shooter({ afterFire: (_m, _p, w, ox, oy, oz) => { fired = [w, ox, oy, oz]; } });
    m.fire(a.id, aim(a, b));
    expect(log).toEqual([
      ...both('allowFire', 'heli', 'items'), ...both('onFire', 'heli', 'items'), ...both('modifyShot', 'heli', 'items'),
      'ev.shot', ...both('modifyDamage', 'heli', 'items'), 'ev.dmg', ...both('onDamage', 'heli', 'items'), ...both('afterFire', 'heli', 'items'),
    ]);
    expect(fired).toEqual([WEAPON_ORDER.indexOf('pistol'), a.x, a.h * CONFIG.player.muzzleHeight, a.z]);
  });

  it('allowFire: every system is asked, one false is a veto and nothing else happens', () => {
    const { m, ps: [a, b], log } = shooter({ allowFire: () => false }, { allowFire: () => true });
    m.fire(a.id, aim(a, b));
    expect(log).toEqual(both('allowFire', 'heli', 'items')); expect(b.hp).toBe(100); expect(a.ammo.pistol.mag).toBe(8);
    m.systems.off.add('heli'); m.fire(a.id, aim(a, b)); expect(b.hp).toBe(80);                       // without the veto the same request goes through
  });

  it('onFire: the first system that returns true owns the shot; core spends no ammunition, emits nothing and does not call afterFire for it', () => {
    let got: unknown[] = [];
    const { m, ps: [a, b], log } = shooter({ onFire: (_m, p, dir, rewind) => { got = [p.id, Math.hypot(dir[0], dir[1], dir[2]), rewind]; return true; } });
    const d = aim(a, b); m.fire(a.id, [d[0] * 5, d[1] * 5, d[2] * 5], 0.07);
    expect(log).toEqual([...both('allowFire', 'heli', 'items'), 'heli.onFire']);                      // items is never asked
    expect(got[0]).toBe(a.id); expect(got[1]).toBeCloseTo(1, 12); expect(got[2]).toBe(0.07);       // a unit direction and the caller's rewind
    expect([b.hp, a.ammo.pistol.mag, a.nextFireAt]).toEqual([100, 8, 0]);
  });

  it('a request from inside a vehicle reaches allowFire and onFire (the gunner case); core refuses it only afterwards', () => {
    const log: string[] = [];
    const m = new Match(world(), roster(2), { systems: [recorder('heli', log)] }); const a = m.players.get(0)!;
    expect(a.vehicle).toBe(0); m.fire(0, [1, 0, 0]);
    expect(log.filter((l) => l !== 'heli.init' && l !== 'heli.onSpawn')).toEqual(['heli.allowFire', 'heli.onFire']); expect(a.ammo.pistol.mag).toBe(8);
  });

  it('dead, finished or a direction that is not one: nobody is asked', () => {
    const { m, ps: [a, b], log } = shooter();
    m.fire(a.id, [0, 0, 0]); m.fire(a.id, [NaN, 1, 0]); m.fire(a.id, [Infinity, 0, 0]); m.fire(99, [1, 0, 0]);
    a.alive = false; m.fire(a.id, aim(a, b)); a.alive = true; m.over = true; m.fire(a.id, aim(a, b));
    expect(log).toEqual([]);
  });

  it('the v1 checks come after the hooks: a shot inside the fire interval is asked about but resolves nothing', () => {
    const { m, ps: [a, b], log } = shooter();
    m.fire(a.id, aim(a, b)); log.length = 0; m.fire(a.id, aim(a, b));
    expect(log).toEqual([...both('allowFire', 'heli', 'items'), ...both('onFire', 'heli', 'items')]); expect(b.hp).toBe(80);
  });

  it('modifyShot: spread and pellets shape the trace; damage is untouched by it', () => {
    const wide = shooter({ modifyShot: (_m, _p, s) => { s.spread = 1.5; } });
    let hits = 0; for (let i = 0; i < 40; i++) { wide.ps[0].ammo.pistol.mag = 8; wide.ps[0].nextFireAt = 0; wide.m.fire(wide.ps[0].id, aim(wide.ps[0], wide.ps[1])); }
    hits = wide.events.filter((e) => e.k === 'shot' && e.hit === wide.ps[1].id).length;
    expect(hits).toBeLessThan(20);                                                                   // a pistol at half a metre never misses with its own spread (below)
    const tight = shooter({ modifyShot: (_m, _p, s) => { expect(s.weapon).toBe('pistol'); expect(s.spread).toBe(WEAPONS.pistol.spread); expect(s.pellets).toBe(1); s.spread = 0; s.pellets = 3; } });
    tight.m.fire(tight.ps[0].id, aim(tight.ps[0], tight.ps[1]));
    const shots = tight.events.filter((e) => e.k === 'shot');
    expect(shots.length).toBe(3); expect(new Set(shots.map((e) => JSON.stringify(e))).size).toBe(1); // three pellets, no scatter: three identical traces
    expect(tight.ps[1].hp).toBe(40); expect(tight.ps[0].ammo.pistol.mag).toBe(7);                    // one round, three hits of 20
    expect(tight.log.filter((l) => l === 'heli.afterFire').length).toBe(1);
    const plain = shooter(); for (let i = 0; i < 40; i++) { plain.ps[0].ammo.pistol.mag = 8; plain.ps[0].nextFireAt = 0; plain.ps[1].hp = 100; plain.m.fire(plain.ps[0].id, aim(plain.ps[0], plain.ps[1])); }
    expect(plain.events.filter((e) => e.k === 'shot' && e.hit === plain.ps[1].id).length).toBe(40);
  });

  it('afterFire covers a blade swing, a thrown grenade and a rocket; an empty click or a grenade nobody has is not a shot', () => {
    const weapons: number[] = [];
    const { m, ps: [a, b] } = shooter({ afterFire: (_m, _p, w) => { weapons.push(w); } });
    const next = (w: string) => { m.action(a.id, 'weapon', WEAPON_ORDER.indexOf(w as never)); a.nextFireAt = 0; };
    next('blade'); m.fire(a.id, aim(a, b));
    a.grenades = 1; next('grenade'); m.fire(a.id, [1, 0.2, 0]);
    a.owned.add('rocket'); a.ammo.rocket = { mag: 1, reserve: 0 }; next('rocket'); m.fire(a.id, [0, 1, 0]);
    expect(weapons).toEqual(['blade', 'grenade', 'rocket'].map((w) => WEAPON_ORDER.indexOf(w as never)));
    a.nextFireAt = 0; m.fire(a.id, [0, 1, 0]);                                                         // rocket tube is empty: click
    a.weapon = 'grenade'; a.grenades = 0; a.nextFireAt = 0; m.fire(a.id, [1, 0, 0]);                 // nothing to throw
    expect(weapons.length).toBe(3);
  });
});

describe('damage paths', () => {
  it('a weapon hit: v1 multipliers first, then modifyDamage, and onDamage sees what really left the health bar', () => {
    const ctx: DamageCtx[] = [];
    const { m, ps: [a, b], events } = arena(2, { systems: [recorder('effects', [], { modifyDamage: (_m, d) => { ctx.push({ ...d }); d.amount *= 0.5; }, onDamage: (_m, d) => { ctx.push({ ...d }); } })] });
    m.action(a.id, 'flash'); m.action(b.id, 'flash'); events.length = 0;
    m.fire(a.id, aim(a, b));
    expect(ctx[0]).toMatchObject({ target: b, attacker: a, weapon: 0, amount: 80, absorbed: 0, exact: false, sx: a.x, sz: a.z }); // 20 x2 dealt x2 taken, before any system
    expect(ctx[1]).toMatchObject({ amount: 40, frac: 0.4, lethal: false }); expect(b.hp).toBe(60);
    const dmg = events.find((e) => e.k === 'dmg')!; expect(dmg).toEqual({ k: 'dmg', i: b.id, by: a.id, a: 40, hp: 60 });           // the v1 event: no `w`, no `os`
  });

  it('damageExact removes exactly the hit points asked for: no flashlight, size or underdog multiplier', () => {
    const setup = () => { const t = arena(2); const [a, b] = t.ps; t.m.action(a.id, 'flash'); t.m.action(b.id, 'flash'); setSize(b, heightForKills(3)); b.maxHp = b.hp = 800; t.events.length = 0; return t; };
    const weapon = setup(); expect(weapon.m.damage(weapon.ps[1], weapon.ps[0], 30, 0, 2)).toBeCloseTo(30 * 2 * 2 * Math.sqrt(8), 9); // everything Match.damage stacks on a hit
    const { m, ps: [a, b], events } = setup();
    expect(m.damageExact(b, a, 30, CAUSE.ram, 5, 6)).toBe(30); expect(b.hp).toBe(770);
    expect(events).toEqual([{ k: 'dmg', i: b.id, by: a.id, a: 30, hp: 770, w: CAUSE.ram }]);
    expect(m.damageExact(b, null, 0.6 * b.maxHp, CAUSE.crash)).toBe(480); expect(b.hp).toBe(290);       // a share of max health is exactly that share
  });

  it('damageExact honours spawn protection, dead targets and a finished match', () => {
    const { m, ps: [a, b], events } = arena(2);
    b.protectedUntil = m.time + 1; expect(m.damageExact(b, a, 50, CAUSE.slam)).toBe(0);
    b.protectedUntil = 0; b.alive = false; expect(m.damageExact(b, a, 50, CAUSE.slam)).toBe(0);
    b.alive = true; m.over = true; expect(m.damageExact(b, a, 50, CAUSE.slam)).toBe(0);
    expect(b.hp).toBe(100); expect(events).toEqual([]);
  });

  it('modifyDamage runs for exact damage too and can absorb it: the dmg event then reports the overshield left', () => {
    let shield = 25; const seen: boolean[] = [];
    const absorb: Partial<MatchSystem> = { modifyDamage: (_m, d) => { seen.push(d.exact); const n = Math.min(shield, d.amount); shield -= n; d.amount -= n; d.absorbed += n; d.shield = shield; } };
    const { m, ps: [a, b], events } = arena(2, { systems: [recorder('effects', [], absorb)] });
    expect(m.damageExact(b, a, 10, CAUSE.item)).toBe(0); expect(b.hp).toBe(100);
    expect(m.damageExact(b, a, 40, CAUSE.item)).toBe(25); expect(b.hp).toBe(75);
    expect(m.damageExact(b, a, 5, CAUSE.item)).toBe(5);
    expect(events).toEqual([
      { k: 'dmg', i: b.id, by: a.id, a: 0, hp: 100, os: 15, w: CAUSE.item },
      { k: 'dmg', i: b.id, by: a.id, a: 25, hp: 75, os: 0, w: CAUSE.item },
      { k: 'dmg', i: b.id, by: a.id, a: 5, hp: 70, w: CAUSE.item },                                   // nothing absorbed: no `os`
    ]);
    expect(seen).toEqual([true, true, true]);
  });

  it('a lethal exact hit credits the attacker like any kill; onKill runs after the seat is cleared and before growth', () => {
    const seen: unknown[] = [];
    const sys = recorder('replay', [], { onKill: (m, k) => { seen.push(k.victim.vehicle, m.vehicles[1].driver, k.killer!.kills, k.killer!.h, k.credits, k.money, k.respawnExtra); } });
    const { m, ps: [a, b], events } = arena(2, { systems: [sys] });
    b.vehicle = 1; m.vehicles[1].driver = b.id;                                                       // back in the taxi it started in
    m.damageExact(b, a, 1e6, CAUSE.ram);
    expect(seen).toEqual([-1, -1, 0, heightForKills(0), 1, 0, 0]);
    expect([b.alive, a.kills, a.lifetimeKills, a.h]).toEqual([false, 1, 1, heightForKills(1)]);
    expect(events.find((e) => e.k === 'kill')).toEqual({ k: 'kill', v: b.id, by: a.id, w: CAUSE.ram, h: heightForKills(1), streak: 1 });
    expect(b.respawnAt).toBe(m.time + CONFIG.respawn.delay);
  });

  it('onKill can raise the growth credits, report money and delay the respawn; the scoreboard still counts one elimination', () => {
    const edit: Partial<MatchSystem> = { onKill: (_m, k: KillCtx) => { k.credits = 2; k.money = 150; k.respawnExtra = Math.max(k.respawnExtra, 5); } };
    const { m, ps: [a, b], events } = arena(2, { systems: [recorder('smoking', [], edit)] });
    m.damageExact(b, a, 1e6, CAUSE.item);
    expect([a.kills, a.lifetimeKills, a.h]).toEqual([2, 1, heightForKills(2)]);
    expect(events.find((e) => e.k === 'kill')).toEqual({ k: 'kill', v: b.id, by: a.id, w: CAUSE.item, h: heightForKills(2), streak: 2, c: 2, $: 150 });
    expect(b.respawnAt).toBe(m.time + CONFIG.respawn.delay + 5);
    run(m, CONFIG.respawn.delay + 0.5); expect(b.alive).toBe(false); run(m, 5); expect(b.alive).toBe(true);
  });

  it('a suicide or an environment kill has no killer in the context and credits nobody, whatever a system writes', () => {
    const killers: unknown[] = [];
    const { m, ps: [a, b], events } = arena(2, { systems: [recorder('smoking', [], { onKill: (_m, k) => { killers.push(k.killer); k.credits = 2; k.money = 9; } })] });
    m.damageExact(a, a, 1e6, CAUSE.slam); m.damageExact(b, null, 1e6, CAUSE.bleed);
    expect(killers).toEqual([null, null]); expect([a.kills, b.kills]).toEqual([0, 0]);
    expect(events.filter((e) => e.k === 'kill')).toEqual([{ k: 'kill', v: a.id, by: -1, w: CAUSE.slam, h: 0, streak: 0 }, { k: 'kill', v: b.id, by: -1, w: CAUSE.bleed, h: 0, streak: 0 }]);
  });
});

describe('Match.action and Match.debug ask the systems before the v1 switch', () => {
  it('onAction: first true wins and receives both integer arguments; what nobody takes reaches the system that owns it, or core', () => {
    const log: string[] = []; const args: unknown[] = [];
    const take: Partial<MatchSystem> = { onAction: (_m, p, a, v, w) => { args.push(p.id, a, v, w); return a === 'reload' || a === 'seat'; } };
    const { m, ps: [a], events } = arena(2, { systems: [recorder('channel', log, take, ['onAction']), recorder('deploy', log, { onAction: (_m, _p, act) => act === 'buy' }, ['onAction'])] });
    log.length = 0; args.length = 0; a.ammo.pistol.mag = 3;
    m.action(a.id, 'reload'); expect(log).toEqual(['channel.onAction']); expect(a.reloadUntil).toBe(0);      // channel is before weapons in SYSTEMS and took it: no reload started, nobody after it was asked
    m.action(a.id, 'seat', 4, -1); expect(args.slice(4)).toEqual([a.id, 'seat', 4, -1]);
    log.length = 0; m.action(a.id, 'buy', 1, 2); expect(log).toEqual(['channel.onAction', 'deploy.onAction']); // passed down the order until somebody says yes
    log.length = 0; events.length = 0; m.action(a.id, 'flash'); expect(log).toEqual(['channel.onAction', 'deploy.onAction']); expect(a.flash).toBe(true); expect(events).toEqual([{ k: 'snd', s: 'lights', i: a.id }]); // nobody: core's own action
    m.systems.off.add('channel'); m.action(a.id, 'reload'); expect(a.reloadUntil).toBeGreaterThan(0);        // without the taker the weapons system reloads
    m.systems.off.clear(); log.length = 0; a.alive = false; m.action(a.id, 'reload'); expect(log).toEqual([]); // the dead ask for nothing
  });

  it('onDebug: first true wins and receives the three numeric arguments; otherwise the v1 command runs', () => {
    const args: unknown[] = []; let mine = true;
    const { m, ps: [a] } = arena(2, { systems: [recorder('scenes', [], { onDebug: (_m, p, cmd, x, y, d) => { args.push(p.id, cmd, x, y, d); return mine; } })] });
    const x0 = a.x; m.debug(a.id, 'tp', x0 + 3, a.z, 7);
    expect(args).toEqual([a.id, 'tp', x0 + 3, a.z, 7]); expect(a.x).toBe(x0);
    mine = false; m.debug(a.id, 'tp', x0 + 3, a.z); expect(a.x).toBeCloseTo(x0 + 3, 6); expect(args[9]).toBe(0); // the third argument defaults to 0
  });
});

describe('services', () => {
  it('a match without systems offers the inert defaults for everything core does not answer itself', () => {
    const { m, ps: [a] } = arena(2, { builtin: [] }); const S = m.services;
    expect(S.knock(a, 1, 0, 30, 0, -1)).toBe(false); expect(S.startChannel(a, 0, 90, { done: () => {} })).toBe(false); expect(S.channelOf(a)).toBe(-1);
    expect([S.bagCount(a, 0), S.bagAdd(a, 0, 3), S.effectLevel(a, 0), S.addMoney(a, 50)]).toEqual([0, 0, 0, 0]); expect(S.bagTake(a, 0, 1)).toBe(false);
    expect(S.giveWeapon(a, 2, 24, 24)).toBe(false); expect(S.takeWeapon(a)).toBeNull(); expect(S.disarm(a, null)).toBe(false);
    expect(S.spawnItem({ k: 0, s: 0, x: 0, y: 0, z: 0, yw: 0 })).toBe(-1); expect(S.spawnVehicle(1, 0, 0, 0, 0)).toBe(-1);
    expect(S.illumination(a)).toBe(1); expect(S.canSee(a, a)).toBe(true);
    const before = JSON.stringify(m.snapshot());
    S.cancelChannel(a, 'hit'); S.addEffect(a, 0, 10, 1); S.wound(a, 2, null); S.expose(a, 12); S.eject(a, true); S.unseat(a);
    expect(JSON.stringify(m.snapshot())).toBe(before);                                               // and calling them changes nothing
    expect(a.owned.has('smg')).toBe(false); expect(m.vehicles.length).toBe(2);
  });

  it('vehicleBody (core, v1 taxi): the CONFIG.vehicle box on the ground, heading as a quaternion, speed along the heading', () => {
    const m = new Match(world(), roster(2)); const v = m.vehicles[0]; const C = CONFIG.vehicle; const body = newBody();
    v.yaw = 0.7; v.speed = 12;
    expect(m.services.vehicleBody(v, body)).toBe(true);
    expect(body).toMatchObject({ id: 0, x: v.x, y: C.height / 2, z: v.z, hx: C.width / 2, hy: C.height / 2, hz: C.length / 2, vy: 0, mass: CONFIG.vehicles.taxi.mass });
    expect(body.vx).toBeCloseTo(-Math.sin(0.7) * 12, 12); expect(body.vz).toBeCloseTo(-Math.cos(0.7) * 12, 12);
    expect([body.qx, body.qz]).toEqual([0, 0]); expect(body.qy).toBeCloseTo(Math.sin(0.35), 12); expect(body.qw).toBeCloseTo(Math.cos(0.35), 12);
    v.gone = true; expect(m.services.vehicleBody(v, body)).toBe(false);                               // a tombstone has no body
    expect(m.services.vehicleBody({ ...m.vehicles[1], kind: 1 }, body)).toBe(false);                   // not a v1 taxi: its own system answers
  });

  it('rayObb on that body agrees with the v1 ray box of the same solid, and handles a tilted box', () => {
    const m = new Match(world(), roster(2)); const v = m.vehicles[0]; v.yaw = -2.1; const body = newBody(); m.services.vehicleBody(v, body);
    const solid = { ...vehBox(v), clear: 0 }; const rnd = mulberry32(5); let hit = 0;
    for (let i = 0; i < 400; i++) {
      const ox = v.x + (rnd() - 0.5) * 16, oy = rnd() * 4, oz = v.z + (rnd() - 0.5) * 16;
      let dx = v.x + (rnd() - 0.5) * 5 - ox, dy = rnd() * 1.6 - oy, dz = v.z + (rnd() - 0.5) * 5 - oz; const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
      const want = rayBox(solid, ox, oy, oz, dx, dy, dz, 30), got = rayObb(body, ox, oy, oz, dx, dy, dz, 30);
      if (want === Infinity) expect(got).toBe(Infinity); else { hit++; expect(got).toBeCloseTo(want, 9); }
    }
    expect(hit).toBeGreaterThan(100);
    const s = Math.SQRT1_2; const tilted = { ...newBody(), y: 5, qx: s, qw: s, hx: 1, hy: 2, hz: 3 };  // pitched a quarter turn about x: the long axis now points up
    expect(rayObb(tilted, 0, 20, 0, 0, -1, 0, 100)).toBeCloseTo(12, 9);                               // from above: top face at 5 + 3
    expect(rayObb(tilted, 0, 5, -20, 0, 0, 1, 100)).toBeCloseTo(18, 9);                               // along z: the box is only 2 deep on each side now
    expect(rayObb(tilted, 0, 9, -20, 0, 0, 1, 100)).toBe(Infinity);                                   // over the top
    expect(rayObb(tilted, 0, 5, 0, 1, 0, 0, 100)).toBe(0);                                            // starting inside
    expect(rayObb(tilted, 0, 20, 0, 0, -1, 0, 10)).toBe(Infinity);                                    // out of range
  });

  it('damageVehicle (core, v1 taxi): the driver takes the armour share as a weapon hit; the taxi itself loses nothing', () => {
    const m = new Match(world(), roster(2)); const [a, b] = [...m.players.values()]; const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
    b.protectedUntil = 0;
    expect(m.services.damageVehicle(1, 40, a, 0, b.x, 1, b.z)).toBe(0);
    expect(b.hp).toBe(100 - 40 * CONFIG.vehicle.armor); expect(events).toEqual([{ k: 'dmg', i: b.id, by: a.id, a: 20, hp: 80 }]);
    m.action(b.id, 'exit'); b.protectedUntil = 0; events.length = 0;
    expect(m.services.damageVehicle(1, 40, a, 0, 0, 0, 0)).toBe(0); expect(b.hp).toBe(80); expect(events.filter((e) => e.k === 'dmg')).toEqual([]); // nobody inside
    m.vehicles[0].gone = true; expect(m.services.damageVehicle(0, 40, b, 0, 0, 0, 0)).toBe(0); expect(a.hp).toBe(100);                               // a tombstone passes nothing on
    expect(m.services.damageVehicle(7, 40, b, 0, 0, 0, 0)).toBe(0);
  });

  it('eject and unseat (seats, v1): out beside the taxi with the door sound, or silently and in place', () => {
    const m = new Match(world(), roster(2)); const [a, b] = [...m.players.values()]; const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
    m.services.eject(a, true);
    expect([a.vehicle, m.vehicles[0].driver]).toEqual([-1, -1]); expect(Math.hypot(a.x - m.vehicles[0].x, a.z - m.vehicles[0].z)).toBeGreaterThan(0.9);
    expect(events).toEqual([{ k: 'snd', s: 'door', i: a.id }]);
    const at = [b.x, b.z]; events.length = 0; m.services.unseat(b);
    expect([b.vehicle, m.vehicles[1].driver, b.x, b.z]).toEqual([-1, -1, ...at]); expect(events).toEqual([]);
    m.services.eject(a, false); m.services.unseat(a); expect(events).toEqual([]);                      // on foot already: both are no-ops
  });

  it('a system that replaces a service is what core calls on death and growth', () => {
    const calls: string[] = [];
    const later: MatchSystem = { id: 'deploy', init: (m) => { m.services.unseat = (p) => { calls.push('unseat ' + p.id); }; m.services.eject = (p, knock) => { calls.push(`eject ${p.id} ${knock}`); }; } }; // after seats in SYSTEMS: its init has the last word
    const m = new Match(world(), roster(2), { systems: [later] }); const [a, b] = [...m.players.values()];
    b.protectedUntil = 0; a.kills = 3; setSize(a, heightForKills(3));                                 // the next kill makes the driver too tall for the taxi
    m.damageExact(b, a, 1e6, CAUSE.ram);
    expect(calls).toEqual(['unseat 1', 'eject 0 true']);
  });
});

describe('hit tests and tombstones', () => {
  it('hitCylinder: where and how big a target was `rewind` seconds ago; false for the dead, the gone and riders of v2 vehicles', () => {
    const { m, ps: [a, b] } = arena(2); const c: HitCyl = { x: 0, y: 0, z: 0, r: 0, h: 0 };
    expect(m.hitCylinder(b, 0, c)).toBe(true); expect(c).toEqual({ x: b.x, y: 0, z: b.z, r: b.h * CONFIG.player.radiusPerHeight, h: b.h });
    const x0 = b.x; for (let i = 0; i < 6; i++) { m.queueInput(b.id, { ...emptyInput(i + 1), mx: 1 }); m.tick(); }
    expect(b.x).not.toBe(x0);
    m.hitCylinder(b, 0.085, c); expect(c.x).toBe(b.hist[b.hist.length - 4].x);                         // 85 ms: the newest entry at least that old is three ticks back
    m.hitCylinder(b, 60, c); expect(c.x).toBe(b.hist[0].x);                                            // never further than the history (net.rewindMaxMs)
    b.y = 4; m.hitCylinder(b, 0, c); expect(c.y).toBe(4); b.y = undefined;                             // a rider's height is the base of the cylinder
    b.vehicle = 1; m.vehicles[1].driver = b.id; expect(m.hitCylinder(b, 0, c)).toBe(true);           // a v1 taxi driver is still a target of blasts and rockets
    m.vehicles[1].kind = 1; expect(m.hitCylinder(b, 0, c)).toBe(false); m.vehicles[1].kind = undefined; b.vehicle = -1;
    b.alive = false; expect(m.hitCylinder(b, 0, c)).toBe(false); b.alive = true; b.gone = true; expect(m.hitCylinder(b, 0, c)).toBe(false);
    expect(m.hitCylinder(a, 0, c)).toBe(true);
  });

  it('hitscan reports the nearest of world, characters and vehicle bodies; it applies no damage and emits nothing', () => {
    const { m, ps: [a, b], events, spot } = arena(2); const out = newShot(); const oy = 0.1;
    expect(m.hitscan(a, a.x, oy, a.z, 1, 0, 0, 50, 0, out)).toBe(true); expect(out.player).toBe(b); expect(out.vehicle).toBe(-1); expect(out.t).toBeCloseTo(0.5 - b.h * 0.28, 9);
    expect(m.hitscan(a, a.x, oy, a.z, 0, 0, 1, 5, 0, out)).toBe(false); expect(out).toMatchObject({ t: 5, x: a.x, y: oy, z: a.z + 5, player: null, vehicle: -1 }); // nothing: the end of the range
    const taxi = m.vehicles[0]; taxi.x = spot.x + 6; taxi.z = spot.z; taxi.yaw = 0;                  // across the line of fire, behind b
    b.alive = false; expect(m.hitscan(a, a.x, 0.6, a.z, 1, 0, 0, 50, 0, out)).toBe(true); expect(out.vehicle).toBe(0); expect(out.player).toBeNull(); expect(out.x).toBeCloseTo(taxi.x - CONFIG.vehicle.width / 2, 9);
    expect(m.hitscan(a, a.x, 0.1, a.z, 1, 0, 0, 50, 0, out)).toBe(false);                             // under the floor of a v1 taxi (0.2 m of clearance), as v1
    a.vehicle = 0; expect(m.hitscan(a, a.x, 0.6, a.z, 1, 0, 0, 50, 0, out)).toBe(false); a.vehicle = -1; // never the vehicle the shooter rides
    taxi.gone = true; expect(m.hitscan(a, a.x, 0.6, a.z, 1, 0, 0, 50, 0, out)).toBe(false);           // a tombstone stops nothing
    expect(events).toEqual([]); expect(b.hp).toBe(100);
  });

  it('a v2 vehicle is traced through its owner\'s vehicleBody; core\'s shot names it in `v` and hands the hit to damageVehicle', () => {
    const hits: unknown[] = [];
    const vehicles: MatchSystem = { id: 'vehicles', init: (m) => {
      const core = m.services.vehicleBody;
      m.services.vehicleBody = (v, o) => { if (v.kind !== 1) return core(v, o); if (v.gone) return false; Object.assign(o, newBody(), { id: v.id, x: v.x, y: 3, z: v.z, hx: 1, hy: 1, hz: 1 }); return true; };
      m.services.damageVehicle = (id, hp, by, cause, x) => { hits.push(id, hp, by!.id, cause, +x.toFixed(6)); return hp; };
    } };
    const { m, ps: [a, b], events, spot } = arena(2, { systems: [vehicles] }); b.alive = false; const out = newShot();
    const car: Vehicle = { id: m.vehicles.length, x: spot.x + 8, z: spot.z, yaw: 0, speed: 0, engine: false, lights: false, driver: -1, kind: 1 }; m.vehicles.push(car);
    expect(m.hitscan(a, a.x, 3, a.z, 1, 0, 0, 50, 0, out)).toBe(true); expect(out.vehicle).toBe(car.id); expect(out.t).toBeCloseTo(7, 9); // the box floats at y = 2..4
    expect(m.hitscan(a, a.x, 0.5, a.z, 1, 0, 0, 50, 0, out)).toBe(false);                                                                // nothing at ground level: it is not a v1 taxi box
    setSize(a, 5); m.action(a.id, 'flash'); events.length = 0; m.fire(a.id, [1, (3 - a.h * CONFIG.player.muzzleHeight) / 8, 0]); // tall enough for the muzzle to reach it
    const shot = events.find((e) => e.k === 'shot')!; expect(shot).toMatchObject({ hit: -1, v: car.id });
    expect(hits.slice(0, 4)).toEqual([car.id, WEAPONS.pistol.damage * CONFIG.flashlight.damageDealtMult, a.id, 0]);                      // weapon hit points with the flashlight bonus; armour is the owner's business
    car.gone = true; expect(m.hitscan(a, a.x, 3, a.z, 1, 0, 0, 50, 0, out)).toBe(false);
  });

  it('a shot on an occupied v1 taxi keeps the v1 event (`hit` is the driver, no `v`) and the v1 damage', () => {
    const { m, ps: [a, b], events, spot } = arena(2);
    const taxi = m.vehicles[1]; taxi.x = spot.x + 6; taxi.z = spot.z; taxi.yaw = 0; taxi.driver = b.id; b.vehicle = 1; b.x = taxi.x; b.z = taxi.z;
    setSize(a, 1.2); m.fire(a.id, [1, 0, 0]);
    const shot = events.find((e) => e.k === 'shot')!; expect(shot).toMatchObject({ hit: b.id }); expect('v' in shot).toBe(false);
    const want = arena(2); setSize(want.ps[0], 1.2); const dealt = want.m.damage(want.ps[1], want.ps[0], WEAPONS.pistol.damage * CONFIG.vehicle.armor, 0, 1); // what v1 computed: half a pistol hit, scaled by the shooter's size
    expect(100 - b.hp).toBe(dealt); expect(dealt).toBeGreaterThan(0);
  });

  it('a removed vehicle is a tombstone: the slot and every other id stay, snapshots, enter and the coast phase skip it', () => {
    const m = new Match(world(), roster(3)); const p = m.players.get(1)!;
    m.action(1, 'exit'); m.vehicles[1].gone = true; m.vehicles[1].speed = 9;
    const snap = m.snapshot(); expect(snap.v.map((v) => v.i)).toEqual([0, 2]); expect(m.vehicles.length).toBe(3); expect(m.vehicles.every((v, i) => v.id === i)).toBe(true);
    m.action(1, 'enter'); expect(p.vehicle).toBe(-1);                                                // it is right beside the player, and still cannot be boarded
    const at = [m.vehicles[1].x, m.vehicles[1].z]; m.tick(); expect([m.vehicles[1].x, m.vehicles[1].z]).toEqual(at); expect(m.vehicles[1].speed).toBe(9);
    m.vehicles[1].gone = undefined; m.tick(); expect([m.vehicles[1].x, m.vehicles[1].z]).not.toEqual(at); // the same taxi, not a tombstone, coasts
    m.vehicles[1].speed = 0; m.action(1, 'enter'); expect(p.vehicle).toBe(1);
  });
});

describe('private delivery and random streams', () => {
  it('emitTo and sendTo go to onPrivate with that player\'s id and never to the public event stream', () => {
    const { m, ps: [a, b], events } = arena(2); const priv: [number, ServerMsg][] = []; m.onPrivate = (id, msg) => priv.push([id, msg]);
    m.emitTo(b.id, { k: 'deny', a: 'buy', r: 2 }); m.sendTo(a.id, { t: 'pong', c: 1, s: 2 }); m.emit({ k: 'cough', i: a.id });
    expect(priv).toEqual([[b.id, { t: 'ev', e: { k: 'deny', a: 'buy', r: 2 } }], [a.id, { t: 'pong', c: 1, s: 2 }]]);
    expect(events).toEqual([{ k: 'cough', i: a.id }]);
  });

  it('stream(name) is mulberry32(streamSeed(key, name)), created once per name, and never touches the main generator; the key is MatchOpts.sk, or the seed when only that is fixed', () => {
    const a = arena(2).m, b = arena(2).m;                                                            // same seed (7), no key given
    const loot = a.stream('loot'); expect(a.stream('loot')).toBe(loot);
    const want = mulberry32(streamSeed(7, 'loot')); const got = [loot(), loot(), a.stream('loot')()]; expect(got).toEqual([want(), want(), want()]);
    expect(a.stream('light')()).not.toBe(mulberry32(streamSeed(7, 'loot'))());                       // another name, another sequence
    expect(new Match(world(), roster(2), { seed: 8 }).stream('loot')()).not.toBe(got[0]);            // another seed too
    expect(a.rng()).toBe(b.rng());                                                                    // drawing from streams did not advance m.rng
    expect(a.seed).toBe(7); expect(a.ws).toBe(1); expect(new Match(world(), roster(2), { ws: 99 }).ws).toBe(99);
    const keyed = new Match(world(), roster(2), { seed: 7, sk: 4242 }), plain = new Match(world(), roster(2), { seed: 7 });
    const kl = keyed.stream('loot'), k = mulberry32(streamSeed(4242, 'loot')); expect([kl(), kl()]).toEqual([k(), k()]); // the key decides the streams...
    expect(keyed.stream('light')()).not.toBe(plain.stream('light')());
    expect(keyed.seed).toBe(7); expect(keyed.rng()).toBe(plain.rng()); expect(keyed.pickups).toEqual(plain.pickups); // ...and nothing else: the main generator and what it made are the seed's
  });
});

describe('"who steps when" (sim.ts): in force only with move2 or chassis', () => {
  const stepped = () => {
    const cmds: InputCmd[] = [];
    const t = arena(2, { systems: [recorder('movement', [], { onInput: (_m, p, inp) => { if (p.id === 0) cmds.push({ ...inp }); } })] });
    return { ...t, cmds };
  };

  it('switches off: a connected player who sends nothing is not stepped, exactly as v1', () => {
    const { m, ps: [a], cmds } = stepped();
    m.queueInput(a.id, { ...emptyInput(1), my: 1 }); run(m, 0.5);
    expect(cmds.length).toBe(1); expect(a.owed).toBeUndefined(); expect(priv(m.snapshotFor(a.id))).toEqual({});
  });

  it('an alive player with an empty queue is stepped once a tick: its last command (roll cleared) for net.holdTicks ticks, then a neutral one that keeps the look direction', () => {
    CONFIG.features.chassis = true;
    const { m, ps: [a], cmds } = stepped(); const N = CONFIG.net;
    m.queueInput(a.id, { ...emptyInput(1), my: 1, mx: 0.5, yaw: 1.1, pitch: 0.2, sprint: true, roll: true }); m.tick();
    for (let i = 0; i < N.holdTicks + 3; i++) m.tick();
    expect(cmds.length).toBe(1 + N.holdTicks + 3);
    expect(cmds[0]).toMatchObject({ seq: 1, roll: true });
    for (const c of cmds.slice(1, 1 + N.holdTicks)) expect(c).toMatchObject({ seq: 1, my: 1, mx: 0.5, yaw: 1.1, pitch: 0.2, sprint: true, roll: false });
    for (const c of cmds.slice(1 + N.holdTicks)) expect(c).toEqual({ ...emptyInput(1), yaw: 1.1, pitch: 0.2 });
    expect(a.lastSeq).toBe(1); expect(a.owed).toBe(N.holdTicks + 3); expect(priv(m.snapshotFor(a.id))).toEqual({ ow: N.holdTicks + 3 }); // the owner is told its debt
    for (let i = 0; i < 40; i++) m.tick(); expect(a.owed).toBe(N.owedMax);                           // capped
  });

  it('the debt is paid before anything runs: a burst after a stall buys no extra steps, and a dropped roll request survives', () => {
    CONFIG.features.move2 = true;
    const { m, ps: [a], cmds } = stepped();
    m.queueInput(a.id, { ...emptyInput(1), my: 1 }); m.tick();
    m.tick(); m.tick(); m.tick(); expect(a.owed).toBe(3); expect(cmds.length).toBe(4);              // three synthetic steps
    cmds.length = 0;
    for (let s = 2; s <= 7; s++) m.queueInput(a.id, { ...emptyInput(s), my: 1, roll: s === 3 });     // the six commands of the stall arrive at once
    m.tick();
    expect(cmds.map((c) => c.seq)).toEqual([5, 6, 7]);                                               // 2, 3, 4 were discarded, the rest run under the credit rule
    expect(cmds.map((c) => !!c.roll)).toEqual([true, false, false]);                                 // the roll pressed in a discarded command lands in the first executed one
    expect(a.owed).toBe(0); expect(a.lastSeq).toBe(7); expect(priv(m.snapshotFor(a.id))).toEqual({});
  });

  it('stalling and flooding, kept up: every step costs a credit, synthetic ones too, so no pattern runs more steps than ticks have passed plus the credit', () => {
    const T = 240;
    for (const feature of ['move2', 'chassis'] as const) for (const stall of [1, 3, 7]) for (const extra of [1, 4, 9]) {
      CONFIG.features.move2 = feature === 'move2'; CONFIG.features.chassis = feature === 'chassis';
      const { m, ps: [a], cmds } = stepped(); let seq = 0;
      for (let t = 0; t < T; t++) {
        const before = cmds.length;
        // a modified client: silent for `stall` ticks, then exactly enough made-up commands to pay the debt, and `extra` real ones behind them
        if (t % (stall + 1) === stall) for (let k = (a.owed ?? 0) + extra; k > 0; k--) m.queueInput(a.id, { ...emptyInput(++seq), my: 1 });
        m.tick();
        expect(cmds.length - before).toBeGreaterThanOrEqual(1);                                      // nobody waits for a client: at least one step every tick
      }
      expect(cmds.length, `${feature}: stall ${stall}, ${extra} extra`).toBeLessThanOrEqual(T + 6);  // before the synthetic step cost a credit, stall 3 + 4 extra ran 1.75 T steps
    }
  });

  it('fewer commands than the debt: all are dropped, the newest becomes "the last one received" and the player is still stepped', () => {
    CONFIG.features.chassis = true;
    const { m, ps: [a], cmds } = stepped();
    m.queueInput(a.id, { ...emptyInput(1), my: 1 }); m.tick(); m.tick(); m.tick(); expect(a.owed).toBe(2);
    cmds.length = 0; m.queueInput(a.id, { ...emptyInput(2), my: -1, yaw: 2, roll: true }); m.tick();
    expect(cmds).toEqual([{ ...emptyInput(2), my: -1, yaw: 2, roll: true }]);                        // synthetic copy of command 2; its roll bit was carried, not lost and not repeated
    expect(a.owed).toBe(2); expect(a.lastSeq).toBe(2);
    cmds.length = 0; m.tick(); expect(cmds[0]).toMatchObject({ seq: 2, my: -1, roll: false });
  });

  it('the dead are not stepped, bots and dropped players keep their own command, and a new life or a rejoin starts without debt', () => {
    CONFIG.features.chassis = true;
    const seen: number[] = [];
    const lps = roster(3); lps[1].bot = true;
    const m = new Match(world(), lps, { seed: 3, systems: [recorder('movement', [], { onInput: (_m, p) => { seen.push(p.id); } })] });
    const [a, bot, c] = [...m.players.values()]; c.connected = false;
    m.tick(); expect(seen).toEqual([0, 1, 2]); expect([a.owed, bot.owed, c.owed]).toEqual([1, undefined, undefined]);
    a.protectedUntil = 0; m.damageExact(a, null, 1e6, CAUSE.env); seen.length = 0; m.tick(); expect(seen).toEqual([1, 2]);
    run(m, CONFIG.respawn.delay); expect(a.alive).toBe(true); expect(a.owed).toBeLessThanOrEqual(1);  // reset at the respawn; the turn right after it owes one again
    m.tick(); m.tick(); expect(a.owed).toBeGreaterThan(1); m.rejoined(a.id); expect(a.owed).toBe(0);
  });
});

describe('compose rule for MoveV2.spd and mods', () => {
  it('core resets spd to 1 and keeps only noSprint before preTick, so systems multiply and OR every tick without restoring anything', () => {
    const slow: Partial<MatchSystem> = { preTick: (m) => { const p = m.players.get(0)!; p.spd *= 0.5; p.mods |= MM.rooted; } };
    const { m, ps: [a, b] } = arena(2, { systems: [recorder('effects', [], slow), recorder('wounds', [], slow)] });
    a.mods = MM.noSprint | MM.drunk1; a.spd = 0.1;
    m.tick(); m.tick(); m.tick();
    expect(a.spd).toBe(0.25); expect(a.mods).toBe(MM.noSprint | MM.rooted);                          // two systems, each applied once per tick; the stale drunk bit is gone, the latch stays
    m.systems.off.add('effects'); m.tick(); expect(a.spd).toBe(0.5);
    m.systems.off.add('wounds'); m.tick(); expect(a.spd).toBe(1); expect(a.mods).toBe(MM.noSprint);  // nobody "ends" an effect: not applying it is enough
    expect([b.spd, b.mods]).toEqual([1, 0]);                                                          // every player has the block from creation (S4); the one nobody touched stays neutral
  });
});
