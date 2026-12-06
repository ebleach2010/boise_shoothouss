/** The v1 camera: over the shoulder on foot, a chase camera behind the taxi, a slow orbit around the winner. A system takes the camera over with its `camera` hook. */
import * as THREE from 'three';
import { lerp, lerpAngle } from '@dr/shared';
import { IS_TOUCH } from '../config/settings';
import { type Core, aimDir } from './core';

const v3c = new THREE.Vector3();

export class ChaseCamera {
  private dist = 1;
  constructor(private g: Core) {}

  update(dt: number, alive: boolean) {
    const g = this.g; const w = g.world!; const cam = g.camera; const pred = g.pred;
    if (g.victory) { // slow cinematic orbit around the winner towering over downtown
      g.victory.t += dt; const p = g.players.get(g.victory.id); const h = p?.s?.h ?? 400; const a = g.victory.t * 0.12 + 0.6; const d = h * 2.1;
      cam.position.set((p?.x ?? 0) + Math.cos(a) * d, h * 0.75, (p?.z ?? 0) + Math.sin(a) * d); cam.lookAt(p?.x ?? 0, h * 0.5, p?.z ?? 0); return;
    }
    const me = g.players.get(g.you); const h = me ? Math.max(me.char.displayHeight, 0.05) : pred.me.h;
    const x = pred.me.x + pred.errX, z = pred.me.z + pred.errZ; const dir = aimDir(g, v3c); const rx = Math.cos(g.camYaw), rz = -Math.sin(g.camYaw);
    let px: number, py: number, pz: number, want: number;
    if (pred.myVeh >= 0 && alive) {
      // chase camera: free look, but drifts back behind the taxi when you stop looking around
      if (performance.now() - g.input.lastLookAt > 1200 || IS_TOUCH) { g.camYaw = lerpAngle(g.camYaw, pred.veh.yaw, Math.min(1, dt * (IS_TOUCH ? 3.5 : 2))); if (!IS_TOUCH) g.camPitch = lerp(g.camPitch, -0.16, Math.min(1, dt * 2)); }
      px = x; py = 1.7; pz = z; want = 7.5 + Math.abs(pred.veh.speed) * 0.06;
    } else {
      let side = 0.34; if (pred.me.cover && pred.me.peek) side = 0.55 * pred.me.peek * (Math.sign(rx * w.edge(w.buildings[pred.me.cover.b], pred.me.cover.e).tx + rz * w.edge(w.buildings[pred.me.cover.b], pred.me.cover.e).tz) || 1);
      px = x + rx * h * side; py = h * 0.92; pz = z + rz * h * side; want = h * 2.5 + 0.05;
    }
    // keep the camera out of walls
    const hit = w.raycast(px, py, pz, -dir.x, -dir.y, -dir.z, want + h * 0.3, g.destroyed);
    const target = Math.max(h * 0.25, Math.min(want, hit.t - Math.max(0.02, h * 0.12)));
    this.dist = target < this.dist ? target : lerp(this.dist, target, Math.min(1, dt * 6));
    cam.position.set(px - dir.x * this.dist, Math.max(py - dir.y * this.dist, Math.max(0.012, h * 0.06)), pz - dir.z * this.dist);
    cam.lookAt(px + dir.x * 50 * Math.max(1, h), py + dir.y * 50 * Math.max(1, h), pz + dir.z * 50 * Math.max(1, h));
    if (g.shake > 0.001) { const k = g.shake * Math.max(0.01, h * 0.03); cam.position.x += (Math.random() - 0.5) * k; cam.position.y += (Math.random() - 0.5) * k; g.shake *= Math.exp(-dt * 6); }
  }
}
