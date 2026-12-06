/** Things that happen to you in a fight: the kill replay frame (victim's view) and the disarm notice. */
import { Icon, Key, clamp01, clock, cx, hk, int, type IconName } from './kit';

export interface ReplayProps {
  killer: string;
  killerColor?: string;   // CSS colour of the killer's swatch
  weapon: string;         // "THROWING KNIFE"
  weaponIcon?: IconName;
  progress: number;       // 0..1 of the replay played
  left: number;           // seconds of replay left
}
/**
 * Kill replay overlay for the player who died. Two soft bars frame the picture, the caption names the killer and the
 * weapon, the bar shows how much is left. There is no skip control on purpose, and it says so. The killer's name has a
 * line to itself (a 14-character name is ordinary); if anything has to give, the weapon label shortens first.
 */
export const KillReplay = hk<ReplayProps>('KillReplay', ({ killer, killerColor = '#ff4d5e', weapon, weaponIcon = 'knife', progress, left }) => (
  <>
    <div className="hk-replay-bars" aria-hidden="true"><i /><i /></div>
    <div className="hk hk-replay" role="status" aria-label={`Kill replay. ${killer} killed you with ${weapon}. ${Math.ceil(left)} seconds left. It cannot be skipped.`}>
      <div className="hk-replay-tag"><Icon name="replay" /><span>KILL REPLAY</span><span className="hk-replay-w"><Icon name={weaponIcon} /><span>{weapon}</span></span></div>
      <div className="hk-replay-who"><i className="hk-swatch" style={{ background: killerColor }} /><b>{killer}</b><span>KILLED YOU</span></div>
      <div className="hk-replay-track"><i className="hk-replay-fill" style={{ transform: `scaleX(${clamp01(progress)})` }} /></div>
      <div className="hk-replay-foot"><span className="hk-replay-lock"><Icon name="lock" />NO SKIP</span><span>{clock(left)} LEFT · THEN YOU RESPAWN</span></div>
    </div>
  </>
), { progress: 0.004, left: 0.1 });

const side = (b: number) => { const d = Math.abs(b) * (180 / Math.PI); return d < 30 ? 'AHEAD' : d > 150 ? 'BEHIND YOU' : b > 0 ? (d > 110 ? 'BEHIND, RIGHT' : 'TO YOUR RIGHT') : d > 110 ? 'BEHIND, LEFT' : 'TO YOUR LEFT'; };
export interface DisarmProps {
  weapon: string;         // what flew out of your hands
  bearing: number;        // radians from where you are looking, + = to the right; the arrow turns to it
  distance: number;       // metres
  grabKey?: string;
  fumble?: number;        // seconds you cannot fire (pistol and blade are never lost, they are fumbled); > 0 switches the wording
  seq?: number;           // bump per disarm so the notice plays again
  touch?: boolean;
}
/**
 * "WEAPON KNOCKED LOOSE" with an arrow and words pointing at where it landed. On touch it is one 21 px line (DISARMED, the
 * arrow, distance and side): that is all the room between the crosshair and a third stacked prompt on a 390 px phone.
 */
export const DisarmNotice = hk<DisarmProps>('DisarmNotice', ({ weapon, bearing, distance, grabKey = 'E', fumble = 0, seq = 0, touch = false }) => (
  <div key={seq} className={cx('hk hk-disarm', fumble > 0 && 'is-fumble')} role="alert" aria-label={fumble > 0 ? `Fumbled the ${weapon}. Cannot fire for ${fumble.toFixed(1)} seconds.` : `${weapon} knocked loose. ${int(distance)} metres, ${side(bearing).toLowerCase()}.`}>
    <div className="hk-disarm-t"><Icon name="warn" />{fumble > 0 ? (touch ? 'FUMBLED' : `FUMBLED THE ${weapon}`) : touch ? 'DISARMED' : 'WEAPON KNOCKED LOOSE'}</div>
    {fumble > 0 ? <div className="hk-disarm-m">CAN'T FIRE FOR <b>{clock(fumble)}</b></div> : (
      <div className="hk-disarm-m">
        <i className="hk-disarm-arrow" style={{ transform: `rotate(${(bearing * 180 / Math.PI).toFixed(0)}deg)` }}><Icon name="arrow" /></i>
        {!touch && <><b>{weapon}</b> · </>}{int(distance)} M · {side(bearing)}{!touch && <> · <Key k={grabKey} /> GRAB IT</>}
      </div>
    )}
  </div>
), { bearing: 0.035, distance: 0.5, fumble: 0.1 });
