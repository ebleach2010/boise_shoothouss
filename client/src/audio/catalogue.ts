/**
 * The sound catalogue: every sound the game can make, with the numbers gameplay cares about.
 * `radius` is the audible range in metres for a 1.7 m emitter in the open: past it the sound is silent, at half of it
 * clearly there. Audible range is a rule of this game (people sneak and listen), so read these as balance numbers:
 * they sit next to CONFIG.sound and WEAPONS[].loudness in shared/src/config.ts and reuse those where a number exists.
 */
import { CONFIG, WEAPONS } from '@dr/shared';

export type Category = 'sfx' | 'vehicles' | 'ambience' | 'ui';
export interface SoundDef {
  radius: number;        // metres; 0 = not positional (interface and own-body sounds)
  category: Category;    // which volume slider it obeys
  priority: number;      // 0..9: when all voices are busy a new sound may only cut off one of equal or lower priority
  durationS: number;     // audible length at human scale, to 40 dB under its loudest moment (checked by tools/audio/render.mjs)
  gain?: number;         // voice level before distance, default 1
  falloff?: number;      // gain = (1 - d / radius) ^ falloff, default 2. Lower carries further toward the edge of the radius
  grow?: number;         // default radius is multiplied by max(1, scale) ^ grow: bigger bodies are heard further
  fixed?: boolean;       // length is a gameplay timer, so the emitter's size must not stretch it
}
const S = (radius: number, category: Category, priority: number, durationS: number, x: Partial<SoundDef> = {}): SoundDef => ({ radius, category, priority, durationS, ...x });
const snd = CONFIG.sound, W = WEAPONS;

const defs = {
  // ---- weapons (radius = WEAPONS[].loudness)
  shotPistol: S(W.pistol.loudness, 'sfx', 8, 0.094, { gain: 0.9, grow: 0.5 }),
  shotSmg: S(W.smg.loudness, 'sfx', 8, 0.067, { gain: 0.9, grow: 0.5 }),
  shotRifle: S(W.rifle.loudness, 'sfx', 8, 0.18, { gain: 0.9, grow: 0.5 }),
  shotSniper: S(W.sniper.loudness, 'sfx', 8, 0.39, { gain: 0.9, grow: 0.5 }),
  shotRocket: S(W.rocket.loudness, 'sfx', 8, 0.46, { gain: 0.9, grow: 0.5 }),
  explosion: S(snd.explosionRadius, 'sfx', 9, 1.04, { gain: 1.2 }),
  destruction: S(snd.destructionRadius, 'sfx', 9, 1.88, { gain: 1.2 }),
  impact: S(30, 'sfx', 2, 0.1, { gain: 0.35, grow: 1 }),
  blade: S(snd.bladeRadius, 'sfx', 5, 0.16, { gain: 0.6, grow: 1 }),
  bladeHit: S(snd.bladeRadius, 'sfx', 6, 0.16, { gain: 0.6, grow: 1 }),
  reload: S(snd.reloadRadius, 'sfx', 4, 0.28, { gain: 0.5 }),
  knifeThrow: S(7, 'sfx', 5, 0.31, { grow: 1 }),
  knifeStickBody: S(9, 'sfx', 7, 0.047, { grow: 1 }),
  knifeStickWall: S(18, 'sfx', 6, 0.45, { gain: 0.9, grow: 1 }),
  weaponDrop: S(15, 'sfx', 6, 0.21, { grow: 0.5 }),
  weaponClatter: S(30, 'sfx', 5, 0.49, { gain: 0.35, grow: 0.5 }),
  weaponClatterHeavy: S(38, 'sfx', 5, 0.76, { gain: 0.41, grow: 0.5 }),
  weaponPickup: S(6, 'sfx', 4, 0.27, { grow: 0.5 }),

  // ---- bodies
  footstep: S(snd.footstepRadius, 'sfx', 3, 0.052, { gain: 0.7, falloff: 1.5, grow: 1 }),
  footstepGravel: S(snd.footstepRadius, 'sfx', 3, 0.076, { gain: 0.7, falloff: 1.5, grow: 1 }),
  bodyThud: S(20, 'sfx', 6, 0.12, { grow: 0.5 }),
  bodySlam: S(28, 'sfx', 6, 0.22, { grow: 0.5 }),
  bodyCarHit: S(60, 'sfx', 7, 0.18, { gain: 0.7, grow: 0.5 }),
  tripScuff: S(10, 'sfx', 4, 0.45, { grow: 1 }),
  dodgeRoll: S(9, 'sfx', 4, 0.43, { grow: 1 }),
  clothRustle: S(5, 'sfx', 2, 0.61, { grow: 1 }),
  // the smoker's penalty (CONFIG.smoke.coughRadius, 750 m): heard across most of downtown. Straight-line falloff, so it is still plainly there at 700 m and gone at 750
  cough: S(CONFIG.smoke.coughRadius, 'sfx', 8, 0.18, { falloff: 1 }),
  coughFit: S(CONFIG.smoke.coughRadius, 'sfx', 8, 1.43, { falloff: 1 }),
  bandage: S(7, 'sfx', 5, 2.89, { fixed: true }),
  bloodDrip: S(2.5, 'sfx', 1, 0.062),

  // ---- food, drink, smoking
  canOpen: S(14, 'sfx', 4, 0.45),
  gulp: S(6, 'sfx', 3, 0.21, { grow: 0.5 }),
  burp: S(22, 'sfx', 4, 0.39, { grow: 0.5 }),
  canThrow: S(8, 'sfx', 3, 0.26, { grow: 0.5 }),
  canHit: S(25, 'sfx', 5, 0.15, { gain: 0.43 }),
  canClatter: S(40, 'sfx', 4, 1.03, { gain: 0.52 }),
  lighterFlick: S(8, 'sfx', 3, 0.22),
  cigDrag: S(3, 'sfx', 2, 0.99),
  cigExhale: S(4, 'sfx', 2, 0.92),

  // ---- shops, loot, deployables
  cashPickup: S(5, 'sfx', 4, 0.38),
  purchaseOk: S(12, 'sfx', 5, 0.86),
  purchaseDenied: S(8, 'sfx', 5, 0.22),
  shopBell: S(30, 'sfx', 4, 1.4),
  crateLatch: S(10, 'sfx', 4, 0.2),
  crateOpen: S(16, 'sfx', 4, 0.83),
  growthShot: S(12, 'sfx', 6, 0.67),
  growthWearOff: S(18, 'sfx', 6, 0.86),
  overshieldGain: S(8, 'sfx', 5, 0.69),
  overshieldBreak: S(25, 'sfx', 7, 0.42),
  deploy: S(45, 'sfx', 6, 1.3, { gain: 0.68 }),
  deployDenied: S(0, 'ui', 6, 0.2, { gain: 0.62 }),
  sprintBoostStart: S(6, 'sfx', 5, 0.4),
  sprintBoostEnd: S(4, 'sfx', 4, 0.35),

  // ---- vehicles (one-shots; the engines are continuous voices, see LOOPS)
  door: S(25, 'sfx', 4, 0.071, { gain: 0.7 }),
  ignitionOn: S(40, 'sfx', 5, 0.62, { gain: 0.6 }),
  ignitionOff: S(40, 'sfx', 5, 0.7, { gain: 0.6 }),
  suspThump: S(20, 'vehicles', 3, 0.16),
  crashCrunch: S(150, 'vehicles', 8, 0.62, { gain: 0.79 }),
  handbrake: S(12, 'vehicles', 3, 0.27),
  horn: S(220, 'vehicles', 5, 0.42, { falloff: 1.5 }),
  heliCrash: S(1200, 'vehicles', 9, 1.7, { gain: 0.82 }),

  // ---- interface and own-body cues (not positional)
  uiClick: S(0, 'ui', 5, 0.018, { gain: 0.5 }),
  uiEmpty: S(0, 'ui', 6, 0.1, { gain: 0.5 }),
  pickup: S(0, 'ui', 6, 0.15, { gain: 0.5 }),
  heal: S(0, 'ui', 6, 0.34, { gain: 0.5 }),
  hitmarker: S(0, 'ui', 9, 0.028, { gain: 0.5 }),
  hurt: S(0, 'ui', 8, 0.084, { gain: 0.5 }),
  grow: S(0, 'ui', 9, 0.87, { gain: 0.5 }),
  death: S(0, 'ui', 9, 0.47, { gain: 0.5 }),
  victory: S(0, 'ui', 9, 1.1, { gain: 0.5 }),
  exposureSting: S(0, 'ui', 9, 0.21, { gain: 0.8 }),
  killcamIn: S(0, 'ui', 9, 0.61, { gain: 0.43 }),
  killcamOut: S(0, 'ui', 9, 0.48),
  heartbeat: S(0, 'ui', 7, 0.34, { gain: 0.6, fixed: true }),
} satisfies Record<string, SoundDef>;

export type SoundName = keyof typeof defs;
export const SOUNDS: Record<SoundName, SoundDef> = defs;
export const SOUND_NAMES = Object.keys(defs) as SoundName[];

/** Continuous voices. Their length is "while it is being updated"; radius is the default when the caller has no better number. */
export interface LoopDef { radius: number; category: Category; note: string }
const loops = {
  carEngine: { radius: CONFIG.vehicle.idleAudibleRadius, category: 'vehicles', note: 'radius comes from the speed curve in CONFIG.vehicle.audibility' },
  motoEngine: { radius: CONFIG.vehicle.idleAudibleRadius * 1.5, category: 'vehicles', note: 'same curve as the car, about 1.5x: no cabin, open exhaust' },
  tyreSqueal: { radius: 180, category: 'vehicles', note: 'part of the vehicle voice; lifts the vehicle radius to at least this x slip' },
  tyreRumble: { radius: 35, category: 'vehicles', note: 'part of the vehicle voice; gravel and kerbs' },
  heliRotor: { radius: 1600, category: 'vehicles', note: 'at full spool; scales with spool' },
  heliLowRotor: { radius: 0, category: 'ui', note: 'cockpit warning, own helicopter only' },
  neonBuzz: { radius: 9, category: 'ambience', note: 'emitter' },
  lampHum: { radius: 6, category: 'ambience', note: 'emitter' },
  fridgeHum: { radius: 7, category: 'ambience', note: 'emitter' },
  barMurmur: { radius: 28, category: 'ambience', note: 'emitter; spills out of an open bar door' },
  drunkBed: { radius: 0, category: 'ui', note: 'own state' },
  heartbeatLoop: { radius: 0, category: 'ui', note: 'own state; schedules the heartbeat one-shot at the given rate' },
} satisfies Record<string, LoopDef>;
export type LoopName = keyof typeof loops;
export const LOOPS: Record<LoopName, LoopDef> = loops;
export const LOOP_NAMES = Object.keys(loops) as LoopName[];
