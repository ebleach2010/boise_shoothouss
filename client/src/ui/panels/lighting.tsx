/**
 * Build 1: how lit I am and whether I am exposed, in the HUD's `top` region (top right, above the kill feed).
 *   meter     15 bars from MeSnap.il, the number other players' visibility is judged by, and plain words: DARK when
 *             only someone at arm's reach can make me out, otherwise roughly how far away I can be seen
 *   EXPOSED   a red chip with the seconds left (MeSnap.xp) and why: a flashlight on me, or my own shot
 * Draws nothing while the server sends no MeSnap.il (a server with the light system off, or one without Build 1).
 */
import { CONFIG } from '@dr/shared';
import { addPanel, type HudSlices } from '../../game/system';
import type { ExposureHud } from '../../lighting/exposure';
import { seenFrom } from '../../lighting/exposure/self';
import './lighting.css';

/** How close anyone of ordinary size makes me out whatever the light (exposure.nearHeights x their height), rounded for the words. */
const NEAR_M = Math.round(CONFIG.exposure.nearHeights * CONFIG.player.refHeight);
/** The words under the meter for illumination level `il` (0..15). */
export function litWords(il: number): string {
  const d = seenFrom(il);
  if (d <= NEAR_M) return `DARK · SEEN <~${NEAR_M} M`;
  if (!Number.isFinite(d)) return 'LIT · SEEN FAR';
  return `SEEN ~${Math.max(5, Math.round(d / 5) * 5)} M`;
}
/** The words on the exposed chip. */
export function exposedWords(e: ExposureHud): string {
  return e.cause === 'beam' ? 'FLASHLIGHT ON YOU' : e.cause === 'shot' ? 'YOU FIRED' : '';
}

export function LightPanel({ hud }: { hud: Readonly<HudSlices> }) {
  const e = hud.exposure; if (!e) return null;
  const il = Math.max(0, Math.min(15, Math.round(e.il))), dark = seenFrom(il) <= 0;
  return (
    <div className="lit" data-testid="lit" data-il={il} data-xp={e.xp}>
      {e.xp > 0 && <div className="lit-ex" data-testid="exposed"><b>EXPOSED</b> {e.xp.toFixed(1)}s<small>{exposedWords(e)}</small></div>}
      <div className={'lit-meter' + (dark ? ' dark' : '')} title="How lit you are: what other players see you by">
        <div className="lit-bars">{BARS.map((i) => <i key={i} className={i < il ? 'on' : ''} />)}</div>
        <span>{litWords(il)}</span>
      </div>
    </div>
  );
}
const BARS = Array.from({ length: 15 }, (_, i) => i);
if (CONFIG.features.lighting) addPanel({ id: 'lighting', slot: 'top', reads: ['exposure'], view: LightPanel });   // switch off: no panel registered
