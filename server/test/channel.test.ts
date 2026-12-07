/**
 * Migration step S6: the channel system (server/src/gameplay/systems/channel.ts), driven the way its callers will
 * drive it: through m.services, real shots, real damage and the `cancel` action. Owns the proof of the timing (whole
 * ticks, exact), of every way a channel ends and that each ends it exactly once, and of give before take.
 * 'sprint', 'roll' and 'knock' are read from the movement state stepPlayer2 will write (Build 2): until it runs
 * these tests set that state by hand, which is the only part of this file that is not the real game.
 */
import { describe, it, expect } from 'vitest';
import { CHANNEL_KINDS, CONFIG, DENY, INV_KINDS, MM, MODE, WEAPON_ORDER, emptyInput, secToTicks, type GameEvent, type ServerMsg } from '@dr/shared';
import type { Match, MatchOpts, Player } from '../src/gameplay/match';
import type { ChannelOpts } from '../src/gameplay/system';
import { INTERRUPTS } from '../src/gameplay/systems/channel';
import { arena, aim, run, eliminate, recorder } from './helpers';

const BANDAGE = CHANNEL_KINDS.indexOf('bandage'), DEPLOY = CHANNEL_KINDS.indexOf('deploy'), KIT = INV_KINDS.indexOf('kitCar');
const N = 30;
type Ev<K extends GameEvent['k']> = Extract<GameEvent, { k: K }>;
const of = <K extends GameEvent['k']>(events: GameEvent[], k: K) => events.filter((e): e is Ev<K> => e.k === k);
const ch = (m: Match, p: Player) => m.snapshot().p.find((s) => s.i === p.id)!.ch;
/** A match of two on foot, and a channel-starter that records the tick each done() ran at. */
function setup(opts: MatchOpts = {}) {
  const t = arena(2, opts); const [a, b] = t.ps; const done: number[] = [];
  const start = (o: Partial<ChannelOpts> = {}, p = a, kind = BANDAGE, ticks = N) => t.m.services.startChannel(p, kind, ticks, { done: () => { done.push(t.m.tickN); }, ...o });
  return { ...t, a, b, S: t.m.services, done, start };
}
type T = ReturnType<typeof setup>;
const ticks = (m: Match, n: number) => { for (let i = 0; i < n; i++) m.tick(); };

describe('channel: timing', () => {
  it('the bandage is exactly 90 ticks and the deploy 45', () => {
    expect(secToTicks(CONFIG.wounds.bandage.seconds)).toBe(90); expect(secToTicks(CONFIG.deploy.seconds)).toBe(45);
  });

  it.each([1, 2, secToTicks(CONFIG.deploy.seconds), secToTicks(CONFIG.wounds.bandage.seconds)])('a channel of %i ticks completes on exactly that tick after its start, once', (n) => {
    const { m, a, events, S, done, start } = setup();
    ticks(m, 7); const T0 = m.tickN; events.length = 0;                                               // not at tick 0: the count runs from the start
    expect(start({}, a, BANDAGE, n)).toBe(true);
    expect(events).toEqual([{ k: 'chan', i: a.id, c: BANDAGE, t: n }]); expect(S.channelOf(a)).toBe(BANDAGE); expect(ch(m, a)).toEqual([BANDAGE, n]);
    for (let i = 1; i < n; i++) { m.tick(); expect(ch(m, a)).toEqual([BANDAGE, n - i]); }             // counts down in whole ticks, on the wire too
    expect(done).toEqual([]); expect(S.channelOf(a)).toBe(BANDAGE); expect(of(events, 'chanx')).toEqual([]);
    m.tick();
    expect(done).toEqual([T0 + n]); expect(S.channelOf(a)).toBe(-1); expect(ch(m, a)).toBeUndefined();
    expect(of(events, 'chanx')).toEqual([{ k: 'chanx', i: a.id, c: BANDAGE, ok: 1 }]);
    run(m, 2); expect(done.length).toBe(1); expect(of(events, 'chan').length + of(events, 'chanx').length).toBe(2); // nothing fires twice
  });

  it('inside done() the channel is already over: channelOf says idle, nothing is on the wire, and a cancel from there cannot add a second chanx', () => {
    const { m, a, events, S } = setup(); const seen: unknown[] = [];
    S.startChannel(a, BANDAGE, 2, { done: (p) => { seen.push(S.channelOf(p), ch(m, p)); S.cancelChannel(p, 'crate gone'); } });
    ticks(m, 2);
    expect(seen).toEqual([-1, undefined]); expect(of(events, 'chanx')).toEqual([{ k: 'chanx', i: a.id, c: BANDAGE, ok: 1 }]);
  });

  it('a start in the middle of a tick (a bot acting in its turn) counts the same ticks', () => {
    const at: number[] = []; let go = true;
    const { m } = setup({ systems: [recorder('effects', [], { playerPre: (h, p) => { if (go && p.id === 0) { go = false; h.services.startChannel(p, DEPLOY, 5, { done: () => { at.push(h.tickN); } }); } } })] });
    m.tick(); const T0 = m.tickN; expect(at).toEqual([]);
    ticks(m, 4); expect(at).toEqual([]); m.tick(); expect(at).toEqual([T0 + 5]);
  });

  it('while it runs the player is rooted or slowed through the compose rule, and never after', () => {
    const { m, a, S, start } = setup({ systems: [recorder('effects', [], { preTick: (h) => { for (const p of h.players.values()) p.spd *= 0.9; } })] });
    const mv = () => m.snapshotFor(a.id).me!.mv!;                                                     // packMove: spd at 12, mods at 13
    start({ rooted: true, speedMult: 0.5 }, a, BANDAGE, 3);
    m.tick(); expect(a.mods & MM.rooted).toBe(MM.rooted); expect(a.spd).toBeCloseTo(0.45, 12); expect([mv()[12], mv()[13]]).toEqual([a.spd, a.mods]);
    m.tick(); expect(a.mods & MM.rooted).toBe(MM.rooted);
    m.tick(); expect(S.channelOf(a)).toBe(-1); expect(a.mods & MM.rooted).toBe(0); expect(a.spd).toBeCloseTo(0.9, 12); // done ran at the start of this tick: it is a free one
    start({}, a, BANDAGE, 3); m.tick(); expect(a.mods & MM.rooted).toBe(0); expect(a.spd).toBeCloseTo(0.9, 12);       // a channel that asks for neither changes neither
  });

  it('two channels that complete on the same tick run their done() in roster order, whoever started first', () => {
    const { m, a, b, S } = setup(); const order: number[] = [];
    S.startChannel(b, BANDAGE, 4, { done: (p) => { order.push(p.id); } }); S.startChannel(a, BANDAGE, 4, { done: (p) => { order.push(p.id); } });
    ticks(m, 4); expect(order).toEqual([a.id, b.id]);
  });
});

describe('channel: starting', () => {
  it('a second start while busy is refused and leaves the first alone; done() cannot start the next one either', () => {
    const { m, a, b, events, S, done, start } = setup(); let inner: boolean | null = null;
    expect(start({ done: () => { inner = start(); done.push(m.tickN); } }, a, BANDAGE, 10)).toBe(true); events.length = 0;
    ticks(m, 4);
    expect(start({}, a, DEPLOY, 3)).toBe(false); expect(S.channelOf(a)).toBe(BANDAGE); expect(ch(m, a)).toEqual([BANDAGE, 6]); expect(of(events, 'chan')).toEqual([]);
    expect(start({}, b, DEPLOY, 3)).toBe(true);                                                       // one per PLAYER: somebody else is free
    ticks(m, 6);
    expect(done).toEqual([7, 10]); expect(inner).toBe(false);                                         // b's at tick 4 + 3, a's at 10; a's own done() was told no
    expect(of(events, 'chanx')).toEqual([{ k: 'chanx', i: b.id, c: DEPLOY, ok: 1 }, { k: 'chanx', i: a.id, c: BANDAGE, ok: 1 }]);
    expect(start()).toBe(true);                                                                       // and free again afterwards
  });

  it('refuses the dead, the disconnected, an unknown kind and a length that is not a whole tick count of 1 or more', () => {
    const { m, a, events, S, start } = setup(); events.length = 0;
    for (const kind of [-1, CHANNEL_KINDS.length, 1.5, NaN]) expect(start({}, a, kind)).toBe(false);
    for (const n of [0, -3, 2.5, NaN, Infinity]) expect(start({}, a, BANDAGE, n)).toBe(false);
    a.connected = false; expect(start()).toBe(false); a.connected = true;
    a.alive = false; expect(start()).toBe(false); a.alive = true;
    expect(events).toEqual([]); expect(S.channelOf(a)).toBe(-1);
    expect(start({}, a, CHANNEL_KINDS.length - 1, 1)).toBe(true);                                     // the last kind of the table and one tick are fine
    m.tick(); expect(of(events, 'chanx')).toEqual([{ k: 'chanx', i: a.id, c: CHANNEL_KINDS.length - 1, ok: 1 }]);
  });

  it('refuses a start while one of its own interrupt causes already holds, and only then', () => {
    const { a, start, S } = setup();
    a.sprintT = 5; expect(start({ interrupt: ['sprint'] })).toBe(false); expect(start({ interrupt: ['roll', 'knock'] })).toBe(true); S.cancelChannel(a, 'cancel'); a.sprintT = 0;
    for (const mode of [MODE.roll, MODE.dive]) { a.mode = mode; expect(start({ interrupt: ['roll'] })).toBe(false); expect(start({ interrupt: ['knock', 'sprint'] })).toBe(true); S.cancelChannel(a, 'cancel'); }
    for (const mode of [MODE.down, MODE.getup, MODE.stun, MODE.ko]) { a.mode = mode; expect(start({ interrupt: ['knock'] })).toBe(false); expect(start({ interrupt: ['roll', 'sprint'] })).toBe(true); S.cancelChannel(a, 'cancel'); }
    a.mode = MODE.normal; expect(start({ interrupt: INTERRUPTS })).toBe(true);
  });
});

/** What makes each cause true in the game. `now`: the channel ends inside the call, not at the next tick. */
const CAUSES: Record<string, { now?: true; make(t: T): void }> = {
  sprint: { make: ({ a }) => { a.sprintT = 3; } },
  roll: { make: ({ a }) => { a.mode = MODE.roll; a.mt = 9; } },
  knock: { make: ({ a }) => { a.mode = MODE.down; a.mt = 20; } },
  seat: { make: ({ m, a }) => m.debug(a.id, 'seat', a.id, 0) },
  weapon: { make: ({ m, a }) => m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('blade')) },
  fire: { now: true, make: ({ m, a, b }) => m.fire(a.id, aim(a, b)) },
  hit: { now: true, make: ({ m, a, b }) => m.fire(b.id, aim(b, a)) },
};

describe('channel: interrupts', () => {
  it('the table below covers every cause a channel can list', () => { expect(Object.keys(CAUSES).sort()).toEqual([...INTERRUPTS].sort()); });

  it.each(INTERRUPTS)('%s cancels a channel that lists it: one chanx with ok 0, no done()', (cause) => {
    const t = setup(); const { m, a, events, S, done, start } = t;
    expect(start({ interrupt: [cause] })).toBe(true); ticks(m, 3); events.length = 0;
    CAUSES[cause].make(t);
    if (CAUSES[cause].now) expect(S.channelOf(a)).toBe(-1); else { expect(S.channelOf(a)).toBe(BANDAGE); m.tick(); }
    expect(S.channelOf(a)).toBe(-1); expect(ch(m, a)).toBeUndefined();
    expect(of(events, 'chanx')).toEqual([{ k: 'chanx', i: a.id, c: BANDAGE, ok: 0 }]);
    ticks(m, N + 5); expect(done).toEqual([]); expect(of(events, 'chanx').length).toBe(1);            // gone for good: no late completion, no second report
  });

  it.each(INTERRUPTS)('%s leaves a channel that does not list it running to its end', (cause) => {
    const t = setup(); const { m, a, b, events, S, done, start } = t; b.maxHp = b.hp = 1e6; a.maxHp = a.hp = 1e6;
    expect(start({ interrupt: INTERRUPTS.filter((c) => c !== cause) })).toBe(true); ticks(m, 3); events.length = 0;
    CAUSES[cause].make(t); m.tick();
    expect(S.channelOf(a)).toBe(BANDAGE); expect(of(events, 'chanx')).toEqual([]);
    if (cause === 'hit') expect(a.hp).toBeLessThan(1e6);                                               // the hit landed all the same
    if (cause === 'fire') expect(of(events, 'shot')).toEqual([]);                                      // committed: the trigger does nothing
    if (cause === 'seat') { expect(a.vehicle).toBe(a.id); m.action(a.id, 'exit'); }                    // back out, or the v1 taxi holds the tick loop's `exit` below
    ticks(m, N); expect(done).toEqual([N]); expect(of(events, 'chanx')).toEqual([{ k: 'chanx', i: a.id, c: BANDAGE, ok: 1 }]);
  });

  it('a channel without `fire` among its interrupts blocks the trigger until it ends; one with it lets the shot out and ends', () => {
    const { m, a, b, events, start } = setup(); b.maxHp = b.hp = 1e6; const mag = a.ammo.pistol.mag;
    start({ interrupt: ['hit'] }); events.length = 0;
    m.fire(a.id, aim(a, b)); expect(events).toEqual([]); expect(a.ammo.pistol.mag).toBe(mag);          // not even the click
    m.action(a.id, 'cancel'); m.fire(a.id, aim(a, b)); expect(of(events, 'shot').length).toBe(1); expect(a.ammo.pistol.mag).toBe(mag - 1);
    run(m, 1); start({ interrupt: ['fire'] }); events.length = 0;
    m.fire(a.id, aim(a, b)); expect(events.map((e) => e.k)).toEqual(['shot', 'dmg', 'chanx']);          // the shot is resolved first, then the channel hears of it
  });

  it('a request that leaves no shot (the fire interval, an empty magazine) does not interrupt', () => {
    const { m, a, b, events, S, start } = setup(); b.maxHp = b.hp = 1e6;
    m.fire(a.id, aim(a, b)); start({ interrupt: ['fire'] }, a, BANDAGE, 400); events.length = 0;
    m.fire(a.id, aim(a, b)); expect(events).toEqual([]); expect(S.channelOf(a)).toBe(BANDAGE);         // too soon after the last shot: refused by core, nothing left the weapon
    run(m, 1); a.ammo.pistol.mag = 0; a.ammo.pistol.reserve = 0;
    m.fire(a.id, aim(a, b)); expect(events).toEqual([{ k: 'snd', s: 'empty', i: a.id }]); expect(S.channelOf(a)).toBe(BANDAGE); // click
  });

  it('seat: getting out of the vehicle it started in, and changing weapon by any road, both count', () => {
    const { m, a, S, start } = setup();
    m.debug(a.id, 'seat', a.id, 0); expect(a.vehicle).toBe(a.id);
    start({ interrupt: ['seat'] }); ticks(m, 2); expect(S.channelOf(a)).toBe(BANDAGE);                 // sitting in a taxi is not a change
    m.action(a.id, 'exit'); m.tick(); expect(S.channelOf(a)).toBe(-1);
    start({ interrupt: ['weapon'] }); S.giveWeapon(a, WEAPON_ORDER.indexOf('smg'), 24, 24);            // a picked-up weapon is drawn at once
    expect(a.weapon).toBe('smg'); m.tick(); expect(S.channelOf(a)).toBe(-1);
  });

  it('hitFrac: only a hit of at least that share of max health cancels, and what an overshield took counts', () => {
    const shield = { on: false };
    const { m, a, b, S, start } = setup({ systems: [recorder('effects', [], { modifyDamage: (_m, d) => { if (shield.on) { d.absorbed = d.amount; d.amount = 0; d.shield = 50; } } })] });
    const hit = () => { run(m, 0.4); m.fire(b.id, aim(b, a)); };                                       // a pistol shot between equals: 20 of 100
    start({ interrupt: ['hit'], hitFrac: 0.21 }); hit(); expect(a.hp).toBe(80); expect(S.channelOf(a)).toBe(BANDAGE);
    S.cancelChannel(a, 'cancel'); start({ interrupt: ['hit'], hitFrac: 0.2 }); hit(); expect(a.hp).toBe(60); expect(S.channelOf(a)).toBe(-1);
    shield.on = true; start({ interrupt: ['hit'], hitFrac: 0.2 }); hit(); expect(a.hp).toBe(60); expect(S.channelOf(a)).toBe(-1); // all absorbed, still a hit of 20 %
    start({ interrupt: ['hit'] }); a.protectedUntil = m.time + 5; hit(); expect(S.channelOf(a)).toBe(BANDAGE); // spawn protection: no damage, no hit
  });

  it('cancelChannel: an interrupt cause only counts when listed, any other word always does, and nothing happens when idle', () => {
    const { a, events, S, start } = setup();
    S.cancelChannel(a, 'cancel'); S.cancelChannel(a, 'knock'); expect(events).toEqual([]);
    start({ interrupt: ['knock'] }); events.length = 0;
    for (const c of INTERRUPTS) if (c !== 'knock') S.cancelChannel(a, c);
    expect(S.channelOf(a)).toBe(BANDAGE); expect(events).toEqual([]);
    S.cancelChannel(a, 'knock'); expect(events).toEqual([{ k: 'chanx', i: a.id, c: BANDAGE, ok: 0 }]);
    for (const word of ['cancel', 'taken', 'death', 'gone']) { start(); S.cancelChannel(a, word); expect(S.channelOf(a)).toBe(-1); }
    S.cancelChannel(a, 'taken'); expect(of(events, 'chanx').length).toBe(5);
  });

  it('the `cancel` action stops the channel, is the channel system\'s alone, and is nothing when idle', () => {
    const log: string[] = [];
    const { m, a, events, S, start } = setup({ systems: [recorder('weapons', log, {}, ['onAction'])] });
    start(); events.length = 0; log.length = 0;
    m.action(a.id, 'cancel'); expect(S.channelOf(a)).toBe(-1); expect(events).toEqual([{ k: 'chanx', i: a.id, c: BANDAGE, ok: 0 }]);
    m.action(a.id, 'cancel'); expect(events.length).toBe(1); expect(log).toEqual([]);                  // never passed down the order
    m.action(a.id, 'reload'); expect(log).toEqual(['weapons.onAction']);                               // every other action is
  });
});

describe('channel: give before take', () => {
  /** A deploy as Build 3 will write it: nothing leaves the bag before the vehicle exists. */
  const deploy = (t: T, denied: ServerMsg[]) => {
    t.m.onPrivate = (_id, msg) => denied.push(msg);
    return t.S.startChannel(t.a, DEPLOY, 6, { rooted: true, interrupt: ['hit', 'knock'], done: (p) => {
      if (t.S.bagCount(p, KIT) < 1) return false;
      if (t.S.spawnVehicle(1, p.x, 0, p.z - 5, p.yaw) < 0) { t.m.emitTo(p.id, { k: 'deny', a: 'item', r: DENY.indexOf('occupied') }); return false; }
      t.S.bagTake(p, KIT, 1);
    } });
  };

  it('done() returning false: the kit is still in the bag, the caller\'s deny went out, chanx says ok 0', () => {
    const t = setup(); const { m, a, events, S } = t; const denied: ServerMsg[] = [];
    expect(S.bagAdd(a, KIT, 1)).toBe(1); events.length = 0;
    S.spawnVehicle = () => -1;                                                                          // the spot is refused (as the inert service, or the vehicles system finding it occupied)
    expect(deploy(t, denied)).toBe(true); ticks(m, 6);
    expect(S.bagCount(a, KIT)).toBe(1); expect(m.vehicles.length).toBe(2);
    expect(denied).toEqual([{ t: 'ev', e: { k: 'deny', a: 'item', r: DENY.indexOf('occupied') } }]);
    expect(of(events, 'chanx')).toEqual([{ k: 'chanx', i: a.id, c: DEPLOY, ok: 0 }]);
  });

  it('done() succeeding: the kit is taken only after the vehicle exists; an interrupted deploy costs nothing', () => {
    const t = setup(); const { m, a, b, events, S } = t; const made: number[] = []; let bagAtSpawn = -1;
    S.spawnVehicle = (kind) => { bagAtSpawn = S.bagCount(a, KIT); made.push(kind); return 7; };
    S.bagAdd(a, KIT, 1);
    deploy(t, []); ticks(m, 3); m.fire(b.id, aim(b, a));                                               // shot while deploying
    expect(of(events, 'chanx')).toEqual([{ k: 'chanx', i: a.id, c: DEPLOY, ok: 0 }]); ticks(m, 6);
    expect([S.bagCount(a, KIT), made.length]).toEqual([1, 0]);
    events.length = 0; deploy(t, []); ticks(m, 6);
    expect(made).toEqual([1]); expect(bagAtSpawn).toBe(1); expect(S.bagCount(a, KIT)).toBe(0);
    expect(of(events, 'chanx')).toEqual([{ k: 'chanx', i: a.id, c: DEPLOY, ok: 1 }]);
    events.length = 0; deploy(t, []); ticks(m, 6); expect(made.length).toBe(1);                        // validated AGAIN at the end: the bag is empty now
    expect(of(events, 'chanx')).toEqual([{ k: 'chanx', i: a.id, c: DEPLOY, ok: 0 }]);
  });
});

describe('channel: death and leaving', () => {
  it('a lethal hit ends it before the kill is announced; the respawned player is free and the old done() never runs', () => {
    const { m, a, b, events, S, done, start } = setup();
    start({ interrupt: [] }, a, BANDAGE, 400); events.length = 0;                                      // lists nothing: only death can end it
    eliminate(m, b, a);
    const ks = events.map((e) => e.k); expect(ks.filter((k) => k === 'chanx').length).toBe(1); expect(ks.indexOf('chanx')).toBeLessThan(ks.indexOf('kill'));
    expect(of(events, 'chanx')[0]).toEqual({ k: 'chanx', i: a.id, c: BANDAGE, ok: 0 }); expect(S.channelOf(a)).toBe(-1); expect(ch(m, a)).toBeUndefined();
    run(m, CONFIG.respawn.delay + 0.2); expect(a.alive).toBe(true);
    expect(start({}, a, DEPLOY, 5)).toBe(true); ticks(m, 400);
    expect(done.length).toBe(1); expect(of(events, 'chanx').map((e) => [e.c, e.ok])).toEqual([[BANDAGE, 0], [DEPLOY, 1]]);
  });

  it('a player who is dead by any other road loses it at the next tick', () => {
    const { m, a, events, S, done, start } = setup();
    start(); events.length = 0; a.alive = false; a.respawnAt = Infinity; m.tick();
    expect(S.channelOf(a)).toBe(-1); expect(of(events, 'chanx')).toEqual([{ k: 'chanx', i: a.id, c: BANDAGE, ok: 0 }]); ticks(m, N); expect(done).toEqual([]);
  });

  it('a dropped connection ends it at the next tick, leaving the match ends it at once', () => {
    const { m, a, b, events, S, done, start } = setup();
    start(); start({}, b); events.length = 0;
    a.connected = false; expect(S.channelOf(a)).toBe(BANDAGE);                                          // what Room.disconnect does while the slot is held
    m.tick(); expect(S.channelOf(a)).toBe(-1); expect(of(events, 'chanx')).toEqual([{ k: 'chanx', i: a.id, c: BANDAGE, ok: 0 }]);
    m.removePlayer(b.id); expect(S.channelOf(b)).toBe(-1); expect(of(events, 'chanx')[1]).toEqual({ k: 'chanx', i: b.id, c: BANDAGE, ok: 0 });
    ticks(m, N + 2); expect(done).toEqual([]); expect(of(events, 'chanx').length).toBe(2);
  });
});

describe('channel: the end of the match', () => {
  it('the win ends every running channel: the victim\'s by its death, everybody else\'s as `over`, each chanx ahead of the win, and nothing is left in what is sent afterwards', () => {
    const { m, ps: [a, b, c], events } = arena(3, { winHeight: 0.3 }); const S = m.services; let done = 0; // the first kill wins
    S.startChannel(b, BANDAGE, 400, { interrupt: [], done: () => { done++; } }); S.startChannel(c, DEPLOY, 400, { interrupt: [], done: () => { done++; } });
    events.length = 0; eliminate(m, a, b); expect(m.over).toBe(true);
    expect(of(events, 'chanx')).toEqual([{ k: 'chanx', i: b.id, c: BANDAGE, ok: 0 }, { k: 'chanx', i: c.id, c: DEPLOY, ok: 0 }]);
    const ks = events.map((e) => e.k); expect(ks.indexOf('chanx')).toBeLessThan(ks.indexOf('kill')); expect(ks.lastIndexOf('chanx')).toBeGreaterThan(ks.indexOf('kill')); expect(ks.at(-1)).toBe('win');
    expect([S.channelOf(b), S.channelOf(c)]).toEqual([-1, -1]);
    ticks(m, 500);                                                                                     // a finished match does not tick: nothing else could have ended them
    expect(done).toBe(0); expect(of(events, 'chanx').length).toBe(2);
    for (const p of [a, b, c]) expect(m.snapshotFor(p.id).p.every((s) => s.ch === undefined)).toBe(true);
  });
});

describe('channel: what a match without callers shows', () => {
  it('nothing: no `ch`, no event, and an unknown action still reaches the systems after it', () => {
    const { m, a, b, events } = setup();
    for (let s = 1; s <= 60; s++) { m.queueInput(a.id, { ...emptyInput(s), my: 1 }); if (s % 12 === 0) m.fire(a.id, aim(a, b)); m.tick(); }
    expect(JSON.stringify(m.snapshot())).not.toContain('"ch"'); expect(of(events, 'chan')).toEqual([]); expect(of(events, 'chanx')).toEqual([]);
    expect(events.some((e) => e.k === 'shot')).toBe(true);
  });

  it('every `chan` is answered by exactly one `chanx` for the same player and kind, through a minute of everything at once', () => {
    const { m, a, b, events, S } = setup(); let s = 1; const rnd = (() => { let x = 12345; return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; }; })();
    for (let t = 0; t < 1800; t++) {
      for (const [p, q] of [[a, b], [b, a]] as const) {
        const r = rnd();
        if (r < 0.10) S.startChannel(p, Math.floor(rnd() * CHANNEL_KINDS.length), 1 + Math.floor(rnd() * 40), { interrupt: INTERRUPTS.filter(() => rnd() < 0.5), done: () => rnd() < 0.8 });
        else if (r < 0.14) m.fire(p.id, aim(p, q));
        else if (r < 0.16) m.action(p.id, 'cancel');
        else if (r < 0.18) m.action(p.id, 'weapon', Math.floor(rnd() * 2));
        else if (r < 0.185) p.connected = !p.connected;
      }
      m.queueInput(a.id, { ...emptyInput(s++), mx: rnd() - 0.5 }); m.tick();
    }
    const open = new Map<number, number>(); let pairs = 0;
    for (const e of events) {
      if (e.k === 'chan') { expect(open.has(e.i)).toBe(false); open.set(e.i, e.c); }
      else if (e.k === 'chanx') { expect(open.get(e.i)).toBe(e.c); open.delete(e.i); pairs++; }
    }
    expect(pairs).toBeGreaterThan(40); expect(events.some((e) => e.k === 'kill')).toBe(true);           // deaths were part of it
    for (const [id, kind] of open) expect(S.channelOf(m.players.get(id)!)).toBe(kind);                 // the only ones without an end are still running
  });
});
