/**
 * Migration step S3: the game's own systems (server/src/gameplay/systems), each studied alone. A match built with
 * `builtin: [<id>]` runs core and that one system; what a system needs from a neighbour goes through m.services, so a
 * missing neighbour means "that part is off", which these tests pin down too. That the six together still play the
 * exact v1 game is golden.test.ts's job.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CONFIG, CAUSE, WEAPONS, WEAPON_ORDER, PICKUP_KINDS, clamp, playerRadius, heightForKills, type GameEvent, type PickupKind, type WeaponId } from '@dr/shared';
import { Match, type Player } from '../src/gameplay/match';
import { SYSTEMS, type SystemId } from '../src/gameplay/system';
import { BUILTIN, BUILTIN_IDS } from '../src/gameplay/systems';
import { arena, world, roster, aim, run, setSize, openSpot, emptyInput } from './helpers';

// v1 systems studied on the v1 core: every switch off unless a test turns one on (the shipped tree has switches on)
const features = { ...CONFIG.features };
beforeEach(() => { for (const k of Object.keys(CONFIG.features) as (keyof typeof CONFIG.features)[]) CONFIG.features[k] = false; });
afterEach(() => { Object.assign(CONFIG.features, features); });


const idx = (w: WeaponId) => WEAPON_ORDER.indexOf(w);
const EAST = Math.atan2(-1, 0); // the yaw that walks towards +x

describe('the table of built-in systems', () => {
  it('lists the six v1 systems, the three of the foundation and those of the builds switched on; every match gets its own instances, registered in SYSTEMS order', () => {
    expect(BUILTIN_IDS.slice().sort()).toEqual(['bag', 'bots', 'channel', 'deploy', 'knockdown', 'light', 'movement', 'pickups', 'projectiles', 'rampage', 'scenes', 'seats', 'vehicles', 'weapons']);
    for (const id of BUILTIN_IDS) { const a = BUILTIN[id]!(), b = BUILTIN[id]!(); expect(a.id).toBe(id); expect(a).not.toBe(b); }
    const m1 = new Match(world(), roster(2)), m2 = new Match(world(), roster(2));
    expect(m1.systems.ids()).toEqual(SYSTEMS.filter((id) => BUILTIN_IDS.includes(id)));
    for (const id of BUILTIN_IDS) expect(m1.systems.get(id)).not.toBe(m2.systems.get(id));             // a system keeps its state in itself: never shared between matches
    expect(new Match(world(), roster(2), { builtin: ['pickups', 'bots'] }).systems.ids()).toEqual(['bots', 'pickups']);
  });
});

describe('seats alone', () => {
  /** Everyone still in the taxi made for them; the taxis stand on open road, `gap` metres apart, facing the same way. */
  const seated = (n = 2, gap = 6) => {
    const w = world(); const m = new Match(w, roster(n), { seed: 7, builtin: ['seats'] }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
    const ps = [...m.players.values()]; const spot = openSpot(w);
    m.vehicles.forEach((v, i) => { v.x = spot.x + i * gap; v.z = spot.z; v.yaw = 0.7; ps[i].x = v.x; ps[i].z = v.z; });
    return { m, ps, events };
  };

  it('the starting line-up: each player drives the taxi made for it', () => {
    const { m, ps } = seated(3);
    ps.forEach((p, i) => { expect(p.vehicle).toBe(i); expect(m.vehicles[i].driver).toBe(p.id); });
  });

  it('exit: out on the driver\'s side, facing where the taxi faces, with the door sound; the seat is free', () => {
    const { m, ps: [a], events } = seated(); const v = m.vehicles[0]; const d = 1.25 + playerRadius(a.h);
    m.action(a.id, 'exit');
    expect([a.vehicle, v.driver, a.yaw]).toEqual([-1, -1, 0.7]);
    expect(a.x).toBeCloseTo(v.x - Math.cos(0.7) * d, 9); expect(a.z).toBeCloseTo(v.z + Math.sin(0.7) * d, 9);
    expect(events).toEqual([{ k: 'snd', s: 'door', i: a.id }]);
    m.action(a.id, 'exit'); expect(events.length).toBe(1);                                              // already out: nothing more
  });

  it('enter: the nearest free taxi in reach, never an occupied or foreign one, never when too tall; it ends cover and rampage', () => {
    const { m, ps: [a, b], events } = seated(2, 4); const [va, vb] = m.vehicles; const reach = CONFIG.vehicle.enterReach + playerRadius(a.h);
    m.action(a.id, 'exit'); events.length = 0;
    a.x = va.x - reach - 0.01; a.z = va.z; m.action(a.id, 'enter'); expect(a.vehicle).toBe(-1);         // a step too far
    a.x = va.x - reach + 0.01; a.cover = { b: 0, e: 0, s: 0 }; a.rampage = true; m.action(a.id, 'enter');
    expect([a.vehicle, va.driver, a.x, a.z, a.cover, a.rampage]).toEqual([0, a.id, va.x, va.z, null, false]);
    expect(events).toEqual([{ k: 'snd', s: 'door', i: a.id }]);
    m.action(a.id, 'exit'); a.x = vb.x; a.z = vb.z; m.action(a.id, 'enter'); expect([a.vehicle, vb.driver]).toEqual([-1, b.id]); // b's taxi is taken, a's own is out of reach from here
    m.action(b.id, 'exit'); a.x = va.x + 2.5; a.z = va.z; m.action(a.id, 'enter'); expect(a.vehicle).toBe(1); // both free and in reach: 1.5 m beats 2.5 m, whatever the order of the table
    m.action(a.id, 'exit'); a.x = va.x; a.z = va.z; va.kind = 0; m.action(a.id, 'enter'); expect(a.vehicle).toBe(-1); // a vehicle of a later build is not this code's to board
    delete va.kind; setSize(a, CONFIG.vehicle.maxDriverHeight + 0.01); m.action(a.id, 'enter'); expect(a.vehicle).toBe(-1);
    setSize(a, CONFIG.vehicle.maxDriverHeight); m.action(a.id, 'enter'); expect(a.vehicle).toBe(0);
  });

  it('engine and lights answer the driver only', () => {
    const { m, ps: [a], events } = seated(); const v = m.vehicles[0];
    m.action(a.id, 'engine'); m.action(a.id, 'lights'); expect([v.engine, v.lights]).toEqual([false, true]);
    expect(events).toEqual([{ k: 'snd', s: 'engine', i: a.id }, { k: 'snd', s: 'lights', i: a.id }]);
    m.action(a.id, 'exit'); events.length = 0; m.action(a.id, 'engine'); m.action(a.id, 'lights');
    expect([v.engine, v.lights]).toEqual([false, true]); expect(events).toEqual([]);                    // on foot there is nothing to switch
  });

  it('death and leaving free the seat in place: no door, no step outside', () => {
    const { m, ps: [a, b], events } = seated(); const at = [a.x, a.z];
    m.damageExact(a, null, a.hp, CAUSE.env);
    expect([a.alive, a.vehicle, m.vehicles[0].driver, a.x, a.z]).toEqual([false, -1, -1, ...at]); expect(events.some((e) => e.k === 'snd')).toBe(false);
    m.removePlayer(b.id); expect([b.vehicle, m.vehicles[1].driver]).toEqual([-1, -1]);
  });
});

describe('weapons alone', () => {
  const armed = () => arena(2, { builtin: ['weapons'] });

  it('reload: a timer, then rounds move from the reserve into the magazine; with nothing to do nothing happens', () => {
    const { m, ps: [a], events } = armed(); const W = WEAPONS.pistol, am = a.ammo.pistol;
    m.action(a.id, 'reload'); expect(a.reloadUntil).toBe(0);                                             // the magazine is full
    am.mag = 3; am.reserve = 0; m.action(a.id, 'reload'); expect(a.reloadUntil).toBe(0); expect(events).toEqual([]); // nothing to fill it with
    am.reserve = 4; m.action(a.id, 'reload'); expect(a.reloadUntil).toBe(m.time + W.reload); expect(events).toEqual([{ k: 'snd', s: 'reload', i: a.id }]);
    const until = a.reloadUntil; run(m, 0.5); m.action(a.id, 'reload'); expect(a.reloadUntil).toBe(until); expect(events.length).toBe(1); // one at a time
    expect(am.mag).toBe(3); run(m, W.reload); expect([a.reloadUntil, am.mag, am.reserve]).toEqual([0, 7, 0]); // only what the reserve held
  });

  it('weapon: draws only what the player has, cancels a reload and delays the next shot', () => {
    const { m, ps: [a] } = armed();
    for (const v of [idx('rifle'), idx('grenade'), 99, -1]) { m.action(a.id, 'weapon', v); expect(a.weapon).toBe('pistol'); } // not owned, no grenades, no such weapon
    a.ammo.pistol.mag = 1; m.action(a.id, 'reload'); expect(a.reloadUntil).toBeGreaterThan(0);
    m.action(a.id, 'weapon', idx('blade')); expect([a.weapon, a.reloadUntil, a.nextFireAt]).toEqual(['blade', 0, m.time + 0.25]);
    a.grenades = 1; m.action(a.id, 'weapon', idx('grenade')); expect(a.weapon).toBe('grenade');
    a.nextFireAt = 0; m.action(a.id, 'weapon', idx('grenade')); expect(a.nextFireAt).toBe(0);            // already in hand: not a switch
  });

  it('giveWeapon: a new weapon arrives loaded and drawn, an owned one gains reserve up to its cap, grenades are a count', () => {
    const { m, ps: [a] } = armed(); const S = m.services; const cap = WEAPONS.rifle.maxReserve;
    a.ammo.pistol.mag = 1; m.action(a.id, 'reload');
    expect(S.giveWeapon(a, idx('rifle'), 5, 7)).toBe(true);
    expect([a.weapon, a.owned.has('rifle'), a.ammo.rifle, a.reloadUntil]).toEqual(['rifle', true, { mag: 5, reserve: 7 }, 0]);
    expect(S.giveWeapon(a, idx('rifle'), 5, 7)).toBe(true); expect(a.ammo.rifle).toEqual({ mag: 5, reserve: 19 }); // owned: all the rounds, as reserve
    expect(S.giveWeapon(a, idx('rifle'), 50, 50)).toBe(true); expect(a.ammo.rifle.reserve).toBe(cap);
    expect(S.giveWeapon(a, idx('rifle'), 1, 1)).toBe(false); expect(a.ammo.rifle).toEqual({ mag: 5, reserve: cap }); // no room: refused, nothing changes
    for (const w of [idx('blade'), -1, 99]) expect(S.giveWeapon(a, w, 1, 1)).toBe(false);               // the blade takes no ammunition; no such weapon
    expect(S.giveWeapon(a, idx('grenade'), 0, 3)).toBe(true); expect([a.grenades, a.owned.has('grenade'), a.weapon]).toEqual([3, false, 'rifle']);
    expect(S.giveWeapon(a, idx('grenade'), 0, 3)).toBe(true); expect(a.grenades).toBe(WEAPONS.grenade.maxReserve);
    expect(S.giveWeapon(a, idx('grenade'), 0, 1)).toBe(false);
  });

  it('takeWeapon: the held weapon leaves with its rounds and the blade is in hand; pistol and blade stay; giving it back restores it exactly', () => {
    const { m, ps: [a] } = armed(); const S = m.services;
    expect(S.takeWeapon(a)).toBeNull(); expect([a.weapon, a.owned.has('pistol')]).toEqual(['pistol', true]); // disarm.neverDrop
    a.weapon = 'blade'; expect(S.takeWeapon(a)).toBeNull();
    S.giveWeapon(a, idx('smg'), 9, 30); a.reloadUntil = 5;
    const got = S.takeWeapon(a)!; expect(got).toEqual({ w: idx('smg'), mag: 9, reserve: 30 });
    expect([a.weapon, a.owned.has('smg'), 'smg' in a.ammo, a.reloadUntil]).toEqual(['blade', false, false, 0]);
    expect(S.giveWeapon(a, got.w, got.mag, got.reserve)).toBe(true); expect([a.weapon, a.ammo.smg]).toEqual(['smg', { mag: 9, reserve: 30 }]); // what was dropped is what its finder gets
    a.grenades = 3; a.weapon = 'grenade';
    expect(S.takeWeapon(a)).toEqual({ w: idx('grenade'), mag: 0, reserve: 3 }); expect([a.grenades, a.weapon]).toEqual([0, 'blade']);
  });
});

describe('pickups alone', () => {
  /** Stands `p` on an available pickup of that kind. */
  const on = (m: Match, p: Player, kind: PickupKind) => { const pk = m.pickups.find((q) => q.kind === kind && q.avail)!; p.x = pk.x; p.z = pk.z; return pk; };
  const reach = (h: number) => Math.max(CONFIG.player.pickupReachMin, h * CONFIG.player.pickupReachPerHeight);

  it('the table is core\'s: drawn from the match seed before any system exists, the same whatever systems run', () => {
    const all = new Match(world(), roster(2), { seed: 7 }), none = new Match(world(), roster(2), { seed: 7, builtin: [] }), other = new Match(world(), roster(2), { seed: 8 });
    expect(none.pickups).toEqual(all.pickups); expect(other.pickups).not.toEqual(all.pickups);
    expect(all.pickups.length).toBe(CONFIG.pickups.count); all.pickups.forEach((pk, i) => { expect(pk.id).toBe(i); expect(pk.avail).toBe(true); });
    const pk = all.pickups[5]; expect(all.init(0, roster(2)).pickups[5]).toEqual([5, PICKUP_KINDS.indexOf(pk.kind), pk.x, pk.z, 1]);
  });

  it('ammunition and health are taken by walking over them; with no room for it the pickup stays', () => {
    const { m, ps: [a], events } = arena(2, { builtin: ['pickups'] }); const P = WEAPONS.pistol;
    const pk = on(m, a, 'ammo'); a.ammo.pistol.reserve = P.maxReserve; m.tick();
    expect(pk.avail).toBe(true); expect(events).toEqual([]);
    a.ammo.pistol.reserve = 10; m.tick();
    expect([pk.avail, pk.respawnAt, a.ammo.pistol.reserve]).toEqual([false, m.time + CONFIG.pickups.respawnSeconds, 10 + Math.max(P.magazine, 8)]);
    expect(events).toEqual([{ k: 'pk', id: pk.id, by: a.id }]); expect(m.init(a.id, roster(2)).pickups[pk.id][4]).toBe(0); // a late joiner is told it is gone
    const hp = on(m, a, 'health'); m.tick(); m.tick(); expect([a.healthPacks, hp.avail]).toEqual([1, false]); // one pickup is one pack, once
    a.healthPacks = CONFIG.player.maxHealthPacks; const hp2 = on(m, a, 'health'); m.tick(); expect([a.healthPacks, hp2.avail]).toEqual([CONFIG.player.maxHealthPacks, true]);
  });

  it('weapons and grenades wait for the pickup action; the weapon itself is handed over by the weapons system', () => {
    const { m, ps: [a], events } = arena(2, { builtin: ['pickups'] });
    const g = on(m, a, 'grenade'); m.tick(); expect([g.avail, a.grenades]).toEqual([true, 0]);           // not automatic
    m.action(a.id, 'pickup'); expect([g.avail, a.grenades]).toEqual([false, WEAPONS.grenade.pickupReserve]); expect(events).toEqual([{ k: 'pk', id: g.id, by: a.id }]);
    const s = on(m, a, 'smg'); m.action(a.id, 'pickup'); expect([s.avail, a.owned.has('smg')]).toEqual([true, false]); // nobody to hand it over: it stays for someone else
    const both = arena(2, { builtin: ['pickups', 'weapons'] }); const b = both.ps[0]; const s2 = on(both.m, b, 'smg'); both.m.action(b.id, 'pickup');
    expect([s2.avail, b.weapon, b.ammo.smg]).toEqual([false, 'smg', { mag: WEAPONS.smg.pickupMag, reserve: WEAPONS.smg.pickupReserve }]);
  });

  it('one pickup, one taker: the first in roster order; it returns after pickups.respawnSeconds and not sooner', () => {
    const { m, ps: [a, b], events, spot } = arena(2, { builtin: ['pickups'] });
    const pk = on(m, b, 'health'); a.x = b.x; a.z = b.z; m.tick();
    expect([a.healthPacks, b.healthPacks]).toEqual([1, 0]); expect(events).toEqual([{ k: 'pk', id: pk.id, by: a.id }]);
    a.x = b.x = spot.x; a.z = b.z = spot.z; events.length = 0; const ticks = Math.round(CONFIG.pickups.respawnSeconds * CONFIG.tickRate);
    for (let i = 0; i < ticks - 2; i++) m.tick();
    expect(pk.avail).toBe(false); expect(events).toEqual([]);
    for (let i = 0; i < 4; i++) m.tick();
    expect(pk.avail).toBe(true); expect(events).toEqual([{ k: 'pkr', id: pk.id }]);
  });

  it('reach grows with the player, and nothing is picked up from a seat', () => {
    const { m, ps: [a] } = arena(2, { builtin: ['pickups'] }); const pk = m.pickups.find((q) => q.kind === 'health')!;
    a.x = pk.x + reach(a.h) + 0.01; a.z = pk.z; m.tick(); expect(pk.avail).toBe(true);
    setSize(a, heightForKills(4)); a.x = pk.x + reach(a.h) - 0.01; a.vehicle = 0; m.tick(); expect(pk.avail).toBe(true); // in reach now, but sitting in a taxi
    a.vehicle = -1; m.tick(); expect(pk.avail).toBe(false);
  });
});

describe('projectiles alone', () => {
  const range = (ids: SystemId[], n = 2) => { const t = arena(n, { builtin: ids }); for (const p of t.ps) p.maxHp = p.hp = 1e5; return t; };
  const dmgTo = (events: GameEvent[], p: Player) => events.filter((e) => e.k === 'dmg' && e.i === p.id).map((e) => (e.k === 'dmg' ? e.a : 0));

  it('core launches, only the system flies: without it a grenade hangs where it left the hand', () => {
    const { m, ps: [a] } = range([]); a.grenades = 1; a.weapon = 'grenade'; m.fire(a.id, [1, 0, 0]);
    const thrown = { ...m.projectiles[0] }; run(m, 3);
    expect(thrown).toMatchObject({ id: 1, kind: 'grenade', owner: a.id }); expect(m.projectiles).toEqual([thrown]);
  });

  it('a grenade flies an arc, comes to rest and goes off when its fuse runs out: full damage at the body, none at the edge of the blast', () => {
    const { m, ps: [a, b, c, d], events } = range(['projectiles'], 4); const G = WEAPONS.grenade;
    a.grenades = 2; a.weapon = 'grenade'; m.fire(a.id, [0.3, -0.95, 0]);
    const pr = m.projectiles[0]; const x0 = pr.x; let top = pr.y, n = 0;
    expect(m.snapshot().pr).toEqual([[1, 0, +pr.x.toFixed(2), +pr.y.toFixed(2), +pr.z.toFixed(2)]]);  // in the air it is in every snapshot
    for (; n < 64; n++) { m.tick(); top = Math.max(top, pr.y); expect(pr.y).toBeGreaterThanOrEqual(0.02); }
    expect(top).toBeGreaterThan(0.3); expect(pr.x).toBeGreaterThan(x0 + 1); expect(pr.y).toBe(0.02); expect(Math.hypot(pr.vx, pr.vz)).toBeLessThan(0.1); // it bounced up off the road, travelled, and has all but stopped
    expect(m.projectiles.length).toBe(1); expect(events.some((e) => e.k === 'boom')).toBe(false);
    b.x = pr.x + 1; c.x = pr.x + 4; d.x = pr.x + G.blastRadius! + 0.5; for (const p of [b, c, d]) p.z = pr.z;
    while (m.projectiles.length && n < 70) { m.tick(); n++; }
    expect(Math.abs(n - G.fuse! * CONFIG.tickRate)).toBeLessThanOrEqual(1);                              // the fuse, to the tick
    expect(events.filter((e) => e.k === 'boom')).toEqual([{ k: 'boom', x: +pr.x.toFixed(2), y: 0.02, z: +pr.z.toFixed(2), r: G.blastRadius, by: a.id }]);
    const want = (p: Player) => { const gap = Math.max(0, Math.hypot(p.x - pr.x, clamp(pr.y, 0, p.h) - pr.y, p.z - pr.z) - playerRadius(p.h)); return Math.round(G.damage * (1 - gap / G.blastRadius!)); };
    expect(dmgTo(events, b)).toEqual([want(b)]); expect(dmgTo(events, c)).toEqual([want(c)]); expect(dmgTo(events, d)).toEqual([]);
    expect(want(b)).toBeGreaterThan(want(c)); expect(want(c)).toBeGreaterThan(0);
    a.nextFireAt = 0; m.fire(a.id, [1, 0, 0]); expect(m.projectiles[0].id).toBe(2);                     // ids are never reused
  });

  it('a rocket flies straight and goes off on the first character it meets', () => {
    const { m, ps: [a, b], events } = range(['projectiles']);
    a.owned.add('rocket'); a.ammo.rocket = { mag: 1, reserve: 0 }; a.weapon = 'rocket'; setSize(b, heightForKills(4)); b.x = a.x + 9;
    m.fire(a.id, aim(a, b)); const pr = m.projectiles[0]; const from = [pr.x, pr.y, pr.z], dir = [pr.vx, pr.vy, pr.vz]; events.length = 0;
    m.tick(); expect([pr.x, pr.y, pr.z]).toEqual(from.map((v, i) => v + dir[i] / CONFIG.tickRate));    // one tick of straight flight, no gravity
    expect(m.snapshot().pr[0].slice(0, 2)).toEqual([1, 1]);
    run(m, 1);
    expect(m.projectiles).toEqual([]); expect(events.filter((e) => e.k === 'boom').length).toBe(1);
    expect(Math.hypot(pr.x - b.x, pr.z - b.z)).toBeCloseTo(playerRadius(b.h), 6);                       // it stopped on the skin of the target
    expect(dmgTo(events, b)).toEqual([WEAPONS.rocket.damage * Math.sqrt(b.baseH / a.baseH)]);          // full blast, with the bonus against the bigger
  });

  it('a rocket that meets nothing goes off at the end of its range', () => {
    const { m, ps: [a], events } = range(['projectiles']); const R = WEAPONS.rocket;
    a.owned.add('rocket'); a.ammo.rocket = { mag: 1, reserve: 0 }; a.weapon = 'rocket'; m.fire(a.id, [0, 1, 0]); events.length = 0;
    const life = R.range / R.projectileSpeed!; run(m, life - 0.1); expect(m.projectiles.length).toBe(1);
    run(m, 0.2); expect(m.projectiles).toEqual([]);
    const boom = events.find((e) => e.k === 'boom')!; expect(boom.k === 'boom' && boom.y).toBeGreaterThan(R.range * 0.98); expect(events.some((e) => e.k === 'dmg')).toBe(false);
  });
});

describe('rampage alone', () => {
  /** A giant with a tiny player under its feet (kept there: the victim is moved along). `step` walks the giant one tick. */
  const over = (ids: SystemId[]) => {
    const { m, ps: [a, b], events } = arena(2, { builtin: ids });
    setSize(a, heightForKills(4)); b.maxHp = b.hp = 1e6;
    let seq = 0; const step = (my = 1) => { b.x = a.x; b.z = a.z; m.queueInput(a.id, { ...emptyInput(++seq), my, yaw: EAST }); m.tick(); };
    const stomps = () => events.filter((e) => e.k === 'dmg' && e.i === b.id);
    return { m, a, b, step, stomps };
  };

  it('a walking giant stomps the small under its feet: stomp.damage scaled by its size, once per stomp.interval', () => {
    const { a, b, step, stomps } = over(['rampage']);
    step(); expect(stomps()).toEqual([{ k: 'dmg', i: b.id, by: a.id, a: CONFIG.stomp.damage * 16, hp: 1e6 - CONFIG.stomp.damage * 16 }]);
    for (let i = 1; i < CONFIG.stomp.interval * CONFIG.tickRate * 2; i++) step();
    expect(stomps().length).toBe(2);                                                                    // a second of walking on the same victim: two stomps, not thirty
  });

  it('standing still, or over someone not small enough, does nothing; neither does a match without the system', () => {
    const still = over(['rampage']); for (let i = 0; i < 20; i++) still.step(0); expect(still.stomps()).toEqual([]);
    const close = over(['rampage']); setSize(close.b, close.a.h / CONFIG.stomp.ratio + 0.01); for (let i = 0; i < 20; i++) close.step(); expect(close.stomps()).toEqual([]);
    setSize(close.b, close.a.h / CONFIG.stomp.ratio); close.step(); expect(close.stomps().length).toBe(1);
    const off = over([]); for (let i = 0; i < 20; i++) off.step(); expect(off.stomps()).toEqual([]);
  });
});

describe('bots alone', () => {
  const withBot = (ids: SystemId[]) => {
    const r = roster(2); r[1].bot = true; const w = world();
    const m = new Match(w, r, { seed: 7, builtin: ids }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
    const [human, bot] = [...m.players.values()]; const s = openSpot(w);
    human.x = s.x; human.z = s.z; bot.x = s.x + 8; bot.z = s.z;
    return { m, human, bot, events };
  };
  const apart = (a: Player, b: Player) => Math.hypot(a.x - b.x, a.z - b.z);

  it('a bot gets exactly one command of its own every tick, whatever was in its queue; a human gets none', () => {
    const { m, human, bot } = withBot(['bots']);
    for (let seq = 50; seq < 55; seq++) bot.queue.push(emptyInput(seq));
    m.tick(); expect([bot.lastSeq, bot.queue.length]).toEqual([1, 0]);
    run(m, 1); expect([bot.lastSeq, human.lastSeq]).toEqual([31, 0]);
  });

  it('it walks at the nearest opponent and opens fire through the same door as a client; without the system it does nothing', () => {
    const { m, human, bot, events } = withBot(['bots']); const d0 = apart(human, bot);
    run(m, 1); expect(apart(human, bot)).toBeLessThan(d0 - 0.5); expect(events.some((e) => e.k === 'shot')).toBe(false); // the first shot waits
    run(m, 1); expect(events.some((e) => e.k === 'shot' && e.i === bot.id)).toBe(true); expect(bot.ammo.pistol.mag).toBeLessThan(WEAPONS.pistol.magazine);
    const off = withBot([]); run(off.m, 2); expect([off.bot.lastSeq, apart(off.human, off.bot)]).toEqual([0, 8]); expect(off.events).toEqual([]);
  });
});
