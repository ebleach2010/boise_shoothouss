/**
 * HUD kit foundations: the memo wrapper every kit component is built with, the icon set, and small formatters.
 * The kit is presentational: components take plain props and never read the hud store, the game or the network.
 */
import { createElement, memo, useLayoutEffect, useRef, type FunctionComponent, type ReactElement } from 'react';

export const cx = (...a: (string | false | null | undefined | 0)[]) => a.filter(Boolean).join(' ');
export const clamp01 = (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0);
/** Whole number for display; never "-0" and never NaN on screen. */
export const int = (v: number) => (Number.isFinite(v) ? String(Math.round(v) || 0) : '0');
/** Time left the way the HUD prints it: 1:12 from a minute up, 38 s, and 4.2 s under ten seconds (when tenths matter). */
export const clock = (s: number) => { const v = Math.max(0, s); return v >= 60 ? `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}` : v >= 10 ? `${Math.ceil(v)} s` : `${(Math.ceil(v * 10) / 10).toFixed(1)} s`; };
/** Key hint in the existing HUD's style ("[E] ENTER TAXI"). Touch layouts show no keys. */
export const Key = ({ k, touch }: { k: string; touch?: boolean }) => (touch || !k ? null : <em className="hk-k">[{k}]</em>);

// ---------------------------------------------------------------------------------------------------- memo wrapper
/**
 * Render probe for the gallery's re-render check (client/hud.html?view=probe): counts function calls per component
 * name while `on`. Off in the game: the cost there is one boolean test per render.
 */
export const probe = { on: false, n: {} as Record<string, number> };

/** Per prop name: a step (numbers compare after rounding to it) or a test of its own (true = looks the same on screen). */
export type Steps = Record<string, number | ((a: number, b: number) => boolean)>;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Equal for display purposes: numbers named in `steps` compare after rounding to their step, arrays and flat row objects compare by content. */
function sameValue(a: unknown, b: unknown, key: string, steps: Steps): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'number' && typeof b === 'number') { const s = steps[key]; return typeof s === 'function' ? s(a, b) : s ? Math.round(a / s) === Math.round(b / s) : false; }
  if (Array.isArray(a) && Array.isArray(b)) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i], key, steps)) return false; return true; }
  if (isObj(a) && isObj(b)) return sameProps(a, b, steps);
  return false;
}
function sameProps(a: Record<string, unknown>, b: Record<string, unknown>, steps: Steps): boolean {
  for (const k in a) if (!sameValue(a[k], b[k], k, steps)) return false;
  for (const k in b) if (!(k in a)) return false;
  return true;
}
/** A number that is printed rounded up (health, overshield): changed when the printed integer changes, or when the bar moves by a quarter point. */
export const ceilStep = (a: number, b: number) => Math.ceil(a) === Math.ceil(b) && Math.round(a * 4) === Math.round(b * 4);
type Fn = (...a: unknown[]) => unknown;
/**
 * Wraps a render function in React.memo with a comparison that knows what the component can actually show.
 *  - primitives compare with Object.is (plain React.memo behaviour);
 *  - a numeric prop listed in `steps` only counts as changed when it rounds to a different step (a bar that is 260 px
 *    wide cannot show a change of 0.0004, so 60 Hz noise from the simulation does not re-render it); a step may also be a
 *    test of its own, and `steps` may be a whole comparator `(prev, next) => same` when the answer depends on another prop;
 *  - array props (hotbar slots, shop items, telemetry rows) compare element by element, row objects field by field, so
 *    the caller may rebuild the array every HUD tick;
 *  - callback props named in `calls` may be fresh closures on every parent render (App's Hud() re-renders from the store
 *    at 12 Hz): the memoised component is handed one wrapper per callback that never changes identity and calls whatever
 *    was passed last. Whether a callback is given at all still counts, because it decides button or read-out.
 */
export function hk<P extends object>(name: string, render: (p: P) => ReactElement | null, steps: Steps | ((a: P, b: P) => boolean) = {}, calls: readonly (keyof P & string)[] = []): (p: P) => ReactElement | null {
  const C = (p: P) => { if (probe.on) probe.n[name] = (probe.n[name] ?? 0) + 1; return render(p); };
  C.displayName = name;
  const M = memo(C, typeof steps === 'function' ? steps : (a, b) => sameProps(a as Record<string, unknown>, b as Record<string, unknown>, steps)) as unknown as (p: P) => ReactElement | null;
  if (!calls.length) return M;
  const W = (p: P) => {
    const live = useRef(p), fixed = useRef<Record<string, Fn>>({});
    useLayoutEffect(() => { live.current = p; });   // after commit, so a press always reaches the handler of the render that is on screen
    let q = p;
    for (const k of calls) if (typeof p[k] === 'function') {
      if (q === p) q = { ...p };
      (q as Record<string, unknown>)[k] = fixed.current[k] ??= (...a: unknown[]) => (live.current[k] as unknown as Fn | undefined)?.(...a);
    }
    return createElement(M as unknown as FunctionComponent<P>, q);
  };
  W.displayName = name + '.calls';
  return W;
}

// ------------------------------------------------------------------------------------------------------------ icons
/**
 * Original pictograms, drawn here as SVG paths on a 24 x 24 grid. [stroked path, filled path]: either may be empty.
 * They are deliberately plain: two or three strokes each, readable at 14 px.
 */
const ICONS = {
  drop: ['', 'M12 2.5C9 7 6 10.6 6 14.6a6 6 0 0 0 12 0C18 10.6 15 7 12 2.5z'],
  bolt: ['', 'M13.5 2 5 13.2h5.2L9 22l9.5-12.2h-5.4z'],
  shield: ['M12 3l7.5 2.8v5.4c0 4.6-3 7.9-7.5 9.8-4.5-1.9-7.5-5.2-7.5-9.8V5.8z', ''],
  mug: ['M6 9h9v10.5H6zM15 11.5h2.2a2 2 0 0 1 2 2v1.5a2 2 0 0 1-2 2H15M6 9c-.5-2 1-3.2 2.6-2.6C9.3 4.8 11.7 4.6 12.6 6c1.7-.6 3 .8 2.4 3', ''],
  bottle: ['M10 2.5h4V7l2 3.2V21H8V10.2L10 7zM8 14.5h8', ''],
  grow: ['M12 18V5M7 10l5-5 5 5M4.5 21.5h15', ''],
  cig: ['M2.5 14.5H16v3.5H2.5zM18.5 11.5c0-2.2 2-2.2 2-4.4 0-1.2-.6-2-1.6-2.6', 'M17.2 14.5h3.3v3.5h-3.3z'],
  cough: ['M9 8.5a5 5 0 0 1 0 7M12.8 6a8.6 8.6 0 0 1 0 12M16.6 3.5a12.4 12.4 0 0 1 0 17', 'M5 10.2a1.8 1.8 0 1 0 .01 0z'],
  alert: ['M12 4.5v9.5M12 18.6v.9', ''],
  down: ['M8.5 16.5H17l4-3M2.5 20.5h19', 'M5 14.2a2.3 2.3 0 1 0 .01 0z'],
  stun: ['', 'M12 2.5l2.3 6.3 6.7.3-5.2 4.2 1.8 6.5L12 16.1l-5.6 3.7 1.8-6.5L3 9.1l6.7-.3z'],
  limb: ['M8.5 3v8.5l6.5 3.5v6M15 3.5l4.5 4.5M19.5 3.5L15 8', ''],
  bandage: ['M4.6 14.2l9.6-9.6a3.7 3.7 0 0 1 5.2 5.2l-9.6 9.6a3.7 3.7 0 0 1-5.2-5.2zM9.5 9.5l5 5', ''],
  can: ['M8.5 4h7l1.5 2.5v11L15.5 20h-7L7 17.5v-11zM7 9.5h10', ''],
  food: ['M4.5 11a7.5 5.5 0 0 1 15 0zM3.5 14.2h17M5 17.2h14v.6a2.2 2.2 0 0 1-2.2 2.2H7.2A2.2 2.2 0 0 1 5 17.8z', ''],
  knife: ['M4 20l3.5-3.5', 'M8 17.5L18.6 3.5c1.9 2.6 1.7 5.8-.6 8.3L10.5 20z'],
  ammo: ['M6 20.5v-9.5a2.5 2.5 0 0 1 5 0v9.5zM13.5 20.5v-9.5a2.5 2.5 0 0 1 5 0v9.5zM6 16h5M13.5 16h5', ''],
  cash: ['M2.5 6.5h19v11h-19zM6 6.5v11M18 6.5v11', 'M12 9.3a2.7 2.7 0 1 0 .01 0z'],
  crate: ['M3.5 8L12 3.5 20.5 8v8.5L12 21l-8.5-4.5zM3.5 8L12 12.5 20.5 8M12 12.5V21', ''],
  car: ['M2.5 15.5V12l3.3-1 2.2-4.5h7.5l3 4.5 3 1v3.5h-1.8M16 15.5H8.8M5 15.5H2.5M8.3 6.5V11H19', 'M6.9 13.4a2.1 2.1 0 1 0 .01 0zM17.9 13.4a2.1 2.1 0 1 0 .01 0z'],
  moto: ['M5.5 13a3.5 3.5 0 1 0 .01 0zM18.5 13a3.5 3.5 0 1 0 .01 0zM5.5 16.5l4.5-6h4.5l4 6M10 10.5L8.5 7.5H6M14.5 10.5l1.5-4h2.5', ''],
  heli: ['M2.5 4.5h19M12 4.5V8M7 8h7.5a4.5 4.5 0 0 1 4.5 4.5V13a2.5 2.5 0 0 1-2.5 2.5H10A5 5 0 0 1 6 13.5L2.5 9M6 19h12.5M9.5 15.5V19M15.5 15.5V19', ''],
  engine: ['M5 9.5h3l2-2.5h5v2.5h3v3h2.5v4H18v2.5H8.5L5 15.5zM10 4.5h5', ''],
  lamp: ['M10 5.5a6.5 6.5 0 0 0 0 13h1v-13zM14 8h6.5M14 12h7.5M14 16h6.5', ''],
  brake: ['M12 5a7 7 0 1 0 .01 0zM10 16V8.5h2.6a2.3 2.3 0 0 1 0 4.6H10M3.2 7.5a10 10 0 0 0 0 9M20.8 7.5a10 10 0 0 1 0 9', ''],
  wrench: ['M14.5 3.5a4.5 4.5 0 0 0-4.3 6L3.5 16.2l2.3 2.3 1.5-.2.2-1.5 5-5a4.5 4.5 0 0 0 6-4.3l-2.7 2.2-2.3-2.3z', ''],
  rotor: ['M12 12V3M12 12l7.8 4.5M12 12l-7.8 4.5', 'M12 9.8a2.2 2.2 0 1 0 .01 0z'],
  seat: ['M7 3.5v10h9.5v3M7 13.5L5.5 20.5M16.5 16.5l1.5 4', ''],
  check: ['M4.5 12.5l5 5L19.5 6.5', ''],
  cross: ['M6 6l12 12M18 6L6 18', ''],
  lock: ['M7.5 11V8a4.5 4.5 0 0 1 9 0v3M6 11h12v9.5H6z', ''],
  arrow: ['', 'M12 2.5l7 9.5h-4.5v9.5h-5V12H5z'],
  replay: ['', 'M11.5 5.5v13L3 12zM21 5.5v13L12.5 12z'],
  roll: ['M5.2 14.5A7 7 0 1 0 7 7M4 4.5V9h4.5', ''],
  hover: ['M4 8.5h16M7 13h10M10 17.5h4', ''],
  boost: ['M4.5 6l6 6-6 6M13 6l6 6-6 6', ''],
  warn: ['M12 3.5L21.5 20h-19zM12 10v4.5M12 17.3v.4', ''],
  pack: ['M9 4h6v5h5v6h-5v5H9v-5H4V9h5z', ''],
  gun: ['M3 8.5h15.5V12H11l-1 2.5H7.5L7 12H3zM18.5 9.5h2.5M5.5 12L4.5 18h3.5l1-3.5', ''],
  target: ['M12 5a7 7 0 1 0 .01 0zM12 2v5M12 17v5M2 12h5M17 12h5', ''],
  bars1: ['M6 20v-5', ''], bars2: ['M6 20v-5M12 20v-10', ''], bars3: ['M6 20v-5M12 20v-10M18 20V5', ''],
} as const;
export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as IconName[];
/** One pictogram. Decorative: every use sits next to a text label, so it is hidden from assistive tech. */
export const Icon = ({ name, className }: { name: IconName; className?: string }) => {
  const [s, f] = ICONS[name] ?? ICONS.alert;
  return (
    <svg className={cx('hk-i', className)} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {f && <path d={f} fill="currentColor" stroke="none" />}
      {s && <path d={s} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
};
