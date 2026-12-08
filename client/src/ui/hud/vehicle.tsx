/**
 * Driving and flying: the ground vehicle cluster (replaces the old .br.drive block in the same corner), the deploy
 * prompt, the helicopter cluster with its artificial horizon, the gunner reticle and the seat badge.
 */
import { Icon, Key, clamp01, clock, cx, hk, int, type IconName } from './kit';

/** A switch shown as state: filled dot + ON, hollow dot + OFF. A button when a handler is given, otherwise plain text. `short` is the label the compact strip has room for. */
function Toggle({ icon, label, short = label, on, k, touch, cls, onClick }: { icon: IconName; label: string; short?: string; on: boolean; k: string; touch: boolean; cls: string; onClick?: () => void }) {
  const body = <><i className="hk-tog-dot" /><Icon name={icon} /><span className="hk-tog-l"><span className="hk-w-full">{label}</span><span className="hk-w-short">{short}</span></span><b>{on ? 'ON' : 'OFF'}</b><Key k={k} touch={touch} /></>, c = cx('hk-tog', cls, on ? 'is-on' : 'is-off');
  return onClick ? <button type="button" className={c} aria-pressed={on} aria-label={label} onClick={onClick}>{body}</button> : <span className={c}>{body}</span>;
}
/** Body condition as five blocks, a percentage and a word. `health` is 1 = intact, 0 = wrecked. */
function Body({ health }: { health: number }) {
  const h = clamp01(health), lit = Math.ceil(h * 5 - 1e-6), word = h <= 0 ? 'WRECKED' : h < 0.25 ? 'CRITICAL' : h < 0.5 ? 'DAMAGED' : 'OK';
  return (
    <span className={cx('hk-body', h < 0.25 ? 'is-bad' : h < 0.5 ? 'is-warn' : 'is-ok')} role="meter" aria-label="Vehicle body" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(h * 100)}>
      <Icon name={h < 0.25 ? 'warn' : 'wrench'} /><span className="hk-body-w">BODY</span><span className="hk-body-pips">{[0, 1, 2, 3, 4].map((i) => <i key={i} className={i < lit ? 'on' : ''} />)}</span><b>{Math.round(h * 100)}%</b><em>{word}</em>
    </span>
  );
}

// ---------------------------------------------------------------------------------------------------- seat badge
export interface SeatProps {
  mine: 0 | 1;            // which of the two seats is yours
  a?: string; b?: string; // seat names: PILOT / GUNNER, DRIVER / PASSENGER
  otherTaken?: boolean;
  switchKey?: string;     // the key the game binds to "switch seat". No default: F, the obvious guess, is already lights. Without it no key is shown
  onSwitch?: () => void;  // makes the prompt a button (touch needs it)
  touch?: boolean;
}
/** Two seats, which one is yours, whether the other is free, and how to swap. */
export const SeatBadge = hk<SeatProps>('SeatBadge', ({ mine, a = 'PILOT', b = 'GUNNER', otherTaken = false, switchKey = '', onSwitch, touch = false }) => {
  const box = (i: 0 | 1, n: string) => <span className={cx('hk-seat-box', i === mine ? 'is-you' : otherTaken ? 'is-taken' : 'is-free')}>{n}<i>{i === mine ? 'YOU' : otherTaken ? 'TAKEN' : 'FREE'}</i></span>;
  const say = <><Key k={switchKey} touch={touch} /> SWITCH{touch && <><br />SEAT</>}</>;   // a taken seat says so in its own box: no prompt then
  return (
    <div className="hk hk-seat" role="group" aria-label={`You are the ${mine ? b : a}. The other seat is ${otherTaken ? 'taken' : 'free'}.`}>
      <span className="hk-seat-two">{box(0, a)}{box(1, b)}</span>
      {otherTaken ? null : onSwitch ? <button type="button" className="hk-seat-sw" onClick={onSwitch} aria-label="Switch seat">{say}</button> : switchKey && !touch ? <span className="hk-seat-sw">{say}</span> : null}
    </div>
  );
}, {}, ['onSwitch']);

// ------------------------------------------------------------------------------------------------- ground vehicle
export interface VehicleProps {
  kind?: string;              // TAXI, CAR, MOTORCYCLE
  speedMph: number;
  throttle: number;           // -1..1, analog; negative = reversing
  gear: string;               // 'D' | 'R' | 'N' | 'P' or a number
  engine: boolean; lights: boolean; handbrake: boolean;
  health: number;             // body, 1 = intact, 0 = wrecked
  engineKey?: string; lightsKey?: string; brakeKey?: string;
  onEngine?: () => void; onLights?: () => void;
  touch?: boolean;
}
/** Vehicle HUD v2. Engine and headlights are two switches, as in the car. */
export const VehicleHud = hk<VehicleProps>('VehicleHud', ({ kind = 'TAXI', speedMph, throttle, gear, engine, lights, handbrake, health, engineKey = 'X', lightsKey = 'L', brakeKey = 'SPACE', onEngine, onLights, touch = false }) => {
  const t = Math.max(-1, Math.min(1, throttle)), rev = t < 0 || gear === 'R', mph = Math.abs(speedMph);
  return (
    <div className={cx('hk hk-veh', rev && 'is-rev', !engine && 'is-dead')} role="group" aria-label={`${kind} dashboard`}>
      <div className="hk-veh-top">
        <span className="hk-veh-kind">{kind}</span>
        <span className="hk-veh-gear" aria-label={`Gear ${gear}`}><small>{rev ? 'REVERSE' : 'GEAR'}</small><b>{gear}</b></span>
        <span className="hk-veh-speed">{mph.toFixed(mph < 10 ? 1 : 0)}<small> MPH</small></span>
      </div>
      <div className="hk-veh-thr" role="meter" aria-label="Throttle" aria-valuemin={-100} aria-valuemax={100} aria-valuenow={Math.round(t * 100)}>
        <span className="hk-veh-thr-l">{rev ? '◀ REV' : 'THROTTLE'}</span>
        <span className="hk-veh-thr-track"><i className="hk-veh-thr-fill" style={{ transform: `scaleX(${Math.abs(t)})` }} /><i className="hk-q" /><i className="hk-q" /><i className="hk-q" /></span>
        <b className="hk-veh-thr-n">{Math.round(Math.abs(t) * 100)}%</b>
      </div>
      <div className="hk-veh-rows">
        <div className="hk-veh-row">
          <Toggle icon="engine" label="ENGINE" cls="t-engine" on={engine} k={engineKey} touch={touch} onClick={touch ? undefined : onEngine} />
          <Toggle icon="lamp" label="LIGHTS" cls="t-lamp" on={lights} k={lightsKey} touch={touch} onClick={touch ? undefined : onLights} />
        </div>
        <div className="hk-veh-row"><Toggle icon="brake" label="HANDBRAKE" short="BRAKE" cls="is-brake" on={handbrake} k={brakeKey} touch={touch} /></div>
        <div className="hk-veh-row"><Body health={health} /></div>
      </div>
    </div>
  );
}, { speedMph: 0.05, throttle: 0.005, health: 0.005 }, ['onEngine', 'onLights']);

export interface DeployProps {
  what: string;            // CAR, MOTORCYCLE, HELICOPTER
  icon?: IconName;
  valid: boolean;          // the ghost fits where it is
  reason?: string;         // why not: "TOO CLOSE TO A WALL", "INDOORS", "SOMEONE IS STANDING THERE"
  placeKey?: string;       // default CLICK (fire)
  cancelKey?: string;      // the key the game binds to "put the kit away". No default: Q, the obvious guess, is cover. Without it the line leaves it out
  touch?: boolean;
}
/**
 * Shown while a deploy kit is in hand. Says whether the spot works and, if not, why, in words. On touch it is one 21 px
 * line (the kit's picture, a tick or a cross, and the words), for the same reason as the disarm notice.
 */
export const DeployPrompt = hk<DeployProps>('DeployPrompt', ({ what, icon = 'car', valid, reason = '', placeKey = 'CLICK', cancelKey = '', touch = false }) => {
  const away = cancelKey && !touch ? <> · <Key k={cancelKey} /> PUT AWAY</> : null, why = reason || 'NO ROOM';
  return (
    <div className={cx('hk hk-deploy', valid ? 'is-ok' : 'is-no')} role="status" aria-label={`Deploy ${what}: ${valid ? 'spot is clear' : 'blocked, ' + why.toLowerCase()}`}>
      <Icon name={icon} />{!touch && <span className="hk-deploy-w">DEPLOY {what}</span>}
      {valid ? <b className="hk-ok"><Icon name="check" />SPOT IS CLEAR{touch && ' · TAP USE'}</b> : <b className="hk-bad"><Icon name="cross" />{!touch && 'BLOCKED · '}{why}</b>}
      {!touch && <span className="hk-deploy-k">{valid ? <><Key k={placeKey} /> PLACE{away}</> : <>MOVE SOMEWHERE OPEN{away}</>}</span>}
    </div>
  );
});

// ------------------------------------------------------------------------------------------------------ helicopter
const DEG = 180 / Math.PI;
export interface HorizonProps { pitch: number; roll: number } // radians. pitch + = nose up, roll + = right side down
/** Artificial horizon: the world card rotates and slides behind a fixed aircraft mark. Ground is hatched, sky is plain. */
export const Horizon = hk<HorizonProps>('Horizon', ({ pitch, roll }) => {
  const p = Math.max(-45, Math.min(45, pitch * DEG)), r = roll * DEG;
  return (
    <div className="hk-hzn" role="img" aria-label={`Attitude: nose ${p >= 0 ? 'up' : 'down'} ${int(Math.abs(p))} degrees, rolled ${r >= 0 ? 'right' : 'left'} ${int(Math.abs(r))} degrees`}>
      <div className="hk-hzn-world" style={{ transform: `rotate(${(-r).toFixed(1)}deg) translateY(calc(${p.toFixed(1)} * var(--hk-hzn-deg)))` }}><i className="hk-hzn-sky" /><i className="hk-hzn-gnd" /><i className="hk-hzn-lad" /></div>
      <i className="hk-hzn-wing" /><i className="hk-hzn-dot" /><i className="hk-hzn-tick" />
    </div>
  );
}, { pitch: 0.003, roll: 0.003 });

/** One bar with a threshold mark. `short` and `word` are what the compact strip has room for; `alarm` replaces the label with a red plate. */
function Gauge({ label, short = label, value, mark, text, word = text, cls, alarm = '' }: { label: string; short?: string; value: number; mark: number; text: string; word?: string; cls?: string; alarm?: string }) {
  const v = clamp01(value), pc = Math.round(v * 100);
  return (
    <div className={cx('hk-gauge', cls, alarm && 'is-alarm')} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pc} aria-valuetext={`${pc}%, ${alarm ? alarm + ', ' : ''}${text}`}>
      {alarm ? <span className="hk-alarm"><Icon name="warn" />{alarm}</span> : <span className="hk-gauge-l"><span className="hk-w-full">{label}</span><span className="hk-w-short">{short}</span></span>}
      <b className="hk-gauge-n">{pc}%</b>
      <span className="hk-gauge-track"><i className="hk-gauge-fill" style={{ transform: `scaleX(${v})` }} /><i className="hk-gauge-mark" style={{ left: clamp01(mark) * 100 + '%' }} /></span>
      <em className="hk-gauge-t"><span className="hk-w-full">{text}</span><span className="hk-w-short">{word}</span></em>
    </div>
  );
}
export interface HeliProps {
  alt: number;                 // metres above the ground below
  vspeed: number;              // m/s, + = climbing
  speedMph: number;
  rotor: number;               // 0..1 of full rotor speed
  spool?: -1 | 0 | 1;          // winding down / steady / spooling up
  liftAt?: number;             // rotor speed below which there is no lift (CONFIG.heli.liftRotor)
  collective: number;          // 0..1
  hoverAt?: number;            // collective that holds a hover (CONFIG.heli.hoverCollective)
  pitch: number; roll: number; // radians
  assist: boolean;
  assistKey?: string;          // the key the game binds to hover assist. No default: H, the obvious guess, is heal. Without it no key is shown
  onAssist?: () => void;       // makes the hover-assist switch a button. A phone has no other way to flip it: there it is 44 px
  lowRotor?: boolean;          // in the air without enough rotor speed
  health: number;              // 1 = intact
  touch?: boolean;
}
/**
 * Helicopter instruments: attitude, height, climb, speed, rotor speed with the lift mark, collective with the hover mark,
 * hover assist, body. The low-rotor alarm takes the place of the rotor gauge's own label, so it never covers another
 * read-out. Seats: mount a SeatBadge next to it.
 */
export const HeliHud = hk<HeliProps>('HeliHud', ({ alt, vspeed, speedMph, rotor, spool = 0, liftAt = 0.85, collective, hoverAt = 0.53, pitch, roll, assist, assistKey = '', onAssist, lowRotor = false, health, touch = false }) => {
  const lift = rotor >= liftAt, vs = Math.abs(vspeed) < 0.05 ? 0 : vspeed;
  const sw = <><i className="hk-tog-dot" /><Icon name="hover" /><span className="hk-tog-l">HOVER<span className="hk-w-full"> ASSIST</span></span><b>{assist ? 'ON' : 'OFF'}</b><Key k={assistKey} touch={touch} /></>, swc = cx('hk-tog t-assist hk-assist', assist ? 'is-on' : 'is-off');
  return (
    <div className={cx('hk hk-heli', lowRotor && 'is-low')} role="group" aria-label="Helicopter instruments">
      <Horizon pitch={pitch} roll={roll} />
      <div className="hk-heli-read">
        <div className="r-alt"><span>ALT</span><b>{int(alt)}</b><small>M</small></div>
        <div className="r-vs"><span>CLIMB</span><b>{vs > 0 ? '▲' : vs < 0 ? '▼' : '◆'} {Math.abs(vs).toFixed(1)}</b><small>M/S</small></div>
        <div className="r-spd"><span>SPEED</span><b>{int(Math.abs(speedMph))}</b><small>MPH</small></div>
      </div>
      <div className="hk-heli-bars">
        <Gauge label="ROTOR" value={rotor} mark={liftAt} cls={lift ? 'is-ok' : 'is-wait'} word={lift ? 'LIFT' : 'NO LIFT'} alarm={lowRotor ? 'LOW ROTOR' : ''}
          text={lift ? (spool < 0 ? 'SLOWING' : 'LIFT OK') : spool > 0 ? 'SPOOLING · NO LIFT' : spool < 0 ? 'SLOWING · NO LIFT' : 'NO LIFT'} />
        <Gauge label="COLLECTIVE" short="COLL" value={collective} mark={hoverAt} text={collective > hoverAt + 0.03 ? 'CLIMB' : collective < hoverAt - 0.03 ? 'SINK' : 'HOVER'} />
      </div>
      <div className="hk-heli-flags">
        {onAssist ? <button type="button" className={swc} aria-pressed={assist} aria-label="Hover assist" onClick={onAssist}>{sw}</button> : <span className={swc}>{sw}</span>}
        <Body health={health} />
      </div>
      <span className="hk-sr" role="alert">{lowRotor ? 'Low rotor. No lift.' : ''}</span>
    </div>
  );
}, { alt: 0.5, vspeed: 0.05, speedMph: 0.5, rotor: 0.005, collective: 0.005, pitch: 0.003, roll: 0.003, health: 0.005 }, ['onAssist']);

export interface GunnerProps {
  heat?: number;           // 0..1; omit (or pass ammo) for a belt-fed gun
  overheated?: boolean;    // locked out until it cools
  ammo?: number;           // rounds left; shown when given
  coolIn?: number;         // seconds until it fires again, when overheated
}
/** Turret sight for the gunner seat: four corner brackets and a dot, with heat or rounds underneath. Sits on the screen centre. */
export const GunnerReticle = hk<GunnerProps>('GunnerReticle', ({ heat, overheated = false, ammo, coolIn = 0 }) => (
  <div className={cx('hk hk-gun', overheated && 'is-over', (heat ?? 0) > 0.75 && 'is-hot')} role="group" aria-label="Turret sight">
    <svg className="hk-gun-ret" viewBox="-42 -42 84 84" aria-hidden="true">
      <path d="M-34-22v-12h12M22-34h12v12M34 22v12h-12M-22 34h-12v-12M-13 0h-9M13 0h9M0 13v7" />
      <circle r="1.8" />
    </svg>
    <div className="hk-gun-read">
      {heat !== undefined && <><span className="hk-gun-l">{overheated ? 'OVERHEATED' : 'HEAT'}</span><span className="hk-gun-track"><i className="hk-gun-fill" style={{ transform: `scaleX(${clamp01(heat)})` }} /><i className="hk-gun-mark" /></span><b>{overheated ? (coolIn > 0 ? clock(coolIn) : 'WAIT') : Math.round(clamp01(heat) * 100) + '%'}</b></>}
      {ammo !== undefined && <span className={cx('hk-gun-ammo', ammo <= 0 && 'hk-bad')}><Icon name="ammo" /><b>{int(ammo)}</b> RDS{ammo <= 0 && ' · EMPTY'}</span>}
    </div>
  </div>
), { heat: 0.01, coolIn: 0.1 });
