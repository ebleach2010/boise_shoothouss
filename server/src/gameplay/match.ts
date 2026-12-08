/**
 * Authoritative match simulation: the core. No sockets in here: Room feeds it inputs and broadcasts what it emits,
 * and the unit tests drive it directly. Clients never tell the server about kills, health, ammo, growth, pickups,
 * destruction or victory - all of that is decided on this side of the wire.
 *
 * Match is the MatchHost of system.ts. This file owns the state of a match, the life of a player (creation, respawn,
 * leaving), the client intents, and the tick: whose turn it is, which command is executed or discarded, the core
 * movement step and flattened buildings. Combat lives in combat.ts, the wire forms in wire.ts (the methods here
 * delegate) and the v1 taxi in taxi.ts; everything else is a system under systems/, called at the CALL SITES of
 * system.ts.
 */
import {
  CONFIG, WEAPONS, WeaponId, World, MoveState2, VehState, InputCmd, GameEvent, ServerMsg, Snapshot, MatchInit, LobbyPlayer, MM, PickupKind,
  stepPlayer, stepPlayer2, newMoveOut, stepVehicle, makeMoveState, hitboxHeight, hitboxRadius, emptyInput, DT, heightForKills, maxHealthForKills, playerRadius, winHeight,
  mulberry32, streamSeed, clamp,
} from '@dr/shared';
import { SystemRegistry, inertServices, type MatchHost, type MatchSystem, type Services, type SystemId, type HitCyl, type ShotHit } from './system';
import { BUILTIN, BUILTIN_IDS } from './systems';
import { generatePickups } from './systems/pickups';
import * as combat from './combat';
import type { AsFired } from './combat';
import * as wire from './wire';
import { taxiPhase, taxiServices } from './taxi';

export interface Ammo { mag: number; reserve: number }
/** One lag-compensation sample: where a player's hit cylinder stood at time `t` (feet at y) and the shape its stance gave it (hitboxHeight / hitboxRadius, m). */
export interface HistEntry { t: number; x: number; y: number; z: number; hh: number; hr: number }
export interface Player extends MoveState2 {
  id: number; name: string; color: number; bot: boolean; connected: boolean; gone: boolean;
  baseH: number;                        // PERMANENT height, from kills. Growth, attack scale, the underdog bonus and the win check read this; `h` (= baseH x hMult, kept by Match.setHeight) is the body in the world
  pitch: number; kills: number; lifetimeKills: number; deaths: number; hp: number; maxHp: number; alive: boolean;
  respawnAt: number; protectedUntil: number; flash: boolean; vehicle: number; weapon: WeaponId;
  owned: Set<WeaponId>; ammo: Record<string, Ammo>; grenades: number; healthPacks: number;
  reloadUntil: number; nextFireAt: number; lastSeq: number; queue: InputCmd[]; credit: number; lastInput: InputCmd;
  ramUntil: number; hist: HistEntry[];
  idle?: number;                        // consecutive ticks stepped without a command of its own (sim.ts, "who steps when"); only counted while that rule is in force
  rollOwed?: boolean;                   // a discarded command carried the one-shot roll bit: the next executed command gets it
  quiet?: number;                       // v1 rule only: consecutive ticks a CONNECTED player ran no command (a hidden tab); past net.holdTicks its taxi coasts and it stops `moving` (Match.quiet)
}
export interface Vehicle extends VehState { id: number; lights: boolean; driver: number }
export interface Pickup { id: number; kind: PickupKind; x: number; z: number; avail: boolean; respawnAt: number }
export interface Projectile {
  id: number; kind: 'grenade' | 'rocket'; owner: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; mult: number; scale: number; dmgScale: number;
  from: AsFired;                        // the owner as it was at launch: the blast hits with that size and credits that life, never a later one
}
export interface MatchOpts {
  seed?: number; winHeight?: number;
  sk?: number;                          // SECRET key of the named random streams (Match.stream). Room draws it at random for every match; absent = `seed`, so a test or a scene that fixes the seed fixes its streams too
  systems?: MatchSystem[];              // extra systems, registered before `init` runs; hooks run in SYSTEMS order whatever the order here. One with the id of a built-in takes its place (a scene brings its own `scenes`, a test a stand-in)
  builtin?: readonly SystemId[];        // which of the game's own systems (systems/index.ts) this match runs; default all. Tests pass a short list to study one alone
}

// scratch (single thread; every value is read before anything else can run)
const CYL: HitCyl = { x: 0, y: 0, z: 0, r: 0, h: 0 };
const QUIET = emptyInput(); // what a silent driver's taxi gets: hands off the wheel and the pedals (read only)
const MOVE_OUT = newMoveOut(); // what stepPlayer2 reports for the command being executed; read by postMove before the next step
/**
 * `dbg tp` never aims further from the origin than this, m. Far outside any map, so the world edge places the player
 * exactly as before; and small enough that World's grid walk ends: it counts cells one at a time, and past 2^53 a
 * count no longer changes (one `tp` to 1e21 used to freeze the whole server).
 */
const TP_MAX = 1e6;
/** Match.settle: rings `ring` body radii apart (at least 0.5 m), out to `reach` metres or `reachR` radii, whichever is more. */
const SETTLE = { ring: 0.5, reach: 60, reachR: 3 };

export class Match implements MatchHost {
  time = 0;
  tickN = 0;
  over = false;
  winner = -1;
  players = new Map<number, Player>();
  vehicles: Vehicle[] = [];
  pickups: Pickup[];
  projectiles: Projectile[] = [];
  nextProj = 1;                         // id of the next grenade or rocket (combat.ts)
  destroyed = new Map<number, number>();
  destroyedSet = new Set<number>();
  winH: number;
  readonly seed: number;
  readonly ws: number;
  private readonly sk: number;          // key of the named streams: never sent, never readable by a system, and nothing a client is sent before a stream is drawn from depends on it
  rng: () => number;
  readonly systems = new SystemRegistry();
  readonly services: Services = inertServices();
  /** Public events: Room sends them to every member. */
  onEvent: (e: GameEvent) => void = () => {};
  /** Private messages (emitTo, sendTo): Room sends them to that player's socket only. */
  onPrivate: (playerId: number, msg: ServerMsg) => void = () => {};
  /** viewer -> target -> the pose that viewer was last sent (wire.ts, exposure.cullHidden only). */
  readonly shown = new Map<number, Map<number, [x: number, z: number, yw: number, pt: number]>>();
  private spawnPts: number[][];
  private streams = new Map<string, () => number>();

  constructor(public world: World, roster: LobbyPlayer[], opts: MatchOpts = {}) {
    this.seed = opts.seed ?? 12345; this.ws = opts.ws ?? 1; this.sk = opts.sk ?? this.seed;
    this.rng = mulberry32(this.seed);
    this.winH = opts.winHeight ?? winHeight(world.tallest);
    this.spawnPts = world.map.spawns.slice();
    const pts = this.pickSeparated(roster.length);
    roster.forEach((lp, i) => { // a taxi for everyone, and its player at the same spot: who sits where is the seats system's business
      const s = pts[i]; const yaw = Math.atan2(-Math.cos(s[2]), -Math.sin(s[2]));
      this.vehicles.push({ id: i, x: s[0], z: s[1], yaw, speed: 0, engine: true, lights: false, driver: -1 });
      const p = this.makePlayer(lp); p.x = s[0]; p.z = s[1]; p.yaw = yaw;
      this.players.set(lp.id, p);
    });
    this.pickups = generatePickups(world, this.rng);
    // the services core answers itself: the temporary size multiplier here, a v1 taxi's body and damage in taxi.ts
    this.services.setHeightMult = (p, mult) => {
      p.hMult = mult > 0 && mult !== 1 && Number.isFinite(mult) ? mult : undefined;
      this.setHeight(p, p.baseH); this.refit(p);
    };
    taxiServices(this);
    const extra = opts.systems ?? [];
    for (const id of opts.builtin ?? BUILTIN_IDS) if (!extra.some((s) => s.id === id)) this.systems.add(BUILTIN[id]!());
    for (const s of extra) this.systems.add(s);
    // nothing emitted from here reaches anyone: Room attaches onEvent / onPrivate after the constructor returns
    this.systems.run('init', this);
    for (const p of this.players.values()) this.systems.run('onSpawn', this, p);
  }

  private pickSeparated(n: number): number[][] {
    const pool = this.spawnPts.slice(); const out: number[][] = [];
    out.push(pool.splice(Math.floor(this.rng() * pool.length), 1)[0]);
    while (out.length < n && pool.length) { // farthest-point sampling keeps the taxis apart
      let bi = 0, bd = -1;
      pool.forEach((c, i) => { const d = Math.min(...out.map((o) => Math.hypot(o[0] - c[0], o[1] - c[1]))); if (d > bd) { bd = d; bi = i; } });
      out.push(pool.splice(bi, 1)[0]);
    }
    while (out.length < n) out.push([out.length * 8, 0, 0]);
    return out;
  }

  // ------------------------------------------------------------------ players
  private makePlayer(lp: LobbyPlayer): Player {
    const p: Player = {
      ...makeMoveState(0), // the v2 movement block is there from the start: MeSnap.mv carries it, stepPlayer2 will step it
      id: lp.id, name: lp.name, color: lp.color, bot: lp.bot, connected: true, gone: false, baseH: 0, pitch: 0,
      kills: 0, lifetimeKills: 0, deaths: 0, hp: 0, maxHp: 0, alive: true, respawnAt: 0, protectedUntil: 0, flash: false, vehicle: -1,
      weapon: 'pistol', owned: new Set<WeaponId>(), ammo: {}, grenades: 0, healthPacks: 0, reloadUntil: 0, nextFireAt: 0,
      lastSeq: 0, queue: [], credit: 2, lastInput: emptyInput(), ramUntil: 0, hist: [],
    };
    this.resetLife(p);
    return p;
  }

  /** Everything that death takes away: size (also a temporary one), health, streak, pickups. Lifetime kills stay on the scoreboard. The seat was cleared at the kill (services.unseat). */
  private resetLife(p: Player) {
    if (p.hMult !== undefined) p.hMult = undefined;
    p.kills = 0; this.setHeight(p, heightForKills(0)); p.maxHp = maxHealthForKills(0); p.hp = p.maxHp; p.alive = true;
    p.cover = null; p.rampage = false; p.flash = false;
    p.owned = new Set<WeaponId>(['pistol', 'blade']); p.weapon = 'pistol';
    p.ammo = { pistol: { mag: WEAPONS.pistol.magazine, reserve: WEAPONS.pistol.startReserve } };
    p.grenades = 0; p.healthPacks = 0; p.reloadUntil = 0; p.nextFireAt = 0;
  }

  /**
   * The one writer of Player.h: the permanent height (the kill ladder) times the temporary multiplier (hMult).
   * v1 rewinds where a target was, never how big it was, so the stances already recorded follow the new size
   * (exact: every size on the ladder is a power of two times the first).
   */
  setHeight(p: Player, baseH: number) {
    const h = baseH * (p.hMult ?? 1); p.baseH = baseH;
    if (h === p.h) return;
    const k = h / p.h; for (const e of p.hist) { e.hh *= k; e.hr *= k; }
    p.h = h;
  }

  /**
   * After a size change: too tall for the wall it hides behind, or for the seat it is in (thrown out, with the `eject`
   * event); and on foot, standing inside a building it no longer fits in (an interior too low for it): moved out to
   * the nearest open spot (settle).
   */
  refit(p: Player) {
    if (p.cover && p.h > this.world.buildings[p.cover.b].h) p.cover = null;
    if (p.vehicle >= 0 && p.h > CONFIG.vehicle.maxDriverHeight) { this.services.eject(p, true); this.emit({ k: 'eject', i: p.id }); }
    if (p.vehicle < 0 && p.alive) this.settle(p);
  }

  /** True when (x, z) is inside a building a body of height `h` cannot be in: not destroyed, not an interior at its size, not one its rampage flattens. */
  private inSolid(x: number, z: number, h: number, rampage: boolean): boolean {
    const b = this.world.buildingAt(x, z, this.destroyedSet);
    return !!b && !this.world.isEnterable(b, h) && !(rampage && h > b.h);
  }

  /**
   * A body whose centre ended up inside a building it cannot be in (it grew in an interior that no longer admits it)
   * goes to the nearest spot outside, searched ring by ring outwards (rings SETTLE.ring radii apart, at least 0.5 m,
   * out to SETTLE.reach metres or SETTLE.reachR radii, whichever is more) in a fixed order: the first spot where it
   * touches nothing, else the nearest where at least its centre is outside. A body that only overlaps a wall stays:
   * collision moves it, no faster than it runs (sim.ts).
   */
  private settle(p: Player) {
    const r = playerRadius(p.h), h = p.h, rampage = p.rampage;
    if (!this.inSolid(p.x, p.z, h, rampage)) return;
    const step = Math.max(0.5, r * SETTLE.ring), reach = Math.max(SETTLE.reach, r * SETTLE.reachR), pos = { x: 0, z: 0 };
    let lx = NaN, lz = NaN;
    for (let d = step; d <= reach; d += step) {
      const n = Math.min(64, Math.max(8, Math.ceil((2 * Math.PI * d) / step)));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 2 * Math.PI, x = p.x + Math.sin(a) * d, z = p.z - Math.cos(a) * d;
        if (Math.hypot(x, z) > this.world.radius - r || this.inSolid(x, z, h, rampage)) continue;
        pos.x = x; pos.z = z;
        if (!this.world.collideCircle(pos, r, h, { destroyed: this.destroyedSet, rampage })) { p.x = x; p.z = z; p.cover = null; return; }
        if (Number.isNaN(lx)) { lx = x; lz = z; }
      }
    }
    if (!Number.isNaN(lx)) { p.x = lx; p.z = lz; p.cover = null; }
  }

  private respawn(p: Player) {
    this.resetLife(p);
    // safest spawn = the one farthest from every living opponent
    let best = this.spawnPts[0], bd = -1;
    for (const s of this.spawnPts) {
      let d = 1e9;
      for (const q of this.players.values()) if (q !== p && q.alive && !q.gone) d = Math.min(d, Math.hypot(q.x - s[0], q.z - s[1]) - q.h * 3);
      d += this.rng() * 40;
      if (d > bd) { bd = d; best = s; }
    }
    const pos = { x: best[0] + Math.sin(best[2]) * 3.2, z: best[1] - Math.cos(best[2]) * 3.2 }; // step off the roadway
    this.world.collideCircle(pos, playerRadius(p.h), p.h, { destroyed: this.destroyedSet });
    p.x = pos.x; p.z = pos.z; p.protectedUntil = this.time + CONFIG.respawn.protection; p.hist.length = 0;
    if (p.owed) p.owed = 0; if (p.idle) p.idle = 0; if (p.rollOwed) p.rollOwed = false; // a new life starts with no input debt
    this.emit({ k: 'spawn', i: p.id, x: r2(p.x), z: r2(p.z) });
    this.systems.run('onSpawn', this, p);
  }

  removePlayer(id: number) {
    const p = this.players.get(id); if (!p) return;
    this.services.unseat(p);
    p.gone = true; p.alive = false; p.respawnAt = Infinity;
    this.shown.delete(id);
    this.systems.run('onRemove', this, p);
  }

  /** The player's client restarted (page reload / reconnect): its input numbering starts again from 1, so forget where the old one had got to. */
  rejoined(id: number) {
    const p = this.players.get(id); if (!p) return;
    p.lastSeq = 0; p.queue.length = 0; p.lastInput = { ...emptyInput(0), yaw: p.yaw, pitch: p.pitch }; if (p.quiet) p.quiet = 0;
    if (p.owed) p.owed = 0; if (p.idle) p.idle = 0; if (p.rollOwed) p.rollOwed = false; // the new client has no pending commands to discard
    this.systems.run('onRejoin', this, p);
  }

  // ------------------------------------------------------------------ client intents
  queueInput(id: number, inp: InputCmd) {
    const p = this.players.get(id); if (!p || p.gone) return;
    if (inp.seq <= p.lastSeq && p.queue.length === 0 && inp.seq !== 0) return; // stale / replayed
    p.queue.push(inp); if (p.queue.length > 10) p.queue.splice(0, p.queue.length - 10);
  }

  /** An `act` intent: the systems first (the first that handles it wins), then the two actions that are core's own. */
  action(id: number, a: string, v = 0, w = 0) {
    const p = this.players.get(id); if (!p || !p.alive || this.over) return;
    if (this.systems.first('onAction', this, p, a, v, w)) return;
    if (a === 'flash') { p.flash = !p.flash; this.emit({ k: 'snd', s: 'lights', i: p.id }); }
    else if (a === 'heal' && p.healthPacks > 0 && p.hp < p.maxHp) { p.healthPacks--; p.hp = Math.min(p.maxHp, p.hp + p.maxHp * CONFIG.pickups.healFraction); this.emit({ k: 'snd', s: 'heal', i: p.id }); }
  }

  /** Test/dev hooks (server must be started with DEBUG_HOOKS=1). */
  debug(id: number, cmd: string, a: number, b: number, d = 0) {
    const p = this.players.get(id); if (!p || !p.alive) return;
    if (this.systems.first('onDebug', this, p, cmd, a, b, d)) return;
    if (cmd === 'tp') {
      if (p.vehicle >= 0) this.services.eject(p, false);
      const pos = { x: clamp(a, -TP_MAX, TP_MAX), z: clamp(b, -TP_MAX, TP_MAX) }; this.world.collideCircle(pos, playerRadius(p.h), p.h, { destroyed: this.destroyedSet }); p.x = pos.x; p.z = pos.z; p.cover = null; p.protectedUntil = 0;
    }
    else if (cmd === 'grow') { const k = clamp(a | 0, 0, this.maxGrowKills()); const pct = p.hp / p.maxHp; p.kills = k; this.setHeight(p, heightForKills(k)); p.maxHp = maxHealthForKills(k); p.hp = p.maxHp * pct; if (p.vehicle >= 0 && p.h > CONFIG.vehicle.maxDriverHeight) this.services.eject(p, true); if (p.vehicle < 0) this.settle(p); }
    else if (cmd === 'give') { for (const w of ['smg', 'rifle', 'sniper', 'rocket'] as WeaponId[]) { p.owned.add(w); p.ammo[w] = { mag: WEAPONS[w].magazine, reserve: WEAPONS[w].maxReserve }; } p.grenades = 4; p.healthPacks = 2; p.ammo.pistol.reserve = 32; }
    else if (cmd === 'hp') { p.hp = clamp(a, 1, p.maxHp); }
  }

  /** `dbg grow` goes no further than the kills that reach the winning height (12 on Boise): beyond that no real match ever goes, and the map cannot hold the body. */
  private maxGrowKills(): number { let k = 0; while (k < 20 && heightForKills(k) < this.winH) k++; return k; }

  // ------------------------------------------------------------------ simulation tick
  /** One 30 Hz step, always of DT: nothing in a match is stepped by a measured time. The order of everything in here is the CALL SITES list of system.ts. */
  tick() {
    if (this.over) return;
    this.time += DT; this.tickN++;
    // compose rule of sim.ts: systems multiply spd and OR bits into mods in preTick, so both start from neutral every tick
    for (const p of this.players.values()) { p.spd = 1; p.mods &= MM.noSprint; }
    this.systems.run('preTick', this);
    const stepAlways = CONFIG.features.move2 || CONFIG.features.chassis; // "who steps when" (sim.ts) replaces v1's "no command, no step"
    const hits: number[] = [];
    for (const p of this.players.values()) {
      if (p.gone) continue;
      if (!p.alive) { if (this.time >= p.respawnAt) this.respawn(p); else { p.queue.length = 0; continue; } }
      p.credit = Math.min(6, p.credit + 1);
      this.systems.run('playerPre', this, p); // a bot's command is queued here
      if (!p.bot && !p.connected) { p.queue.length = 0; p.queue.push({ ...emptyInput(p.lastSeq), yaw: p.yaw, pitch: p.pitch }); }
      else if (!p.bot && stepAlways) this.payDebt(p);
      let n = 0;
      while (p.queue.length && p.credit > 0 && n < 4 && p.alive) {
        const inp = p.queue.shift()!; p.credit--; n++;
        if (stepAlways) p.idle = 0;
        this.exec(p, inp, hits);
      }
      if (stepAlways && n === 0 && p.alive) this.idleStep(p, hits);
      else if (!stepAlways && !p.bot) this.quiet(p, n);
      this.systems.run('playerPost', this, p); // reload completes, auto-pickup, stomp
      p.hist.push({ t: this.time, x: p.x, y: p.y ?? 0, z: p.z, hh: hitboxHeight(p), hr: hitboxRadius(p) }); if (p.hist.length > 14) p.hist.shift();
    }
    taxiPhase(this); // v1 taxis: driverless ones coast, driven ones run people over
    this.systems.run('tick', this); // projectiles fly, pickups return
    this.systems.run('postTick', this);
  }

  /** One command for one player: onInput, then the first system whose `move` takes it, or else the core step. */
  private exec(p: Player, inp: InputCmd, hits: number[]) {
    if (p.rollOwed) { inp.roll = true; p.rollOwed = false; }
    this.systems.run('onInput', this, p, inp);
    if (!this.systems.first('move', this, p, inp)) {
      const veh = p.vehicle >= 0 ? this.vehicles[p.vehicle] : null;
      if (!veh) {
        hits.length = 0;
        if (CONFIG.features.move2) { // movement v2 (Build 2): the shared step, its rampage hits, then postMove reads what it reported
          stepPlayer2(p, inp, DT, this.world, this.destroyedSet, hits, MOVE_OUT);
          for (const b of hits) this.destroyBuilding(b, p);
          this.systems.run('postMove', this, p, inp, MOVE_OUT);
        } else {
          stepPlayer(p, inp, DT, this.world, this.destroyedSet, hits);
          for (const b of hits) this.destroyBuilding(b, p);
        }
      } else if (veh.kind === undefined) { // the v1 taxi; a rider of any other kind is moved by its system or not at all
        stepVehicle(veh, inp, DT, this.world, this.destroyedSet);
        p.x = veh.x; p.z = veh.z; p.yaw = inp.yaw; p.cover = null; p.rampage = false; p.moving = 0;
      }
    }
    p.pitch = inp.pitch; p.lastSeq = inp.seq; p.lastInput = inp;
  }

  /**
   * "Who steps when", part 1: every step the server took without a command is owed back. That many queued commands are
   * dropped before anything runs, so a burst after a stall buys no extra simulation time. The newest dropped command
   * counts as received (lastSeq, lastInput) and its one-shot roll bit moves to the next command that is executed.
   */
  private payDebt(p: Player) {
    let owed = p.owed ?? 0;
    while (owed > 0 && p.queue.length) {
      const inp = p.queue.shift()!; owed--;
      p.lastSeq = inp.seq; p.lastInput = inp; p.idle = 0; if (inp.roll) p.rollOwed = true;
    }
    if (p.owed) p.owed = owed;
  }

  /**
   * "Who steps when", part 2: an alive player with nothing to execute is still stepped once, with the last command it
   * sent (roll bit cleared) for net.holdTicks ticks and a neutral one that keeps the look direction after that.
   * The step spends the credit this tick added, like any other: a stall banks no credit, so paying the debt with
   * commands made up for the purpose buys nothing either. Every step of a player costs one credit, and a tick adds one.
   */
  private idleStep(p: Player, hits: number[]) {
    const N = CONFIG.net, idle = p.idle ?? 0, last = p.lastInput;
    const inp: InputCmd = idle < N.holdTicks ? { ...last, seq: p.lastSeq, roll: false } : { ...emptyInput(p.lastSeq), yaw: last.yaw, pitch: last.pitch };
    p.idle = idle + 1; p.owed = Math.min(N.owedMax, (p.owed ?? 0) + 1); p.credit--;
    this.exec(p, inp, hits);
  }

  /**
   * v1's "no command, no step" for a player who is connected but silent (a hidden browser tab keeps the socket open):
   * after net.holdTicks ticks without a command it is still not stepped and banks its credit as v1 does, but what it
   * left in motion stops pretending: its taxi coasts like a driverless one (no frozen car at full speed that rams
   * people while parked, no instant stop from 120 mph) and its `moving` drops to 0 (a giant standing still stomps
   * nobody). The first command it sends carries on from there.
   */
  private quiet(p: Player, ran: number) {
    if (ran > 0 || !p.connected || !p.alive) { if (p.quiet) p.quiet = 0; return; }
    const q = (p.quiet ?? 0) + 1; p.quiet = q;
    if (q <= CONFIG.net.holdTicks) return;
    p.moving = 0;
    const veh = p.vehicle >= 0 ? this.vehicles[p.vehicle] : undefined;
    if (veh && veh.kind === undefined && veh.driver === p.id && Math.abs(veh.speed) > 0.01) { stepVehicle(veh, QUIET, DT, this.world, this.destroyedSet); p.x = veh.x; p.z = veh.z; }
  }

  /** A rampaging giant walked into a shorter building: it is gone for the rest of the match, and whoever was inside is crushed. */
  private destroyBuilding(id: number, by: Player) {
    if (this.destroyedSet.has(id)) return;
    const b = this.world.buildings[id]; if (!(by.h > b.h)) return; // server re-checks the size rule
    const seed = Math.floor(this.rng() * 0x7fffffff);
    this.destroyed.set(id, seed); this.destroyedSet.add(id);
    this.emit({ k: 'destroy', b: id, seed, by: by.id });
    for (const q of [...this.players.values()]) { // anyone hiding inside gets flattened
      if (q === by || !q.alive) continue;
      if (q.cover && q.cover.b === id) q.cover = null;
      if (this.hitCylinder(q, 0, CYL) && this.world.pointInBuilding(b, CYL.x, CYL.z)) this.damage(q, by, 60, -2, 1, undefined, b.cx, b.cz);
    }
    this.systems.run('onDestroy', this, id, by);
  }

  // ------------------------------------------------------------------ combat (combat.ts) and the wire (wire.ts)
  fire(id: number, d: number[], rewind = 0) { combat.fire(this, id, d, rewind); }
  hitCylinder(q: Player, rewind: number, out: HitCyl): boolean { return combat.hitCylinder(this, q, rewind, out); }
  hitscan(shooter: Player, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number, rewind: number, out: ShotHit): boolean {
    return combat.hitscan(this, shooter, ox, oy, oz, dx, dy, dz, range, rewind, out);
  }
  fired(p: Player, weapon: number, ox: number, oy: number, oz: number) { this.systems.run('afterFire', this, p, weapon, ox, oy, oz); }
  damage(target: Player, attacker: Player | null, base: number, weapon: number, flashMult: number, attackScale?: number, sx?: number, sz?: number, from?: AsFired) {
    return combat.damage(this, target, attacker, base, weapon, flashMult, attackScale, sx, sz, from);
  }
  damageExact(target: Player, attacker: Player | null, hp: number, cause: number, sx?: number, sz?: number) { return combat.damageExact(this, target, attacker, hp, cause, sx, sz); }
  /** The PUBLIC, untailored snapshot (tests, benchmarks, the golden hash). Sockets get snapshotFor. */
  snapshot(): Snapshot { return wire.snapshot(this); }
  /** What one socket is sent. `base` is this tick's public snapshot when the caller already has it (Room builds it once for all its members); it is not changed. */
  snapshotFor(id: number, base?: Snapshot): Snapshot { return wire.snapshotFor(this, id, base); }
  init(forId: number, roster: LobbyPlayer[]): MatchInit { return wire.matchInit(this, forId, roster); }

  emit(e: GameEvent) { this.onEvent(e); }
  emitTo(playerId: number, e: GameEvent) { this.onPrivate(playerId, { t: 'ev', e }); }
  sendTo(playerId: number, msg: ServerMsg) { this.onPrivate(playerId, msg); }

  stream(name: string): () => number {
    let s = this.streams.get(name); if (!s) this.streams.set(name, s = mulberry32(streamSeed(this.sk, name)));
    return s;
  }
}

const r2 = (v: number) => Math.round(v * 100) / 100;
