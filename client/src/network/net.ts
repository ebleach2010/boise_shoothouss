/**
 * WebSocket connection with automatic reconnect. On an unexpected drop we retry with backoff and
 * ask the server to put us back in our seat using the session token it gave us.
 */
import type { ClientMsg, ServerMsg } from '@dr/shared';

const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;
export function serverHttpBase(): string {
  const explicit = env.VITE_SERVER_URL?.replace(/\/$/, '');
  if (explicit) return explicit;
  if (env.DEV) return `${location.protocol}//${location.hostname}:2567`;
  return location.origin; // production single-service deploy: the game server serves this page
}
export const serverWsUrl = () => serverHttpBase().replace(/^http/, 'ws') + '/ws';

export type NetStatus = 'offline' | 'connecting' | 'online' | 'reconnecting';
type Handler = (m: ServerMsg) => void;

/**
 * Lobby-level messages wait for the socket; everything that belongs to a running match (inputs, shots, actions, debug
 * commands, pings, echoes) is dropped while it is down. Replaying a queued `act` after a reconnect would throw the player
 * out of the taxi or flip the lamps long after the key was pressed.
 */
const QUEUED: ReadonlySet<ClientMsg['t']> = new Set<ClientMsg['t']>(['create', 'join', 'rejoin', 'ready', 'color', 'start', 'bot', 'leave', 'again', 'lobby', 'scene']);
/** A queued message older than this is dropped instead of sent: a click from long ago must not move the player somewhere by surprise. */
export const QUEUE_TTL_MS = 8000;
/** These replace an earlier one of the same kind still waiting (three clicks on CREATE LOBBY make one lobby). */
const ONE_OF: ReadonlySet<ClientMsg['t']> = new Set<ClientMsg['t']>(['create', 'join', 'rejoin', 'ready', 'again', 'lobby']);

export class Net {
  status: NetStatus = 'offline';
  ping = 0;
  session: { code: string; token: string } | null = null;
  private ws: WebSocket | null = null;
  private handlers = new Set<Handler>();
  private statusSubs = new Set<(s: NetStatus) => void>();
  private retry = 0; private wantOpen = false; private pingTimer = 0; private queue: { m: ClientMsg; at: number }[] = [];
  /** Told when queued messages were dropped because the server could not be reached in time (QUEUE_TTL_MS). */
  onExpired: ((dropped: ClientMsg[]) => void) | null = null;

  constructor() { try { const s = sessionStorage.getItem('dr.session'); if (s) this.session = JSON.parse(s); } catch { /* ignore */ } }
  on(h: Handler) { this.handlers.add(h); return () => this.handlers.delete(h); }
  onStatus(f: (s: NetStatus) => void) { this.statusSubs.add(f); return () => this.statusSubs.delete(f); }
  private setStatus(s: NetStatus) { this.status = s; this.statusSubs.forEach((f) => f(s)); }

  connect() {
    this.wantOpen = true;
    if (this.ws && this.ws.readyState <= 1) return;
    this.setStatus(this.retry ? 'reconnecting' : 'connecting');
    const ws = new WebSocket(serverWsUrl()); this.ws = ws;
    ws.onopen = () => {
      const wasRetry = this.retry > 0; this.retry = 0; this.setStatus('online');
      if (wasRetry && this.session) { this.queue = this.queue.filter((q) => q.m.t !== 'rejoin'); this.raw({ t: 'rejoin', code: this.session.code, token: this.session.token }); }
      this.flush();
      clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => this.raw({ t: 'ping', c: performance.now(), r: this.ping } as ClientMsg), 1000);
    };
    ws.onmessage = (ev) => {
      let m: ServerMsg; try { m = JSON.parse(ev.data as string); } catch { return; }
      if (m.t === 'pong') { this.ping = this.ping ? this.ping * 0.7 + (performance.now() - m.c) * 0.3 : performance.now() - m.c; return; }
      if (m.t === 'echo') this.raw({ t: 'echo', n: m.n }); // answered here, at once: the server times the round trip
      if (m.t === 'joined') { this.session = { code: m.code, token: m.token }; try { sessionStorage.setItem('dr.session', JSON.stringify(this.session)); } catch { /* ignore */ } }
      if (m.t === 'err' && m.code === 'rejoin_failed') this.clearSession();
      this.handlers.forEach((h) => h(m));
    };
    ws.onclose = () => {
      clearInterval(this.pingTimer); if (this.ws !== ws) return; this.ws = null;
      if (!this.wantOpen) return this.setStatus('offline');
      this.retry++; this.setStatus('reconnecting');
      setTimeout(() => this.wantOpen && this.connect(), Math.min(4000, 400 * this.retry));
    };
    ws.onerror = () => { /* onclose follows */ };
  }
  private raw(m: ClientMsg) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  /** Lobby-level messages are queued until the socket is open (for QUEUE_TTL_MS at most); match messages are dropped while offline (QUEUED). */
  send(m: ClientMsg) {
    if (this.ws && this.ws.readyState === 1) return this.raw(m);
    if (!QUEUED.has(m.t)) return;
    if (ONE_OF.has(m.t)) this.queue = this.queue.filter((q) => q.m.t !== m.t);
    this.queue.push({ m, at: performance.now() }); this.connect();
    setTimeout(() => this.expire(), QUEUE_TTL_MS + 50);
  }
  /** What is waiting for the socket (tests and the audit tools read it). */
  pending(): ClientMsg[] { return this.queue.map((q) => q.m); }
  private flush() {
    const now = performance.now(); const fresh: ClientMsg[] = [], stale: ClientMsg[] = [];
    for (const q of this.queue.splice(0)) (now - q.at <= QUEUE_TTL_MS ? fresh : stale).push(q.m);
    if (stale.length) this.onExpired?.(stale);
    for (const m of fresh) this.raw(m);
  }
  /** Gives up on what is waiting (the menu said it could not reach the server). */
  expire() { const now = performance.now(); const stale = this.queue.filter((q) => now - q.at > QUEUE_TTL_MS); if (!stale.length) return; this.queue = this.queue.filter((q) => now - q.at <= QUEUE_TTL_MS); this.onExpired?.(stale.map((q) => q.m)); }
  clearSession() { this.session = null; try { sessionStorage.removeItem('dr.session'); } catch { /* ignore */ } }
  leave() { this.send({ t: 'leave' }); this.clearSession(); }
  /** test hook: simulate a dropped connection */
  dropForTest() { this.ws?.close(); }
}
export const net = new Net();
