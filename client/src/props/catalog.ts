/**
 * Everything the prop kit can build, in one table: the viewer (client/props.html), the contact-sheet tool
 * (tools/capture/props.mjs) and the unit tests (client/test/props.test.ts) all walk it, so a new prop added here is
 * shown, photographed and budget-checked without touching any of them.
 *
 * maxTris / maxDraws are ceilings for the default parameters and every listed variant AS LISTED (default seed), with
 * every part visible, set about 10% over what renderer.info measured (tools/capture/props.mjs prints the table); the
 * tests fail if a factory exceeds them. A prop whose cost follows a parameter or a seed also lists `worst`: the most
 * expensive LEGAL parameters (every factory clamps its inputs) and a ceiling that holds for those with ANY seed.
 * Seeded props roll dice for their stock, so `worst` is not the dearest seed somebody found: it is what loaded dice
 * cost (every gap the narrowest, every product the dearest; client/test/props.worst.test.ts), with 1% of air.
 * What a parameter costs, measured:
 *   bar_counter   +37 triangles per metre of length (1.6 .. 14 m)                         draws never change
 *   back_bar      +1 800 per metre: it is all bottles (4 250 at 3.2 m, 23 600 at 14 m); loaded dice: 2 060 per metre
 *   bar_set       counter + back bar + 332 per stool + 232 per table + 180 per pendant (one per 1.3 m)
 *   shelving      +1 700 per metre two-sided, +870 one-sided (1 .. 10 m); the stock purse in shop.ts holds any seed
 *                 under 23 750 at 10 m (without it, dice that roll only bottles cost 49 600)
 *   fridge        +1 500 per door (1 .. 5); +2 000 if every slot holds a bottle
 *   shop_set      2 two-sided shelves + 1 one-sided + a 3-door fridge + the checkout: 16 700 as built, 23 700 at most
 *   gas_station   +636 per pump; pumps per island follow the width: 1 under 12 m, 2 at 12, 3 from 17, 4 at 24
 *   canopy        248, or 328 from 17 m wide (two more columns); depth and headroom cost nothing
 *   neon          per glyph (40 at most): 170 on average, 450 for an "8", the dearest; detail 0 is a quarter to a
 *                 third less, detail 2 about 40% more (630 for an "8"). A dead letter or an accent colour is one more draw each.
 *   fascia        +22 per metre, +60 per metre with an awning (0.8 .. 60 m)
 *   fields        triangles = instances x the single prop; draws do not grow with the count (that is the point)
 * Dropped weapons are twice the weapon module's own model (the lit rim is a second hull), so their ceiling follows it.
 */
import type { Prop } from './kit';
import { WEAPON_ORDER } from '@dr/shared';
import { ITEM_INFO, ITEM_KINDS, makeBeacon, makeBeaconField, makeItem, makeItemField } from './items';
import { makeCrate } from './crate';
import { makeDroppedWeapon } from './dropped';
import { makeBackBar, makeBarCounter, makeBarSet, makeCanopy, makeCheckout, makeFridge, makeFuelPump, makeGasStation, makeKiosk, makePendantLamp, makePriceTotem, makeShelving, makeShopSet, makeStool, makeTable } from './shop';
import { makeFascia, makeNeonSign, makeStreetlamp, makeStreetlampField } from './signs';
import { makeBandageRing, makeBleedIndicator, makeDeployRefused, makeExposureMarker, makePriceTag, makePrompt, makeSeatPrompt } from './billboards';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Params = Record<string, any>;
export interface CatalogEntry {
  id: string; set: 'item' | 'crate' | 'weapon' | 'beacon' | 'shop' | 'sign' | 'lamp' | 'billboard';
  what: string; make: (p?: Params) => Prop<any>; anchors: string[]; maxTris: number; maxDraws: number;
  /** parameter sets worth looking at (the viewer and the sheets use them; the tests build every one) */
  variants?: Params[];
  /** the most expensive legal parameters and their own ceiling */
  worst?: { p: Params; maxTris: number; maxDraws: number };
}
const ODD_ANCHORS: Partial<Record<(typeof ITEM_KINDS)[number], string[]>> = { growth: ['needle'], energy: ['mouth'], beer: ['mouth'], liquor: ['mouth'], cigarette: ['ember'], lighter: ['flame'], knife: ['tip'], knife_stuck: ['tip'], deploy_car: ['icon'], deploy_motorcycle: ['icon'], deploy_helicopter: ['icon'] };
/** draw calls of one loose item: one, plus its live parts (ember, flame; hologram and its cone) */
const itemDraws = (k: string) => (k.startsWith('deploy') ? 3 : k === 'cigarette' || k === 'lighter' ? 2 : 1);
const faces = (n: number) => Array.from({ length: n }, (_, f) => ['pump_' + f, 'nozzle_' + f, 'stop_' + f]).flat();
const DEAREST = '8'.repeat(40); // a neon sign is 40 glyphs at most and no glyph bends more tube than an 8 (two closed loops)

// ---- populated fields, so the instanced paths are shown and budget-checked like everything else
/** 30 lamps down both sides of a 14 m street, 12 m apart; every fifth is failing */
function lampStreet(p?: Params) { const f = makeStreetlampField({ max: 32, ...p }); for (let i = 0; i < 30; i++) f.add(i % 2 ? 7 : -7, 0, 84 - Math.floor(i / 2) * 12, i % 2 ? -Math.PI / 2 : Math.PI / 2, { flicker: i % 5 === 4 ? 0.6 : 0, seed: i }); f.update(0); return f; }
/** every item kind twice on a 0.45 m grid */
function itemYard() { const f = makeItemField({ max: 8 }); ITEM_KINDS.forEach((k, i) => { for (let j = 0; j < 2; j++) f.add(k, ((i % 8) - 3.5) * 0.45, 0, (Math.floor(i / 8) * 2 + j - 2.5) * 0.45, i * 0.7 + j); }); f.update(0); return f; }
/** one beacon per item kind, in its colour and cap */
function beaconYard(p?: Params) { const f = makeBeaconField({ max: 8 }); ITEM_KINDS.forEach((k, i) => f.add(((i % 8) - 3.5) * 2.2, 0, (Math.floor(i / 8) - 1) * 2.4, ITEM_INFO[k].accent, 1, ITEM_INFO[k].beacon)); f.update({ t: 0, viewerHeight: p?.viewerHeight }); return f; }

export const CATALOG: CatalogEntry[] = [
  ...ITEM_KINDS.map((k): CatalogEntry => ({ id: k, set: 'item', what: ITEM_INFO[k].what, make: (p) => makeItem(k, p), anchors: ['grip', 'top', ...(ODD_ANCHORS[k] ?? [])], maxTris: ITEM_INFO[k].maxTris, maxDraws: itemDraws(k) })),
  { id: 'item_field', set: 'item', what: 'instanced items: all 22 kinds twice, one draw per kind and live part', make: () => itemYard(), anchors: [], maxTris: 13400, maxDraws: 30 },
  { id: 'beacon', set: 'beacon', what: 'pickup beacon: light column, ground ring, cap shaped by the kind of loot; sized by the viewer', make: (p) => makeBeacon(p), anchors: ['top'], maxTris: 170, maxDraws: 1,
    variants: [{ viewerHeight: 0.15 }, { viewerHeight: 20 }, { style: 1, color: 0xffdc1e }, { style: 2, color: 0x34ff4a }, { style: 3, color: 0xff7e22 }, { style: 4, color: 0x4aa8ff }] },
  { id: 'beacon_field', set: 'beacon', what: 'instanced beacons: one per item kind, one draw per colour and cap', make: (p) => beaconYard(p), anchors: [], maxTris: 2640, maxDraws: 13, variants: [{ viewerHeight: 0.15 }, { viewerHeight: 20 }] },
  { id: 'crate', set: 'crate', what: 'loot crate: closed / opening / open by rarity / looted', make: (p) => makeCrate(p), anchors: ['item', 'top', 'open', 'light'], maxTris: 650, maxDraws: 8,
    variants: [{ lid: 0 }, { lid: 0.35, rarity: 'common' }, { lid: 0.7, rarity: 'common' }, { lid: 1, rarity: 'common' }, { lid: 1, rarity: 'rare' }, { lid: 1, rarity: 'veryRare' }, { looted: true }] },
  ...WEAPON_ORDER.map((w): CatalogEntry => ({ id: 'dropped_' + w, set: 'weapon', what: `dropped ${w}: the character's weapon model on its side with a lit rim`, make: (p) => makeDroppedWeapon(w, p), anchors: ['grip', 'muzzle', 'top'], maxTris: 3400, maxDraws: 9 })),
  // ---- shop kit (real-world metres; counters face +Z)
  { id: 'bar_counter', set: 'shop', what: 'bar counter with a three-tap tower, foot rail, under-lit front', make: (p) => makeBarCounter(p), anchors: ['serve', 'customer', 'item', 'tag', 'tap', 'light_bar'], maxTris: 730, maxDraws: 7, worst: { p: { length: 14 }, maxTris: 1150, maxDraws: 7 } },
  { id: 'back_bar', set: 'shop', what: 'back bar: lit panel, LED shelves, bottles, menu board', make: (p) => makeBackBar(p), anchors: ['light_back'], maxTris: 4680, maxDraws: 6, worst: { p: { length: 14 }, maxTris: 29150, maxDraws: 6 } },
  { id: 'stool', set: 'shop', what: 'bar stool', make: (p) => makeStool(p), anchors: ['seat'], maxTris: 370, maxDraws: 2 },
  { id: 'table', set: 'shop', what: 'small round table with a candle', make: (p) => makeTable(p), anchors: ['table', 'candle'], maxTris: 260, maxDraws: 3 },
  { id: 'pendant', set: 'shop', what: 'hanging lamp (origin at the ceiling)', make: (p) => makePendantLamp(p), anchors: ['lamp'], maxTris: 200, maxDraws: 4 },
  { id: 'bar_set', set: 'shop', what: 'whole bar: counter, back bar, stools, tables, pendant lamps', make: (p) => makeBarSet(p), anchors: ['serve', 'customer', 'item', 'tag', 'tap', 'light_bar', 'light_back', 'lamp_0', 'seat_0', 'table_0'], maxTris: 15380, maxDraws: 13,
    variants: [{ length: 6, stools: 7, tables: 3 }], worst: { p: { length: 14, stools: 16, tables: 8, ceiling: 8 }, maxTris: 39450, maxDraws: 13 } },
  { id: 'shelving', set: 'shop', what: 'stocked retail shelving (one- or two-sided)', make: (p) => makeShelving(p), anchors: ['item', 'customer'], maxTris: 4720, maxDraws: 4, variants: [{ sides: 1, length: 3 }], worst: { p: { length: 10 }, maxTris: 23750, maxDraws: 4 } },
  { id: 'fridge', set: 'shop', what: 'glowing glass-door drinks fridge', make: (p) => makeFridge(p), anchors: ['item', 'customer', 'light'], maxTris: 5230, maxDraws: 7, variants: [{ doors: 3 }], worst: { p: { doors: 5 }, maxTris: 10320, maxDraws: 7 } },
  { id: 'checkout', set: 'shop', what: 'checkout: register, card reader, hot-food case, menu board', make: (p) => makeCheckout(p), anchors: ['serve', 'customer', 'item', 'tag', 'reader', 'menu', 'light_till'], maxTris: 730, maxDraws: 10, worst: { p: { length: 6 }, maxTris: 730, maxDraws: 10 } },
  { id: 'shop_set', set: 'shop', what: 'whole shop: checkout, shelving, fridge', make: (p) => makeShopSet(p), anchors: ['serve', 'customer', 'item', 'tag', 'reader', 'menu', 'fridge_item', 'crate_0', 'crate_1', 'light_till', 'light_fridge', 'light_0', 'light_1'], maxTris: 18390, maxDraws: 12,
    worst: { p: {}, maxTris: 23750, maxDraws: 12 } }, // no size parameter: the worst case is the seed
  { id: 'fuel_pump', set: 'shop', what: 'two-sided fuel pump; driver, nozzle and vehicle anchors for both faces', make: (p) => makeFuelPump(p), anchors: faces(2), maxTris: 700, maxDraws: 6 },
  { id: 'canopy', set: 'shop', what: 'forecourt canopy with a lit underside', make: (p) => makeCanopy(p), anchors: ['lamp_0', 'lamp_5'], maxTris: 280, maxDraws: 6, worst: { p: { width: 24, depth: 20, clear: 12 }, maxTris: 360, maxDraws: 6 } },
  { id: 'price_totem', set: 'shop', what: 'roadside price sign, invented prices', make: (p) => makePriceTotem(p), anchors: ['totem'], maxTris: 90, maxDraws: 3, variants: [{ name: 'FUEL', prices: [2.99, 3.29, 3.59] }] },
  { id: 'kiosk', set: 'shop', what: 'pay kiosk with a serving hatch', make: (p) => makeKiosk(p), anchors: ['serve', 'customer', 'item', 'tag', 'light_in', 'light_soffit_0', 'light_soffit_1'], maxTris: 890, maxDraws: 9 },
  { id: 'gas_station', set: 'shop', what: 'whole forecourt: canopy, two islands of pumps, three lanes, kiosk, price totem', make: (p) => makeGasStation(p), anchors: ['serve', 'customer', 'item', 'tag', ...faces(8), 'lamp_0', 'lamp_5', 'light_in', 'totem', 'crate_0'], maxTris: 4620, maxDraws: 15,
    worst: { p: { width: 24, depth: 20, clear: 12 }, maxTris: 7500, maxDraws: 15 } },
  // ---- signage and street lighting
  { id: 'neon', set: 'sign', what: 'neon tube sign from text and {pictograms}', make: (p) => makeNeonSign(p), anchors: ['light'], maxTris: 1510, maxDraws: 5,
    variants: [{ text: 'BAR', color: 0xff3a5a }, { text: 'OPEN', color: 0x3ae0ff }, { text: 'EATS', color: 0xffb030 }, { text: 'LIQUOR', color: 0xff4a3a, broken: 3 }, { text: 'GAS', color: 0x7dff5a }, { text: '24H', color: 0xffe14a }, { text: 'BAR {mug}', color: 0xff3a5a, accent: 0xffb030 }, { text: '{burger} EATS', color: 0xffb030, accent: 0xff4a3a }, { text: '{glass}', color: 0xc86bff, size: 0.8 }, { text: '{arrow} {bottle}', color: 0x3ae0ff, accent: 0x7dff5a }],
    worst: { p: { text: DEAREST, detail: 2, broken: 3, accent: 0xffb030 }, maxTris: 25400, maxDraws: 6 } },
  { id: 'fascia', set: 'sign', what: 'lit shop fascia sized to a storefront, optional awning', make: (p) => makeFascia(p), anchors: ['sign', 'light_0'], maxTris: 780, maxDraws: 4,
    variants: [{ width: 6, text: 'BAR & GRILL', bg: 0x7a1c1c }, { width: 8, text: 'MARKET', bg: 0x1e5a30, awning: true }, { width: 4, text: 'LIQUOR', bg: 0x1c2c5a, color: 0xffe14a, awning: true, stripe: 0xffe14a }], worst: { p: { width: 60, awning: true }, maxTris: 5410, maxDraws: 4 } },
  { id: 'lamp_post', set: 'lamp', what: 'sidewalk post-top lantern, 4.2 m', make: (p) => makeStreetlamp({ ...p, style: 'post' }), anchors: ['lamp', 'pool'], maxTris: 750, maxDraws: 4 },
  { id: 'lamp_arm', set: 'lamp', what: 'roadway mast with an LED head, 8 m', make: (p) => makeStreetlamp({ ...p, style: 'arm' }), anchors: ['lamp', 'pool'], maxTris: 520, maxDraws: 4 },
  { id: 'lamp_field', set: 'lamp', what: 'instanced streetlamps: 30 of one style in four draw calls', make: (p) => lampStreet(p), anchors: ['lamp_0', 'pool_0', 'lamp_29', 'pool_29'], maxTris: 22310, maxDraws: 4, variants: [{ style: 'arm' }] },
  // ---- world-space UI (sprites; pass { camera, ownerHeight } to update). Depth-tested ones draw an occlusion probe point too.
  { id: 'bb_exposure', set: 'billboard', what: '"!" exposure marker', make: () => makeExposureMarker(), anchors: [], maxTris: 2, maxDraws: 2 },
  { id: 'bb_prompt', set: 'billboard', what: 'interaction prompt', make: (p) => makePrompt({ key: 'E', text: 'BUY BEER', price: 20, ...p }), anchors: [], maxTris: 2, maxDraws: 1, variants: [{ afford: false }, { text: 'OPEN CRATE', price: null }] },
  { id: 'bb_seat', set: 'billboard', what: 'seat prompt', make: (p) => makeSeatPrompt({ key: 'F', seat: 'GUNNER', ...p }), anchors: [], maxTris: 2, maxDraws: 1 },
  { id: 'bb_bandage', set: 'billboard', what: 'bandage progress ring with seconds left', make: (p) => makeBandageRing(p), anchors: [], maxTris: 2, maxDraws: 1 },
  { id: 'bb_bleed', set: 'billboard', what: 'bleeding indicator', make: () => makeBleedIndicator(), anchors: [], maxTris: 2, maxDraws: 2 },
  { id: 'bb_price', set: 'billboard', what: 'price tag (stand it on a counter\'s tag anchor)', make: (p) => makePriceTag({ price: 20, label: 'BEER', ...p }), anchors: [], maxTris: 2, maxDraws: 2 },
  { id: 'bb_refused', set: 'billboard', what: 'deploy-refused cross', make: (p) => makeDeployRefused({ text: 'NO ROOM', ...p }), anchors: [], maxTris: 2, maxDraws: 1 },
];
export const catalogEntry = (id: string) => CATALOG.find((e) => e.id === id);
