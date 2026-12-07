/** The v1 camera: over the shoulder on foot, a chase camera behind the taxi, a slow orbit around the winner. A system takes the camera over with its `camera` hook. */
import * as THREE from 'three';
import { lerp, lerpAngle, type World } from '@dr/shared';
import { IS_TOUCH } from '../config/settings';
import { type Core, aimDir } from './core';

const v3c = new THREE.Vector3();

/** What boom() works out: the pivot beside the head, and how far behind it the camera may sit without entering a solid. */
export interface Boom { px: number; py: number; pz: number; dist: number }
/**
 * The over-the-shoulder boom, kept out of solids at every scale. The pivot sits `side` (in heights, to the right
 * along rx, rz) beside the head at (x, py, z); that offset is wider than the player's collision radius, so with a wall
 * on the right it would start INSIDE the wall, and a ray cast backwards from inside a solid finds nothing. So the
 * pivot is first pulled in along the sideways ray to the nearest hit, then the camera is pulled in along the backward
 * ray (-dir) to the nearest hit. `clear` is the gap kept from both hits (more than the near plane). The result never
 * puts the camera behind a hit to keep a minimum distance: against a wall the camera comes all the way in to the pivot.
 */
export function boom(w: World, destroyed: Set<number>, x: number, py: number, z: number, rx: number, rz: number, side: number, dir: THREE.Vector3, want: number, clear: number, out: Boom): Boom {
  let s = side;
  if (Math.abs(s) > 1e-9) {
    const sx = Math.sign(s) * rx, sz = Math.sign(s) * rz; const hs = w.raycast(x, py, z, sx, 0, sz, Math.abs(s) + clear, destroyed);
    if (hs.kind !== 'none' && hs.kind !== 'ground') s = Math.sign(s) * Math.max(0, Math.min(Math.abs(s), hs.t - clear));
  }
  out.px = x + rx * s; out.py = py; out.pz = z + rz * s;
  const hit = w.raycast(out.px, out.py, out.pz, -dir.x, -dir.y, -dir.z, want + clear, destroyed);
  out.dist = Math.max(0, Math.min(want, hit.t - clear));
  return out;
}
const BOOM: Boom = { px: 0, py: 0, pz: 0, dist: 0 };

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
    const x = pred.vx, z = pred.vz; const dir = aimDir(g, v3c); const rx = Math.cos(g.camYaw), rz = -Math.sin(g.camYaw);
    let py: number, side: number, want: number, clear: number;
    if (pred.myVeh >= 0 && alive) {
      // chase camera: free look, but drifts back behind the taxi when you stop looking around
      if (performance.now() - g.input.lastLookAt > 1200 || IS_TOUCH) { g.camYaw = lerpAngle(g.camYaw, pred.veh.yaw, Math.min(1, dt * (IS_TOUCH ? 3.5 : 2))); if (!IS_TOUCH) g.camPitch = lerp(g.camPitch, -0.16, Math.min(1, dt * 2)); }
      py = 1.7; side = 0; want = 7.5 + Math.abs(pred.veh.speed) * 0.06; clear = 0.2;
    } else {
      side = 0.34; if (pred.me.cover && pred.me.peek) side = 0.55 * pred.me.peek * (Math.sign(rx * w.edge(w.buildings[pred.me.cover.b], pred.me.cover.e).tx + rz * w.edge(w.buildings[pred.me.cover.b], pred.me.cover.e).tz) || 1);
      py = h * 0.92; side *= h; want = h * 2.5 + 0.05; clear = Math.max(0.02, h * 0.12);
    }
    // keep the pivot and the camera out of walls
    const b = boom(w, g.destroyed, x, py, z, rx, rz, side, dir, want, clear, BOOM); const px = b.px, pz = b.pz; const target = b.dist;
    this.dist = target < this.dist ? target : lerp(this.dist, target, Math.min(1, dt * 6));
    cam.position.set(px - dir.x * this.dist, Math.max(py - dir.y * this.dist, Math.max(0.012, h * 0.06)), pz - dir.z * this.dist);
    cam.lookAt(px + dir.x * 50 * Math.max(1, h), py + dir.y * 50 * Math.max(1, h), pz + dir.z * 50 * Math.max(1, h));
    if (g.shake > 0.001) { const k = g.shake * Math.max(0.01, h * 0.03); cam.position.x += (Math.random() - 0.5) * k; cam.position.y += (Math.random() - 0.5) * k; g.shake *= Math.exp(-dt * 6); }
  }
}
