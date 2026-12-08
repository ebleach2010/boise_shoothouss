/**
 * My own light state as the server reports it: MeSnap.il (0..15, how lit I am: what other players' visibility checks
 * use) and MeSnap.xp (ticks I stay exposed). Nothing here is computed on the client: a server that sends no `il`
 * (its light system off) leaves `known` false and the HUD shows nothing.
 *
 * The exposure timer counts down on the local clock between snapshots, from the last value the server sent and the
 * time it arrived. The cause is inferred from the length only: an exposure longer than a muzzle flash's
 * (exposureTicks('muzzle')) can only come from somebody's flashlight beam. Once seen, that cause is kept until the
 * exposure ends. The sting plays when a BEAM exposure starts (not for my own shots: I know I fired, and a sting on
 * every trigger pull would bury the one that matters).
 */
import { CONFIG, exposureTicks, seeThreshold } from '@dr/shared';

export type ExposureCause = 'beam' | 'shot' | null;

const MUZZLE_TICKS = exposureTicks('muzzle');

export class SelfLight {
  /** True once the server has sent MeSnap.il at least once this match. */
  known = false;
  /** Last MeSnap.il, 0..15. */
  il = 0;
  /** Seconds of exposure left at `at` (local ms of the snapshot that said so). */
  private left = 0; private at = 0;
  cause: ExposureCause = null;
  /** Count of beam exposures started (each one plays the sting once). */
  stings = 0;

  /** One snapshot's private block. `now` is the local clock (performance.now()). Returns true when a beam exposure just started (play the sting). */
  apply(il: unknown, xp: unknown, now: number): boolean {
    if (typeof il !== 'number' || !Number.isFinite(il)) return false;   // the server's light system is off: nothing to show, and the timer is not guessed
    this.known = true; this.il = Math.max(0, Math.min(15, Math.round(il)));
    const ticks = typeof xp === 'number' && Number.isFinite(xp) && xp > 0 ? xp : 0;
    const was = this.cause;
    this.left = ticks / CONFIG.tickRate; this.at = now;
    if (ticks <= 0) { this.cause = null; return false; }
    if (ticks > MUZZLE_TICKS) this.cause = 'beam'; else if (!this.cause) this.cause = 'shot';
    if (this.cause === 'beam' && was !== 'beam') { this.stings++; return true; }
    return false;
  }

  /** Seconds of exposure left at local time `now` (0 = not exposed). */
  remaining(now: number): number {
    if (!this.known || this.left <= 0) return 0;
    const r = this.left - (now - this.at) / 1000; return r > 0 ? r : 0;
  }

  reset(): void { this.known = false; this.il = 0; this.left = 0; this.at = 0; this.cause = null; this.stings = 0; }
}

/**
 * Roughly how far away an ordinary-sized observer makes me out with illumination level `il` (0..15), by
 * shared seeThreshold: metres, 0 when only someone within arm's reach (exposure.nearHeights of their height) does,
 * Infinity at or above the far threshold. For the HUD words only; the server decides.
 */
export function seenFrom(il: number): number {
  const v = Math.max(0, Math.min(15, il)) / 15, E = CONFIG.exposure;
  if (v < seeThreshold(0)) return 0;
  if (v >= E.seeFar) return Infinity;
  return ((v - E.seeThreshold) / (E.seeFar - E.seeThreshold)) * E.farDist;
}
