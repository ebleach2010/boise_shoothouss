/**
 * The one table of controls (owner: integrator). A system never listens to the keyboard or the mouse itself: it names
 * an action from this table and asks GameCtx.pressed / held (client/src/game/system.ts). Input.ts binds nothing by
 * hand: it reads this table (resolveKey below says what a key means right now), announces every press of a live row
 * and answers pressed / held for all of them. A build that needs a control it does not find here asks the integrator
 * for a row; it does not edit Input.ts.
 *
 *   keys   KeyboardEvent.code values       mouse  button index       touch  label of the on-screen button
 *   ctx    where the action is live: 'foot', 'vehicle' (any seat), 'drive' (seat 0 on wheels), 'fly' (pilot), 'any'.
 *          A press in the wrong place does nothing (L on foot, Q in the taxi)
 *   build  0 = bound today; n = the build that first uses it. The on-screen button of a build-0 row is shown when the
 *          v1 game says it applies; that of a later row stays hidden until its system shows it (GameCtx.touchButton)
 *   flag   the row is live only while that CONFIG.features switch is on, and then it OWNS its keys: Input takes them
 *          away from every other row (sprint takes Shift from sneak, which keeps C)
 * Reserved outside the table: W A S D and the arrows (stick / throttle / steer / collective and pedals), Digit1-7 and
 * the wheel (weapon select; throttle limit while driving), mouse motion (look, or the cyclic: GameCtx.lookDelta), a
 * double click or a double tap (cover), and on touch the stick, the look pad, the GAS slider, SWAP and the BRAKE / REV
 * pedal, which is full reverse throttle like S and not the handbrake row below.
 * client/test/system.test.ts checks that two rows that can be live together never share a key.
 */
export type ControlCtx = 'any' | 'foot' | 'vehicle' | 'drive' | 'fly';
export interface ControlDef { keys?: readonly string[]; mouse?: number; touch?: string; ctx: ControlCtx; build: number; flag?: string }

export const CONTROLS = {
  // ---- bound today (v1) ----
  fire:     { mouse: 0, touch: 'FIRE', ctx: 'any', build: 0 },
  reload:   { keys: ['KeyR'], touch: 'RELOAD', ctx: 'any', build: 0 },
  flash:    { keys: ['KeyF'], touch: 'LIGHT', ctx: 'foot', build: 0 },
  lights:   { keys: ['KeyL', 'KeyF'], touch: 'LAMPS', ctx: 'vehicle', build: 0 },
  engine:   { keys: ['KeyX'], touch: 'ENGINE', ctx: 'vehicle', build: 0 },
  use:      { keys: ['KeyE'], touch: 'USE', ctx: 'any', build: 0 },          // the single "use" prompt: enter, exit, pick up, take, buy, open
  cover:    { keys: ['KeyQ'], mouse: 2, touch: 'COVER', ctx: 'foot', build: 0 },
  rampage:  { keys: ['KeyG'], touch: 'RAMPAGE', ctx: 'foot', build: 0 },
  heal:     { keys: ['KeyH'], touch: 'HEAL', ctx: 'any', build: 0 },
  sneak:    { keys: ['ShiftLeft', 'ShiftRight', 'KeyC'], ctx: 'any', build: 0 }, // on foot: sneak; driving: crawl
  brake:    { keys: ['Space'], ctx: 'drive', build: 0 },                     // handbrake (InputCmd.brake); keyboard only today
  scores:   { keys: ['Tab'], ctx: 'any', build: 0 },
  debug:    { keys: ['Backquote'], ctx: 'any', build: 0 },                   // debug overlay on / off: frame-time graph, stats, the systems' `debug` rows
  // ---- v2 ----
  sprint:   { keys: ['ShiftLeft', 'ShiftRight'], touch: 'RUN', ctx: 'foot', build: 2, flag: 'move2' }, // InputCmd.sprint (held)
  roll:     { keys: ['Space'], touch: 'ROLL', ctx: 'foot', build: 2, flag: 'move2' },                  // InputCmd.roll, set in ONE command per press; a dive when sprinting
  seatNext: { keys: ['KeyZ'], touch: 'SEAT', ctx: 'vehicle', build: 3 },                               // act seat, w = -1
  view:     { keys: ['KeyV'], ctx: 'vehicle', build: 3 },                                              // chase / cockpit camera, client only
  hover:    { keys: ['KeyT'], touch: 'HOVER', ctx: 'fly', build: 4 },                                  // act hover
  freeLook: { keys: ['AltLeft'], ctx: 'fly', build: 4 },                                               // held: the mouse looks around instead of moving the cyclic
  altFire:  { keys: ['KeyT'], mouse: 1, touch: 'THROW', ctx: 'foot', build: 5 },                       // held = wind-up, release = act throw (held can, else the knife)
  bagNext:  { keys: ['Period'], ctx: 'any', build: 3 },                                                // select the next bag item (foundation bag system)
  bagPrev:  { keys: ['Comma'], ctx: 'any', build: 3 },
  bagUse:   { keys: ['KeyB'], touch: 'ITEM', ctx: 'any', build: 3 },                                   // act item with the selected kind: deploy kit, drink, smoke, syringe
  bandage:  { keys: ['KeyN'], touch: 'BANDAGE', ctx: 'any', build: 7 },                                // act item with the bandage, whatever is selected
  cancel:   { keys: ['Backspace'], touch: 'CANCEL', ctx: 'any', build: 3 },                            // act cancel: stop the running channel
} as const satisfies Record<string, ControlDef>;
export type ControlId = keyof typeof CONTROLS;

/** Where the local player is, as far as controls go: on foot, at the wheel (seat 0 on wheels), piloting, or riding in any other seat. */
export type ControlMode = 'foot' | 'drive' | 'fly' | 'ride';
const LIVE: Record<ControlMode, readonly ControlCtx[]> = { foot: ['any', 'foot'], drive: ['any', 'vehicle', 'drive'], fly: ['any', 'vehicle', 'fly'], ride: ['any', 'vehicle'] };
/** Whether a row's context is live in that mode. */
export const ctxLive = (ctx: ControlCtx, mode: ControlMode): boolean => LIVE[mode].includes(ctx);

/** Whether two contexts can be live at the same moment. */
export const ctxOverlap = (a: ControlCtx, b: ControlCtx): boolean =>
  a === b || a === 'any' || b === 'any' || (a === 'vehicle' && (b === 'drive' || b === 'fly')) || (b === 'vehicle' && (a === 'drive' || a === 'fly'));

/**
 * The keys an action really answers to, given which feature switches are on: a live flagged row keeps its keys and
 * every other row that could be live with it loses them. Input.ts uses this from C1 on, so the table is the truth.
 */
export function controlKeys(id: ControlId, features: Readonly<Record<string, boolean>>): string[] {
  const row: ControlDef = CONTROLS[id];
  if (row.flag && !features[row.flag]) return [];
  let keys = [...(row.keys ?? [])];
  if (!row.flag) {
    for (const other of Object.values(CONTROLS) as ControlDef[]) {
      if (other === row || !other.flag || !features[other.flag] || !ctxOverlap(row.ctx, other.ctx)) continue;
      keys = keys.filter((k) => !(other.keys ?? []).includes(k));
    }
  }
  return keys;
}

/** Whether a row is switched on at all: rows without a flag always are, flagged rows follow their feature switch. */
export const controlOn = (id: ControlId, features: Readonly<Record<string, boolean>>): boolean => { const row: ControlDef = CONTROLS[id]; return !row.flag || !!features[row.flag]; };
/** The actions a key means in that mode, in table order (the answer Input acts on). Empty for a reserved or unbound key. */
export function resolveKey(code: string, mode: ControlMode, features: Readonly<Record<string, boolean>>): ControlId[] {
  return (Object.keys(CONTROLS) as ControlId[]).filter((id) => ctxLive((CONTROLS[id] as ControlDef).ctx, mode) && controlKeys(id, features).includes(code));
}

const KEY_NAMES: Record<string, string> = { Period: '.', Comma: ',', Backquote: '`', Space: 'SPACE', Backspace: 'BACKSPACE', Tab: 'TAB', ShiftLeft: 'SHIFT', ShiftRight: 'SHIFT', AltLeft: 'ALT' };
/** The first key of an action as a prompt prints it ("B", ".", "SHIFT"); '' for a row without keys. Prompts and panels use this, so a rebound row never leaves a stale letter on screen. */
export function keyLabel(id: ControlId): string {
  const code = (CONTROLS[id] as ControlDef).keys?.[0]; if (!code) return '';
  return KEY_NAMES[code] ?? code.replace(/^(Key|Digit)/, '').toUpperCase();
}
