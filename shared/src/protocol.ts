/**
 * Wire protocol. JSON over WebSocket. The server validates every field of every client message.
 *
 * v2 (PROTOCOL_VERSION 2, Builds 1-8) is ADDITIVE. Rules every build keeps:
 *  - a new field is optional and OMITTED at its default, so with every CONFIG.features switch off the bytes of
 *    Match.snapshot() and the event stream are exactly v1 (server/test/golden.test.ts hashes them);
 *  - enumerations travel as indices into the append-only tables below: add at the end, never reorder or remove;
 *  - `...ticks` are 30 Hz ticks, `tm` is server milliseconds on the Snapshot.time clock (the client shows the thing
 *    when its interpolation clock reaches tm), positions are metres rounded to 0.01, angles radians rounded to 0.001;
 *  - anything only one player may know goes in the per-recipient MeSnap or is sent to that socket alone (marked PRIVATE);
 *  - nothing derived from the key of the server's named random streams (MatchOpts.sk) is ever sent. The match seed is
 *    NOT such a secret: MatchInit.pickups and every `destroy.seed` come from the v1 generator it starts, and a client
 *    can work the seed out from them. MatchInit.ws is an independent random number.
 */
export const PROTOCOL_VERSION = 2;

/** PSnap.f bits. */
export const F = { alive: 1, flash: 2, rampage: 4, cover: 8, protected: 16, connected: 32, reloading: 64, bot: 128, peek: 256,
  sprint: 512,            // v2: sprinting this tick (animation, louder footsteps)
  hidden: 1024,           // v2, per-recipient form only (exposure.cullHidden): YOU cannot see this player. x, z, yw, pt are the last ones you were sent, cv is omitted
} as const;
/** PSnap.fx bits (v2), a 16-bit mask (next free bit 512): the status other players can see or hear. Exact timers and levels are PRIVATE (MeSnap.ef / MeSnap.wd). */
export const FX = { bleed: 1, bandaging: 2, drunk: 4, energy: 8, shield: 16, growth: 32, smoking: 64, cough: 128,
  fumble: 256,            // weapon knocked loose but not lost (disarm.neverDrop): cannot fire for disarm.fumbleSeconds
} as const;
/** VSnap.f bits. */
export const VF = { engine: 1, lights: 2,
  hand: 4,                // v2: handbrake held (B.brake)
  assist: 8,              // v2: helicopter hover assist on
  grounded: 16,           // v2: at least one wheel / skid loaded
  wreck: 32,              // v2: destroyed, burning hulk (collides, cannot be boarded)
  asleep: 64,             // v2: the body is at rest and not simulated; its pose will not change until something wakes it
} as const;

export type PickupKind = 'ammo' | 'health' | 'smg' | 'rifle' | 'grenade' | 'sniper' | 'rocket';
export const PICKUP_KINDS: PickupKind[] = ['ammo', 'health', 'smg', 'rifle', 'grenade', 'sniper', 'rocket'];

// ---- v2 index tables (APPEND ONLY: the wire carries the index) ----
/** VSnap.k. Tuning: CONFIG.vehicles.taxi / car / moto and CONFIG.heli. */
export const VEHICLE_KINDS = ['taxi', 'car', 'moto', 'heli'] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];
/** Seat roles (ChassisTuning.seats[i][0]). Seat 0 always drives. */
export const SEAT_ROLES = ['driver', 'gunner', 'passenger'] as const;
/** ItemInit.k: physical items simulated by the server. `pack` is a dropped consumable (sub-kind = INV_KINDS index). */
export const ITEM_KINDS = ['weapon', 'knife', 'can', 'cash', 'crate', 'pack'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
/** Carried consumables: MeSnap.bag is a count per entry; `act item` uses one. Kits deploy a vehicle. Counts live in the server's `bag` system and nowhere else. */
export const INV_KINDS = ['bandage', 'food', 'energy', 'cigs', 'growth', 'kitCar', 'kitMoto', 'kitHeli'] as const;
export type InvKind = (typeof INV_KINDS)[number];
/** What venues sell (`act buy`). Prices: CONFIG.economy.offers. */
export const OFFER_KINDS = ['beer', 'whiskey', 'food', 'energy', 'bandage', 'cigs', 'knife', 'ammo'] as const;
/** Crate contents (`loot` event). Weights: CONFIG.loot.table. */
export const LOOT_KINDS = ['cash', 'bandage', 'ammo', 'food', 'energy', 'knife', 'growth', 'cigs', 'kitCar', 'kitMoto', 'kitHeli'] as const;
/** Timed status effects (`fx` event, MeSnap.ef). */
export const EFFECT_KINDS = ['drunk', 'energy', 'growth', 'smoking', 'cough', 'braced'] as const;
/** Channelled actions (PSnap.ch, `chan` event): the player is committed for a fixed number of ticks and can be interrupted. */
export const CHANNEL_KINDS = ['bandage', 'drink', 'eat', 'gulp', 'inject', 'light', 'open', 'deploy'] as const;
/** Why a character was knocked down (`kd` event). */
export const KNOCK_CAUSES = ['vehicle', 'trip', 'slam', 'item', 'blast', 'crash', 'stomp', 'debug'] as const;
/** Why the server refused an action (`deny` event, PRIVATE). `blocked` = the world is in the way, `occupied` = a vehicle or a character is. */
export const DENY = ['far', 'noLos', 'broke', 'full', 'busy', 'closed', 'tooBig', 'blocked', 'indoors', 'cap', 'airborne', 'cooldown', 'nothing', 'occupied'] as const;
/** PSnap.hd: what a character visibly holds in the free hand (0 = nothing). A held can is what `act throw` throws. */
export const HELD_KINDS = ['none', 'can', 'bottle', 'food', 'cig', 'bandage', 'syringe', 'kit'] as const;
/** Staffed venues (shared/src/venues.ts). */
export const VENUE_KINDS = ['bar', 'shop', 'gas'] as const;
export type VenueKind = (typeof VENUE_KINDS)[number];
/**
 * Negative weapon codes of `kill.w`, `dmg.w`, `shot.w` and Match.damage: -1..-4 exist today, the rest are v2.
 * Non-negative = WEAPON_ORDER index. A client must branch on the sign BEFORE indexing WEAPON_ORDER (a turret `shot` has w = -8).
 */
export const CAUSE = { env: -1, collapse: -2, ram: -3, stomp: -4, bleed: -5, slam: -6, item: -7, turret: -8, crash: -9 } as const;

export interface LobbyPlayer { id: number; name: string; color: number; ready: boolean; connected: boolean; bot: boolean }
export interface LobbyState {
  code: string; host: number; phase: 'lobby' | 'match' | 'ended'; players: LobbyPlayer[]; allowBots: boolean;
  scene?: string;         // v2: id of the debug scene the host selected (shared/src/scenes.ts); absent = normal match
  scenes?: string[];      // v2: scene ids on offer; only present when the server runs with ALLOW_SCENES=1
}

export interface PSnap {
  i: number; x: number; z: number; yw: number; pt: number; h: number; hp: number; mh: number;
  k: number; lk: number; d: number; f: number; w: number; vh: number; sq: number;
  mg: number; rs: number; gr: number; hk: number; inv: number; cv?: [number, number, number]; rl: number;
  // ^ mg, rs, gr, hk, inv, rl are the holder's own business: Match.snapshotFor(id) sends them as 0 for every OTHER player (the public Match.snapshot() keeps them: tests and the golden hash)
  // ---- v2: each omitted at its default ----
  m?: number;             // MODE index (sim.ts) when not 0 (normal): roll, dive, down, getup, stun, ko
  mt?: number;            // ticks left in that mode, 0..255 (drives the animation phase)
  se?: number;            // seat index inside vehicle `vh` when not 0 (0 = driver / pilot)
  fx?: number;            // FX bits when not 0
  os?: number;            // overshield hit points (integer) when above 0
  bh?: number;            // permanent height in m (0.0001) while a growth shot inflates `h`; `h` is always the effective height
  ch?: [number, number];  // [CHANNEL_KINDS index, ticks left] while channelling
  hd?: number;            // HELD_KINDS index when not 0: the prop in the free hand (drawn by everyone; the owner's throw prompt)
}
// A rider's height above the ground is NOT sent: clients place occupants (vh >= 0) with seatPosition from VSnap + `se`.
export interface VSnap {
  i: number; x: number; z: number; yw: number; sp: number; f: number; dr: number;
  // ---- v2: each omitted at its default; a v1 vehicle sends none of them ----
  k?: number;             // VEHICLE_KINDS index when not 0 (taxi)
  y?: number;             // height of the body origin above y = 0, m
  q?: [number, number, number, number]; // orientation quaternion x y z w, body -> world (0.001). Absent = upright at `yw`
  se?: number[];          // occupant id per seat, -1 = empty; se[0] === dr. Absent = the vehicle has only the driver seat in use
  sa?: number;            // steer angle of the front wheels, rad (0.01), + = left
  hp?: number;            // hit points (integer) of a destructible vehicle
  ro?: number;            // rotor speed 0..1 (0.01), helicopters
}
export type PrSnap = [id: number, kind: number, x: number, y: number, z: number];
/** v2: an AWAKE item body. Items at rest are not in snapshots: their pose came with `it+` / `itr`. */
export type ItSnap = [id: number, x: number, y: number, z: number];
/** v2: everything a client needs to show an item. */
export interface ItemInit {
  id: number;             // unique within the match, never reused
  k: number;              // ITEM_KINDS index
  s: number;              // sub-kind: weapon -> WEAPON_ORDER index, pack -> INV_KINDS index, otherwise 0
  x: number; y: number; z: number; // m
  yw: number;             // heading, rad
  pt?: number;            // pitch, rad, when not 0 (a knife stuck in a wall)
  v?: [number, number, number]; // velocity m/s when moving: the client extrapolates until the first ItSnap
  n?: number;             // amount: credits of a cash item, rounds left in a dropped weapon
  sc?: number;            // size relative to human scale when not 1 (thrown by a giant)
  o?: number;             // id of the player who threw or dropped it; absent = the world
}
/**
 * v2 per-recipient block: state only this player may know, and the exact (unrounded) state the client replays its
 * unacknowledged inputs from. Sent in Match.snapshotFor(id); never in the public Match.snapshot().
 */
export interface MeSnap {
  mv?: number[];          // exact own movement state, layout of packMove (sim.ts): MOVE_N = 15 numbers
  cv?: [b: number, e: number, s: number]; // exact cover state (s UNROUNDED) while in cover: the replay starts from this, never from the rounded PSnap.cv
  ow?: number;            // commands the server still owes me a discard for (it stepped me without input, see sim.ts): drop this many from the FRONT of the pending list before replaying
  vs?: number[];          // exact state of the vehicle I control, layout of packChassis / packHeli (shared/src/physics)
  il?: number;            // my illumination 0..15 (HUD "you are lit" meter); what observers' visibility checks use
  xp?: number;            // ticks I remain exposed (flashlight beam / my own muzzle flash), 0 or absent = not exposed
  ex?: number[];          // ids of exposed players whose "!" marker I qualify to see (line of sight, range). The client buffers this by Snapshot.time and applies it at its render clock, and draws the marker depth-tested (shared/src/lighting/illum.ts)
  $?: number;             // my money (integer credits)
  bag?: number[];         // count per INV_KINDS entry
  kn?: number;            // throwing knives carried
  ef?: [e: number, ticks: number, lv: number][]; // active effects: EFFECT_KINDS index, ticks left, level
  wd?: [sev: number, drained: number][];         // open wounds: 1 minor / 2 major, health already drained by it
  rp?: [by: number, ticksLeft: number];          // I am locked in a kill replay of this killer for this long
  tr?: number;            // rounds left in the turret I man (gunner seat only)
}
export interface Snapshot {
  t: 'snap'; time: number; p: PSnap[]; v: VSnap[]; pr: PrSnap[];
  it?: ItSnap[];          // v2: awake items, omitted when there are none
  tk?: number;            // v2: server tick (per-recipient form only)
  me?: MeSnap;            // v2: PRIVATE block (per-recipient form only)
}

/** v2 kill replay (Build 5): a short server-recorded track played back to the victim. Absolute positions, m. */
export interface ReplayData {
  v: number; by: number; w: number; // victim id, killer id, weapon code (WEAPON_ORDER index or CAUSE)
  hz: number;             // frames per second of `fr` (CONFIG.replay.hz)
  t0: number;             // server ms of the first frame
  end: number;            // server ms at which the victim's lock ends
  ids: number[];          // actors recorded; ids[0] = killer, ids[1] = victim
  hs: number[];           // height of each actor in `ids` order at the kill, m (a rejoining victim has no other source for it)
  fr: number[][];         // one row per frame: x, y, z, yw, pt, MODE for each actor in `ids` order
  ob?: number[][];        // the killing object (thrown knife): one [x, y, z] per frame, [] before it exists
}

export interface MatchInit {
  t: 'start'; you: number; time: number; startedAt: number; winHeight: number; tallest: number; tallestName: string;
  players: LobbyPlayer[]; pickups: [id: number, kind: number, x: number, z: number, avail: number][];
  destroyed: [id: number, seed: number][];
  // ---- v2 ----
  pv?: number;            // PROTOCOL_VERSION of the server
  cfg?: number;           // configHash() of the server: a client with different tunables reloads instead of mispredicting
  map?: string;           // map id when not 'boise' ('proving' = the synthetic proving ground, built in code)
  scene?: string;         // debug scene being run
  ws?: number;            // PUBLIC world seed for content both sides derive (venues, static lights). An independent random number (MatchOpts.ws); never derived from the match seed or the stream key
  items?: ItemInit[];     // every live item (late join / rejoin)
  replay?: ReplayData;    // rejoining in the middle of my own kill replay
}

export type GameEvent =
  | { k: 'shot'; i: number; w: number; o: number[]; e: number[]; hit: number;
      v?: number;         // v2: vehicle hit (id), when the ray stopped on a vehicle body
      tv?: number }       // v2: fired from the turret of this vehicle (then w = CAUSE.turret and i = the gunner)
  | { k: 'melee'; i: number; hit: number }
  | { k: 'dmg'; i: number; by: number; a: number; hp: number;
      os?: number;        // v2: overshield left after this hit, when it absorbed part of it
      w?: number }        // v2: CAUSE code of damage applied through Match.damageExact (bleed tick, strike, slam, item, crash); absent on every v1 path
  | { k: 'kill'; v: number; by: number; w: number; h: number; streak: number;
      c?: number;         // v2: kill credits when not 1 (smoking bonus)
      $?: number;         // v2: credits paid to the killer
      late?: 1 }          // the killer's grenade or rocket landed after that life ended: the kill counts for `by`, but nobody grew (`h` and `streak` are by's current ones)
  | { k: 'spawn'; i: number; x: number; z: number }
  | { k: 'boom'; x: number; y: number; z: number; r: number; by: number }
  | { k: 'destroy'; b: number; seed: number; by: number }
  | { k: 'pk'; id: number; by: number }
  | { k: 'pkr'; id: number }
  | { k: 'win'; i: number; h: number; kills: number; dur: number; mult: number }
  | { k: 'snd'; s: 'reload' | 'engine' | 'door' | 'heal' | 'empty' | 'throw' | 'lights'
      | 'gulp' | 'burp' | 'bandage' | 'cash' | 'spool' | 'seat' | 'cough' | 'knife'; i: number } // second row is v2
  | { k: 'eject'; i: number }
  // ---- v2 ----
  | { k: 'kd'; i: number; by: number; c: number; v: [number, number, number]; t: number } // knockdown: victim, attacker or -1, KNOCK_CAUSES index, launch velocity m/s, ticks down
  | { k: 'it+'; it: ItemInit; tm: number }                                    // item appeared
  | { k: 'it-'; id: number; by: number; tm: number }                          // item removed; by = taker, -1 = despawned
  | { k: 'itr'; id: number; x: number; y: number; z: number; yw: number; pt?: number } // item came to rest: final pose
  | { k: 'ith'; id: number; v: number; x: number; y: number; z: number }      // item hit player v at this point
  | { k: 'veh+'; v: VSnap; tm: number }                                       // vehicle deployed
  | { k: 'veh-'; i: number; tm: number; c: number }                           // vehicle removed: c 0 = cleaned up, 1 = destroyed
  | { k: 'vhit'; i: number; x: number; y: number; z: number; s: number }      // vehicle impact at a point, closing speed m/s (sound, sparks)
  | { k: 'chan'; i: number; c: number; t: number }                            // channel started: CHANNEL_KINDS index, ticks
  | { k: 'chanx'; i: number; c: number; ok: 0 | 1 }                           // channel ended: 1 completed, 0 interrupted
  | { k: 'fx'; i: number; e: number; on: 0 | 1; lv?: number }                 // effect began / ended: EFFECT_KINDS index, level
  | { k: 'wound'; i: number; by: number; s: number }                          // wound opened: 1 minor, 2 major
  | { k: 'buy'; i: number; o: number; vn: number }                            // purchase: OFFER_KINDS index, venue id
  | { k: 'crate'; id: number; by: number }                                    // crate opened (public: lid, sound)
  | { k: 'loot'; id: number; loot: [kind: number, n: number][] }              // PRIVATE, to the opener only, right after `crate`: LOOT_KINDS index, amount
  | { k: 'cough'; i: number }                                                 // audible cough (gives the smoker's position away)
  | { k: 'deny'; a: string; r: number }                                       // PRIVATE: my action `a` was refused, DENY index
  | { k: 'scn'; id: string; st: number }                                      // debug scene reached step st
  | { k: 'stat'; n: string; v: number };                                      // PRIVATE: reply to `dbg stat`

export type ServerMsg =
  | { t: 'joined'; code: string; you: number; token: string }
  | { t: 'lobby'; state: LobbyState }
  | { t: 'err'; code: string; msg: string }
  | MatchInit | Snapshot
  | { t: 'ev'; e: GameEvent }
  | { t: 'pong'; c: number; s: number }
  | { t: 'replay'; r: ReplayData }  // v2 PRIVATE: sent to the victim right after its `kill` event
  | { t: 'echo'; n: number };       // v2: server-measured round trip; the client answers with the same n at once

/**
 * `act` intents. The server acts on its own authoritative state; a client sends WHAT it wants, never where things are.
 * v1 actions keep the meaning of `v` they have today (the golden driver sends them with v = 0..7).
 *   seat   v = vehicle id, w = seat index or -1 for the first free seat (also switches seat inside the vehicle)
 *   take   v = item id: pick the item up
 *   item   v = INV_KINDS index: use one from the bag (bandage, eat, drink, light, inject, or deploy a kit ahead of me)
 *   throw  throw the prop in the free hand (PSnap.hd = can) along the authoritative look direction
 *   buy    v = venue id, w = OFFER_KINDS index
 *   open   v = item id of a crate
 *   cancel stop the current channel
 *   hover  toggle helicopter hover assist
 */
export type Action = 'reload' | 'flash' | 'enter' | 'exit' | 'engine' | 'lights' | 'pickup' | 'heal' | 'weapon'
  | 'seat' | 'take' | 'item' | 'throw' | 'buy' | 'open' | 'cancel' | 'hover';
/** `dbg` commands; only honoured when the server runs with DEBUG_HOOKS=1. Arguments a, b, d are numbers (see server/src/gameplay/systems/scenes.ts). */
export type DebugCmd = 'tp' | 'grow' | 'give' | 'hp'
  | 'veh'    // spawn a vehicle: a = VEHICLE_KINDS index, ahead of me
  | 'money'  // a = credits to add
  | 'item'   // a = ITEM_KINDS index, b = sub-kind, d = amount: drop it at my feet
  | 'fx'     // a = EFFECT_KINDS index, b = level (0 clears)
  | 'wound'  // a = severity 1 / 2
  | 'time'   // a = seconds to fast-forward the simulation (capped by CONFIG.scenes.warpMaxSeconds)
  | 'kd'     // knock me down: a, b = launch velocity x, z in m/s
  | 'crate'  // drop a crate ahead of me: a = LOOT_KINDS index it must contain
  | 'bot'    // a = 1 add / 0 remove a bot, b = behaviour (0 idle, 1 normal)
  | 'amb'    // a = ambient light override 0..1, negative = back to CONFIG.light.ambient
  | 'seat'   // a = vehicle id, b = seat: put me there without checks
  | 'stat';  // a = statistic id: answered with a `stat` event
export type ClientMsg =
  | { t: 'create'; name: string } | { t: 'join'; code: string; name: string } | { t: 'rejoin'; code: string; token: string }
  | { t: 'ready'; v: boolean } | { t: 'color'; c: number } | { t: 'start' } | { t: 'bot'; add: boolean } | { t: 'leave' }
  | { t: 'again' } | { t: 'lobby' }
  | { t: 'in'; s: number; mx: number; my: number; yw: number; pt: number; b: number; th: number; st: number }
  | { t: 'fire'; d: number[] }
  | { t: 'act'; a: Action; v?: number;
      w?: number }        // v2: second integer argument (seat index, offer index)
  | { t: 'ping'; c: number }
  | { t: 'dbg'; c: DebugCmd; a?: number; b?: number;
      d?: number }        // v2: third numeric argument
  | { t: 'scene'; id: string }   // v2: host picks a debug scene in the lobby ('' = none); refused unless ALLOW_SCENES=1
  | { t: 'echo'; n: number };    // v2: answer to the server's echo

/**
 * Input button bits (`in.b`). While driving: `brake` is the handbrake under the chassis model (the foot brake is
 * throttle against the direction of travel), in a helicopter mx / my are the cyclic, th the collective, st the pedals.
 */
export const B = { sneak: 1, cover: 2, rampage: 4, brake: 8,
  sprint: 16,             // v2: held = sprint
  roll: 32,               // v2: set in exactly ONE input per key press; stepPlayer2 buffers it for move.roll.bufferTicks
} as const;
