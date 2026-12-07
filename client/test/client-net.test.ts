/**
 * Audit 08 (browser client): actions pressed while the socket is down were queued and replayed after the reconnect
 * (thrown out of the taxi), and lobby clicks made while the server was unreachable were queued with no limit and
 * fired 15 s later. Net runs against a fake WebSocket and a fake clock.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ClientMsg } from '@dr/shared';

let now = 0; const sockets: FakeWs[] = [];
class FakeWs {
  readyState = 0; sent: ClientMsg[] = [];
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null; onerror: (() => void) | null = null;
  constructor() { sockets.push(this); }
  send(s: string) { this.sent.push(JSON.parse(s)); }
  close() { this.readyState = 3; this.onclose?.(); }
  open() { this.readyState = 1; this.onopen?.(); }
}
async function fresh() {
  vi.resetModules(); sockets.length = 0; now = 0;
  vi.stubGlobal('WebSocket', FakeWs); vi.stubGlobal('performance', { now: () => now });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal('location', { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' });
  vi.stubGlobal('window', { setInterval: () => 0 });
  const { Net, QUEUE_TTL_MS } = await import('../src/network/net'); return { net: new Net(), QUEUE_TTL_MS };
}
const game = (sent: ClientMsg[]) => sent.filter((m) => m.t !== 'ping');
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Net while the socket is down', () => {
  it('in the taxi: L three times and E once while reconnecting are NOT sent after the rejoin', async () => {
    const { net } = await fresh(); net.connect(); sockets[0].open(); net.session = { code: 'ABCD', token: 't' };
    sockets[0].close(); // dropped: Net retries
    for (const a of ['lights', 'lights', 'lights', 'exit'] as const) net.send({ t: 'act', a });
    net.send({ t: 'fire', d: [0, 0, 1] }); net.send({ t: 'dbg', c: 'tp', a: 0, b: 0 }); net.send({ t: 'in', s: 9, mx: 0, my: 1, yw: 0, pt: 0, b: 0, th: 0, st: 0 });
    expect(net.pending()).toEqual([]);
    vi.advanceTimersByTime(1000); expect(sockets.length).toBe(2); sockets[1].open();
    expect(game(sockets[1].sent)).toEqual([{ t: 'rejoin', code: 'ABCD', token: 't' }]); // the seat, and nothing else
  });
  it('lobby messages wait for the socket; three clicks on CREATE LOBBY make one lobby', async () => {
    const { net } = await fresh();
    for (let i = 0; i < 3; i++) net.send({ t: 'create', name: 'Ann' });
    expect(net.pending()).toEqual([{ t: 'create', name: 'Ann' }]);
    sockets[0].open(); expect(game(sockets[0].sent)).toEqual([{ t: 'create', name: 'Ann' }]);
  });
  it('a click older than QUEUE_TTL_MS is dropped, not sent when the server comes back, and the menu is told', async () => {
    const { net, QUEUE_TTL_MS } = await fresh(); const dropped: ClientMsg[][] = []; net.onExpired = (d) => dropped.push(d);
    net.send({ t: 'create', name: 'Ann' }); now += QUEUE_TTL_MS + 100; vi.advanceTimersByTime(QUEUE_TTL_MS + 100);
    expect(dropped).toEqual([[{ t: 'create', name: 'Ann' }]]); expect(net.pending()).toEqual([]);
    for (const s of sockets) if (s.readyState === 0) s.open();
    expect(sockets.flatMap((s) => game(s.sent))).toEqual([]); // the page does not jump into a lobby by itself 15 s later
  });
});
