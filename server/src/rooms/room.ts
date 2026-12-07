/**
 * Lobbies and the socket side of a match: who is in the room, which socket gets what, and the real-time loop that
 * ticks the Match. Room owns everything a client must not be able to choose or learn: the two random numbers of a
 * match (both drawn here from the OS generator and never sent: the seed of the v1 generator, which a client can
 * nevertheless work out from the pickup table of the start message, and the key of the named streams, which nothing
 * sent depends on), the per-member tailoring of snapshots, the routing of private messages and the round-trip time
 * used for lag compensation.
 *
 * Debug scenes (shared/src/scenes.ts) are offered only when the server runs with ALLOW_SCENES=1: the host picks one
 * in the lobby (`scene`), and `start` then casts it. The roster becomes the scene's slots in order: humans fill the
 * human slots in lobby order, every other slot gets a bot that belongs to the scene (the lobby's own bots are sent
 * away first), and the match plays on the scene's map with the scene's seed. A scene starts with
 * CONFIG.scenes.minPlayers; the main mode still needs two.
 */
import type { WebSocket } from 'ws';
import { randomBytes } from 'node:crypto';
import { CONFIG, PLAYER_COLORS, SCENE_IDS, World, LobbyState, LobbyPlayer, ServerMsg, ClientMsg, DT, B, finite, clamp, InputCmd, sceneDef, type SceneDef, type SceneId, type Snapshot } from '@dr/shared';
import { Match, type MatchOpts } from '../gameplay/match';
import { sceneWorld } from '../gameplay/runScene';
import { scenes } from '../gameplay/systems/scenes';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I confusion
export const makeCode = () => Array.from(randomBytes(CONFIG.lobbyCodeLength), (b) => ALPHABET[b % ALPHABET.length]).join('');
export const cleanName = (n: unknown) => (typeof n === 'string' ? n : '').replace(/[^\w \-.!?]/g, '').trim().slice(0, 14) || 'Player';
const random32 = () => randomBytes(4).readUInt32LE(0);
/**
 * How long a member may be away before the room acts on it, ms: longer than a page reload. Past it, a host who is away
 * hands the host role to a connected player, and a member who was away when the room returned to the lobby loses the
 * seat (a lobby holds none). A shorter drop (reload, Wi-Fi blip) changes nothing.
 */
export const AWAY_MS = 10_000;

/**
 * `seed` and `ws` fix the match seed (and with it the stream key) and the public world seed (tests); a normal room
 * draws all three at random for every match and a scene brings its own. `debugHooks` (DEBUG_HOOKS=1) lets clients send `dbg`; `allowScenes`
 * (ALLOW_SCENES=1) lets the host pick a debug scene.
 */
export interface RoomOpts { winHeight?: number; debugHooks?: boolean; allowScenes?: boolean; seed?: number; ws?: number }
interface Member extends LobbyPlayer {
  token: string; ws: WebSocket | null; leftAt: number;
  rtt: number;                          // round trip, ms: what lag compensation rewinds by
  echoN: number; echoAt: number;        // the probe this socket has not answered yet (0 = none) and when it left
  measured: boolean;                    // this socket has answered a probe: from then on its own claim (`ping.r`) is ignored
  cast?: boolean;                       // a bot the selected scene brought: it leaves again when the room is back in the lobby
}

export class Room {
  members: Member[] = [];
  host = 0;
  phase: 'lobby' | 'match' | 'ended' = 'lobby';
  scene: SceneId | '' = '';             // the debug scene the host picked ('' = the normal match)
  match: Match | null = null;
  emptySince = 0;
  private timer: NodeJS.Timeout | null = null;
  private nextId = 0;
  private last = 0; private acc = 0; private snapAcc = 0;
  private echoSeq = 0; private lastEcho = -Infinity;

  constructor(public code: string, private world: World, private allowBots: boolean, private opts: RoomOpts = {}) {}

  get humans() { return this.members.filter((m) => !m.bot); }
  state(): LobbyState {
    const s: LobbyState = { code: this.code, host: this.host, phase: this.phase, allowBots: this.allowBots,
      players: this.members.map(({ id, name, color, ready, connected, bot }) => ({ id, name, color, ready, connected, bot })) };
    if (this.opts.allowScenes) { s.scenes = [...SCENE_IDS]; if (this.scene) s.scene = this.scene; } // a server without scenes sends the v1 lobby, byte for byte
    return s;
  }
  /** The fewest members a match can start with: two, or what the selected scene allows. */
  private get minPlayers() { return this.scene ? CONFIG.scenes.minPlayers : 2; }
  send(m: Member, msg: ServerMsg) { if (m.ws && m.ws.readyState === 1) m.ws.send(JSON.stringify(msg)); }
  broadcast(msg: ServerMsg) { const s = JSON.stringify(msg); for (const m of this.members) if (m.ws && m.ws.readyState === 1) m.ws.send(s); }
  pushLobby() { this.broadcast({ t: 'lobby', state: this.state() }); }

  /** Returns the new member, or an error code. Enforces the 4 player cap on the server. */
  add(ws: WebSocket | null, name: string, bot = false): Member | string {
    if (this.members.length >= CONFIG.maxPlayers) return 'full';
    if (this.phase !== 'lobby') return 'in_progress';
    const used = new Set(this.members.map((m) => m.color)); let color = 0; while (used.has(color)) color++;
    const m: Member = { id: this.nextId++, name: bot ? `[BOT] ${name}` : name, color, ready: bot, connected: true, bot, token: randomBytes(12).toString('hex'), ws, leftAt: 0, rtt: 0, echoN: 0, echoAt: 0, measured: false };
    if (!this.members.length) this.host = m.id;
    this.members.push(m); this.emptySince = 0;
    return m;
  }

  rejoin(ws: WebSocket, token: string): Member | null {
    const m = this.members.find((x) => x.token === token && !x.bot); if (!m) return null;
    try { m.ws?.close(); } catch { /* ignore */ }
    m.ws = ws; m.connected = true; m.leftAt = 0; this.emptySince = 0;
    m.echoN = 0; m.measured = false; // a new socket proves its round trip again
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
      case 'scene':
        if (!this.opts.allowScenes) { this.send(m, { t: 'err', code: 'scenes_off', msg: 'This server does not offer debug scenes' }); break; }
        if (m.id !== this.host || this.phase !== 'lobby') break;
        if (msg.id !== '' && !(SCENE_IDS as readonly unknown[]).includes(msg.id)) { this.send(m, { t: 'err', code: 'bad_scene', msg: 'No such scene' }); break; }
        this.scene = msg.id as SceneId | ''; this.pushLobby(); break;
      case 'start':
        if (m.id !== this.host || this.phase !== 'lobby') break;
        if (this.members.length < this.minPlayers) { this.send(m, { t: 'err', code: 'need_players', msg: 'At least two players are needed' }); break; }
        this.start(m); break;
      case 'again': if (m.id === this.host && this.phase === 'ended' && this.members.length >= this.minPlayers) this.start(m); break;
      case 'lobby':
        if (m.id !== this.host || this.phase === 'lobby') break;
        this.stop(); this.phase = 'lobby'; this.members = this.members.filter((x) => !x.cast);
        for (const x of this.members) x.ready = x.bot;
        this.pushLobby();
        // a member still away has AWAY_MS to come back (rejoin works in the lobby too); then sweep frees the seat. No loop runs in the lobby
        { const away = this.members.filter((y) => !y.bot && !y.connected && y.leftAt);
          if (away.length) setTimeout(() => this.sweep(), Math.max(...away.map((y) => y.leftAt)) + AWAY_MS + 1 - Date.now()).unref?.(); }
        break;
      case 'in': {
        if (!this.match || this.phase !== 'match') break;
        const b = finite(msg.b) | 0;
        const inp: InputCmd = {
          seq: finite(msg.s) | 0, mx: clamp(finite(msg.mx), -1, 1), my: clamp(finite(msg.my), -1, 1), yaw: finite(msg.yw) % (Math.PI * 2), pitch: clamp(finite(msg.pt), -1.5, 1.5),
          sneak: !!(b & B.sneak), cover: !!(b & B.cover), rampage: !!(b & B.rampage), brake: !!(b & B.brake), throttle: clamp(finite(msg.th), -1, 1), steer: clamp(finite(msg.st), -1, 1),
          sprint: !!(b & B.sprint), roll: !!(b & B.roll), // v2 (Build 2): only stepPlayer2 reads them; the v1 step ignores both
        };
        this.match.queueInput(m.id, inp); break;
      }
      case 'fire':
        if (this.match && this.phase === 'match' && Array.isArray(msg.d) && msg.d.length === 3 && msg.d.every((v) => typeof v === 'number' && Number.isFinite(v)))
          this.match.fire(m.id, msg.d, (m.rtt / 2 + CONFIG.interpDelayMs) / 1000);
        break;
      case 'act': if (this.match && this.phase === 'match' && typeof msg.a === 'string') this.match.action(m.id, msg.a, finite(msg.v) | 0, finite(msg.w) | 0); break;
      case 'dbg': if (this.opts.debugHooks && this.match) this.match.debug(m.id, String(msg.c), finite(msg.a), finite(msg.b), finite(msg.d)); break;
      case 'ping':
        // a v1 client reports its own round trip and never answers `echo`: its number is believed only until this socket has been measured
        if (!m.measured) m.rtt = clamp(finite((msg as { r?: number }).r), 0, 1000);
        this.send(m, { t: 'pong', c: finite(msg.c), s: this.match ? Math.round(this.match.time * 1000) : 0 }); break;
      case 'echo': {
        if (!m.echoN || msg.n !== m.echoN) break; // only the outstanding probe counts, and only once
        const ms = clamp(performance.now() - m.echoAt, 0, 1000); m.echoN = 0;
        m.rtt = m.measured ? m.rtt * 0.7 + ms * 0.3 : ms; m.measured = true; break;
      }
    }
  }

  /**
   * Server-measured round trip: every connected member gets a numbered `echo` and answers it at once; the delay of
   * the answer is the sample. A probe still unanswered when the next one leaves is simply replaced.
   */
  probe(now = performance.now()) {
    for (const m of this.members) {
      if (!m.ws || m.ws.readyState !== 1) continue;
      m.echoN = ++this.echoSeq; m.echoAt = now; this.send(m, { t: 'echo', n: m.echoN });
    }
  }

  /** The host starts (or restarts) the match: the selected scene when there is one and it can be cast, else the normal match. */
  private start(host: Member) {
    // three independent numbers: the seed of the v1 generator (unpredictable before the match, but the start message gives it away),
    // the key of the named streams (the real secret: nothing a client is sent depends on it) and the public world seed (MatchInit.ws)
    if (!this.scene) return this.startMatch(this.world, { seed: this.opts.seed ?? random32(), sk: this.opts.seed ?? random32(), ws: this.opts.ws ?? random32() });
    const def = sceneDef(this.scene);
    if (!this.castScene(def)) { this.send(host, { t: 'err', code: 'scene_full', msg: 'This scene has fewer player slots than the lobby has players' }); return; }
    this.startMatch(sceneWorld(def, this.world), { seed: def.seed, ws: def.seed, systems: [scenes(def)] });
  }

  /**
   * Makes the member list the scene's cast, in slot order. False (and nothing changed) when there are more humans
   * than human slots. The bots of an earlier cast and the lobby's own are replaced by the ones this scene needs.
   */
  private castScene(def: SceneDef): boolean {
    const humans = this.humans; const used = new Set(humans.map((m) => m.color)); let h = 0;
    if (humans.length > def.players.filter((sp) => !sp.bot).length) return false;
    this.members = def.players.map((sp): Member => {
      if (!sp.bot && h < humans.length) return humans[h++];
      let color = 0; while (used.has(color)) color++; used.add(color);
      return { id: this.nextId++, name: `[BOT] ${sp.bot ? 'Dummy' : 'Stand-in'}`, color, ready: true, connected: true, bot: true, cast: true, token: randomBytes(12).toString('hex'), ws: null, leftAt: 0, rtt: 0, echoN: 0, echoAt: 0, measured: false };
    });
    return true;
  }

  private startMatch(world: World, opts: MatchOpts) {
    this.stop();
    const roster = this.state().players;
    this.match = new Match(world, roster, { ...opts, winHeight: this.opts.winHeight });
    this.match.onEvent = (e) => { this.broadcast({ t: 'ev', e }); if (e.k === 'win') { this.phase = 'ended'; this.pushLobby(); } };
    this.match.onPrivate = (id, msg) => { const m = this.members.find((x) => x.id === id); if (m) this.send(m, msg); };
    for (const m of this.members) { const p = this.match.players.get(m.id)!; p.connected = m.connected; }
    this.phase = 'match'; this.pushLobby();
    for (const m of this.members) this.send(m, this.match.init(m.id, roster));
    this.last = performance.now(); this.acc = 0; this.snapAcc = 0; this.lastEcho = -Infinity;
    this.timer = setInterval(() => this.loop(), 1000 / CONFIG.tickRate / 2);
  }

  private loop() {
    const match = this.match; if (!match) return;
    const now = performance.now(); this.acc += Math.min(0.25, (now - this.last) / 1000); this.snapAcc += (now - this.last) / 1000; this.last = now;
    let ticked = false;
    while (this.acc >= DT) { match.tick(); this.acc -= DT; ticked = true; }
    if (ticked && this.snapAcc >= 1 / CONFIG.snapshotRate) { this.snapAcc %= 1 / CONFIG.snapshotRate; this.sendSnapshots(); }
    if (now - this.lastEcho >= CONFIG.net.echoEveryMs) { this.lastEcho = now; this.probe(now); }
    this.sweep();
  }

  /**
   * The rules for members who are away, by the wall clock. In a match: the seat is held for CONFIG.reconnectGraceMs,
   * and a host away longer than AWAY_MS passes the host role to a connected player (so someone present can restart or
   * end the match; it does not come back). In the lobby: the seat goes after AWAY_MS.
   */
  sweep(now = Date.now()) {
    for (const m of [...this.members]) {
      if (m.bot || m.connected || !m.leftAt) continue;
      const gone = now - m.leftAt;
      if (gone > CONFIG.reconnectGraceMs || (this.phase === 'lobby' && gone > AWAY_MS)) this.remove(m);
      else if (gone > AWAY_MS && this.host === m.id) { const next = this.humans.find((h) => h.connected); if (next) { this.host = next.id; this.pushLobby(); } }
    }
  }

  /** Every connected member gets its own tailored snapshot: its private block, nobody else's inventory. The public part is built once for all of them. */
  sendSnapshots() {
    const match = this.match; if (!match) return;
    let base: Snapshot | undefined;
    for (const m of this.members) if (m.ws && m.ws.readyState === 1) m.ws.send(JSON.stringify(match.snapshotFor(m.id, base ??= match.snapshot())));
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; this.match = null; }
}

export class LobbyManager {
  rooms = new Map<string, Room>();
  constructor(private world: World, private allowBots: boolean, private opts: RoomOpts = {}) {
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
