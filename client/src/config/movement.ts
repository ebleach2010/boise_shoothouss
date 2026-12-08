/**
 * Client-only numbers of the movement system (Build 2): how the v2 movement states LOOK and FEEL. Nothing here is read
 * by the simulation: the rules (timers, speeds, stamina) are CONFIG.move in shared/src/config.ts.
 *
 * There is no per-preset table: the system draws nothing of its own on the GPU (it picks one animation per figure and
 * shakes the camera), so low, medium and high cost the same.
 */
import { MODE } from '@dr/shared';

export const MOVE_VIEW = {
  /** What the HUD says while I am helpless. Short and plain. getup, roll and dive say nothing. */
  label: { [MODE.down]: 'KNOCKED DOWN', [MODE.stun]: 'STUNNED', [MODE.ko]: 'OUT' } as Readonly<Record<number, string>>,
  shake: {
    /** amplitude of a strength-1 shake as a share of MY height: the same jolt on screen at 0.1524 m and at 392 m */
    frac: 0.06,
    /** it dies away by e every 1 / decay seconds */
    decay: 6,
    /** strength per KNOCK_CAUSES entry (missing = 0.8). A trip is your own doing and jolts less than a car */
    byCause: { vehicle: 1, trip: 0.45, slam: 0.8, item: 0.6, blast: 1, crash: 1, stomp: 1, debug: 0.8 } as Readonly<Record<string, number>>,
    /** a slam that knocks out (PSnap.m = ko) instead of stunning */
    ko: 1,
  },
  /** Sprint lean, an upper-body action laid over the run: radians (+ pitch = back), body heights. */
  lean: { torso: -0.32, head: 0.22, crouch: 0.06, dip: 0.012, blendIn: 0.18, blendOut: 0.22 },
  /** A `kd` event is kept this long waiting for the figure to show the knockdown at its render time, s. */
  hintSeconds: 1.5,
  /** A `kd` that arrives this long after the figure went down still picks its fall, s (the event and the snapshot race). */
  lateKdSeconds: 0.25,
} as const;
