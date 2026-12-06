/**
 * Loot crate: a squat hard case, 0.5 x 0.3 x 0.34 m closed. One object covers every state:
 *   closed  - sealed, a cold white seam light and a slim white beacon so it can be found in the dark (white on
 *             purpose: no rarity is white, so a sealed crate is never mistaken for an open common one);
 *   opening - update({ lid }) swings the lid 0..1, the rarity colour floods out of the tub and up a light shaft;
 *   open    - the lid's lit underside is what a six-inch player sees from the street, the shaft is what a giant sees;
 *   looted  - a dead husk: lid thrown back and askew, every light out.
 * Rarity colours are RARITY in items.ts (common warm white, rare blue, very rare violet).
 */
import * as THREE from 'three';
import { Builder, GLOW, LightHint, Prop, combine, num, ownAdd, ownGlow } from './kit';
import { RARITY, Rarity, rarityOf } from './items';

export interface CrateState { lid?: number; t?: number; looted?: boolean; viewerHeight?: number; rarity?: Rarity }
const SEAL = 0xdcecff, BODY = 0x2c3e46, TRIM = 0x8a929a, OPEN_ANGLE = 1.9, HUSK_ANGLE = 2.2;

export function makeCrate(o?: { rarity?: Rarity; scale?: number; lid?: number; looted?: boolean; viewerHeight?: number } | null): Prop<CrateState> {
  const s = num(o?.scale, 1, 0.01, 1000); const st = { lid: num(o?.lid, 0, 0, 1), t: 0, looted: !!o?.looted, viewerHeight: num(o?.viewerHeight, 1.7, 0.05, 2000), rarity: rarityOf(o?.rarity) };
  const inner = ownGlow(RARITY[st.rarity], 0), seam = ownGlow(SEAL, GLOW.accent), beam = ownAdd(SEAL, 0.3);
  // ---- tub: four walls and a floor, so the open crate really is open
  const b = new Builder('crate'), kin = b.own('inner', inner), kseam = b.own('seam', seam);
  b.place(0, 0, 0, 0, () => {
    for (const z of [0.16, -0.16]) b.box('matte', BODY, 0.5, 0.2, 0.02, 0, 0.1, z); for (const x of [0.24, -0.24]) b.box('matte', BODY, 0.02, 0.2, 0.3, x, 0.1, 0); b.box('matte', 0x1c2a30, 0.46, 0.02, 0.3, 0, 0.01, 0);
    b.box(kin, 0xffffff, 0.455, 0.012, 0.295, 0, 0.026, 0); for (const z of [0.148, -0.148]) b.box(kin, 0xffffff, 0.455, 0.14, 0.004, 0, 0.1, z); // the loot light: floor and inner walls
    for (const x of [0.243, -0.243]) for (const z of [0.163, -0.163]) b.box('metal', TRIM, 0.034, 0.2, 0.034, x, 0.1, z); // corner bumpers
    for (const x of [0.13, -0.13]) { b.box('metal', TRIM, 0.05, 0.07, 0.014, x, 0.165, 0.177); b.box('metal', 0x30343a, 0.03, 0.02, 0.018, x, 0.175, 0.179); } // latches
    for (const x of [0.262, -0.262]) { b.box('metal', TRIM, 0.012, 0.02, 0.1, x, 0.13, 0); for (const z of [0.05, -0.05]) b.box('metal', TRIM, 0.016, 0.02, 0.012, x * 0.985, 0.13, z); } // side handles
    b.box('matte', 0x16181c, 0.09, 0.07, 0.006, 0, 0.1, 0.173); b.box(kseam, 0xffffff, 0.05, 0.016, 0.004, 0, 0.1, 0.177); // lock plate with its status light
    b.box(kseam, 0xffffff, 0.2, 0.007, 0.004, 0, 0.192, 0.171); for (const x of [0.2, -0.2]) b.box(kseam, 0xffffff, 0.05, 0.007, 0.004, x, 0.192, 0.171); for (const x of [0.251, -0.251]) b.box(kseam, 0xffffff, 0.004, 0.007, 0.22, x, 0.192, 0); // seam light
    b.box('matte', 0x16181c, 0.5, 0.012, 0.03, 0, 0.006, 0.11); b.box('matte', 0x16181c, 0.5, 0.012, 0.03, 0, 0.006, -0.11); // skids
    b.anchor('item', 0, 0.24, 0); b.anchor('top', 0, 0.55, 0); b.anchor('open', 0, 0, 0.5);
    b.anchor('light', 0, 0.32, 0.02, 0, { kind: 'point', color: RARITY[st.rarity], intensity: 0, distance: 5 * s });
  }, s);
  const base = b.finish();
  // ---- lid, built around its hinge line (back top edge of the tub)
  const l = new Builder('lid'), klid = l.own('inner', inner);
  l.place(0, 0, 0, 0, () => {
    l.box('matte', BODY, 0.5, 0.02, 0.34, 0, 0.09, 0.17); for (const z of [0.33, 0.01]) l.box('matte', BODY, 0.5, 0.08, 0.02, 0, 0.04, z); for (const x of [0.24, -0.24]) l.box('matte', BODY, 0.02, 0.08, 0.3, x, 0.04, 0.17);
    for (const x of [-0.13, 0, 0.13]) l.box('matte', 0x3a5058, 0.03, 0.012, 0.3, x, 0.105, 0.17); // ribs
    for (const x of [0.243, -0.243]) for (const z of [0.333, 0.007]) l.box('metal', TRIM, 0.034, 0.104, 0.034, x, 0.05, z);
    for (const x of [0.07, -0.07]) l.box('metal', TRIM, 0.014, 0.03, 0.02, x, 0.115, 0.17); l.box('metal', TRIM, 0.16, 0.012, 0.022, 0, 0.134, 0.17); // top handle
    l.box(klid, 0xffffff, 0.455, 0.006, 0.295, 0, 0.077, 0.17); // lit underside
  }, s);
  const lid = l.finish(); lid.group.position.set(0, 0.2 * s, -0.17 * s);
  // ---- light shaft out of the opening; doubles as the closed crate's slim beacon
  const h = new Builder('shaft', false), kb = h.own('beam', beam);
  h.add(kb, 0xffffff, new THREE.CylinderGeometry(1.5, 1, 1, 4, 3, true).rotateY(Math.PI / 4).scale(0.46 / Math.SQRT2, 1, 0.3 / Math.SQRT2), 0, 0.5, 0, 0, 0, 0, (_x, y) => Math.pow(0.5 - y, 1.5) * 0.9);
  const shaft = h.finish(); shaft.group.position.y = 0.2 * s;
  const col = new THREE.Color(), cSeal = new THREE.Color(SEAL);
  const p = combine<CrateState>('crate', [base, lid, shaft], (u) => {
    if (u) { st.lid = num(u.lid, st.lid, 0, 1); st.t = num(u.t, st.t); st.viewerHeight = num(u.viewerHeight, st.viewerHeight, 0.05, 2000); if (u.looted !== undefined) st.looted = !!u.looted; if (u.rarity !== undefined) st.rarity = rarityOf(u.rarity); }
    const k = st.looted ? 1 : st.lid, live = st.looted ? 0 : 1, pulse = 0.85 + 0.15 * Math.sin(st.t * 3.1);
    lid.group.rotation.set(-(st.looted ? HUSK_ANGLE : k * OPEN_ANGLE), 0, st.looted ? 0.07 : 0);
    col.setHex(RARITY[st.rarity]); inner.emissive.copy(col); inner.emissiveIntensity = live * Math.pow(k, 1.5) * 2 * pulse; inner.color.copy(col).multiplyScalar(st.looted ? 0.05 : 0.3);
    seam.emissiveIntensity = live * (1 - k) * GLOW.accent * pulse; seam.color.setHex(st.looted ? 0x0c0c0c : 0x40464c);
    beam.emissive.copy(cSeal).lerp(col, k); beam.emissiveIntensity = live * (0.2 + 0.2 * k) * pulse;
    // closed: a thread of light. open: as wide as the opening, and for a giant wider and far taller.
    const w = (0.12 + 0.88 * k) * Math.max(1, st.viewerHeight * 0.12), hh = Math.max(0.45, st.viewerHeight * 0.85) * (0.6 + 0.4 * k);
    shaft.group.scale.set(w * s, hh, w * s); shaft.group.visible = live > 0;
    const hint = p.anchors.light.userData.light as LightHint; hint.color = RARITY[st.rarity]; hint.intensity = live * k * 30 * s * s;
  });
  p.update!({}); return p;
}
