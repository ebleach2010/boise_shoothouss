/**
 * The bag (foundation; Builds 3, 5, 6 and 7 put things in it): what MeSnap.bag says I carry, which kind is selected,
 * and the one intent `act item`. The server owns every count. This file never adds or takes anything: it shows what
 * the last snapshot said and asks. A snapshot without a bag (today's server) is an empty bag, and with an empty bag
 * this system writes no HUD field, shows no button and sends nothing.
 */
import { F, INV_KINDS, type Snapshot } from '@dr/shared';
import type { GameCtx, GameSystem, HudSlices } from '../system';

/** What the item bar draws: a count per INV_KINDS entry and the selected entry. The field is absent while the bag is empty. */
export interface BagHud { n: number[]; sel: number }
declare module '../system' { interface HudSlices { bag?: BagHud } }

const NAMES: Record<string, string> = { bandage: 'Bandage', food: 'Food', energy: 'Energy', cigs: 'Cigs', growth: 'Growth', kitCar: 'Car kit', kitMoto: 'Bike kit', kitHeli: 'Heli kit' };
/** What the player reads for an INV_KINDS index. A kind appended to the table later shows under its own id until it gets a name here. */
export const bagName = (kind: number): string => NAMES[INV_KINDS[kind]] ?? INV_KINDS[kind] ?? '';
const MAX_SHOWN = 99; // the bar has room for two digits; the server's caps (economy.bagMax) are far below

class Bag implements GameSystem {
  readonly id = 'bag';
  private n: number[] = INV_KINDS.map(() => 0);
  private sel = -1;      // INV_KINDS index, -1 exactly while the bag is empty
  private alive = false;

  snapshot(g: GameCtx, s: Snapshot) {
    const b: unknown = s.me?.bag;
    for (let i = 0; i < this.n.length; i++) { const c: unknown = Array.isArray(b) ? b[i] : 0; this.n[i] = typeof c === 'number' && c >= 1 ? Math.min(MAX_SHOWN, Math.floor(c)) : 0; }
    if (this.sel < 0 || !this.n[this.sel]) this.sel = this.n.findIndex((c) => c > 0); // nothing selected, or the last one of that kind is gone: the first kind I still have
    const me = s.p.find((p) => p.i === g.you); this.alive = !!me && !!(me.f & F.alive);
  }
  update(g: GameCtx) {
    if (g.pressed('bagNext')) this.step(1);
    if (g.pressed('bagPrev')) this.step(-1);
    if (g.pressed('bagUse') && this.sel >= 0 && this.alive) g.send({ t: 'act', a: 'item', v: this.sel }); // the server decides what happens, and whether
  }
  hud(g: GameCtx, h: HudSlices) {
    const any = this.sel >= 0;
    h.bag = any ? { n: this.n, sel: this.sel } : undefined;
    g.touchButton('bagUse', any ? `USE<br>${bagName(this.sel).toUpperCase()}` : null);
  }
  debug(_g: GameCtx, out: Record<string, unknown>) { out.bag = { n: [...this.n], sel: this.sel }; }
  dispose() { this.n.fill(0); this.sel = -1; this.alive = false; }

  /** Select the next (dir 1) or previous (-1) kind I carry. */
  private step(dir: number) {
    const N = this.n.length; if (this.sel < 0) return;
    for (let k = 1; k < N; k++) { const i = (this.sel + dir * k + N * N) % N; if (this.n[i] > 0) { this.sel = i; return; } }
  }
  /** The item bar was touched on this slot: select it, if I carry any. */
  pick(kind: number) { if (this.n[kind] > 0) this.sel = kind; }
}
export const bag = new Bag();
