import { describe, it, expect, onTestFinished } from 'vitest';
import { CONFIG } from '@dr/shared';
import { SYSTEMS, SystemRegistry, inertServices, type MatchSystem, type MatchHost, type DamageCtx, type KillCtx, type VehicleBody, type HookName } from '../src/gameplay/system';
import type { Player } from '../src/gameplay/match';
import { arena } from './helpers';

const host = {} as MatchHost; const P = {} as Player;

describe('SystemRegistry', () => {
  it('the order table has no repeats and names every planned system', () => {
    expect(new Set(SYSTEMS).size).toBe(SYSTEMS.length); expect(SYSTEMS.length).toBe(23);
    for (const id of ['movement', 'vehicles', 'heli', 'items', 'wounds', 'economy', 'light', 'replay', 'scenes', 'bag']) expect(SYSTEMS).toContain(id);
    // orders the contract relies on: v1 per-player work (reload, auto-pickup, stomp) and v1 whole-roster phases keep their sequence when they move into systems
    const at = (id: string) => SYSTEMS.indexOf(id as never);
    expect(at('bots')).toBe(0); expect(at('weapons')).toBeLessThan(at('pickups')); expect(at('pickups')).toBeLessThan(at('rampage'));
    expect(at('vehicles')).toBeLessThan(at('projectiles')); expect(at('projectiles')).toBeLessThan(at('pickups'));
    expect(at('vehicles')).toBeLessThan(at('heli')); expect(at('heli')).toBeLessThan(at('seats')); // `move`: seat 0 of a chassis, the pilot, then every other seat
    expect(at('channel')).toBeLessThan(at('bag')); expect(at('vehicles')).toBeLessThan(at('knockdown')); // strikes read the poses the vehicles just reached
  });
  it('runs hooks in SYSTEMS order whatever the registration order', () => {
    const log: string[] = []; const mk = (id: MatchSystem['id']): MatchSystem => ({ id, tick: () => { log.push(id); } });
    const r = new SystemRegistry().add(mk('light')).add(mk('wounds')).add(mk('bots')).add(mk('movement'));
    expect(r.ids()).toEqual(['bots', 'movement', 'wounds', 'light']);
    r.run('tick', host); expect(log).toEqual(['bots', 'movement', 'wounds', 'light']);
    r.run('preTick', host); expect(log.length).toBe(4); // systems without the hook are skipped
    expect(r.get('wounds')?.id).toBe('wounds'); expect(r.get('heli')).toBeUndefined();
  });
  it('rejects duplicates and ids that are not in the table', () => {
    const r = new SystemRegistry().add({ id: 'items' });
    expect(() => r.add({ id: 'items' })).toThrow('system registered twice: items');
    expect(() => r.add({ id: 'nope' as never })).toThrow('unknown system id: nope'); expect(r.ids()).toEqual(['items']);
  });
  it('first() stops at the first system that handles it; allow() asks everyone and any veto wins', () => {
    const log: string[] = [];
    const r = new SystemRegistry()
      .add({ id: 'seats', onAction: (_m, _p, a) => { log.push('seats:' + a); return a === 'seat'; }, allowFire: () => { log.push('seats?'); } })
      .add({ id: 'economy', onAction: (_m, _p, a) => { log.push('economy:' + a); return a === 'buy' || a === 'seat'; }, allowFire: () => { log.push('economy?'); return true; } })
      .add({ id: 'channel', allowFire: () => { log.push('channel?'); return false; } });
    expect(r.first('onAction', host, P, 'seat', 3, -1)).toBe(true); expect(log).toEqual(['seats:seat']);
    log.length = 0; expect(r.first('onAction', host, P, 'buy', 1, 2)).toBe(true); expect(log).toEqual(['seats:buy', 'economy:buy']);
    log.length = 0; expect(r.first('onAction', host, P, 'dance', 0, 0)).toBe(false);
    log.length = 0; expect(r.allow('allowFire', host, P)).toBe(false); expect(log).toEqual(['channel?', 'seats?', 'economy?']); // order: channel is before seats in SYSTEMS
    r.off.add('channel'); expect(r.allow('allowFire', host, P)).toBe(true); // undefined and true both allow
  });
  it('passes arguments through and keeps `this`; systems can change a context object in turn', () => {
    const d = { amount: 100, absorbed: 0 } as DamageCtx;
    const shield = { id: 'effects' as const, left: 30, modifyDamage(_m: MatchHost, c: DamageCtx) { const a = Math.min(this.left, c.amount); this.left -= a; c.amount -= a; c.absorbed += a; } };
    const r = new SystemRegistry().add({ id: 'wounds', modifyDamage: (_m, c) => { c.amount *= 0.5; } }).add(shield);
    r.run('modifyDamage', host, d); expect(d).toMatchObject({ amount: 35, absorbed: 30 }); expect(shield.left).toBe(0); // effects (shield) runs before wounds
  });
  it('per-player hooks and the command owner: move() is exclusive, onInput and playerPre / playerPost reach everyone', () => {
    const log: string[] = []; const inp = { seq: 7 } as never; let seat = 1;
    const r = new SystemRegistry()
      .add({ id: 'seats', move: () => { log.push('seats'); return seat > 0; }, playerPost: () => { log.push('post:seats'); } })
      .add({ id: 'vehicles', move: () => { log.push('vehicles'); return seat === 0; }, onInput: () => { log.push('in:vehicles'); } })
      .add({ id: 'bots', playerPre: () => { log.push('pre:bots'); }, onInput: () => { log.push('in:bots'); } })
      .add({ id: 'rampage', playerPost: () => { log.push('post:rampage'); } }).add({ id: 'weapons', playerPost: () => { log.push('post:weapons'); } });
    r.run('playerPre', host, P); r.run('onInput', host, P, inp); expect(r.first('move', host, P, inp)).toBe(true); r.run('playerPost', host, P);
    expect(log).toEqual(['pre:bots', 'in:bots', 'in:vehicles', 'vehicles', 'seats', 'post:weapons', 'post:seats', 'post:rampage']); // a passenger: seats owns the command and nothing moves
    log.length = 0; seat = 0; expect(r.first('move', host, P, inp)).toBe(true); expect(log).toEqual(['vehicles']);              // the driver: one chassis step per command
    r.off.add('vehicles'); r.off.add('seats'); expect(r.first('move', host, P, inp)).toBe(false);                                // nobody: core steps the character
  });
  it('fire: onFire owns a shot exclusively, afterFire and onDestroy reach every system, hidePlayer is first-true', () => {
    const log: string[] = []; let gunner = true;
    const r = new SystemRegistry()
      .add({ id: 'light', afterFire: (_m, _p, w) => { log.push('light:' + w); }, onDestroy: (_m, b) => { log.push('light:b' + b); }, hidePlayer: () => true })
      .add({ id: 'items', onFire: () => { log.push('items?'); return false; }, onDestroy: (_m, b) => { log.push('items:b' + b); } })
      .add({ id: 'heli', onFire: (_m, _p, d) => { log.push('heli:' + d[1]); return gunner; } })
      .add({ id: 'channel', afterFire: () => { log.push('channel'); } });
    expect(r.first('onFire', host, P, [0, -1, 0], 0.1)).toBe(true); expect(log).toEqual(['heli:-1']); // heli is before items: the turret takes a gunner's shot
    log.length = 0; gunner = false; expect(r.first('onFire', host, P, [0, 0, 1], 0)).toBe(false); expect(log).toEqual(['heli:0', 'items?']); // nobody owns it: core fires the held weapon
    log.length = 0; r.run('afterFire', host, P, -8, 0, 60, 0); r.run('onDestroy', host, 12, null); expect(log).toEqual(['channel', 'light:-8', 'items:b12', 'light:b12']);
    expect(r.first('hidePlayer', host, P, P)).toBe(true); r.off.add('light'); expect(r.first('hidePlayer', host, P, P)).toBe(false);
    const names: HookName[] = ['playerPre', 'move', 'playerPost', 'onFire', 'afterFire', 'onDestroy', 'hidePlayer']; expect(names.length).toBe(7);
  });
  it('a kill context lets a system delay the respawn; a damage context says where it came from and whether it is exact', () => {
    const k = { credits: 1, money: 0, respawnExtra: 0 } as KillCtx;
    const r = new SystemRegistry().add({ id: 'replay', onKill: (_m, c) => { c.respawnExtra = Math.max(c.respawnExtra, 5); } }).add({ id: 'smoking', onKill: (_m, c) => { c.credits += 1; } });
    r.run('onKill', host, k); expect(k).toMatchObject({ credits: 2, respawnExtra: 5 });
    const d = { amount: 60, absorbed: 0, exact: true, sx: 3, sz: 4 } as DamageCtx; let knockedFrom = '';
    const r2 = new SystemRegistry().add({ id: 'effects', modifyDamage: (_m, c) => { if (!c.exact) c.amount *= 3; } }).add({ id: 'knockdown', onDamage: (_m, c) => { knockedFrom = `${c.sx},${c.sz}`; } });
    r2.run('modifyDamage', host, d); expect(d.amount).toBe(60); expect(knockedFrom).toBe(''); // alcohol multiplies weapon hits only: a strike capped at a share of max health stays capped
    r2.run('onDamage', host, d); expect(knockedFrom).toBe('3,4');                              // the knock is away from the source point, not from the attacker
    const shot = { ...d, exact: false }; r2.run('modifyDamage', host, shot); expect(shot.amount).toBe(180);
  });
  it('a switched-off system is skipped by every runner', () => {
    let n = 0; const r = new SystemRegistry().add({ id: 'loot', tick: () => { n++; }, onDebug: () => true }); r.off.add('loot');
    r.run('tick', host); expect(n).toBe(0); expect(r.first('onDebug', host, P, 'crate', 0, 0, 0)).toBe(false);
    r.off.delete('loot'); r.run('tick', host); expect(n).toBe(1);
  });
  it('a system added after a hook has already run is called from then on, at its place in the order, by every runner', () => {
    const log: string[] = []; const mk = (id: MatchSystem['id']): MatchSystem => ({ id, tick: () => { log.push(id); }, allowFire: () => { log.push(id); return true; }, onFire: () => { log.push(id); return false; } });
    const r = new SystemRegistry().add(mk('rampage'));
    r.run('tick', host); r.allow('allowFire', host, P); r.first('onFire', host, P, [0, 0, 1], 0); expect(log).toEqual(['rampage', 'rampage', 'rampage']);
    r.add(mk('bots')); log.length = 0;
    r.run('tick', host); r.allow('allowFire', host, P); r.first('onFire', host, P, [0, 0, 1], 0); expect(log).toEqual(['bots', 'rampage', 'bots', 'rampage', 'bots', 'rampage']);
  });
});

describe('Services', () => {
  it('defaults are inert: every feature reads as "off" when its system is absent', () => {
    const s = inertServices(); const p = {} as Player;
    expect(s.knock(p, 1, 0, 30, 0, -1)).toBe(false); expect(s.startChannel(p, 0, 90, { done: () => {} })).toBe(false); expect(s.channelOf(p)).toBe(-1);
    expect(s.effectLevel(p, 0)).toBe(0); expect(s.addMoney(p, 50)).toBe(0); expect(s.spawnItem({ k: 0, s: 0, x: 0, y: 0, z: 0, yw: 0 })).toBe(-1);
    expect(s.disarm(p, null)).toBe(false); expect(s.spawnVehicle(1, 0, 0, 0, 0)).toBe(-1); expect(s.illumination(p)).toBe(1); expect(s.canSee(p, p)).toBe(true);
    expect(() => { s.cancelChannel(p, 'hit'); s.addEffect(p, 0, 10, 1); s.wound(p, 1, null); s.eject(p, true); s.unseat(p); s.expose(p, 12); s.setHeightMult(p, 2); }).not.toThrow();
    // no bag, no weapons system: nothing can be counted, added or taken, so "give before take" can never lose or duplicate an item
    expect(s.bagCount(p, 0)).toBe(0); expect(s.bagAdd(p, 0, 3)).toBe(0); expect(s.bagTake(p, 0, 1)).toBe(false); expect(s.giveWeapon(p, 1, 8, 16)).toBe(false); expect(s.takeWeapon(p)).toBeNull();
    const body = {} as VehicleBody; expect(s.vehicleBody({} as never, body)).toBe(false); expect(s.damageVehicle(0, 50, null, -8, 0, 60, 0)).toBe(0);
    expect(inertServices()).not.toBe(s);
  });
  it('the fields systems add to Player and Vehicle are optional: a match with every switch off never sets them', () => {
    const features = { ...CONFIG.features }; onTestFinished(() => { Object.assign(CONFIG.features, features); });
    for (const k of Object.keys(CONFIG.features) as (keyof typeof CONFIG.features)[]) CONFIG.features[k] = false;
    const { m, ps } = arena(2);
    expect(ps[0].seat).toBeUndefined(); expect(ps[0].y).toBeUndefined(); expect(ps[0].hMult).toBeUndefined(); expect(ps[0].owed).toBeUndefined();
    expect(m.vehicles[0].kind).toBeUndefined(); expect(m.vehicles[0].seats).toBeUndefined(); expect(m.vehicles[0].gone).toBeUndefined();
    expect(m.vehicles.every((v, i) => v.id === i)).toBe(true); // ids are array indices: the tombstone rule keeps it that way
    const snap = m.snapshot(); expect(Object.keys(snap)).toEqual(['t', 'time', 'p', 'v', 'pr']);
    expect(Object.keys(snap.v[0])).toEqual(['i', 'x', 'z', 'yw', 'sp', 'f', 'dr']); expect('m' in snap.p[0] || 'fx' in snap.p[0] || 'se' in snap.p[0]).toBe(false);
  });
});
