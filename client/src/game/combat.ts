/**
 * Combat as the v1 client shows it: where my shots are aimed, the grenades and rockets in flight, and what a game
 * event does. An event has two halves. Its STATE (a building is gone, a pickup was taken, I respawned, somebody won)
 * is always applied. Its PRESENTATION (tracer, particles, sound, kill feed, banner) is skipped when a system says it
 * shows that event itself (the `event` hook).
 */
import * as THREE from 'three';
import { CONFIG, WEAPONS, WEAPON_ORDER, PLAYER_COLORS, Snapshot, GameEvent, F, VF, PICKUP_KINDS, playerRadius, sizeScale, rayCylinder } from '@dr/shared';
import { net } from '../network/net';
import { audio } from '../audio/Audio';
import { hud, emit, KillFeedItem } from './store';
import { type Core, aimDir } from './core';

const css = (c: number) => '#' + PLAYER_COLORS[c % PLAYER_COLORS.length].hex.toString(16).padStart(6, '0');
const fmtH = (h: number) => (h < 1 ? `${(h * 100).toFixed(1)} cm` : h < 100 ? `${h.toFixed(2)} m` : `${h.toFixed(0)} m`);
const v3 = new THREE.Vector3();
/** One geometry and one material per projectile kind, shared by every grenade / rocket in flight (each used to bring its own and never free it). */
let projLook: { geo: THREE.BufferGeometry; mat: THREE.Material }[] | null = null;
const projLooks = () => (projLook ??= [
  { geo: new THREE.SphereGeometry(0.09, 8, 6), mat: new THREE.MeshBasicMaterial({ color: 0x9bb04a }) },
  { geo: new THREE.CylinderGeometry(0.07, 0.07, 0.5, 8).rotateX(Math.PI / 2), mat: new THREE.MeshBasicMaterial({ color: 0xffb060 }) },
]);

export class Combat {
  private projs = new Map<number, { m: THREE.Mesh; tx: number; ty: number; tz: number; seen: number }>();
  private lastFire = 0; private snapSeq = 0;
  constructor(private g: Core) {}
  clear() { this.projs.clear(); }

  /** Grenades and rockets: one small mesh each, chasing the position of the latest snapshot. */
  snapshot(s: Snapshot) {
    const g = this.g; this.snapSeq++;
    for (const [id, kind, x, y, z] of s.pr) {
      let p = this.projs.get(id);
      if (!p) { const look = projLooks()[kind === 0 ? 0 : 1]; const m = new THREE.Mesh(look.geo, look.mat); m.position.set(x, y, z); g.scene.add(m); p = { m, tx: x, ty: y, tz: z, seen: 0 }; this.projs.set(id, p); }
      p.tx = x; p.ty = y; p.tz = z; p.seen = this.snapSeq;
    }
    for (const [id, p] of this.projs) if (p.seen !== this.snapSeq) { g.scene.remove(p.m); this.projs.delete(id); }
  }
  update(dt: number) { for (const p of this.projs.values()) { p.m.position.lerp(v3.set(p.tx, p.ty, p.tz), Math.min(1, dt * 18)); } }

  /** v1 fire: one `fire` message per shot the weapon allows, aimed where the crosshair lands. The server decides what it hits. */
  tryFire(now: number) {
    const g = this.g; const me = g.pred.me; const input = g.input;
    const s = g.players.get(g.you)?.s ?? null; if (!s || !(s.f & F.alive) || s.vh >= 0 || s.f & F.reloading) return;
    const def = WEAPONS[WEAPON_ORDER[s.w]]; const pressed = input.consumeFirePressed();
    if (!input.fire && !pressed) return; if (!def.auto && !pressed) return;
    if (now - this.lastFire < def.fireInterval * 1000) return;
    this.lastFire = now;
    // aim where the crosshair actually lands in the world, then shoot from the body toward that point
    const cam = g.camera.position; const d = aimDir(g, v3); const w = g.world!;
    let t = w.raycast(cam.x, cam.y, cam.z, d.x, d.y, d.z, 3000, g.destroyed).t;
    for (const p of g.players.values()) { if (p.id === g.you || !p.s || !(p.s.f & F.alive)) continue; const tp = rayCylinder(cam.x, cam.y, cam.z, d.x, d.y, d.z, p.x, p.z, playerRadius(p.s.h), 0, p.s.h); if (tp >= 0 && tp < t) t = tp; }
    const oy = me.h * CONFIG.player.muzzleHeight; const minT = Math.hypot(cam.x - me.x, cam.y - oy, cam.z - me.z) + playerRadius(me.h) * 2;
    if (t < minT) t = minT + me.h * 20;
    const tx = cam.x + d.x * t - me.x, ty = cam.y + d.y * t - oy, tz = cam.z + d.z * t - me.z; const l = Math.hypot(tx, ty, tz) || 1;
    net.send({ t: 'fire', d: [tx / l, ty / l, tz / l] });
  }

  /** The state an event carries. Always applied, before any system hears of the event. */
  apply(e: GameEvent) {
    const g = this.g; const pred = g.pred;
    switch (e.k) {
      case 'kill': if (e.v === g.you) { g.deadAt = performance.now(); pred.wantCover = pred.wantRampage = false; } break;
      case 'spawn': if (e.i === g.you) pred.respawn(e.x, e.z); { const p = g.players.get(e.i); if (p) p.buf.length = 0; } break;
      case 'destroy': g.destroyed.add(e.b); g.city?.destroyBuilding(e.b, e.seed); if (pred.me.cover?.b === e.b) { pred.me.cover = null; pred.wantCover = false; } break;
      case 'pk': { const pk = g.pickups.get(e.id); if (pk) { pk.avail = false; if (pk.obj) pk.obj.visible = false; } break; }
      case 'pkr': { const pk = g.pickups.get(e.id); if (pk) pk.avail = true; break; }
      case 'win': {
        const p = g.players.get(e.i); g.victory = { id: e.i, t: 0 }; if (document.pointerLockElement) document.exitPointerLock();
        hud.victory = { name: p?.info.name ?? '???', color: p?.info.color ?? 0, height: e.h, mult: e.mult, kills: e.kills, dur: e.dur, you: e.i === g.you }; emit(); break;
      }
    }
  }

  /** How v1 shows an event. */
  present(e: GameEvent) {
    const g = this.g; const me = g.pred.me; const world = g.world!;
    const name = (id: number) => g.players.get(id)?.info.name ?? '???'; const colorOf = (id: number) => g.players.get(id)?.info.color ?? 0;
    switch (e.k) {
      case 'shot': {
        const w = WEAPON_ORDER[e.w]; if (!w) break; // a negative code is not a weapon (a turret): whoever fires those shows them
        const p = g.players.get(e.i); const h = p?.s?.h ?? 0.15; const sc = sizeScale(h);
        const o = p ? p.char.muzzle(v3).clone() : new THREE.Vector3(e.o[0], e.o[1], e.o[2]); const end = new THREE.Vector3(e.e[0], e.e[1], e.e[2]);
        if (w !== 'rocket') { g.fx.tracer(o, end, Math.max(0.012, h * 0.02), 0xffe9a8); g.fx.spark(end, Math.max(0.3, sc * 0.5)); if (e.hit < 0) audio.impact(end.x, end.y, end.z, 30 * sc); }
        g.fx.muzzle(o, Math.max(0.25, h * 0.5)); p?.char.kick(WEAPONS[w].recoil);
        audio.shot(w, e.o[0], e.o[1], e.o[2], WEAPONS[w].loudness * Math.sqrt(sc));
        if (e.i === g.you) { g.camPitch += WEAPONS[w].recoil * 0.35; if (e.hit >= 0) { hud.hitAt = performance.now(); audio.hitmarker(); } }
        break;
      }
      case 'melee': { const p = g.players.get(e.i); if (p) { p.char.slash(); audio.blade(p.x, (p.s?.h ?? 0.2) * 0.6, p.z, CONFIG.sound.bladeRadius * sizeScale(p.s?.h ?? 0.2), e.hit >= 0); } if (e.i === g.you && e.hit >= 0) { hud.hitAt = performance.now(); audio.hitmarker(); } break; }
      case 'dmg': if (e.i === g.you) { hud.hurtAt = performance.now(); audio.hurt(); g.shake = Math.min(1, g.shake + 0.3); } break;
      case 'kill': {
        const v = g.players.get(e.v); const vh = v?.s?.h ?? 0.15;
        if (v) g.fx.confetti(v3.set(v.x, 0, v.z), Math.max(0.3, vh), PLAYER_COLORS[v.info.color % 8].hex);
        // `late`: the killer's grenade or rocket landed after that life ended. It counts for them, but nobody grew.
        const late = !!e.late;
        const item: KillFeedItem = { id: Math.random(), at: performance.now(), color: css(colorOf(e.by >= 0 ? e.by : e.v)), text: e.by >= 0 ? `${name(e.by)} eliminated ${name(e.v)}` : `${name(e.v)} eliminated themselves`,
          sub: e.by < 0 ? undefined : late ? 'FROM THE GRAVE · NO GROWTH' : `${name(e.by)} HAS GROWN TO ${fmtH(e.h).toUpperCase()}` };
        hud.feed = [...hud.feed.slice(-4), item];
        if (e.by >= 0 && !late) { const k = g.players.get(e.by); if (k) g.fx.growBurst(v3.set(k.x, 0, k.z), e.h, PLAYER_COLORS[k.info.color % 8].hex); }
        if (e.by === g.you && !late) { audio.grow(); hud.banner = `YOU GREW TO ${fmtH(e.h).toUpperCase()}  (${Math.pow(2, e.streak)}x)`; hud.bannerAt = performance.now(); }
        else if (e.by === g.you) { hud.banner = `KILL FROM THE GRAVE: ${name(e.v).toUpperCase()}`; hud.bannerAt = performance.now(); }
        if (e.v === g.you) { audio.death(); hud.banner = e.by >= 0 ? `ELIMINATED BY ${name(e.by)}` : 'OOPS.'; hud.bannerAt = performance.now(); }
        emit(); break;
      }
      case 'boom': g.fx.explosion(v3.set(e.x, e.y, e.z), e.r); audio.explosion(e.x, e.y, e.z, CONFIG.sound.explosionRadius * Math.max(1, e.r / 7)); if (Math.hypot(e.x - me.x, e.z - me.z) < e.r * 4) g.shake = 1; break;
      case 'destroy': {
        const b = world.buildings[e.b]; g.fx.collapse(world, b, e.seed);
        audio.destruction(b.cx, b.h * 0.3, b.cz, CONFIG.sound.destructionRadius, Math.sqrt(b.area) + b.h);
        if (Math.hypot(b.cx - me.x, b.cz - me.z) < 150) g.shake = Math.min(1, g.shake + 0.6);
        break;
      }
      case 'pk': { const pk = g.pickups.get(e.id); if (pk && e.by === g.you) { audio.pickup(); hud.banner = `PICKED UP ${PICKUP_KINDS[pk.kind].toUpperCase()}`; hud.bannerAt = performance.now(); } break; }
      case 'snd': {
        const p = g.players.get(e.i); if (!p) break; const y = (p.s?.h ?? 0.2) * 0.5;
        if (e.s === 'reload') audio.reload(p.x, y, p.z, CONFIG.sound.reloadRadius);
        else if (e.s === 'door') audio.door(p.x, 1, p.z);
        else if (e.s === 'engine') { const v = g.vehicles.get(p.s?.vh ?? -1); audio.ignition(p.x, 1, p.z, !(v?.s && v.s.f & VF.engine)); }
        else if (e.s === 'empty' && e.i === g.you) audio.empty(); else if (e.s === 'heal' && e.i === g.you) audio.heal(); else if (e.s === 'lights' && e.i === g.you) audio.click();
        break;
      }
      case 'eject': if (e.i === g.you) { hud.banner = 'TOO BIG FOR THE TAXI!'; hud.bannerAt = performance.now(); } break;
      case 'win': audio.victory(); break;
    }
  }
}
