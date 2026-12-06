/**
 * Procedural party-game character: a chubby bean with stubby legs, goggle eyes and a silly party hat.
 * Built from primitives (no imported or copied models). The whole thing is authored 1 unit tall and
 * scaled by the player's height, so the same rig works at six inches and at six hundred metres.
 */
import * as THREE from 'three';
import { WEAPON_ORDER, WeaponId } from '@dr/shared';

const metal = new THREE.MeshLambertMaterial({ color: 0x2b2e33 }), dark = new THREE.MeshLambertMaterial({ color: 0x15171a });
const steel = new THREE.MeshLambertMaterial({ color: 0xc9d2da, emissive: 0x30363c }), wood = new THREE.MeshLambertMaterial({ color: 0x7a4a26 });
const olive = new THREE.MeshLambertMaterial({ color: 0x4d5a34 }), hot = new THREE.MeshLambertMaterial({ color: 0xd8482e });
const box = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); return o; };
const cyl = (r: number, l: number, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 8).rotateX(Math.PI / 2), m); o.position.set(x, y, z); return o; };

/** Weapon models point down -Z, grip at the origin. Sizes are in character-heights (comically oversized). */
export function makeWeaponModel(id: WeaponId): { group: THREE.Group; length: number } {
  const g = new THREE.Group(); let length = 0.3;
  switch (id) {
    case 'pistol': g.add(box(0.05, 0.07, 0.24, metal, 0, 0.03, -0.12), box(0.045, 0.13, 0.06, dark, 0, -0.05, -0.02)); length = 0.26; break;
    case 'smg': g.add(box(0.06, 0.08, 0.34, metal, 0, 0.03, -0.15), box(0.04, 0.2, 0.05, dark, 0, -0.1, -0.16), box(0.045, 0.1, 0.05, dark, 0, -0.04, 0), cyl(0.02, 0.1, dark, 0, 0.03, -0.36)); length = 0.42; break;
    case 'rifle': g.add(box(0.06, 0.08, 0.5, olive, 0, 0.03, -0.2), box(0.05, 0.1, 0.2, wood, 0, 0.0, 0.14), box(0.04, 0.16, 0.07, dark, 0, -0.08, -0.2), cyl(0.018, 0.22, dark, 0, 0.04, -0.55), box(0.02, 0.05, 0.02, dark, 0, 0.09, -0.4)); length = 0.67; break;
    case 'sniper': g.add(box(0.05, 0.07, 0.6, dark, 0, 0.03, -0.25), box(0.05, 0.1, 0.24, wood, 0, 0.0, 0.16), cyl(0.016, 0.4, metal, 0, 0.04, -0.75), cyl(0.04, 0.26, metal, 0, 0.12, -0.2), box(0.02, 0.12, 0.02, dark, 0, -0.06, -0.5)); length = 0.96; break;
    case 'rocket': g.add(cyl(0.085, 0.75, olive, 0, 0.1, -0.15), cyl(0.11, 0.1, dark, 0, 0.1, -0.5), cyl(0.1, 0.08, dark, 0, 0.1, 0.22), box(0.04, 0.12, 0.05, dark, 0, -0.02, -0.1), cyl(0.07, 0.1, hot, 0, 0.1, -0.56)); length = 0.62; break;
    case 'grenade': { const s = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), olive); s.position.set(0, 0.03, -0.05); g.add(s, box(0.03, 0.05, 0.03, metal, 0, 0.12, -0.05)); length = 0.1; break; }
    case 'blade': g.add(box(0.035, 0.035, 0.14, wood, 0, 0, 0), box(0.14, 0.03, 0.03, metal, 0, 0, -0.08), box(0.016, 0.1, 0.62, steel, 0, 0.0, -0.4)); length = 0.7; break;
  }
  return { group: g, length };
}

export interface CharPose { h: number; speed01: number; pitch: number; cover: boolean; peek: boolean; alive: boolean; protectedNow: boolean; weapon: number; hidden: boolean }

export class Character {
  group = new THREE.Group();       // positioned at the feet, rotation.y = yaw
  private rig = new THREE.Group(); // scaled by height
  private body: THREE.Mesh; private legL: THREE.Mesh; private legR: THREE.Mesh; private armL: THREE.Mesh; private hand = new THREE.Group();
  private weaponIdx = -1; private weapon: THREE.Group | null = null; private weaponLen = 0.3;
  private mats: THREE.MeshLambertMaterial[] = [];
  private phase = 0; private shownH = 0.1524; private vel = 0; private recoil = 0; private swing = 0;
  onStep: (() => void) | null = null;
  displayHeight = 0.1524;

  constructor(color: number) {
    const col = new THREE.Color(color); const skin = new THREE.MeshLambertMaterial({ color: col, emissive: col, emissiveIntensity: 0.07 });
    const lighter = new THREE.MeshLambertMaterial({ color: col.clone().lerp(new THREE.Color(0xffffff), 0.55) });
    const hatM = new THREE.MeshLambertMaterial({ color: col.clone().offsetHSL(0.5, 0, 0.05) }); const white = new THREE.MeshLambertMaterial({ color: 0xf4f4f0 }); const black = new THREE.MeshLambertMaterial({ color: 0x101012 });
    this.mats = [skin, lighter, hatM, white];
    this.body = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 0.3, 6, 14), skin); this.body.scale.z = 0.88; this.body.position.y = 0.55;
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), lighter); belly.scale.set(1, 1.1, 0.5); belly.position.set(0, -0.12, -0.2); this.body.add(belly);
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.19, 12, 10), white); visor.scale.set(1.1, 0.62, 0.5); visor.position.set(0, 0.2, -0.2); this.body.add(visor);
    for (const sx of [-1, 1]) { const eye = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.05, 3, 8), black); eye.position.set(0.075 * sx, 0.2, -0.3); this.body.add(eye); }
    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.26, 10), hatM); hat.position.set(0.06, 0.52, 0); hat.rotation.z = -0.25; this.body.add(hat);
    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), white); pom.position.set(0.1, 0.66, 0); this.body.add(pom);
    const legG = new THREE.CapsuleGeometry(0.075, 0.07, 4, 8).translate(0, -0.07, 0);
    this.legL = new THREE.Mesh(legG, skin); this.legL.position.set(-0.12, 0.2, 0); this.legR = new THREE.Mesh(legG, skin); this.legR.position.set(0.12, 0.2, 0);
    const armG = new THREE.CapsuleGeometry(0.055, 0.13, 4, 8).translate(0, -0.09, 0);
    this.armL = new THREE.Mesh(armG, skin); this.armL.position.set(-0.3, 0.62, 0); this.armL.rotation.z = -0.35;
    const armR = new THREE.Mesh(armG, skin); armR.rotation.x = -Math.PI / 2; armR.position.set(0, 0.0, 0.08); this.hand.add(armR);
    this.hand.position.set(0.3, 0.58, -0.12);
    this.rig.add(this.body, this.legL, this.legR, this.armL, this.hand); this.group.add(this.rig);
    this.setWeapon(0);
  }

  setWeapon(idx: number) {
    if (idx === this.weaponIdx) return; this.weaponIdx = idx;
    if (this.weapon) this.hand.remove(this.weapon);
    const w = makeWeaponModel(WEAPON_ORDER[idx] ?? 'pistol'); this.weapon = w.group; this.weaponLen = w.length; this.hand.add(w.group);
  }
  kick(amount: number) { this.recoil = Math.min(0.6, this.recoil + amount * 6); }
  slash() { this.swing = 1; }
  /** world position of the muzzle (for tracers, flashes and flashlight beams) */
  muzzle(out: THREE.Vector3) { return this.hand.localToWorld(out.set(0, 0.03, -this.weaponLen)); }

  update(dt: number, p: CharPose) {
    this.group.visible = p.alive && !p.hidden;
    if (!this.group.visible) { this.shownH = p.h; return; }
    this.setWeapon(p.weapon);
    // springy growth: overshoot, wobble, settle
    const k = 90, damp = 9; this.vel += ((p.h - this.shownH) * k - this.vel * damp) * Math.min(dt, 0.05); this.shownH += this.vel * Math.min(dt, 0.05);
    if (Math.abs(p.h - this.shownH) < p.h * 0.002 && Math.abs(this.vel) < p.h * 0.01) { this.shownH = p.h; this.vel = 0; }
    const h = Math.max(0.02, this.shownH); this.displayHeight = h;
    const squash = 1 + Math.max(-0.25, Math.min(0.25, (this.vel / Math.max(h, 0.01)) * 0.06));
    this.rig.scale.set(h / squash, h * squash * (p.cover ? 0.82 : 1), h / squash);
    const prev = this.phase; this.phase += dt * (5 + 7 * p.speed01) * (p.speed01 > 0.03 ? 1 : 0);
    if (p.speed01 > 0.03 && Math.floor(prev / Math.PI) !== Math.floor(this.phase / Math.PI)) this.onStep?.();
    const s = Math.sin(this.phase), a = Math.min(1, p.speed01 * 1.6);
    this.legL.rotation.x = s * 0.95 * a; this.legR.rotation.x = -s * 0.95 * a;
    this.body.position.y = 0.55 + Math.abs(s) * 0.035 * a; this.body.rotation.z = s * 0.09 * a + (p.peek ? 0.22 : 0); this.body.rotation.x = -0.08 * a;
    this.armL.rotation.x = -s * 0.8 * a;
    this.recoil = Math.max(0, this.recoil - dt * 4); this.swing = Math.max(0, this.swing - dt * 4.5);
    this.hand.rotation.x = p.pitch + this.recoil * 0.9 - Math.sin(this.swing * Math.PI) * 1.1; this.hand.rotation.y = Math.sin(this.swing * Math.PI) * 0.9;
    const op = p.protectedNow ? 0.45 + 0.25 * Math.sin(performance.now() * 0.02) : 1;
    for (const m of this.mats) { m.transparent = op < 1; m.opacity = op; }
  }
  dispose() { this.group.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); }); for (const m of this.mats) m.dispose(); }
}
