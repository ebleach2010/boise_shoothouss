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
