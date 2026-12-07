/**
 * Client game loop: input -> prediction -> interpolation -> rendering -> HUD.
 * The server owns the truth. We predict only our own movement (same shared step functions as the server,
 * replayed on top of each snapshot) and interpolate everything else ~110 ms in the past.
 *
 * Game is also the GameCtx of the systems of Builds 1-8: it owns their registry and calls their hooks at the points
 * listed at the top of system.ts. Its own v1 pieces live next to this file (predict, players, vehicles, combat,
 * pickups, spots, chase, hudwrite); materials.ts and passes.ts exist for the systems.
 */
import { perf } from './perf';
import * as THREE from 'three';
import { CONFIG, WEAPON_ORDER, World, MapData, MatchInit, Snapshot, PSnap, GameEvent, InputCmd, ClientMsg, F, B, VEHICLE_KINDS, DT, clamp, killsToWin } from '@dr/shared';
import { net, serverHttpBase } from '../network/net';
import { settings, QUALITY, IS_TOUCH, onSettings } from '../config/settings';
import type { ControlId, ControlMode } from '../config/controls';
import { CityRenderer } from '../world/CityRenderer';
import type { VehicleView } from '../vehicles/view';
import { Effects } from './Effects';
import { Input } from './Input';
import { audio } from '../audio/Audio';
import { hud, slices, emit, publishSlices, clearSlices } from './store';
import { GameSystems, type ClientSystemId, type GameCtx, type MaterialKind, type Pose, type VehiclePose } from './system';
import type { Core } from './core';
import { MaterialHooks } from './materials';
import { Passes } from './passes';
import { Prediction } from './predict';
import { Players } from './players';
import { Vehicles } from './vehicles';
import { Pickups } from './pickups';
import { Combat } from './combat';
import { SpotPool } from './spots';
import { ChaseCamera } from './chase';
import { HudWriter } from './hudwrite';
import { drawMap, mapScale } from './mapimage';
import { disposeTree } from './dispose';

export class Game implements GameCtx, Core {
  world: World | null = null;
  mapCanvas: HTMLCanvasElement | null = null;
  readonly input: Input;
  running = false;
  camYaw = 0; camPitch = -0.1; shake = 0; deadAt = 0;
  victory: { id: number; t: number } | null = null;
  /** Why the graphics system could not start; '' when it did. With an error nothing here ever runs and the menu says why. */
  readonly gfxError: string;
  readonly renderer!: THREE.WebGLRenderer; readonly scene = new THREE.Scene(); readonly camera = new THREE.PerspectiveCamera(62, 1, 0.01, 2000);
  readonly systems = new GameSystems();
  readonly mats = new MaterialHooks(this.systems);
  readonly pred = new Prediction(); readonly players: Players = new Players(this); readonly vehicles: Vehicles = new Vehicles(this); readonly pickups: Pickups = new Pickups(this);
  city: CityRenderer | null = null; fx!: Effects;
  destroyed = new Set<number>(); you = -1; init: MatchInit | null = null;
  private combat = new Combat(this); private spots = new SpotPool(this); private chase = new ChaseCamera(this); private hudw = new HudWriter(this); private passes = new Passes();
  private hemi!: THREE.HemisphereLight; private moon!: THREE.DirectionalLight;
  private timeOffset = 0; private gotSnap = false; private snap: Snapshot | null = null; private rt = 0;
  private last = 0; private hudAt = 0; private showScores = false;
  private lookX = 0; private lookY = 0; private yaw0 = 0; private pitch0 = 0; private lookApplied = false; private lookTaken = false;

  constructor(canvas: HTMLCanvasElement) {
    const q = QUALITY[settings.quality];
    this.input = new Input(canvas); this.input.onAction = (a, v) => this.action(a, v); this.input.onPress = (id) => this.press(id); this.input.onRelease = (id) => { if (id === 'scores') { this.showScores = false; emit(); } };
    let err = '';
    try { this.renderer = new THREE.WebGLRenderer({ canvas, antialias: q.antialias, powerPreference: 'high-performance' }); } catch (e) { err = e instanceof Error ? e.message : String(e); }
    this.gfxError = hud.gfx = err; if (err) return; // no WebGL: a blank window would say nothing, the menu explains instead (ui/App.tsx)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.pixelRatio));
    this.scene.background = new THREE.Color(0x04060b); this.scene.fog = new THREE.FogExp2(0x05070c, 0.01);
    window.addEventListener('resize', () => this.resize()); this.resize();
    let quality = settings.quality;
    onSettings(() => {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, QUALITY[settings.quality].pixelRatio)); this.resize();
      if (settings.quality !== quality) { quality = settings.quality; if (this.running) this.systems.run('quality', this, quality); }
    });
    this.systems.onOff = (id) => { this.passes.set(id, null); this.mats.set(id, null); this.releaseHolds(); this.input.clearOffers(); };
    net.onStatus((st) => { if (st !== 'online' && this.running) this.pred.pause(); }); // nothing is built or sent until the server restarts the match (predict.ts, `paused`)
    net.on((m) => { if (m.t === 'snap') this.onSnapshot(m); else if (m.t === 'ev') this.onEvent(m.e); else if (m.t !== 'start' && this.running) this.systems.run('message', this, m); });
    audio.occluded = (x, y, z) => !!this.world && !this.world.lineOfSight(this.camera.position.x, this.camera.position.y, this.camera.position.z, x, Math.max(y, 0.05), z, this.destroyed);
    requestAnimationFrame((t) => this.frame(t));
  }
  private resize() { const w = window.innerWidth, h = window.innerHeight; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }

  /** Download the Boise map once (served gzip-compressed by the game server). */
  async loadWorld() {
    if (this.world) return;
    const res = await fetch(serverHttpBase() + '/maps/boise.json'); if (!res.ok) throw new Error('Map download failed: ' + res.status);
    this.world = new World((await res.json()) as MapData);
    this.mapCanvas = drawMap(this.world);
  }
  mapScale() { return mapScale(this.world!); }

  // ------------------------------------------------------------------ match lifecycle
  start(init: MatchInit) {
    if (!this.world || this.gfxError) return;
    this.teardown();
    const q = QUALITY[settings.quality]; this.init = init; this.you = init.you; this.running = true; this.victory = null; this.gotSnap = false; this.snap = null;
    this.destroyed = new Set(init.destroyed.map((d) => d[0]));
    this.city = new CityRenderer(this.scene, this.world, settings.quality, this.destroyed); this.city.watchMaterials((m) => this.mats.add(m, 'city'));
    for (const [id, seed] of init.destroyed) this.city.destroyBuilding(id, seed);
    this.fx = new Effects(this.scene, q.particles);
    this.hemi = new THREE.HemisphereLight(0x8196d0, 0x15171c, 0.62); this.moon = new THREE.DirectionalLight(0xa9bcff, 0.55); this.moon.position.copy(this.city.moonDir).multiplyScalar(100);
    this.scene.add(this.hemi, this.moon);
    this.spots.start(q.spotLights); this.vehicles.start();
    for (const lp of init.players) this.players.add(lp);
    this.pickups.start(init); this.pred.reset();
    Object.assign(hud, { screen: 'game', you: init.you, victory: null, feed: [], winHeight: init.winHeight, tallest: init.tallest, tallestName: init.tallestName, killsNeeded: killsToWin(init.tallest), banner: 'FIND THEM. GROW. FLATTEN DOWNTOWN.', bannerAt: performance.now(), touch: IS_TOUCH, loading: '' });
    this.input.enabled = true;
    this.systems.begin(this, init);
    emit();
  }
  private teardown() {
    this.systems.end(this); // `dispose`, while the scene the systems built into still exists
    this.passes.clear(); this.mats.clear(); clearSlices();
    this.running = false; this.input.enabled = false; this.input.clearOffers(); audio.stopAll();
    // every geometry, material and texture still in the scene goes with it (city, taxis, pickups, beams, effects, lights): a
    // PLAY AGAIN used to leave about a thousand geometries behind each time. Systems already released theirs in `dispose`.
    disposeTree(this.scene);
    this.city?.dispose(); this.city = null; this.vehicles.clear(); this.fx?.dispose();
    for (let i = this.scene.children.length - 1; i >= 0; i--) this.scene.remove(this.scene.children[i]);
    this.players.clear(); this.pickups.clear(); this.combat.clear(); this.spots.clear();
  }
  stop() { this.teardown(); if (document.pointerLockElement) document.exitPointerLock(); }

  // ------------------------------------------------------------------ network in
  private onSnapshot(s: Snapshot) {
    if (!this.running) return;
    const now = performance.now(); const o = s.time - now;
    this.timeOffset = !this.gotSnap || Math.abs(o - this.timeOffset) > 300 ? o : this.timeOffset + (o - this.timeOffset) * 0.08;
    this.gotSnap = true; this.snap = s;
    this.vehicles.snapshot(s); const mine = this.players.snapshot(s); this.combat.snapshot(s);
    if (mine) { // rewind to the server's authoritative state and replay the inputs it has not processed yet
      const p = this.pred; const oldX = p.me.x, oldZ = p.me.z, oldYaw = p.veh.yaw; const modeChanged = p.ack(mine, s.me?.ow ?? 0);
      if (!this.systems.first('reconcile', this, s, p.pending)) p.replay(mine, s, this.world!, this.destroyed);
      p.settle(oldX, oldZ, modeChanged, oldYaw); this.input.mode = this.mode(mine);
    }
    this.systems.run('snapshot', this, s);
  }
  private onEvent(e: GameEvent) {
    if (!this.running || !this.world) return;
    this.combat.apply(e);
    if (!this.systems.any('event', this, e)) this.combat.present(e);
  }

  // ------------------------------------------------------------------ local actions
  private mySnap() { return this.players.get(this.you)?.s ?? null; }
  /** A live row of the controls table went down (config/controls.ts). The build-0 rows are acted on here. */
  private press(id: ControlId) {
    if (id === 'scores') { this.showScores = true; emit(); return; }
    if (id === 'debug') { hud.debug = !hud.debug; emit(); return; }
    const s = this.mySnap(); const p = this.pred; if (!this.running || !s || this.victory) return;
    switch (id) {
      case 'use': if (this.systems.first('use', this)) break; if (s.vh >= 0) net.send({ t: 'act', a: 'exit' }); else if (hud.canEnter) net.send({ t: 'act', a: 'enter' }); else net.send({ t: 'act', a: 'pickup' }); break;
      case 'cover': p.wantCover = !p.me.cover; if (!p.wantCover) p.me.cover = null; break;
      case 'rampage': if (p.me.h >= CONFIG.rampage.minHeight) { p.wantRampage = !p.wantRampage; p.wantCover = false; audio.click(); } break;
      case 'reload': case 'flash': case 'heal': case 'engine': case 'lights': net.send({ t: 'act', a: id }); break;
    }
  }
  /** What the controls table reserves: pointer lock and weapon select. */
  private action(a: string, v?: number) {
    if (a === 'lock') { hud.pointerLocked = this.input.locked; emit(); return; }
    const s = this.mySnap(); if (!this.running || !s || this.victory) return;
    if (a === 'weapon') net.send({ t: 'act', a: 'weapon', v: v ?? 0 });
    else if (a === 'weaponNext' || a === 'weaponPrev') {
      const dir = a === 'weaponNext' ? 1 : -1; let i = s.w;
      for (let k = 0; k < 7; k++) { i = (i + dir + 7) % 7; if (WEAPON_ORDER[i] === 'grenade' ? s.gr > 0 : s.inv & (1 << i)) break; }
      if (i !== s.w) net.send({ t: 'act', a: 'weapon', v: i });
    }
  }
  showingScores() { return this.showScores; }
  /** Which rows of the controls table are live: on foot, at the wheel, piloting, or riding along. */
  private mode(s: PSnap | null): ControlMode {
    const v = this.pred.myVeh; if (v < 0) return 'foot'; if (s?.se) return 'ride';
    return VEHICLE_KINDS[this.vehicles.get(v)?.s?.k ?? 0] === 'heli' ? 'fly' : 'drive';
  }
  private applyLook() { this.lookApplied = true; if (!this.victory) { this.camYaw -= this.lookX; this.camPitch = clamp(this.camPitch - this.lookY, -1.25, 1.25); } }
  private releaseHolds() { for (const p of this.players.values()) p.held = false; for (const v of this.vehicles.values()) v.held = false; }

  // ------------------------------------------------------------------ frame
  private frame(now: number) {
    requestAnimationFrame((t) => this.frame(t));
    const cpu0 = performance.now(); const rawMs = this.last ? now - this.last : 0; this.last = now;
    // the real time since the last frame drives the fixed steps and the FPS readout; animation and effects get it capped at 0.1 s
    const realDt = rawMs > 0 ? rawMs / 1000 : 0.016; const dt = Math.min(0.1, realDt);
    this.hudw.count(realDt);
    if (!this.running || !this.world || !this.city) { return; }
    const w = this.world; const pred = this.pred; const s = this.mySnap(); const alive = !!s && !!(s.f & F.alive); const driving = pred.myVeh >= 0;
    const input = this.input; input.driving = driving; input.mode = this.mode(s); input.poll();
    // this frame's pointer motion turns the camera at once, unless a system took the mouse last frame: then it is asked again first (lookDelta)
    [this.lookX, this.lookY] = input.consumeLook(); this.yaw0 = this.camYaw; this.pitch0 = this.camPitch;
    const deferLook = this.lookTaken; this.lookTaken = this.lookApplied = false; if (!deferLook) this.applyLook();

    // ---- fixed-rate input + prediction: one command per 1/30 s of real time (predict.ts, `due`)
    for (let n = pred.due(realDt); n > 0; n--) {
      pred.mark(); if (!this.gotSnap || this.victory || pred.paused) continue;
      const inp: InputCmd = { seq: ++pred.seq, mx: input.mx, my: input.my, yaw: this.camYaw, pitch: this.camPitch, sneak: input.sneak, cover: pred.wantCover, rampage: pred.wantRampage, throttle: input.throttle, steer: input.steer, brake: input.brake };
      this.systems.run('input', this, inp);
      net.send({ t: 'in', s: inp.seq, mx: +inp.mx.toFixed(3), my: +inp.my.toFixed(3), yw: +inp.yaw.toFixed(4), pt: +inp.pitch.toFixed(4), b: (inp.sneak ? B.sneak : 0) | (inp.cover ? B.cover : 0) | (inp.rampage ? B.rampage : 0) | (inp.brake ? B.brake : 0) | (inp.sprint ? B.sprint : 0) | (inp.roll ? B.roll : 0), th: +inp.throttle.toFixed(3), st: +inp.steer.toFixed(3) });
      // snap the predicted input to what the server will actually see (it receives rounded values)
      inp.mx = +inp.mx.toFixed(3); inp.my = +inp.my.toFixed(3); inp.yaw = +inp.yaw.toFixed(4) % (Math.PI * 2); inp.pitch = +inp.pitch.toFixed(4); inp.throttle = +inp.throttle.toFixed(3); inp.steer = +inp.steer.toFixed(3);
      if (alive) {
        if (!this.systems.first('predict', this, inp)) pred.step(inp, w, this.destroyed);
        if (!driving) pred.dropWishes();
        pred.pending.push(inp); if (pred.pending.length > 60) pred.pending.shift();
      }
    }
    const blend = Math.exp(-dt * 12); pred.errX *= blend; pred.errZ *= blend;
    pred.view(pred.acc / DT); // where the figure, the taxi and the camera are drawn this frame
    if (alive && !this.victory) this.combat.tryFire(now);

    // ---- the world at render time: vehicles, players, projectiles, pickups, then the systems
    const rt = this.rt = now + this.timeOffset - CONFIG.interpDelayMs;
    this.vehicles.update(dt, rt, alive); this.players.update(dt, rt);
    this.combat.update(dt); this.pickups.update(dt, now);
    this.systems.run('update', this, dt);
    if (deferLook && !this.lookTaken) this.applyLook(); // nobody took the mouse this time: the camera gets the motion after all
    this.spots.assign();

    // ---- camera
    if (!this.systems.first('camera', this, dt)) this.chase.update(dt, alive);
    this.fx.update(dt);
    const q = QUALITY[settings.quality];
    const camH = this.victory ? this.players.get(this.victory.id)?.s?.h ?? 100 : pred.me.h;
    const viewRange = clamp(((driving ? 190 : 70) + camH * 55) * q.viewScale, 110, 6500);
    (this.scene.fog as THREE.FogExp2).density = 1.75 / viewRange;
    const far = Math.max(400, viewRange * 1.25); if (Math.abs(this.camera.far - far) > 1) { this.camera.far = far; }
    this.camera.near = driving ? 0.12 : clamp(camH * 0.035, 0.006, 25); this.camera.updateProjectionMatrix();
    // a little more ambient light for giants: from 300 m up, pitch-black streets would just look like a void
    const boost = clamp(Math.log2(Math.max(1, camH / 4)) * 0.09, 0, 0.6); this.hemi.intensity = 0.62 + boost; this.moon.intensity = 0.55 + boost;
    this.city.update(this.camera, far, viewRange, pred.me.x, pred.me.z, pred.me.h);
    const r = this.camera.matrixWorld.elements; audio.setListener(this.camera.position.x, this.camera.position.y, this.camera.position.z, r[0], r[2]);
    this.systems.run('lateUpdate', this, dt);

    if (!this.systems.first('render', this, this.renderer, this.scene, this.camera)) this.passes.render(this.renderer, this.scene, this.camera);
    perf.frame(rawMs, performance.now() - cpu0);
    if (now > this.hudAt) { this.hudAt = now + 80; if (this.hudw.write(now, s, alive, driving, this.renderer.info.render)) { this.systems.run('hud', this, slices); publishSlices(); emit(); } }
  }

  // ------------------------------------------------------------------ GameCtx: what a system may use (system.ts documents each member)
  get me() { return this.pred.me; }
  get quality() { return settings.quality; }
  renderTime() { return this.rt; }
  latest() { return this.snap; }
  playerPose(id: number, out: Pose) { return this.players.pose(id, out); }
  vehiclePose(id: number, out: VehiclePose) { return this.vehicles.pose(id, this.rt, out); }
  send(m: ClientMsg) { net.send(m); }
  character(id: number) { return this.players.get(id)?.char ?? null; }
  vehicleView(id: number) { return this.vehicles.view(id); }
  setVehicleView(id: number, view: VehicleView | null) { this.vehicles.setView(id, view); }
  holdPlayer(id: number, hold: boolean) { const p = this.players.get(id); if (p) p.held = hold; }
  holdVehicle(id: number, hold: boolean) { const v = this.vehicles.get(id); if (v) v.held = hold; }
  pressed(action: ControlId) { return this.input.pressed(action); }
  held(action: ControlId) { return this.input.held(action); }
  touchButton(action: ControlId, label: string | null, active = false) { this.input.offer(action, label, active); }
  lookDelta(out: { x: number; y: number }, take = false) {
    out.x = this.lookX; out.y = this.lookY; if (!take || this.lookTaken) return;
    this.lookTaken = true; if (this.lookApplied) { this.camYaw = this.yaw0; this.camPitch = this.pitch0; this.lookApplied = false; } // already turned the camera this frame: turn it back
  }
  decorate(buildingId: number, obj: THREE.Object3D) { if (!this.city) throw new Error('decorate: no match is running'); this.city.decorate(buildingId, obj); }
  onMaterial(system: ClientSystemId, fn: ((m: THREE.Material, kind: MaterialKind) => void) | null) { this.mats.set(system, fn); }
  setPass(system: ClientSystemId, material: THREE.ShaderMaterial | null) { this.passes.set(system, material); }

  /** read-only peek used by the automated browser test; systems add their own fields in their `debug` hook */
  debugState() {
    const s = this.mySnap(); const info = this.gfxError ? null : this.renderer.info.render;
    const out = { running: this.running, cam: this.camera.position.toArray(), you: this.you, x: this.me.x, z: this.me.z, h: this.me.h, vh: this.pred.myVeh, snap: s, players: [...this.players.values()].map((p) => ({ id: p.id, x: p.x, z: p.z, s: p.s })), destroyed: this.destroyed.size, draws: info?.calls ?? 0, tris: info?.triangles ?? 0, speed: this.pred.veh.speed };
    if (this.running) this.systems.run('debug', this, out);
    return out;
  }
  /** What the systems alone report in `debug`: the table of the debug overlay (ui/App.tsx). */
  debugRows() { const out: Record<string, unknown> = {}; if (this.running) this.systems.run('debug', this, out); return out; }
}
