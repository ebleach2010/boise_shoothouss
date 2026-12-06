/** Procedural yellow taxicab, real-world sized (4.6 m long), slightly chunky proportions. Faces -Z. */
import * as THREE from 'three';
import { Character } from '../player/Character';

const yellow = new THREE.MeshLambertMaterial({ color: 0xf2b705, emissive: 0x3a2a00, emissiveIntensity: 0.25 });
const black = new THREE.MeshLambertMaterial({ color: 0x0e0e10 }); const chrome = new THREE.MeshLambertMaterial({ color: 0x9aa0a8 });
const glass = new THREE.MeshLambertMaterial({ color: 0x0c141c, transparent: true, opacity: 0.45 });
const tyreGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 12).rotateZ(Math.PI / 2);
const B = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); return o; };

export class Taxi {
  group = new THREE.Group();
  private head: THREE.MeshBasicMaterial; private tail: THREE.MeshBasicMaterial; private sign: THREE.MeshBasicMaterial;
  private wheels: THREE.Mesh[] = []; private seat = new THREE.Group(); private driver: Character | null = null;
  private body = new THREE.Group(); private roll = 0;
  constructor() {
    const b = this.body; this.group.add(b);
    b.add(B(1.9, 0.62, 4.6, yellow, 0, 0.62, 0), B(1.72, 0.6, 2.3, glass, 0, 1.2, 0.15), B(1.76, 0.07, 2.36, yellow, 0, 1.52, 0.15));
    for (const x of [-0.84, 0.84]) for (const z of [-0.95, 0.15, 1.25]) b.add(B(0.07, 0.6, 0.09, yellow, x, 1.2, z)); // pillars
    for (let i = 0; i < 9; i++) for (const x of [-0.955, 0.955]) b.add(B(0.02, 0.1, 0.2, i % 2 ? black : chrome, x, 0.78, -1.6 + i * 0.4)); // checker stripe
    b.add(B(1.94, 0.16, 0.2, chrome, 0, 0.42, -2.3), B(1.94, 0.16, 0.2, chrome, 0, 0.42, 2.3));
    this.sign = new THREE.MeshBasicMaterial({ color: 0x3a3320 }); b.add(B(0.6, 0.18, 0.22, this.sign, 0, 1.65, 0.1));
    this.head = new THREE.MeshBasicMaterial({ color: 0x2a2a22 }); this.tail = new THREE.MeshBasicMaterial({ color: 0x220404 });
    for (const x of [-0.68, 0.68]) { b.add(B(0.36, 0.18, 0.06, this.head, x, 0.72, -2.31)); b.add(B(0.3, 0.14, 0.06, this.tail, x, 0.74, 2.31)); }
    for (const x of [-0.9, 0.9]) for (const z of [-1.45, 1.45]) { const w = new THREE.Mesh(tyreGeo, black); w.position.set(x, 0.36, z); this.wheels.push(w); this.group.add(w); }
    // the famous booster seat: a stack of phone books so a six-inch driver can see over the wheel
    this.seat.position.set(-0.42, 0.9, -0.3); this.seat.add(B(0.3, 0.1, 0.3, new THREE.MeshLambertMaterial({ color: 0xb03a2e }), 0, 0.05, 0), B(0.28, 0.1, 0.28, new THREE.MeshLambertMaterial({ color: 0x2e6eb0 }), 0, 0.15, 0));
    b.add(this.seat); b.add(B(0.36, 0.04, 0.04, black, -0.42, 1.12, -0.72));
  }
  setDriver(c: Character | null) {
    if (this.driver === c) return;
    if (this.driver) this.seat.remove(this.driver.group);
    this.driver = c; if (c) { c.group.position.set(0, 0.2, 0); c.group.rotation.set(0, 0, 0); this.seat.add(c.group); }
  }
  update(dt: number, speed: number, steer: number, engine: boolean, lights: boolean) {
    for (const w of this.wheels) w.rotation.x -= (speed * dt) / 0.36;
    this.wheels[0].rotation.y = this.wheels[2].rotation.y = -steer * 0.5;
    this.roll += ((-steer * Math.min(1, Math.abs(speed) / 20) * 0.06) - this.roll) * Math.min(1, dt * 6); this.body.rotation.z = this.roll;
    this.body.position.y = engine ? Math.sin(performance.now() * 0.05) * 0.004 : 0; // idle shake
    this.head.color.setHex(lights ? 0xfff6d8 : 0x2a2a22); this.tail.color.setHex(lights ? 0xff2a1a : engine ? 0x5a0a06 : 0x220404); this.sign.color.setHex(engine ? 0xffd45a : 0x3a3320);
  }
}
