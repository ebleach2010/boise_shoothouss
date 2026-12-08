/**
 * Seats HUD (Build 3), in the `center` region under the crosshair: on foot the seat prompt ("[E] DRIVE CAR", greyed
 * with the reason when the server would refuse); inside a vehicle with more than one seat the seat strip (which seat
 * is mine, which are taken, and the seat key while a seat is free: a free seat can also be clicked or tapped); and a
 * refusal from the server in words. All three fields are absent while CONFIG.features.chassis is off.
 */
import { addPanel, type HudSlices } from '../../game/system';
import { seats } from '../../game/systems/seats';
import { IS_TOUCH } from '../../config/settings';
import './seats.css';

function SeatsPanel({ hud }: { hud: Readonly<HudSlices> }) {
  const p = hud.seatPrompt, l = hud.seatList, d = hud.seatDeny;
  if (!p && !l && !d) return null;
  return (
    <>
      {p && <div className={'prompt st-prompt' + (p.ok ? '' : ' dim')} data-testid="seat-prompt" data-ok={p.ok ? 1 : 0}>{p.ok && !IS_TOUCH ? `[${p.key}] ` : ''}{p.text}</div>}
      {l && (
        <div className="st-list" data-testid="seat-list">
          {l.names.map((n, i) => (
            <span key={i} className={'st-seat ' + l.who[i]} onPointerDown={l.who[i] === 'free' ? () => seats.take(i) : undefined}>{n}{l.who[i] === 'you' ? ' · YOU' : l.who[i] === 'taken' ? ' · TAKEN' : ''}</span>
          ))}
          {l.canSwitch && !IS_TOUCH && <span className="st-key">[{l.key}] SWITCH SEAT</span>}
        </div>
      )}
      {d && <div className="prompt st-deny" role="alert" data-testid="seat-deny">{d}</div>}
    </>
  );
}
addPanel({ id: 'seats', slot: 'center', reads: ['seatPrompt', 'seatList', 'seatDeny'], view: SeatsPanel });
