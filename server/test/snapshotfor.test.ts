/**
 * Migration step S2: what each socket receives. Match.snapshotFor (the tick, the private `me` block, nobody else's
 * inventory, the F.hidden form), MatchInit.pv / cfg / ws, and Room's side of it: per-member snapshots, private
 * messages, the server-measured round trip and the random numbers of a match: which of them a client can work out
 * from what it is sent (the v1 seed) and which it cannot (the key of the named streams). The public
 * Match.snapshot() must stay the v1 form: golden.test.ts hashes it.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { CONFIG, F, PICKUP_KINDS, PROTOCOL_VERSION, configHash, emptyInput, streamSeed, mulberry32, type GameEvent, type PSnap, type ServerMsg, type Snapshot } from '@dr/shared';
import { Match } from '../src/gameplay/match';
import type { MatchSystem, SystemId } from '../src/gameplay/system';
import { generatePickups } from '../src/gameplay/systems/pickups';
import { LobbyManager, type RoomOpts } from '../src/rooms/room';
import { arena, world, roster, run, recorder, sock, priv } from './helpers';

const PRIVATE = ['mg', 'rs', 'gr', 'hk', 'inv', 'rl'] as const;
const V1_PSNAP = ['i', 'x', 'z', 'yw', 'pt', 'h', 'hp', 'mh', 'k', 'lk', 'd', 'f', 'w', 'vh', 'sq', 'mg', 'rs', 'gr', 'hk', 'inv', 'rl'];
const cull = CONFIG.exposure.cullHidden;
afterEach(() => { CONFIG.exposure.cullHidden = cull; });
// S2 is pinned on the v1 core: every switch off unless a test turns one on (with move2 or chassis on `me` also carries `ow`)
const features = { ...CONFIG.features };
beforeEach(() => { for (const k of Object.keys(CONFIG.features) as (keyof typeof CONFIG.features)[]) CONFIG.features[k] = false; });
afterEach(() => { Object.assign(CONFIG.features, features); });

/** A match where player 1 visibly carries things: the test is that nobody else is told. */
function loaded(systems: MatchSystem[] = []) {
  const t = arena(3, { systems }); const [a, b] = t.ps;
  t.m.debug(b.id, 'give', 0, 0); t.m.action(b.id, 'weapon', 2); b.ammo.smg.mag = 5; t.m.action(b.id, 'reload'); run(t.m, 0.2);
  a.ammo.pistol.mag = 6;
  return t;
}

describe('Match.snapshotFor', () => {
  it('sends mg, rs, gr, hk, inv, rl as 0 for every other player and keeps the recipient\'s own', () => {
    const { m, ps: [a, b] } = loaded(); const pub = m.snapshot();
    const mine = pub.p.find((s) => s.i === b.id)!; expect(PRIVATE.map((k) => mine[k])).toEqual([5, 72, 4, 2, 0b1011111, Math.round((b.reloadUntil - m.time) * 1000)]); // the public form has it all (tests, golden hash)
    const forA = m.snapshotFor(a.id), forB = m.snapshotFor(b.id);
    for (const s of forA.p) expect(PRIVATE.map((k) => s[k])).toEqual(s.i === a.id ? [6, 16, 0, 0, 0b11, 0] : [0, 0, 0, 0, 0, 0]);
    expect(PRIVATE.map((k) => forB.p.find((s) => s.i === b.id)![k])).toEqual(PRIVATE.map((k) => mine[k]));
    expect(PRIVATE.map((k) => forB.p.find((s) => s.i === a.id)![k])).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('is the public snapshot plus `tk` and `me`, with nothing else changed: a client that ignores unknown fields reads what v1 sent', () => {
    const { m, ps: [a] } = loaded(); m.fire(a.id, [1, 0.3, 0]); a.grenades = 1; m.action(a.id, 'weapon', 5); a.nextFireAt = 0; m.fire(a.id, [1, 0.5, 0]); // a projectile in the air
    const pub = m.snapshot(), own = JSON.parse(JSON.stringify(m.snapshotFor(a.id))) as Snapshot;
    expect(Object.keys(pub)).toEqual(['t', 'time', 'p', 'v', 'pr']); expect(pub.pr.length).toBe(1);        // the public form is exactly v1
    expect(Object.keys(own)).toEqual(['t', 'time', 'p', 'v', 'pr', 'tk', 'me']);
    expect(own.tk).toBe(m.tickN); expect(Object.keys(own.me!)).toEqual(['mv']);                             // the private block: only the recipient's own exact movement state today
    for (const s of own.p) expect(Object.keys(s).filter((k) => k !== 'cv')).toEqual(V1_PSNAP);            // every v1 field is still there, in the v1 order
    const restored = { ...own, p: own.p.map((s) => (s.i === a.id ? s : { ...s, ...Object.fromEntries(PRIVATE.map((k) => [k, pub.p.find((q) => q.i === s.i)![k]])) })) } as Partial<Snapshot>;
    delete restored.tk; delete restored.me;
    expect(restored).toEqual(JSON.parse(JSON.stringify(pub)));                                             // apart from other people's six private numbers, the same bytes
  });

  it('`me` is private and per recipient: writeMe runs for the viewer only, and never for the public snapshot', () => {
    const calls: number[] = [];
    const wallet = recorder('economy', [], { writeMe: (_m, p, me) => { calls.push(p.id); me.$ = 100 + p.id; me.bag = [p.id, 0, 0, 0, 0, 0, 0, 0]; } });
    const { m, ps: [a, b] } = arena(2, { systems: [wallet] });
    expect(priv(m.snapshotFor(a.id))).toEqual({ $: 100, bag: [0, 0, 0, 0, 0, 0, 0, 0] });
    expect(priv(m.snapshotFor(b.id))).toEqual({ $: 101, bag: [1, 0, 0, 0, 0, 0, 0, 0] });
    expect(calls).toEqual([a.id, b.id]);
    const pub = m.snapshot(); expect('me' in pub || 'tk' in pub).toBe(false); expect(calls.length).toBe(2);
    expect(JSON.stringify(m.snapshotFor(a.id))).not.toContain('101');                                      // nothing of b's block is in a's bytes
    m.removePlayer(b.id); expect(m.snapshotFor(b.id).me).toEqual({}); expect(m.snapshotFor(77).me).toEqual({}); expect(calls.length).toBe(3); // nobody to write for
  });

  it('public v2 fields from writePlayer, writeVehicle and writeSnapshot reach both forms; systems run in SYSTEMS order', () => {
    const log: string[] = [];
    const pub: Partial<MatchSystem> = { writePlayer: (_m, p, s) => { if (p.id === 1) s.fx = 4; }, writeVehicle: (_m, v, s) => { if (v.id === 0) s.hp = 300; }, writeSnapshot: (_m, s) => { s.it = [[9, 1, 2, 3]]; } };
    const { m, ps: [a] } = arena(2, { systems: [recorder('light', log, {}, ['writePlayer', 'writeMe']), recorder('effects', log, pub, ['writePlayer', 'writeMe'])] });
    for (const s of [m.snapshot(), m.snapshotFor(a.id)]) {
      expect(s.p.map((q) => q.fx)).toEqual([undefined, 4]); expect(s.v.map((q) => q.hp)).toEqual([300, undefined]); expect(s.it).toEqual([[9, 1, 2, 3]]);
    }
    expect(log).toEqual(['effects.writePlayer', 'light.writePlayer', 'effects.writePlayer', 'light.writePlayer',                       // snapshot(): two players
      'effects.writePlayer', 'light.writePlayer', 'effects.writePlayer', 'light.writePlayer', 'effects.writeMe', 'light.writeMe']);   // snapshotFor(): the same, then the private block
  });

  it('given the public snapshot of the tick it returns the bytes it would have built alone and leaves that snapshot untouched: Room shares one between all its sockets', () => {
    CONFIG.exposure.cullHidden = true;                                                                 // the F.hidden form rewrites the most: pose, flags, cover
    const light = recorder('light', [], { hidePlayer: (_m, viewer, target) => viewer.id === 0 && target.id === 1 });
    const { m, ps } = loaded([light]); const [a, b] = ps; b.cover = { b: 0, e: 0, s: 1 }; m.fire(a.id, [1, 0.3, 0]);
    const base = m.snapshot(), frozen = JSON.stringify(base);
    for (const p of ps) {
      const shared = m.snapshotFor(p.id, base), alone = m.snapshotFor(p.id);
      expect(JSON.stringify(shared)).toBe(JSON.stringify(alone)); expect(Object.keys(shared)).toEqual(['t', 'time', 'p', 'v', 'pr', 'tk', 'me']);
      expect(shared.p.find((s) => s.i === p.id)).toBe(base.p.find((s) => s.i === p.id));               // its own record is not even copied
    }
    expect(JSON.stringify(base)).toBe(frozen);                                                         // nobody's blanked or hidden copy leaked back
    const hid = m.snapshotFor(a.id, base).p.find((s) => s.i === b.id)!; expect(hid.f & F.hidden).toBe(F.hidden); expect('cv' in hid).toBe(false);
    expect(base.p.find((s) => s.i === b.id)).toMatchObject({ mg: 5, gr: 4, hk: 2, cv: [0, 0, 1] });
  });

  it('hidePlayer is not asked while exposure.cullHidden is off', () => {
    const log: string[] = [];
    const { m, ps: [a] } = arena(2, { systems: [recorder('light', log, { hidePlayer: () => true }, ['hidePlayer'])] });
    expect(CONFIG.exposure.cullHidden).toBe(false);
    const s = m.snapshotFor(a.id); expect(log).toEqual([]); expect(s.p.every((q) => !(q.f & F.hidden))).toBe(true);
  });

  it('with cullHidden on, a hidden player travels in the F.hidden form: the pose this viewer was last sent, no cover, and only for this viewer', () => {
    CONFIG.exposure.cullHidden = true;
    let dark = false; const asked: string[] = [];
    const light = recorder('light', [], { hidePlayer: (_m, viewer, target) => { asked.push(`${viewer.id}>${target.id}`); return dark && viewer.id === 0 && target.id === 1; } });
    const { m, ps: [a, b, c] } = arena(3, { systems: [light, recorder('scenes', [], { hidePlayer: () => { asked.push('scenes'); return false; } })] });
    b.cover = { b: 0, e: 0, s: 1 }; b.pitch = 0.25;
    const first = m.snapshotFor(a.id).p.find((s) => s.i === b.id)!; expect(first.f & F.hidden).toBe(0); expect(first.cv).toBeDefined();
    expect(asked).toEqual(['0>1', 'scenes', '0>2', 'scenes']);                                             // every other player, never the viewer itself; all systems until one says yes
    dark = true; asked.length = 0; const seenAt = [first.x, first.z, first.yw, first.pt];
    b.x += 7; b.z -= 3; b.yaw = 1; b.pitch = -0.5;                                                         // b moves in the dark
    const hid = m.snapshotFor(a.id).p.find((s) => s.i === b.id)!;
    expect(hid.f & F.hidden).toBe(F.hidden); expect([hid.x, hid.z, hid.yw, hid.pt]).toEqual(seenAt); expect('cv' in hid).toBe(false);
    expect(asked).toEqual(['0>1', '0>2', 'scenes']);                                                       // light said yes for b: scenes was not asked about it
    const other = m.snapshotFor(c.id).p.find((s) => s.i === b.id)!; expect(other.f & F.hidden).toBe(0); expect(other.x).toBeCloseTo(b.x, 3); // c still sees b where it is
    expect(m.snapshot().p.find((s) => s.i === b.id)!.x).toBeCloseTo(b.x, 3);                               // the public form never hides anybody
    dark = false; const back = m.snapshotFor(a.id).p.find((s) => s.i === b.id)!; expect(back.f & F.hidden).toBe(0); expect(back.x).toBeCloseTo(b.x, 3); expect(back.cv).toBeDefined();
    dark = true; b.x += 5; expect(m.snapshotFor(a.id).p.find((s) => s.i === b.id)!.x).toBe(back.x);        // hidden again: frozen at the newest pose that was sent
  });

  it('a player hidden before this viewer was ever sent its pose gives away nothing', () => {
    CONFIG.exposure.cullHidden = true;
    const { m, ps: [a, b] } = arena(2, { systems: [recorder('light', [], { hidePlayer: () => true })] });
    const s = m.snapshotFor(a.id).p.find((q) => q.i === b.id)!;
    expect([s.x, s.z, s.yw, s.pt]).toEqual([0, 0, 0, 0]); expect(s.f & F.hidden).toBe(F.hidden);
    const me = m.snapshotFor(a.id).p.find((q) => q.i === a.id)!; expect(me.x).toBeCloseTo(a.x, 3); expect(me.f & F.hidden).toBe(0); // nobody is hidden from themselves
  });
});

describe('MatchInit', () => {
  it('carries the protocol version, the config fingerprint and the public world seed; writeInit adds per-player fields', () => {
    const sys = recorder('replay', [], { writeInit: (_m, p, init) => { init.scene = 'for ' + p.id; } });
    const m = new Match(world(), roster(2), { seed: 5, ws: 424242, systems: [sys] });
    const init = m.init(1, roster(2));
    expect(init).toMatchObject({ t: 'start', you: 1, pv: PROTOCOL_VERSION, cfg: configHash(), ws: 424242, scene: 'for 1' });
    expect(m.init(0, []).scene).toBe('for 0');
    for (const k of ['you', 'time', 'startedAt', 'winHeight', 'tallest', 'tallestName', 'players', 'pickups', 'destroyed']) expect(k in init).toBe(true); // everything a v1 client reads
  });
});

describe('Room: what each socket receives', () => {
  const start = (n: number, opts: RoomOpts = {}, bots = 0) => {
    const lm = new LobbyManager(world(), true, opts); const room = lm.create(); const socks = Array.from({ length: n }, () => sock());
    const members = socks.map((s, i) => room.add(s.ws, 'P' + i) as Exclude<ReturnType<typeof room.add>, string>);
    for (let i = 0; i < bots; i++) room.handle(members[0], { t: 'bot', add: true });
    room.handle(members[0], { t: 'start' });
    const last = <T extends ServerMsg['t']>(i: number, t: T) => socks[i].out.filter((x) => x.t === t).at(-1) as Extract<ServerMsg, { t: T }> | undefined;
    return { room, m: room.match!, socks, members, last };
  };

  it('every member gets its own snapshot: its own `me` and inventory, nobody else\'s', () => {
    const { room, m, members: [a, b], last } = start(2);
    m.systems.add({ id: 'economy', writeMe: (_m, p, me) => { me.$ = 500 + p.id; } });
    m.debug(b.id, 'give', 0, 0); room.sendSnapshots(); room.stop();
    const sa = last(0, 'snap')!, sb = last(1, 'snap')!;
    expect(priv(sa)).toEqual({ $: 500 }); expect(priv(sb)).toEqual({ $: 501 }); expect(sa.tk).toBe(m.tickN);
    expect(sa.p.find((s) => s.i === b.id)).toMatchObject({ mg: 0, rs: 0, gr: 0, hk: 0, inv: 0 });
    expect(sb.p.find((s) => s.i === b.id)).toMatchObject({ mg: 8, rs: 32, gr: 4, hk: 2, inv: 0b1011111 });
    expect(sb.p.find((s) => s.i === a.id)).toMatchObject({ mg: 0, rs: 0, inv: 0 }); expect(sa.p.find((s) => s.i === a.id)).toMatchObject({ mg: 8, rs: 16, inv: 0b11 });
  });

  it('emitTo and sendTo reach only that player\'s socket; emit reaches everyone', () => {
    const { room, m, socks, members: [a, b] } = start(3); for (const s of socks) s.out.length = 0;
    m.emitTo(b.id, { k: 'loot', id: 4, loot: [[0, 50]] }); m.sendTo(a.id, { t: 'pong', c: 7, s: 7 }); m.emit({ k: 'crate', id: 4, by: b.id }); m.emitTo(99, { k: 'deny', a: 'x', r: 0 });
    room.stop();
    expect(socks[0].out).toEqual([{ t: 'pong', c: 7, s: 7 }, { t: 'ev', e: { k: 'crate', id: 4, by: b.id } }]);
    expect(socks[1].out).toEqual([{ t: 'ev', e: { k: 'loot', id: 4, loot: [[0, 50]] } }, { t: 'ev', e: { k: 'crate', id: 4, by: b.id } }]);
    expect(socks[2].out).toEqual([{ t: 'ev', e: { k: 'crate', id: 4, by: b.id } }]);
  });

  it('the start message carries pv, cfg and ws; `seed` and `ws` in the options fix both for tests and scenes', () => {
    const { room, m, last } = start(2, { seed: 99, ws: 7 }); room.stop();
    expect(m.seed).toBe(99); expect(m.ws).toBe(7);
    for (const i of [0, 1]) expect(last(i, 'start')).toMatchObject({ you: i, pv: PROTOCOL_VERSION, cfg: configHash(), ws: 7 });
  });

  it('`act` passes both integer arguments and `dbg` the third number to the match', () => {
    const { room, m, members: [a] } = start(2, { debugHooks: true }); const got: unknown[] = [];
    m.systems.add({ id: 'effects', onAction: (_m, _p, act, v, w) => { got.push(act, v, w); return true; }, onDebug: (_m, _p, cmd, x, y, d) => { got.push(cmd, x, y, d); return true; } }); // runs before every built-in that answers one of these
    room.handle(a, { t: 'act', a: 'seat', v: 3, w: -1 }); room.handle(a, { t: 'act', a: 'buy', v: 2.9, w: 'x' as never }); room.handle(a, { t: 'dbg', c: 'item', a: 1, b: 2, d: 30 }); room.stop();
    expect(got).toEqual(['seat', 3, -1, 'buy', 2, 0, 'item', 1, 2, 30]);
  });

  it('round trip: a socket that has not answered a probe falls back to its own ping claim (the v1 client); once measured, the claim is ignored', async () => {
    const { room, socks, members: [a, b], last } = start(2); room.stop();                                    // freeze the loop: this test sends the probes itself
    room.handle(a, { t: 'ping', c: 1, r: 80 } as never); expect(a.rtt).toBe(80); expect(a.measured).toBe(false); expect(last(0, 'pong')).toMatchObject({ c: 1 }); // fallback: believed, clamped, as v1
    room.handle(a, { t: 'ping', c: 2, r: 99999 } as never); expect(a.rtt).toBe(1000);
    room.probe(); const ea = last(0, 'echo')!, eb = last(1, 'echo')!; expect(ea.n).not.toBe(eb.n); expect(ea.n).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 40));
    room.handle(a, { t: 'echo', n: ea.n });
    expect(a.measured).toBe(true); expect(a.rtt).toBeGreaterThanOrEqual(35); expect(a.rtt).toBeLessThan(900);  // the server's own clock; the upper bound only allows for a loaded test machine
    const measured = a.rtt;
    room.handle(a, { t: 'ping', c: 3, r: 999 } as never); expect(a.rtt).toBe(measured);                      // a measured socket cannot talk its rewind up
    room.handle(a, { t: 'echo', n: ea.n }); expect(a.rtt).toBe(measured);                                    // an answer counts once
    room.handle(b, { t: 'echo', n: ea.n }); room.handle(b, { t: 'echo', n: 'x' as never }); expect(b.measured).toBe(false); expect(b.rtt).toBe(0); // somebody else's number, or junk, is not an answer
    room.probe(); room.handle(b, { t: 'echo', n: eb.n }); expect(b.measured).toBe(false);                    // a replaced probe is dead
    room.handle(b, { t: 'echo', n: last(1, 'echo')!.n }); expect(b.measured).toBe(true); expect(b.rtt).toBeLessThan(900);
    room.handle(a, { t: 'echo', n: last(0, 'echo')!.n }); expect(a.rtt).toBeLessThan(measured);             // later samples are smoothed in (this one was immediate)
    room.disconnect(a); const again = sock(); room.rejoin(again.ws, a.token);
    expect(a.measured).toBe(false); room.handle(a, { t: 'ping', c: 4, r: 60 } as never); expect(a.rtt).toBe(60); // a new socket has to prove itself again
    expect(socks[1].out.filter((x) => x.t === 'echo').length).toBe(2);
  });

  it('the running loop sends tailored snapshots and probes on its own', async () => {
    const { room, socks, last } = start(2);
    const until = async (f: () => unknown) => { for (let i = 0; i < 400 && !f(); i++) await new Promise((r) => setTimeout(r, 25)); return !!f(); };
    expect(await until(() => socks.every((_s, i) => last(i, 'snap') && last(i, 'echo')))).toBe(true); room.stop();
    for (const i of [0, 1]) { const s = last(i, 'snap')!; expect(priv(s)).toEqual({}); expect(s.tk).toBeGreaterThan(0); expect(s.p.find((q) => q.i !== i)!.inv).toBe(0); expect(s.p.find((q) => q.i === i)!.inv).toBe(0b11); }
  });

  it('seed, stream key and world seed are separate draws for every match; a room with a fixed seed repeats all of it', () => {
    const one = start(2), two = start(2); one.room.stop(); two.room.stop();
    for (const { m } of [one, two]) {
      expect(Number.isInteger(m.seed) && m.seed >= 0 && m.seed < 2 ** 32).toBe(true); expect(m.seed).not.toBe(m.ws);
      for (const name of ['loot', 'light', 'wounds']) expect(m.stream(name)()).not.toBe(mulberry32(streamSeed(m.seed, name))()); // the key is not the seed
    }
    expect(one.m.seed).not.toBe(two.m.seed); expect(one.m.ws).not.toBe(two.m.ws); expect(one.m.stream('economy')()).not.toBe(two.m.stream('economy')());
    const again = one.room; again.phase = 'ended'; again.handle(one.members[0], { t: 'again' }); const next = again.match!; again.stop();
    expect(next).not.toBe(one.m); expect(next.seed).not.toBe(one.m.seed); expect(next.stream('economy')()).not.toBe(mulberry32(streamSeed(next.seed, 'economy'))()); // a rematch draws again
    const f1 = start(2, { seed: 99, ws: 7 }), f2 = start(2, { seed: 99, ws: 7 }); f1.room.stop(); f2.room.stop();
    expect(f1.m.stream('loot')()).toBe(f2.m.stream('loot')()); expect(f1.m.pickups).toEqual(f2.m.pickups);
  });

  it('the v1 seed is NOT a secret: the pickup table of the start message picks it out, and with it every later draw of the main generator. The streams stay out of reach', () => {
    const { room, m, last } = start(2); room.stop();
    const sent = JSON.stringify(last(0, 'start')!.pickups.map((p) => p.slice(0, 4)));                  // what the client holds: id, kind, x, z of every pickup
    const guess = (seed: number) => { const rng = mulberry32(seed); rng(); const table = generatePickups(world(), rng); return { rng, same: JSON.stringify(table.map((p) => [p.id, PICKUP_KINDS.indexOf(p.kind), p.x, p.z])) === sent }; }; // one draw for the first spawn point, then the table
    const tried = Array.from({ length: 33 }, (_, i) => (m.seed - 16 + i) >>> 0);                      // the client would try all 2^32 (a review did: under a minute); the neighbours of the truth show the table tells them apart
    expect(tried.filter((seed) => guess(seed).same)).toEqual([m.seed]);
    const theirs = guess(m.seed).rng; expect([theirs(), theirs(), theirs()]).toEqual([m.rng(), m.rng(), m.rng()]); // spread, respawn choice, destroy seeds: all predictable from here on
    for (const name of ['loot', 'light', 'wounds']) expect(m.stream(name)()).not.toBe(mulberry32(streamSeed(m.seed, name))()); // but not a stream: the seed is not their key
  });

  it('nothing core or a v1 system sends depends on the stream key: two matches that differ only in it put the same bytes on every socket', () => {
    const TODAY: SystemId[] = ['bots', 'channel', 'bag', 'weapons', 'seats', 'projectiles', 'pickups', 'rampage', 'scenes']; // the systems of the foundation. A later build's system may draw from its stream and send the outcome: that is its own test's business
    const play = (sk: number) => {
      const lps = roster(4); lps[2].bot = lps[3].bot = true;
      const m = new Match(world(), lps, { seed: 31337, ws: 5, sk, builtin: TODAY, winHeight: 1e9 }); const sent: string[] = []; // nobody wins: twenty seconds of it
      m.onEvent = (e: GameEvent) => sent.push(JSON.stringify(e)); m.onPrivate = (id, msg) => sent.push(id + JSON.stringify(msg));
      for (const p of m.players.values()) { sent.push(JSON.stringify({ ...m.init(p.id, lps), startedAt: 0 })); m.action(p.id, 'exit'); p.x = -300 + p.id * 3; p.z = -223; p.protectedUntil = 0; } // dropped together so they fight
      m.debug(0, 'grow', 6, 0); m.debug(0, 'give', 0, 0);                                              // a giant: rampage, flattened buildings (their seeds are draws of the main generator)
      for (let t = 1; t <= 600; t++) {
        for (const id of [0, 1]) m.queueInput(id, { ...emptyInput(t), my: 1, yaw: t / 40 + id, rampage: true });
        if (t % 7 === 0) m.fire(1, [Math.sin(t), 0.1, Math.cos(t)]);
        m.tick();
        if (t % 3 === 0) { const base = m.snapshot(); for (const p of m.players.values()) sent.push(JSON.stringify(m.snapshotFor(p.id, base))); }
      }
      return { m, sent };
    };
    const one = play(1), two = play(0xdecade);
    for (const k of ['shot', 'dmg', 'kill', 'spawn', 'destroy']) expect(one.sent.some((x) => x.includes(`"k":"${k}"`)), k).toBe(true); // real traffic: every draw of the main generator has a part in it
    expect(one.sent.filter((x) => x.startsWith('{"t":"snap"')).length).toBe(800); expect(one.sent.filter((x) => x.startsWith('{"t":"start"')).length).toBe(4);
    expect(two.sent).toEqual(one.sent);
    expect(one.m.stream('loot')()).not.toBe(two.m.stream('loot')());                                   // and the key did differ
  });

  it('a v1 client\'s view of the wire: every field it reads is where it was, and what is new are message fields and one message type it ignores', () => {
    const { room, m, members: [a], last, socks } = start(2);
    m.queueInput(a.id, { ...emptyInput(1), throttle: 1 }); m.tick(); room.sendSnapshots(); room.probe(); room.stop();
    const snap = last(0, 'snap')!; const me = snap.p.find((s) => s.i === a.id) as PSnap;
    expect(Object.keys(me)).toEqual(V1_PSNAP); expect(Object.keys(snap.v[0])).toEqual(['i', 'x', 'z', 'yw', 'sp', 'f', 'dr']);
    expect(me.sq).toBe(1); expect(me.vh).toBe(0); expect(me.inv).toBe(0b11); expect(me.mg).toBe(8);          // its own HUD numbers and input acknowledgement are intact
    const types = new Set(socks[0].out.map((x) => x.t)); expect([...types].sort()).toEqual(['echo', 'lobby', 'snap', 'start']); // `echo` is the only type v1 never saw
  });
});
