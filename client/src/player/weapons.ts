/**
 * The seven weapons as chunky clay-and-tin toys, built from rounded boxes and tubes. Original shapes: nothing here is
 * modelled on a real or a fictional firearm, they are "the idea of a pistol", "the idea of a rifle" and so on, sized
 * for a figure whose arms are a third of its height.
 *
 * Weapon space is the one rig/weaponrig.ts describes (barrel down -Z, +Y up, origin where the handle meets the body,
 * unit = one character height) and the shapes are built to the anchor points in WEAPON_RIGS: the handle is where the
 * grip is, the fore-end is where the support hand goes, the barrel ends at the muzzle.
 */
import * as THREE from 'three';
import type { WeaponId } from '@dr/shared';
import { WEAPON_RIGS } from './rig/weaponrig';
import { Sculpt, rbox, zcyl, xf } from './clay';

const GUN = 0x2b2e35, MID = 0x4d535e, GRIP = 0x1b1c20, WOOD = 0x7b4b28, OLIVE = 0x56633a, STEEL = 0xc3ccd4, LENS = 0xfff0c2, MARK = 0xe0792a, WARN = 0xc9402b;
interface Part { g: THREE.BufferGeometry; m: THREE.Matrix4; c: number }
const B = (w: number, h: number, d: number, r: number, x: number, y: number, z: number, c: number, rx = 0): Part => ({ g: rbox(w, h, d, r), m: xf(x, y, z, 1, 1, 1, rx), c });
const C = (rear: number, front: number, len: number, x: number, y: number, z: number, c: number, seg = 12): Part => ({ g: zcyl(rear, front, len, seg), m: xf(x, y, z), c });
const S = (r: number, x: number, y: number, z: number, c: number, sx = 1, sy = 1, sz = 1): Part => ({ g: new THREE.SphereGeometry(r, 14, 10), m: xf(x, y, z, sx, sy, sz), c });
const handle = (y: number, z: number, lean: number) => B(0.036, 0.09, 0.044, 0.013, 0, y, z, GRIP, lean);
/** the little lamp every gun carries under its barrel: body ending at the WEAPON_RIGS light point, lens just in front */
const lamp = (id: WeaponId): Part[] => { const l = WEAPON_RIGS[id].light; return [C(0.0135, 0.0135, 0.04, l[0], l[1], l[2] + 0.02, MID), C(0.0105, 0.0105, 0.004, l[0], l[1], l[2] - 0.001, LENS)]; };

function parts(id: WeaponId): Part[] {
  switch (id) {
    case 'pistol': return [
      B(0.044, 0.048, 0.168, 0.013, 0, 0.028, -0.08, GUN), C(0.013, 0.013, 0.016, 0, 0.028, -0.167, MID), // slide, muzzle
      handle(-0.042, 0.01, -0.18), B(0.012, 0.01, 0.052, 0.004, 0, -0.034, -0.05, GUN), B(0.012, 0.034, 0.01, 0.004, 0, -0.018, -0.074, GUN), // handle, trigger guard
      B(0.046, 0.012, 0.03, 0.004, 0, 0.051, -0.02, MARK), ...lamp(id)];
    case 'smg': return [
      B(0.05, 0.062, 0.24, 0.015, 0, 0.03, -0.1, GUN), C(0.02, 0.02, 0.07, 0, 0.03, -0.255, MID), C(0.013, 0.013, 0.012, 0, 0.03, -0.294, GUN), // body, shroud, muzzle
      handle(-0.043, 0.012, -0.18), B(0.034, 0.08, 0.036, 0.012, 0, -0.04, -0.15, GRIP), // handle, fore grip
      B(0.028, 0.1, 0.04, 0.008, 0, -0.05, -0.072, MID, 0.12), B(0.032, 0.044, 0.075, 0.012, 0, 0.03, 0.055, GUN), // magazine, stub stock
      B(0.018, 0.014, 0.1, 0.004, 0, 0.068, -0.09, MID), B(0.054, 0.066, 0.018, 0.004, 0, 0.03, -0.02, MARK), ...lamp(id)];
    case 'rifle': return [
      B(0.048, 0.062, 0.2, 0.015, 0, 0.03, -0.06, GUN), B(0.046, 0.048, 0.16, 0.016, 0, 0.026, -0.215, WOOD), // body, hand guard
      C(0.012, 0.012, 0.15, 0, 0.03, -0.37, MID), C(0.017, 0.017, 0.03, 0, 0.03, -0.445, GUN), // barrel, muzzle
      B(0.04, 0.062, 0.15, 0.017, 0, 0.014, 0.11, WOOD), B(0.042, 0.066, 0.02, 0.008, 0, 0.012, 0.19, GRIP), // stock, butt pad
      handle(-0.043, 0.014, -0.2), B(0.028, 0.11, 0.046, 0.008, 0, -0.052, -0.082, MID, 0.25), // handle, magazine
      B(0.012, 0.03, 0.012, 0.003, 0, 0.068, -0.28, GUN), B(0.02, 0.018, 0.05, 0.004, 0, 0.068, -0.02, GUN), B(0.05, 0.066, 0.016, 0.004, 0, 0.03, 0.02, MARK), ...lamp(id)];
    case 'sniper': return [
      B(0.044, 0.056, 0.22, 0.015, 0, 0.03, -0.07, GUN), B(0.042, 0.04, 0.2, 0.014, 0, 0.02, -0.25, OLIVE), // body, fore stock
      C(0.011, 0.011, 0.31, 0, 0.032, -0.505, MID), B(0.03, 0.03, 0.045, 0.008, 0, 0.032, -0.6775, GUN), // barrel, brake
      C(0.022, 0.022, 0.16, 0, 0.094, -0.08, GUN), C(0.022, 0.03, 0.035, 0, 0.094, -0.175, GUN), C(0.026, 0.022, 0.03, 0, 0.094, 0.012, GUN), C(0.02, 0.02, 0.004, 0, 0.094, -0.194, LENS), // scope
      B(0.014, 0.03, 0.016, 0.004, 0, 0.066, -0.03, MID), B(0.014, 0.03, 0.016, 0.004, 0, 0.066, -0.13, MID), // scope mounts
      B(0.04, 0.066, 0.19, 0.017, 0, 0.012, 0.13, OLIVE), B(0.03, 0.02, 0.08, 0.008, 0, 0.052, 0.12, GRIP), // stock, cheek rest
      handle(-0.043, 0.014, -0.2), B(0.026, 0.05, 0.05, 0.008, 0, -0.022, -0.08, MID), B(0.046, 0.06, 0.016, 0.004, 0, 0.03, 0.02, MARK), ...lamp(id)];
    case 'rocket': return [
      C(0.052, 0.052, 0.6, 0, 0.085, -0.13, OLIVE, 16), C(0.052, 0.062, 0.04, 0, 0.085, -0.45, GUN, 16), C(0.07, 0.052, 0.07, 0, 0.085, 0.205, GUN, 16), // tube, mouth, rear bell
      S(0.04, 0, 0.085, -0.432, WARN, 1, 1, 0.9), C(0.0545, 0.0545, 0.03, 0, 0.085, -0.3, MARK, 16), // the rocket's nose in the mouth, hazard band
      B(0.036, 0.1, 0.044, 0.013, 0, -0.02, 0.006, GRIP, -0.15), B(0.032, 0.086, 0.036, 0.012, -0.04, -0.015, -0.13, GRIP), // handle, fore grip
      B(0.03, 0.05, 0.07, 0.01, -0.05, 0.14, -0.06, MID), ...lamp(id)];
    case 'grenade': return [
      S(0.048, 0, 0.03, -0.045, OLIVE, 1, 1.12, 1), B(0.03, 0.024, 0.03, 0.007, 0, 0.093, -0.045, MID), // body, cap
      B(0.014, 0.07, 0.008, 0.003, 0, 0.062, -0.097, STEEL, 0.3), { g: new THREE.TorusGeometry(0.014, 0.004, 6, 12), m: xf(0.03, 0.1, -0.045), c: STEEL }, // lever, ring
      { g: new THREE.TorusGeometry(0.048, 0.006, 6, 18), m: xf(0, 0.03, -0.045, 1, 1, 1, Math.PI / 2), c: MARK }];
    case 'blade': {
      const edge = rbox(0.01, 0.056, 0.33, 0.004), p = edge.attributes.position; // a big knife: the last third sweeps up to the point
      for (let i = 0; i < p.count; i++) { const t = Math.max(0, (-p.getZ(i) - 0.07) / 0.095); if (t > 0) p.setY(i, p.getY(i) + (0.026 - p.getY(i)) * Math.min(1, t * t)); }
      return [C(0.017, 0.017, 0.1, 0, 0, 0, WOOD), C(0.021, 0.021, 0.012, 0, 0, 0.054, MID), B(0.085, 0.022, 0.018, 0.006, 0, 0, -0.058, MID), { g: edge, m: xf(0, 0, -0.23), c: STEEL }];
    }
  }
}

export interface WeaponAnchors { grip: THREE.Vector3; support: THREE.Vector3 | null; muzzle: THREE.Vector3; light: THREE.Vector3 }
export interface WeaponModel { group: THREE.Group; length: number; anchors: WeaponAnchors }
const v = (a: readonly [number, number, number]) => new THREE.Vector3(a[0], a[1], a[2]);
/** Where the hands and the muzzle are on a weapon, in weapon space (character heights). Fresh vectors: the caller may keep or change them. */
export function weaponAnchors(id: WeaponId): WeaponAnchors { const w = WEAPON_RIGS[id]; return { grip: v(w.grip), support: w.support ? v(w.support) : null, muzzle: v(w.muzzle), light: v(w.light) }; }

const partMats = new Map<number, THREE.MeshStandardMaterial>();
const partMat = (c: number) => { let m = partMats.get(c); if (!m) { m = new THREE.MeshStandardMaterial({ color: c, roughness: c === STEEL || c === LENS ? 0.35 : 0.7, metalness: c === STEEL ? 0.6 : 0.15 }); partMats.set(c, m); } return m; };
/**
 * A loose weapon (pickups, dropped weapons): one mesh per part, each with one shared standard material, pointing down
 * -Z with the grip at the origin. `length` is how far the muzzle is in front of the grip. The materials are shared by
 * every loose weapon: clone before changing one, and do not dispose them.
 */
export function makeWeaponModel(id: WeaponId): WeaponModel {
  const group = new THREE.Group(); group.name = 'weapon_' + id;
  for (const p of parts(id)) { const mesh = new THREE.Mesh(p.g.applyMatrix4(p.m), partMat(p.c)); mesh.castShadow = true; group.add(mesh); }
  return { group, length: -WEAPON_RIGS[id].muzzle[2], anchors: weaponAnchors(id) };
}

const merged = new Map<WeaponId, THREE.BufferGeometry>();
/** The same weapon as one vertex-coloured geometry (one draw call in a character's hand). Cached and shared: do not dispose. */
export function weaponGeometry(id: WeaponId): THREE.BufferGeometry {
  let g = merged.get(id);
  if (!g) { const s = new Sculpt(); for (const p of parts(id)) s.add(p.g, p.m, p.c); g = s.build(); merged.set(id, g); }
  return g;
}
