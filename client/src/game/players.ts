/**
 * The players as drawn: one Character each, an interpolation buffer fed by snapshots, and the flashlight cone.
 * My own character follows the prediction; everybody else is drawn ~110 ms in the past. A system that poses a
 * character itself holds it (GameCtx.holdPlayer): the numbers below keep being computed, only the posing is skipped.
 */
import * as THREE from 'three';
import { CONFIG, PLAYER_COLORS, Snapshot, PSnap, LobbyPlayer, F, playerSpeed, sizeScale, lerp, clamp } from '@dr/shared';
import { Character } from '../player/Character';
import { audio } from '../audio/Audio';
import { Beam } from './Effects';
import { type Core, type Sample, sample } from './core';
import type { Pose } from './system';

export interface PV { id: number; info: LobbyPlayer; char: Character; buf: Sample[]; s: PSnap | null; beam: Beam; x: number; z: number; yaw: number; pitch: number; speed01: number; px: number; pz: number; held: boolean; w: number }
const v3 = new THREE.Vector3(), v3b = new THREE.Vector3();

export class Players {
  readonly map = new Map<number, PV>();
  private tmp: Sample = { t: 0, x: 0, z: 0, yaw: 0, pitch: 0 };
  constructor(private g: Core) {}
  get(id: number) { return this.map.get(id); }
  values() { return this.map.values(); }

  add(lp: LobbyPlayer) {
    const g = this.g; const char = new Character(PLAYER_COLORS[lp.color % PLAYER_COLORS.length].hex); g.scene.add(char.group); g.mats.scan(char.group, 'character');
    const pv: PV = { id: lp.id, info: lp, char, buf: [], s: null, beam: new Beam(g.scene), x: 0, z: 0, yaw: 0, pitch: 0, speed01: 0, px: 0, pz: 0, held: false, w: 0 };
    char.onStep = () => { const s = pv.s; if (!s || s.vh >= 0) return; const sneaking = pv.speed01 < 0.6; audio.footstep(pv.x, 0, pv.z, CONFIG.sound.footstepRadius * sizeScale(s.h) * (sneaking ? 0.35 : 1) * (s.h > 6 ? 6 : 1), s.h, !g.world!.buildingAt(pv.x, pv.z, g.destroyed)); if (s.h > 6) { g.fx.dust(pv.x, pv.z, s.h * 0.25); if (pv.id === g.you || Math.hypot(pv.x - g.pred.me.x, pv.z - g.pred.me.z) < s.h * 4) g.shake = Math.min(1, g.shake + 0.25); } };
    this.map.set(lp.id, pv);
  }
  /** Feed the buffers. Returns my own entry when the snapshot has one. */
  snapshot(s: Snapshot): PSnap | null {
    const present = new Set<number>(); let mine: PSnap | null = null;
    for (const ps of s.p) {
      present.add(ps.i); const p = this.map.get(ps.i); if (!p) continue;
      p.s = ps; p.buf.push({ t: s.time, x: ps.x, z: ps.z, yaw: ps.yw, pitch: ps.pt }); if (p.buf.length > 12) p.buf.shift();
      if (ps.i === this.g.you) mine = ps;
    }
    for (const p of this.map.values()) if (!present.has(p.id) && p.s) { p.s = { ...p.s, f: 0 }; p.held = false; } // left the match
    return mine;
  }
  /** Where everybody is at render time `rt`, and (unless held) the characters posed there. */
  update(dt: number, rt: number) {
    const g = this.g; const w = g.world!; const me = g.pred.me;
    for (const p of this.map.values()) {
      const ps = p.s; if (!ps) { p.char.group.visible = false; p.beam.set(false, v3, v3, 1, 1, 1); continue; }
      const isMe = p.id === g.you; const pAlive = !!(ps.f & F.alive);
      if (isMe && pAlive) { p.x = g.pred.vx; p.z = g.pred.vz; p.yaw = g.camYaw; p.pitch = g.camPitch; } // drawn between the last two fixed steps (predict.ts, view)
      else if (sample(p.buf, rt, this.tmp)) { p.x = this.tmp.x; p.z = this.tmp.z; p.yaw = this.tmp.yaw; p.pitch = this.tmp.pitch; }
      const moved = Math.hypot(p.x - p.px, p.z - p.pz) / Math.max(dt, 1e-3); p.px = p.x; p.pz = p.z;
      p.speed01 = lerp(p.speed01, ps.vh >= 0 ? 0 : clamp(moved / playerSpeed(ps.h), 0, 1.2), Math.min(1, dt * 10));
      if (!p.held) {
        if (ps.vh < 0) {
          if (p.char.group.parent !== g.scene) { g.scene.add(p.char.group); }
          p.char.group.position.set(p.x, 0, p.z);
          let yaw = p.yaw; const cv = isMe ? me.cover : ps.cv ? { b: ps.cv[0], e: ps.cv[1], s: ps.cv[2] } : null;
          if (cv && !g.destroyed.has(cv.b)) { const e = w.edge(w.buildings[cv.b], cv.e); if (!(ps.f & F.peek) && !(isMe && me.peek)) yaw = Math.atan2(-e.tx, -e.tz); } // back to the wall, looking along it
          p.char.group.rotation.y = yaw;
        }
        p.char.update(dt, { h: ps.h, speed01: p.speed01, pitch: ps.vh >= 0 ? 0 : p.pitch, cover: !!(ps.f & F.cover), peek: !!(ps.f & F.peek), alive: pAlive, protectedNow: !!(ps.f & F.protected), weapon: ps.w, hidden: false });
      }
      if (ps.w !== p.w && p.char.group.visible) { p.w = ps.w; g.mats.scan(p.char.group, 'character'); } // another weapon in hand brings its own materials
      const flash = pAlive && !!(ps.f & F.flash);
      if (flash) {
        const sc = sizeScale(ps.h); const o = p.char.muzzle(v3); const cp = Math.cos(p.pitch); const range = CONFIG.flashlight.range * sc;
        v3b.set(o.x - Math.sin(p.yaw) * cp * range, o.y + Math.sin(p.pitch) * range, o.z - Math.cos(p.yaw) * cp * range);
        p.beam.set(true, o, v3b, range * 0.55, range * 0.55 * Math.tan(CONFIG.flashlight.angle * 0.8), Math.max(0.25, ps.h * 0.5));
      } else p.beam.set(false, v3, v3, 1, 1, 1);
    }
  }
  /** GameCtx.playerPose: the pose computed by the last update. A rider's position is where its seat put the character. */
  pose(id: number, out: Pose): boolean {
    const p = this.map.get(id); if (!p?.s) return false;
    out.x = p.x; out.y = 0; out.z = p.z; out.yaw = p.yaw; out.pitch = p.pitch;
    if (p.s.vh >= 0 && p.char.group.parent) { p.char.group.updateWorldMatrix(true, false); const m = p.char.group.matrixWorld.elements; out.x = m[12]; out.y = m[13]; out.z = m[14]; }
    return true;
  }
  /** The match is over: release the characters. */
  clear() { for (const p of this.map.values()) p.char.dispose(); this.map.clear(); }
}
