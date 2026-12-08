/**
 * Room's side of authority: what a socket can make the server do. Owns the proof of the lag-compensation wiring (the
 * rewind handed to Match.fire comes from the round trip the SERVER measured, clamped), of who may restart a match,
 * of which malformed `act` and `fire` payloads reach the match (none), that a rejoin resets the match's input
 * numbering, and that the public part of a snapshot is built once per send however many sockets there are.
 * Sockets are stand-ins (helpers.sock); the Room, its Match and every message handler are the real ones.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { CONFIG, type ClientMsg, type ServerMsg } from '@dr/shared';
import { LobbyManager, type RoomOpts } from '../src/rooms/room';
import { world, sock, openSpot, eliminate } from './helpers';

afterEach(() => { vi.restoreAllMocks(); });

/** A started match of `n` humans. The room's own loop never runs inside a test (nothing here waits), so the test decides when a tick or a send happens. */
const start = (n: number, opts: RoomOpts = {}) => {
  const room = new LobbyManager(world(), true, opts).create(); const socks = Array.from({ length: n }, () => sock());
  const members = socks.map((s, i) => room.add(s.ws, 'P' + i) as Exclude<ReturnType<typeof room.add>, string>);
  room.handle(members[0], { t: 'start' });
  const last = <T extends ServerMsg['t']>(i: number, t: T) => socks[i].out.filter((x) => x.t === t).at(-1) as Extract<ServerMsg, { t: T }> | undefined;
  return { room, m: room.match!, socks, members, last };
};
const IN = (s: number): ClientMsg => ({ t: 'in', s, mx: 0, my: 1, yw: 0, pt: 0, b: 0, th: 0, st: 0 });

describe('lag compensation: the rewind is the server\'s number', () => {
  it('Match.fire is handed half the measured round trip plus the interpolation delay; one sample is never worth more than a second', () => {
    const clock = vi.spyOn(performance, 'now');
    const { room, m, members: [a, b], last } = start(2);
    const rewinds: number[] = []; m.fire = (_id, _d, rewind = 0) => { rewinds.push(rewind); };
    const fire = (who: typeof a) => { room.handle(who, { t: 'fire', d: [1, 0, 0] }); return rewinds.pop(); };
    const I = CONFIG.interpDelayMs;
    expect(fire(a)).toBe(I / 1000);                                                                    // nothing measured, nothing claimed: only the interpolation delay
    clock.mockReturnValue(5000); room.probe(); clock.mockReturnValue(5080); room.handle(a, { t: 'echo', n: last(0, 'echo')!.n });
    expect(a.rtt).toBe(80); expect(fire(a)).toBe((80 / 2 + I) / 1000);                                 // 80 ms there and back: the shot left 40 ms ago, at a world drawn I ms in the past
    room.handle(a, { t: 'ping', c: 1, r: 900 } as never); expect(fire(a)).toBe((80 / 2 + I) / 1000);   // its own claim no longer counts
    clock.mockReturnValue(6000); room.probe(); clock.mockReturnValue(6040); room.handle(a, { t: 'echo', n: last(0, 'echo')!.n });
    expect(a.rtt).toBeCloseTo(80 * 0.7 + 40 * 0.3, 9); expect(fire(a)).toBeCloseTo((68 / 2 + I) / 1000, 12); // later samples are smoothed in
    clock.mockReturnValue(7000); room.probe(); clock.mockReturnValue(60000); room.handle(b, { t: 'echo', n: last(1, 'echo')!.n });
    expect(b.rtt).toBe(1000); expect(fire(b)).toBe((1000 / 2 + I) / 1000);                             // an answer held back for 53 s counts as one second (and Match never rewinds past net.rewindMaxMs)
    room.stop();
  });
});

describe('who may do what', () => {
  it('only the host restarts a finished match', () => {
    const { room, m, members: [host, guest] } = start(2, { winHeight: 0.3 });                          // the first kill wins
    const [pa, pb] = [...m.players.values()]; const spot = openSpot(world());
    for (const p of [pa, pb]) { m.action(p.id, 'exit'); p.x = spot.x + p.id * 0.5; p.z = spot.z; }
    eliminate(m, pa, pb); expect(room.phase).toBe('ended');
    room.handle(guest, { t: 'again' }); expect(room.phase).toBe('ended'); expect(room.match).toBe(m);
    room.handle(host, { t: 'again' }); expect(room.phase).toBe('match'); expect(room.match).not.toBe(m);
    room.stop();
  });

  it('an `act` whose name is not a string and a `fire` whose direction is not three finite numbers never reach the match', () => {
    const { room, m, members: [, g] } = start(2); const got: unknown[] = [];
    m.action = (...x) => { got.push(['act', ...x]); }; m.fire = (...x) => { got.push(['fire', ...x]); };
    for (const a of [7, null, {}, ['flash'], true, undefined]) room.handle(g, { t: 'act', a: a as never });
    for (const d of [[1, 0, Infinity], [NaN, 0, 1], [1, 0, -Infinity], [1, 0], [1, 0, 0, 0], ['1', 0, 0], [null, 0, 1], 'boom', null, { 0: 1, 1: 0, 2: 0, length: 3 }]) room.handle(g, { t: 'fire', d: d as never }); // JSON does carry an infinity: 1e999
    expect(got).toEqual([]);
    room.handle(g, { t: 'act', a: 'flash' }); room.handle(g, { t: 'fire', d: [0, 0, 1] });
    expect(got).toEqual([['act', g.id, 'flash', 0, 0], ['fire', g.id, [0, 0, 1], CONFIG.interpDelayMs / 1000]]);
    room.stop();
  });

  it('a rejoin tells the match: the reloaded client counts its inputs from 1 again and is heard at once', () => {
    const { room, m, members: [, b] } = start(2); const p = m.players.get(b.id)!;
    for (let s = 1; s <= 50; s++) { room.handle(b, IN(s)); m.tick(); }
    expect(p.lastSeq).toBe(50);
    room.disconnect(b); expect(p.connected).toBe(false);
    const again = sock(); expect(room.rejoin(again.ws, b.token)).toBe(b);
    expect(p.connected).toBe(true); expect(p.lastSeq).toBe(0);
    room.handle(b, IN(1)); m.tick(); expect(p.lastSeq).toBe(1);                                        // without the reset this command is "stale" until the count passes 50
    room.stop();
  });
});

describe('sending snapshots', () => {
  it('the public part is built once per send, however many sockets there are; every socket still gets exactly its own tailored bytes', () => {
    const { room, m, socks, members } = start(4); let built = 0;
    m.systems.add({ id: 'effects', writePlayer: () => { built++; } });
    m.debug(members[1].id, 'give', 0, 0); for (const s of socks) s.out.length = 0;
    room.sendSnapshots();
    expect(built).toBe(4);                                                                             // four player records, once: not once per recipient
    members.forEach((mem, i) => { expect(socks[i].out.length).toBe(1); expect(JSON.stringify(socks[i].out[0])).toBe(JSON.stringify(m.snapshotFor(mem.id))); });
    built = 0; room.disconnect(members[2]); room.disconnect(members[3]); room.sendSnapshots(); expect(built).toBe(4); expect(socks[2].out.length).toBe(1); // nobody listening there: nothing sent
    for (const mem of members.slice(0, 2)) room.disconnect(mem); built = 0; room.sendSnapshots(); expect(built).toBe(0); // and with no socket at all nothing is built
    room.stop();
  });
});
