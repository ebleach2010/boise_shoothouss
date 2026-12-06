/**
 * Ground items: everything a player can pick up, buy, hold or throw. Real-world metres (a six-inch player looks UP
 * at a beer bottle), origin on the ground under the item's centre, Y up. Every label and name is invented (see atlas.ts).
 * Telling them apart in the dark: each item carries lit parts that trace ITS OWN outline in its category colour (a
 * bottle is a stack of hoops, a first-aid case a cross, a burger a square with a circle in it), and no two categories
 * share a hue. The pickup beacon is what lets a giant find them at all; its cap shape repeats the category.
 * Cost: an item is ONE draw call (the kit's unified material) and casts no shadow; items with a live part (ember,
 * flame, hologram) add one or two. For a street full of them use makeItemField: one instanced draw per kind.
 * Printed faces are built as the item's own sides (a label is never a sticker over another face), so nothing z-fights.
 * All factories return the common Prop shape with at least a `grip` anchor (where a hand holds it) and a `top`
 * anchor (where a prompt or beacon goes).
 */
import * as THREE from 'three';
import { Builder, GLOW, Prop, UVRect, glow, num, ownAdd, ownGlow, combine } from './kit';
import { atlasUV } from './atlas';

export const RARITY = { common: 0xffd08a, rare: 0x4aa8ff, veryRare: 0xc86bff } as const;
export type Rarity = keyof typeof RARITY;
export const rarityOf = (r: unknown): Rarity => (r === 'rare' || r === 'veryRare' ? r : 'common');
/**
 * Category accent colours: the lit parts of each item, and the colour of its beacon. Spread round the hue circle so
 * that neighbours stay apart after bloom: red 4, orange 25, yellow 51, lime 80, green 127, mint 160, cyan 188,
 * magenta 319 degrees; bandage is a pale pink and blades a pale blue (told apart by saturation, not hue).
 */
export const ACCENT = { cash: 0x30f5b4, ammo: 0xffdc1e, health: 0x34ff4a, bandage: 0xffb4c8, growth: 0xb4ff1e, energy: 0x2ae4ff, booze: 0xff4fc8, food: 0xff7e22, smoke: 0xff3b2e, knife: 0xa8dcff, weapon: 0x9fc8ff } as const;

const PI = Math.PI, H = PI / 2;
/** Faceted look for blades and crushed metal: split the vertices and recompute face normals. */
export const flat = (g: THREE.BufferGeometry) => { const n = g.index ? g.toNonIndexed() : g; if (n !== g) g.dispose(); n.computeVertexNormals(); return n; };

// ---------------------------------------------------------------- cash
/** One banded stack: two half-stacks either side of the lit band, each with half the note printed on its top. */
function cashStack(b: Builder, x: number, y: number, z: number, ry: number) {
  const r = atlasUV('note'), u = (f: number) => r[0] + (r[2] - r[0]) * f;
  b.place(x, y, z, ry, () => {
    for (const s of [-1, 1]) { b.shell('matte', 0x9cbf88, 0.064, 0.02, 0.07, s * 0.048, 0.01, 0, s < 0 ? '+y+x' : '+y-x'); b.quad('label', 0xffffff, 0.064, 0.07, s * 0.048, 0.02, 0, -H, 0, 0, s < 0 ? [u(0), r[1], u(0.4), r[3]] : [u(0.6), r[1], u(1), r[3]]); }
    b.box(glow(ACCENT.cash, 1.3), 0xffffff, 0.032, 0.022, 0.072, 0, 0.011, 0);
  });
}
function cash(b: Builder, size: 0 | 1 | 2) {
  if (size === 0) cashStack(b, 0, 0, 0, 0.2);
  else if (size === 1) { cashStack(b, -0.01, 0, -0.045, 0.08); cashStack(b, 0.012, 0, 0.045, -0.1); cashStack(b, 0, 0.0225, 0, 1.2); } // 0.09 m apart: any closer and their turned corners overlap in one plane
  else { for (let l = 0; l < 2; l++) for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) cashStack(b, (i - 0.5) * 0.166, l * 0.0225, (j - 0.5) * 0.076, (i + j + l) % 2 ? 0.03 : -0.03); cashStack(b, -0.03, 0.045, 0.01, 0.7); cashStack(b, 0.02, 0.0675, -0.01, -0.5); } // the last two lie ACROSS each other, one a layer up: side by side at these angles their tops would overlap in one plane
  const top = size === 0 ? 0.022 : size === 1 ? 0.045 : 0.09; b.anchor('grip', 0, top / 2, 0); b.anchor('top', 0, top, 0);
}

// ---------------------------------------------------------------- ammo box
function ammo(b: Builder) {
  b.shell('matte', 0x4d5a34, 0.28, 0.142, 0.11, 0, 0.071, 0, '+z-z+y'); for (const s of [1, -1]) b.quad('label', 0xffffff, 0.28, 0.142, 0, 0.071, s * 0.055, 0, s > 0 ? 0 : PI, 0, atlasUV('ammo')); // the stencilled sides ARE the can's sides
  b.shell(glow(ACCENT.ammo, 1.4), 0xffffff, 0.28, 0.008, 0.11, 0, 0.146, 0, '+y-y'); b.box('matte', 0x59683c, 0.288, 0.022, 0.118, 0, 0.161, 0); // lit seam, lid
  b.box('metal', 0x30343a, 0.012, 0.07, 0.05, 0.146, 0.12, 0); // latch
  for (const x of [-0.05, 0.05]) b.box('metal', 0x30343a, 0.012, 0.022, 0.012, x, 0.183, 0); b.box('metal', 0x30343a, 0.13, 0.012, 0.022, 0, 0.198, 0); // carry handle
  // loose rounds standing against the can: brass case, bullet lit like a tracer. A row of bright points is the ammo's mark in the dark.
  for (let i = 0; i < 4; i++) { const x = -0.105 + i * 0.03, z = 0.082 + (i % 2) * 0.012; b.cyl('metal', 0xd8a838, 0.011, 0.011, 0.048, x, 0.024, z, 6); b.cyl(glow(ACCENT.ammo, GLOW.accent), 0xffffff, 0.0015, 0.0105, 0.024, x, 0.06, z, 6); }
  b.cyl('metal', 0xd8a838, 0.011, 0.011, 0.048, 0.07, 0.011, 0.1, 6, 0, 0.5, H); b.cyl('metal', 0xb87333, 0.0045, 0.0105, 0.016, 0.098, 0.011, 0.085, 6, 0, 0.5, -H);
  b.anchor('grip', 0, 0.2, 0); b.anchor('top', 0, 0.205, 0);
}

// ---------------------------------------------------------------- health kit and bandage
function health(b: Builder) {
  for (const s of [1, -1]) b.box('gloss', 0xf2f2ee, 0.26, 0.19, 0.039, 0, 0.095, s * 0.0235); b.box('matte', 0x8e9498, 0.264, 0.192, 0.008, 0, 0.096, 0); // two half shells and the seam between them
  for (const x of [-0.045, 0.045]) b.box('gloss', 0x2c3036, 0.014, 0.03, 0.02, x, 0.203, 0); b.box('gloss', 0x2c3036, 0.104, 0.014, 0.02, 0, 0.222, 0); // handle
  for (const x of [-0.085, 0.085]) b.box('metal', 0xb8bec4, 0.03, 0.014, 0.03, x, 0.19, 0); // clasps
  // the cross, embossed 8 mm on both faces. Green: a red cross on white is a protected emblem, not set dressing.
  for (const s of [1, -1]) { const k = glow(ACCENT.health, GLOW.accent); b.box(k, 0xffffff, 0.112, 0.036, 0.008, 0, 0.095, s * 0.047); for (const t of [1, -1]) b.box(k, 0xffffff, 0.036, 0.038, 0.008, 0, 0.095 + t * 0.037, s * 0.047); }
  b.anchor('grip', 0, 0.222, 0); b.anchor('top', 0, 0.23, 0);
}
/**
 * Elastic bandage: a tight tan roll on its side (no cardboard tube: this is not a toilet roll), a lit thread woven
 * round its middle that runs on down the unrolled tail, a clip on the end. In the dark: a hoop with a line leading away.
 */
function bandage(b: Builder) {
  const TAN = 0xd9bd94, DARK = 0xa88c64, k = glow(ACCENT.bandage, 1.5), R = 0.03;
  for (const s of [-1, 1]) {
    b.cyl('matte', TAN, R, R, 0.032, s * 0.0215, R, 0, 12, 0, 0, H, true);
    b.add('matte', DARK, new THREE.CircleGeometry(0.006, 12), s * 0.0375, R, 0, 0, s * H); b.add('matte', TAN, new THREE.RingGeometry(0.006, 0.012, 12), s * 0.0375, R, 0, 0, s * H);
    b.add(k, 0xffffff, new THREE.RingGeometry(0.012, 0.016, 12), s * 0.0375, R, 0, 0, s * H); b.add('matte', TAN, new THREE.RingGeometry(0.016, 0.022, 12), s * 0.0375, R, 0, 0, s * H);
    b.add('matte', DARK, new THREE.RingGeometry(0.022, 0.0235, 12), s * 0.0375, R, 0, 0, s * H); b.add('matte', TAN, new THREE.RingGeometry(0.0235, R, 12), s * 0.0375, R, 0, 0, s * H);
  }
  b.cyl(k, 0xffffff, R, R, 0.011, 0, R, 0, 12, 0, 0, H, true);
  for (const [z, len, y, rx] of [[0.075, 0.15, 0.001, 0], [0.165, 0.036, 0.0085, -0.45]] as const) { // the tail on the ground, curling up at its end
    for (const s of [-1, 1]) b.box('matte', TAN, 0.032, 0.002, len, s * 0.0215, y, z, rx); b.box(k, 0xffffff, 0.011, 0.002, len, 0, y, z, rx); }
  b.box('metal', 0xb8bec4, 0.03, 0.004, 0.01, 0, 0.0175, 0.176, -0.45);
  b.anchor('grip', 0, R, 0); b.anchor('top', 0, 0.065, 0);
}

// ---------------------------------------------------------------- growth shot
function growth(b: Builder) {
  const tilt = Math.atan2(0.026, 0.117); // rests on its finger flange and the needle tip
  b.place(0.03, 0, 0, 0, () => {
    const y = 0.026, x = -0.032, c = x - 0.002, dose = glow(ACCENT.growth, GLOW.strong);
    b.cyl('metal', 0xdfe6ec, 0.002, 0.002, 0.036, x - 0.067, y, 0, 6, 0, 0, H); b.cyl('gloss', 0xf2f2ee, 0.004, 0.008, 0.012, x - 0.043, y, 0, 8, 0, 0, H);
    // the glowing dose, in four lengths with the dark graduation rings BETWEEN them (not wrapped over them)
    for (let i = 0; i < 4; i++) { const cx = c + (i - 1.5) * 0.01825; b.cyl(dose, 0xffffff, 0.013, 0.013, 0.01525, cx, y, 0, 10, 0, 0, H, true); if (i < 3) b.cyl('matte', 0x16181c, 0.013, 0.013, 0.003, cx + 0.009125, y, 0, 10, 0, 0, H, true); }
    b.cyl('gloss', 0xf2f2ee, 0.0145, 0.0145, 0.004, x - 0.038, y, 0, 10, 0, 0, H); b.cyl('gloss', 0xf2f2ee, 0.0135, 0.0135, 0.003, c + 0.0355, y, 0, 10, 0, 0, H); b.box('gloss', 0xf2f2ee, 0.005, 0.052, 0.022, x + 0.0375, y, 0);
    b.cyl('gloss', 0xd8dce0, 0.0045, 0.0045, 0.042, x + 0.058, y, 0, 6, 0, 0, H); b.cyl('gloss', 0x2c3036, 0.014, 0.014, 0.006, x + 0.081, y, 0, 10, 0, 0, H);
  }, 1, 0, tilt);
  b.anchor('grip', 0.03, 0.03, 0); b.anchor('needle', -0.085, 0.004, 0); b.anchor('top', 0, 0.06, 0);
}

// ---------------------------------------------------------------- drinks
/** Energy can: the printed wall between two lit hoops. Two equal circles, one above the other, is the can's mark in the dark. */
function energyCan(b: Builder) {
  const k = glow(ACCENT.energy, GLOW.accent);
  b.cyl('metal', 0xc8ced4, 0.03, 0.024, 0.013, 0, 0.0065, 0, 14); b.cyl(k, 0xffffff, 0.03, 0.03, 0.007, 0, 0.0165, 0, 14, 0, 0, 0, true);
  b.wrap('label', 0xffffff, 0.03, 0.112, 0, 0.076, 0, atlasUV('energy'), PI * 2, 14); b.cyl(k, 0xffffff, 0.03, 0.03, 0.007, 0, 0.1355, 0, 14, 0, 0, 0, true);
  b.cyl('metal', 0xc8ced4, 0.0245, 0.03, 0.014, 0, 0.146, 0, 14); b.cyl('metal', 0xaab0b6, 0.0235, 0.0245, 0.003, 0, 0.1545, 0, 14); b.box('metal', 0xe0e4e8, 0.011, 0.002, 0.02, 0, 0.157, 0.004);
  b.anchor('grip', 0, 0.075, 0); b.anchor('mouth', 0, 0.158, 0.012); b.anchor('top', 0, 0.16, 0);
}
/**
 * The thrown object: the same can, drained and crushed in the fist. Lies on its side along X, bent at the waist.
 * Both rims and a wide collar at the bend are lit: it has to be findable where it lands, far from the thrower.
 */
function emptyCan(b: Builder) {
  const r = atlasUV('energy'), vm = (r[1] + r[3]) / 2, lo: UVRect = [r[0], r[1], r[2], vm], hi: UVRect = [r[0], vm, r[2], r[3]], sq = 0.66, bend = 0.22, k = glow(ACCENT.energy, 1.4);
  const fr = (top: number, bot: number, h: number) => flat(new THREE.CylinderGeometry(top, bot, h, 9, 1, true).scale(sq, 1, 1)), end = (top: number, bot: number) => new THREE.CylinderGeometry(top, bot, 0.006, 9).scale(sq, 1, 1);
  b.place(0, 0.03 * sq, 0, 0, () => {
    // each half is built along its own axis (local +Y = world +X): printed wall from the waist, lit rim, end cap
    b.place(-0.034, 0, 0.007, bend, () => { b.add('label', 0xffffff, fr(0.017, 0.0281, 0.06), 0, 0.005, 0, 0, 0, 0, null, lo); b.add(k, 0xffffff, fr(0.0281, 0.03, 0.01), 0, -0.03, 0); b.add('metal', 0xc8ced4, end(0.027, 0.021), 0, -0.037, 0); }, 1, 0, -H);
    b.place(0.034, 0, 0.007, -bend, () => { b.add('label', 0xffffff, fr(0.0281, 0.017, 0.06), 0, -0.005, 0, 0, 0, 0, null, hi); b.add(k, 0xffffff, fr(0.03, 0.0281, 0.01), 0, 0.03, 0); b.add('metal', 0xc8ced4, end(0.021, 0.027), 0, 0.037, 0); }, 1, 0, -H);
    b.add(k, 0xffffff, new THREE.CylinderGeometry(0.0205, 0.0205, 0.014, 9, 1, true).scale(sq, 1, 1), 0, 0, 0, 0, 0, H);
  });
  b.anchor('grip', 0, 0.02, 0); b.anchor('top', 0, 0.045, 0);
}
/** Longneck bottle, built as a stack: lit base, glass, the label let into the wall, lit shoulder line, lit neck ring, lit crown cap. */
function beer(b: Builder) {
  const G = 0x5a2e0c, k = glow(ACCENT.booze, 1.5), wall = (cls: string, col: number, r0: number, r1: number, y0: number, y1: number) => b.cyl(cls, col, r1, r0, y1 - y0, 0, (y0 + y1) / 2, 0, 12, 0, 0, 0, true);
  b.cyl(k, 0xffffff, 0.031, 0.031, 0.008, 0, 0.004, 0, 12); wall('gloss', G, 0.031, 0.031, 0.008, 0.037);
  b.wrap('label', 0xffffff, 0.031, 0.062, 0, 0.068, 0, atlasUV('lager'), PI, 6); b.add('gloss', G, new THREE.CylinderGeometry(0.031, 0.031, 0.062, 6, 1, true, H, PI), 0, 0.068, 0); // label on the front half, glass on the back half, same twelve-sided wall as the rest
  wall('gloss', G, 0.031, 0.031, 0.099, 0.113); wall(k, 0xffffff, 0.031, 0.031, 0.113, 0.12); b.lathe('gloss', G, [0.031, 0.12, 0.027, 0.14, 0.0155, 0.176], 0, 0, 0, 12);
  wall(k, 0xffffff, 0.0155, 0.015, 0.176, 0.183); wall('gloss', G, 0.015, 0.0145, 0.183, 0.196); wall('metal', 0xc8a040, 0.0145, 0.0135, 0.196, 0.218);
  b.cyl('gloss', G, 0.0155, 0.0155, 0.007, 0, 0.2215, 0, 12); b.cyl(k, 0xffffff, 0.0165, 0.0165, 0.008, 0, 0.229, 0, 12);
  b.anchor('grip', 0, 0.09, 0); b.anchor('mouth', 0, 0.234, 0); b.anchor('top', 0, 0.236, 0);
}
/** Square bottle, also a stack: lit base, glass, label section, glass, lit shoulder line, sloped shoulder, neck, lit stopper. Square hoops, where the beer's are round. */
function liquor(b: Builder) {
  const A = 0xb0621a, k = glow(ACCENT.booze, 1.5), w = 0.084, d = 0.058;
  b.shell(k, 0xffffff, w, 0.008, d, 0, 0.004, 0, '+y'); b.shell('gloss', A, w, 0.032, d, 0, 0.024, 0, '+y-y');
  b.shell('gloss', A, w, 0.056, d, 0, 0.068, 0, '+y-y+z-z'); for (const s of [1, -1]) b.quad('label', 0xffffff, w, 0.056, 0, 0.068, (s * d) / 2, 0, s > 0 ? 0 : PI, 0, atlasUV('rye'));
  b.shell('gloss', A, w, 0.046, d, 0, 0.119, 0, '+y-y'); b.shell(k, 0xffffff, w, 0.008, d, 0, 0.146, 0, '+y-y');
  b.add('gloss', A, new THREE.CylinderGeometry(0.02, 0.0594, 0.036, 4).rotateY(PI / 4).scale(1, 1, 0.69), 0, 0.168, 0);
  b.cyl('gloss', A, 0.0145, 0.0145, 0.046, 0, 0.207, 0, 10); b.cyl('metal', 0xc8a040, 0.0165, 0.0165, 0.006, 0, 0.226, 0, 10);
  b.cyl('matte', 0x9a6a3a, 0.014, 0.014, 0.012, 0, 0.235, 0, 10); b.cyl(k, 0xffffff, 0.021, 0.021, 0.014, 0, 0.248, 0, 10);
  b.anchor('grip', 0, 0.1, 0); b.anchor('mouth', 0, 0.256, 0); b.anchor('top', 0, 0.258, 0);
}

// ---------------------------------------------------------------- food
/** Burger in an open box. Lit: the rim of the box on three sides and a hoop round the bun, a square with a circle in it. */
function burger(b: Builder) {
  const k = glow(ACCENT.food, 1.5), BOX = 0xd8a040, z = 0.008;
  b.box('matte', BOX, 0.13, 0.035, 0.13, 0, 0.0175, 0); b.box(k, 0xffffff, 0.13, 0.004, 0.004, 0, 0.037, 0.063); for (const s of [1, -1]) b.box(k, 0xffffff, 0.004, 0.004, 0.126, s * 0.063, 0.037, -0.002);
  b.cyl(k, 0xffffff, 0.051, 0.051, 0.005, 0, 0.0375, z, 12, 0, 0, 0, true);
  b.place(0, 0.035, -0.065, 0, () => { b.shell('matte', BOX, 0.13, 0.028, 0.13, 0, 0.014, 0.065, '+y'); b.quad('label', 0xffffff, 0.13, 0.13, 0, 0.028, 0.065, -H, 0, 0, atlasUV('burger')); }, 1, -1.0); // the printed lid top IS the lid's top
  b.cyl('matte', 0xd89a4a, 0.045, 0.043, 0.012, 0, 0.041, z, 12); b.cyl('matte', 0x4a2414, 0.048, 0.048, 0.012, 0, 0.053, z, 12);
  b.box('gloss', 0xffc93a, 0.082, 0.004, 0.082, 0, 0.061, z, 0, PI / 4); b.cyl('matte', 0x5aa832, 0.051, 0.051, 0.004, 0, 0.065, z, 9);
  b.ball('matte', 0xd89a4a, 0.046, 0, 0.066, z, 1, 0.6, 1, 12);
  b.anchor('grip', 0, 0.02, 0.05); b.anchor('top', 0, 0.14, 0);
}
/** Hot dog in a paper tray. Lit: the zigzag of mustard, the only wavy line on the street. */
function hotdog(b: Builder) {
  b.box('matte', 0xf4efe6, 0.17, 0.008, 0.05, 0, 0.004, 0); for (const s of [1, -1]) { b.box('matte', 0xf4efe6, 0.17, 0.03, 0.004, 0, 0.018, s * 0.031, s * 0.4); b.box('matte', 0xc8281e, 0.172, 0.006, 0.008, 0, 0.026, s * 0.0345, s * 0.4); }
  const cap = (r: number, l: number) => new THREE.CapsuleGeometry(r, l, 2, 7).rotateZ(H);
  for (const s of [1, -1]) b.add('matte', 0xd9a45a, cap(0.019, 0.1), 0, 0.027, s * 0.013); b.add('gloss', 0xa8412a, cap(0.0145, 0.13), 0, 0.041, 0);
  const pts: number[] = []; for (let i = 0; i <= 8; i++) pts.push(-0.06 + i * 0.015, 0.0575, (i % 2 ? 1 : -1) * 0.008);
  b.tube(glow(ACCENT.food, 1.5), 0xffffff, pts, 0.004, 16, 3);
  b.anchor('grip', 0, 0.02, 0); b.anchor('top', 0, 0.065, 0);
}
/** Snack bag. Lit: both crimped seams, two bars a bag-height apart. */
function snack(b: Builder) {
  b.place(0, 0, 0, 0, () => {
    const g = new THREE.BoxGeometry(0.15, 0.2, 0.06, 2, 6, 1), p = g.attributes.position; // pillow bag: pinched flat at both crimps, fat in the middle
    for (let i = 0; i < p.count; i++) { const t = p.getY(i) / 0.1, k = 1 - Math.pow(Math.abs(t), 2.4) * 0.94; p.setZ(i, p.getZ(i) * k); p.setX(i, p.getX(i) * (0.94 + 0.06 * k)); }
    g.computeVertexNormals(); b.add('label', 0xffffff, g, 0, 0.114, 0, 0, 0, 0, null, atlasUV('chips'));
    for (const [ym, yg] of [[0.004, 0.011], [0.224, 0.217]]) { b.box('metal', 0xd8dce0, 0.15, 0.008, 0.004, 0, ym, 0); b.box(glow(ACCENT.food, 1.5), 0xffffff, 0.15, 0.006, 0.006, 0, yg, 0); } // foil crimp, then the lit seam, stacked
  }, 1, -0.16);
  b.anchor('grip', 0, 0.12, 0); b.anchor('top', 0, 0.23, -0.03);
}

// ---------------------------------------------------------------- smoking
/** Open cigarette pack. Lit: the band round its open top, a small red rectangle. */
function cigPack(b: Builder) {
  b.shell('matte', 0xf2f0ea, 0.056, 0.06, 0.023, 0, 0.03, 0, '+z+y'); b.quad('label', 0xffffff, 0.056, 0.06, 0, 0.03, 0.0115, 0, 0, 0, atlasUV('smokes')); // the printed front IS the front
  b.shell(glow(ACCENT.smoke, 1.5), 0xffffff, 0.056, 0.005, 0.023, 0, 0.0625, 0, '-y'); b.box('metal', 0xd8dce0, 0.05, 0.003, 0.019, 0, 0.0655, 0);
  b.place(0, 0.065, -0.0115, 0, () => b.box('matte', 0x1c2c5a, 0.056, 0.022, 0.023, 0, 0.011, 0.0115), 1, -1.9); // flip-top, thrown back
  for (let i = 0; i < 5; i++) { const x = -0.018 + i * 0.009, up = i === 3 ? 0.014 : 0; b.cyl('matte', 0xd9a066, 0.004, 0.004, 0.02 + up, x, 0.075 + up / 2, 0.004, 6); }
  for (let i = 0; i < 4; i++) b.cyl('matte', 0xd9a066, 0.004, 0.004, 0.014, -0.0135 + i * 0.009, 0.072, -0.004, 6);
  b.anchor('grip', 0, 0.035, 0); b.anchor('top', 0, 0.1, 0);
}
/** Lighter body. A thin lit band so it can be found when its flame is out; the flame itself belongs to makeItem. */
function lighter(b: Builder) {
  b.box('gloss', 0x2a7de8, 0.024, 0.046, 0.012, 0, 0.023, 0); b.shell(glow(ACCENT.smoke, 1.5), 0xffffff, 0.024, 0.004, 0.012, 0, 0.048, 0, '+y-y'); b.shell('gloss', 0x2a7de8, 0.024, 0.008, 0.012, 0, 0.054, 0, '-y');
  b.box('metal', 0xc8ced4, 0.022, 0.014, 0.011, 0, 0.065, 0); b.cyl('metal', 0x6a7078, 0.0045, 0.0045, 0.008, -0.004, 0.073, 0, 8, H); b.box('gloss', 0xd82a1e, 0.009, 0.006, 0.01, 0.007, 0.0735, 0);
  b.anchor('grip', 0, 0.03, 0); b.anchor('flame', -0.006, 0.076, 0); b.anchor('top', 0, 0.11, 0);
}

// ---------------------------------------------------------------- throwing knife
/**
 * Knife in the repo's weapon convention: points down -Z, grip at the origin, blade flat in the XZ plane.
 * Lit: a broad fuller down the blade, the cross-guard and the pommel ring. A dagger drawn in three strokes of cold light.
 */
function knife(b: Builder) {
  const k = glow(ACCENT.knife, 1.6);
  b.add('metal', 0xc9d2da, flat(new THREE.LatheGeometry([new THREE.Vector2(0.008, 0), new THREE.Vector2(0.018, 0.03), new THREE.Vector2(0.015, 0.075), new THREE.Vector2(0, 0.14)], 4).scale(1, 1, 0.1).rotateX(-H)), 0, 0, -0.005);
  b.box('metal', 0x5a626c, 0.013, 0.004, 0.09, 0, 0, 0.04); for (let i = 0; i < 6; i++) b.box('matte', i % 2 ? 0x8a1e1e : 0xa82a24, 0.0152, 0.0062, 0.0105, 0, 0, 0.016 + i * 0.0115); // cord-wrapped grip
  b.add(k, 0xffffff, new THREE.TorusGeometry(0.012, 0.0034, 4, 10).rotateX(H), 0, 0, 0.096); b.box(k, 0xffffff, 0.038, 0.0066, 0.006, 0, 0, 0.004); b.box(k, 0xffffff, 0.007, 0.0056, 0.1, 0, 0, -0.064);
}

// ---------------------------------------------------------------- deploy capsules
export type DeployKind = 'car' | 'motorcycle' | 'helicopter';
export const DEPLOY_RARITY: Record<DeployKind, Rarity> = { car: 'common', motorcycle: 'rare', helicopter: 'veryRare' };
/** Flat pictograms, about 2 units wide and 0.9 tall, drawn nose-left. Original shapes: a generic saloon, bike and light utility helicopter. */
function iconShapes(kind: DeployKind): THREE.Shape[] {
  const quad = (ax: number, ay: number, bx: number, by: number, wa: number, wb = wa) => { const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l; const s = new THREE.Shape(); s.moveTo(ax + nx * wa, ay + ny * wa); s.lineTo(bx + nx * wb, by + ny * wb); s.lineTo(bx - nx * wb, by - ny * wb); s.lineTo(ax - nx * wa, ay - ny * wa); s.closePath(); return s; };
  const ring = (x: number, y: number, r: number, hole: number) => { const s = new THREE.Shape(); s.absarc(x, y, r, 0, PI * 2, false); if (hole > 0) { const h = new THREE.Path(); h.absarc(x, y, hole, 0, PI * 2, true); s.holes.push(h); } return s; };
  const pts = (p: number[]) => { const s = new THREE.Shape(); s.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) s.lineTo(p[i], p[i + 1]); s.closePath(); return s; };
  if (kind === 'car') {
    const body = new THREE.Shape(); body.moveTo(-1, 0.24); body.lineTo(-0.98, 0.44); body.lineTo(-0.6, 0.52); body.lineTo(-0.36, 0.8); body.lineTo(0.36, 0.8); body.lineTo(0.64, 0.52); body.lineTo(0.97, 0.47); body.lineTo(1, 0.24);
    body.lineTo(0.8, 0.24); body.absarc(0.58, 0.2, 0.22, 0.18, PI - 0.18, false); body.lineTo(-0.36, 0.24); body.absarc(-0.58, 0.2, 0.22, 0.18, PI - 0.18, false); body.closePath();
    const w1 = new THREE.Path(); w1.moveTo(-0.44, 0.54); w1.lineTo(-0.28, 0.73); w1.lineTo(-0.04, 0.73); w1.lineTo(-0.04, 0.54); w1.closePath(); const w2 = new THREE.Path(); w2.moveTo(0.05, 0.54); w2.lineTo(0.05, 0.73); w2.lineTo(0.3, 0.73); w2.lineTo(0.47, 0.54); w2.closePath(); body.holes.push(w1, w2);
    return [body, ring(-0.58, 0.17, 0.16, 0.06), ring(0.58, 0.17, 0.16, 0.06)];
  }
  if (kind === 'motorcycle') return [ring(-0.66, 0.3, 0.3, 0.19), ring(0.66, 0.3, 0.3, 0.19), pts([-0.4, 0.5, -0.12, 0.74, 0.16, 0.66, 0.6, 0.72, 0.66, 0.6, 0.3, 0.5, 0.06, 0.3, -0.26, 0.3]), quad(-0.66, 0.3, -0.36, 0.86, 0.04), quad(-0.5, 0.84, -0.22, 0.95, 0.035), quad(0.66, 0.3, 0.1, 0.4, 0.04)];
  const hull = new THREE.Shape(); hull.absellipse(-0.25, 0.42, 0.52, 0.25, 0, PI * 2, false, 0); const win = new THREE.Path(); win.moveTo(-0.68, 0.42); win.lineTo(-0.52, 0.6); win.lineTo(-0.3, 0.6); win.lineTo(-0.3, 0.42); win.closePath(); hull.holes.push(win);
  return [hull, quad(0.15, 0.5, 1, 0.58, 0.07, 0.03), pts([0.86, 0.56, 1, 0.9, 1.04, 0.56]), ring(1, 0.62, 0.11, 0.05), quad(-0.25, 0.64, -0.25, 0.82, 0.04), quad(-1.05, 0.83, 0.55, 0.83, 0.025), quad(-0.72, 0.05, 0.3, 0.05, 0.022), quad(-0.5, 0.05, -0.42, 0.2, 0.02), quad(0.0, 0.05, -0.08, 0.2, 0.02)];
}
/** A deploy icon as flat geometry, `w` metres wide, centred on x with its base on y = 0. Exported for HUD-in-world use. */
export function deployIcon(kind: DeployKind, w = 0.2): THREE.BufferGeometry { const s = w / 2.1; return new THREE.ShapeGeometry(iconShapes(kind), 12).scale(s, s, s); }

export interface ItemOpts { scale?: number; lit?: boolean; rarity?: Rarity }
export type ItemState = number | { t?: number; lit?: boolean; drag?: number };
const tOf = (s: ItemState) => num(typeof s === 'number' ? s : s?.t, 0), obj = (s: ItemState): { t?: number; lit?: boolean; drag?: number } | null => (s !== null && typeof s === 'object' ? s : null);
/** How a deploy capsule's hologram moves: turn (radians) and bob (metres at scale 1) at time t. Shared by makeItem and makeItemField. */
const holoTurn = (t: number) => t * 1.3, holoBob = (t: number) => Math.sin(t * 2.1) * 0.008;

function makeDeploy(kind: DeployKind, o: ItemOpts | null | undefined): Prop<ItemState> {
  const s = num(o?.scale, 1, 0.01, 1000), col = RARITY[DEPLOY_RARITY[kind]], k = glow(col, GLOW.accent);
  const b = new Builder('deploy_' + kind, false, true); // the puck, its lit ring and the pictogram on its top: one draw
  b.place(0, 0, 0, 0, () => {
    b.lathe('metal', 0x2a2e36, [0, 0, 0.115, 0, 0.1054, 0.0255], 0, 0, 0, 12); b.cyl(k, 0xffffff, 0.1021, 0.1054, 0.009, 0, 0.03, 0, 12, 0, 0, 0, true); b.lathe('metal', 0x2a2e36, [0.1021, 0.0345, 0.1, 0.04, 0.09, 0.04], 0, 0, 0, 12);
    b.cyl('matte', 0x101216, 0.092, 0.092, 0.006, 0, 0.043, 0, 12);
    for (let i = 0; i < 3; i++) { const a = i * PI * 2 / 3 + 0.5; b.box('metal', 0x50565e, 0.03, 0.05, 0.03, Math.cos(a) * 0.108, 0.025, Math.sin(a) * 0.108, 0, -a); }
    b.add(k, 0xffffff, deployIcon(kind, 0.13).translate(0, -0.03, 0), 0, 0.049, 0, -H);
    b.anchor('grip', 0, 0.02, 0); b.anchor('icon', 0, 0.2, 0); b.anchor('top', 0, 0.32, 0);
  }, s);
  const base = b.finish();
  // the hologram: the same pictogram standing over the puck, slowly turning so it reads from every side
  const h = new Builder('holo', false), hm = ownGlow(col, GLOW.strong); hm.side = THREE.DoubleSide; const hk = h.own('holo', hm), cone = h.own('cone', ownAdd(col, 0.35));
  h.place(0, 0, 0, 0, () => { h.add(hk, 0xffffff, deployIcon(kind, 0.22), 0, 0.105, 0); h.add(cone, 0xffffff, new THREE.CylinderGeometry(0.1, 0.03, 0.1, 10, 1, true), 0, 0.096, 0, 0, 0, 0, (_x, y) => 0.5 - y * 5); }, s);
  const holo = h.finish(); holo.group.name = 'holo';
  return combine<ItemState>('deploy_' + kind, [base, holo], (st) => { const t = tOf(st); holo.group.rotation.y = holoTurn(t); holo.group.position.y = holoBob(t) * s; });
}

// ---------------------------------------------------------------- the item table
export const ITEM_KINDS = ['cash_s', 'cash_m', 'cash_l', 'ammo', 'health', 'bandage', 'growth', 'energy', 'can_empty', 'beer', 'liquor', 'burger', 'hotdog', 'snack', 'cig_pack', 'cigarette', 'lighter', 'knife', 'knife_stuck', 'deploy_car', 'deploy_motorcycle', 'deploy_helicopter'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
/** Beacon cap shapes, one per kind of loot, so a beacon says what is under it even where two colours look alike. */
export const BEACON_STYLES = ['money', 'supply', 'medical', 'consumable', 'vehicle'] as const;
export type BeaconStyle = 0 | 1 | 2 | 3 | 4;
/** Accent (= beacon) colour, beacon cap and triangle ceiling per item. The ceilings are checked by client/test/props.test.ts. */
export const ITEM_INFO: Record<ItemKind, { accent: number; beacon: BeaconStyle; maxTris: number; what: string }> = {
  cash_s: { accent: ACCENT.cash, beacon: 0, maxTris: 40, what: 'one banded stack of notes' }, cash_m: { accent: ACCENT.cash, beacon: 0, maxTris: 110, what: 'three stacks' }, cash_l: { accent: ACCENT.cash, beacon: 0, maxTris: 360, what: 'a brick of ten stacks' },
  ammo: { accent: ACCENT.ammo, beacon: 1, maxTris: 350, what: 'ammo can with loose rounds' }, health: { accent: ACCENT.health, beacon: 2, maxTris: 190, what: 'first-aid case, lit cross' },
  bandage: { accent: ACCENT.bandage, beacon: 2, maxTris: 460, what: 'elastic bandage roll with a loose tail' }, growth: { accent: ACCENT.growth, beacon: 2, maxTris: 380, what: 'glowing injector' },
  energy: { accent: ACCENT.energy, beacon: 3, maxTris: 290, what: 'full energy drink can' }, can_empty: { accent: ACCENT.energy, beacon: 3, maxTris: 180, what: 'crushed empty can (the thrown object)' },
  beer: { accent: ACCENT.booze, beacon: 3, maxTris: 400, what: 'longneck beer bottle' }, liquor: { accent: ACCENT.booze, beacon: 3, maxTris: 260, what: 'square liquor bottle' },
  burger: { accent: ACCENT.food, beacon: 3, maxTris: 440, what: 'burger in an open box' }, hotdog: { accent: ACCENT.food, beacon: 3, maxTris: 590, what: 'hot dog in a paper tray' }, snack: { accent: ACCENT.food, beacon: 3, maxTris: 150, what: 'snack bag' },
  cig_pack: { accent: ACCENT.smoke, beacon: 3, maxTris: 300, what: 'open cigarette pack' }, cigarette: { accent: ACCENT.smoke, beacon: 3, maxTris: 80, what: 'single cigarette, lit' }, lighter: { accent: ACCENT.smoke, beacon: 3, maxTris: 150, what: 'lighter, lit' },
  knife: { accent: ACCENT.knife, beacon: 1, maxTris: 250, what: 'throwing knife, flat' }, knife_stuck: { accent: ACCENT.knife, beacon: 1, maxTris: 250, what: 'throwing knife stuck in a surface' },
  deploy_car: { accent: RARITY.common, beacon: 4, maxTris: 600, what: 'car deploy capsule (common)' }, deploy_motorcycle: { accent: RARITY.rare, beacon: 4, maxTris: 480, what: 'motorcycle deploy capsule (rare)' }, deploy_helicopter: { accent: RARITY.veryRare, beacon: 4, maxTris: 430, what: 'helicopter deploy capsule (very rare)' },
};
const itemKind = (k: unknown): ItemKind => ((ITEM_KINDS as readonly unknown[]).includes(k) ? (k as ItemKind) : 'cash_s');

/**
 * Build one ground item. `scale` multiplies the real-world size (use it to fit an item to a hand). Items with a live
 * part take update(t) or update({ t, lit, drag }): the cigarette's ember pulses and brightens on a drag, the lighter's
 * flame flickers and can be put out, deploy capsules turn their hologram. Draw calls: 1, cigarette and lighter 2,
 * deploy capsules 3. Nothing here casts a shadow.
 */
export function makeItem(kind: ItemKind, o?: ItemOpts | null): Prop<ItemState> {
  kind = itemKind(kind);
  if (kind === 'deploy_car') return makeDeploy('car', o); if (kind === 'deploy_motorcycle') return makeDeploy('motorcycle', o); if (kind === 'deploy_helicopter') return makeDeploy('helicopter', o);
  const s = num(o?.scale, 1, 0.01, 1000), b = new Builder(kind, false, true); let update: ((s: ItemState) => void) | undefined;
  b.place(0, 0, 0, 0, () => {
    switch (kind) {
      case 'cash_s': cash(b, 0); break; case 'cash_m': cash(b, 1); break; case 'cash_l': cash(b, 2); break;
      case 'ammo': ammo(b); break; case 'health': health(b); break; case 'bandage': bandage(b); break; case 'growth': growth(b); break;
      case 'energy': energyCan(b); break; case 'can_empty': emptyCan(b); break; case 'beer': beer(b); break; case 'liquor': liquor(b); break;
      case 'burger': burger(b); break; case 'hotdog': hotdog(b); break; case 'snack': snack(b); break; case 'cig_pack': cigPack(b); break;
      case 'knife': b.place(0, 0.0035, 0.02, 0, () => knife(b)); b.anchor('grip', 0, 0.006, 0.06); b.anchor('tip', 0, 0.003, -0.125); b.anchor('top', 0, 0.02, 0); break;
      case 'knife_stuck': { const lean = 0.35, bury = 0.045, y = (0.135 - bury) * Math.cos(lean); // -Z (the point) turned down into the surface, leaning back
        b.place(0, y, 0, 0, () => knife(b), 1, -H + lean); b.anchor('grip', 0, y + 0.06, 0.02); b.anchor('tip', 0, 0, 0); b.anchor('top', 0, y + 0.11, 0.04); break; }
      case 'cigarette': { const ember = ownGlow(ACCENT.smoke, GLOW.accent), k = b.own('ember', ember), r = 0.005; const lit = o?.lit !== false;
        b.cyl('matte', 0xd9a066, r, r, 0.022, -0.031, r, 0, 6, 0, 0, H); b.cyl('matte', 0xf4f2ec, r, r, 0.05, 0.005, r, 0, 6, 0, 0, H, true); b.cyl('matte', lit ? 0x8a8a8a : 0xf4f2ec, r, r * 0.9, 0.006, 0.033, r, 0, 6, 0, 0, H, true);
        b.cyl(k, 0xffffff, r * 0.9, r * 0.6, 0.006, 0.039, r, 0, 6, 0, 0, H); b.anchor('grip', -0.03, r, 0); b.anchor('ember', 0.042, r, 0); b.anchor('top', 0, 0.02, 0);
        update = (st) => { const t = tOf(st), on = obj(st)?.lit === false ? 0 : lit ? 1 : 0, drag = num(obj(st)?.drag, 0, 0, 1); ember.emissiveIntensity = on * (GLOW.accent * (0.75 + 0.25 * Math.sin(t * 5.3)) + drag * 4); }; break; }
      case 'lighter': { lighter(b); const flame = ownGlow(0xffb040, GLOW.strong), k = b.own('flame', flame);
        b.lathe(k, 0xffffff, [0, 0.003, 0.0038, 0.006, 0.0046, 0.012, 0.0022, 0.024, 0, 0.032], -0.006, 0.074, 0, 6);
        update = (st) => { const t = tOf(st), on = obj(st)?.lit === false ? 0 : 1; flame.emissiveIntensity = on * GLOW.strong * (0.8 + 0.2 * Math.sin(t * 23) * Math.sin(t * 7.1)); flame.visible = on > 0; }; break; }
    }
  }, s);
  const p = b.finish<ItemState>(update); if (kind === 'lighter' && o?.lit === false) p.update?.({ lit: false }); return p;
}

/**
 * Many loose items, few draw calls: one InstancedMesh per kind (and per live part), built from one prototype of each
 * kind the first time it is added. 40 items of a dozen kinds cost about 14 draws instead of 40. add() returns a handle
 * for remove() / move(). update(t) turns the holograms and pulses embers and flames (all of a kind together); it
 * allocates nothing, and rewrites matrices only for deploy capsules.
 */
export function makeItemField(o?: { max?: number } | null) {
  const max = Math.round(num(o?.max, 128, 1, 4096)), group = new THREE.Group(); group.name = 'items';
  interface Layer { proto: Prop<ItemState>; meshes: THREE.InstancedMesh[]; spin: boolean[]; ids: number[]; tris: number[]; dirty: boolean }
  interface Slot { kind: ItemKind; x: number; y: number; z: number; ry: number; s: number }
  const layers = new Map<ItemKind, Layer>(), list: Layer[] = [], slots = new Map<number, Slot>(), materials: THREE.Material[] = []; // `list` is `layers` as an array: update() walks it without making an iterator
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3(); let next = 1, dead = false, time = 0;
  const layer = (kind: ItemKind) => {
    let l = layers.get(kind); if (l) return l;
    const proto = makeItem(kind); l = { proto, meshes: [], spin: [], ids: [], tris: [], dirty: true }; proto.group.updateMatrixWorld(true);
    proto.group.traverse((n) => { const src = n as THREE.Mesh; if (!src.isMesh) return;
      const im = new THREE.InstancedMesh(src.geometry, src.material, max); im.count = 0; im.name = kind + ':' + src.name; im.castShadow = false; im.receiveShadow = src.receiveShadow; group.add(im);
      l!.meshes.push(im); l!.spin.push(src.parent?.name === 'holo'); l!.tris.push((src.geometry.index?.count ?? 0) / 3); });
    for (const mt of proto.materials) if (!materials.includes(mt)) materials.push(mt);
    layers.set(kind, l); list.push(l); return l;
  };
  /** matrix of slot `s` for a static part, or for a hologram part at time `t` */
  const matrix = (s: Slot, spin: boolean) => { q.setFromEuler(e.set(0, s.ry + (spin ? holoTurn(time) : 0), 0)); return m.compose(p.set(s.x, s.y + (spin ? holoBob(time) * s.s : 0), s.z), q, sc.set(s.s, s.s, s.s)); };
  const write = (l: Layer, i: number) => { const s = slots.get(l.ids[i])!; for (let k = 0; k < l.meshes.length; k++) l.meshes[k].setMatrixAt(i, matrix(s, l.spin[k])); l.dirty = true; };
  return {
    group, materials, anchors: {} as Record<string, THREE.Object3D>, tris: 0, draws: 0,
    /** Put an item on the ground at a world position, turned `ry`, `scale` times real size. Returns 0 when that kind's layer is full. */
    add(kind: ItemKind, x: number, y: number, z: number, ry = 0, scale = 1): number {
      kind = itemKind(kind); const l = layer(kind); if (l.ids.length >= max) return 0; const id = next++;
      slots.set(id, { kind, x: num(x, 0), y: num(y, 0), z: num(z, 0), ry: num(ry, 0), s: num(scale, 1, 0.01, 1000) }); l.ids.push(id); write(l, l.ids.length - 1); return id;
    },
    move(id: number, x: number, y: number, z: number, ry?: number) { const s = slots.get(id); if (!s) return; s.x = num(x, s.x); s.y = num(y, s.y); s.z = num(z, s.z); s.ry = num(ry, s.ry); const l = layers.get(s.kind)!; write(l, l.ids.indexOf(id)); },
    remove(id: number) { const s = slots.get(id); if (!s) return; slots.delete(id); const l = layers.get(s.kind)!, i = l.ids.indexOf(id), last = l.ids.length - 1; if (i !== last) { l.ids[i] = l.ids[last]; l.ids.pop(); write(l, i); } else l.ids.pop(); l.dirty = true; },
    get count() { return slots.size; },
    /** The kind's prototype item, for its anchors (grip, top ...) in item space. */
    proto(kind: ItemKind): Prop<ItemState> { return layer(itemKind(kind)).proto; },
    update(t?: number | { t?: number } | null) {
      time = num(typeof t === 'number' ? t : t?.t, time); let tris = 0, draws = 0;
      for (let j = 0; j < list.length; j++) { const l = list[j];
        l.proto.update?.(time); // embers and flames: the materials are shared by the whole layer
        for (let k = 0; k < l.meshes.length; k++) { const im = l.meshes[k], n = l.ids.length;
          if (l.spin[k]) { for (let i = 0; i < n; i++) im.setMatrixAt(i, matrix(slots.get(l.ids[i])!, true)); im.instanceMatrix.needsUpdate = true; }
          if (l.dirty) { im.count = n; im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); }
          im.visible = n > 0 && (im.material as THREE.Material).visible; if (n > 0) { draws++; tris += n * l.tris[k]; } }
        l.dirty = false;
      }
      this.tris = tris; this.draws = draws;
    },
    dispose() { if (dead) return; dead = true; group.removeFromParent(); for (const l of list) { for (const im of l.meshes) im.dispose(); l.proto.dispose(); } layers.clear(); list.length = 0; slots.clear(); },
  };
}
export type ItemField = ReturnType<typeof makeItemField>;

// ---------------------------------------------------------------- pickup beacon
export interface BeaconState { t?: number; viewerHeight?: number; on?: boolean }
const BEACON_H = 60, BEACON_TOP = 67; // column height and overall height, in column radii
/**
 * Column radius and height for a viewer of a given height: a finger-thick post with a bright cap for a six-inch player
 * (0.72 m, well over kerb height), a searchlight for a giant. The whole beacon scales with the radius.
 */
export const beaconSize = (viewerHeight: number) => { const v = num(viewerHeight, 1.7, 0.05, 2000), r = Math.max(0.012, v * 0.011); return { r, h: r * BEACON_H }; };
/**
 * Unit beacon (column radius 1): a faint column, a ground ring kept close in so neighbouring beacons do not merge for a
 * giant, and a solid bright cap whose shape is the loot's kind. One mesh, scaled uniformly.
 */
function beaconParts(color: number, style: BeaconStyle) {
  const b = new Builder('beacon', false), m = ownAdd(color, GLOW.beam), k = b.own('b', m), ring = (r0: number, r1: number) => b.add(k, 0xffffff, new THREE.RingGeometry(r0, r1, 16, 1), 0, 0.25, 0, -H, 0, 0, (x, y) => (Math.hypot(x, y) < r0 + (r1 - r0) * 0.4 ? 0.15 : 0.7));
  b.add(k, 0xffffff, new THREE.CylinderGeometry(0.55, 1, BEACON_H, 8, 3, true), 0, BEACON_H / 2, 0, 0, 0, 0, (_x, y) => 0.22 + 0.68 * Math.pow(0.5 - y / BEACON_H, 1.6));
  ring(3, 4.2); if (style === 1 || style === 4) ring(5.2, 5.8); if (style === 4) ring(6.8, 7.3);
  const cy = BEACON_H + 3.4, one = () => 1;
  if (style === 0) b.add(k, 0xffffff, new THREE.OctahedronGeometry(3.3).scale(1, 1.25, 1), 0, cy, 0, 0, 0, 0, one); // money: a gem
  else if (style === 1) b.add(k, 0xffffff, new THREE.BoxGeometry(4.6, 4.6, 4.6), 0, cy, 0, 0, PI / 4, 0, one); // supply: a block
  else if (style === 2) { b.add(k, 0xffffff, new THREE.BoxGeometry(2, 6.4, 2), 0, cy, 0, 0, 0, 0, one); b.add(k, 0xffffff, new THREE.BoxGeometry(6.4, 2, 2), 0, cy, 0, 0, 0, 0, one); b.add(k, 0xffffff, new THREE.BoxGeometry(2, 2, 6.4), 0, cy, 0, 0, 0, 0, one); } // medical: a cross from every side
  else if (style === 3) b.add(k, 0xffffff, new THREE.IcosahedronGeometry(3.1, 0), 0, cy, 0, 0, 0, 0, one); // food, drink, smokes: a ball
  else b.add(k, 0xffffff, new THREE.ConeGeometry(3.6, 6.6, 4, 1), 0, cy, 0, 0, 0, 0, one); // vehicle: a pyramid, three rings
  const p = b.finish<BeaconState>(), mesh = p.mesh(k)!; mesh.frustumCulled = false; return { p, mesh, m };
}
const beaconStyle = (s: unknown): BeaconStyle => (s === 1 || s === 2 || s === 3 || s === 4 ? s : 0);
/**
 * Single pickup beacon: a thin additive light column over a ground ring, with a bright cap. `style` picks the cap
 * (see BEACON_STYLES; ITEM_INFO[kind].beacon). update({ t, viewerHeight }) resizes it for the local player.
 */
export function makeBeacon(o?: { color?: number; viewerHeight?: number; style?: number } | null): Prop<BeaconState> {
  const { p, mesh, m } = beaconParts(num(o?.color, ACCENT.weapon, 0, 0xffffff), beaconStyle(o?.style)); const top = new THREE.Object3D(); top.name = 'top'; p.group.add(top); p.anchors.top = top;
  let shown = NaN;
  p.update = (s: BeaconState) => { const v = num(s?.viewerHeight, 1.7); if (v !== shown) { shown = v; const z = beaconSize(v); mesh.scale.setScalar(z.r); top.position.y = z.r * BEACON_TOP; } mesh.visible = s?.on !== false; // resized only when the viewer's height changes: nothing allocated on a steady frame
    m.emissiveIntensity = GLOW.beam * (0.8 + 0.2 * Math.sin(num(s?.t, 0) * 3)); };
  p.update({ viewerHeight: o?.viewerHeight }); return p;
}
/**
 * Many beacons, few draw calls: one InstancedMesh per colour and cap shape. add() returns a handle for remove().
 * Matrices are only rewritten when a beacon is added or the viewer's height changes by more than 2 %, so a steady
 * frame costs nothing.
 */
export function makeBeaconField(o?: { max?: number } | null) {
  const max = Math.round(num(o?.max, 256, 1, 4096)), group = new THREE.Group(); group.name = 'beacons'; const dummy = new THREE.Object3D();
  interface Layer { mesh: THREE.InstancedMesh; m: THREE.MeshStandardMaterial; ids: number[]; tris: number }
  const protos = new Map<BeaconStyle, ReturnType<typeof beaconParts>>(), layers = new Map<number, Layer>(), list: Layer[] = [], slots = new Map<number, { x: number; y: number; z: number; key: number; size: number }>(), materials: THREE.Material[] = []; let next = 1, shownH = -1, dirty = true, dead = false;
  const layer = (color: number, style: BeaconStyle) => { const key = style * 0x1000000 + color; let l = layers.get(key); if (!l) {
    let proto = protos.get(style); if (!proto) { proto = beaconParts(0xffffff, style); protos.set(style, proto); } const g = proto.mesh.geometry, m = ownAdd(color, GLOW.beam);
    const mesh = new THREE.InstancedMesh(g, m, max); mesh.count = 0; mesh.frustumCulled = false; mesh.name = 'beacons:' + BEACON_STYLES[style] + ':' + color.toString(16); group.add(mesh); l = { mesh, m, ids: [], tris: g.index!.count / 3 }; layers.set(key, l); list.push(l); materials.push(m); } return { l, key }; };
  return {
    group, materials, anchors: {} as Record<string, THREE.Object3D>, tris: 0, draws: 0,
    /** Put a beacon at a world position. `size` scales it for an unusually large item, `style` picks its cap. Returns 0 when that layer is full. */
    add(x: number, y: number, z: number, color: number, size = 1, style = 0): number { const { l, key } = layer(num(color, ACCENT.weapon, 0, 0xffffff) & 0xffffff, beaconStyle(style)); if (l.ids.length >= max) return 0; const id = next++; slots.set(id, { x, y, z, key, size: num(size, 1, 0.01, 1000) }); l.ids.push(id); dirty = true; return id; },
    remove(id: number) { const s = slots.get(id); if (!s) return; slots.delete(id); const l = layers.get(s.key)!; l.ids.splice(l.ids.indexOf(id), 1); dirty = true; },
    get count() { return slots.size; },
    update(s: BeaconState) {
      const v = num(s?.viewerHeight, 1.7, 0.05, 2000); if (shownH < 0 || Math.abs(v - shownH) > shownH * 0.02) { shownH = v; dirty = true; }
      const pulse = GLOW.beam * (0.8 + 0.2 * Math.sin(num(s?.t, 0) * 3)); let tris = 0, draws = 0;
      for (let j = 0; j < list.length; j++) { const l = list[j]; // an array walk: no iterator made per frame
        l.m.emissiveIntensity = pulse; l.mesh.visible = s?.on !== false && l.ids.length > 0;
        if (dirty) { const r = beaconSize(shownH).r; for (let i = 0; i < l.ids.length; i++) { const p = slots.get(l.ids[i])!; dummy.position.set(p.x, p.y, p.z); dummy.scale.setScalar(r * p.size); dummy.updateMatrix(); l.mesh.setMatrixAt(i, dummy.matrix); } l.mesh.count = l.ids.length; l.mesh.instanceMatrix.needsUpdate = true; }
        if (l.mesh.visible) { draws++; tris += l.ids.length * l.tris; }
      }
      dirty = false; this.tris = tris; this.draws = draws;
    },
    dispose() { if (dead) return; dead = true; group.removeFromParent(); for (const l of list) { l.mesh.dispose(); l.m.dispose(); } layers.clear(); list.length = 0; slots.clear(); for (const p of protos.values()) p.p.dispose(); protos.clear(); },
  };
}
export type BeaconField = ReturnType<typeof makeBeaconField>;
