/**
 * Body state: stamina, health v2 (overshield, max-health change, bleeding), the wound strip with the bandage hint
 * and progress, the generic timed-action bar, and the status effect tray.
 * Every bar moves by `transform: scaleX()` on a full-width fill, so a change never lays anything out again.
 */
import { Icon, Key, ceilStep, clamp01, clock, cx, hk, int, type IconName } from './kit';

// ---------------------------------------------------------------------------------------------------------- stamina
export interface StaminaProps {
  value: number;          // 0..1
  rollCost?: number;      // share one dodge roll takes (CONFIG.move.roll.cost)
  exhausted?: boolean;    // latched "no sprint" (empty until it is back above recoverAt)
  recoverAt?: number;     // CONFIG.move.stamina.exhaustedUntil
  boost?: boolean;        // energy drink running
  boostSeconds?: number;  // time left on it, 0 = do not print
}
/** Thin bar above health. The bright end piece is what one roll will take; if it does not fit, the tag says NO ROLL. */
export const StaminaBar = hk<StaminaProps>('StaminaBar', ({ value, rollCost = 0.26, exhausted = false, recoverAt = 0.25, boost = false, boostSeconds = 0 }) => {
  const v = clamp01(value), canRoll = !exhausted && v >= rollCost;
  return (
    <div className={cx('hk hk-stam', exhausted && 'is-out', boost && 'is-boost', !canRoll && 'no-roll')} role="meter" aria-label="Stamina" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}>
      <div className="hk-stam-track">
        <i className="hk-stam-fill" style={{ transform: `scaleX(${v})` }} />
        {canRoll && <i className="hk-stam-cost" style={{ width: rollCost * 100 + '%', transform: `translateX(${((v - rollCost) / rollCost) * 100}%)` }} />}
        <i className="hk-stam-tick" style={{ left: (exhausted ? recoverAt : rollCost) * 100 + '%' }} />
        {boost && <i className="hk-stam-rush" />}
      </div>
      <span className="hk-stam-tag">
        {exhausted ? <b className="hk-bad"><Icon name="lock" />EXHAUSTED</b> : canRoll ? <b><Icon name="roll" />ROLL</b> : <b className="hk-off"><Icon name="cross" />NO ROLL</b>}
        {boost && <b className="hk-info"><Icon name="boost" /><span className="hk-stam-w">BOOST</span>{boostSeconds > 0 && ' ' + clock(boostSeconds)}</b>}
      </span>
    </div>
  );
}, { value: 0.004, boostSeconds: 0.1 });

// ----------------------------------------------------------------------------------------------------------- health
export interface HealthProps {
  hp: number; maxHp: number;
  shield?: number;        // overshield in health points, drawn as a separate striped strip, never as health
  shieldCap?: number;     // its cap in health points (0 = no cap mark)
  shieldDecay?: boolean;  // it is draining away right now
  bleed?: 0 | 1 | 2;      // none / minor / major: drops inside the bar (the wound strip has the words)
  maxDelta?: number;      // last change of max health (+100 after a kill, negative after a death); 0 = nothing to announce
  maxSeq?: number;        // bump to announce it again
}
/**
 * Health bar v2. Same footprint as the old .hpbar (it replaces it), so nothing around it moves.
 * The numbers sit on their own dark plate, not on the fill: the overshield figure is what tells overshield from health, and
 * pale blue on a green bar cannot be read. Bleeding is a tag at the right end: one drop for a minor wound; for a major one
 * a red tag with two drops and a red frame round the whole bar.
 */
export const HealthBar = hk<HealthProps>('HealthBar', ({ hp, maxHp, shield = 0, shieldCap = 0, shieldDecay = false, bleed = 0, maxDelta = 0, maxSeq = 0 }) => {
  const max = Math.max(1, maxHp), f = clamp01(hp / max), lvl = f > 0.5 ? 'ok' : f > 0.25 ? 'warn' : 'bad', os = Math.max(0, shield), now = Math.max(0, Math.ceil(hp));
  return (
    <div className={cx('hk hk-hp', 'is-' + lvl, bleed > 0 && 'is-bleed', bleed > 1 && 'is-major', os > 0 && 'has-os')} role="meter" aria-label="Health" aria-valuemin={0} aria-valuemax={max} aria-valuenow={now}
      aria-valuetext={`${now} of ${max}${os > 0 ? `, overshield ${Math.ceil(os)}` : ''}${bleed ? (bleed > 1 ? ', bleeding badly' : ', bleeding') : ''}`}>
      <div className="hk-hp-clip">
        <i className="hk-hp-fill" style={{ transform: `scaleX(${f})` }} />
        {os > 0 && <i className="hk-hp-os" style={{ transform: `scaleX(${clamp01(os / max)})` }} />}
        {os > 0 && shieldCap > 0 && <i className="hk-hp-cap" style={{ left: clamp01(shieldCap / max) * 100 + '%' }} />}
      </div>
      <span className="hk-hp-txt">
        <span className="hk-hp-c">
          <span className="hk-hp-n">{lvl === 'bad' && <Icon name="warn" />}{now} / {max}</span>
          {os > 0 && <em className="hk-hp-plus"><Icon name="shield" />+{Math.ceil(os)}{shieldDecay && <i className="hk-hp-fade">▼</i>}</em>}
        </span>
        <span className="hk-hp-r">{bleed > 0 && <span className="hk-hp-drip"><Icon name="drop" />{bleed > 1 && <Icon name="drop" />}</span>}</span>
      </span>
      {maxDelta !== 0 && <span key={maxSeq} className={cx('hk-hp-max', maxDelta < 0 && 'is-less')}>MAX HEALTH {maxDelta > 0 ? '▲' : '▼'} {max}</span>}
    </div>
  );
}, { hp: ceilStep, shield: ceilStep });

export interface WoundProps {
  bleed: 0 | 1 | 2;        // none / minor / major
  drain?: number;          // health points per second it is taking
  bandages?: number;       // in the bag
  bandageKey?: string;
  mode?: 'press' | 'hold'; // how a bandage starts. 'press' (default) is the server's contract: one press starts the 3 s wrap, and sprinting, firing, rolling or a hit ends it. 'hold' only if the client sends `cancel` on key-up
  bandaging?: number;      // seconds left on the wrap; negative = not bandaging
  bandageTotal?: number;   // CONFIG.wounds.bandage.seconds
  cancelled?: string;      // why the last wrap stopped ("YOU SPRINTED"); '' = it did not
  touch?: boolean;
}
/** One line under the status tray: how bad the bleeding is, what it costs per second, and what to do about it. */
export const WoundStrip = hk<WoundProps>('WoundStrip', ({ bleed, drain = 0, bandages = 0, bandageKey = 'B', mode = 'press', bandaging = -1, bandageTotal = 3, cancelled = '', touch = false }) => {
  const wrapping = bandaging >= 0;
  if (!bleed && !wrapping && !cancelled) return null;
  return (
    <div className={cx('hk hk-wound', bleed > 1 && 'is-major', wrapping && 'is-wrap', !!cancelled && 'is-cancel')} role="status">
      {bleed > 0 && <span className="hk-wound-sev"><Icon name="drop" />{bleed > 1 && <Icon name="drop" />}BLEEDING · {bleed > 1 ? 'MAJOR' : 'MINOR'}</span>}
      {bleed > 0 && <span className="hk-wound-rate">▼ {drain.toFixed(1)} HP/S</span>}
      {wrapping ? (
        <span className="hk-wound-wrap"><Icon name="bandage" />BANDAGING <b>{clock(bandaging)}</b><i className="hk-wound-bar" style={{ transform: `scaleX(${clamp01(1 - bandaging / bandageTotal)})` }} /></span>
      ) : cancelled ? (
        <span className="hk-wound-stop"><Icon name="cross" />CANCELLED · {cancelled}</span>
      ) : bandages > 0 ? (
        <span className="hk-wound-hint"><Icon name="bandage" />{touch ? 'TAP BANDAGE' : <>{mode === 'hold' && 'HOLD '}<Key k={bandageKey} /> BANDAGE</>}<em> · {bandages} LEFT</em></span>
      ) : (
        <span className="hk-wound-hint is-none"><Icon name="bandage" />NO BANDAGE · FIND ONE</span>
      )}
    </div>
  );
}, { drain: 0.05, bandaging: 0.05 });

/** Health v2 as one mount: the bar for the bottom-left stack. The wound strip is separate because it lives in the effects zone. */
export const HealthCluster = HealthBar;

// ----------------------------------------------------------------------------------------------- timed action bar
export interface ChannelProps {
  label: string;           // "BANDAGING", "DRINKING", "OPENING CRATE", "DEPLOYING CAR"
  left: number;            // seconds left
  total: number;           // seconds the whole action takes
  icon?: IconName;
  cancelled?: string;      // reason; when set the bar shows the cancelled state instead of progress
  holdKey?: string;        // key that must stay down, if the action really is hold-to-keep (the bandage is not: see WoundProps.mode)
  touch?: boolean;
}
/** Progress of a timed action (bandage 3.0 s, drink, crate, deploy). Counts down in seconds; a cancel says why. */
export const ChannelBar = hk<ChannelProps>('ChannelBar', ({ label, left, total, icon = 'bandage', cancelled = '', holdKey = '', touch = false }) => (
  <div className={cx('hk hk-chan', !!cancelled && 'is-cancel')} role="status">
    <div className="hk-chan-top">
      <Icon name={cancelled ? 'cross' : icon} />
      <span className="hk-chan-l">{cancelled ? `CANCELLED · ${cancelled}` : label}</span>
      {!cancelled && holdKey && !touch && <span className="hk-chan-hold">KEEP HOLDING <Key k={holdKey} /></span>}
      {!cancelled && <b className="hk-chan-t">{clock(left)}</b>}
    </div>
    <div className="hk-chan-track"><i className="hk-chan-fill" style={{ transform: `scaleX(${cancelled ? 1 : clamp01(1 - left / Math.max(0.01, total))})` }} /></div>
  </div>
), { left: 0.05 });

// ------------------------------------------------------------------------------------------------------ status tray
export type StatusKind = 'drunk' | 'energy' | 'shield' | 'growth' | 'smoking' | 'cough' | 'exposed' | 'down' | 'stun' | 'limb';
export interface StatusEffect {
  kind: StatusKind;
  seconds?: number;   // time left; omit for effects without a clock
  total?: number;     // full duration, for the little bar under the row
  stacks?: number;    // drunk: drinks down
  value?: number;     // the effect's own number, straight from config so the line cannot go stale: overshield points, cough radius in metres,
                      // drunk = damage dealt multiplier (3), energy = sprint multiplier (1.35)
  value2?: number;    // drunk: damage taken multiplier (1.25)
  detail?: string;    // limb: 'arm' | 'leg'; shield: 'fading'; exposed: what lit you up, 'flashlight' | 'muzzle' (anything else: plain "YOU ARE LIT UP")
  note?: string;      // replaces the built-in line under the name
}
type Tone = 'up' | 'down' | 'mixed' | 'temp' | 'seen';
const MARK: Record<Tone, string> = { up: '▲', down: '▼', mixed: '◆', temp: '◇', seen: '!' }; // good / bad / both / on loan / spotted: the shape carries it, not the colour
const pct = (m: number) => `${m >= 1 ? '+' : '−'}${int(Math.abs(m - 1) * 100)}%`;
const FX: Record<StatusKind, { icon: IconName; tone: Tone; label: (e: StatusChipProps) => string; note: (e: StatusChipProps) => string }> = {
  drunk: { icon: 'mug', tone: 'mixed', label: (e) => ((e.stacks ?? 0) > 1 ? `DRUNK · ${e.stacks} DRINKS` : 'DRUNK'), note: (e) => `${e.value ? `DEALS ×${e.value}` : 'HITS HARDER'}${e.value2 ? ` · TAKES ${pct(e.value2)}` : ''} · AIM WANDERS` },
  energy: { icon: 'bolt', tone: 'up', label: () => 'ENERGY', note: (e) => (e.value ? `SPRINT ${pct(e.value)}` : 'SPRINT BOOST') },
  shield: { icon: 'shield', tone: 'up', label: (e) => `OVERSHIELD +${int(e.value ?? 0)}`, note: (e) => (e.detail === 'fading' ? 'ON TOP OF HEALTH · FADING' : 'ON TOP OF HEALTH') },
  growth: { icon: 'grow', tone: 'temp', label: () => 'GROWTH SHOT', note: () => 'TEMPORARY · DOES NOT COUNT TO WIN' },
  smoking: { icon: 'cig', tone: 'up', label: () => 'SMOKING', note: () => 'NEXT KILL COUNTS DOUBLE' },
  cough: { icon: 'cough', tone: 'down', label: () => 'COUGHING', note: (e) => `HEARD AT ${int(e.value ?? 750)} M` },
  exposed: { icon: 'alert', tone: 'seen', label: () => 'SEEN', note: (e) => (e.detail === 'flashlight' ? 'A FLASHLIGHT IS ON YOU' : e.detail === 'muzzle' ? 'YOUR MUZZLE FLASH' : 'YOU ARE LIT UP') },
  down: { icon: 'down', tone: 'down', label: () => 'KNOCKED DOWN', note: () => 'GETTING UP' },
  stun: { icon: 'stun', tone: 'down', label: () => 'STUNNED', note: () => 'NO CONTROL' },
  limb: { icon: 'limb', tone: 'down', label: (e) => (e.detail === 'arm' ? 'ARM WOUND' : e.detail === 'leg' ? 'LEG WOUND' : 'LIMB WOUND'), note: (e) => (e.detail === 'arm' ? 'AIM SHAKES' : 'YOU LIMP') },
};
export type StatusChipProps = StatusEffect;
/** One effect: mark, pictogram, name, what it does in a few blunt words, time left. */
export const StatusChip = hk<StatusChipProps>('StatusChip', (e) => {
  const d = FX[e.kind], timed = e.seconds !== undefined;
  return (
    <div className={cx('hk-fx', 'is-' + d.tone, 'k-' + e.kind)} role="listitem">
      <span className="hk-fx-mark">{MARK[d.tone]}</span>
      <Icon name={d.icon} />
      <span className="hk-fx-l">{d.label(e)}</span>
      <span className="hk-fx-n">{e.note ?? d.note(e)}</span>
      {timed && <span className="hk-fx-t">{clock(e.seconds!)}</span>}
      {timed && (e.total ?? 0) > 0 && <i className="hk-fx-bar" style={{ transform: `scaleX(${clamp01(e.seconds! / e.total!)})` }} />}
    </div>
  );
}, { seconds: 0.1, value: 1, value2: 0.01 });

export interface StatusTrayProps { effects: readonly StatusEffect[] }
/** Every running effect, newest nearest the health bar. Rebuild the array as often as you like: rows only render when their own numbers change. */
export const StatusTray = hk<StatusTrayProps>('StatusTray', ({ effects }) => (effects.length === 0 ? null : (
  <div className="hk hk-tray" role="list" aria-label="Status effects">
    {effects.map((e) => <StatusChip key={e.kind + (e.kind === 'limb' ? e.detail ?? '' : '')} {...e} />)}
  </div>
)), { seconds: 0.1, value: 1, value2: 0.01 });
