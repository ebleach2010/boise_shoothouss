/**
 * A weapon knocked out of someone's hands: the character's own weapon model (makeWeaponModel) laid on its side on the
 * ground, wrapped in a thin lit outline so it can be found again in the dark.
 */
import * as THREE from 'three';
import type { WeaponId } from '@dr/shared';
import { makeWeaponModel } from '../player/Character';
import { Builder, Prop, num, ownGlow } from './kit';
import { ACCENT } from './items';

/**
 * `scale` is the size of the character that held it, in metres (weapon models are authored in character-heights).
 * `rim` is the outline width in model units, `rimGlow` its emissive strength. Anchors: grip, muzzle, top.
 * The model arrives as one mesh per part; here the parts are re-baked into one mesh per material (a sniper rifle is
 * 5 draw calls instead of 17). The weapon's materials are listed in `materials` but belong to the weapon module:
 * they are shared by every loose weapon and are neither changed nor disposed here.
 */
export function makeDroppedWeapon(id: WeaponId, o?: { scale?: number; rim?: number; rimColor?: number; rimGlow?: number } | null): Prop<number> {
  const s = num(o?.scale, 1.7, 0.01, 1000), rim = num(o?.rim, 0.005, 0, 0.2), w = makeWeaponModel(id), len = num(w.length, 0.3, 0.01, 10);
  const lay = new THREE.Group(); lay.rotation.z = Math.PI / 2; lay.add(w.group); lay.updateMatrixWorld(true); // on its side
  const box = new THREE.Box3().setFromObject(lay), c = box.getCenter(new THREE.Vector3()); if (box.isEmpty()) { box.min.set(0, 0, 0); box.max.set(0, 0, 0); c.set(0, 0, 0); }
  lay.position.set(-c.x, -box.min.y + rim, -c.z); lay.updateMatrixWorld(true);
  const rimMat = ownGlow(num(o?.rimColor, ACCENT.weapon, 0, 0xffffff), num(o?.rimGlow, 1.1, 0, 20)); rimMat.side = THREE.BackSide; rimMat.color.setHex(0x000000);
  const b = new Builder('dropped_' + id), k = b.own('rim', rimMat), keys = new Map<THREE.Material, string>();
  const m = new THREE.Matrix4(), t = new THREE.Matrix4(), half = new THREE.Vector3(), ctr = new THREE.Vector3(), meshes: THREE.Mesh[] = [];
  lay.traverse((n) => { const mesh = n as THREE.Mesh; if (mesh.isMesh && mesh.geometry?.attributes?.position) meshes.push(mesh); });
  b.place(0, 0, 0, 0, () => { for (const mesh of meshes) {
    const mm = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material; let key = keys.get(mm); if (!key) { key = b.borrow('part' + keys.size, mm); keys.set(mm, key); }
    if (rim > 0) { // inverted hull: each part grown by `rim` on every side about its own centre, drawn back faces only
      const g = mesh.geometry.clone(); g.computeBoundingBox(); g.boundingBox!.getCenter(ctr); g.boundingBox!.getSize(half).multiplyScalar(0.5);
      m.makeTranslation(ctr.x, ctr.y, ctr.z).multiply(t.makeScale((half.x + rim) / Math.max(half.x, 1e-4), (half.y + rim) / Math.max(half.y, 1e-4), (half.z + rim) / Math.max(half.z, 1e-4))).multiply(t.makeTranslation(-ctr.x, -ctr.y, -ctr.z)).premultiply(mesh.matrixWorld);
      b.add(k, 0xffffff, g.applyMatrix4(m));
    }
    b.add(key, 0xffffff, mesh.geometry.applyMatrix4(mesh.matrixWorld)); // the model's geometries are made fresh per call: consumed here
  } }, s);
  b.anchor('grip', lay.position.x * s, lay.position.y * s, lay.position.z * s); b.anchor('muzzle', lay.position.x * s, lay.position.y * s, (lay.position.z - len) * s); b.anchor('top', 0, (box.max.y - box.min.y + 0.08) * s, 0);
  return b.finish();
}
