/**
 * Movement v2 HUD (Build 2), in the `left` region above the health bar: the stamina bar (the HUD kit's StaminaBar:
 * the share one roll takes, EXHAUSTED while sprint is latched off; no roll tag at all while I am down, stunned, out or
 * getting up, when no roll is possible), and while I am helpless a short label in the middle of the screen: KNOCKED
 * DOWN, STUNNED or OUT. Both are absent while CONFIG.features.move2 is off, in a vehicle and when
 * dead, so with the switch off this panel draws nothing and its region takes no room.
 */
import { CONFIG } from '@dr/shared';
import { addPanel, type HudSlices } from '../../game/system';
import { StaminaBar } from '../hud/vitals';
import '../hud/hud.css';
import './movement.css';

function MovementPanel({ hud }: { hud: Readonly<HudSlices> }) {
  const s = hud.stamina, k = hud.knock;
  if (!s && !k) return null;
  return (
    <div className={s?.held ? 'mv is-held' : 'mv'} data-testid="movement">
      {s && <StaminaBar value={s.v} rollCost={CONFIG.move.roll.cost} exhausted={s.out} recoverAt={CONFIG.move.stamina.exhaustedUntil} boost={s.boost} />}
      {k && <div key={k.seq} className="mv-knock" role="alert" data-testid="knock">{k.text}</div>}
    </div>
  );
}
addPanel({ id: 'movement', slot: 'left', reads: ['stamina', 'knock'], view: MovementPanel });
