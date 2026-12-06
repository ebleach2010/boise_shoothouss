/** Real spot lights are expensive, so a fixed pool is handed to the most relevant flashlights / headlights each frame. */
import * as THREE from 'three';
import { CONFIG, F, VF, sizeScale, fwdX, fwdZ } from '@dr/shared';
import type { Core } from './core';

export class SpotPool {
  private spots: THREE.SpotLight[] = [];
  constructor(private g: Core) {}
  /** A match starts: `n` lights, fixed for the match so shaders never recompile in the middle of it. */
  start(n: number) { this.spots = []; for (let i = 0; i < n; i++) { const s = new THREE.SpotLight(0xfff0cc, 0, 30, 0.5, 0.55, 1.3); this.g.scene.add(s, s.target); this.spots.push(s); } }
  clear() { this.spots = []; }

  assign() {
    const g = this.g; const src: { o: THREE.Vector3; t: THREE.Vector3; range: number; angle: number; pr: number; power: number }[] = [];
    const cam = g.camera.position;
    for (const p of g.players.values()) {
      const ps = p.s; if (!ps || !(ps.f & F.flash) || !(ps.f & F.alive)) continue;
      const sc = sizeScale(ps.h); const range = CONFIG.flashlight.range * sc; const o = p.char.muzzle(new THREE.Vector3()); const cp = Math.cos(p.pitch);
      src.push({ o, t: new THREE.Vector3(o.x - Math.sin(p.yaw) * cp * 10 * sc, o.y + Math.sin(p.pitch) * 10 * sc, o.z - Math.cos(p.yaw) * cp * 10 * sc), range, angle: CONFIG.flashlight.angle, pr: p.id === g.you ? -1 : o.distanceTo(cam), power: 1 });
    }
    for (const v of g.vehicles.values()) {
      if (!v.s || !(v.s.f & VF.lights)) continue; const fx = fwdX(v.yaw), fz = fwdZ(v.yaw);
      src.push({ o: new THREE.Vector3(v.x + fx * 2.2, 0.9, v.z + fz * 2.2), t: new THREE.Vector3(v.x + fx * 20, 0.2, v.z + fz * 20), range: 70, angle: 0.62, pr: v.id === g.pred.myVeh ? -1 : Math.hypot(v.x - cam.x, v.z - cam.z), power: 1.6 });
    }
    src.sort((a, b) => a.pr - b.pr);
    this.spots.forEach((s, i) => {
      const c = src[i]; if (!c) { s.intensity = 0; return; }
      s.position.copy(c.o); s.target.position.copy(c.t); s.distance = c.range; s.angle = c.angle; s.intensity = c.power * 1.1 * c.range * c.range * 0.5;
    });
  }
}
