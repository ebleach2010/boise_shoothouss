/**
 * Migration step C2: the systems' HUD fields in the store. A slice is one field of HudSlices; a write to it tells the
 * subscribers of that field and nobody else, and only when the data really changed. Plus the panel registry App.tsx
 * draws from. (What React does with it runs in a browser: the C2 live run counts the redraws of real panels.)
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { slices, publishSlices, clearSlices, watchSlices, slicesVersion, readSlices, subscribe, emit, getVersion, type SliceKey } from '../src/game/store';
import { CLIENT_SYSTEMS, addPanel, hudPanels, type HudSlot } from '../src/game/system';

const s = slices as Record<string, unknown>;
const K = (...k: string[]) => k as unknown as SliceKey[];
const read = (...k: string[]) => readSlices(k.length ? K(...k) : undefined) as Record<string, unknown>;
/** Counts how often the subscribers of these fields are told. */
const counter = (...k: string[]) => { const c = { n: 0, stop: () => {} }; c.stop = watchSlices(k.length ? K(...k) : undefined, () => { c.n++; }); return c; };
beforeEach(() => { clearSlices(); });

describe('HUD slices', () => {
  it('a write to one slice tells the subscribers of that slice and nobody else', () => {
    s.money = 5; s.stamina = 1; publishSlices();
    const money = counter('money'), stamina = counter('stamina'), both = counter('money', 'stamina'), any = counter(), other = counter('bag');
    s.money = 6; expect(publishSlices()).toEqual(['money']);
    expect([money.n, stamina.n, both.n, any.n, other.n]).toEqual([1, 0, 1, 1, 0]);
    s.stamina = 0.5; expect(publishSlices()).toEqual(['stamina']);
    expect([money.n, stamina.n, both.n, any.n, other.n]).toEqual([1, 1, 2, 2, 0]);
    expect(read('money')).toEqual({ money: 6 }); expect(read('stamina')).toEqual({ stamina: 0.5 });
  });
  it('nobody is told until publishSlices, and nobody when nothing changed', () => {
    const money = counter('money'), any = counter();
    s.money = 5; expect(money.n).toBe(0); expect(read('money')).toEqual({});
    publishSlices(); expect([money.n, any.n]).toEqual([1, 1]);
    for (let i = 0; i < 12; i++) { s.money = 5; expect(publishSlices()).toEqual([]); } // the 12 Hz rewrite of the same number
    expect([money.n, any.n]).toEqual([1, 1]);
  });
  it('compares data, not objects: the same content in a new object is no change, a change inside the old object is one', () => {
    const live = { n: [2, 0, 1], sel: 0 }; s.bag = live; publishSlices();
    const bag = counter('bag');
    s.bag = { n: [2, 0, 1], sel: 0 }; expect(publishSlices()).toEqual([]); expect(bag.n).toBe(0);
    s.bag = live; live.n[2] = 0; expect(publishSlices()).toEqual(['bag']); expect(bag.n).toBe(1); // written in place: still seen
    live.sel = 2; publishSlices(); expect(bag.n).toBe(2);
    (live as Record<string, unknown>).why = 'busy'; publishSlices(); expect(bag.n).toBe(3); // a key more
    s.bag = { n: [2, 0], sel: 2, why: 'busy' }; publishSlices(); expect(bag.n).toBe(4);     // a shorter array
    s.bag = [2, 0]; publishSlices(); expect(bag.n).toBe(5); s.bag = { 0: 2, 1: 0 }; publishSlices(); expect(bag.n).toBe(6); // an array is not an object with the same keys
    s.bag = null; publishSlices(); expect(bag.n).toBe(7); s.bag = 0; publishSlices(); expect(bag.n).toBe(8);
    s.bag = NaN; publishSlices(); expect(bag.n).toBe(9); s.bag = NaN; publishSlices(); expect(bag.n).toBe(9); // NaN equals itself here
  });
  it('what a reader gets is the store\'s own copy: a system writing on does not change it before the next publish', () => {
    const live = { n: [1, 1], sel: 0 }; s.bag = live; publishSlices();
    const seen = read('bag').bag as typeof live; live.n[0] = 9; live.sel = 1;
    expect(seen).toEqual({ n: [1, 1], sel: 0 }); expect(read('bag').bag).toBe(seen); // and the same object until it changes: React can compare by identity
    publishSlices(); expect(read('bag').bag).toEqual({ n: [9, 1], sel: 1 }); expect(read('bag').bag).not.toBe(seen);
  });
  it('a field set to undefined or deleted is a field that is not there, and its subscribers hear of it once', () => {
    s.bag = { n: [1], sel: 0 }; s.money = 3; publishSlices(); const bag = counter('bag'), money = counter('money');
    s.bag = undefined; expect(publishSlices()).toEqual(['bag']); expect('bag' in read()).toBe(false); expect(read()).toEqual({ money: 3 });
    expect(publishSlices()).toEqual([]); delete s.bag; expect(publishSlices()).toEqual([]); expect([bag.n, money.n]).toEqual([1, 0]);
    delete s.money; expect(publishSlices()).toEqual(['money']); expect([bag.n, money.n]).toEqual([1, 1]); expect(read()).toEqual({});
  });
  it('a reader gets the fields it named and no others', () => {
    s.bag = { n: [1], sel: 0 }; s.money = 3; s.stamina = 1; publishSlices();
    expect(Object.keys(read('bag'))).toEqual(['bag']); expect(Object.keys(read('money', 'stamina')).sort()).toEqual(['money', 'stamina']);
    expect(Object.keys(read('wounds'))).toEqual([]); expect(Object.keys(read()).sort()).toEqual(['bag', 'money', 'stamina']); // no list = every field
  });
  it('slicesVersion moves exactly when one of the named fields changed', () => {
    s.money = 1; s.stamina = 1; publishSlices();
    const m0 = slicesVersion(K('money')), st0 = slicesVersion(K('stamina')), both0 = slicesVersion(K('money', 'stamina')), any0 = slicesVersion();
    s.money = 2; publishSlices();
    expect(slicesVersion(K('money'))).not.toBe(m0); expect(slicesVersion(K('stamina'))).toBe(st0); expect(slicesVersion(K('money', 'stamina'))).not.toBe(both0); expect(slicesVersion()).not.toBe(any0);
    const m1 = slicesVersion(K('money')), any1 = slicesVersion(); s.money = 2; publishSlices(); expect(slicesVersion(K('money'))).toBe(m1); expect(slicesVersion()).toBe(any1);
  });
  it('one publish tells a subscriber once, however many of its fields changed; an unsubscribed one hears nothing more', () => {
    const both = counter('money', 'stamina'), any = counter();
    s.money = 1; s.stamina = 1; s.bag = 1; expect(publishSlices().sort()).toEqual(['bag', 'money', 'stamina']); expect([both.n, any.n]).toEqual([1, 1]);
    both.stop(); any.stop(); s.money = 2; s.stamina = 2; publishSlices(); expect([both.n, any.n]).toEqual([1, 1]);
  });
  it('the end of a match empties every field and tells whoever showed one', () => {
    s.bag = { n: [1], sel: 0 }; s.money = 3; publishSlices(); const bag = counter('bag'), money = counter('money'), other = counter('wounds');
    clearSlices(); expect(Object.keys(s)).toEqual([]); expect(read()).toEqual({}); expect([bag.n, money.n, other.n]).toEqual([1, 1, 0]);
    clearSlices(); expect([bag.n, money.n]).toEqual([1, 1]);
  });
  it('the v1 HUD and the slices do not wake each other', () => {
    let v1 = 0; const stop = subscribe(() => { v1++; }); const bag = counter('bag'), any = counter(); const ver = getVersion();
    s.bag = 1; publishSlices(); expect(v1).toBe(0); expect(getVersion()).toBe(ver);
    emit(); emit(); expect(v1).toBe(2); expect([bag.n, any.n]).toEqual([1, 1]); stop();
  });
});

describe('HUD panel registry', () => {
  const view = () => null;
  it('panels come back in CLIENT_SYSTEMS order within each region, whatever order they registered in', () => {
    const plan: [typeof CLIENT_SYSTEMS[number], HudSlot][] = [['replay', 'full'], ['economy', 'top'], ['wounds', 'left'], ['effects', 'full'], ['lighting', 'top'], ['movement', 'left'], ['interact', 'center'], ['heli', 'right'], ['seats', 'right'], ['scenes', 'top'], ['effects', 'left']];
    for (const [id, slot] of plan.slice(0, 10)) addPanel({ id, slot, view });
    expect(() => addPanel({ id: plan[10][0], slot: plan[10][1], view })).toThrow('panel registered twice: effects'); // one panel per system, whatever the region
    expect(hudPanels('top').map((p) => p.id)).toEqual(['lighting', 'economy', 'scenes']); expect(hudPanels('left').map((p) => p.id)).toEqual(['movement', 'wounds']);
    expect(hudPanels('right').map((p) => p.id)).toEqual(['heli', 'seats']); expect(hudPanels('full').map((p) => p.id)).toEqual(['effects', 'replay']);
    expect(hudPanels('center').map((p) => p.id)).toEqual(['interact']); expect(hudPanels('bottom')).toEqual([]);
    const all = hudPanels().map((p) => p.id); expect(all).toEqual(CLIENT_SYSTEMS.filter((id) => all.includes(id)));
  });
  it('keeps what a panel says it reads; a panel that says nothing reads everything', () => {
    addPanel({ id: 'items', slot: 'center', view, reads: K('bag') });
    expect(hudPanels('center').find((p) => p.id === 'items')!.reads).toEqual(['bag']); expect(hudPanels('center').find((p) => p.id === 'interact')!.reads).toBeUndefined();
  });
});
