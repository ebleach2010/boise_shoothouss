/**
 * Migration step C2: the bag system and its item bar. Fake snapshots in, the HUD field and the intents out. The
 * server in this tree sends no bag, so nothing here can be seen live yet: the C2 browser run feeds the same shapes
 * through the real network layer.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { F, INV_KINDS, type ClientMsg, type MeSnap, type PSnap, type Snapshot } from '@dr/shared';
import { hudPanels, type GameCtx, type HudSlices } from '../src/game/system';
import { bag, bagName, type BagHud } from '../src/game/systems/bag';
import { slices, publishSlices, clearSlices, readSlices, watchSlices } from '../src/game/store';
import { CONTROLS, keyLabel, type ControlId } from '../src/config/controls';
import '../src/ui/panels/bag';

/** A GameCtx as far as the bag uses it: my id, the keys pressed this frame, what was sent, which touch button was asked for. */
function ctx() {
  const down = new Set<ControlId>(); const sent: ClientMsg[] = []; const buttons: [ControlId, string | null][] = [];
  const g = { you: 3, pressed: (a: ControlId) => down.has(a), send: (m: ClientMsg) => { sent.push(m); }, touchButton: (a: ControlId, label: string | null) => { buttons.push([a, label]); } } as unknown as GameCtx;
  /** One frame with these keys going down. */
  const frame = (...keys: ControlId[]) => { down.clear(); for (const k of keys) down.add(k); bag.update!(g); down.clear(); };
  return { g, sent, buttons, frame };
}
const me = (alive = true): PSnap => ({ i: 3, f: alive ? F.alive | F.connected : F.connected } as PSnap);
/** A per-recipient snapshot as protocol.ts defines it: my private block with a count per INV_KINDS entry. */
const snap = (bagCounts?: unknown, alive = true): Snapshot => ({ t: 'snap', time: 0, p: [{ i: 1, f: F.alive } as PSnap, me(alive)], v: [], pr: [], tk: 1, ...(bagCounts === undefined ? {} : { me: { bag: bagCounts } as MeSnap }) });
const hudOf = (g: GameCtx): BagHud | undefined => { const h: HudSlices = {}; bag.hud!(g, h); return h.bag; };
const kind = (k: (typeof INV_KINDS)[number]) => INV_KINDS.indexOf(k);
beforeEach(() => { bag.dispose!({} as GameCtx); clearSlices(); });

describe('bag system: snapshots in, HUD field out', () => {
  it('no private block, no bag in it, or an empty bag: no HUD field, no button, nothing sent, whatever is pressed', () => {
    for (const s of [snap(), { ...snap(), me: {} }, snap([]), snap([0, 0, 0, 0, 0, 0, 0, 0])] as Snapshot[]) {
      const { g, sent, buttons, frame } = ctx(); bag.snapshot!(g, s);
      frame('bagUse', 'bagNext', 'bagPrev'); const h: HudSlices = {}; bag.hud!(g, h);
      expect(h.bag).toBeUndefined(); expect(sent).toEqual([]); expect(buttons).toEqual([['bagUse', null]]);
    }
  });
  it('reads MeSnap.bag as a count per INV_KINDS entry and selects the first kind I carry', () => {
    const { g } = ctx(); bag.snapshot!(g, snap([0, 2, 0, 1, 0, 1, 0, 0]));
    expect(hudOf(g)).toEqual({ n: [0, 2, 0, 1, 0, 1, 0, 0], sel: kind('food') });
    expect(hudOf(g)!.n.length).toBe(INV_KINDS.length);
  });
  it('a shorter list means zero for the rest, a longer one is cut, and junk counts are nothing', () => {
    const { g } = ctx();
    bag.snapshot!(g, snap([1, 0, 3])); expect(hudOf(g)).toEqual({ n: [1, 0, 3, 0, 0, 0, 0, 0], sel: 0 });
    bag.snapshot!(g, snap([0, 0, 0, 0, 0, 0, 0, 2, 7, 7])); expect(hudOf(g)).toEqual({ n: [0, 0, 0, 0, 0, 0, 0, 2], sel: 7 });
    bag.snapshot!(g, snap([-1, NaN, '4', null, 2.9, 1e9, 0.5, Infinity])); expect(hudOf(g)).toEqual({ n: [0, 0, 0, 0, 2, 99, 0, 99], sel: 7 }); // kind 7 was selected and is still there
    for (const junk of ['22222222', 5, { 0: 3 }, null]) { bag.snapshot!(g, snap(junk)); expect(hudOf(g)).toBeUndefined(); }
  });
  it('does not write into the snapshot it was given', () => {
    const { g, frame } = ctx(); const s = snap([1, 2, 3]); const before = JSON.stringify(s);
    bag.snapshot!(g, s); frame('bagNext'); frame('bagUse'); hudOf(g); expect(JSON.stringify(s)).toBe(before);
  });
  it('the selection stays on its kind while I have one, and moves to the first kind left when it runs out', () => {
    const { g, frame } = ctx(); bag.snapshot!(g, snap([2, 0, 1, 0, 0, 1])); frame('bagNext'); expect(hudOf(g)!.sel).toBe(kind('energy'));
    bag.snapshot!(g, snap([2, 0, 1, 0, 0, 4])); expect(hudOf(g)!.sel).toBe(kind('energy'));           // counts changed around it
    bag.snapshot!(g, snap([2, 0, 0, 0, 0, 4])); expect(hudOf(g)!.sel).toBe(kind('bandage'));          // drank the last one
    bag.snapshot!(g, snap([0, 0, 0, 0, 0, 4])); expect(hudOf(g)!.sel).toBe(kind('kitCar'));
    bag.snapshot!(g, snap()); expect(hudOf(g)).toBeUndefined();                                       // and gone
    bag.snapshot!(g, snap([0, 0, 0, 1])); expect(hudOf(g)).toEqual({ n: [0, 0, 0, 1, 0, 0, 0, 0], sel: kind('cigs') });
  });
});

describe('bag system: the controls table in, intents out', () => {
  it('bagNext and bagPrev walk the kinds I carry, skip the empty ones and wrap', () => {
    const { g, frame, sent } = ctx(); bag.snapshot!(g, snap([2, 0, 1, 0, 0, 1])); const seen: number[] = [];
    for (let i = 0; i < 4; i++) { frame('bagNext'); seen.push(hudOf(g)!.sel); } expect(seen).toEqual([2, 5, 0, 2]);
    seen.length = 0; for (let i = 0; i < 4; i++) { frame('bagPrev'); seen.push(hudOf(g)!.sel); } expect(seen).toEqual([0, 5, 2, 0]);
    bag.snapshot!(g, snap([0, 0, 0, 3])); frame('bagNext'); frame('bagPrev'); expect(hudOf(g)!.sel).toBe(3); // one kind: nowhere to go
    expect(sent).toEqual([]); // selecting is the client's own business
  });
  it('bagUse sends `act item` with the selected INV_KINDS index, once per press', () => {
    const { g, frame, sent } = ctx(); bag.snapshot!(g, snap([2, 0, 1, 0, 0, 1]));
    frame('bagUse'); expect(sent).toEqual([{ t: 'act', a: 'item', v: kind('bandage') }]);
    frame(); frame(); expect(sent.length).toBe(1);                                         // the key is still down, the press was one frame
    frame('bagNext'); frame('bagNext'); frame('bagUse'); expect(sent[1]).toEqual({ t: 'act', a: 'item', v: kind('kitCar') });
    frame('bagPrev', 'bagUse'); expect(sent[2]).toEqual({ t: 'act', a: 'item', v: kind('energy') }); // both in one frame: select first, then use
    expect(sent.every((m) => m.t === 'act' && m.a === 'item' && m.w === undefined)).toBe(true);
  });
  it('never changes a count itself: after a use the bag shows what the last snapshot said until the server says otherwise', () => {
    const { g, frame } = ctx(); bag.snapshot!(g, snap([2])); frame('bagUse'); frame('bagUse'); frame('bagUse');
    expect(hudOf(g)).toEqual({ n: [2, 0, 0, 0, 0, 0, 0, 0], sel: 0 });
    bag.snapshot!(g, snap([1])); expect(hudOf(g)!.n[0]).toBe(1);
  });
  it('the dead ask for nothing', () => {
    const { g, frame, sent } = ctx(); bag.snapshot!(g, snap([2], false)); frame('bagUse'); expect(sent).toEqual([]);
    expect(hudOf(g)).toEqual({ n: [2, 0, 0, 0, 0, 0, 0, 0], sel: 0 }); // still shown: I keep it for the respawn if the server says so
    bag.snapshot!(g, snap([2], true)); frame('bagUse'); expect(sent.length).toBe(1);
    bag.snapshot!(g, { ...snap([2]), p: [] }); frame('bagUse'); expect(sent.length).toBe(1); // I am not in the snapshot at all
  });
  it('a tap on a slot selects that kind, if I carry it', () => {
    const { g, frame, sent } = ctx(); bag.snapshot!(g, snap([2, 0, 1]));
    bag.pick(kind('energy')); expect(hudOf(g)!.sel).toBe(kind('energy')); bag.pick(kind('food')); bag.pick(99); bag.pick(-1); expect(hudOf(g)!.sel).toBe(kind('energy'));
    frame('bagUse'); expect(sent).toEqual([{ t: 'act', a: 'item', v: kind('energy') }]);
  });
  it('asks for the on-screen USE button with the selected item\'s name, and takes it back when the bag is empty', () => {
    const { g, frame, buttons } = ctx(); bag.snapshot!(g, snap([2, 0, 0, 0, 0, 0, 1])); hudOf(g); frame('bagNext'); hudOf(g); bag.snapshot!(g, snap()); hudOf(g);
    expect(buttons).toEqual([['bagUse', 'USE<br>BANDAGE'], ['bagUse', 'USE<br>BIKE KIT'], ['bagUse', null]]);
    expect(CONTROLS.bagUse.touch).toBe('ITEM'); expect(CONTROLS.bagUse.build).toBeGreaterThan(0); // a v2 row: its button only exists while a system asks for it
  });
  it('reports itself for debugState and the debug overlay, and forgets everything when the match ends', () => {
    const { g, frame } = ctx(); bag.snapshot!(g, snap([2, 0, 1])); frame('bagNext');
    const out: Record<string, unknown> = {}; bag.debug!(g, out); expect(out).toEqual({ bag: { n: [2, 0, 1, 0, 0, 0, 0, 0], sel: 2 } });
    bag.dispose!(g); expect(hudOf(g)).toBeUndefined(); const after: Record<string, unknown> = {}; bag.debug!(g, after); expect(after).toEqual({ bag: { n: [0, 0, 0, 0, 0, 0, 0, 0], sel: -1 } });
  });
  it('every kind the protocol knows has a name a player can read', () => {
    for (let i = 0; i < INV_KINDS.length; i++) { expect(bagName(i)).toMatch(/^[A-Z][a-z]+( [a-z]+)?$/); expect(bagName(i)).not.toBe(INV_KINDS[i]); }
    expect(bagName(INV_KINDS.length)).toBe('');
  });
});

describe('bag: through the store to the item bar', () => {
  const panel = () => hudPanels('bottom').find((p) => p.id === 'bag')!;
  const draw = (hud: HudSlices) => renderToStaticMarkup(createElement(panel().view, { hud }));
  /** What Game does about 12 times a second: the `hud` hook into the store's object, then publish. */
  const tick = (g: GameCtx) => { bag.hud!(g, slices); return publishSlices(); };
  it('the panel is registered for the region beside the weapon block and reads the bag field only', () => {
    expect(panel().slot).toBe('bottom'); expect(panel().reads).toEqual(['bag']);
  });
  it('the 12 Hz refresh tells the panel only when the bag changed, and an empty bag is no field at all', () => {
    const { g, frame } = ctx(); let told = 0; const stop = watchSlices(panel().reads, () => { told++; });
    bag.snapshot!(g, snap()); for (let i = 0; i < 5; i++) expect(tick(g)).toEqual([]); expect(told).toBe(0); expect(readSlices(panel().reads)).toEqual({});
    bag.snapshot!(g, snap([2, 0, 1])); expect(tick(g)).toEqual(['bag']); for (let i = 0; i < 12; i++) { bag.snapshot!(g, snap([2, 0, 1])); expect(tick(g)).toEqual([]); } expect(told).toBe(1);
    frame('bagNext'); expect(tick(g)).toEqual(['bag']); expect(told).toBe(2); expect(readSlices(panel().reads)).toEqual({ bag: { n: [2, 0, 1, 0, 0, 0, 0, 0], sel: 2 } });
    bag.snapshot!(g, snap([2, 0, 0])); tick(g); expect(told).toBe(3); bag.snapshot!(g, snap([])); expect(tick(g)).toEqual(['bag']); expect(told).toBe(4); expect(readSlices(panel().reads)).toEqual({});
    stop();
  });
  it('draws nothing at all without a bag field', () => { expect(draw({})).toBe(''); expect(draw({ bag: undefined })).toBe(''); });
  it('draws one slot per kind with its count, marks what I carry and what is selected, and prints the keys of the controls table', () => {
    const { g } = ctx(); bag.snapshot!(g, snap([2, 0, 1, 0, 0, 1])); bag.pick(kind('energy')); tick(g);
    const html = draw(readSlices(panel().reads)); const slots = [...html.matchAll(/<div class="(bag-slot[^"]*)" data-kind="(\w+)">([^<]*)<small>([^<]*)<\/small><\/div>/g)].map((m) => [m[2], m[1], m[3], m[4]]);
    expect(slots).toEqual([
      ['bandage', 'bag-slot own', '2', 'Bandage'], ['food', 'bag-slot', '–', 'Food'], ['energy', 'bag-slot own cur', '1', 'Energy'], ['cigs', 'bag-slot', '–', 'Cigs'],
      ['growth', 'bag-slot', '–', 'Growth'], ['kitCar', 'bag-slot own', '1', 'Car kit'], ['kitMoto', 'bag-slot', '–', 'Bike kit'], ['kitHeli', 'bag-slot', '–', 'Heli kit']]);
    expect(html).toContain(`[${keyLabel('bagUse')}] USE ENERGY`); expect(html).toContain(`[${keyLabel('bagPrev')}] [${keyLabel('bagNext')}] SWITCH`);
    expect([keyLabel('bagUse'), keyLabel('bagPrev'), keyLabel('bagNext')]).toEqual(['B', ',', '.']);
  });
  it('with one kind in the bag there is nothing to switch to, and the bar does not offer it', () => {
    const html = draw({ bag: { n: [0, 0, 0, 3, 0, 0, 0, 0], sel: 3 } }); expect(html).toContain('[B] USE CIGS'); expect(html).not.toContain('SWITCH');
  });
});
