/**
 * The v1 driving block (speed, throttle bar, engine and headlights) that App draws in the bottom-right corner while I
 * am in a vehicle. Under CONFIG.features.chassis the vehicles panel (Build 3, ui/panels/vehicles.tsx) draws the real
 * dashboard in the same corner, and this block's numbers come from the v1 prediction, which nothing steps under the
 * chassis (it read 0.0 MPH beside the dashboard's 39 MPH in the gate's browser play): it then draws nothing.
 */
import { CONFIG } from '@dr/shared';
import { IS_TOUCH } from '../config/settings';

export function V1Drive({ speedMph, throttle, engine, lights }: { speedMph: number; throttle: number; engine: boolean; lights: boolean }) {
  if (CONFIG.features.chassis) return null;
  return (
    <>
      <div className="speed">{speedMph.toFixed(speedMph < 10 ? 1 : 0)}<small> MPH</small></div>
      <div className="thr"><div style={{ width: Math.abs(throttle) * 100 + '%', background: throttle < 0 ? '#ff4d5e' : '#f2b705' }} /></div>
      <div className="row"><span className={'tag ' + (engine ? 'ok' : 'bad')}>ENGINE {engine ? 'ON' : 'OFF'}{!IS_TOUCH && ' [X]'}</span><span className={'tag ' + (lights ? 'warn' : 'wait')}>HEADLIGHTS {lights ? 'ON' : 'OFF'}{!IS_TOUCH && ' [L]'}</span></div>
    </>
  );
}
