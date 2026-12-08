/**
 * How each weapon is held, as plain numbers (no three.js here, so the animator and the node tests can read it).
 *
 * Weapon space: the barrel runs down -Z, +Y is up, the origin is where the trigger hand's handle meets the body of
 * the weapon. Sizes are in character heights like everything else in the rig: the guns are chunky toys sized to the
 * clay figure's short arms, not scaled-down real firearms.
 */
import type { WeaponId } from '@dr/shared';

type V3 = readonly [number, number, number];
export interface WeaponRig {
  id: WeaponId;
  /** centre of the trigger hand's palm */
  grip: V3;
  /** centre of the off hand's palm when it supports the weapon; null = one-handed */
  support: V3 | null;
  /** barrel tip (blade tip, front of the grenade): where tracers, flashes and beams start */
  muzzle: V3;
  /** where the small always-on under-barrel bulb sits */
  light: V3;
  /**
   * Where the weapon's balance point sits relative to the aim pivot (a point just in front of the trigger-side collar
   * bone), in the aim frame. The balance point is half way between the two hands (the grip origin for a one-handed
   * weapon): the weapon pitches about it, so aiming up drops the trigger hand and lifts the off hand instead of
   * swinging the whole thing out of the short arms' reach.
   */
  hold: V3;
  /** how far the chest turns away from the target so the off hand can reach (radians, + = left shoulder forward) */
  blade: number;
  /** how far each collar bone rolls forward for the hold (radians) */
  reachL: number; reachR: number;
  /** barrel pitch = aim pitch * follow + rest. Guns follow the aim exactly; a knife or a grenade is carried, not aimed. */
  follow: number; rest: number;
  /** barrel turned in towards the body centre line (radians); only carried weapons use it */
  turnIn: number;
  /** where the trigger-side elbow points (model space), before aim pitch */
  elbowR: V3; elbowL: V3;
  /**
   * Boxes round the drawn weapon, one per stretch of its length, six numbers each (x0, x1, y0, y1, z0, z1): what the animator keeps
   * off the floor. Measured from the meshes in weapons.ts; a test holds every vertex inside them and the boxes tight.
   */
  hull: readonly number[];
}

export const WEAPON_RIGS: Record<WeaponId, WeaponRig> = {
  pistol: { id: 'pistol', grip: [0, -0.042, 0.004], support: [-0.022, -0.05, -0.012], muzzle: [0, 0.028, -0.175], light: [0, -0.008, -0.13],
    hold: [-0.03, -0.055, -0.2], blade: 0.22, reachL: 0.4, reachR: 0.15, follow: 1, rest: 0, turnIn: 0, elbowR: [0.6, -0.8, 0.1], elbowL: [-0.6, -0.8, 0.1],
    hull: [-0.023, 0.023, -0.04, 0.053, -0.176, -0.068, -0.024, 0.024, -0.089, 0.058, -0.07, 0.038] },
  smg: { id: 'smg', grip: [0, -0.045, 0.006], support: [0, -0.045, -0.15], muzzle: [0, 0.03, -0.3], light: [0, -0.012, -0.215],
    hold: [0.01, -0.082, -0.19], blade: 0.38, reachL: 0.4, reachR: -0.05, follow: 1, rest: 0, turnIn: 0, elbowR: [0.7, -0.7, 0.3], elbowL: [-0.5, -0.85, 0.1],
    hull: [-0.026, 0.026, -0.026, 0.062, -0.301, -0.168, -0.026, 0.026, -0.102, 0.076, -0.17, -0.037, -0.028, 0.028, -0.09, 0.064, -0.039, 0.094] },
  rifle: { id: 'rifle', grip: [0, -0.045, 0.008], support: [0, -0.012, -0.17], muzzle: [0, 0.03, -0.46], light: [0, -0.014, -0.3],
    hold: [0.01, -0.066, -0.19], blade: 0.45, reachL: 0.45, reachR: -0.1, follow: 1, rest: 0, turnIn: 0, elbowR: [0.7, -0.7, 0.3], elbowL: [-0.4, -0.9, 0.1],
    hull: [-0.018, 0.018, -0.028, 0.048, -0.461, -0.294, -0.025, 0.025, -0.028, 0.084, -0.296, -0.129, -0.026, 0.026, -0.11, 0.078, -0.131, 0.036, -0.022, 0.022, -0.084, 0.058, 0.034, 0.201] },
  sniper: { id: 'sniper', grip: [0, -0.045, 0.008], support: [0, -0.012, -0.175], muzzle: [0, 0.03, -0.7], light: [0, -0.014, -0.31],
    hold: [0.01, -0.06, -0.185], blade: 0.5, reachL: 0.45, reachR: -0.1, follow: 1, rest: 0, turnIn: 0, elbowR: [0.75, -0.6, 0.3], elbowL: [-0.4, -0.9, 0.1],
    hull: [-0.016, 0.016, 0.016, 0.048, -0.701, -0.514, -0.022, 0.022, -0.001, 0.044, -0.516, -0.329, -0.031, 0.031, -0.028, 0.125, -0.331, -0.144, -0.027, 0.027, -0.09, 0.121, -0.146, 0.041, -0.021, 0.021, -0.081, 0.063, 0.039, 0.226] },
  // on the shoulder, well out to the side: the tube has to clear a head that is a third of the body
  rocket: { id: 'rocket', grip: [0, -0.04, 0], support: [-0.04, -0.03, -0.13], muzzle: [0, 0.085, -0.47], light: [0, 0.02, -0.36],
    hold: [0.175, 0.03, -0.14], blade: 0.7, reachL: 0.55, reachR: -0.1, follow: 1, rest: 0, turnIn: 0, elbowR: [0.8, -0.6, 0.2], elbowL: [-0.3, -0.95, 0.1],
    hull: [-0.063, 0.063, 0.005, 0.148, -0.471, -0.232, -0.066, 0.053, -0.071, 0.166, -0.234, 0.004, -0.071, 0.071, -0.072, 0.156, 0.002, 0.241] },
  // carried, not aimed: the grenade sits in the fist by the hip, the blade is held low and forward, point up
  grenade: { id: 'grenade', grip: [0, 0, 0], support: null, muzzle: [0, 0.031, -0.11], light: [0, 0, 0],
    hold: [0.11, -0.16, -0.12], blade: 0.1, reachL: 0, reachR: 0.1, follow: 0.35, rest: 0.25, turnIn: 0.2, elbowR: [0.6, -0.5, 0.6], elbowL: [-0.6, -0.5, 0.6],
    hull: [-0.055, 0.055, -0.025, 0.119, -0.111, 0.009] },
  blade: { id: 'blade', grip: [0, 0, 0], support: null, muzzle: [0, 0.025, -0.395], light: [0, 0, 0],
    hold: [0.1, -0.15, -0.15], blade: 0.25, reachL: 0, reachR: 0.2, follow: 0.5, rest: 0.55, turnIn: 0.3, elbowR: [0.6, -0.5, 0.6], elbowL: [-0.6, -0.5, 0.6],
    hull: [-0.006, 0.006, 0, 0.028, -0.396, -0.242, -0.006, 0.006, -0.025, 0.029, -0.244, -0.091, -0.044, 0.044, -0.029, 0.029, -0.093, 0.061] },
};
