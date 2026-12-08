/**
 * Shop kit, in real-world metres: the furniture of a bar, a convenience shop and a gas station forecourt.
 * Convention for everything with a counter: the piece runs along X, the CUSTOMER side is +Z, staff stand at -Z.
 *   serve    - where the staff character stands (faces the customer)
 *   customer - where a buyer has to stand to be served (faces the counter)
 *   item     - where the thing just bought appears, on the counter top, on the line between the two
 *   tag      - where a price tag goes: the counter's FRONT edge, so a buyer too short to see the counter top still sees it
 * Staff are characters placed by another system: only the anchor is here. Light anchors (lamp_*, light_*) carry a
 * LightHint in userData.light. Pieces are exported one by one and as three ready-made sets that merge everything
 * into a few draw calls. Every sign, product and price is invented.
 */
import * as THREE from 'three';
import { Builder, FONT, GLOW, LightHint, Prop, canvas2d, canvasTexture, glow, num, ownFace, rng, shareTex } from './kit';
import { atlasUV } from './atlas';
import { ACCENT } from './items';

const PI = Math.PI, H = PI / 2;
const WOOD_D = 0x3a2416, WOOD_M = 0x6a4428, WOOD_L = 0x9a6a3c, BRASS = 0xc8a040, CHROME = 0xc8ced4, BLACK = 0x15171a, STEEL = 0x6a7078, WHITE = 0xe8eaec, TEAL = 0x1f8a8a, WARM = 0xffb46a, COOL = 0xdff2ff, CONCRETE = 0x8a8c8a;
const warm = (i: number, d: number): LightHint => ({ kind: 'point', color: WARM, intensity: i, distance: d });
/** Cylinder wall seen from the inside (lamp shades): mirrored so the back faces become the front. */
const inside = (r0: number, r1: number, h: number, seg = 10) => { const g = new THREE.CylinderGeometry(r0, r1, h, seg, 1, true).scale(-1, 1, 1), n = g.attributes.normal.array as Float32Array; for (let i = 0; i < n.length; i++) n[i] = -n[i]; return g; }; // normals turned inward with the faces
const BOTTLE_COLS = [0xb0621a, 0x1e5a30, 0x8ac8e0, 0x8a1e1e, 0x5a2e0c, 0xd8a838, 0xe8e0d0];
/**
 * One shelf bottle, 6-sided. `lit` makes it glow so the back bar sparkles. Bottles and shelf stock use the unified
 * material ("u:" classes): every one of them, lit or not, is in the same draw call, and none casts a shadow.
 */
function bottle(b: Builder, kind: number, col: number, x: number, y: number, z: number, lit: boolean) {
  const cls = 'u:' + (lit ? glow(col, 0.75) : 'gloss');
  if (kind === 0) b.lathe(cls, col, [0.034, 0, 0.036, 0.17, 0.014, 0.24, 0.014, 0.3, 0, 0.3], x, y, z, 6);
  else if (kind === 1) b.lathe(cls, col, [0.044, 0, 0.048, 0.1, 0.02, 0.16, 0.014, 0.22, 0, 0.22], x, y, z, 6);
  else { b.box(cls, col, 0.07, 0.17, 0.05, x, y + 0.085, z); b.cyl(cls, col, 0.013, 0.02, 0.07, x, y + 0.205, z, 6); }
  b.cyl('u:metal', kind === 1 ? BRASS : BLACK, 0.015, 0.015, 0.02, x, y + (kind === 0 ? 0.31 : kind === 1 ? 0.23 : 0.25), z, 6);
}

// ================================================================= BAR
/**
 * Bar counter, `L` metres long, top at 1.07 m. The till point is the middle (x = 0): staff, bar mat and buyer are in one
 * line there, the tap tower is within the bartender's reach to one side. Taps are worked from the staff side; their lit
 * badges face the customer.
 */
function barCounter(b: Builder, L: number) {
  b.box('matte', WOOD_D, L, 1.0, 0.5, 0, 0.5, -0.05); b.box('metal', 0x30343a, L, 0.1, 0.02, 0, 0.05, 0.205);
  for (let x = -L / 2 + 0.2; x <= L / 2 - 0.19; x += 0.45) b.box('matte', WOOD_M, 0.06, 0.84, 0.02, x, 0.54, 0.21);
  b.box('gloss', WOOD_M, L + 0.1, 0.05, 0.68, 0, 1.045, 0.02); b.box('gloss', WOOD_L, L + 0.1, 0.03, 0.05, 0, 1.075, 0.345);
  b.box(glow(WARM, GLOW.strip), 0xffffff, L - 0.1, 0.012, 0.012, 0, 1.012, 0.3);
  b.cyl('metal', BRASS, 0.02, 0.02, L - 0.2, 0, 0.2, 0.36, 8, 0, 0, H); for (let x = -L / 2 + 0.3; x <= L / 2 - 0.29; x += Math.max(0.6, (L - 0.6) / Math.ceil((L - 0.6) / 1.2))) b.box('metal', BRASS, 0.03, 0.03, 0.17, x, 0.2, 0.28);
  b.box('matte', 0x1c120c, L - 0.2, 0.62, 0.02, 0, 0.55, -0.305); b.box('matte', BLACK, 0.5, 0.006, 0.16, 0, 1.073, 0.08); // staff-side recess, bar mat
  // tap tower
  const tx = -Math.min(L / 4, 0.45), ty = 1.07; b.cyl('metal', CHROME, 0.045, 0.05, 0.32, tx, ty + 0.16, -0.12, 10); b.cyl('metal', CHROME, 0.035, 0.035, 0.52, tx, ty + 0.34, -0.12, 8, 0, 0, H);
  const badge = [0xffb030, 0x3dff7a, 0xff4a3a], handle = [0xb8261c, 0x1e5a30, 0x15171a];
  for (let i = 0; i < 3; i++) { const x = tx + (i - 1) * 0.17;
    b.cyl('metal', CHROME, 0.013, 0.013, 0.09, x, ty + 0.33, -0.17, 6, H); b.cyl('metal', CHROME, 0.011, 0.014, 0.07, x, ty + 0.29, -0.21, 6);
    b.cyl('gloss', handle[i], 0.017, 0.011, 0.15, x, ty + 0.43, -0.185, 6, -0.25); b.cyl(glow(badge[i], 1.3), 0xffffff, 0.02, 0.02, 0.006, x, ty + 0.34, -0.083, 8, H); }
  b.box('metal', 0x8a929a, 0.56, 0.015, 0.16, tx, ty + 0.0075, -0.21);
  b.anchor('serve', 0, 0, -0.85, PI); b.anchor('customer', 0, 0, 0.9); b.anchor('item', 0, 1.078, 0.08); b.anchor('tag', 0.34, 1.092, 0.375); b.anchor('tap', tx, ty + 0.25, -0.21, PI);
  b.anchor('light_bar', 0, 0.95, 0.4, 0, warm(12, 3));
}
/** Back bar: cabinet, lit back panel, shelves with an LED lip each, rows of bottles (some glowing), a lit menu board. */
function backBar(b: Builder, W: number, seed: number) {
  const r = rng(seed);
  b.box('matte', WOOD_D, W, 0.9, 0.45, 0, 0.45, 0.03); b.box('gloss', WOOD_M, W + 0.04, 0.04, 0.5, 0, 0.92, 0.04);
  for (let i = 1, n = Math.max(2, Math.round(W / 0.6)); i < n; i++) b.box('matte', 0x241408, 0.012, 0.8, 0.01, -W / 2 + (W * i) / n, 0.45, 0.258);
  for (const x of [-W / 2 + 0.04, W / 2 - 0.04]) b.box('matte', WOOD_D, 0.08, 1.5, 0.34, x, 1.69, -0.02); b.box('matte', WOOD_D, W, 0.14, 0.38, 0, 2.37, 0); b.box('matte', WOOD_L, W + 0.06, 0.03, 0.42, 0, 2.455, 0);
  b.box(glow(0xffa858, 0.55), 0xffffff, W - 0.16, 1.36, 0.02, 0, 1.62, -0.17); // backlit panel: bottles read as silhouettes against it
  const menuW = W >= 2.6 ? 0.78 : 0, x0 = -W / 2 + 0.16, x1 = W / 2 - 0.16;
  for (const [row, y] of [0.94, 1.38, 1.82].entries()) {
    if (row > 0) { b.box('matte', WOOD_M, W - 0.16, 0.025, 0.28, 0, y - 0.0125, -0.02); b.box(glow(WARM, GLOW.strip), 0xffffff, W - 0.16, 0.012, 0.012, 0, y - 0.03, 0.115); }
    const end = row > 0 ? x1 - menuW : x1; for (let x = x0 + 0.03; x <= end - 0.03; x += 0.1 + r() * 0.03) bottle(b, Math.floor(r() * 3), BOTTLE_COLS[Math.floor(r() * BOTTLE_COLS.length)], x, y, -0.03 + (r() - 0.5) * 0.06, r() < 0.28);
  }
  if (menuW) { b.box('matte', BLACK, 0.76, 0.58, 0.03, x1 - 0.39, 1.7, -0.05); b.quad('screen', 0xffffff, 0.72, 0.54, x1 - 0.39, 1.7, -0.034, 0, 0, 0, atlasUV('menu')); b.anchor('menu', x1 - 0.39, 1.7, 0); }
  b.anchor('light_back', 0, 1.7, 0.45, 0, warm(25, 5));
}
function stool(b: Builder, name?: string) {
  b.cyl('metal', CHROME, 0.2, 0.21, 0.025, 0, 0.0125, 0, 12); b.cyl('metal', CHROME, 0.028, 0.028, 0.68, 0, 0.365, 0, 8);
  b.add('metal', CHROME, new THREE.TorusGeometry(0.15, 0.012, 4, 12).rotateX(H), 0, 0.28, 0); b.box('metal', CHROME, 0.3, 0.012, 0.016, 0, 0.28, 0);
  b.cyl('metal', STEEL, 0.16, 0.14, 0.02, 0, 0.69, 0, 12); b.cyl('gloss', 0x7a1c1c, 0.17, 0.18, 0.06, 0, 0.73, 0, 12); b.cyl('gloss', 0x8a2424, 0.15, 0.17, 0.02, 0, 0.77, 0, 12);
  if (name) b.anchor(name, 0, 0.78, 0);
}
function table(b: Builder, h: number, name?: string) {
  b.cyl('metal', BLACK, 0.22, 0.25, 0.025, 0, 0.0125, 0, 12); b.cyl('metal', BLACK, 0.035, 0.035, h - 0.06, 0, h / 2 - 0.005, 0, 8);
  b.cyl('gloss', WOOD_M, 0.36, 0.36, 0.035, 0, h - 0.0175, 0, 16); b.cyl('metal', BRASS, 0.365, 0.365, 0.012, 0, h - 0.03, 0, 16, 0, 0, 0, true);
  b.cyl('gloss', 0x8a2a1a, 0.034, 0.028, 0.06, 0, h + 0.03, 0, 8); b.cyl(glow(0xffb040, GLOW.strong), 0xffffff, 0.002, 0.012, 0.035, 0, h + 0.075, 0, 6); // candle jar and flame
  if (name) { b.anchor(name, 0, h, 0.15); b.anchor(name.replace('table', 'candle'), 0, h + 0.09, 0, 0, warm(2.5, 2)); }
}
/** Hanging lamp. Origin is the ceiling mount; the bulb hangs `drop` metres below it. */
function pendant(b: Builder, drop: number, name?: string) {
  b.cyl('matte', BLACK, 0.006, 0.006, drop, 0, -drop / 2, 0, 5); b.cyl('metal', BLACK, 0.035, 0.035, 0.03, 0, -0.015, 0, 8);
  b.cyl('metal', 0x3a2c1a, 0.03, 0.17, 0.15, 0, -drop - 0.075, 0, 12, 0, 0, 0, true); b.add(glow(WARM, 1.2), 0xffffff, inside(0.028, 0.166, 0.148, 12), 0, -drop - 0.076, 0);
  b.ball(glow(0xffd9a0, GLOW.lamp), 0xffffff, 0.045, 0, -drop - 0.12, 0, 1, 1, 1, 8);
  if (name) b.anchor(name, 0, -drop - 0.14, 0, 0, { kind: 'spot', color: WARM, intensity: 60, distance: 6, angle: 1.0 });
}

export interface BarOpts { length?: number; stools?: number; tables?: number; ceiling?: number; seed?: number; scale?: number }
const single = <S = number>(name: string, o: { scale?: number } | null | undefined, fn: (b: Builder) => void): Prop<S> => { const b = new Builder(name); b.place(0, 0, 0, 0, () => fn(b), num(o?.scale, 1, 0.01, 1000)); return b.finish<S>(); };
type Opt<T> = T | null | undefined; // every factory takes its options object as optional, and null as "none"
export const makeBarCounter = (o?: Opt<BarOpts>) => single('bar_counter', o, (b) => barCounter(b, num(o?.length, 3.6, 1.6, 14)));
export const makeBackBar = (o?: Opt<BarOpts>) => single('back_bar', o, (b) => backBar(b, num(o?.length, 3.2, 1.4, 14), num(o?.seed, 7)));
export const makeStool = (o?: Opt<{ scale?: number }>) => single('stool', o, (b) => stool(b, 'seat'));
export const makeTable = (o?: Opt<{ height?: number; scale?: number }>) => single('table', o, (b) => table(b, num(o?.height, 0.75, 0.4, 1.3), 'table'));
export const makePendantLamp = (o?: Opt<{ drop?: number; scale?: number }>) => single('pendant', o, (b) => pendant(b, num(o?.drop, 0.8, 0.1, 6), 'lamp'));
/**
 * Stool positions along a bar `L` long: two groups either side of a clear 0.9 m aisle in front of the till point, where
 * the `customer` anchor is, never closer together than 0.55 m. Asking for more stools than fit gives as many as fit.
 */
export function stoolRow(L: number, n: number): number[] {
  const half = L / 2 - 0.45, side = Math.max(0, Math.floor(half / 0.55)), nn = Math.max(0, Math.min(Math.round(n), side * 2)), left = Math.ceil(nn / 2), right = nn - left, xs: number[] = [];
  for (let i = left - 1; i >= 0; i--) xs.push(-0.45 - (half * (i + 0.5)) / left); for (let i = 0; i < right; i++) xs.push(0.45 + (half * (i + 0.5)) / right); return xs;
}
/**
 * A whole bar in one prop: counter, back bar 1.45 m behind it, stools along the front (none in the 0.9 m aisle at the
 * till point), tables beyond, pendant lamps over the counter. Footprint about (length + 0.4) x 4.6 m, staff aisle at
 * z -0.4 .. -1.2. `stools` and `tables` are capped by what fits the length (see stoolRow).
 * Anchors: serve, customer, item, tag, tap, menu, seat_0.. (left to right), table_0.., candle_0.., lamp_0.., light_bar, light_back.
 * A seated customer can be served from their seat; a standing one orders from `customer`.
 */
export function makeBarSet(o?: Opt<BarOpts>): Prop {
  const L = num(o?.length, 3.6, 1.6, 14), xs = stoolRow(L, num(o?.stools, Math.floor(L / 0.75), 0, 16)), nTb = Math.round(num(o?.tables, 2, 0, Math.min(8, Math.floor((L - 1) / 0.9) + 1))), ceil = num(o?.ceiling, 3.2, 2.2, 8);
  return single('bar_set', o, (b) => {
    barCounter(b, L); b.place(0, 0, -1.45, 0, () => backBar(b, L, num(o?.seed, 7)));
    xs.forEach((x, i) => b.place(x, 0, 0.66, 0, () => stool(b, 'seat_' + i)));
    for (let i = 0; i < nTb; i++) b.place(nTb === 1 ? 0 : -L / 2 + 0.5 + ((L - 1) * i) / (nTb - 1), 0, 2.5, 0, () => table(b, 0.75, 'table_' + i));
    const nP = Math.max(1, Math.round(L / 1.3)); for (let i = 0; i < nP; i++) b.place(-L / 2 + (L * (i + 0.5)) / nP, ceil, 0.05, 0, () => pendant(b, ceil - 2.0, 'lamp_' + i));
  });
}

// ================================================================= SHOP
const STOCK = ['cereal', 'tea', 'soup', 'chips'] as const;
/**
 * What a gondola may spend on stock: STOCK_RATE triangles for every metre of shelf it fills, plus STOCK_SLACK up front.
 * A box is 12 triangles, a tin 36, a bottle 48, and the dice choose: a shelf-metre costs about 180 as usually rolled,
 * but 590 if every roll is a bottle (a 10 m gondola: 17 000 against 49 600, measured). So the purse earns as the shelf fills and a
 * dear product goes on only while the purse covers it; otherwise that facing is a box, which always earns more than
 * it costs. The purse never goes below zero, so stock <= STOCK_SLACK + STOCK_RATE x shelf-metres for ANY seed, and
 * fewer than one seed in a hundred ever notices (a bottle run near the first shelf ends in boxes).
 */
const STOCK_RATE = 250, STOCK_SLACK = 500, STOCK_COST = [12, 12, 36, 12, 48];
/** A run of identical products on one shelf, as in a real shop: 2 to 4 facings, then the next product. */
function stockRow(b: Builder, r: () => number, x0: number, x1: number, y: number, z: number, maxH: number, face: number, purse: { left: number }) {
  for (let x = x0; x < x1 - 0.1;) {
    const pick = Math.floor(r() * 5), n = 2 + Math.floor(r() * 3), col = [0xd8402c, 0x2a7de8, 0xf2c230, 0x1e8a3a, 0xe8e0d0, 0x8a3ad8][Math.floor(r() * 6)];
    for (let i = 0; i < n && x < x1 - 0.06; i++) { const xa = x, kind = STOCK_COST[pick] > 12 && purse.left < STOCK_COST[pick] ? 0 : pick;
      if (kind === 0 || kind === 1 || kind === 3) { const w = kind === 3 ? 0.15 : 0.13, h = Math.min(maxH, kind === 3 ? 0.2 : kind === 0 ? 0.26 : 0.17), d = kind === 3 ? 0.06 : 0.07; b.add('u:label', 0xffffff, new THREE.BoxGeometry(w, h, d), x + w / 2, y + h / 2, z, kind === 3 ? -0.12 * face : 0, face < 0 ? PI : 0, 0, null, atlasUV(STOCK[kind])); x += w + 0.012; }
      else if (kind === 2) { b.wrap('u:label', 0xffffff, 0.04, 0.11, x + 0.04, y + 0.055, z, atlasUV('soup'), PI * 2, 6); b.cyl('u:metal', CHROME, 0.04, 0.04, 0.004, x + 0.04, y + 0.111, z, 6); x += 0.09; }
      else { b.lathe('u:gloss', col, [0.03, 0, 0.032, 0.13, 0.013, 0.19, 0.013, 0.22, 0, 0.22], x + 0.032, y, z, 6); x += 0.074; }
      purse.left += (x - xa) * STOCK_RATE - STOCK_COST[kind];
    }
    x += 0.03; purse.left += 0.03 * STOCK_RATE;
  }
}
/** Retail shelving ("gondola"): `L` long, 1.62 m high, stocked on one side (against a wall) or both. */
function gondola(b: Builder, L: number, sides: 1 | 2, seed: number) {
  const r = rng(seed), zs = sides === 2 ? [1, -1] : [1], back = sides === 2 ? 0 : -0.2, purse = { left: STOCK_SLACK };
  b.box('gloss', 0xb8bec4, L, 0.15, sides === 2 ? 0.92 : 0.5, 0, 0.075, sides === 2 ? 0 : 0.03); b.box('matte', 0xa8aeb4, L, 1.45, 0.03, 0, 0.875, back);
  for (let x = -L / 2; x <= L / 2 + 0.01; x += L / Math.max(1, Math.round(L / 1.2))) b.box('metal', STEEL, 0.04, 1.62, 0.07, x, 0.81, back);
  for (const s of zs) for (const [lv, y] of [0.15, 0.56, 0.92, 1.28].entries()) {
    const d = lv === 0 ? 0.42 : 0.33, zc = back + s * (0.015 + d / 2);
    if (lv > 0) b.box('gloss', 0xd8dce0, L - 0.05, 0.02, d, 0, y - 0.01, zc); b.box('gloss', 0xf4f4f0, L - 0.05, 0.035, 0.008, 0, y - 0.012, back + s * (0.019 + d));
    for (let x = -L / 2 + 0.2; x < L / 2 - 0.1; x += 0.34) b.box('matte', 0xffd23c, 0.05, 0.028, 0.01, x, y - 0.012, back + s * (0.021 + d));
    b.box('matte', 0x202226, L - 0.1, lv === 3 ? 0.2 : 0.24, d - 0.14, 0, y + (lv === 3 ? 0.1 : 0.12), back + s * (0.015 + (d - 0.14) / 2)); // dark filler behind the front facings
    stockRow(b, r, -L / 2 + 0.06, L / 2 - 0.04, y, back + s * (d - 0.06), 0.3, s, purse);
  }
}
/** Upright glass-door drinks fridge, the brightest thing in the shop: cold back light, LED door strips, lit header. */
function fridge(b: Builder, doors: number, seed: number) {
  const r = rng(seed), dw = 0.62, W = doors * dw + 0.06, DARK = 0x1a1c20;
  for (const x of [-W / 2 + 0.015, W / 2 - 0.015]) b.box('matte', DARK, 0.03, 2.0, 0.7, x, 1.0, 0); b.box('matte', DARK, W, 0.22, 0.7, 0, 1.89, 0); b.box('matte', DARK, W, 0.22, 0.7, 0, 0.11, 0); b.box('matte', DARK, W, 1.56, 0.03, 0, 1.0, -0.335);
  for (let i = 0; i < 4; i++) b.box('metal', 0x30343a, W - 0.1, 0.012, 0.01, 0, 0.05 + i * 0.04, 0.352);
  b.box(glow(COOL, 1.3), 0xffffff, W - 0.06, 1.56, 0.01, 0, 1.0, -0.315);
  for (let i = 0; i <= doors; i++) b.box(glow(0xffffff, GLOW.strip), 0xffffff, 0.014, 1.5, 0.014, -W / 2 + 0.03 + i * dw, 1.0, 0.3);
  for (const y of [0.24, 0.55, 0.86, 1.17, 1.48]) {
    b.box('metal', 0xaab0b6, W - 0.06, 0.012, 0.6, 0, y - 0.006, -0.02);
    for (let x = -W / 2 + 0.085; x < W / 2 - 0.06; x += 0.076) { const k = r();
      if (k < 0.3) { b.wrap('u:label', 0xffffff, 0.03, 0.126, x, y + 0.07, 0.2, atlasUV('energy'), PI * 2, 6); b.cyl('u:metal', CHROME, 0.024, 0.03, 0.014, x, y + 0.14, 0.2, 6); }
      else if (k < 0.65) b.cyl('u:gloss', [0xd8402c, 0x1e8a3a, 0xf28a1c, 0xd8dce0, 0x2a7de8][Math.floor(r() * 5)], 0.03, 0.03, 0.12, x, y + 0.06, 0.2, 6);
      else b.lathe('u:gloss', [0x5a2e0c, 0x1e5a30, 0x8ac8e0][Math.floor(r() * 3)], [0.03, 0, 0.031, 0.12, 0.013, 0.18, 0.013, 0.225, 0, 0.225], x, y, 0.2, 6); }
  }
  for (let i = 0; i < doors; i++) { const x = -W / 2 + 0.03 + dw * (i + 0.5);
    for (const sx of [-1, 1]) b.box('metal', 0x30343a, 0.035, 1.56, 0.03, x + sx * (dw / 2 - 0.0175), 1.0, 0.345); for (const y of [0.24, 1.76]) b.box('metal', 0x30343a, dw, 0.04, 0.03, x, y, 0.345);
    b.box('glass', 0xbfe6ff, dw - 0.07, 1.48, 0.006, x, 1.0, 0.345); b.box('metal', CHROME, 0.02, 0.4, 0.03, x + (i % 2 ? -1 : 1) * (dw / 2 - 0.06), 1.05, 0.372); }
  b.quad('screen', 0xffffff, W - 0.06, (W - 0.06) / 4, 0, 1.89, 0.352, 0, 0, 0, atlasUV('fridge'));
}
/** Checkout: register with staff and customer displays, card reader on a stalk, scanner, hot-food case, OPEN sign, menu board. */
function checkout(b: Builder, L: number) {
  b.box('matte', 0x3a4048, L, 0.86, 0.6, 0, 0.43, 0); b.box('gloss', TEAL, L + 0.004, 0.12, 0.61, 0, 0.7, 0); b.box('gloss', 0xd8dce0, L + 0.06, 0.04, 0.68, 0, 0.88, 0); b.box('metal', 0x30343a, L, 0.08, 0.02, 0, 0.04, 0.305);
  const rx = -L / 2 + 0.42, top = 0.9; // register
  b.box('gloss', 0x2c3036, 0.38, 0.1, 0.38, rx, top + 0.05, -0.05); b.box('metal', 0x50565e, 0.34, 0.03, 0.01, rx, top + 0.04, -0.243); b.box('gloss', 0x2c3036, 0.05, 0.2, 0.05, rx, top + 0.2, 0.02);
  b.place(rx, top + 0.34, 0.0, 0, () => { b.box('gloss', BLACK, 0.36, 0.25, 0.03, 0, 0, 0); b.quad('screen', 0xffffff, 0.33, 0.22, 0, 0, -0.016, 0, PI, 0, atlasUV('register')); }, 1, 0.18);
  b.cyl('metal', STEEL, 0.012, 0.012, 0.3, rx + 0.28, top + 0.15, 0.2, 6); b.box('gloss', BLACK, 0.22, 0.15, 0.03, rx + 0.28, top + 0.36, 0.2); b.quad('screen', 0xffffff, 0.2, 0.133, rx + 0.28, top + 0.36, 0.216, 0, 0, 0, atlasUV('register'));
  const cx = 0.25; b.cyl('metal', STEEL, 0.012, 0.012, 0.12, cx, top + 0.06, 0.22, 6); // card reader
  b.place(cx, top + 0.15, 0.22, 0, () => { b.box('gloss', 0x2c3036, 0.085, 0.15, 0.03, 0, 0, 0); b.quad('screen', 0xffffff, 0.066, 0.088, 0, 0.02, 0.0155, 0, 0, 0, atlasUV('reader')); b.box(glow(0x3dff7a, 1.5), 0xffffff, 0.02, 0.006, 0.004, 0, -0.055, 0.0155); }, 1, -0.5);
  b.box('gloss', BLACK, 0.32, 0.008, 0.32, 0, top + 0.004, -0.02); b.box(glow(0xff2a1a, 1.6), 0xffffff, 0.22, 0.003, 0.008, 0, top + 0.009, -0.02); // scanner
  const hx = L / 2 - 0.36; // hot-food case, lit warm from inside
  b.box('metal', 0x8a929a, 0.56, 0.06, 0.42, hx, top + 0.03, -0.02); b.box(glow(ACCENT.food, 1.6), 0xffffff, 0.5, 0.012, 0.36, hx, top + 0.42, -0.02); b.box('metal', 0x8a929a, 0.56, 0.05, 0.42, hx, top + 0.45, -0.02);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box('metal', 0x8a929a, 0.02, 0.37, 0.02, hx + sx * 0.27, top + 0.24, -0.02 + sz * 0.2);
  b.box('glass', 0xffe2b0, 0.54, 0.36, 0.4, hx, top + 0.24, -0.02); b.quad('label', 0xffffff, 0.24, 0.16, hx, top + 0.56, 0.0, 0, 0, 0, atlasUV('hotfood')); b.box('metal', 0x8a929a, 0.26, 0.18, 0.02, hx, top + 0.56, -0.012);
  for (let i = 0; i < 3; i++) { b.box('matte', 0xd8a040, 0.11, 0.06, 0.11, hx - 0.17 + i * 0.17, top + 0.09, 0.05); b.cyl('matte', 0xd9a45a, 0.02, 0.02, 0.13, hx - 0.17 + i * 0.17, top + 0.085, -0.12, 6, 0, 0, H); }
  b.box('gloss', BLACK, 0.34, 0.19, 0.03, -0.25, top + 0.2, 0.26); b.quad('screen', 0xffffff, 0.3, 0.15, -0.25, top + 0.2, 0.276, 0, 0, 0, atlasUV('open')); b.box('metal', STEEL, 0.04, 0.11, 0.02, -0.25, top + 0.05, 0.26);
  // menu board on two posts behind the till, facing the customer
  for (const sx of [-1, 1]) b.cyl('metal', STEEL, 0.015, 0.015, 1.2, sx * 0.38, top + 0.6, -0.27, 6); b.box('matte', BLACK, 0.86, 0.66, 0.03, 0, top + 1.3, -0.27); b.quad('screen', 0xffffff, 0.8, 0.6, 0, top + 1.3, -0.254, 0, 0, 0, atlasUV('foodmenu'));
  // impulse rack at a small player's eye level
  b.box('metal', STEEL, 0.62, 0.02, 0.14, -L / 2 + 0.42, 0.14, 0.38); b.box('metal', STEEL, 0.62, 0.02, 0.14, -L / 2 + 0.42, 0.36, 0.38);
  for (let i = 0; i < 5; i++) { b.add('u:label', 0xffffff, new THREE.BoxGeometry(0.1, 0.13, 0.05), -L / 2 + 0.18 + i * 0.12, 0.215, 0.39, 0, 0, 0, null, atlasUV(i % 2 ? 'tea' : 'cereal')); b.add('u:label', 0xffffff, new THREE.BoxGeometry(0.1, 0.13, 0.04), -L / 2 + 0.18 + i * 0.12, 0.435, 0.39, 0, 0, 0, null, atlasUV(i % 2 ? 'chips' : 'smokes')); }
  b.anchor('serve', -0.1, 0, -0.8, PI); b.anchor('customer', 0.12, 0, 0.9); b.anchor('item', 0, top + 0.012, -0.02); b.anchor('tag', 0.03, top + 0.002, 0.345); b.anchor('reader', cx, top + 0.15, 0.24); b.anchor('menu', 0, top + 1.3, -0.25);
  b.anchor('light_till', 0, 2.3, 0.2, 0, { kind: 'point', color: 0xfff1d6, intensity: 60, distance: 7 });
}
export interface ShopOpts { length?: number; sides?: number; doors?: number; seed?: number; scale?: number }
export const makeShelving = (o?: Opt<ShopOpts>) => single('shelving', o, (b) => { gondola(b, num(o?.length, 2.4, 1, 10), o?.sides === 1 ? 1 : 2, num(o?.seed, 3)); b.anchor('item', 0, 0.95, 0.4); b.anchor('customer', 0, 0, 1.1); });
export const makeFridge = (o?: Opt<ShopOpts>) => single('fridge', o, (b) => { const d = Math.round(num(o?.doors, 2, 1, 5)); fridge(b, d, num(o?.seed, 5)); b.anchor('item', 0, 1.0, 0.5); b.anchor('customer', 0, 0, 0.95); b.anchor('light', 0, 1.2, 0.6, 0, { kind: 'point', color: COOL, intensity: 30, distance: 5 }); });
export const makeCheckout = (o?: Opt<ShopOpts>) => single('checkout', o, (b) => checkout(b, num(o?.length, 2.2, 1.8, 6)));
/**
 * A convenience shop in one prop, customer entrance on +Z: checkout front left, two stocked gondolas, a drinks fridge
 * and a wall shelf along the back. Footprint about 6.4 x 5.4 m. Loot crates belong at crate_0 / crate_1.
 * Anchors: serve, customer, item, tag, reader, menu, fridge_item, crate_0, crate_1, light_till, light_fridge, light_0, light_1.
 */
export function makeShopSet(o?: Opt<ShopOpts>): Prop {
  const seed = num(o?.seed, 3);
  return single('shop_set', o, (b) => {
    b.place(-1.9, 0, 1.3, 0, () => checkout(b, 2.2));
    b.place(1.5, 0, 1.0, 0, () => gondola(b, 2.4, 2, seed)); b.place(1.5, 0, -0.8, 0, () => gondola(b, 2.4, 2, seed + 11));
    b.place(-2.2, 0, -2.3, 0, () => fridge(b, 3, seed + 5)); b.place(1.4, 0, -2.45, 0, () => gondola(b, 3.0, 1, seed + 23));
    b.anchor('fridge_item', -2.2, 1.0, -1.8); b.anchor('light_fridge', -2.2, 1.2, -1.7, 0, { kind: 'point', color: COOL, intensity: 40, distance: 6 });
    b.anchor('crate_0', 3.05, 0, 0.1); b.anchor('crate_1', -0.6, 0, -2.2);
    b.anchor('light_0', 1.5, 2.8, 0.1, 0, { kind: 'point', color: 0xfff1d6, intensity: 90, distance: 9 }); b.anchor('light_1', -1.5, 2.8, -0.8, 0, { kind: 'point', color: 0xfff1d6, intensity: 90, distance: 9 });
  });
}

// ================================================================= GAS STATION
/** Kerb height, distance of each island's centre line from the middle of the forecourt, where a driver stands and a vehicle stops beside an island (from its centre line). */
const ISLAND_H = 0.16, ISLAND_Z = 2.4, STAND = 0.75, STOP_OUT = 2.3;
/**
 * Layout of one pump island under a canopy `W` wide: the island is W - 4.4 long and its pumps are at least 4.8 m apart,
 * so vehicles stopped at neighbouring pumps of the same lane are nose to tail, not inside each other.
 */
export function forecourt(W: number) {
  const len = W - 4.4, n = Math.max(1, Math.min(4, Math.floor((len - 2.8) / 4.8) + 1)), sp = n > 1 ? (len - 2.8) / (n - 1) : 0, pumps: number[] = [], cols = [-(len / 2 - 0.4), len / 2 - 0.4];
  for (let i = 0; i < n; i++) pumps.push((i - (n - 1) / 2) * sp); if (n >= 3) cols.push((-(n - 2) * sp) / 2, ((n - 2) * sp) / 2); // a long canopy gets columns between its pumps too
  return { len, n, pumps, cols };
}
/**
 * Fuel pump, two-sided, origin on the island top (`ground` is how far below that the road is). Each FACE has its own
 * anchors, numbered f and f + 1 for the +Z and the -Z face: pump_f where the driver stands (on the road at the kerb,
 * facing the pump), nozzle_f in the nozzle bay, stop_f where the vehicle being filled stops (middle of its lane,
 * facing -X). The display is at standing eye height, 1.25 to 1.65 m above the road. Built of stacked boxes: no
 * panel lies on another one.
 */
function pump(b: Builder, f: number, ground: number, stopP: number, stopN: number) {
  b.box('gloss', WHITE, 0.82, 0.6, 0.5, 0, 0.3, 0); b.box('gloss', TEAL, 0.84, 0.1, 0.52, 0, 0.65, 0); b.box('matte', BLACK, 0.8, 0.34, 0.42, 0, 0.87, 0); b.box('gloss', WHITE, 0.86, 0.5, 0.54, 0, 1.29, 0);
  b.box('metal', STEEL, 0.56, 0.03, 0.36, 0, 1.555, 0); b.box(glow(f % 4 < 2 ? 0xffb030 : 0x2ae4c8, 1.3), 0xffffff, 0.5, 0.16, 0.3, 0, 1.65, 0);
  for (const [side, s] of [1, -1].entries()) {
    b.quad('screen', 0xffffff, 0.4, 0.4, -0.13 * s, 1.29, s * 0.272, 0, s > 0 ? 0 : PI, 0, atlasUV('pump')); b.box('metal', 0x50565e, 0.2, 0.12, 0.03, 0.28 * s, 1.3, s * 0.275); b.box(glow(0x3dff7a, 1.5), 0xffffff, 0.05, 0.012, 0.012, 0.28 * s, 1.32, s * 0.29);
    for (const [i, x] of [-0.22, 0.22].entries()) {
      b.box('metal', 0x50565e, 0.13, 0.22, 0.08, x, 0.88, s * 0.24); b.box('gloss', i ? 0x1e8a3a : BLACK, 0.07, 0.22, 0.11, x, 0.95, s * 0.3, s * 0.35); b.cyl('metal', CHROME, 0.014, 0.014, 0.16, x, 0.82, s * 0.25, 6, s * -0.5);
      b.tube('matte', BLACK, [x, 1.0, s * 0.2, x + 0.05, 0.72, s * 0.33, x + 0.03, 0.42, s * 0.36, x, 0.62, s * 0.34, x, 0.88, s * 0.33], 0.017, 10, 4);
    }
    b.anchor('pump_' + (f + side), 0, -ground, s * STAND, s > 0 ? 0 : PI); b.anchor('nozzle_' + (f + side), 0.22 * s, 0.93, s * 0.32); b.anchor('stop_' + (f + side), 0, -ground, s > 0 ? stopP : stopN, H);
  }
}
/** One pump island for a canopy `W` wide, origin on the road at its centre. `stopP` / `stopN`: where vehicles stop on its +Z / -Z side. */
function island(b: Builder, W: number, first: number, stopP: number, stopN: number) {
  const { len, n, pumps } = forecourt(W), e = len / 2, bx = n % 2 ? 1.1 : 0;
  b.box('matte', CONCRETE, len - 0.6, ISLAND_H, 1.1, 0, ISLAND_H / 2, 0); for (const x of [-e + 0.15, e - 0.15]) b.box('matte', 0xf2c230, 0.3, ISLAND_H, 1.1, x, ISLAND_H / 2, 0); // yellow ends are the island's ends, not a skin over them
  for (const x of [-e - 0.3, e + 0.3]) for (const z of [-0.33, 0.33]) { b.cyl('gloss', 0xf2c230, 0.07, 0.07, 0.9, x, 0.45, z, 8); b.cyl('matte', BLACK, 0.078, 0.078, 0.1, x, 0.7, z, 8, 0, 0, 0, true); }
  b.box('matte', 0x30343a, 0.4, 0.75, 0.4, bx, 0.535, 0); b.box('metal', STEEL, 0.44, 0.04, 0.44, bx, 0.93, 0); b.box('gloss', 0x2a7de8, 0.2, 0.22, 0.14, bx, 0.27, 0.27); // bin and washer-fluid bucket
  pumps.forEach((x, i) => b.place(x, ISLAND_H, 0, 0, () => pump(b, first + i * 2, ISLAND_H, stopP, stopN)));
}
/**
 * Forecourt canopy: W x D roof, `clear` metres of headroom, columns standing where the islands are (see forecourt),
 * lit stripe round the edge, bright panels in a softly lit soffit. The edge is stacked bands and the soffit IS the
 * underside of the roof, so nothing is coplanar at any distance.
 */
function canopy(b: Builder, W: number, D: number, clear: number) {
  b.shell('gloss', TEAL, W, 0.2, D, 0, clear + 0.1, 0, '+y-y'); b.shell('gloss', WHITE, W, 0.08, D, 0, clear + 0.24, 0, '+y-y'); b.shell(glow(0xffb030, 1.5), 0xffffff, W, 0.05, D, 0, clear + 0.305, 0, '+y-y'); b.shell('gloss', WHITE, W, 0.17, D, 0, clear + 0.415, 0, '-y');
  b.quad(glow(0xdfe6ee, 0.22), 0xffffff, W, D, 0, clear, 0, H); // the soffit, softly lit by its own lamps
  let n = 0; for (const x of [-W / 3, 0, W / 3]) for (const z of [-D / 4, D / 4]) { b.box(glow(0xf4f8ff, GLOW.lamp * 0.7), 0xffffff, 1.1, 0.03, 0.5, x, clear - 0.045, z); b.shell('metal', STEEL, 1.2, 0.03, 0.6, x, clear - 0.015, z, '+y');
    b.anchor('lamp_' + n++, x, clear - 0.07, z, 0, { kind: 'spot', color: 0xf4f8ff, intensity: 900, distance: clear * 3, angle: 1.1 }); }
  for (const x of forecourt(W).cols) for (const z of [-ISLAND_Z, ISLAND_Z]) { b.shell('gloss', WHITE, 0.34, clear, 0.34, x, clear / 2, z, '+y-y'); b.box('matte', 0x50565e, 0.5, 1.0, 0.5, x, ISLAND_H + 0.5, z); }
}
function totemTexture(name: string, prices: number[]): THREE.Texture | null {
  return shareTex(`totem:${name}:${prices.join(',')}`, () => {
    const cv = canvas2d(256, 640); if (!cv) return null; const { c, g } = cv; g.fillStyle = '#05070a'; g.fillRect(0, 0, 256, 640);
    g.fillStyle = '#1f8a8a'; g.fillRect(10, 10, 236, 170); g.fillStyle = '#ffb030'; g.fillRect(10, 150, 236, 14);
    g.font = `900 92px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ffffff'; g.fillText(name, 128, 84, 220);
    const rows = ['REGULAR', 'PLUS', 'DIESEL'], cols = ['#ffffff', '#ffffff', '#7dffa0'];
    for (let i = 0; i < 3; i++) { const y = 196 + i * 128; g.fillStyle = '#12151a'; g.fillRect(10, y, 236, 116); g.font = `900 22px ${FONT}`; g.textAlign = 'left'; g.fillStyle = '#9aa4b0'; g.fillText(rows[i], 20, y + 20);
      const p = num(prices[i], 3 + i * 0.3, 0, 99.99); g.font = `900 78px ${FONT}`; g.textAlign = 'right'; g.fillStyle = cols[i]; g.fillText(p.toFixed(2), 214, y + 72); g.font = `900 26px ${FONT}`; g.fillText('9', 240, y + 52); }
    g.font = `900 34px ${FONT}`; g.textAlign = 'center'; g.fillStyle = '#ffd23c'; g.fillText('OPEN 24H', 128, 606);
    return canvasTexture(c);
  });
}
/**
 * Price sign by the road: 5.7 m tall, lit both faces. Name and prices are parameters; the defaults are invented.
 * The lit faces are set into a frame (two pillars, a lower panel, a header) with nothing behind them: a face laid on a
 * solid slab z-fights from across the street.
 */
function totem(b: Builder, name: string, prices: number[]) {
  const tex = b.holdTexture(totemTexture(name, prices)), k = b.own('totem', ownFace(tex, 0x6a8a8a), true);
  b.box('matte', 0x50565e, 1.9, 0.5, 0.6, 0, 0.25, 0); for (const x of [-0.8, 0.8]) b.box('gloss', WHITE, 0.1, 5.06, 0.36, x, 3.03, 0);
  b.box('gloss', WHITE, 1.5, 1.175, 0.36, 0, 1.0875, 0); b.box('gloss', WHITE, 1.5, 0.135, 0.36, 0, 5.4925, 0); b.box('gloss', TEAL, 1.74, 0.12, 0.4, 0, 5.62, 0);
  for (const s of [1, -1]) b.quad(k, 0xffffff, 1.5, 3.75, 0, 3.55, s * 0.17, 0, s > 0 ? 0 : PI, 0);
  b.anchor('totem', 0, 3.5, 0.9, 0, { kind: 'point', color: 0xcfe8e8, intensity: 60, distance: 8 });
}
/**
 * Pay kiosk: a lit booth with a serving hatch on +Z (the right-hand half of the window; the left half is glazed).
 * Staff stand inside at `serve`, buyers outside at `customer`, straight across the hatch from each other.
 */
function kiosk(b: Builder) {
  b.box('matte', CONCRETE, 2.8, 0.12, 2.2, 0, 0.06, 0); b.box('gloss', WHITE, 2.6, 2.4, 0.1, 0, 1.32, -0.95); for (const x of [-1.25, 1.25]) b.box('gloss', WHITE, 0.1, 2.4, 1.8, x, 1.32, 0);
  b.box('gloss', WHITE, 2.6, 1.0, 0.1, 0, 0.62, 0.95); b.box('gloss', WHITE, 2.6, 0.55, 0.1, 0, 2.245, 0.95); for (const x of [-1.125, 1.125]) b.box('gloss', WHITE, 0.35, 0.85, 0.1, x, 1.545, 0.95);
  // teal band: four strips on the OUTSIDE of the walls (a slab through the booth would stand where the staff do), split round the door
  for (const z of [-1.01, 1.01]) b.box('gloss', TEAL, 2.64, 0.2, 0.02, 0, 0.36, z); b.box('gloss', TEAL, 0.02, 0.2, 2.0, -1.31, 0.36, 0); b.box('gloss', TEAL, 0.02, 0.2, 0.4, 1.31, 0.36, -0.8); b.box('gloss', TEAL, 0.02, 0.2, 0.8, 1.31, 0.36, 0.6);
  b.shell('gloss', WHITE, 3.2, 0.06, 2.8, 0, 2.55, 0.1, '+y'); b.shell(glow(0xffb030, 1.5), 0xffffff, 3.2, 0.04, 2.8, 0, 2.6, 0.1, '+y-y'); b.shell('gloss', WHITE, 3.2, 0.06, 2.8, 0, 2.65, 0.1, '-y');
  b.box(glow(0xffe2b0, 0.85), 0xffffff, 2.3, 1.7, 0.02, 0, 1.45, -0.89); b.box('matte', 0x4a4e54, 2.4, 0.02, 1.8, 0, 0.13, 0); // lit back wall, floor
  for (let row = 0; row < 3; row++) { b.box('metal', STEEL, 2.0, 0.02, 0.16, 0, 1.25 + row * 0.3, -0.8); for (let i = 0; i < 12; i++) b.box('u:matte', [0x1c2c5a, 0xd8402c, 0x1f7a3a, 0xf2c230, 0xeeeae0][(i * 7 + row * 3) % 5], 0.1, 0.16, 0.06, -0.88 + i * 0.16, 1.34 + row * 0.3, -0.8); }
  const hx = 0.475; // middle of the open hatch
  b.box('metal', 0xaab0b6, 2.0, 0.04, 0.5, 0, 1.11, 0.95); b.box('metal', 0x50565e, 0.3, 0.02, 0.2, hx, 1.14, 1.05); b.box('glass', 0xbfe6ff, 0.95, 0.85, 0.01, -0.475, 1.545, 0.93); b.box('metal', STEEL, 0.03, 0.85, 0.03, 0, 1.545, 0.93);
  b.shell('metal', BLACK, 1.4, 0.52, 0.04, 0, 2.245, 1.02, '+z'); b.quad('screen', 0xffffff, 1.4, 0.52, 0, 2.245, 1.04, 0, 0, 0, atlasUV('kiosk'));
  b.shell('metal', BLACK, 0.4, 0.2, 0.03, -0.62, 1.82, 0.955, '+z'); b.quad('screen', 0xffffff, 0.4, 0.2, -0.62, 1.82, 0.97, 0, 0, 0, atlasUV('open')); // a lit box on the OUTSIDE of the glazing: a decal hung behind glass is pulled through it by its own depth offset
  b.quad('screen', 0xffffff, 0.3, 0.3, -1.125, 1.6, 1.002, 0, 0, 0, atlasUV('h24'));
  b.box('gloss', 0x50565e, 0.02, 2.0, 0.8, 1.31, 1.12, -0.2); b.box('metal', CHROME, 0.03, 0.12, 0.03, 1.33, 1.1, 0.1);
  for (const [i, x] of [-0.8, 0.8].entries()) { b.box(glow(0xfff1d6, GLOW.lamp * 0.6), 0xffffff, 0.5, 0.03, 0.2, x, 2.505, 1.2); b.anchor('light_soffit_' + i, x, 2.45, 1.2, 0, { kind: 'spot', color: 0xfff1d6, intensity: 120, distance: 6, angle: 1.0 }); }
  b.anchor('serve', hx, 0.14, 0.15, PI); b.anchor('customer', hx, 0, 1.75); b.anchor('item', hx, 1.155, 1.05); b.anchor('tag', hx + 0.33, 1.132, 1.205); b.anchor('light_in', 0, 2.2, 0, 0, warm(60, 6));
}
export interface GasOpts { name?: string; prices?: number[]; width?: number; depth?: number; clear?: number; scale?: number }
const gasName = (o: Opt<GasOpts>) => (typeof o?.name === 'string' && o.name.trim() ? o.name.trim().toUpperCase().slice(0, 6) : 'GAS');
const gasPrices = (o: Opt<GasOpts>) => (Array.isArray(o?.prices) ? o.prices : [3.19, 3.49, 3.89]).slice(0, 3).map((p, i) => num(p, 3.19 + i * 0.3, 0, 99.99));
const gasSize = (o: Opt<GasOpts>) => [num(o?.width, 12, 9, 24), num(o?.depth, 10.5, 8, 20), num(o?.clear, 4.6, 3, 12)] as const;
/** One pump standing on the road. Anchors for both faces: pump_0 / nozzle_0 / stop_0 (+Z) and pump_1 / nozzle_1 / stop_1 (-Z). */
export const makeFuelPump = (o?: Opt<{ scale?: number }>) => single('fuel_pump', o, (b) => pump(b, 0, 0, STOP_OUT, -STOP_OUT));
export const makeCanopy = (o?: Opt<GasOpts>) => single('canopy', o, (b) => { const [W, D, clear] = gasSize(o); canopy(b, W, D, clear); });
export const makePriceTotem = (o?: Opt<GasOpts>) => single('price_totem', o, (b) => totem(b, gasName(o), gasPrices(o)));
export const makeKiosk = (o?: Opt<{ scale?: number }>) => single('kiosk', o, (b) => kiosk(b));
/**
 * A gas station forecourt in one prop, street side +Z, traffic running along X. Canopy (width x depth, default
 * 12 x 10.5 m, 4.6 m clear) over two pump islands at z = +-2.4, which leaves THREE lanes: a 3.7 m one between the
 * kerbs (a 1.9 m car plus a driver on either side) and one outside each island under the canopy edge. Pay kiosk behind
 * (hatch facing the pumps), price totem at the front right corner. Footprint by default about 15 x 17 m: x from
 * -width/2 to width/2 + 3, z from -depth/2 - 4.5 to depth/2 + 1.8.
 * Pumps per island follow the width (2 at the default, 1 below 12 m, up to 4): see forecourt().
 * Anchors: serve, customer, item, tag (kiosk); per pump FACE f = 0.. (island +Z first; even = the face looking +Z):
 * pump_f (driver, on the road at the kerb), nozzle_f, stop_f (vehicle, middle of that face's lane, facing -X; the two
 * faces looking onto the middle lane share a stop position); lamp_0..5 (canopy); light_in, light_soffit_0/1 (kiosk);
 * totem; crate_0.
 */
export function makeGasStation(o?: Opt<GasOpts>): Prop {
  const [W, D, clear] = gasSize(o), n = forecourt(W).n;
  return single('gas_station', o, (b) => {
    canopy(b, W, D, clear); b.place(0, 0, ISLAND_Z, 0, () => island(b, W, 0, STOP_OUT, -ISLAND_Z)); b.place(0, 0, -ISLAND_Z, 0, () => island(b, W, n * 2, ISLAND_Z, -STOP_OUT));
    b.place(0, 0, -D / 2 - 3.2, 0, () => kiosk(b)); b.place(W / 2 + 2, 0, D / 2 + 1.5, 0, () => totem(b, gasName(o), gasPrices(o)));
    b.anchor('crate_0', -2.4, 0, -D / 2 - 3.2);
  });
}
