/**
 * The one table of controls (owner: integrator). A system never listens to the keyboard or the mouse itself: it names
 * an action from this table and asks GameCtx.pressed / held (client/src/game/system.ts). Migration step C1 makes
 * Input.ts read the table; until then Input.ts binds the build-0 rows by hand, exactly as listed, and nothing reads
 * the rest. A build that needs a control it does not find here asks the integrator for a row; it does not edit Input.ts.
 *
 *   keys   KeyboardEvent.code values       mouse  button index       touch  label of the on-screen button
 *   ctx    where the action is live: 'foot', 'vehicle' (any seat), 'drive' (seat 0 on wheels), 'fly' (pilot), 'any'
 *   build  0 = bound today; n = the build that first uses it
 *   flag   the row is live only while that CONFIG.features switch is on, and then it OWNS its keys: Input takes them
 *          away from every other row (sprint takes Shift from sneak, which keeps C)
 * Reserved outside the table: W A S D and the arrows (stick / throttle / steer / collective and pedals), Digit1-7 and
 * the wheel (weapon select; throttle limit while driving), mouse motion (look, or the cyclic: GameCtx.lookDelta).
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
  brake:    { keys: ['Space'], touch: 'BRAKE', ctx: 'drive', build: 0 },
  scores:   { keys: ['Tab'], ctx: 'any', build: 0 },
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
