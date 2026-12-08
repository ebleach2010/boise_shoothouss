/**
 * Seeded props roll dice for their stock, so one seed costs more triangles than another, and a ceiling that was only
 * measured on the seeds somebody tried is a guess. Here the kit's dice are swapped for loaded ones: every roll the
 * dearest product, every gap the narrowest, and everything in between. `worst` in the catalog has to hold against all
 * of them, and against a run of real seeds as well.
 *
 * (Its own file because vi.mock replaces the module for the whole file; the contract tests use the real dice.)
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const dice = vi.hoisted(() => ({ roll: null as null | (() => number) }));
vi.mock('../src/props/kit', async (orig) => { const k = await orig<typeof import('../src/props/kit')>(); return { ...k, rng: (seed: number) => dice.roll ?? k.rng(seed) }; });

import { CATALOG, NEON_GLYPHS, catalogEntry, liveResources, makeNeonSign, makeShelving, type Prop } from '../src/props';

/* eslint-disable @typescript-eslint/no-explicit-any */
const SEEDED = ['back_bar', 'bar_set', 'shelving', 'fridge', 'shop_set'];
/** loaded dice: one face every time, two faces in turn, and a slow sweep through all of them */
const LOADED: [string, () => () => number][] = [
  ...[0, 0.1, 0.21, 0.29, 0.41, 0.5, 0.61, 0.66, 0.7, 0.81, 0.9, 0.999].map((c): [string, () => () => number] => ['always ' + c, () => () => c]),
  ...[[0, 0.999], [0.999, 0], [0.41, 0.999], [0.999, 0.999, 0], [0.81, 0.999, 0.5]].map((seq): [string, () => () => number] => ['in turn ' + seq.join(' '), () => { let i = 0; return () => seq[i++ % seq.length]; }]),
  ['sweep', () => { let i = 0; return () => ((i++ * 0.137) % 1); }],
];
const cost = (p: Prop<any>) => { const c = { tris: p.tris, draws: p.draws }; p.dispose(); return c; };
afterEach(() => { dice.roll = null; expect(liveResources()).toEqual({ geometries: 0, materials: 0, textures: 0 }); });

describe('seeded props stay inside their worst case whatever the dice say', () => {
  it('every seeded prop states a worst case', () => { for (const id of SEEDED) expect(catalogEntry(id)?.worst, id).toBeTruthy(); });
  for (const id of SEEDED) it(`${id}: loaded dice`, () => {
    const e = catalogEntry(id)!, w = e.worst!; let top = 0, by = '';
    for (const [name, load] of LOADED) for (const p of [w.p, undefined, ...(e.variants ?? [])]) {
      dice.roll = load(); const c = cost(e.make(p)); if (c.tris > top) { top = c.tris; by = name; }
      expect(c.tris, `${id} with dice "${name}"`).toBeLessThanOrEqual(w.maxTris); expect(c.draws).toBeLessThanOrEqual(w.maxDraws);
    }
    // the ceiling is the loaded-dice cost with a little air, not a number far above anything the prop can do
    expect(top, `${id}: dearest dice "${by}" cost ${top}, ceiling ${w.maxTris}`).toBeGreaterThan(w.maxTris * 0.9);
  });
  for (const id of SEEDED) it(`${id}: forty real seeds`, () => {
    const e = catalogEntry(id)!, w = e.worst!;
    for (let s = 0; s < 40; s++) { const seed = s < 30 ? s * 7 + 1 : 2 ** 31 - 1 - s * 99991, c = cost(e.make({ ...w.p, seed })); expect(c.tris, `${id} seed ${seed}`).toBeLessThanOrEqual(w.maxTris); expect(c.draws).toBeLessThanOrEqual(w.maxDraws); }
  });
  it('a shelf of nothing but bottles is turned down: the stock purse holds it near the usual cost', () => {
    const usual = cost(makeShelving({ length: 10 })).tris; dice.roll = () => 0.999; const bottles = cost(makeShelving({ length: 10 })).tris; dice.roll = () => 0.5; const tins = cost(makeShelving({ length: 10 })).tris;
    expect(bottles).toBeLessThan(usual * 1.45); expect(tins).toBeLessThan(usual * 1.45); // without the purse: 2.9x (49 644 bottles) and 1.9x (31 692 tins) of the usual 17 004
    dice.roll = () => 0; const boxes = cost(makeShelving({ length: 10 })).tris; expect(boxes).toBeLessThan(usual); expect(boxes).toBeGreaterThan(usual * 0.4); // and the purse never empties a shelf
  });
});

describe('neon: forty of the dearest glyph is the worst sign there is', () => {
  it('no glyph, forty times over at the finest detail, costs more than the stated worst case', () => {
    const w = catalogEntry('neon')!.worst!; let top = 0, by = '';
    for (const g of NEON_GLYPHS) { const c = cost(makeNeonSign({ text: g.repeat(40), detail: 3, broken: 3, accent: 0xffb030 })); if (c.tris > top) { top = c.tris; by = g; } expect(c.tris, `forty of "${g}"`).toBeLessThanOrEqual(w.maxTris); expect(c.draws).toBeLessThanOrEqual(w.maxDraws); }
    expect(String(w.p.text)).toBe(by.repeat(40)); expect(top).toBeGreaterThan(w.maxTris * 0.9);
  });
  it('a dead letter and an accent pictogram together are the most draw calls, and they are inside the ceiling too', () => {
    const w = catalogEntry('neon')!.worst!, c = cost(makeNeonSign({ text: '8'.repeat(38) + '{burger}{mug}', detail: 3, broken: 3, accent: 0xffb030 })); expect(c.draws).toBe(w.maxDraws); expect(c.tris).toBeLessThanOrEqual(w.maxTris);
  });
});

describe('the catalog does not promise less than it costs', () => {
  it('every worst case is at least as dear as the listed ceiling it sits beside', () => { for (const e of CATALOG) if (e.worst) { expect(e.worst.maxTris, e.id).toBeGreaterThanOrEqual(e.maxTris); expect(e.worst.maxDraws, e.id).toBeGreaterThanOrEqual(e.maxDraws); } });
});
