/**
 * Which animation a figure plays for its v2 movement state (Build 2, client). Pure: no three.js, no Game, so a test can
 * drive it with plain numbers. The movement system (game/systems/movement.ts) feeds it the mode and the ticks left in it
 * (PSnap.m / mt for others, at their render time; the predicted MoveV2 for me) plus the `kd` events, and gets back the
 * action to play, its progress and the heading the body keeps while the mode lasts.
 *
 *   roll    roll_f / roll_r / roll_b / roll_l by the roll's heading relative to where the figure faced (dirQ when known)
 *   dive    'dive', the body turned along the dive
 *   down    the fall the cause asks for: trip -> 'trip' (onto its face), pushed along its facing -> 'knock_front' (face
 *           down), against it -> 'knock_back' (face up); then it lies on the clip's last frame until the mode ends
 *   getup   getup_front / getup_back, whichever way up it lies
 *   stun    'wallhit' (standing, seeing stars)
 *   ko      'wallhit_ko' off the wall (a KO only ever comes from a dive into one), then 'ko_back' breathing, then getup_back
 *   normal  'sprint_lean' over the run while F.sprint (registered here), else nothing
 *
 * Progress of the timed modes (roll, dive, getup, stun) follows the server's tick count: the clip starts where `mt`
 * says the mode is and runs at one tick per DT, so a figure seen half-way through a roll is drawn half-way through it.
 * Falls (down, ko) play at the clip's own length for the body's size, never longer than the knockdown.
 */
import { CONFIG, DT, KNOCK_CAUSES, MODE } from '@dr/shared';
import { ACTION_INFO, registerAction } from './rig/actions';
import { rollAction } from './rig/fullbody';
import { timeScale } from './rig/animator';
import { MOVE_VIEW } from '../config/movement';

/** The upper-body lean of a sprint: the torso pitches forward, the head comes up to keep looking ahead, the hands stay on the weapon. */
export const LEAN = 'sprint_lean';
{
  const L = MOVE_VIEW.lean;
  registerAction(LEAN, (_t, o) => { o.torso[0] = L.torso; o.head[0] = L.head; o.crouch = L.crouch; o.root[1] = -L.dip; o.root[2] = -L.dip; },
    { seconds: 1, after: 'loop', blendIn: L.blendIn, blendOut: L.blendOut });
}
/** Every action this file can ask for: the system lets go of exactly these and never of another system's. */
export const MOVE_ACTIONS: ReadonlySet<string> = new Set([LEAN, 'roll_f', 'roll_r', 'roll_b', 'roll_l', 'dive', 'trip', 'knock_front', 'knock_back', 'wallhit', 'wallhit_ko', 'ko_back', 'getup_front', 'getup_back']);

/** What the figure is doing, as far as the animation needs it. */
export interface FigureIn {
  mode: number;   // MODE
  mt: number;     // ticks left in it (may be fractional: a remote figure's count at its render time)
  sprint: boolean;
  yaw: number;    // where it faces (look direction), rad
  vx: number; vz: number; // how it travels, m/s
  dirQ: number | null;    // the exact roll / dive heading (MoveV2.dirQ) when known: my own figure
  h: number;      // height, m
}
export interface FigureOut { action: string | null; t: number; yaw: number; hold: boolean }

const M = CONFIG.move;
/** How many ticks a timed mode lasts in all (the server's timers). 0 = not a timed mode. */
export function modeTicks(mode: number): number {
  return mode === MODE.roll ? M.roll.ticks : mode === MODE.dive ? M.dive.airTicks + M.dive.slideTicks : mode === MODE.getup ? M.getupTicks : mode === MODE.stun ? M.dive.stunTicks : 0;
}
const wrapPi = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const C_TRIP = KNOCK_CAUSES.indexOf('trip');

export class FigureAnim {
  mode: number = MODE.normal;
  /** the clip of the current mode (the fall while down / ko) */
  clip: string | null = null;
  /** face down ('front') or face up ('back'): decides the get-up */
  face: 'front' | 'back' = 'front';
  private el = 0; private t0 = 0; private lastMt = 0; private yaw = 0; private fall = 1; private hinted = false;
  private hint: { c: number; vx: number; vz: number; age: number } | null = null;

  /** A `kd` event for this figure: what knocked it down and which way (launch velocity, m/s). */
  knock(c: number, vx: number, vz: number) { this.hint = { c, vx: Number.isFinite(vx) ? vx : 0, vz: Number.isFinite(vz) ? vz : 0, age: 0 }; }
  /** Respawned, left, or back from a vehicle: stands, nothing pending. */
  reset() { this.mode = MODE.normal; this.clip = null; this.face = 'front'; this.el = 0; this.hint = null; this.hinted = false; this.lastMt = 0; }

  update(dt: number, f: FigureIn, out: FigureOut): FigureOut {
    if (!(dt >= 0 && dt < 1)) dt = 0;
    if (this.hint) { this.hint.age += dt; if (this.hint.age > MOVE_VIEW.hintSeconds) this.hint = null; }
    const mode = f.mode | 0, mt = f.mt > 0 ? f.mt : 0;
    // a new mode, or the same timed mode started again (its count went up: a second roll seen without the gap between)
    if (mode !== this.mode || (mode !== MODE.normal && mode !== MODE.down && mode !== MODE.ko && mt > this.lastMt + 1.5)) this.enter(mode, mt, f);
    else this.el += dt;
    this.lastMt = mt;
    if (mode === MODE.down && this.hint && !this.hinted && this.el <= MOVE_VIEW.lateKdSeconds) this.pickDown(f, -1); // the event came just after the snapshot

    out.yaw = this.yaw; out.hold = mode !== MODE.normal; out.action = this.clip; out.t = 0;
    switch (mode) {
      case MODE.normal: out.action = f.sprint ? LEAN : null; out.t = 0; out.yaw = f.yaw; break;
      case MODE.roll: case MODE.dive: case MODE.getup: case MODE.stun: out.t = clamp01(this.t0 + this.el / (modeTicks(mode) * DT)); break;
      case MODE.down: out.t = clamp01(this.el / this.fall); break;
      case MODE.ko:
        if (this.el < this.fall) out.t = clamp01(this.el / this.fall);
        else { out.action = 'ko_back'; const len = ACTION_INFO.ko_back?.seconds ?? 3; out.t = ((this.el - this.fall) / len) % 1; }
        break;
      default: out.action = null; out.hold = false; out.yaw = f.yaw; // a mode this build does not know: stand
    }
    return out;
  }

  private heading(f: FigureIn): number {
    if (f.dirQ !== null && Number.isFinite(f.dirQ)) return f.dirQ / 1024;
    return f.vx * f.vx + f.vz * f.vz > 1e-8 ? Math.atan2(-f.vx, -f.vz) : f.yaw;
  }
  private enter(mode: number, mt: number, f: FigureIn) {
    const prev = this.mode, lockedBefore = prev !== MODE.normal; this.mode = mode; this.el = 0; this.hinted = false;
    const N = modeTicks(mode); this.t0 = N > 0 ? clamp01(1 - mt / N) : 0;
    switch (mode) {
      case MODE.normal: this.clip = null; this.face = 'front'; break;
      case MODE.roll: { this.yaw = f.yaw; this.clip = rollAction(wrapPi(f.yaw - this.heading(f))); break; }
      case MODE.dive: this.yaw = this.heading(f); this.clip = 'dive'; this.face = 'front'; break;
      case MODE.down: if (!lockedBefore) this.yaw = f.yaw; this.pickDown(f, prev); break;
      case MODE.getup:
        if (!lockedBefore) this.yaw = f.yaw;
        if (prev !== MODE.down && prev !== MODE.ko && prev !== MODE.dive) this.face = 'front'; // first sight of it getting up: either will do
        this.clip = this.face === 'back' ? 'getup_back' : 'getup_front'; break;
      case MODE.stun: if (!lockedBefore) this.yaw = f.yaw; this.clip = 'wallhit'; this.hint = null; break;
      case MODE.ko:
        // a KO has one source, a dive into a wall (stepPlayer2's slam), so it always falls off the wall, also when the
        // dive itself was never seen: a short dive into a near wall fits between two frames, or two snapshots. The
        // clock starts where the KO is (koTicks - mt): a figure first seen late in it is already lying there
        if (!lockedBefore) this.yaw = f.yaw; this.face = 'back'; this.hint = null; this.clip = 'wallhit_ko';
        this.fall = this.fallSeconds(this.clip, f.h, M.dive.koTicks); this.el = Math.max(0, M.dive.koTicks - mt) * DT; break;
      default: this.clip = null;
    }
  }
  /** Which fall a knockdown plays: from the `kd` cause and direction when there is one, else by what the figure was doing. */
  private pickDown(f: FigureIn, prev: number) {
    const k = this.hint;
    if (k) {
      if (k.c === C_TRIP) { this.clip = 'trip'; this.face = 'front'; }
      else { const along = k.vx * -Math.sin(this.yaw) + k.vz * -Math.cos(this.yaw); this.clip = along >= 0 ? 'knock_front' : 'knock_back'; this.face = along >= 0 ? 'front' : 'back'; }
      this.hint = null; this.hinted = true;
    } else if (prev !== -1) { // no event (yet): a roll or a dive that ends on the floor tripped; anything else was thrown
      if (prev === MODE.roll || prev === MODE.dive) { this.clip = 'trip'; this.face = 'front'; }
      else { this.clip = 'knock_back'; this.face = 'back'; }
    }
    this.fall = this.fallSeconds(this.clip!, f.h, f.mt + this.el / DT);
  }
  /** The fall's length: the clip's own, stretched for size as Character.play would, but over before the knockdown is. */
  private fallSeconds(clip: string, h: number, ticksLeft: number): number {
    const info = ACTION_INFO[clip]; const own = info ? info.seconds * (info.scaled ? timeScale(h) : 1) : 0.7;
    return Math.max(0.05, Math.min(own, Math.max(0.2, ticksLeft * DT * 0.8)));
  }
}
