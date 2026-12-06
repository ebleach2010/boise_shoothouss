/** About 12 times a second the game copies what the v1 HUD shows into the store, and tells the touch layer which buttons apply. Systems add their own fields in their `hud` hook. */
import * as THREE from 'three';
import { CONFIG, PSnap, F, VF, playerRadius } from '@dr/shared';
import { net } from '../network/net';
import { hud } from './store';
import { perf } from './perf';
import { type Core, aimDir } from './core';

const v3 = new THREE.Vector3();

export class HudWriter {
  private fpsAcc = 0; private fpsN = 0;
  constructor(private g: Core) {}
  /** Every frame, whether a match runs or not. */
  count(dt: number) { this.fpsAcc += dt; this.fpsN++; }

  /** False when there is nothing to show yet (no snapshot of me). */
  write(now: number, s: PSnap | null, alive: boolean, driving: boolean, info: THREE.WebGLInfo['render']): boolean {
    const g = this.g; const w = g.world!; if (!s) return false;
    const me = g.pred.me; const pred = g.pred;
    const veh = g.vehicles.get(pred.myVeh)?.s;
    let canEnter = false, tooBig = false;
    if (!driving && alive) for (const v of g.vehicles.values()) { if (!v.s || v.s.dr >= 0) continue; if (Math.hypot(v.x - me.x, v.z - me.z) < CONFIG.vehicle.enterReach + playerRadius(me.h)) { if (me.h <= CONFIG.vehicle.maxDriverHeight) canEnter = true; else tooBig = true; } }
    // rampage hint: what is in front of us and can we flatten it?
    let hint = ''; const rOk = me.h >= CONFIG.rampage.minHeight;
    if (rOk && !driving) { const d = aimDir(g, v3); const hl = Math.hypot(d.x, d.z) || 1; const hit = w.raycast(me.x, 0.5, me.z, d.x / hl, 0, d.z / hl, playerRadius(me.h) + me.h * 2 + 10, g.destroyed);
      if (hit.kind === 'building') { const b = w.buildings[hit.id]; hint = me.h > b.h ? `SMASHABLE: ${b.name ?? 'building'} (${b.h.toFixed(0)} m)` : `TOO TALL: ${b.name ?? 'building'} (${b.h.toFixed(0)} m)`; } }
    const nearWall = !driving && alive && !me.cover && !!w.nearestWall(me.x, me.z, Math.max(0.5, me.h * 1.6) + playerRadius(me.h), me.h, g.destroyed);
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    Object.assign(hud, {
      hp: s.hp, maxHp: s.mh, height: s.h, kills: s.lk, streak: s.k, mult: Math.pow(2, s.k), weapon: s.w, mag: s.mg, reserve: s.rs, grenades: s.gr, healthPacks: s.hk, inv: s.inv, reloading: !!(s.f & F.reloading),
      flash: !!(s.f & F.flash), rampage: pred.wantRampage, rampageOk: rOk, rampageHint: hint, cover: !!me.cover, peek: !!me.peek, alive, respawnIn: alive ? 0 : Math.max(0, CONFIG.respawn.delay - (now - g.deadAt) / 1000), protectedNow: !!(s.f & F.protected),
      inVehicle: driving, speedMph: driving ? Math.abs(pred.veh.speed) * 2.23694 : 0, engine: veh ? !!(veh.f & VF.engine) : false, lights: veh ? !!(veh.f & VF.lights) : false, throttle: driving ? g.input.throttle : 0, canEnter, tooBig, nearWall,
      fps: this.fpsAcc > 0 ? Math.round(this.fpsN / this.fpsAcc) : 0, frameP95: perf.stats(120).frameMs.p95, draws: info.calls, tris: info.triangles, mem: mem ? Math.round(mem.usedJSHeapSize / 1048576) : 0, ping: Math.round(net.ping), net: net.status, chunks: g.city?.activeChunks ?? 0, pointerLocked: g.input.locked,
      scores: [...g.players.values()].filter((p) => p.s).map((p) => ({ id: p.id, name: p.info.name, color: p.info.color, kills: p.s!.lk, streak: p.s!.k, deaths: p.s!.d, height: p.s!.h, connected: !!(p.s!.f & F.connected), bot: !!(p.s!.f & F.bot), alive: !!(p.s!.f & F.alive) })),
    });
    if (this.fpsAcc > 0.5) { this.fpsAcc = 0; this.fpsN = 0; }
    hud.feed = hud.feed.filter((f) => now - f.at < 7000);
    g.input.setContext({ driving, use: driving ? 'EXIT<br>TAXI' : canEnter ? 'ENTER<br>TAXI' : hud.canPickup ? `PICK UP<br>${hud.canPickup.toUpperCase()}` : '', cover: nearWall, inCover: !!me.cover, rampage: rOk, rampageOn: pred.wantRampage, heal: s.hk > 0 && s.hp < s.mh, flash: hud.flash, engine: hud.engine, lights: hud.lights });
    return true;
  }
}
