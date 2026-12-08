/**
 * Where the kit sits on screen. HudLayer is one full-screen, click-through layer; a Zone is a named place in it.
 * The places are derived from the existing HUD's own rules (client/src/ui/styles.css) and were measured against it at
 * 1280x720, 1024x642, 800x450 and 844x390 touch with the old HUD at its fullest (five feed rows with 14-character names,
 * the "YOU GREW TO" banner, four prompts, the click hint, every touch button), so a component dropped into its zone
 * collides with nothing that is already there:
 *
 *   bl     bottom-left stack: HealthBar (takes the old .hpbar's exact place) with StaminaBar on top of it
 *   fx     effects: WoundStrip + StatusTray. Desktop: above the bl stack, never wider than the gap left of the prompts.
 *          Short or narrow windows and touch: chips in rows without their notes. Touch: under the item row, top-left, in the
 *          59 px above the move stick: the wound line runs on towards the crosshair and the chips get two 18 px rows
 *   br     bottom-right column, above the weapon bar: ItemHotbar, MoneyCounter, PickupToasts (first child sits lowest).
 *          Under 961 px wide the hotbar is three by two and toasts go beside the money, clear of the prompts.
 *          Touch: a row under the minimap (the right thumb's buttons own the bottom-right corner), toasts beside it
 *   ride   VehicleHud / HeliHud in the corner the old drive block used, then (optional) a SeatBadge, which lands to its left.
 *          Touch: the cluster goes bottom-centre, right of the health bar; the badge goes up beside the item row
 *   low    just under the crosshair: DisarmNotice, DeployPrompt, ChannelBar (one at a time). 520 px high or less: just
 *          ABOVE the crosshair (four stacked prompts leave nothing under it). Touch: under it, one 21 px line each
 *   top    under the banner line, never as wide as to reach the kill feed: CrateCard. Touch: right of the crosshair, beside the item row
 *   side   ShopMenu: LEFT of centre, between the height meter and the crosshair, so the counter straight ahead and whoever
 *          serves stay in view and the kill feed, the banner and the prompts stay readable. One column in a 1280x700
 *          window or larger; two columns of tiles in anything smaller and on touch. At 520 px high or less and on touch
 *          there is no room left beside the old prompts: hud.css hides .prompts and .clickhint while the menu is open
 *          (the menu owns E there anyway, so "[E] PICK UP" would be a lie), and the menu covers the crosshair
 *   third  KillReplay caption: lower third. Short windows: under the respawn countdown. Touch: there, left of the thumb buttons
 *   mid    dead centre: GunnerReticle
 *   dev    left of centre, under the minimap and the banner line: Telemetry, FrameGraph. Short windows: the table shows the rows that fit
 *
 * Safe areas: the layer insets itself by env(safe-area-inset-*) and so do its zones. The old HUD does not (its padding
 * does not move absolutely positioned children), so on a notched phone a kit component sits further in than the old
 * element next to it. HealthBar REPLACES .hpbar, so nothing is left behind to line up with; pass safe={false} to get the
 * old positions exactly.
 *
 * Zones and the layer are pass-through wrappers; the memoised leaves inside them are what skip re-rendering.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { cx } from './kit';

/** True while the media query matches. Re-renders its owner only when that flips. */
function useMedia(q: string): boolean {
  const [on, setOn] = useState(() => typeof matchMedia === 'function' && matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q), f = () => setOn(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, [q]);
  return on;
}

export type ZoneAt = 'bl' | 'fx' | 'br' | 'ride' | 'low' | 'top' | 'side' | 'third' | 'mid' | 'dev';
export interface LayerProps {
  touch?: boolean;       // touch layout: 44 px targets, no key hints, zones moved clear of the thumb buttons
  safe?: boolean;        // inset by the safe area (default). Pass false if a parent already does
  children?: ReactNode;
}
/** Mount once inside .hud, before the old elements so they stay on top. */
export const HudLayer = ({ touch = false, safe = true, children }: LayerProps) => {
  // .hk-tight: no room for a one-column counter menu left of the prompts (two columns of tiles instead).
  // .hk-compact: vehicle and helicopter clusters shrink to a strip, effect chips drop their notes. Touch implies both.
  const tight = useMedia('(max-height: 699px), (max-width: 1279px)'), compact = useMedia('(max-height: 520px)');
  return <div className={cx('hk hk-layer', touch && 'hk-touch', (touch || tight) && 'hk-tight', (touch || compact) && 'hk-compact', safe && 'hk-safe')}>{children}</div>;
};

export interface ZoneProps {
  at: ZoneAt;
  /**
   * What already occupies the corner under this zone, so it stacks above it:
   *  bl / fx: 'health' while the old .hpbar is still mounted next to (not replaced by) HealthBar
   *  br:      'weapons' (old weapon bar, the default on foot), 'vehicle' (VehicleHud), 'heli' (HeliHud), 'none'
   */
  over?: 'health' | 'weapons' | 'vehicle' | 'heli' | 'none';
  children?: ReactNode;
}
export const Zone = ({ at, over, children }: ZoneProps) => <div className={cx('hk-zone', 'hk-z-' + at, over && 'over-' + over)}>{children}</div>;
