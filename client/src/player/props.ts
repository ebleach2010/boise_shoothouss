/**
 * The small things the figure holds while it does something: an energy-drink can, a short glass, a snack, a
 * cigarette (and its ember), a lighter (and its flame), a roll of bandage, a throwing knife, a fold of cash, the
 * growth-shot syringe, a grenade for the throw, and the bandage itself as it winds onto the forearm. All built here from rounded primitives
 * like the body and the weapons; nothing is loaded.
 *
 * Every prop is one vertex-coloured geometry (one draw call while it is in a hand, none otherwise), its long axis
 * along +Y, sized in body heights for a figure whose fist is a twentieth of its height: chunky on purpose, so a can
 * still reads in the hand of a six-inch player seen from the game camera. Geometries are built once and shared by
 * every character.
 */
import * as THREE from 'three';
import { Sculpt, rbox, xf } from './clay';
import { BANDAGE, CIG, PropName } from './rig/actions';

const cyl = (r0: number, r1: number, h: number, seg = 12) => new THREE.CylinderGeometry(r1, r0, h, seg); // r0 at the bottom (-Y), r1 at the top
const ball = (r: number) => new THREE.SphereGeometry(r, 10, 7);
const STEEL = 0xc3ccd4, PAPER = 0xf1ede2;

function build(name: PropName | 'ember' | 'flame'): THREE.BufferGeometry {
  const s = new Sculpt();
  switch (name) {
    case 'can': // tall can, blue with a yellow band and a bare lid: origin at its middle
      s.add(cyl(0.03, 0.03, 0.105, 14), xf(0, 0, 0), 0x2346b8).add(cyl(0.0306, 0.0306, 0.03, 14), xf(0, -0.012, 0), 0xf2c230).add(cyl(0.0306, 0.0306, 0.008, 14), xf(0, 0.026, 0), 0xf2c230)
        .add(cyl(0.03, 0.025, 0.008, 14), xf(0, 0.0565, 0), STEEL).add(cyl(0.025, 0.03, 0.006, 14), xf(0, -0.0555, 0), STEEL).add(rbox(0.014, 0.003, 0.02, 0.001), xf(0, 0.0615, 0.004), 0x8d959c);
      break;
    case 'glass': // short tumbler, two fingers of something amber
      s.add(cyl(0.025, 0.03, 0.02, 14), xf(0, -0.03, 0), 0xcfe0e8).add(cyl(0.0262, 0.0288, 0.03, 14), xf(0, -0.005, 0), 0xc47a22).add(cyl(0.0288, 0.0305, 0.022, 14), xf(0, 0.021, 0), 0xdfeaf0).add(cyl(0.0295, 0.0295, 0.003, 14), xf(0, 0.0335, 0), 0xf4f8fa);
      break;
    case 'food': // a burger in half a wrapper
      s.add(ball(0.04), xf(0, 0.012, 0, 1, 0.5, 1), 0xc98a3c).add(cyl(0.04, 0.04, 0.012, 12), xf(0, -0.004, 0), 0x5a3320).add(cyl(0.043, 0.043, 0.005, 12), xf(0, 0.004, 0), 0x5fa53a)
        .add(ball(0.04), xf(0, -0.016, 0, 1, 0.38, 1), 0xc98a3c).add(cyl(0.036, 0.043, 0.03, 10), xf(0, -0.022, 0), 0xe9e2c8);
      break;
    case 'cigarette': // origin at the filter end (the end that goes in the mouth), burning end at y = CIG_LEN. Fat as a crayon: it has to read from across the street
      s.add(cyl(0.0092, 0.0092, 0.028, 8), xf(0, 0.014, 0), 0xc9893f).add(cyl(0.0088, 0.0088, 0.058, 8), xf(0, 0.057, 0), 0xfbf8f0).add(cyl(0.0088, 0.007, 0.008, 8), xf(0, 0.09, 0), 0x6d6861);
      break;
    case 'ember': s.add(ball(0.0098), xf(0, 0, 0, 1, 0.8, 1), 0xff7a2a); break;
    case 'lighter': // origin at the middle of the body, wheel and hood on top
      s.add(rbox(0.03, 0.046, 0.017, 0.006), xf(0, 0, 0), 0xc23a2b).add(rbox(0.03, 0.014, 0.017, 0.004), xf(0, 0.028, 0), STEEL).add(cyl(0.006, 0.006, 0.012, 8).rotateZ(Math.PI / 2), xf(0.007, 0.037, 0), 0x6b7279);
      break;
    case 'flame': s.add(ball(0.009), xf(0, 0.012, 0, 0.8, 2.1, 0.8), 0xffc24a).add(ball(0.005), xf(0, 0.007, 0, 0.8, 1.6, 0.8), 0xfff3c0); break; // origin at the wick
    case 'roll': // a fat roll of bandage with a cardboard core
      s.add(cyl(0.03, 0.03, 0.034, 14), xf(0, 0, 0), PAPER).add(cyl(0.011, 0.011, 0.036, 8), xf(0, 0, 0), 0xa9865a).add(new THREE.TorusGeometry(0.03, 0.003, 5, 14).rotateX(Math.PI / 2), xf(0, 0, 0), 0xd8d0be);
      break;
    case 'knife': { // a plain leaf-bladed thrower: origin at the middle of the handle, point at +Y
      // the flat of the blade faces sideways (the throw goes over the top, edge first), and it is as thick as a ruler so it does not vanish edge-on
      const blade = rbox(0.011, 0.13, 0.04, 0.004), p = blade.attributes.position; for (let i = 0; i < p.count; i++) { const t = Math.max(0, (p.getY(i) + 0.005) / 0.07); p.setZ(i, p.getZ(i) * (1 - 0.8 * Math.min(1, t * t))); }
      s.add(cyl(0.012, 0.013, 0.07, 8), xf(0, 0, 0), 0x25262b).add(rbox(0.016, 0.009, 0.05, 0.003), xf(0, 0.038, 0), 0x6b7279).add(blade, xf(0, 0.105, 0), STEEL).add(ball(0.013), xf(0, -0.037, 0, 1, 0.7, 1), 0xb3402f);
      break;
    }
    case 'cash': // a fold of notes with a paper band
      s.add(rbox(0.04, 0.085, 0.011, 0.004), xf(0, 0, 0), 0x4f9a5b).add(rbox(0.042, 0.02, 0.013, 0.004), xf(0, 0.004, 0), 0xe9e2c8).add(rbox(0.036, 0.081, 0.004, 0.0015), xf(0.002, 0.003, 0.006, 1, 1, 1, 0, 0, 0.06), 0x3f8a4c);
      break;
    case 'grenade': // the weapon's own little pineapple (weapons.ts) as a thing in the fist: origin at the middle of the body, cap at +Y, lever down the front
      s.add(ball(0.048), xf(0, 0, 0, 1, 1.12, 1), 0x56633a).add(rbox(0.03, 0.024, 0.03, 0.007), xf(0, 0.063, 0), 0x4d535e).add(new THREE.TorusGeometry(0.048, 0.006, 6, 18).rotateX(Math.PI / 2), xf(0, 0, 0), 0xe0792a)
        .add(rbox(0.014, 0.07, 0.008, 0.003), xf(0, 0.032, -0.052, 1, 1, 1, 0.3), STEEL);
      break;
    case 'syringe': // origin at the middle of the barrel, needle at +Y, plunger at -Y. The fluid is the same green as the growth-shot icon
      // a horse syringe: fat barrel 0.09 long, needle to y = 0.107, plunger and thumb plate behind
      s.add(cyl(0.018, 0.018, 0.09, 10), xf(0, 0, 0), 0xdfe8ea).add(cyl(0.0188, 0.0188, 0.052, 10), xf(0, 0.012, 0), 0x3fdc5a).add(cyl(0.009, 0.005, 0.014, 8), xf(0, 0.052, 0), 0x9aa4ab).add(cyl(0.0045, 0.0025, 0.05, 6), xf(0, 0.082, 0), STEEL)
        .add(rbox(0.056, 0.007, 0.02, 0.003), xf(0, -0.045, 0), 0x9aa4ab).add(cyl(0.006, 0.006, 0.04, 6), xf(0, -0.066, 0), 0x9aa4ab).add(cyl(0.018, 0.018, 0.007, 10), xf(0, -0.088, 0), 0x3b4046);
      break;
  }
  const g = s.build(); g.computeBoundingSphere(); return g;
}
const cache = new Map<string, THREE.BufferGeometry>();
/** A prop's geometry (shared: do not dispose). */
export function propGeometry(name: PropName | 'ember' | 'flame'): THREE.BufferGeometry { let g = cache.get(name); if (!g) { g = build(name); cache.set(name, g); } return g; }
export const PROP_NAMES: readonly PropName[] = ['can', 'glass', 'food', 'cigarette', 'lighter', 'roll', 'knife', 'cash', 'syringe', 'grenade'];
/** where the burning end of the cigarette is, and the lighter's wick, along each one's +Y */
export const CIG_LEN = CIG, WICK = 0.04;

// ------------------------------------------------------------------ the bandage on the forearm
const SEG_TURN = 18, SEGS = SEG_TURN * BANDAGE.turns;
/** forearm-space point on the centre line of the bandage, u = 0 (first turn, elbow end) .. 1 (last turn, wrist end); writes x, y, z and the outward direction */
function helix(u: number, out: Float32Array | number[], o: number, edge: number) {
  const a = -0.9 + u * Math.PI * 2 * BANDAGE.turns, y = BANDAGE.y0 + (BANDAGE.y1 - BANDAGE.y0) * u + edge * BANDAGE.width * 0.5, r = BANDAGE.radius + 0.0012 * u - 0.0025 * edge; // each turn lies over the edge of the last
  out[o] = r * Math.cos(a); out[o + 1] = y; out[o + 2] = r * Math.sin(a);
}
/**
 * The strip: a ribbon wound round the left forearm (that bone's frame), plus a loose tail from the last turn to the
 * roll in the other hand. One geometry per character, because the tail's four vertices move; the draw range decides
 * how many turns are on. setBandageStrip() poses it.
 */
export function makeBandageStrip(): THREE.BufferGeometry {
  const nv = 4 + (SEGS + 1) * 2, pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), idx: number[] = [0, 1, 2, 2, 1, 3], c = new THREE.Color();
  for (let j = 0; j <= SEGS; j++) for (let e = 0; e < 2; e++) {
    const v = 4 + j * 2 + e, u = j / SEGS; helix(u, pos, v * 3, e ? 1 : -1);
    const l = Math.hypot(pos[v * 3], pos[v * 3 + 2]); nor[v * 3] = pos[v * 3] / l; nor[v * 3 + 2] = pos[v * 3 + 2] / l;
    c.setHex(e ? 0xf6f2e8 : 0xcfc7b5).multiplyScalar(1 - 0.05 * Math.sin(u * 40)); col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b; // light edge over dark edge: each turn shows
  }
  for (let j = 0; j < SEGS; j++) { const a = 4 + j * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  for (let v = 0; v < 4; v++) { c.setHex(v & 1 ? 0xf6f2e8 : 0xd8d0be); col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b; nor[v * 3 + 1] = 1; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(nv * 2), 2)); g.setIndex(idx); g.setDrawRange(0, 0);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -0.08, 0), 0.5); // roomy: the tail reaches out to the other hand
  return g;
}
/** How many segments of the strip are on at `wrap` (0..1), and how long the cloth on the arm is (body heights). Both only ever grow with wrap. */
export function bandageSegments(wrap: number): number { return Math.max(0, Math.min(SEGS, Math.floor((wrap > 0 ? wrap : 0) * SEGS + 1e-6))); }
export function bandageLength(wrap: number): number { return (bandageSegments(wrap) / SEGS) * BANDAGE.turns * Math.hypot(Math.PI * 2 * BANDAGE.radius, (BANDAGE.y1 - BANDAGE.y0) / BANDAGE.turns); }
/**
 * Pose the strip: `wrap` of it wound on, and the tail running to (tx, ty, tz) (forearm space; the roll) when `tail`
 * is true, tucked away otherwise. Allocates nothing.
 */
export function setBandageStrip(g: THREE.BufferGeometry, wrap: number, tail: boolean, tx: number, ty: number, tz: number) {
  const n = bandageSegments(wrap), p = g.attributes.position as THREE.BufferAttribute, a = p.array as Float32Array, u = n / SEGS;
  helix(u, a, 0, -1); helix(u, a, 3, 1);
  if (tail) { a[6] = tx; a[7] = ty - BANDAGE.width * 0.5; a[8] = tz; a[9] = tx; a[10] = ty + BANDAGE.width * 0.5; a[11] = tz; } else { a[6] = a[0]; a[7] = a[1]; a[8] = a[2]; a[9] = a[3]; a[10] = a[4]; a[11] = a[5]; }
  p.needsUpdate = true; g.setDrawRange(0, n > 0 || tail ? 6 + n * 6 : 0);
}
