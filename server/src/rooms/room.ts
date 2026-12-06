import type { WebSocket } from 'ws';
import { randomBytes } from 'node:crypto';
import { CONFIG, PLAYER_COLORS, World, LobbyState, LobbyPlayer, ServerMsg, ClientMsg, DT, B, finite, clamp, InputCmd } from '@dr/shared';
import { Match } from '../gameplay/match';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I confusion
export const makeCode = () => Array.from(randomBytes(CONFIG.lobbyCodeLength), (b) => ALPHABET[b % ALPHABET.length]).join('');
export const cleanName = (n: unknown) => (typeof n === 'string' ? n : '').replace(/[^\w \-.!?]/g, '').trim().slice(0, 14) || 'Player';

interface Member extends LobbyPlayer { token: string; ws: WebSocket | null; leftAt: number; rtt: number }

export class Room {
  members: Member[] = [];
  host = 0;
  phase: 'lobby' | 'match' | 'ended' = 'lobby';
  match: Match | null = null;
  emptySince = 0;
  private timer: NodeJS.Timeout | null = null;
  private nextId = 0;
  private last = 0; private acc = 0; private snapAcc = 0;

  constructor(public code: string, private world: World, private allowBots: boolean, private opts: { winHeight?: number; debugHooks?: boolean } = {}) {}

  get humans() { return this.members.filter((m) => !m.bot); }
  state(): LobbyState {
    return { code: this.code, host: this.host, phase: this.phase, allowBots: this.allowBots,
      players: this.members.map(({ id, name, color, ready, connected, bot }) => ({ id, name, color, ready, connected, bot })) };
  }
  send(m: Member, msg: ServerMsg) { if (m.ws && m.ws.readyState === 1) m.ws.send(JSON.stringify(msg)); }
  broadcast(msg: ServerMsg) { const s = JSON.stringify(msg); for (const m of this.members) if (m.ws && m.ws.readyState === 1) m.ws.send(s); }
  pushLobby() { this.broadcast({ t: 'lobby', state: this.state() }); }

  /** Returns the new member, or an error code. Enforces the 4 player cap on the server. */
  add(ws: WebSocket | null, name: string, bot = false): Member | string {
    if (this.members.length >= CONFIG.maxPlayers) return 'full';
    if (this.phase !== 'lobby') return 'in_progress';
    const used = new Set(this.members.map((m) => m.color)); let color = 0; while (used.has(color)) color++;
    const m: Member = { id: this.nextId++, name: bot ? `[BOT] ${name}` : name, color, ready: bot, connected: true, bot, token: randomBytes(12).toString('hex'), ws, leftAt: 0, rtt: 0 };
    if (!this.members.length) this.host = m.id;
    this.members.push(m); this.emptySince = 0;
    return m;
  }

  rejoin(ws: WebSocket, token: string): Member | null {
    const m = this.members.find((x) => x.token === token && !x.bot); if (!m) return null;
    try { m.ws?.close(); } catch { /* ignore */ }
    m.ws = ws; m.connected = true; m.leftAt = 0; this.emptySince = 0;
    const p = this.match?.players.get(m.id); if (p) { p.connected = true; this.match!.rejoined(m.id); }
    this.send(m, { t: 'joined', code: this.code, you: m.id, token: m.token });
    this.pushLobby();
    if (this.match && this.phase !== 'lobby') this.send(m, this.match.init(m.id, this.state().players));
    return m;
  }

  /** Socket dropped. In a match we hold the slot for a grace period so the player can reconnect. */
  disconnect(m: Member, leaving = false) {
    m.ws = null; m.connected = false; m.leftAt = Date.now();
    const p = this.match?.players.get(m.id); if (p) p.connected = false;
    if (leaving || this.phase === 'lobby') this.remove(m); else this.pushLobby();
    if (!this.humans.some((h) => h.connected)) this.emptySince = Date.now();
  }

  private remove(m: Member) {
    this.members = this.members.filter((x) => x !== m);
    this.match?.removePlayer(m.id);
    if (this.host === m.id) { const next = this.humans.find((h) => h.connected) ?? this.humans[0]; if (next) this.host = next.id; }
    this.pushLobby();
  }

  handle(m: Member, msg: ClientMsg) {
    switch (msg.t) {
      case 'ready': m.ready = !!msg.v; this.pushLobby(); break;
      case 'color': {
        const c = finite(msg.c, -1) | 0;
        if (this.phase === 'lobby' && c >= 0 && c < PLAYER_COLORS.length && !this.members.some((x) => x.color === c)) { m.color = c; this.pushLobby(); }
        break;
      }
      case 'bot':
        if (!this.allowBots || m.id !== this.host || this.phase !== 'lobby') break;
        if (msg.add) { const r = this.add(null, ['Biscuit', 'Waffles', 'Pickle', 'Noodle'][this.members.length % 4], true); if (typeof r === 'string') this.send(m, { t: 'err', code: r, msg: 'Lobby is full' }); }
        else { const b = [...this.members].reverse().find((x) => x.bot); if (b) this.remove(b); }
        this.pushLobby(); break;
      case 'start':
        if (m.id !== this.host || this.phase !== 'lobby') break;
        if (this.members.length < 2) { this.send(m, { t: 'err', code: 'need_players', msg: 'At least two players are needed' }); break; }
        this.startMatch(); break;
      case 'again': if (m.id === this.host && this.phase === 'ended' && this.members.length >= 2) this.startMatch(); break;
      case 'lobby': if (m.id === this.host && this.phase !== 'lobby') { this.stop(); this.phase = 'lobby'; for (const x of this.members) x.ready = x.bot; this.pushLobby(); } break;
      case 'in': {
        if (!this.match || this.phase !== 'match') break;
        const b = finite(msg.b) | 0;
        const inp: InputCmd = {
          seq: finite(msg.s) | 0, mx: clamp(finite(msg.mx), -1, 1), my: clamp(finite(msg.my), -1, 1), yaw: finite(msg.yw) % (Math.PI * 2), pitch: clamp(finite(msg.pt), -1.5, 1.5),
          sneak: !!(b & B.sneak), cover: !!(b & B.cover), rampage: !!(b & B.rampage), brake: !!(b & B.brake), throttle: clamp(finite(msg.th), -1, 1), steer: clamp(finite(msg.st), -1, 1),
        };
        this.match.queueInput(m.id, inp); break;
      }
      case 'fire':
        if (this.match && this.phase === 'match' && Array.isArray(msg.d) && msg.d.length === 3 && msg.d.every((v) => typeof v === 'number' && Number.isFinite(v)))
          this.match.fire(m.id, msg.d, (m.rtt / 2 + CONFIG.interpDelayMs) / 1000);
        break;
      case 'act': if (this.match && this.phase === 'match' && typeof msg.a === 'string') this.match.action(m.id, msg.a, finite(msg.v) | 0); break;
      case 'dbg': if (this.opts.debugHooks && this.match) this.match.debug(m.id, String(msg.c), finite(msg.a), finite(msg.b)); break;
      case 'ping': m.rtt = clamp(finite((msg as { r?: number }).r), 0, 1000); this.send(m, { t: 'pong', c: finite(msg.c), s: this.match ? Math.round(this.match.time * 1000) : 0 }); break;
    }
  }

  private startMatch() {
    this.stop();
    const roster = this.state().players;
    this.match = new Match(this.world, roster, { seed: (Date.now() & 0x7fffffff) ^ this.code.charCodeAt(0), winHeight: this.opts.winHeight });
    this.match.onEvent = (e) => { this.broadcast({ t: 'ev', e }); if (e.k === 'win') { this.phase = 'ended'; this.pushLobby(); } };
    for (const m of this.members) { const p = this.match.players.get(m.id)!; p.connected = m.connected; }
    this.phase = 'match'; this.pushLobby();
    for (const m of this.members) this.send(m, this.match.init(m.id, roster));
    this.last = performance.now(); this.acc = 0; this.snapAcc = 0;
    this.timer = setInterval(() => this.loop(), 1000 / CONFIG.tickRate / 2);
  }

  private loop() {
    const match = this.match; if (!match) return;
    const now = performance.now(); this.acc += Math.min(0.25, (now - this.last) / 1000); this.snapAcc += (now - this.last) / 1000; this.last = now;
    let ticked = false;
    while (this.acc >= DT) { match.tick(DT); this.acc -= DT; ticked = true; }
    if (ticked && this.snapAcc >= 1 / CONFIG.snapshotRate) { this.snapAcc %= 1 / CONFIG.snapshotRate; this.broadcast(match.snapshot()); }
    // drop players whose reconnect window ran out
    for (const m of [...this.members]) if (!m.bot && !m.connected && m.leftAt && Date.now() - m.leftAt > CONFIG.reconnectGraceMs) this.remove(m);
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; this.match = null; }
}

export class LobbyManager {
  rooms = new Map<string, Room>();
  constructor(private world: World, private allowBots: boolean, private opts: { winHeight?: number; debugHooks?: boolean } = {}) {
    setInterval(() => { // sweep abandoned lobbies (in-memory only, by design)
      for (const [code, r] of this.rooms) if (r.emptySince && Date.now() - r.emptySince > 60_000) { r.stop(); this.rooms.delete(code); }
    }, 10_000).unref();
  }
  create(): Room {
    let code = makeCode(); while (this.rooms.has(code)) code = makeCode();
    const r = new Room(code, this.world, this.allowBots, this.opts); this.rooms.set(code, r); return r;
  }
  get(code: unknown): Room | undefined { return typeof code === 'string' ? this.rooms.get(code.trim().toUpperCase()) : undefined; }
}
