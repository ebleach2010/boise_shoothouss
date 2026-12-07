/**
 * Vehicles HUD (Build 3), in the `bottom` region beside the weapon block: while I drive a ground vehicle the dashboard
 * (the HUD kit's VehicleHud: speed, gear, throttle, engine and lights as switches, handbrake, body); while a vehicle
 * kit is the selected bag item and I am on foot the deploy prompt (the HUD kit's DeployPrompt: whether the ghost's
 * spot is clear and, if not, why, in the words the server's refusal would use), with the channel's progress while it
 * deploys. The prompt is drawn only while the kit it was worked out for is still the bag's selection (no stale
 * "DEPLOY CAR" after the car kit ran out and the bag moved on), and its "move somewhere open" advice only when moving
 * would help (the spot is taken, walled in or indoors): too big, none left or too many vehicles say just why. Both fields are absent while CONFIG.features.chassis is off, so this panel then draws nothing.
 * On a touch screen the region is one 24 px strip: the dashboard becomes one line.
 */
import { addPanel, type HudSlices } from '../../game/system';
import { vehicles } from '../../game/systems/vehicles';
import { VehicleHud, DeployPrompt } from '../hud/vehicle';
import { Icon } from '../hud/kit';
import { keyLabel } from '../../config/controls';
import { IS_TOUCH } from '../../config/settings';
import '../hud/hud.css';
import './vehicles.css';

function VehiclesPanel({ hud }: { hud: Readonly<HudSlices> }) {
  const v = hud.veh, d = hud.deploy;
  if (v) {
    if (IS_TOUCH) return <div className="vh-strip" data-testid="veh-dash">{v.kind} <b>{v.mph.toFixed(0)}</b> MPH{v.hand && ' · BRAKE'} · BODY {Math.round(v.health * 100)}%</div>;
    return (
      <div className="vh-dash" data-testid="veh-dash">
        <VehicleHud kind={v.kind} speedMph={v.mph} throttle={v.throttle} gear={v.gear} engine={v.engine} lights={v.lights} handbrake={v.hand} health={v.health}
          engineKey={keyLabel('engine')} lightsKey={keyLabel('lights')} brakeKey={keyLabel('brake')} onEngine={() => vehicles.toggle('engine')} onLights={() => vehicles.toggle('lights')} />
      </div>
    );
  }
  if (!d || hud.bag?.sel !== d.kit) return null;
  if (d.progress < 0 && !d.ok && !d.move) {   // moving would not help: say why, and nothing else
    return (
      <div className="vh-deploy" data-testid="veh-deploy" data-ok={0}>
        <div className="hk hk-deploy is-no" role="status" aria-label={`Deploy ${d.what}: ${d.why.toLowerCase()}`}>
          <Icon name={d.kind === 'moto' ? 'moto' : 'car'} />{!IS_TOUCH && <span className="hk-deploy-w">DEPLOY {d.what}</span>}
          <b className="hk-bad"><Icon name="cross" />{d.why}</b>
        </div>
      </div>
    );
  }
  return (
    <div className={'vh-deploy' + (d.progress >= 0 ? ' busy' : '')} data-testid="veh-deploy" data-ok={d.ok ? 1 : 0}>
      {d.progress >= 0
        ? <div className="vh-chan">DEPLOYING {d.what}<span className="vh-chan-bar"><i style={{ transform: `scaleX(${d.progress})` }} /></span></div>
        : <DeployPrompt what={d.what} icon={d.kind === 'moto' ? 'moto' : 'car'} valid={d.ok} reason={d.why} placeKey={keyLabel('bagUse')} touch={IS_TOUCH} />}
    </div>
  );
}
addPanel({ id: 'vehicles', slot: 'bottom', reads: ['veh', 'deploy', 'bag'], view: VehiclesPanel });
