import { fnv1a } from './math';
/**
 * Central balance + tuning configuration. Every gameplay number lives here so the
 * game can be re-balanced without touching systems code. Shared by client and server.
 */
export type WeaponId = 'pistol' | 'blade' | 'smg' | 'rifle' | 'sniper' | 'grenade' | 'rocket';
export const WEAPON_ORDER: WeaponId[] = ['pistol', 'blade', 'smg', 'rifle', 'sniper', 'grenade', 'rocket'];

export interface WeaponDef {
  name: string;
  kind: 'hitscan' | 'melee' | 'thrown' | 'rocket';
  damage: number;        // per hit (max damage at the centre for explosives)
  magazine: number;      // 0 = no magazine (blade)
  reload: number;        // seconds
  fireInterval: number;  // seconds between shots
  auto: boolean;         // hold to fire
  range: number;         // metres at human scale (scaled up for giants)
  spread: number;        // radians of random cone
  recoil: number;        // visual kick (radians)
  blastRadius?: number;  // metres at human scale
  projectileSpeed?: number;
  fuse?: number;
  startReserve: number;  // spare ammo given at spawn
  pickupMag: number;     // rounds loaded when picked up
  pickupReserve: number; // spare rounds when picked up
  maxReserve: number;
  flashlight: boolean;   // firearm with a weapon light
  loudness: number;      // audible radius in metres at human scale
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  pistol: { name: 'Pistol', kind: 'hitscan', damage: 20, magazine: 8, reload: 1.2, fireInterval: 0.28, auto: false, range: 60, spread: 0.012, recoil: 0.035,
    startReserve: 16, pickupMag: 0, pickupReserve: 8, maxReserve: 32, flashlight: true, loudness: 320 },
  blade: { name: 'Blade', kind: 'melee', damage: 20, magazine: 0, reload: 0, fireInterval: 0.45, auto: true, range: 1.1, spread: 0, recoil: 0,
    startReserve: 0, pickupMag: 0, pickupReserve: 0, maxReserve: 0, flashlight: false, loudness: 12 },
  smg: { name: 'SMG', kind: 'hitscan', damage: 25, magazine: 24, reload: 1.8, fireInterval: 0.085, auto: true, range: 55, spread: 0.035, recoil: 0.022,
    startReserve: 0, pickupMag: 24, pickupReserve: 24, maxReserve: 72, flashlight: true, loudness: 300 },
  rifle: { name: 'Assault Rifle', kind: 'hitscan', damage: 40, magazine: 18, reload: 2.4, fireInterval: 0.14, auto: true, range: 140, spread: 0.014, recoil: 0.03,
    startReserve: 0, pickupMag: 18, pickupReserve: 18, maxReserve: 54, flashlight: true, loudness: 420 },
  sniper: { name: 'Sniper Rifle', kind: 'hitscan', damage: 100, magazine: 4, reload: 3.5, fireInterval: 1.4, auto: false, range: 700, spread: 0.0008, recoil: 0.09,
    startReserve: 0, pickupMag: 4, pickupReserve: 4, maxReserve: 12, flashlight: true, loudness: 600 },
  grenade: { name: 'Grenade', kind: 'thrown', damage: 150, magazine: 0, reload: 0, fireInterval: 0.9, auto: false, range: 0, spread: 0, recoil: 0,
    blastRadius: 6, projectileSpeed: 14, fuse: 2.2, startReserve: 0, pickupMag: 0, pickupReserve: 2, maxReserve: 4, flashlight: false, loudness: 700 },
  rocket: { name: 'Rocket Launcher', kind: 'rocket', damage: 200, magazine: 1, reload: 4.5, fireInterval: 0.6, auto: false, range: 400, spread: 0.004, recoil: 0.12,
    blastRadius: 8, projectileSpeed: 32, startReserve: 0, pickupMag: 1, pickupReserve: 1, maxReserve: 3, flashlight: true, loudness: 800 },
};

/**
 * Tuning of one ground vehicle for the rigid-body chassis (Build 3, shared/src/physics/chassis.ts).
 * Lengths m, masses kg, forces N, speeds m/s, angles rad. Body frame: +x right, +y up, -z forward.
 * ORIGIN: every offset in this record (seats, and CONFIG.heli's seats, turret and rotorY) is measured from the centre of
 * the body BOX. The simulation's body frame has its origin at the centre of MASS (ride.comY, CONFIG.heli.comY above the
 * box bottom): chassisDef / heliDef convert once (y - (comY - half[1])), and everything they hand out (WheelDef,
 * seatPosition, turretAim) is in the centre-of-mass frame. Nobody else adds or subtracts comY.
 */
export interface ChassisTuning {
  mass: number;
  half: [number, number, number];   // half extents of the body box: x (width / 2), y (height / 2), z (length / 2)
  comY: number;                     // centre of mass above the box BOTTOM (low = stable)
  wheels: 2 | 4;                    // 4: FL FR RL RR; 2: front, rear (motorcycle)
  wheelBase: number; track: number; wheelR: number;
  drive: 'rear' | 'front' | 'all';
  susp: { rest: number; bump: number; droop: number; k: number; c: number; antiRoll: number; stop: number; dampV: number; stopC: number }; // rest length; travel up / down; spring N/m; damper N s/m; anti-roll N/m; bump-stop spring N/m (acts past `bump`); compression speed m/s at which the damper's force stops growing; bump-stop damper N s/m, on its rebound only
  ride: { comY: number; rest: number; bump: number; droop: number };
  // ^ what the Build 3 chassis uses IN PLACE OF comY and susp.rest / bump / droop. Those four, and `seats`, stay the v1 numbers because the running
  //   client draws its vehicle models from them (client/src/vehicles/dims.ts) and must not change while CONFIG.features.chassis is off. The chassis
  //   needs a lower centre of mass and more bump travel (the v1 static sag of 0.09 m leaves 1 cm before the bump stop, and comY 0.45 rolls a car
  //   over in a steady 1 g turn). The chassis switch-on commit moves dims onto `ride` and then drops the duplicates
  tyre: { muLong: number; muLat: number; handMu: number; rollRes: number; wheelInertia: number; rearGrip: number }; // grip coefficients; grip of a hand-braked wheel; rolling resistance; kg m^2; rear grip / front grip (> 1 = the nose lets go first)
  engine: { force: number; powerKw: number; engineBrake: number; governor: number; throttleLow: number; topSpeed: number; reverseSpeed: number };
  // ^ the engine is a speed governor: target = topSpeed * t * (throttleLow + (1 - throttleLow) * t) for throttle t (exact arithmetic; within 0.02 of
  //   v1's pow(t, 1.6)); drive force = governor * mass * (target - speed), capped by `force` and by powerKw * 1000 / speed
  brakeForce: number; brakeBias: number;                 // total N at full pedal; share on the front axle
  steer: { max: number; rate: number; falloff: number }; // lock at standstill; rack speed rad/s; authority = max / (1 + |v| / falloff)
  cdA: number;                                            // drag area m^2 (air density 1.2)
  upright: { rollLimit: number; torque: number; selfRightSeconds: number }; // anti-flip assist beyond this roll; automatic recovery when stuck inverted
  lean?: { kp: number; kd: number; max: number; fall: number };            // motorcycle balance controller; `fall` = lean at which the rider is thrown
  throwHitSpeed?: number;           // motorcycle: m/s of closing speed in a vehicle-against-vehicle hit (resolveBodyPair's result) above which the rider is thrown (chassis.ts motoThrownByHit)
  seats: number[][];                // per seat [SEAT_ROLES index, x, y, z] in the body frame; seat 0 drives
  maxOccupantHeight: number;        // characters taller than this do not fit (m)
  hp: number;                       // 0 = indestructible (the starter taxi, as today)
  armor: number;                    // fraction of bullet damage passed on to an occupant
}
/** The starter taxi. Ride about 1.6 Hz, damping ratio 0.46; about 81 kW holds 53.64 m/s against drag. A function so `car` starts from a fresh copy. */
const taxiTuning = (): ChassisTuning => ({
  mass: 1500, half: [0.95, 0.55, 2.3], comY: 0.45, wheels: 4, wheelBase: 2.7, track: 1.6, wheelR: 0.33, drive: 'rear',
  susp: { rest: 0.34, bump: 0.10, droop: 0.14, k: 40000, c: 3600, antiRoll: 9000, stop: 320000, dampV: 1.2, stopC: 12000 },
  ride: { comY: 0.30, rest: 0.15, bump: 0.20, droop: 0.08 },
  tyre: { muLong: 1.05, muLat: 1.0, handMu: 0.55, rollRes: 0.015, wheelInertia: 1.3, rearGrip: 1.08 },
  engine: { force: 7000, powerKw: 110, engineBrake: 1800, governor: 3, throttleLow: 0.35, topSpeed: 53.64, reverseSpeed: 9 },
  brakeForce: 16000, brakeBias: 0.62, steer: { max: 0.62, rate: 3.5, falloff: 14 }, cdA: 0.75,
  upright: { rollLimit: 1.2, torque: 9000, selfRightSeconds: 2.5 },
  seats: [[0, -0.38, 0.1, 0.1], [2, 0.38, 0.1, 0.1]], maxOccupantHeight: 1.4, hp: 0, armor: 0.5,
});
/** Deployable car (common loot): lighter, front-wheel drive, four seats, destructible. */
const carTuning = (): ChassisTuning => {
  const t = taxiTuning(); t.mass = 1300; t.drive = 'front'; t.engine.force = 8000; t.engine.powerKw = 120; t.hp = 400;
  t.seats = [[0, -0.38, 0.1, 0.1], [2, 0.38, 0.1, 0.1], [2, -0.38, 0.1, 1.0], [2, 0.38, 0.1, 1.0]]; return t;
};
/** Deployable motorcycle (rare loot): two wheels, kept upright by a lean controller, one seat, no armour. */
const motoTuning = (): ChassisTuning => ({
  mass: 220, half: [0.3, 0.5, 1.05], comY: 0.5, wheels: 2, wheelBase: 1.45, track: 0, wheelR: 0.31, drive: 'rear',
  susp: { rest: 0.30, bump: 0.10, droop: 0.12, k: 30000, c: 1900, antiRoll: 0, stop: 240000, dampV: 1.2, stopC: 5000 },
  ride: { comY: 0.14, rest: 0.21, bump: 0.16, droop: 0.08 },
  tyre: { muLong: 1.1, muLat: 1.1, handMu: 0.6, rollRes: 0.02, wheelInertia: 0.6, rearGrip: 1.05 },
  engine: { force: 2600, powerKw: 75, engineBrake: 500, governor: 8, throttleLow: 0.35, topSpeed: 53.64, reverseSpeed: 2 },
  brakeForce: 3200, brakeBias: 0.65, steer: { max: 0.5, rate: 3, falloff: 10 }, cdA: 0.6,
  upright: { rollLimit: 1.1, torque: 1500, selfRightSeconds: 1.5 }, lean: { kp: 40, kd: 8, max: 0.75, fall: 1.1 },
  throwHitSpeed: 12,   // m/s: a taxi into its side at 8 m/s closes at 6.6 (saved), at 20 m/s at 19.4 (thrown), course stage 16; the lean controller holds the bike up through both, so the hit decides
  seats: [[0, 0, 0.35, 0.15]], maxOccupantHeight: 1.4, hp: 150, armor: 1,
});
/** Physical tuning of one kind of small server-simulated item body (Build 5, shared/src/physics/item.ts). */
export interface ItemTuning {
  r: number;            // collision radius at scale 1 (m)
  mass: number;         // kg at scale 1
  bounce: number;       // restitution 0..1
  friction: number;     // tangential speed lost per bounce 0..1
  drag: number;         // air drag 1/s
  stick: boolean;       // stops dead in what it hits (throwing knife)
  sizeScaled: boolean;  // radius, throw speed and mass scale with the thrower's size
}

export const CONFIG = {
  tickRate: 30,          // server simulation + client input rate (Hz)
  snapshotRate: 20,      // server -> client state broadcasts (Hz)
  interpDelayMs: 110,    // remote entities are rendered this far in the past
  maxPlayers: 4,
  lobbyCodeLength: 6,
  reconnectGraceMs: 45_000,

  growth: {
    startHeight: 0.1524,       // six inches
    factorPerKill: 2,          // THE core rule: height doubles on every kill
    baseHealth: 100,
    healthFactorPerKill: 2,    // max health doubles on every kill
    winTallestMultiple: 4,     // win at 4x the tallest building in the loaded map
    /** Anti-snowball knobs (see docs/GAME_DESIGN.md). Set both to 0 for the raw rules. */
    attackerDamageExponent: 1, // a giant's weapons scale with it: dmg *= (h/startHeight)^exp ... per doubling
    underdogDamageExponent: 0.5, // extra dmg vs. bigger players: *= (targetH/attackerH)^exp
  },

  respawn: { delay: 3.0, protection: 3.0 },

  player: {
    radiusPerHeight: 0.28,   // collision + hitbox radius = height * this
    muzzleHeight: 0.62,      // fraction of height the shots originate from
    runSpeed: 4.6,           // m/s at 1.7 m tall
    refHeight: 1.7,
    speedExponent: 0.62,     // speed = runSpeed * (h/refHeight)^exp  -> tiny players are not hopelessly slow
    sneakFactor: 0.45,
    coverSpeedFactor: 0.55,
    maxSpeed: 220,           // hard server-side cap (m/s)
    pickupReachPerHeight: 1.2,
    pickupReachMin: 0.45,
    maxHealthPacks: 2,
  },

  flashlight: { damageDealtMult: 2, damageTakenMult: 2, range: 28, angle: 0.5 },

  vehicle: {
    maxSpeed: 53.64,         // 120 mph
    maxReverse: 9,
    accel: 9.5,
    brake: 20,
    coastDrag: 2.2,          // m/s^2 when no throttle
    airDrag: 0.05,           // extra drag proportional to speed (1/s)
    wheelBase: 2.7,
    maxSteer: 0.62,          // radians at standstill
    steerSpeedFalloff: 14,   // steering authority drops as speed rises
    length: 4.6, width: 1.9, height: 1.5,
    enterReach: 2.6,
    maxDriverHeight: 1.4,    // bigger than this and you no longer fit
    armor: 0.5,              // bullets hitting an occupied taxi do this fraction to the driver
    ramDamagePerMps: 6,      // being run over: damage = speed * this
    ramMinSpeed: 3,
    /** speed -> audible radius curve (metres). Linear interpolation between points. */
    audibility: [[0, 0], [0.5, 5], [3, 18], [10, 90], [25, 400], [53.64, 2600]] as [number, number][],
    idleAudibleRadius: 14,   // engine on, standing still
  },

  rampage: { minHeight: 3.0 },
  /** Giants can simply step on players at least `ratio` times smaller (bullets rarely hit a 6-inch target from 50 m up). */
  stomp: { ratio: 4, damage: 60, interval: 0.5 },   // toggle is offered once you are at least this tall

  interior: { doorWidth: 1.7, doorHeight: 2.4, ceiling: 3.2, wall: 0.2, maxPlayerHeight: 2.3 },

  pickups: {
    count: 170,
    respawnSeconds: 40,
    healFraction: 0.3,
    weights: { ammo: 30, health: 22, smg: 14, rifle: 10, grenade: 10, sniper: 7, rocket: 7 } as Record<string, number>,
  },

  sound: { footstepRadius: 9, bladeRadius: 12, explosionRadius: 900, destructionRadius: 1800, reloadRadius: 10 },

  bots: { reaction: 0.35, aimError: 0.05 },

  // ===================================================================================================================
  // v2 FOUNDATION SECTIONS (Builds 1-8). docs/BUILD_CONTRACTS.md says who owns which section.
  // Units: seconds unless the name ends in `Ticks` (30 Hz ticks; convert seconds with secToTicks). `...Frac` is a
  // fraction of playerSpeed(h) for speeds and of max health for health; `...Heights` multiplies the character's
  // height. Those are what keep one number valid from a 0.1524 m player to a 392 m one.
  // ===================================================================================================================

  /** Build switches. All false = exactly today's game. A build flips its switch in ONE commit that also re-records server/test/golden.test.ts. */
  features: { lighting: false, move2: true, chassis: true, heli: false, items: false, economy: false, wounds: false },

  /** Netcode. */
  net: {
    protocol: 2,
    maxReplayTicks: 15,        // the client never replays more unacknowledged inputs than this after a snapshot
    holdTicks: 6,              // a connected player whose input queue is empty is stepped with its LAST command for this many ticks, then with a neutral one (sim.ts, "who steps when")
    owedMax: 10,               // cap of the commands the server discards after such steps (= the input queue length): a burst after a stall never buys extra simulation time
    rewindMaxMs: 300,          // lag compensation never rewinds further (match.ts already clamps to this)
    echoEveryMs: 1000,         // period of the server-measured round-trip probe (replaces the client-reported value)
    snapshotBudgetBytes: 4096, // bench gate: one recipient's snapshot in the worst case
  },

  /** Rigid bodies (shared/src/physics). */
  physics: {
    gravity: 9.81,
    substeps: 4,               // ground vehicles: 4 x 30 Hz = 120 Hz inner step
    heliSubsteps: 2,           // helicopter: 60 Hz
    maxLinVel: 90,             // m/s hard clamp
    maxAngVel: 12,             // rad/s hard clamp
    restitution: 0.15, friction: 0.7,   // body against world contacts
    contactPasses: 16, restSpeed: 0.5, correction: 0.8, // resolveContacts: passes over the contact set; closing speed (m/s) below which a contact does not bounce; share of the penetration removed per sub-step
    pairSplit: 8,              // resolveBodyPair: most slices one tick of a fast closing pair is cut into, so that no box passes through the other between two looks
    sleepSpeed: 0.05, sleepTicks: 45,   // slower than this (m/s and rad/s) for this long: the body stops simulating (VF.asleep)
    predictBudgetUs: 150,      // bench gate: one stepChassis / stepHeli call, so a 10-tick replay stays under 1.5 ms
  },
  /** Size scaling shared by every system: charMass(h) = massRef * (h / player.refHeight)^3. */
  scale: { massRef: 70 },

  // ------------------------------------------------------------------------------------------------ Build 1: lighting
  light: {
    ambient: 0.035,            // night floor of illumination, 0..1
    field: {
      tile: 40,                // metres; tiles coincide with the 40 m world grid
      cells: [40, 20, 10],     // cells per tile side for LOD 0 / 1 / 2 (1 m, 2 m, 4 m cells); the server only uses LOD 0
      maxLum: 2,               // linear luminance that maps to byte 255
      sampleY: 0.1,            // height of the ground sample the bake rays aim at (m)
      coarseY: 1.6,            // at LOD 1 and 2 the shadow ray of an outdoor lamp onto open ground ends at this height instead: over parked cars (1.45 m), which are smaller than a coarse cell and would otherwise smear into 4 to 8 m blotches
      serverMsPerTick: 1.0,    // PREFETCH budgets in milliseconds. The caller (outside shared/) times its own bake calls and converts to a ray count
      clientMsPerFrame: 2.0,   // for LightField.bake; a sample never waits for a budget: it bakes just the corner samples it reads (field.ts)
      rayCostUs: 7,            // first estimate of one World.lineOfSight on Boise (measured 7.07 us), used until the caller has its own measurement
      lodDist: [120, 400],     // camera distance at which the client switches to LOD 1 / LOD 2
      maxTiles: [1500, 1500, 5400], // LRU cap of baked tiles per LightField and LOD. One LightField.bake request holds at most 8 fewer (field.ts); two requests of one LOD whose tiles together exceed its cap evict each other, so callers size their radii to it. LOD 2 holds the whole map (5,244 tiles)
      bounce: 0.15,            // cheap one-tap blur added as fake bounce light (0 = off)
    },
    street: { classes: ['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'pedestrian'], spacing: 34, setback: 1.2, minGap: 12,
              height: 7.5, range: 20, power: 0.8, color: [1.0, 0.82, 0.55] as [number, number, number],
              spacingMult: { primary: 0.7, secondary: 0.85, residential: 1.8, unclassified: 1.8, living_street: 1.8 } as Record<string, number>, // x spacing per road class (absent = 1): the widest roads need their lamps closer, side streets are lit more thinly than the core
              carriageway: ['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'service', 'unknown', 'track'] }, // road classes vehicles drive on: no lamp post or wall fixture stands in one
    door: { height: 2.6, out: 1.5, every: 4, range: 9, power: 0.7, color: [1.0, 0.9, 0.75] as [number, number, number], // pool outside each door; a building lit tonight also gets one per `every` m of its door walls (the shopfront)
            front: 0.4,        // power of a shopfront lamp as a share of the door pool's
            frontReach: 15 },  // a door wall gets no shopfront row if, straight out from the door within this distance, a carriageway without lamps (a service lane, a car park aisle) comes before any lamp-lit road: that side is the back
    interior: { drop: 0.4, range: 12, power: 0.8, color: [1.0, 0.86, 0.66] as [number, number, number],              // lamp `drop` m under the ceiling
                grid: 10, gridPower: 0.75, gridInset: 1,   // a lit building also gets a ceiling lamp per `grid` m of floor, at gridPower x power, at least gridInset m from its walls: a big hall is lit wall to wall, not by four pools
                litFrac: { restaurant: 1, retail: 1, hotel: 1, garage: 0.6, civic: 0.2, office: 0.35, industrial: 0.2 } as Record<string, number> }, // share of buildings of a category lit tonight (seeded)
    venue: {                   // warm pool at the door of every staffed venue (always lit)
      bar: { range: 12, power: 0.9, color: [1.0, 0.35, 0.3] as [number, number, number] },
      gas: { range: 24, power: 1.3, color: [0.85, 0.95, 1.0] as [number, number, number] },
      shop: { range: 11, power: 0.9, color: [0.9, 0.95, 1.0] as [number, number, number] },
    },
    head: { range: 70, angle: 0.62, power: 1.6 },        // vehicle headlights: two cones, half-angle rad (not size-scaled)
    flash: { power: 1.4 },                               // tactical flashlight; range and angle stay in CONFIG.flashlight and scale with sizeScale(h)
    bulb: { rangeHeights: 1.5, minRange: 0.35, power: 0.35, self: 0.18 }, // ALWAYS-ON under-barrel bulb: omni, range = max(minRange, h * rangeHeights); self = illumination floor of the holder. No damage modifier
    muzzle: { range: 14, power: 1.5, ticks: 2 },         // muzzle flash light: range x sizeScale(h); lit for ticks muzzleTick .. muzzleTick + ticks - 1, so ticks >= exposure.evalTicks or an evaluation can miss it
    ember: { range: 1.2, power: 0.15 },                  // lit cigarette (Build 5)
    heightFadeRef: 8,          // static light on a body sample at height y is scaled by ref / max(ref, y): street lamps do not light a giant's chest
    giantVisibleHeight: 12,    // characters at least this tall always count as visible (silhouette against the sky)
  },
  exposure: {
    flashlightSeconds: 1.25,   // how long a player stays exposed after a tactical flashlight beam last hit them
    muzzleSeconds: 0.4,        // how long a shooter stays exposed after firing a firearm
    markerMaxDist: 120,        // the "!" is not sent to observers farther than this x max(1, sizeScale(target h))
    evalTicks: 2,              // illumination and beam tests run every N ticks (15 Hz)
    seeThreshold: 0.12, seeFar: 0.45, farDist: 90, // a target is seen at distance d if illumination >= lerp(seeThreshold, seeFar, d / farDist)
    nearHeights: 6,            // ...or if it is within this many observer heights (you cannot hide at arm's length)
    headlightsExpose: false,   // headlights light targets up but do not trigger the "!" marker
    cullHidden: false,         // send unseen players in the F.hidden form (MatchSystem.hidePlayer). Stays off until public events (shot.o, spawn, kd, ith, vhit, buy, it-) are filtered per recipient too: docs/BUILD_CONTRACTS.md, open questions
  },

  // ------------------------------------------------------------------------------- Build 2: movement, knockdown, strikes
  move: {
    accelTime: 0.2,            // s from standing to playerSpeed(h) at refHeight, x inertiaScale(h) (sim.ts) at other sizes: velocity moves towards the wish velocity at playerSpeed / that time per second (a turn or a reversal pays for the change of direction too)
    brakeTime: 0.14,           // s from playerSpeed(h) to a stop once the stick is released, at refHeight, x inertiaScale(h): the same distance in body lengths at every size
    maxSubsteps: 16,           // cap of collision sub-steps per tick (v1 used 8)
    skinFrac: 0.02,            // x height: the probe looks this far beyond the collision radius, so a grazing touch is a contact of positive depth
    impactFrac: 0.25,          // x playerSpeed(h): closing speed into an obstacle from which a touch is an impact (trip, slam, blocked roll); slower is sliding along it
    sprintMult: 1.45,          // x playerSpeed(h) while sprinting
    sprintStick: 0.5,          // forward stick (my, after normalising) needed to sprint: forward and the forward diagonals, never sideways or backwards
    stamina: { sprintPerSec: 0.14, regenPerSec: 0.22, regenDelayTicks: 24, exhaustedUntil: 0.25 }, // stamina is 0..1; empty latches "no sprint" until it is back above exhaustedUntil
    roll: { ticks: 16, speedFrac: 1.55, cost: 0.26, bufferTicks: 6, cooldownTicks: 10, recoveryTicks: 5,
            stickMin: 0.25,    // stick deflection from which the roll goes where the stick points; below it, straight ahead
            blockedFrac: 0.8,  // x playerSpeed(h): closing speed into a wall from which a roll counts as blocked (MoveOut.rollBlocked)
            hitboxFrac: 0.5, damageTakenMult: 1 },   // NO invulnerability: the only protection is the lower hitbox; damageTakenMult is here so the choice is visible
    dive: { minSprintTicks: 12, airTicks: 14, slideTicks: 12, speedFrac: 1.7, cost: 0.38, hitboxFrac: 0.4,
            bounce: 0.15,      // share of the closing speed a slam that stuns or knocks out throws the body back with
            stunFrac: 1.0, koFrac: 1.45, stunTicks: 33, koTicks: 84, slamDamageFrac: 0.06 }, // closing speed into a wall (as a fraction of playerSpeed) that stuns / knocks out: of a dive at speedFrac, a hit within about 31 degrees of square on knocks out, within 54 stuns. koFrac stays below player.maxSpeed / playerSpeed(392) = 1.64, or the largest size could never be knocked out
    trip: { kneeFrac: 0.28, stepFrac: 0.12, minSpeedFrac: 1.15, keepFrac: 0.5, downTicks: 27, damageFrac: 0.03 }, // obstacle top between step and knee height, hit at >= minSpeedFrac (sprint, roll, dive, slide)
    down: { minTicks: 18, maxTicks: 120, frictionFrac: 3.5, hitboxFrac: 0.35, radiusMult: 1.5 },   // sliding capsule; deceleration = frictionFrac x playerSpeed(h) per second
    getupTicks: 21, getupHitboxFrac: 0.7,
    knock: { bracedTicks: 30, windowTicks: 150, maxDownInWindow: 120, // anti-lock: no new knockdown for 1 s after getting up; at most 4 s helpless (down or getting up: a knockdown lasts at most maxDownInWindow - getupTicks) in any 5 s. Damage still applies
             maxSpeedFrac: 6 },  // x playerSpeed(h): cap of a knock's launch speed (a strike already stops at strike.maxDvFrac)
  },
  /** Vehicle (or other heavy body) hitting a character. Never an automatic kill. */
  strike: {
    minSpeed: 3,               // m/s closing speed below which nothing happens (as vehicle.ramMinSpeed today)
    restitution: 0.25, glanceLoss: 0.5,   // felt = share x closing x (1 - glanceLoss x glance), glance 0 = square hit, 1 = pure sideswipe
    knockDvFrac: 0.8,          // knocked down when the velocity change is at least this x playerSpeed(h)
    maxDvFrac: 4,              // launch speed cap, x playerSpeed(h)
    damageFracPerMps: 0.028, maxDamageFrac: 0.6, downedDamageMult: 0.5,   // share of max health per m/s of felt speed above minSpeed; one strike never takes more than 60 %
    bleedMinorMps: 9, bleedMajorMps: 20,  // felt speed that opens a minor / major wound (Build 7)
    fullSpeedMps: 30,          // felt speed that gives the longest knockdown (move.down.maxTicks)
    pairCooldownTicks: 21,     // one strike per (vehicle, victim) pair per 0.7 s, as ramUntil today
    solidMassRatio: 3,         // a character heavier than this x the vehicle's mass is a static cylinder for it (PhysEnv.actors, predicted on both sides); lighter ones are server-only strikes
  },

  // --------------------------------------------------------------------------------------- Build 3: chassis vehicles
  vehicles: {
    maxLive: 12,               // starter taxis + deployed vehicles; a deploy over the cap is refused
    passengerFire: false,      // ground-vehicle passengers cannot shoot
    boardMaxSpeed: 5,          // m/s: a faster vehicle cannot be boarded
    exitKnockSpeed: 6,         // m/s: leaving a faster vehicle knocks the character down with the vehicle's velocity
    flipUp: 0.2,               // y of the body's up axis below which it lies on a side or its roof: the wheels stop working and the self-right timer runs (cos of 78 degrees)
    brakeSwitch: 0.5,          // m/s: throttle against a motion faster than this is the foot brake; slower, it is the engine driving the other way
    wakeReach: 1,              // m: a resting vehicle (VF.asleep) this close to the reach of a moving one is woken before anything steps, so the pair pass meets it with its own mass instead of as a wall
    taxi: taxiTuning(), car: carTuning(), moto: motoTuning(),
  },
  crash: { minSpeed: 6, hpPerMps: 14, occupantFracPerMps: 0.012, // vehicle hp and occupant damage (share of max health) per m/s of impact above minSpeed
           vhitMinSpeed: 2,    // m/s: the smallest impact that sends a `vhit` (sound, sparks)
           wreckSeconds: 30 }, // a destroyed vehicle burns this long as a wreck (VF.wreck: solid, cannot be boarded), then it is removed (`veh-` c 1)
  deploy: { seconds: 1.5, distance: { car: 5, moto: 3.5, heli: 9 }, clearance: 0.25, heliVertical: 12 }, // channel time; spawn distance ahead of the player (m); footprint margin (fraction); free height above a helicopter (m). The spot is validated when the channel starts AND when it completes

  // ---------------------------------------------------------------------------------------------- Build 4: helicopter
  heli: {
    mass: 1800, half: [1.1, 1.0, 3.4] as [number, number, number], comY: 0.9, rotorR: 5.2, rotorY: 2.1,
    thrustG: 1.9,              // max thrust in multiples of weight. The collective that hovers is 1 / thrustG (heliDef derives it from thrustG)
    hoverCollective: 1 / 1.9,  // 0..1, = 1 / thrustG: for readers and tools only; the physics uses heliDef().hov. Change both together
    spoolUp: 4, spoolDown: 10, liftRotor: 0.85,  // seconds 0 -> 1 and 1 -> 0; no lift below this rotor speed, lift = rotor^2 above it
    autoGain: 0.05,            // engine off: rotor speed won per second per m/s of air coming up through the disc, times (1 - collective): autorotation
    pitchRate: 1.6, rollRate: 2.2, yawRate: 1.4, rateTime: 0.18, // cyclic and pedals command BODY RATES (rad/s at full deflection), reached with this time constant
    authMin: 0.25,             // cyclic and pedal authority with the collective fully down, as a share of their authority at hover collective and above (on the skids it keeps a stick input from tipping it over)
    bankYaw: 1, coordSpeed: 12, finYaw: 0.9,     // share of the coordinated turn rate g tan(bank) / v a bank adds to the pedals (above coordSpeed m/s; fading to 0 in the hover below it); tail-fin weathervane, 1/s per m/s of sideslip
    dragLin: [0.9, 1.2, 0.25] as [number, number, number], dragAng: 2.5,   // per-axis linear drag 1/s (right, up, forward); angular damping 1/s
    groundEffect: 0.25,        // extra lift within one rotor radius of the surface below
    ceiling: [400, 600] as [number, number],     // height above y = 0 (m): the thrust above hover fades out between these two, and above the second the most it gives is less than hover
    assistP: 3.0, assistD: 0.3,                  // hover assist attitude loop: wanted tilt rate (rad/s) per unit of tilt error (sine), and per rad/s of tilt rate
    assist: { tilt: 0.6, v: 0.05, climb: 6, sink: 2.5, vz: 0.06 }, // assist: tilt at full stick (rad); tilt (sine) per m/s of drift when the stick is centred; climb / sink rate at full collective (m/s); collective per m/s of climb-rate error
    skidK: 90000, skidC: 9000, skidFriction: 0.8, // per skid point: spring N/m, damper N s/m, friction coefficient
    skid: [1.0, 0.3, 1.6] as [number, number, number], skidProbe: 1.0, // skid points at x = +-1.0, 0.3 m below the box bottom, z = +-1.6 (m); groundBelow is asked from this far above a skid (m), so a skid pressed into a roof still finds the roof
    strikeRotor: 0.2, rotorThick: 0.3,           // rotor speed above which a blade touching anything is a rotor strike; thickness of the disc tested for it (m)
    landing: { maxVSpeed: 3, maxTilt: 0.26 },    // touch down slower and flatter than this or it is a crash
    crash: { minSpeed: 4, hpPerMps: 12 }, hp: 600,
    turret: { x: 0, y: -0.6, z: -1.8, yawLimit: 2.4, pitchMin: -1.2, pitchMax: 0.3, damage: 30, interval: 0.08, spread: 0.012, range: 500, rounds: 300 },
    seats: [[0, -0.35, 0, -1.2], [1, 0.35, 0, -1.2]] as number[][],   // pilot, gunner
    maxOccupantHeight: 1.4, mouseReturn: 2.5,    // mouse cyclic self-centres at this rate (1/s)
  },

  // ------------------------------------------------------------ Build 5: items, disarm, knife, smoking, kill replay
  items: {
    maxWorld: 96,              // DYNAMIC items (thrown, dropped, knocked loose). Unopened crates are static scenery and do not count
    evict: ['can', 'cash', 'pack', 'knife', 'weapon'],   // when full: the oldest RESTING item of the first kind that has one goes (knife / weapon: the one farthest from every living player)
    restSpeed: 0.4, restTicks: 9, pickupDelayTicks: 15, maxSubsteps: 8,
    bounceMin: 0.5,            // m/s closing speed below which a contact does not bounce: the item slides (Coulomb friction) instead of jittering
    supportNy: 0.5,            // up component of a contact normal that counts as lying on something (slopes up to 60 degrees) for coming to rest
    hitMinSpeed: 2,            // m/s closing speed below which an item does not hit a character (it drops through: players walk through items)
    maxBounces: 4,             // contacts handled within one sub-step; the rest of the sub-step's motion is dropped (a wedged item)
    gatherPad: 6,              // m the broad-phase rectangle is grown by, so a flying item gathers once every few metres
    despawn: { weapon: 0, knife: 0, can: 20, cash: 120, crate: 0, pack: 180 } as Record<string, number>,   // seconds at rest; 0 = never
    throw: { speed: 16, up: 0.25, windupTicks: 5 },   // m/s x sqrt(sizeScale); extra upward share; authoritative wind-up that hides latency
    defs: {
      weapon: { r: 0.18, mass: 3, bounce: 0.25, friction: 0.6, drag: 0.02, stick: false, sizeScaled: true },
      knife: { r: 0.08, mass: 0.3, bounce: 0.1, friction: 0.8, drag: 0.01, stick: true, sizeScaled: true },
      can: { r: 0.06, mass: 0.35, bounce: 0.35, friction: 0.5, drag: 0.03, stick: false, sizeScaled: true },
      cash: { r: 0.12, mass: 0.2, bounce: 0.05, friction: 0.9, drag: 0.2, stick: false, sizeScaled: false },
      crate: { r: 0.55, mass: 60, bounce: 0, friction: 1, drag: 0, stick: false, sizeScaled: false },
      pack: { r: 0.14, mass: 0.5, bounce: 0.15, friction: 0.8, drag: 0.05, stick: false, sizeScaled: false },
    } as Record<string, ItemTuning>,
  },
  knife: { damage: 90, speed: 26, max: 4 },             // throwing knife: damage scales like every weapon; m/s x sqrt(sizeScale); most a player carries
  can: { knockSpeed: 11, bleedSpeed: 14, damageFrac: 0.04, throwCooldown: 1.5, victimImmunity: 2.0, sizeRatioMax: 4, minSpeed: 4, // minSpeed: m/s below which a thrown can (or any blunt item) does nothing; thrown can: impact m/s that knocks down / opens a minor wound; no effect on a target over 4x the thrower's height
         feltFrac: 0.005 },   // x playerSpeed(h): felt push below which a blunt hit neither knocks down nor wounds (same size 0.011 to 0.021, one kill bigger about 0.0017)
  disarm: { onKnockChance: 0.6, heavyHitFrac: 0.30, heavyHitChance: 0.6, rollBlockedChance: 0.25,
            neverDrop: ['pistol', 'blade'], fumbleSeconds: 1.5, dropSpeed: 4, regrabDelayTicks: 30 }, // pistol and blade are never lost: the holder fumbles (cannot fire) instead
  smoke: {
    lightSeconds: 1.0, burnSeconds: 40, minLitSeconds: 3, credits: 2, packSize: 3,   // a kill with a cigarette lit for at least minLitSeconds is worth `credits` kills
    coughSeconds: 90, coughRadius: 750, coughInterval: [2.5, 4.5] as [number, number],
    oneBonusPerCigarette: true, sameVictimCooldown: 45, noBonusWhileCoughing: true, botKillsCount: true,
  },
  replay: { seconds: 5.0, preRoll: 3.0, hz: 15, slackSeconds: 1.0, weapons: ['knife'] }, // unskippable for the victim; respawn = kill + seconds + respawn.delay (KillCtx.respawnExtra)

  // ------------------------------------------------------------------- Build 6: economy, venues, loot, status effects
  economy: {
    startMoney: 0, killReward: 60, maxMoney: 9999,
    deathDropFrac: 0,          // share of the victim's money dropped as a cash item (0 = money is kept through death)
    offers: {                  // price and the venue kinds that sell it
      beer: { price: 40, at: ['bar'] }, whiskey: { price: 70, at: ['bar'] }, food: { price: 35, at: ['bar', 'shop', 'gas'] },
      energy: { price: 45, at: ['shop', 'gas'] }, bandage: { price: 30, at: ['shop', 'gas'] }, cigs: { price: 25, at: ['bar', 'shop', 'gas'] },
      knife: { price: 50, at: ['shop'] }, ammo: { price: 30, at: ['shop', 'gas'] },
    } as Record<string, { price: number; at: string[] }>,
    bagMax: { bandage: 3, food: 2, energy: 2, cigs: 1, growth: 1, kitCar: 1, kitMoto: 1, kitHeli: 1 } as Record<string, number>,
    ammoPackFrac: 0.5,         // bought ammo refills this share of the held weapon's maxReserve
  },
  venues: { minBars: 12, minGas: 2, shopCount: 40, shopSpacing: 150, gasRadius: 40, maxBuyerHeight: 1.25, useMapNames: false, // useMapNames false = generic labels, never a real business name
    // maxBuyerHeight = body / player.radiusPerHeight (m): the tallest player the walk-in check proves can reach the buyer's spot. Covers every real height up to 1.2192 (kills double from 0.1524; a growth shot doubles 0.6096). with a 0.65 m walk-in body (a 2.3 m player) the generator finds no shop or bar on Boise at all
    barCount: 16, barSpacing: 80,   // bars wanted (at least minBars) and metres between two of them
    barCover: 16,                   // at most this many corner bars in retail buildings, one per coverCell cell that has no bar
    gasSpacing: 800,                // m between two gas stations
    coverCell: 500,                 // m: the first pass puts one bar and one shop in every cell of this grid that has a usable building, so no part of town is far from one
    biasDist: 400,                  // m: downtown bias. A building's random draw is divided by 1 + (distance from the map centre) / biasDist
    standOff: 0.6, staffOff: 0.6,   // m from the counter's face to where the buyer stands (customer side) and the staff stands (behind)
    doorOut: 0.4,                   // m outside the door: the sign point (Venue.dx, dz)
    grid: 0.25, body: 0.35,         // m: flood-fill cell and body radius of the walk-in check (door to the buyer's spot)
    maxCells: 250000,               // flood-fill cells per building (0.25 m cells: about 125 x 125 m); a bigger building is skipped
    gasStep: 20,                    // m between forecourt sites tried along a road
    gasKiosk: [1.2, 0.35, 1.05] as [number, number, number], // half length, half depth and height of the outdoor kiosk counter, m
    gasRoads: ['primary', 'secondary', 'tertiary'],          // road classes a gas station fronts
    gasAvoid: ['water', 'park', 'pitch', 'grass', 'plaza'],  // map area types a forecourt may not touch
    maxFloods: 800, maxSites: 40000 }, // hard caps on buildings flood-filled and forecourt sites tested per call: generateVenues always ends
  loot: {
    cityCount: 60, perVenue: 1, minSpacing: 120, openSeconds: 1.2, respawnSeconds: 0,   // 0 = a crate is opened once per match. About 115 crates: static (never simulated, outside items.maxWorld)
    cash: [20, 60] as [number, number],                     // every crate: cash in this range plus ONE weighted row
    table: { cash: 33, bandage: 14, ammo: 12, food: 7, energy: 7, knife: 6, growth: 5, cigs: 4, kitCar: 8, kitMoto: 3, kitHeli: 1 } as Record<string, number>, // car common, motorcycle rare, helicopter very rare
  },
  effects: {
    alcohol: {                 // "RNG variance x2, damage x3" = weapon spread x2 (modifyShot) and OUTGOING weapon damage x3 (modifyDamage, once, every weapon). Neither multiplier ever stacks
      spreadMult: 2, damageMult: 3, damageTakenMult: 1.25, secondsPerDrink: 45, maxSeconds: 120, maxLevel: 3, whiskeyLevels: 2, drinkSeconds: 1.6,
      speedMult: 0.9, driftFrac: [0, 0.10, 0.18, 0.28], sway: [0, 0.010, 0.020, 0.035],   // per level: lateral drift (x playerSpeed) and aim sway (rad). Level only raises duration, drift and sway
    },
    energy: { sprintMult: 1.35, staminaDrainMult: 0.5, seconds: 20, gulpSeconds: 1.2, burpSeconds: 0.5 },
    food: { eatSeconds: 2.0, shieldFrac: 0.25, capFrac: 0.5, decayAfter: 45, decayFracPerSec: 0.02 },   // overshield per meal and its cap, as shares of max health
    growth: { factor: 2, seconds: 30, injectSeconds: 1.0, stack: false, maxHeightWin: 1,   // effective height is capped at winHeight x maxHeightWin
              affectsDamage: false, affectsMaxHp: false, countsForVictory: false },         // a growth shot never touches kills, base height, max health or the win check: core keeps Player.baseH and only Services.setHeightMult scales `h`
  },
  interact: { reach: { seat: 2.6, counter: 1.6, crate: 1.8, item: 1.6 } as Record<string, number>, faceCos: 0.34 }, // metres x max(1, sizeScale(h)); candidates must be within this cone of the facing

  // ------------------------------------------------------------------------------- Build 7: wounds, bleeding, bandage
  wounds: {
    minor: { fracPerSec: 0.008, maxTotalFrac: 0.20, floorFrac: 0.10, clotSeconds: 40 },   // never drains below 10 % health: a minor wound cannot kill
    major: { fracPerSec: 0.018, maxTotalFrac: 0.60, lethal: true, creditSeconds: 30 },    // a bleed-out within creditSeconds is credited to whoever inflicted the wound
    maxStacks: 3, drainHz: 2,
    triggers: { hitMinorFrac: 0.30, hitMajorFrac: 0.55, blade: 1, knife: 2, slamKo: 1 },  // single hit of this share of max health; fixed severities; vehicle and can thresholds live in strike / can
    bandage: { seconds: 3.0, moveSpeedMult: 0.5, healFrac: 0, restartLockout: 0.5, consumeOnComplete: true,
               interrupt: ['sprint', 'fire', 'roll', 'knock', 'seat', 'weapon'], interruptHitFrac: 0.05 }, // seconds is EXACTLY 90 ticks; a hit of at least interruptHitFrac of max health also interrupts
    healthPackStopsBleeding: false, clearOnDeath: true,
  },

  // --------------------------------------------------------------------------------------- Build 8 / foundation: scenes
  scenes: { warpMaxSeconds: 180, minPlayers: 1 },           // `dbg time` cap; scenes may start with one player (the main mode still needs two)
  bench: { physTicks: 1800, tickBudgetMs: 4 },
};

export const PLAYER_COLORS = [
  { name: 'RED', hex: 0xff4d5e }, { name: 'BLUE', hex: 0x3d9bff }, { name: 'GREEN', hex: 0x4fe07a }, { name: 'PURPLE', hex: 0xc56bff },
  { name: 'ORANGE', hex: 0xff9a3d }, { name: 'PINK', hex: 0xff7ac8 }, { name: 'TEAL', hex: 0x35e0d0 }, { name: 'LIME', hex: 0xd6f24a },
];

// ---- derived helpers (pure functions of the config) ----
export const heightForKills = (kills: number) => CONFIG.growth.startHeight * Math.pow(CONFIG.growth.factorPerKill, kills);
export const maxHealthForKills = (kills: number) => CONFIG.growth.baseHealth * Math.pow(CONFIG.growth.healthFactorPerKill, kills);
export const playerRadius = (h: number) => h * CONFIG.player.radiusPerHeight;
export const playerSpeed = (h: number) =>
  Math.min(CONFIG.player.maxSpeed, CONFIG.player.runSpeed * Math.pow(h / CONFIG.player.refHeight, CONFIG.player.speedExponent));
/** Weapons, ranges and blasts scale with the wielder once they are bigger than a human. */
export const sizeScale = (h: number) => Math.max(1, h / CONFIG.player.refHeight);
export const winHeight = (tallest: number) => tallest * CONFIG.growth.winTallestMultiple;
export const killsToWin = (tallest: number) =>
  Math.ceil(Math.log(winHeight(tallest) / CONFIG.growth.startHeight) / Math.log(CONFIG.growth.factorPerKill) - 1e-9);
export function audibleRadiusForSpeed(speed: number): number {
  const c = CONFIG.vehicle.audibility; const s = Math.abs(speed);
  for (let i = 1; i < c.length; i++) {
    if (s <= c[i][0]) { const t = (s - c[i - 1][0]) / (c[i][0] - c[i - 1][0]); return c[i - 1][1] + t * (c[i][1] - c[i - 1][1]); }
  }
  return c[c.length - 1][1];
}
export const isFirearm = (w: WeaponId) => WEAPONS[w].flashlight;

// ---- v2 helpers (size and time scaling shared by every build; tested at h = 0.1524, 2.4, 39 and 392 m) ----
/** Seconds -> whole 30 Hz ticks. Every timer of the v2 systems is an integer tick count: 1.25 s = 38, 0.4 s = 12, 3.0 s = 90. */
export const secToTicks = (s: number) => Math.round(s * CONFIG.tickRate);
/** Body mass of a character, kg: cube law through 70 kg at 1.7 m (0.05 kg at 0.1524 m, about 858 t at 392 m). Used by strikes and item hits. */
export const charMass = (h: number) => { const r = h / CONFIG.player.refHeight; return CONFIG.scale.massRef * r * r * r; };
/** Tops of obstacles between stepHeight(h) and kneeHeight(h) trip a fast character; lower ones are stepped over, higher ones are walls (m). */
export const kneeHeight = (h: number) => h * CONFIG.move.trip.kneeFrac;
export const stepHeight = (h: number) => h * CONFIG.move.trip.stepFrac;
/** Sprint speed, m/s, before status effects. */
export const sprintSpeed = (h: number) => Math.min(CONFIG.player.maxSpeed, playerSpeed(h) * CONFIG.move.sprintMult);
/** Range of the always-on under-barrel bulb, m. */
export const bulbRange = (h: number) => Math.max(CONFIG.light.bulb.minRange, h * CONFIG.light.bulb.rangeHeights);
/** Fingerprint of every tunable (unsigned 32-bit). Sent as MatchInit.cfg: a client built from other numbers would mispredict, so it reloads instead. */
export const configHash = (): number => fnv1a(JSON.stringify([CONFIG, WEAPONS]));
