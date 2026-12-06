/**
 * Client game loop: input -> prediction -> interpolation -> rendering -> HUD.
 * The server owns the truth. We predict only our own movement (same shared step functions as the server,
 * replayed on top of each snapshot) and interpolate everything else ~110 ms in the past.
 */
import { perf } from './perf';
import * as THREE from 'three';
import {
  CONFIG, WEAPONS, WEAPON_ORDER, PLAYER_COLORS, World, MapData, MatchInit, Snapshot, PSnap, VSnap, GameEvent, InputCmd, MoveState, VehState, F, VF, B, PICKUP_KINDS,
  stepPlayer, stepVehicle, DT, playerRadius, playerSpeed, sizeScale, rayCylinder, lerp, lerpAngle, clamp, audibleRadiusForSpeed, killsToWin, fwdX, fwdZ, LobbyPlayer,
} from '@dr/shared';
import { net, serverHttpBase } from '../network/net';
import { settings, QUALITY, IS_TOUCH, onSettings } from '../config/settings';
import { CityRenderer } from '../world/CityRenderer';
import { Character, makeWeaponModel } from '../player/Character';
import { Taxi } from '../vehicles/Taxi';
import { Effects, Beam } from './Effects';
import { Input } from './Input';
import { audio } from '../audio/Audio';
import { hud, emit, KillFeedItem } from './store';

interface Sample { t: number; x: number; z: number; yaw: number; pitch: number }
interface PV { id: number; info: LobbyPlayer; char: Character; buf: Sample[]; s: PSnap | null; beam: Beam; x: number; z: number; yaw: number; pitch: number; speed01: number; px: number; pz: number }
interface VV { id: number; taxi: Taxi; buf: Sample[]; s: VSnap | null; beam: Beam; x: number; z: number; yaw: number; steer: number }
interface PickupV { id: number; kind: number; x: number; z: number; avail: boolean; obj: THREE.Group | null }
const css = (c: number) => '#' + PLAYER_COLORS[c % PLAYER_COLORS.length].hex.toString(16).padStart(6, '0');
const fmtH = (h: number) => (h < 1 ? `${(h * 100).toFixed(1)} cm` : h < 100 ? `${h.toFixed(2)} m` : `${h.toFixed(0)} m`);
const v3 = new THREE.Vector3(), v3b = new THREE.Vector3(), v3c = new THREE.Vector3();

export class Game {
  world: World | null = null;
  mapCanvas: HTMLCanvasElement | null = null;
  input: Input;
  running = false;
  me: MoveState = { x: 0, z: 0, yaw: 0, h: CONFIG.growth.startHeight, cover: null, rampage: false, peek: 0, moving: 0 };
  camYaw = 0; camPitch = -0.1;
  private renderer: THREE.WebGLRenderer; private scene = new THREE.Scene(); private camera = new THREE.PerspectiveCamera(62, 1, 0.01, 2000);
  private city: CityRenderer | null = null; private fx!: Effects; private hemi!: THREE.HemisphereLight; private moon!: THREE.DirectionalLight;
  private spots: THREE.SpotLight[] = [];
  private players = new Map<number, PV>(); private vehicles = new Map<number, VV>(); private pickups = new Map<number, PickupV>(); private projs = new Map<number, { m: THREE.Mesh; tx: number; ty: number; tz: number; seen: number }>();
  private destroyed = new Set<number>();
  private you = -1; private init: MatchInit | null = null;
  private veh: VehState = { x: 0, z: 0, yaw: 0, speed: 0, engine: true }; private myVeh = -1;
  private pending: InputCmd[] = []; private seq = 0; private acc = 0; private errX = 0; private errZ = 0;
  private wantCover = false; private wantRampage = false; private lastFire = 0; private timeOffset = 0; private gotSnap = false; private snapSeq = 0;
  private last = 0; private hudAt = 0; private fpsAcc = 0; private fpsN = 0; private pickupAt = 0; private camDist = 1; private shake = 0;
  private victory: { id: number; t: number } | null = null; private deadAt = 0; private showScores = false;
  private pickupTex: THREE.Texture | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    const q = QUALITY[settings.quality];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: q.antialias, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.pixelRatio));
    this.scene.background = new THREE.Color(0x04060b); this.scene.fog = new THREE.FogExp2(0x05070c, 0.01);
    this.input = new Input(canvas); this.input.onAction = (a, v) => this.action(a, v);
    window.addEventListener('resize', () => this.resize()); this.resize();
    onSettings(() => { this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, QUALITY[settings.quality].pixelRatio)); this.resize(); });
    net.on((m) => { if (m.t === 'snap') this.onSnapshot(m); else if (m.t === 'ev') this.onEvent(m.e); });
    audio.occluded = (x, y, z) => !!this.world && !this.world.lineOfSight(this.camera.position.x, this.camera.position.y, this.camera.position.z, x, Math.max(y, 0.05), z, this.destroyed);
    requestAnimationFrame((t) => this.frame(t));
  }
  private resize() { const w = window.innerWidth, h = window.innerHeight; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }

  /** Download the Boise map once (served gzip-compressed by the game server). */
  async loadWorld() {
    if (this.world) return;
    const res = await fetch(serverHttpBase() + '/maps/boise.json'); if (!res.ok) throw new Error('Map download failed: ' + res.status);
    this.world = new World((await res.json()) as MapData);
    this.mapCanvas = this.drawMap();
  }
  private drawMap(): HTMLCanvasElement {
    const w = this.world!; const S = 1024; const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!; const k = S / (w.radius * 2.1);
    const X = (x: number) => S / 2 + x * k, Y = (z: number) => S / 2 + z * k;
    g.fillStyle = '#0b0e14'; g.fillRect(0, 0, S, S); g.lineCap = 'round';
    for (const a of w.map.areas) { g.fillStyle = a.t === 'water' ? '#0f2c44' : '#12261a'; g.beginPath(); for (let i = 0; i < a.p.length; i += 2) g.lineTo(X(a.p[i]), Y(a.p[i + 1])); g.fill(); }
    for (const r of w.map.waterways) { g.strokeStyle = '#0f2c44'; g.lineWidth = Math.max(1, r.w * k); g.beginPath(); for (let i = 0; i < r.p.length; i += 2) g.lineTo(X(r.p[i]), Y(r.p[i + 1])); g.stroke(); }
    for (const r of w.map.roads) { if (r.c === 'footway' || r.c === 'path' || r.c === 'steps' || r.c === 'cycleway') continue; g.strokeStyle = r.c === 'service' ? '#252a33' : '#3a4250'; g.lineWidth = Math.max(0.8, r.w * k); g.beginPath(); for (let i = 0; i < r.p.length; i += 2) g.lineTo(X(r.p[i]), Y(r.p[i + 1])); g.stroke(); }
    for (const b of w.buildings) { g.fillStyle = b.doorEdges ? '#6f6650' : '#4b5261'; g.beginPath(); for (let i = 0; i < b.pts.length; i += 2) g.lineTo(X(b.pts[i]), Y(b.pts[i + 1])); g.fill(); }
    g.strokeStyle = '#ff5a3c'; g.lineWidth = 2; g.beginPath(); g.arc(S / 2, S / 2, w.radius * k, 0, 7); g.stroke();
    return c;
  }
  mapScale() { return 1024 / (this.world!.radius * 2.1); }

  // ------------------------------------------------------------------ match lifecycle
  start(init: MatchInit) {
    if (!this.world) return;
    this.teardown();
    const q = QUALITY[settings.quality]; this.init = init; this.you = init.you; this.running = true; this.victory = null; this.gotSnap = false;
    this.destroyed = new Set(init.destroyed.map((d) => d[0]));
    this.city = new CityRenderer(this.scene, this.world, settings.quality, this.destroyed);
    for (const [id, seed] of init.destroyed) this.city.destroyBuilding(id, seed);
    this.fx = new Effects(this.scene, q.particles);
    this.hemi = new THREE.HemisphereLight(0x8196d0, 0x15171c, 0.62); this.moon = new THREE.DirectionalLight(0xa9bcff, 0.55); this.moon.position.copy(this.city.moonDir).multiplyScalar(100);
    this.scene.add(this.hemi, this.moon);
    this.spots = []; for (let i = 0; i < q.spotLights; i++) { const s = new THREE.SpotLight(0xfff0cc, 0, 30, 0.5, 0.55, 1.3); this.scene.add(s, s.target); this.spots.push(s); }
    for (const lp of init.players) this.addPlayer(lp);
    for (const [id, kind, x, z, avail] of init.pickups) this.pickups.set(id, { id, kind, x, z, avail: !!avail, obj: null });
    this.pending = []; this.seq = 0; this.acc = 0; this.wantCover = this.wantRampage = false; this.myVeh = -1; this.me.cover = null; this.me.h = CONFIG.growth.startHeight;
    Object.assign(hud, { screen: 'game', you: init.you, victory: null, feed: [], winHeight: init.winHeight, tallest: init.tallest, tallestName: init.tallestName, killsNeeded: killsToWin(init.tallest), banner: 'FIND THEM. GROW. FLATTEN DOWNTOWN.', bannerAt: performance.now(), touch: IS_TOUCH, loading: '' });
    this.input.enabled = true; emit();
  }
  private addPlayer(lp: LobbyPlayer) {
    const char = new Character(PLAYER_COLORS[lp.color % PLAYER_COLORS.length].hex); this.scene.add(char.group);
    const pv: PV = { id: lp.id, info: lp, char, buf: [], s: null, beam: new Beam(this.scene), x: 0, z: 0, yaw: 0, pitch: 0, speed01: 0, px: 0, pz: 0 };
    char.onStep = () => { const s = pv.s; if (!s || s.vh >= 0) return; const sneaking = pv.speed01 < 0.6; audio.footstep(pv.x, 0, pv.z, CONFIG.sound.footstepRadius * sizeScale(s.h) * (sneaking ? 0.35 : 1) * (s.h > 6 ? 6 : 1), s.h, !this.world!.buildingAt(pv.x, pv.z, this.destroyed)); if (s.h > 6) { this.fx.dust(pv.x, pv.z, s.h * 0.25); if (pv.id === this.you || Math.hypot(pv.x - this.me.x, pv.z - this.me.z) < s.h * 4) this.shake = Math.min(1, this.shake + 0.25); } };
    this.players.set(lp.id, pv);
  }
  private teardown() {
    this.running = false; this.input.enabled = false; audio.stopAll();
    this.city?.dispose(); this.city = null;
    for (let i = this.scene.children.length - 1; i >= 0; i--) this.scene.remove(this.scene.children[i]);
    for (const p of this.players.values()) p.char.dispose();
    this.players.clear(); this.vehicles.clear(); this.pickups.clear(); this.projs.clear(); this.spots = [];
  }
  stop() { this.teardown(); if (document.pointerLockElement) document.exitPointerLock(); }

  // ------------------------------------------------------------------ network in
  private onSnapshot(s: Snapshot) {
    if (!this.running) return;
    const now = performance.now(); const o = s.time - now;
    this.timeOffset = !this.gotSnap || Math.abs(o - this.timeOffset) > 300 ? o : this.timeOffset + (o - this.timeOffset) * 0.08;
    this.gotSnap = true; this.snapSeq++;
    for (const vs of s.v) {
      let v = this.vehicles.get(vs.i);
      if (!v) { v = { id: vs.i, taxi: new Taxi(), buf: [], s: null, beam: new Beam(this.scene, 0xfff3d0), x: vs.x, z: vs.z, yaw: vs.yw, steer: 0 }; this.scene.add(v.taxi.group); this.vehicles.set(vs.i, v); }
      v.s = vs; v.buf.push({ t: s.time, x: vs.x, z: vs.z, yaw: vs.yw, pitch: 0 }); if (v.buf.length > 12) v.buf.shift();
    }
    const present = new Set<number>();
    for (const ps of s.p) {
      present.add(ps.i); const p = this.players.get(ps.i); if (!p) continue;
      p.s = ps; p.buf.push({ t: s.time, x: ps.x, z: ps.z, yaw: ps.yw, pitch: ps.pt }); if (p.buf.length > 12) p.buf.shift();
      if (ps.i === this.you) this.reconcile(ps, s);
    }
    for (const p of this.players.values()) if (!present.has(p.id) && p.s) { p.s = { ...p.s, f: 0 }; } // left the match
    for (const [id, kind, x, y, z] of s.pr) {
      let p = this.projs.get(id);
      if (!p) { const m = new THREE.Mesh(kind === 0 ? new THREE.SphereGeometry(0.09, 8, 6) : new THREE.CylinderGeometry(0.07, 0.07, 0.5, 8).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: kind === 0 ? 0x9bb04a : 0xffb060 })); m.position.set(x, y, z); this.scene.add(m); p = { m, tx: x, ty: y, tz: z, seen: 0 }; this.projs.set(id, p); }
      p.tx = x; p.ty = y; p.tz = z; p.seen = this.snapSeq;
    }
    for (const [id, p] of this.projs) if (p.seen !== this.snapSeq) { this.scene.remove(p.m); this.projs.delete(id); }
  }

  /** Rewind to the server's authoritative state and replay the inputs it has not processed yet. */
  private reconcile(ps: PSnap, s: Snapshot) {
    const oldX = this.myVeh >= 0 ? this.veh.x : this.me.x, oldZ = this.myVeh >= 0 ? this.veh.z : this.me.z;
    const modeChanged = ps.vh !== this.myVeh; this.myVeh = ps.vh; this.me.h = ps.h;
    while (this.pending.length && this.pending[0].seq <= ps.sq) this.pending.shift();
    if (modeChanged) this.pending.length = 0;
    const w = this.world!;
    if (ps.vh >= 0) {
      const vs = s.v.find((v) => v.i === ps.vh)!; this.veh = { x: vs.x, z: vs.z, yaw: vs.yw, speed: vs.sp, engine: !!(vs.f & VF.engine) };
      for (const inp of this.pending) stepVehicle(this.veh, inp, DT, w, this.destroyed);
      this.me.x = this.veh.x; this.me.z = this.veh.z; this.me.cover = null;
    } else {
      this.me.x = ps.x; this.me.z = ps.z; this.me.cover = ps.cv ? { b: ps.cv[0], e: ps.cv[1], s: ps.cv[2] } : null; this.me.rampage = !!(ps.f & F.rampage);
      if (ps.f & F.alive) for (const inp of this.pending) stepPlayer(this.me, inp, DT, w, this.destroyed);
    }
    const nx = this.myVeh >= 0 ? this.veh.x : this.me.x, nz = this.myVeh >= 0 ? this.veh.z : this.me.z;
    const ex = oldX - nx + this.errX, ez = oldZ - nz + this.errZ; const lim = Math.max(1.5, this.me.h * 2) + (this.myVeh >= 0 ? 6 : 0);
    if (modeChanged || Math.hypot(ex, ez) > lim) { this.errX = this.errZ = 0; } else { this.errX = ex; this.errZ = ez; } // small errors are blended out, big ones snap
  }

  private onEvent(e: GameEvent) {
    if (!this.running || !this.world) return;
    const name = (id: number) => this.players.get(id)?.info.name ?? '???'; const colorOf = (id: number) => this.players.get(id)?.info.color ?? 0;
    switch (e.k) {
      case 'shot': {
        const p = this.players.get(e.i); const w = WEAPON_ORDER[e.w]; const h = p?.s?.h ?? 0.15; const sc = sizeScale(h);
        const o = p ? p.char.muzzle(v3).clone() : new THREE.Vector3(e.o[0], e.o[1], e.o[2]); const end = new THREE.Vector3(e.e[0], e.e[1], e.e[2]);
        if (w !== 'rocket') { this.fx.tracer(o, end, Math.max(0.012, h * 0.02), 0xffe9a8); this.fx.spark(end, Math.max(0.3, sc * 0.5)); if (e.hit < 0) audio.impact(end.x, end.y, end.z, 30 * sc); }
        this.fx.muzzle(o, Math.max(0.25, h * 0.5)); p?.char.kick(WEAPONS[w].recoil);
        audio.shot(w, e.o[0], e.o[1], e.o[2], WEAPONS[w].loudness * Math.sqrt(sc));
        if (e.i === this.you) { this.camPitch += WEAPONS[w].recoil * 0.35; if (e.hit >= 0) { hud.hitAt = performance.now(); audio.hitmarker(); } }
        break;
      }
      case 'melee': { const p = this.players.get(e.i); if (p) { p.char.slash(); audio.blade(p.x, (p.s?.h ?? 0.2) * 0.6, p.z, CONFIG.sound.bladeRadius * sizeScale(p.s?.h ?? 0.2), e.hit >= 0); } if (e.i === this.you && e.hit >= 0) { hud.hitAt = performance.now(); audio.hitmarker(); } break; }
      case 'dmg': if (e.i === this.you) { hud.hurtAt = performance.now(); audio.hurt(); this.shake = Math.min(1, this.shake + 0.3); } break;
      case 'kill': {
        const v = this.players.get(e.v); const vh = v?.s?.h ?? 0.15;
        if (v) this.fx.confetti(v3.set(v.x, 0, v.z), Math.max(0.3, vh), PLAYER_COLORS[v.info.color % 8].hex);
        const item: KillFeedItem = { id: Math.random(), at: performance.now(), color: css(colorOf(e.by >= 0 ? e.by : e.v)), text: e.by >= 0 ? `${name(e.by)} eliminated ${name(e.v)}` : `${name(e.v)} eliminated themselves`,
          sub: e.by >= 0 ? `${name(e.by)} HAS GROWN TO ${fmtH(e.h).toUpperCase()}` : undefined };
        hud.feed = [...hud.feed.slice(-4), item];
        if (e.by >= 0) { const k = this.players.get(e.by); if (k) this.fx.growBurst(v3.set(k.x, 0, k.z), e.h, PLAYER_COLORS[k.info.color % 8].hex); }
        if (e.by === this.you) { audio.grow(); hud.banner = `YOU GREW TO ${fmtH(e.h).toUpperCase()}  (${Math.pow(2, e.streak)}x)`; hud.bannerAt = performance.now(); }
        if (e.v === this.you) { audio.death(); this.deadAt = performance.now(); this.wantCover = this.wantRampage = false; hud.banner = e.by >= 0 ? `ELIMINATED BY ${name(e.by)}` : 'OOPS.'; hud.bannerAt = performance.now(); }
        emit(); break;
      }
      case 'spawn': if (e.i === this.you) { this.me.x = e.x; this.me.z = e.z; this.me.cover = null; this.errX = this.errZ = 0; this.pending.length = 0; } { const p = this.players.get(e.i); if (p) p.buf.length = 0; } break;
      case 'boom': this.fx.explosion(v3.set(e.x, e.y, e.z), e.r); audio.explosion(e.x, e.y, e.z, CONFIG.sound.explosionRadius * Math.max(1, e.r / 7)); if (Math.hypot(e.x - this.me.x, e.z - this.me.z) < e.r * 4) this.shake = 1; break;
      case 'destroy': {
        this.destroyed.add(e.b); const b = this.world.buildings[e.b]; this.city?.destroyBuilding(e.b, e.seed); this.fx.collapse(this.world, b, e.seed);
        audio.destruction(b.cx, b.h * 0.3, b.cz, CONFIG.sound.destructionRadius, Math.sqrt(b.area) + b.h);
        if (Math.hypot(b.cx - this.me.x, b.cz - this.me.z) < 150) this.shake = Math.min(1, this.shake + 0.6);
        if (this.me.cover?.b === e.b) { this.me.cover = null; this.wantCover = false; }
        break;
      }
      case 'pk': { const pk = this.pickups.get(e.id); if (pk) { pk.avail = false; if (pk.obj) pk.obj.visible = false; if (e.by === this.you) { audio.pickup(); hud.banner = `PICKED UP ${PICKUP_KINDS[pk.kind].toUpperCase()}`; hud.bannerAt = performance.now(); } } break; }
      case 'pkr': { const pk = this.pickups.get(e.id); if (pk) pk.avail = true; break; }
      case 'snd': {
        const p = this.players.get(e.i); if (!p) break; const y = (p.s?.h ?? 0.2) * 0.5;
        if (e.s === 'reload') audio.reload(p.x, y, p.z, CONFIG.sound.reloadRadius);
        else if (e.s === 'door') audio.door(p.x, 1, p.z);
        else if (e.s === 'engine') { const v = this.vehicles.get(p.s?.vh ?? -1); audio.ignition(p.x, 1, p.z, !(v?.s && v.s.f & VF.engine)); }
        else if (e.s === 'empty' && e.i === this.you) audio.empty(); else if (e.s === 'heal' && e.i === this.you) audio.heal(); else if (e.s === 'lights' && e.i === this.you) audio.click();
        break;
      }
      case 'eject': if (e.i === this.you) { hud.banner = 'TOO BIG FOR THE TAXI!'; hud.bannerAt = performance.now(); } break;
      case 'win': {
        const p = this.players.get(e.i); this.victory = { id: e.i, t: 0 }; audio.victory(); if (document.pointerLockElement) document.exitPointerLock();
        hud.victory = { name: p?.info.name ?? '???', color: p?.info.color ?? 0, height: e.h, mult: e.mult, kills: e.kills, dur: e.dur, you: e.i === this.you }; emit(); break;
      }
    }
  }

  // ------------------------------------------------------------------ local actions
  private mySnap() { return this.players.get(this.you)?.s ?? null; }
  private action(a: string, v?: number) {
    if (a === 'lock') { hud.pointerLocked = this.input.locked; emit(); return; }
    if (a === 'scoresOn' || a === 'scoresOff') { this.showScores = a === 'scoresOn'; emit(); return; }
    const s = this.mySnap(); if (!this.running || !s || this.victory) return;
    switch (a) {
      case 'use': if (s.vh >= 0) net.send({ t: 'act', a: 'exit' }); else if (hud.canEnter) net.send({ t: 'act', a: 'enter' }); else net.send({ t: 'act', a: 'pickup' }); break;
      case 'cover': this.wantCover = !this.me.cover; if (!this.wantCover) this.me.cover = null; break;
      case 'rampage': if (this.me.h >= CONFIG.rampage.minHeight) { this.wantRampage = !this.wantRampage; this.wantCover = false; audio.click(); } break;
      case 'weaponNext': case 'weaponPrev': {
        const dir = a === 'weaponNext' ? 1 : -1; let i = s.w;
        for (let k = 0; k < 7; k++) { i = (i + dir + 7) % 7; if (WEAPON_ORDER[i] === 'grenade' ? s.gr > 0 : s.inv & (1 << i)) break; }
        if (i !== s.w) net.send({ t: 'act', a: 'weapon', v: i }); break;
      }
      case 'weapon': net.send({ t: 'act', a: 'weapon', v: v ?? 0 }); break;
      case 'reload': case 'flash': case 'heal': case 'engine': case 'lights': net.send({ t: 'act', a }); break;
    }
  }
  showingScores() { return this.showScores; }

  private aimDir(out: THREE.Vector3) { const cp = Math.cos(this.camPitch); return out.set(-Math.sin(this.camYaw) * cp, Math.sin(this.camPitch), -Math.cos(this.camYaw) * cp); }

  private tryFire(now: number) {
    const s = this.mySnap(); if (!s || !(s.f & F.alive) || s.vh >= 0 || s.f & F.reloading) return;
    const def = WEAPONS[WEAPON_ORDER[s.w]]; const pressed = this.input.consumeFirePressed();
    if (!this.input.fire && !pressed) return; if (!def.auto && !pressed) return;
    if (now - this.lastFire < def.fireInterval * 1000) return;
    this.lastFire = now;
    // aim where the crosshair actually lands in the world, then shoot from the body toward that point
    const cam = this.camera.position; const d = this.aimDir(v3); const w = this.world!;
    let t = w.raycast(cam.x, cam.y, cam.z, d.x, d.y, d.z, 3000, this.destroyed).t;
    for (const p of this.players.values()) { if (p.id === this.you || !p.s || !(p.s.f & F.alive)) continue; const tp = rayCylinder(cam.x, cam.y, cam.z, d.x, d.y, d.z, p.x, p.z, playerRadius(p.s.h), 0, p.s.h); if (tp >= 0 && tp < t) t = tp; }
    const oy = this.me.h * CONFIG.player.muzzleHeight; const minT = Math.hypot(cam.x - this.me.x, cam.y - oy, cam.z - this.me.z) + playerRadius(this.me.h) * 2;
    if (t < minT) t = minT + this.me.h * 20;
    const tx = cam.x + d.x * t - this.me.x, ty = cam.y + d.y * t - oy, tz = cam.z + d.z * t - this.me.z; const l = Math.hypot(tx, ty, tz) || 1;
    net.send({ t: 'fire', d: [tx / l, ty / l, tz / l] });
  }

  // ------------------------------------------------------------------ frame
  private sample(buf: Sample[], t: number, out: Sample) {
    if (!buf.length) return false;
    let i = buf.length - 1; while (i > 0 && buf[i].t > t) i--;
    const a = buf[i], b = buf[Math.min(i + 1, buf.length - 1)]; const k = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
    out.x = lerp(a.x, b.x, k); out.z = lerp(a.z, b.z, k); out.yaw = lerpAngle(a.yaw, b.yaw, k); out.pitch = lerp(a.pitch, b.pitch, k); return true;
  }
  private tmpS: Sample = { t: 0, x: 0, z: 0, yaw: 0, pitch: 0 };

  private frame(now: number) {
    requestAnimationFrame((t) => this.frame(t));
    const cpu0 = performance.now(); const rawMs = this.last ? now - this.last : 0;
    const dt = Math.min(0.1, (now - this.last) / 1000 || 0.016); this.last = now;
    this.fpsAcc += dt; this.fpsN++;
    if (!this.running || !this.world || !this.city) { return; }
    const w = this.world; const s = this.mySnap(); const alive = !!s && !!(s.f & F.alive); const driving = this.myVeh >= 0;
    const input = this.input; input.driving = driving; input.poll();
    const [lx, ly] = input.consumeLook();
    if (!this.victory) { this.camYaw -= lx; this.camPitch = clamp(this.camPitch - ly, -1.25, 1.25); }

    // ---- fixed-rate input + prediction
    this.acc += dt; let guard = 0;
    while (this.acc >= DT && guard++ < 5) {
      this.acc -= DT; if (!this.gotSnap || this.victory) continue;
      const inp: InputCmd = { seq: ++this.seq, mx: input.mx, my: input.my, yaw: this.camYaw, pitch: this.camPitch, sneak: input.sneak, cover: this.wantCover, rampage: this.wantRampage, throttle: input.throttle, steer: input.steer, brake: input.brake };
      net.send({ t: 'in', s: inp.seq, mx: +inp.mx.toFixed(3), my: +inp.my.toFixed(3), yw: +inp.yaw.toFixed(4), pt: +inp.pitch.toFixed(4), b: (inp.sneak ? B.sneak : 0) | (inp.cover ? B.cover : 0) | (inp.rampage ? B.rampage : 0) | (inp.brake ? B.brake : 0), th: +inp.throttle.toFixed(3), st: +inp.steer.toFixed(3) });
      // snap the predicted input to what the server will actually see (it receives rounded values)
      inp.mx = +inp.mx.toFixed(3); inp.my = +inp.my.toFixed(3); inp.yaw = +inp.yaw.toFixed(4) % (Math.PI * 2); inp.pitch = +inp.pitch.toFixed(4); inp.throttle = +inp.throttle.toFixed(3); inp.steer = +inp.steer.toFixed(3);
      if (alive) {
        if (driving) { stepVehicle(this.veh, inp, DT, w, this.destroyed); this.me.x = this.veh.x; this.me.z = this.veh.z; }
        else { stepPlayer(this.me, inp, DT, w, this.destroyed); if (this.wantCover && !this.me.cover) this.wantCover = false; if (this.me.h < CONFIG.rampage.minHeight) this.wantRampage = false; }
        this.pending.push(inp); if (this.pending.length > 60) this.pending.shift();
      }
    }
    if (this.acc > DT * 5) this.acc = 0;
    const blend = Math.exp(-dt * 12); this.errX *= blend; this.errZ *= blend;
    if (alive && !this.victory) this.tryFire(now);

    // ---- vehicles
    const rt = now + this.timeOffset - CONFIG.interpDelayMs;
    for (const v of this.vehicles.values()) {
      const vs = v.s!; let speed = vs.sp;
      if (v.id === this.myVeh && alive) { v.x = this.veh.x + this.errX; v.z = this.veh.z + this.errZ; v.yaw = this.veh.yaw; speed = this.veh.speed; v.steer = lerp(v.steer, input.steer, Math.min(1, dt * 10)); }
      else if (this.sample(v.buf, rt, this.tmpS)) { v.x = this.tmpS.x; v.z = this.tmpS.z; v.yaw = this.tmpS.yaw; v.steer = 0; }
      v.taxi.group.position.set(v.x, 0, v.z); v.taxi.group.rotation.y = v.yaw;
      const engine = !!(vs.f & VF.engine), lights = !!(vs.f & VF.lights);
      v.taxi.update(dt, speed, v.steer, engine, lights);
      v.taxi.setDriver(vs.dr >= 0 ? this.players.get(vs.dr)?.char ?? null : null);
      const fx = fwdX(v.yaw), fz = fwdZ(v.yaw);
      v.beam.set(lights, v3.set(v.x + fx * 2.3, 0.72, v.z + fz * 2.3), v3b.set(v.x + fx * 30, 0.3, v.z + fz * 30), 34, 7.5, 2.2);
      const radius = Math.max(engine ? CONFIG.vehicle.idleAudibleRadius : 0, audibleRadiusForSpeed(speed));
      audio.engine(v.id, v.x, 0.8, v.z, speed, engine, radius, v.id === this.myVeh);
    }

    // ---- players
    for (const p of this.players.values()) {
      const ps = p.s; if (!ps) { p.char.group.visible = false; p.beam.set(false, v3, v3, 1, 1, 1); continue; }
      const isMe = p.id === this.you; const pAlive = !!(ps.f & F.alive);
      if (isMe && pAlive) { p.x = this.me.x + this.errX; p.z = this.me.z + this.errZ; p.yaw = this.camYaw; p.pitch = this.camPitch; }
      else if (this.sample(p.buf, rt, this.tmpS)) { p.x = this.tmpS.x; p.z = this.tmpS.z; p.yaw = this.tmpS.yaw; p.pitch = this.tmpS.pitch; }
      const moved = Math.hypot(p.x - p.px, p.z - p.pz) / Math.max(dt, 1e-3); p.px = p.x; p.pz = p.z;
      p.speed01 = lerp(p.speed01, ps.vh >= 0 ? 0 : clamp(moved / playerSpeed(ps.h), 0, 1.2), Math.min(1, dt * 10));
      if (ps.vh < 0) {
        if (p.char.group.parent !== this.scene) { this.scene.add(p.char.group); }
        p.char.group.position.set(p.x, 0, p.z);
        let yaw = p.yaw; const cv = isMe ? this.me.cover : ps.cv ? { b: ps.cv[0], e: ps.cv[1], s: ps.cv[2] } : null;
        if (cv && !this.destroyed.has(cv.b)) { const e = w.edge(w.buildings[cv.b], cv.e); if (!(ps.f & F.peek) && !(isMe && this.me.peek)) yaw = Math.atan2(-e.tx, -e.tz); } // back to the wall, looking along it
        p.char.group.rotation.y = yaw;
      }
      p.char.update(dt, { h: ps.h, speed01: p.speed01, pitch: ps.vh >= 0 ? 0 : p.pitch, cover: !!(ps.f & F.cover), peek: !!(ps.f & F.peek), alive: pAlive, protectedNow: !!(ps.f & F.protected), weapon: ps.w, hidden: false });
      const flash = pAlive && !!(ps.f & F.flash);
      if (flash) {
        const sc = sizeScale(ps.h); const o = p.char.muzzle(v3); const cp = Math.cos(p.pitch); const range = CONFIG.flashlight.range * sc;
        v3b.set(o.x - Math.sin(p.yaw) * cp * range, o.y + Math.sin(p.pitch) * range, o.z - Math.cos(p.yaw) * cp * range);
        p.beam.set(true, o, v3b, range * 0.55, range * 0.55 * Math.tan(CONFIG.flashlight.angle * 0.8), Math.max(0.25, ps.h * 0.5));
      } else p.beam.set(false, v3, v3, 1, 1, 1);
    }
    this.assignSpots();

    // ---- projectiles, pickups
    for (const p of this.projs.values()) { p.m.position.lerp(v3.set(p.tx, p.ty, p.tz), Math.min(1, dt * 18)); }
    if (now > this.pickupAt) { this.pickupAt = now + 200; this.updatePickups(); }
    for (const pk of this.pickups.values()) if (pk.obj?.visible) { pk.obj.rotation.y += dt * 1.6; pk.obj.position.y = 0.32 + Math.sin(now * 0.003 + pk.id) * 0.05; }

    // ---- camera
    this.updateCamera(dt, s, alive);
    this.fx.update(dt);
    const q = QUALITY[settings.quality];
    const camH = this.victory ? this.players.get(this.victory.id)?.s?.h ?? 100 : this.me.h;
    const viewRange = clamp(((driving ? 190 : 70) + camH * 55) * q.viewScale, 110, 6500);
    (this.scene.fog as THREE.FogExp2).density = 1.75 / viewRange;
    const far = Math.max(400, viewRange * 1.25); if (Math.abs(this.camera.far - far) > 1) { this.camera.far = far; }
    this.camera.near = driving ? 0.12 : clamp(camH * 0.035, 0.006, 25); this.camera.updateProjectionMatrix();
    // a little more ambient light for giants: from 300 m up, pitch-black streets would just look like a void
    const boost = clamp(Math.log2(Math.max(1, camH / 4)) * 0.09, 0, 0.6); this.hemi.intensity = 0.62 + boost; this.moon.intensity = 0.55 + boost;
    this.city.update(this.camera, far, viewRange, this.me.x, this.me.z, this.me.h);
    const r = this.camera.matrixWorld.elements; audio.setListener(this.camera.position.x, this.camera.position.y, this.camera.position.z, r[0], r[2]);

    this.renderer.render(this.scene, this.camera);
    perf.frame(rawMs, performance.now() - cpu0);
    if (now > this.hudAt) { this.hudAt = now + 80; this.updateHud(now, s, alive, driving); }
  }

  /** Real spot lights are expensive, so a fixed pool is handed to the most relevant flashlights / headlights each frame. */
  private assignSpots() {
    const src: { o: THREE.Vector3; t: THREE.Vector3; range: number; angle: number; pr: number; power: number }[] = [];
    const cam = this.camera.position;
    for (const p of this.players.values()) {
      const ps = p.s; if (!ps || !(ps.f & F.flash) || !(ps.f & F.alive)) continue;
      const sc = sizeScale(ps.h); const range = CONFIG.flashlight.range * sc; const o = p.char.muzzle(new THREE.Vector3()); const cp = Math.cos(p.pitch);
      src.push({ o, t: new THREE.Vector3(o.x - Math.sin(p.yaw) * cp * 10 * sc, o.y + Math.sin(p.pitch) * 10 * sc, o.z - Math.cos(p.yaw) * cp * 10 * sc), range, angle: CONFIG.flashlight.angle, pr: p.id === this.you ? -1 : o.distanceTo(cam), power: 1 });
    }
    for (const v of this.vehicles.values()) {
      if (!v.s || !(v.s.f & VF.lights)) continue; const fx = fwdX(v.yaw), fz = fwdZ(v.yaw);
      src.push({ o: new THREE.Vector3(v.x + fx * 2.2, 0.9, v.z + fz * 2.2), t: new THREE.Vector3(v.x + fx * 20, 0.2, v.z + fz * 20), range: 70, angle: 0.62, pr: v.id === this.myVeh ? -1 : Math.hypot(v.x - cam.x, v.z - cam.z), power: 1.6 });
    }
    src.sort((a, b) => a.pr - b.pr);
    this.spots.forEach((s, i) => {
      const c = src[i]; if (!c) { s.intensity = 0; return; }
      s.position.copy(c.o); s.target.position.copy(c.t); s.distance = c.range; s.angle = c.angle; s.intensity = c.power * 1.1 * c.range * c.range * 0.5;
    });
  }

  private updatePickups() {
    const R = Math.max(45, this.me.h * 30); let best = ''; let bd = 1e9; const reach = Math.max(CONFIG.player.pickupReachMin, this.me.h * CONFIG.player.pickupReachPerHeight);
    for (const pk of this.pickups.values()) {
      const d = Math.hypot(pk.x - this.me.x, pk.z - this.me.z); const vis = pk.avail && d < R;
      if (vis && !pk.obj) { pk.obj = this.makePickup(pk.kind); pk.obj.position.set(pk.x, 0.32, pk.z); this.scene.add(pk.obj); }
      if (pk.obj) pk.obj.visible = vis;
      if (pk.avail && d < reach && d < bd && pk.kind >= 2) { bd = d; best = PICKUP_KINDS[pk.kind]; }
    }
    hud.canPickup = this.myVeh >= 0 ? '' : best;
  }
  private makePickup(kind: number): THREE.Group {
    const g = new THREE.Group(); const k = PICKUP_KINDS[kind]; let color = 0x8fd0ff;
    if (k === 'ammo') { color = 0xffd060; const m = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.2, 0.2), new THREE.MeshLambertMaterial({ color: 0x6a5a22, emissive: 0x4a3a08 })); g.add(m); for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.12, 6), new THREE.MeshLambertMaterial({ color: 0xe0b040, emissive: 0x5a4008 })); b.position.set(-0.08 + i * 0.08, 0.16, 0); g.add(b); } }
    else if (k === 'health') { color = 0x60ff90; const white = new THREE.MeshLambertMaterial({ color: 0xf0f0f0, emissive: 0x303030 }), green = new THREE.MeshLambertMaterial({ color: 0x20c050, emissive: 0x0a5020 }); g.add(new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.26, 0.16), white)); const a = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.17), green), b = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.2, 0.17), green); g.add(a, b); }
    else { const w = makeWeaponModel(k as 'smg'); w.group.scale.setScalar(0.62 / Math.max(0.3, w.length)); w.group.position.z = 0.25; w.group.traverse((o) => { const m = o as THREE.Mesh; if (m.material) { m.material = (m.material as THREE.MeshLambertMaterial).clone(); (m.material as THREE.MeshLambertMaterial).emissive.setHex(0x223344); } }); g.add(w.group); }
    if (!this.pickupTex) { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d')!; const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); this.pickupTex = new THREE.CanvasTexture(c); }
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: this.pickupTex, color, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending })); glow.position.y = -0.3; g.add(glow);
    return g;
  }

  private updateCamera(dt: number, s: PSnap | null, alive: boolean) {
    const w = this.world!; const cam = this.camera;
    if (this.victory) { // slow cinematic orbit around the winner towering over downtown
      this.victory.t += dt; const p = this.players.get(this.victory.id); const h = p?.s?.h ?? 400; const a = this.victory.t * 0.12 + 0.6; const d = h * 2.1;
      cam.position.set((p?.x ?? 0) + Math.cos(a) * d, h * 0.75, (p?.z ?? 0) + Math.sin(a) * d); cam.lookAt(p?.x ?? 0, h * 0.5, p?.z ?? 0); return;
    }
    const me = this.players.get(this.you); const h = me ? Math.max(me.char.displayHeight, 0.05) : this.me.h;
    const x = this.me.x + this.errX, z = this.me.z + this.errZ; const dir = this.aimDir(v3c); const rx = Math.cos(this.camYaw), rz = -Math.sin(this.camYaw);
    let px: number, py: number, pz: number, want: number;
    if (this.myVeh >= 0 && alive) {
      // chase camera: free look, but drifts back behind the taxi when you stop looking around
      if (performance.now() - this.input.lastLookAt > 1200 || IS_TOUCH) { this.camYaw = lerpAngle(this.camYaw, this.veh.yaw, Math.min(1, dt * (IS_TOUCH ? 3.5 : 2))); if (!IS_TOUCH) this.camPitch = lerp(this.camPitch, -0.16, Math.min(1, dt * 2)); }
      px = x; py = 1.7; pz = z; want = 7.5 + Math.abs(this.veh.speed) * 0.06;
    } else {
      let side = 0.34; if (this.me.cover && this.me.peek) side = 0.55 * this.me.peek * (Math.sign(rx * w.edge(w.buildings[this.me.cover.b], this.me.cover.e).tx + rz * w.edge(w.buildings[this.me.cover.b], this.me.cover.e).tz) || 1);
      px = x + rx * h * side; py = h * 0.92; pz = z + rz * h * side; want = h * 2.5 + 0.05;
    }
    // keep the camera out of walls
    const hit = w.raycast(px, py, pz, -dir.x, -dir.y, -dir.z, want + h * 0.3, this.destroyed);
    const target = Math.max(h * 0.25, Math.min(want, hit.t - Math.max(0.02, h * 0.12)));
    this.camDist = target < this.camDist ? target : lerp(this.camDist, target, Math.min(1, dt * 6));
    cam.position.set(px - dir.x * this.camDist, Math.max(py - dir.y * this.camDist, Math.max(0.012, h * 0.06)), pz - dir.z * this.camDist);
    cam.lookAt(px + dir.x * 50 * Math.max(1, h), py + dir.y * 50 * Math.max(1, h), pz + dir.z * 50 * Math.max(1, h));
    if (this.shake > 0.001) { const k = this.shake * Math.max(0.01, h * 0.03); cam.position.x += (Math.random() - 0.5) * k; cam.position.y += (Math.random() - 0.5) * k; this.shake *= Math.exp(-dt * 6); }
    void s;
  }

  private updateHud(now: number, s: PSnap | null, alive: boolean, driving: boolean) {
    const w = this.world!; if (!s) return;
    const veh = this.vehicles.get(this.myVeh)?.s;
    let canEnter = false, tooBig = false;
    if (!driving && alive) for (const v of this.vehicles.values()) { if (!v.s || v.s.dr >= 0) continue; if (Math.hypot(v.x - this.me.x, v.z - this.me.z) < CONFIG.vehicle.enterReach + playerRadius(this.me.h)) { if (this.me.h <= CONFIG.vehicle.maxDriverHeight) canEnter = true; else tooBig = true; } }
    // rampage hint: what is in front of us and can we flatten it?
    let hint = ''; const rOk = this.me.h >= CONFIG.rampage.minHeight;
    if (rOk && !driving) { const d = this.aimDir(v3); const hl = Math.hypot(d.x, d.z) || 1; const hit = w.raycast(this.me.x, 0.5, this.me.z, d.x / hl, 0, d.z / hl, playerRadius(this.me.h) + this.me.h * 2 + 10, this.destroyed);
      if (hit.kind === 'building') { const b = w.buildings[hit.id]; hint = this.me.h > b.h ? `SMASHABLE: ${b.name ?? 'building'} (${b.h.toFixed(0)} m)` : `TOO TALL: ${b.name ?? 'building'} (${b.h.toFixed(0)} m)`; } }
    const nearWall = !driving && alive && !this.me.cover && !!w.nearestWall(this.me.x, this.me.z, Math.max(0.5, this.me.h * 1.6) + playerRadius(this.me.h), this.me.h, this.destroyed);
    const info = this.renderer.info.render; const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    Object.assign(hud, {
      hp: s.hp, maxHp: s.mh, height: s.h, kills: s.lk, streak: s.k, mult: Math.pow(2, s.k), weapon: s.w, mag: s.mg, reserve: s.rs, grenades: s.gr, healthPacks: s.hk, inv: s.inv, reloading: !!(s.f & F.reloading),
      flash: !!(s.f & F.flash), rampage: this.wantRampage, rampageOk: rOk, rampageHint: hint, cover: !!this.me.cover, peek: !!this.me.peek, alive, respawnIn: alive ? 0 : Math.max(0, CONFIG.respawn.delay - (now - this.deadAt) / 1000), protectedNow: !!(s.f & F.protected),
      inVehicle: driving, speedMph: driving ? Math.abs(this.veh.speed) * 2.23694 : 0, engine: veh ? !!(veh.f & VF.engine) : false, lights: veh ? !!(veh.f & VF.lights) : false, throttle: driving ? this.input.throttle : 0, canEnter, tooBig, nearWall,
      fps: this.fpsAcc > 0 ? Math.round(this.fpsN / this.fpsAcc) : 0, frameP95: perf.stats(120).frameMs.p95, draws: info.calls, tris: info.triangles, mem: mem ? Math.round(mem.usedJSHeapSize / 1048576) : 0, ping: Math.round(net.ping), net: net.status, chunks: this.city?.activeChunks ?? 0, pointerLocked: this.input.locked,
      scores: [...this.players.values()].filter((p) => p.s).map((p) => ({ id: p.id, name: p.info.name, color: p.info.color, kills: p.s!.lk, streak: p.s!.k, deaths: p.s!.d, height: p.s!.h, connected: !!(p.s!.f & F.connected), bot: !!(p.s!.f & F.bot), alive: !!(p.s!.f & F.alive) })),
    });
    if (this.fpsAcc > 0.5) { this.fpsAcc = 0; this.fpsN = 0; }
    hud.feed = hud.feed.filter((f) => now - f.at < 7000);
    this.input.setContext({ driving, use: driving ? 'EXIT<br>TAXI' : canEnter ? 'ENTER<br>TAXI' : hud.canPickup ? `PICK UP<br>${hud.canPickup.toUpperCase()}` : '', cover: nearWall, inCover: !!this.me.cover, rampage: rOk, rampageOn: this.wantRampage, heal: s.hk > 0 && s.hp < s.mh, flash: hud.flash, engine: hud.engine, lights: hud.lights });
    emit();
  }

  /** read-only peek used by the automated browser test */
  debugState() { const s = this.mySnap(); return { running: this.running, cam: this.camera.position.toArray(), you: this.you, x: this.me.x, z: this.me.z, h: this.me.h, vh: this.myVeh, snap: s, players: [...this.players.values()].map((p) => ({ id: p.id, x: p.x, z: p.z, s: p.s })), destroyed: this.destroyed.size, draws: this.renderer.info.render.calls, tris: this.renderer.info.render.triangles, speed: this.veh.speed }; }
}
