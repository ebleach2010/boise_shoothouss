import { describe, it, expect } from 'vitest';
import type { WebSocket } from 'ws';
import type { ServerMsg } from '@dr/shared';
import { LobbyManager, makeCode, cleanName } from '../src/rooms/room';
import { world } from './helpers';

/** stand-in for a socket: records everything the server sends to this client */
const sock = () => { const out: ServerMsg[] = []; return { ws: { readyState: 1, send: (s: string) => out.push(JSON.parse(s)), close() {} } as unknown as WebSocket, out }; };

describe('lobbies', () => {
  it('codes are six unambiguous characters and unique', () => {
    const seen = new Set<string>(); for (let i = 0; i < 500; i++) { const c = makeCode(); expect(c).toMatch(/^[A-HJ-NP-Z2-9]{6}$/); seen.add(c); } expect(seen.size).toBeGreaterThan(495);
  });
  it('four players fit, the fifth is rejected, unknown codes do not resolve', () => {
    const lm = new LobbyManager(world(), false); const room = lm.create();
    for (let i = 0; i < 4; i++) expect(typeof room.add(sock().ws, 'P' + i)).toBe('object');
    expect(room.add(sock().ws, 'P5')).toBe('full');
    expect(lm.get('NOPE42')).toBeUndefined(); expect(lm.get(room.code.toLowerCase())).toBe(room);
    expect(new Set(room.members.map((m) => m.color)).size).toBe(4); // distinct colours
  });
  it('only the host can start, and only with two or more players', () => {
    const lm = new LobbyManager(world(), false); const room = lm.create(); const a = sock(), b = sock();
    const host = room.add(a.ws, 'Host') as Exclude<ReturnType<typeof room.add>, string>;
    room.handle(host, { t: 'start' }); expect(room.phase).toBe('lobby'); expect(a.out.some((m) => m.t === 'err' && m.code === 'need_players')).toBe(true);
    const guest = room.add(b.ws, 'Guest') as typeof host;
    room.handle(guest, { t: 'start' }); expect(room.phase).toBe('lobby');
    room.handle(host, { t: 'start' }); expect(room.phase).toBe('match');
    expect(a.out.some((m) => m.t === 'start')).toBe(true); expect(b.out.some((m) => m.t === 'start')).toBe(true);
    expect(room.add(sock().ws, 'Late')).toBe('in_progress');
    room.stop();
  });
  it('a dropped player keeps their seat during a match and can rejoin with their token; a wrong token cannot', () => {
    const lm = new LobbyManager(world(), false); const room = lm.create(); const a = sock(), b = sock();
    const host = room.add(a.ws, 'Host') as Exclude<ReturnType<typeof room.add>, string>; const guest = room.add(b.ws, 'Guest') as typeof host;
    room.handle(host, { t: 'start' });
    room.disconnect(guest); expect(room.members.length).toBe(2); expect(room.state().players[1].connected).toBe(false);
    expect(room.rejoin(sock().ws, 'not-the-token')).toBeNull();
    const again = sock(); expect(room.rejoin(again.ws, guest.token)).toBe(guest); expect(room.state().players[1].connected).toBe(true);
    expect(again.out.some((m) => m.t === 'start')).toBe(true); // gets the match state again
    room.stop();
  });
  it('leaving the lobby frees the seat and passes host on; bots need the server flag', () => {
    const lm = new LobbyManager(world(), false); const room = lm.create();
    const host = room.add(sock().ws, 'Host') as Exclude<ReturnType<typeof room.add>, string>; const guest = room.add(sock().ws, 'Guest') as typeof host;
    room.handle(host, { t: 'bot', add: true }); expect(room.members.length).toBe(2);
    room.disconnect(host); expect(room.members.length).toBe(1); expect(room.host).toBe(guest.id);
    const lm2 = new LobbyManager(world(), true); const r2 = lm2.create(); const h2 = r2.add(sock().ws, 'H') as typeof host;
    r2.handle(h2, { t: 'bot', add: true }); expect(r2.members[1].bot).toBe(true); expect(r2.members[1].name).toContain('[BOT]');
  });
  it('names are sanitised', () => { expect(cleanName('<script>x</script>')).toBe('scriptxscript'); expect(cleanName('')).toBe('Player'); expect(cleanName('a'.repeat(50)).length).toBe(14); });
  it('bots can play a whole match against each other without crashing the simulation', () => {
    const lm = new LobbyManager(world(), true, { winHeight: 1.2 }); const room = lm.create(); const h = room.add(sock().ws, 'H') as Exclude<ReturnType<typeof room.add>, string>;
    for (let i = 0; i < 3; i++) room.handle(h, { t: 'bot', add: true });
    room.handle(h, { t: 'start' }); const m = room.match!; let kills = 0; const prev = m.onEvent; m.onEvent = (e) => { if (e.k === 'kill' && e.by >= 0) kills++; prev(e); };
    for (const p of m.players.values()) { m.action(p.id, 'exit'); p.x = -300 + p.id * 3; p.z = -223; } // drop them together so the test is quick
    for (let i = 0; i < 30 * 240 && !m.over; i++) m.tick();
    expect(kills).toBeGreaterThan(0);
    room.stop();
  });
});
