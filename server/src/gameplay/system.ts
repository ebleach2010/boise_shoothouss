/**
 * MatchSystem: how Builds 1-8 add gameplay to the server without all editing match.ts (D8).
 *
 * A system is one file under server/src/gameplay/systems/ exporting a function that returns an object with an `id`
 * and the hooks it needs: one instance per match. Match owns a SystemRegistry, registers the systems listed in
 * systems/index.ts when it is constructed and calls the hooks at the fixed points listed under CALL SITES. Rules:
 *  - ORDER IS DATA: hooks run in the order of SYSTEMS below, whatever order systems were added in. Reordering that
 *    table changes the simulation and the golden traces: it is an integrator-only edit.
 *  - A system keeps its state in itself (Map by player / vehicle id) or in fields it adds to Player / Vehicle by
 *    declaration merging IN ITS OWN FILE (`declare module '../match' { interface Player { money?: number } }`),
 *    optional and created in `init` / `onSpawn`. Two systems never write the same field.
 *  - Systems talk to each other only through `m.services` (typed, with inert defaults, so a system works and is
 *    testable when its neighbours are absent) and through the hooks. No system imports another system.
 *  - Randomness: `m.stream('<system id>')`. `m.rng` is the match's main generator and belongs to v1 code only (bot
 *    aim, spread, respawn choice, destroy seeds): a v1 block moved into a system at S3 keeps drawing from it at the
 *    same point of the tick; nothing new ever draws from it (that would shift every golden trace).
 *    WHAT IS SECRET: not the main generator. Its first draws make the pickup table of the start message and each
 *    `destroy` event carries one of its outputs, so a client can work the seed out (measured: under a minute) and
 *    then knows every later draw of m.rng. The streams are keyed by a second number (MatchOpts.sk) that Room draws
 *    separately and that nothing sent depends on; anything a client must not be able to predict draws from a stream.
 *    A stream is still a 32-bit generator: a system that shows its raw draws to a client lets that client search
 *    that one stream. Send outcomes, never draws.
 *  - Time: integer ticks (`m.tickN`, secToTicks). `m.time` is the legacy seconds clock of the v1 code.
 *  - Replication: public fields are written in writePlayer / writeVehicle / writeSnapshot and OMITTED at their
 *    default; anything private goes through writeMe, emitTo or sendTo. A public event never carries a private field:
 *    send two events (`crate` to everyone, then `loot` to the opener).
 *  - DAMAGE: `m.damage` is a WEAPON hit (attacker's flashlight and size, underdog bonus, target's flashlight all
 *    apply). Anything specified as a share of max health (strike, slam, trip, thrown item, crash, bleed) goes through
 *    `m.damageExact`, which applies none of those, so a cap such as strike.maxDamageFrac really is a cap.
 *    Damage multipliers of systems are applied ONCE, in modifyDamage; modifyShot changes spread and pellets only.
 *  - VEHICLES: ids are never reused and `m.vehicles[id]` stays forever; a removed vehicle is left as a tombstone
 *    (`gone`), which snapshots, loops, hit tests and `enter` skip. Only the system that created a vehicle removes it,
 *    after services.unseat for every occupant, with a `veh-` event. v1 code may keep indexing by id. One exception:
 *    a scene's set-up (scenes, in `init`: nobody has seen the match yet) moves the starter taxis to where the scene
 *    wants them and tombstones the ones it does not use, without an event.
 *  - SEATS: only the seats system writes Player.vehicle / .seat / .y and Vehicle.driver / .seats. Everything else
 *    (core on death, growth and removal; knockdown; a crash) calls services.unseat or services.eject. Engine, lights
 *    and the vehicle step belong to seat 0 alone.
 *  - GIVE BEFORE TAKE: a caller removes ownership (bagTake, takeWeapon) only after the thing that replaces it exists
 *    (spawnItem / spawnVehicle returned a non-negative id); on -1 the player keeps it and gets a `deny`.
 *  - CHANNELS: one per player. startChannel takes nothing from anybody: the thing is spent in ChannelOpts.done, which
 *    validates again and then gives before it takes, so an interrupted channel has cost nothing. Every `chan` event is
 *    followed by exactly one `chanx` for the same player and kind, whatever ended it: the end of the match too (core
 *    cancels every channel with the cause 'over' before the `win` event, because nothing ticks after it).
 *  - THE BAG is per life, like everything else a player carries: it stays with a dead player until the respawn (so an
 *    onKill of any system can still turn it into dropped packs, give before take) and the respawn empties it.
 *
 * CALL SITES. With no system registered every one of them is a no-op; with the game's own six (the v1 code moved at
 * S3) and every switch off, a Match given the same calls produces the bytes of v1 (the golden traces; v1 here is
 * the prototype plus its rejoin fix, which resets the input numbering). Room is not part of that claim: the random
 * seed, per-member snapshots and the server-measured round trip are on for everybody, with no switch (room.ts).
 * Combat is in combat.ts, the wire in wire.ts.
 *  Match.tick:  time (always + DT), tickN advance; core sets spd = 1, mods &= MM.noSprint on every player (compose rule, sim.ts)
 *               -> preTick
 *               -> for each player in roster order (skipping gone players, and dead ones that are not due to respawn):
 *                    respawn (onSpawn), credit, playerPre, the "who steps when" rule of shared/src/sim.ts, then for
 *                    each command: onInput, then move (first system that returns true) or else the core step (v1
 *                    taxi driver: stepVehicle; on foot: stepPlayer, rampage hits -> core destroyBuilding (main
 *                    rng) -> onDestroy); playerPost; core pushes the lag-compensation history entry
 *                    { t, x, y, z, hh, hr }.
 *                    postMove HAS NO CALL SITE YET: it follows stepPlayer2 in the on-foot step, and both join
 *                    Match.exec in one integrator edit when Build 2 lands the step (a stub may have no caller). Until
 *                    then a postMove on a system is never run.
 *               -> core v1 taxi phase (vehicles with kind === undefined only): driverless coast, and the v1 ram
 *                    loop ONLY while !CONFIG.features.move2 (with move2 on, knockdown's strike is the one path)
 *               -> tick -> postTick
 *  Match.fire:  dead / over / bad direction: return -> allowFire (any false: return) -> onFire (first true owns the
 *               shot and the function returns) -> v1 checks (in a vehicle, fire interval, reloading: return) ->
 *               modifyShot -> the v1 body, using m.hitscan -> m.fired (afterFire)
 *  Match.damage / damageExact: protection check -> multipliers (damage only) -> modifyDamage -> health -> `dmg`
 *               event (`w` only from damageExact, `os` only when absorbed: v1 paths emit the v1 event) -> onDamage
 *               -> kill: unseat, onKill, respawnAt += respawnExtra, growth (baseH), `kill` event and win check
 *               (both carry baseH, never the inflated h); a win first cancels every channel ('over'), then `win`
 *  Match.action / debug: onAction / onDebug (first true) BEFORE core's own (`flash`, `heal`; `tp`, `grow`, `give`, `hp`).
 *               Who answers which `dbg` command is listed at the top of systems/scenes.ts.
 *  snapshot / snapshotFor / init: writeVehicle, writePlayer, writeSnapshot; snapshotFor (S2) then sends 0 for
 *               mg, rs, gr, hk, inv, rl of every OTHER player, asks hidePlayer when exposure.cullHidden, and fills
 *               `me`: core's mv (S4: the recipient's exact movement state, packMove) and ow, then writeMe.
 *
 * Systems (file, owning build, hooks it mainly uses). The six "moved at S3" and the three of the foundation (channel,
 * bag, scenes) exist and run in every match; the rest are planned:
 *   bots        systems/bots.ts        existing code, moved at S3   playerPre (queues one command; calls m.action / m.fire; draws m.rng; leaves a Player.scripted bot alone), perception through services.canSee from Build 1
 *   channel     systems/channel.ts     foundation S6 (3, 5, 6, 7 use it) provides startChannel / cancelChannel / channelOf; preTick (interrupts read from state, count-down, done, spd and MM.rooted), allowFire, afterFire, onDamage, onAction('cancel'), onRemove, writePlayer (ch)
 *   bag         systems/bag.ts         foundation S6 (3, 5, 6, 7 use it) provides bagCount / bagAdd / bagTake; onSpawn (a new life starts with an empty bag), onRemove, writeMe: the ONLY writer of MeSnap.bag
 *   effects     systems/effects.ts     6                            preTick (spd, mods, setHeightMult), modifyShot (spread), modifyDamage, writePlayer, writeMe
 *   movement    systems/movement.ts    2                            postMove (trip, slam -> damageExact), writePlayer, writeMe (cv; mv is core's)
 *   weapons     systems/weapons.ts     existing code, moved at S3   onAction, playerPost (reload completes), provides giveWeapon / takeWeapon
 *   vehicles    systems/vehicles.ts    3                            move (seat 0: one chassis step per command), tick (driverless awake vehicles, pair pass), onDestroy (wake), provides spawnVehicle / vehicleBody / damageVehicle, writeVehicle, writeMe (vs)
 *   heli        systems/heli.ts        4                            move (pilot), tick (no pilot: engine off), onFire (turret from the gunner seat), onAction('hover'), writeVehicle, writeMe (vs, tr)
 *   seats       systems/seats.ts       v1 part moved at S3 (I); 3   init (the starting line-up: player i drives taxi i), onAction('enter' | 'exit' | 'engine' | 'lights' | 'seat'), onDebug('seat'), move (true for seats above 0), provides eject / unseat, writePlayer, writeVehicle
 *   deploy      systems/deploy.ts      3 / 4                        onAction('item' with a kit): channel -> spawnVehicle -> bagTake
 *   items       systems/items.ts       5                            tick (item bodies), onFire (thrown can / knife), onAction('take' | 'throw'), onDestroy (wake), writePlayer (hd), writeSnapshot, writeInit
 *   projectiles systems/projectiles.ts existing code, moved at S3   tick
 *   pickups     systems/pickups.ts     existing code, moved at S3   playerPost (auto-pickup), tick (respawn), onAction('pickup'); the table (m.pickups) is made by core before any `init`
 *   rampage     systems/rampage.ts     existing code, moved at S3   playerPost (stomp)
 *   knockdown   systems/knockdown.ts   2                            provides knock (anti-lock window); tick (vehicle STRIKES on characters from services.vehicleBody -> damageExact), onDamage (blast knock from sx, sz)
 *   disarm      systems/disarm.ts      5                            onDamage, postMove (blocked roll), allowFire (fumble): takeWeapon after spawnItem
 *   wounds      systems/wounds.ts      7                            preTick (drain -> damageExact), onDamage, onKill, writePlayer, writeMe
 *   economy     systems/economy.ts     6                            onKill (money), onAction('buy') -> bagAdd, writeMe ($), writeInit
 *   loot        systems/loot.ts        6                            init (crates), onAction('open'): emit `crate`, emitTo `loot`, bagAdd
 *   smoking     systems/smoking.ts     5                            onKill (bonus credit), preTick (cough), bagTake
 *   replay      systems/replay.ts      5                            postTick (record), onKill (respawnExtra, m.sendTo), writeMe (rp), writeInit
 *   light       systems/light.ts       1                            afterFire (muzzle light, expose), onDestroy (invalidate), postTick (illumination, exposure), hidePlayer, writeMe (il, xp, ex), provides illumination / canSee / expose
 *   scenes      systems/scenes.ts      foundation S5 / 8            onDebug (time, stat, bot, veh, money, item, wound), playerPre (the command of a scripted player); with a scene: init (cast and vehicles), preTick (the script: one step list, in order), writeInit (scene, map)
 */
import type { GameEvent, InputCmd, ItemInit, MatchInit, MeSnap, MoveOut, ObstacleBox, PSnap, ServerMsg, Snapshot, VSnap, WeaponId, World } from '@dr/shared';
import type { Pickup, Player, Projectile, Vehicle } from './match';
import type { AsFired } from './combat';

/** Canonical hook order. Append new systems where they must run; never reorder casually. */
export const SYSTEMS = [
  'bots', 'channel', 'bag', 'effects', 'movement', 'weapons', 'vehicles', 'heli', 'seats', 'deploy', 'items', 'projectiles', 'pickups',
  'rampage', 'knockdown', 'disarm', 'wounds', 'economy', 'loot', 'smoking', 'replay', 'light', 'scenes',
] as const;
export type SystemId = (typeof SYSTEMS)[number];

// Core cross-system fields. A system adds its own the same way, in its own file. All optional: v1 never sets them.
declare module './match' {
  interface MatchOpts {
    ws?: number;                        // PUBLIC world seed (MatchInit.ws): an independent random number chosen by Room, fixed by scenes and tests. Never derived from `seed` or from the stream key
  }
  interface Player {
    seat?: number;                      // seat index inside `vehicle` (0 = driver / pilot); absent = 0. Written by seats only
    y?: number;                         // height of the feet above y = 0, m; absent = 0 (on the ground). Written by seats / heli for a rider (the shared seat position), read by every hit test, blast, collapse and the light system
    hMult?: number;                     // temporary size multiplier, absent = 1. Core keeps h = baseH * hMult (Player.baseH: the permanent height, in match.ts); changed only through services.setHeightMult
    owed?: number;                      // commands still to discard after synthetic steps (sim.ts, "who steps when"). Core only; sent as MeSnap.ow
    scripted?: boolean;                 // the scenes system queues this player's one command per tick (a scene's script, or a neutral one for an idle bot): the bots system leaves it alone. Written by scenes only
  }
  interface Vehicle {
    kind?: number;                      // VEHICLE_KINDS index; absent = a v1 taxi stepped by core. Written at creation by spawnVehicle
    seats?: number[];                   // occupant id per seat, -1 = empty; seats[0] mirrors `driver`. Written by seats only
    gone?: boolean;                     // tombstone: removed from the match; the slot stays so that ids stay array indices
  }
}

/** A hitscan shot about to be resolved. Systems may scale SPREAD and pellets only; damage multipliers belong in modifyDamage. */
export interface ShotCtx { weapon: WeaponId; spread: number; pellets: number }
/** One application of damage. `amount` is in hit points and may be changed by modifyDamage (overshield, armour, alcohol). */
export interface DamageCtx {
  target: Player; attacker: Player | null;
  weapon: number;                       // WEAPON_ORDER index, or a CAUSE code (negative)
  amount: number;                       // hit points; after modifyDamage this is what leaves the health bar
  absorbed: number;                     // hit points taken by an overshield (the `dmg` event then carries `os`)
  shield?: number;                      // overshield LEFT after this hit, written by the system that absorbed: what `dmg.os` reports
  frac: number;                         // amount / target.maxHp, filled in before onDamage (wound and interrupt thresholds)
  lethal: boolean;                      // filled in before onDamage
  exact: boolean;                       // came through damageExact: a share of max health, not a weapon hit (attack multipliers of systems do not apply)
  sx?: number; sz?: number;             // where it came from (blast centre, strike contact, shooter); absent when there is no place (bleed)
  from?: AsFired;                       // a delayed attack: the attacker as it was at launch (Match.damage)
}
/** A kill being scored. Systems may raise `credits` (smoking), set `money` (economy) and delay the respawn (replay). */
export interface KillCtx {
  victim: Player;
  killer: Player | null;                // who is credited; null for a suicide, the environment, or a killer who is already dead (nobody grows)
  weapon: number;
  credits: number;                      // steps up the growth ladder for the killer (1; smoking raises it). The scoreboard still counts one elimination. Sent as `kill.c` when not 1
  money: number;                        // credits paid to the killer, for the `kill` event only (`kill.$`): the system that sets it also pays
  respawnExtra: number;                 // seconds added to respawn.delay for this death (0; the knife replay adds its length). Core applies the largest value any system left here
}
export interface ChannelOpts {
  rooted?: boolean;                     // the player cannot move while channelling (MM.rooted)
  speedMult?: number;                   // movement multiplier while channelling (bandage 0.5)
  interrupt?: readonly string[];        // causes that cancel it: 'sprint' | 'fire' | 'roll' | 'knock' | 'seat' | 'weapon' | 'hit'. A cause that is not listed leaves it running; without 'fire' the player cannot fire until it ends
  hitFrac?: number;                     // with 'hit' listed: the smallest hit that cancels, as a share of max health, overshield included (absent = any hit)
  done(p: Player): boolean | void;      // runs when the channel completes: validate AGAIN (deploy spot, bag count), then give before take. False = it failed after all (the caller has sent the `deny`): `chanx` then says ok 0. It cannot start the next channel
}
/** What a hit test sees of a character at some rewind: an upright cylinder. */
export interface HitCyl { x: number; y: number; z: number; r: number; h: number }
/** What hit tests, blasts, strikes and the pair pass see of a vehicle: its oriented box (centre pose) plus motion. */
export interface VehicleBody extends ObstacleBox { vx: number; vy: number; vz: number; mass: number }
/** Result of MatchHost.hitscan. */
export interface ShotHit {
  t: number;                            // distance travelled, m (the range when nothing was hit)
  x: number; y: number; z: number;      // end point
  player: Player | null;                // character hit
  vehicle: number;                      // vehicle id hit, -1 = none (never together with `player`)
}

/**
 * Cross-system calls. Every entry has an inert default (inertServices) which the providing system replaces in its
 * `init`. Callers therefore never test for presence, and a missing system simply means "that feature is off".
 * A provider that only covers some cases (vehicleBody, damageVehicle for its own kinds) keeps the function it found
 * and calls it for the rest.
 */
export interface Services {
  /** knockdown (Build 2): knock a character down. `cause` is a KNOCK_CAUSES index, `by` the responsible player or -1. False = refused (braced, anti-lock, giant). */
  knock(p: Player, vx: number, vz: number, ticks: number, cause: number, by: number): boolean;
  /**
   * channel (foundation S6): start a timed action of `ticks` whole ticks (secToTicks). `kind` is a CHANNEL_KINDS index.
   * Started while m.tickN is T, `o.done` runs at the start of tick T + ticks. False = busy (one channel per player), or
   * not allowed right now: dead, gone, disconnected, or a listed cause already holds (sprinting, rolling, knocked down).
   */
  startChannel(p: Player, kind: number, ticks: number, o: ChannelOpts): boolean;
  /**
   * channel: report a cause to the running channel; no-op when idle. One of the interrupt causes of ChannelOpts cancels
   * it only if the channel lists that cause; any other word always cancels (the player's own 'cancel', 'death',
   * 'gone', or a reason of the system that started it: the crate somebody else has just opened).
   */
  cancelChannel(p: Player, cause: string): void;
  /** channel: CHANNEL_KINDS index of the running channel, -1 when idle. */
  channelOf(p: Player): number;
  /** bag (foundation S6): how many of an INV_KINDS kind the player carries. 0 for a kind that is not in the table. */
  bagCount(p: Player, kind: number): number;
  /** bag: add up to `n` (whole items); returns how many fitted (the per-kind caps of CONFIG.economy.bagMax are the bag's business). */
  bagAdd(p: Player, kind: number, n: number): number;
  /** bag: remove exactly `n` (a whole number, 0 or more); false (and nothing removed) when the player has fewer. */
  bagTake(p: Player, kind: number, n: number): boolean;
  /** weapons (moved at S3): give a weapon (WEAPON_ORDER index) with this ammunition, or just the ammunition when already owned. False = refused. */
  giveWeapon(p: Player, weaponIdx: number, mag: number, reserve: number): boolean;
  /** weapons: take the HELD weapon away with its ammunition (the player falls back to the blade). Null when the held weapon cannot be dropped. */
  takeWeapon(p: Player): { w: number; mag: number; reserve: number } | null;
  /** effects (Build 6): level of an EFFECT_KINDS effect, 0 = not active. */
  effectLevel(p: Player, effect: number): number;
  /** effects: start or extend an effect for `ticks`. */
  addEffect(p: Player, effect: number, ticks: number, level: number): void;
  /** core (S4): set the temporary size multiplier (1 = none). Core recomputes h = baseH * mult, re-checks cover and seat limits, and writes PSnap.bh while they differ. */
  setHeightMult(p: Player, mult: number): void;
  /** economy (Build 6): change a player's money (clamped to 0..economy.maxMoney); returns the new balance. */
  addMoney(p: Player, credits: number): number;
  /** wounds (Build 7): open a wound of severity 1 (minor) or 2 (major) inflicted by `by` (or null). */
  wound(p: Player, severity: number, by: Player | null): void;
  /** items (Build 5): put an item into the world; returns its id, or -1 when items are off or no slot could be freed (items.evict order). See GIVE BEFORE TAKE. Crates are static and never count against items.maxWorld. */
  spawnItem(it: Omit<ItemInit, 'id'>): number;
  /** disarm (Build 5): make a player drop (or fumble) the held weapon. False = nothing happened. */
  disarm(p: Player, by: Player | null): boolean;
  /** vehicles (Build 3): create a vehicle of a VEHICLE_KINDS kind; returns its id (a new array slot), -1 when refused. */
  spawnVehicle(kind: number, x: number, y: number, z: number, yaw: number): number;
  /** core for v1 taxis (S1: the CONFIG.vehicle box on the ground, speed along its heading), vehicles / heli for theirs: the body of a live vehicle. False for a tombstone. */
  vehicleBody(v: Vehicle, out: VehicleBody): boolean;
  /**
   * core for v1 taxis (the driver takes hp x CONFIG.vehicle.armor through m.damage), vehicles / heli for theirs: a hit
   * of `hp` weapon hit points on a vehicle at world point (x, y, z). The owner lowers the vehicle's hp and passes its
   * armour share on to the occupant nearest that point. Returns the hit points the VEHICLE lost. Occupants of a v2
   * vehicle are never ray, blade or blast targets themselves: this is the only way a hit reaches them.
   */
  damageVehicle(id: number, hp: number, by: Player | null, cause: number, x: number, y: number, z: number): number;
  /** seats: take a player out of its vehicle, placed beside it, with the `door` sound; `knock` = thrown out (crash, flip, growth) instead of stepping out. */
  eject(p: Player, knock: boolean): void;
  /** seats: silently clear a player's seat (death, leaving the match, vehicle removal). The player's position is left alone. */
  unseat(p: Player): void;
  /** light (Build 1): illumination 0..1 of a player at the last evaluation. Default 1: without the light system everyone is lit. */
  illumination(p: Player): number;
  /** light: whether observer `a` can make out `b` (line of sight + the shared visibility rule). Default: plain World.lineOfSight is the caller's job, so true. */
  canSee(a: Player, b: Player): boolean;
  /** light: mark a player as exposed for `ticks` (muzzle flash). */
  expose(p: Player, ticks: number): void;
}
export const inertServices = (): Services => ({
  knock: () => false, startChannel: () => false, cancelChannel: () => {}, channelOf: () => -1,
  bagCount: () => 0, bagAdd: () => 0, bagTake: () => false, giveWeapon: () => false, takeWeapon: () => null,
  effectLevel: () => 0, addEffect: () => {}, setHeightMult: () => {}, addMoney: () => 0, wound: () => {}, spawnItem: () => -1, disarm: () => false,
  spawnVehicle: () => -1, vehicleBody: () => false, damageVehicle: () => 0, eject: () => {}, unseat: () => {},
  illumination: () => 1, canSee: () => true, expose: () => {},
});

/** What a system may use of the match. Match implements this from migration step S1 on; tests may pass a small fake. */
export interface MatchHost {
  readonly world: World;
  readonly players: Map<number, Player>;
  readonly vehicles: Vehicle[];         // index === id, never spliced; skip entries with `gone`
  readonly pickups: Pickup[];           // the static v1 pickups, index === id, made by core before any `init`; only the pickups system changes them
  readonly projectiles: Projectile[];   // grenades and rockets in flight: core's fire adds them, only the projectiles system moves and removes them
  readonly destroyedSet: Set<number>;
  readonly seed: number;                // seed of the main generator (rng). Never sent, but NOT a secret: the pickup table and the destroy seeds give it away. The streams have their own key, which no system can read
  readonly ws: number;                  // the public world seed (venues, static lights): what MatchInit.ws carries
  readonly rng: () => number;           // the main generator: v1 code moved at S3 ONLY (see Randomness)
  time: number;                         // seconds since the match started (v1 clock)
  tickN: number;                        // ticks since the match started (v2 timers)
  over: boolean;
  readonly services: Services;
  readonly systems: SystemRegistry;
  /** Public event: every client receives it. */
  emit(e: GameEvent): void;
  /** PRIVATE event: only that player's socket receives it (deny, stat, loot). */
  emitTo(playerId: number, e: GameEvent): void;
  /** PRIVATE message of any other type to one socket (`replay`). */
  sendTo(playerId: number, msg: ServerMsg): void;
  /** A system's own repeatable random stream: mulberry32(streamSeed(key, name)), created once per name. The key is the match's secret (MatchOpts.sk; the seed when a test or a scene fixes only that). */
  stream(name: string): () => number;
  /**
   * A WEAPON hit (runs the v1 multipliers, then modifyDamage / onDamage / onKill). Returns the hit points removed.
   * `from`: the attacker as it was when a delayed attack (grenade, rocket) left it; the underdog bonus reads that height
   * and the kill goes to that life only (credited but no growth when the attacker has died since).
   */
  damage(target: Player, attacker: Player | null, base: number, weapon: number, flashMult: number, attackScale?: number, sx?: number, sz?: number, from?: AsFired): number;
  /**
   * Exactly `hp` hit points for a CAUSE (negative code): no flashlight, attack-scale or underdog multiplier. Still
   * honours spawn protection, still runs modifyDamage (overshield) / onDamage / onKill with `attacker` credited, and
   * emits `dmg` with `w` = cause. The one way to apply a share of max health.
   */
  damageExact(target: Player, attacker: Player | null, hp: number, cause: number, sx?: number, sz?: number): number;
  /**
   * The cylinder a hit test sees of `q`, `rewind` seconds ago (clamped to net.rewindMaxMs): position AND shape come
   * from the same history entry (hitboxHeight / hitboxRadius of the mode it had then; base at Player.y). With no
   * rewind, or before the first entry, it is the player as it stands now. A size change rescales the recorded shapes
   * (Match.setHeight): as in v1, a rewind goes back to where a target was and how it stood, never to how big it was.
   * False when `q` is not a target of its own (dead, gone, or riding a v2 vehicle). Hitscan, blade, blast, rockets,
   * collapse and item bodies all use this and nothing else.
   */
  hitCylinder(q: Player, rewind: number, out: HitCyl): boolean;
  /**
   * Lag-compensated ray from (ox, oy, oz) along the unit direction: the world, characters (hitCylinder at `rewind`)
   * and vehicle bodies (services.vehicleBody), never the shooter or the vehicle it rides. Fills `out` and returns
   * whether a character or a vehicle was hit. Applies NO damage and emits nothing: the caller calls m.damage or
   * services.damageVehicle and emits its `shot` (with `v` for a vehicle hit, `tv` for a turret).
   */
  hitscan(shooter: Player, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number, rewind: number, out: ShotHit): boolean;
  /** Tell every system a shot left a weapon (afterFire). Core calls it for the shots it resolves; an onFire owner calls it for its own. */
  fired(p: Player, weapon: number, ox: number, oy: number, oz: number): void;
  /** The v1 entry points, for systems that act for a player (bots, scenes): same checks as a client message. */
  fire(id: number, d: number[], rewind?: number): void;
  action(id: number, a: string, v?: number, w?: number): void;
  /** The `dbg` entry point, for the scenes system: a script step is a command a developer could type. Not gated here: Room refuses a client's `dbg` unless the server runs with DEBUG_HOOKS=1. */
  debug(id: number, cmd: string, a: number, b: number, d?: number): void;
  /** One 30 Hz step (always DT). For `dbg time` (scenes) only, and never while a tick is running: the scenes system refuses a `time` that comes from a script step. */
  tick(): void;
}

/** Hooks, all optional. `m` is the match. Where a hook returns boolean the meaning is in its comment. Call sites: file header. */
export interface MatchSystem {
  readonly id: SystemId;
  /** Once, after players, vehicles and pickups exist. Install services here. Runs inside the Match constructor: nothing emitted from it reaches a client. */
  init?(m: MatchHost): void;
  /** A player (re)spawned: once for everyone right after `init` (still inside the constructor), then at every respawn after core placed the player and emitted `spawn`. Reset per-life state. */
  onSpawn?(m: MatchHost, p: Player): void;
  /** A player left for good. Drop per-player state. */
  onRemove?(m: MatchHost, p: Player): void;
  /** A player's socket came back (send-once data may need resending). */
  onRejoin?(m: MatchHost, p: Player): void;
  /** Start of a tick, before any input is consumed: count down timers; MULTIPLY MoveV2.spd and OR bits into MoveV2.mods (core has just reset them). */
  preTick?(m: MatchHost): void;
  /** One player's turn in the tick loop, before its commands are consumed (roster order; alive players only). Bots queue their command here. */
  playerPre?(m: MatchHost, p: Player): void;
  /** A command (received or synthetic) is about to be executed. A notification: nothing can swallow a command. Rooting is MM.rooted, which the step function applies itself, so the owner's replay stays in step. */
  onInput?(m: MatchHost, p: Player, inp: InputCmd): void;
  /**
   * Execute one command for a player who is not simply on foot. Return true when this system has stepped it; the first
   * one that does wins and core then only records pitch / lastSeq / lastInput. vehicles: seat 0 of a chassis (ONE
   * chassis step per command, so the driver's replay from MeSnap.vs matches); heli: the pilot; seats: any other seat
   * (true, nothing moves). Nobody returns true: core steps the v1 taxi or the character.
   */
  move?(m: MatchHost, p: Player, inp: InputCmd): boolean;
  /** After core stepped a player on foot for one command (`out` from stepPlayer2; not called for v1 movement). NOT CALLED YET: the call site arrives in Match.exec with stepPlayer2 (Build 2, an integrator edit; see CALL SITES). */
  postMove?(m: MatchHost, p: Player, inp: InputCmd, out: MoveOut): void;
  /** One player's turn, after its commands and before core records its history entry (same loop, roster order): reload completion, auto-pickup, stomp, in SYSTEMS order. */
  playerPost?(m: MatchHost, p: Player): void;
  /** Whole-roster phase after the player loop and the v1 taxi phase: driverless vehicles and the pair pass, item bodies, projectiles, pickup respawn, strikes. */
  tick?(m: MatchHost): void;
  /** End of the tick: evaluation that reads final positions (light, exposure), recording, clean-up. */
  postTick?(m: MatchHost): void;
  /** `act` message. `v`, `w` are the integer arguments. Return true when handled: the first system that does wins. */
  onAction?(m: MatchHost, p: Player, a: string, v: number, w: number): boolean;
  /** May this player fire / swing / throw right now? Return false to veto (downed, channelling, fumbling). Being in a vehicle is NOT a veto here: core refuses that itself after onFire, so a gunner's request reaches the heli system. */
  allowFire?(m: MatchHost, p: Player): boolean | void;
  /**
   * A fire request that passed allowFire, before any v1 check. Return true to OWN it: the turret for a gunner (heli),
   * a held can or the knife throw (items). The owner applies its own rate limit and ammunition, resolves the shot
   * with m.hitscan or services.spawnItem, emits its events and calls m.fired. `dir` is a unit vector.
   */
  onFire?(m: MatchHost, p: Player, dir: readonly [number, number, number], rewind: number): boolean;
  /** Adjust a hitscan shot before it is traced: spread and pellets only (drunk: spread x2). */
  modifyShot?(m: MatchHost, p: Player, shot: ShotCtx): void;
  /** Every shot that left a weapon (hitscan, blade, grenade, rocket, turret, throw), after it was resolved: muzzle light and exposure, channel interrupt. `weapon` is a WEAPON_ORDER index or a CAUSE code; (ox, oy, oz) the muzzle. */
  afterFire?(m: MatchHost, p: Player, weapon: number, ox: number, oy: number, oz: number): void;
  /** Adjust damage before it is applied (overshield absorbs, alcohol multiplies a weapon hit: check `exact`, a downed victim takes less from a strike). The ONE place for damage multipliers. */
  modifyDamage?(m: MatchHost, d: DamageCtx): void;
  /** Damage was applied (also when lethal): wounds, disarm, channel interrupts, knock away from (sx, sz). */
  onDamage?(m: MatchHost, d: DamageCtx): void;
  /** A kill is being scored, after core cleared the victim's seat and before growth and the `kill` event: adjust credits / money / respawnExtra, drop items, send the replay. */
  onKill?(m: MatchHost, k: KillCtx): void;
  /** A building was flattened (after core's own bookkeeping; `by` is null for none). Wake bodies resting on or in it, invalidate light tiles, close its venue. */
  onDestroy?(m: MatchHost, buildingId: number, by: Player | null): void;
  /** Add PUBLIC v2 fields of a player to its snapshot entry. Omit every field at its default. */
  writePlayer?(m: MatchHost, p: Player, s: PSnap): void;
  /** Add PUBLIC v2 fields of a vehicle. Omit every field at its default. */
  writeVehicle?(m: MatchHost, v: Vehicle, s: VSnap): void;
  /** Add PUBLIC top-level snapshot fields (`it`). */
  writeSnapshot?(m: MatchHost, s: Snapshot): void;
  /** Add PRIVATE fields for recipient `p` (called by snapshotFor only). */
  writeMe?(m: MatchHost, p: Player, me: MeSnap): void;
  /** snapshotFor, only while exposure.cullHidden is on: return true when `viewer` must not learn where `target` is; core then sends the F.hidden form of that PSnap (last position the viewer was sent). The first system that returns true wins. */
  hidePlayer?(m: MatchHost, viewer: Player, target: Player): boolean;
  /** Add fields to the MatchInit sent to `p` (start, rejoin). */
  writeInit?(m: MatchHost, p: Player, init: MatchInit): void;
  /** `dbg` command (DEBUG_HOOKS=1 only). Return true when handled. */
  onDebug?(m: MatchHost, p: Player, cmd: string, a: number, b: number, d: number): boolean;
}
export type HookName = Exclude<keyof MatchSystem, 'id'>;
type HookArgs<K extends HookName> = Parameters<NonNullable<MatchSystem[K]>>;
type AnyHook = (...a: unknown[]) => unknown;

/**
 * Holds the systems of one match and runs their hooks in SYSTEMS order. A hook call costs what the systems that HAVE
 * the hook cost, not what is registered: the list per hook is made on its first call and thrown away by `add`. So a
 * system has its hooks when it is registered; a function hung on it afterwards may never be called.
 */
export class SystemRegistry {
  private byId = new Map<SystemId, MatchSystem>();
  private ordered: MatchSystem[] = [];
  private lists: Partial<Record<HookName, MatchSystem[]>> = {};
  /** Systems switched off without being removed (tests, debug scenes). */
  readonly off = new Set<SystemId>();

  /** Registers a system. Throws on an id that is not in SYSTEMS or is already registered. */
  add(s: MatchSystem): this {
    if (!SYSTEMS.includes(s.id)) throw new Error(`unknown system id: ${s.id}`);
    if (this.byId.has(s.id)) throw new Error(`system registered twice: ${s.id}`);
    this.byId.set(s.id, s);
    this.ordered = SYSTEMS.filter((id) => this.byId.has(id)).map((id) => this.byId.get(id)!);
    this.lists = {};
    return this;
  }
  get<T extends MatchSystem = MatchSystem>(id: SystemId): T | undefined { return this.byId.get(id) as T | undefined; }
  /** Registered ids in run order. */
  ids(): SystemId[] { return this.ordered.map((s) => s.id); }
  /** The registered systems that have `hook`, in run order. */
  private having(hook: HookName): MatchSystem[] { return this.lists[hook] ??= this.ordered.filter((s) => s[hook] !== undefined); }
  private isOff(s: MatchSystem): boolean { return this.off.size > 0 && this.off.has(s.id); }

  /** Calls `hook` on every system that has it, in order. */
  run<K extends HookName>(hook: K, ...args: HookArgs<K>): void {
    for (const s of this.having(hook)) if (!this.isOff(s)) (s[hook] as AnyHook).apply(s, args);
  }
  /** Calls `hook` in order until one returns true (onAction, onDebug, move, onFire, hidePlayer). Returns whether any did. */
  first<K extends HookName>(hook: K, ...args: HookArgs<K>): boolean {
    for (const s of this.having(hook)) if (!this.isOff(s) && (s[hook] as AnyHook).apply(s, args) === true) return true;
    return false;
  }
  /** Calls `hook` on every system; false if any returned false (allowFire). All systems are always asked. */
  allow<K extends HookName>(hook: K, ...args: HookArgs<K>): boolean {
    let ok = true;
    for (const s of this.having(hook)) if (!this.isOff(s) && (s[hook] as AnyHook).apply(s, args) === false) ok = false;
    return ok;
  }
}
