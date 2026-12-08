/**
 * Client-only numbers of the vehicles and seats systems (Build 3): how rigid-body vehicles LOOK and FEEL. Nothing here
 * is read by the simulation: the rules (masses, grip, crash damage, seat reach) are CONFIG.vehicles / crash / deploy /
 * interact in shared/src/config.ts.
 */
import type { Quality } from './settings';

export const VEH_VIEW = {
  /** Chase camera behind a ground vehicle (metres, radians). The camera follows the vehicle, not the rider: a six-inch rider sees the same car as a 1.4 m one. */
  chase: {
    car: { dist: 6.6, height: 1.75, perMps: 0.06 },     // boom length, pivot height above the model origin, extra length per m/s of speed
    moto: { dist: 4.6, height: 1.35, perMps: 0.05 },
    pitch: -0.16,                                         // resting pitch
    returnAfter: 1.2,                                     // s without mouse motion before the view swings back behind the vehicle
    returnRate: 2.5,                                      // 1/s
    maxPitch: 0.9,                                        // how far the free look may tilt up or down from the resting pitch
    clear: 0.25,                                          // gap kept from a wall the boom runs into
  },
  /** Cockpit camera: eye this far above the seat cushion of the drawn model. */
  cockpit: { eyeAboveSeat: 0.62, near: 0.05 },
  /** Camera shake on an impact while I am inside: strength per m/s of closing speed, the most it reaches, how fast it dies away (1/s), amplitude in metres at strength 1. */
  shake: { perMps: 0.05, max: 1, decay: 5, metres: 0.22, reach: 4.5 },
  /** Sparks per m/s of closing speed of a `vhit` (before the quality share), the most per hit, and their speed (m/s). */
  sparks: { perMps: 2.2, max: 46, speed: 6, life: 0.45 },
  /** Damage dents: a hit adds closing speed / this to the side it landed on (0..1). */
  dentPerMps: 26,
  /** Damage smoke below this share of the vehicle's hit points; puffs per second at zero hit points. A wreck burns. */
  smoke: { below: 0.35, rate: 9, life: 2.2, rise: 1.4 },
  fire: { rate: 26, life: 0.7, rise: 2.4 },
  /** Unfold animation of a deployed vehicle (VehicleView.setDeploy), s. The channel itself is the server's (CONFIG.deploy.seconds). */
  unfoldSeconds: 0.9,
  /** Skid marks: wheel slip (m/s) that leaves a mark, the width of a mark (m), the shortest piece (m). */
  skid: { slip: 2.6, width: 0.2, step: 0.3, handSpeed: 4 },
  /** How long a refusal from the server stays on screen, s. */
  denySeconds: 2.5,
  /** The deploy ghost is re-checked this often while it shows, s (deployPose asks the world; it allocates). */
  ghostEvery: 0.1,
  /** Prediction error larger than this (m) snaps instead of blending out; the blend rate (1/s). */
  snapError: 4, errorRate: 10,
} as const;

/** Per quality preset: whether the wheels of remote vehicles follow the road (one wheelTelemetry per vehicle per frame), particle pool size, skid mark pieces kept. */
export const VEH_QUALITY: Record<Quality, { telemetry: boolean; particles: number; skids: number }> = {
  low: { telemetry: false, particles: 160, skids: 0 },
  medium: { telemetry: true, particles: 400, skids: 240 },
  high: { telemetry: true, particles: 800, skids: 600 },
};

/** Words for a refusal (DENY name -> what the player reads). Short and blunt. */
export const DENY_WORDS: Readonly<Record<string, string>> = {
  far: 'TOO FAR', noLos: 'A WALL IS IN THE WAY', broke: 'NO MONEY', full: 'FULL', busy: 'NOT NOW', closed: 'WRECKED', tooBig: 'YOU ARE TOO BIG',
  blocked: 'NO ROOM HERE', indoors: 'NOT INDOORS', cap: 'TOO MANY VEHICLES', airborne: 'NOT IN THE AIR', cooldown: 'WAIT', nothing: 'NOTHING HERE', occupied: 'SOMEONE IS IN THE WAY',
};
/** What a kind is called on screen. */
export const KIND_WORDS: Readonly<Record<string, string>> = { taxi: 'TAXI', car: 'CAR', moto: 'MOTORCYCLE', heli: 'HELICOPTER' };
