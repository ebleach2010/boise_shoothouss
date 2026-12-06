/** The static pickups as drawn: a small spinning model with a glow, built the first time the player comes near. */
import * as THREE from 'three';
import { CONFIG, PICKUP_KINDS, MatchInit } from '@dr/shared';
import { makeWeaponModel } from '../player/Character';
import { hud } from './store';
import type { Core } from './core';

export interface PickupV { id: number; kind: number; x: number; z: number; avail: boolean; obj: THREE.Group | null }

export class Pickups {
  readonly map = new Map<number, PickupV>();
  private at = 0; private tex: THREE.Texture | null = null;
  constructor(private g: Core) {}
  get(id: number) { return this.map.get(id); }

  start(init: MatchInit) { for (const [id, kind, x, z, avail] of init.pickups) this.map.set(id, { id, kind, x, z, avail: !!avail, obj: null }); }
  clear() { this.map.clear(); }

  /** Every frame: spin what is visible; five times a second decide what is near enough to draw and to pick up. */
  update(dt: number, now: number) {
    if (now > this.at) { this.at = now + 200; this.refresh(); }
    for (const pk of this.map.values()) if (pk.obj?.visible) { pk.obj.rotation.y += dt * 1.6; pk.obj.position.y = 0.32 + Math.sin(now * 0.003 + pk.id) * 0.05; }
  }
  private refresh() {
    const g = this.g; const me = g.pred.me;
    const R = Math.max(45, me.h * 30); let best = ''; let bd = 1e9; const reach = Math.max(CONFIG.player.pickupReachMin, me.h * CONFIG.player.pickupReachPerHeight);
    for (const pk of this.map.values()) {
      const d = Math.hypot(pk.x - me.x, pk.z - me.z); const vis = pk.avail && d < R;
      if (vis && !pk.obj) { pk.obj = this.make(pk.kind); pk.obj.position.set(pk.x, 0.32, pk.z); g.scene.add(pk.obj); g.mats.scan(pk.obj, 'prop'); }
      if (pk.obj) pk.obj.visible = vis;
      if (pk.avail && d < reach && d < bd && pk.kind >= 2) { bd = d; best = PICKUP_KINDS[pk.kind]; }
    }
    hud.canPickup = g.pred.myVeh >= 0 ? '' : best;
  }
  private make(kind: number): THREE.Group {
    const g = new THREE.Group(); const k = PICKUP_KINDS[kind]; let color = 0x8fd0ff;
    if (k === 'ammo') { color = 0xffd060; const m = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.2, 0.2), new THREE.MeshLambertMaterial({ color: 0x6a5a22, emissive: 0x4a3a08 })); g.add(m); for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.12, 6), new THREE.MeshLambertMaterial({ color: 0xe0b040, emissive: 0x5a4008 })); b.position.set(-0.08 + i * 0.08, 0.16, 0); g.add(b); } }
    else if (k === 'health') { color = 0x60ff90; const white = new THREE.MeshLambertMaterial({ color: 0xf0f0f0, emissive: 0x303030 }), green = new THREE.MeshLambertMaterial({ color: 0x20c050, emissive: 0x0a5020 }); g.add(new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.26, 0.16), white)); const a = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.17), green), b = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.2, 0.17), green); g.add(a, b); }
    else { const w = makeWeaponModel(k as 'smg'); w.group.scale.setScalar(0.62 / Math.max(0.3, w.length)); w.group.position.z = 0.25; w.group.traverse((o) => { const m = o as THREE.Mesh; if (m.material) { m.material = (m.material as THREE.MeshLambertMaterial).clone(); (m.material as THREE.MeshLambertMaterial).emissive.setHex(0x223344); } }); g.add(w.group); }
    if (!this.tex) { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d')!; const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); this.tex = new THREE.CanvasTexture(c); }
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: this.tex, color, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending })); glow.position.y = -0.3; g.add(glow);
    return g;
  }
}
