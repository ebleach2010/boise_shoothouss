/**
 * The "!" over exposed players, drawn for the ids the server listed for ME (MeSnap.ex), held back to the render clock
 * by ExposureBuffer. Each marker is the prop kit's makeExposureMarker: a sprite that stays at its anchor over the
 * head, depth-tested against the city (plus a hardware occlusion probe, props/billboards.ts), sized from the owner's
 * height and clamped between a minimum and a maximum share of the view so it reads from six inches and from 39 m.
 *
 * Nobody outside the list gets one, I never get one over myself, and a dead or unknown player gets none. A marker
 * pops in over 0.18 s (the prop's overshoot) and fades over 0.15 s once its id leaves the list.
 * No allocation per frame: one entry per player id, made the first time that id is listed, kept until dispose.
 */
import * as THREE from 'three';
import { F, type Snapshot } from '@dr/shared';
import { makeExposureMarker } from '../../props/billboards';
import type { GameCtx, Pose } from '../../game/system';

/** Fade-out length in seconds (the prop fades over its last 0.15 s). */
export const MARKER_FADE = 0.15;
/** Anchor height over the feet, in body heights: just above the crown. */
export const MARKER_HEAD = 1.06;

interface Entry {
  id: number; prop: ReturnType<typeof makeExposureMarker>;
  on: boolean; t: number; fadeAt: number; stamp: number;
  state: { camera: THREE.Camera; ownerHeight: number; t: number; duration: number; visible: boolean };
}

export class Markers {
  private byId = new Map<number, Entry>();
  private list: Entry[] = [];
  private stamp = 0;
  private pose: Pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  /** For tests and the debug row: markers drawn this frame (fading ones included) and ids listed but skipped (me, dead, no pose). */
  shown = 0; skipped = 0;

  constructor(private scene: THREE.Scene) {}

  /** Place and animate. `ids` is the list in force at the render clock. */
  update(g: GameCtx, ids: readonly number[], dt: number): void {
    const st = ++this.stamp, snap = g.latest(); this.skipped = 0;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i]; if (typeof id !== 'number' || id === g.you) { this.skipped++; continue; }
      const ps = snap ? findP(snap, id) : null;
      if (!ps || !(ps.f & F.alive) || !g.playerPose(id, this.pose)) { this.skipped++; continue; }
      let e = this.byId.get(id); if (!e) e = this.make(id, g.camera);
      if (!e.on || e.fadeAt >= 0) { e.on = true; e.t = 0; e.fadeAt = -1; }
      e.stamp = st; e.state.ownerHeight = Math.max(0.05, ps.h);
      e.prop.group.position.set(this.pose.x, this.pose.y + ps.h * MARKER_HEAD, this.pose.z);
    }
    this.shown = 0;
    for (const e of this.list) {
      if (!e.on) continue;
      if (e.stamp !== st && e.fadeAt < 0) e.fadeAt = e.t;                       // left the list this frame: fade from here
      if (e.stamp !== st && snap) {                                             // keep following the body while it fades
        const ps = findP(snap, e.id); if (ps && g.playerPose(e.id, this.pose)) e.prop.group.position.set(this.pose.x, this.pose.y + ps.h * MARKER_HEAD, this.pose.z);
      }
      e.t += dt;
      if (e.fadeAt >= 0 && e.t >= e.fadeAt + MARKER_FADE) { e.on = false; e.prop.group.visible = false; continue; }
      const s = e.state; s.camera = g.camera; s.t = e.t; s.duration = e.fadeAt >= 0 ? e.fadeAt + MARKER_FADE : 0; s.visible = true;
      e.prop.group.visible = true; e.prop.update!(s); this.shown++;
      const u = e.prop.group.userData; u.on = 1; u.occluded = e.prop.occluded ? 1 : 0; u.fading = e.fadeAt >= 0 ? 1 : 0;
    }
    for (const e of this.list) if (!e.on) { const u = e.prop.group.userData; u.on = 0; u.occluded = 0; u.fading = 0; }
  }

  /** Is a marker over player `id` being drawn (popping, shown or fading)? */
  isShown(id: number): boolean { const e = this.byId.get(id); return !!e && e.on; }
  /** The marker's group (tests, capture scripts). */
  group(id: number): THREE.Group | null { return this.byId.get(id)?.prop.group ?? null; }

  dispose(): void {
    for (const e of this.list) { this.scene.remove(e.prop.group); e.prop.dispose(); }
    this.list.length = 0; this.byId.clear();
  }

  private make(id: number, camera: THREE.Camera): Entry {
    const prop = makeExposureMarker(); prop.group.name = 'exposure-marker'; prop.group.userData.player = id; prop.group.visible = false;
    this.scene.add(prop.group);
    const e: Entry = { id, prop, on: false, t: 0, fadeAt: -1, stamp: 0, state: { camera, ownerHeight: 1.7, t: 0, duration: 0, visible: true } };
    this.byId.set(id, e); this.list.push(e); return e;
  }
}

function findP(s: Snapshot, id: number) { const p = s.p; for (let i = 0; i < p.length; i++) if (p[i].i === id) return p[i]; return null; }
