/**
 * All sound is synthesised with the Web Audio API (no audio files to license or download).
 * Tactical model: every sound has an audible radius in metres. Gain falls off with distance inside that radius,
 * the stereo pan comes from where the source is relative to the camera, and sources behind buildings are
 * muffled (low-pass + quieter) using the same ray test the game uses for bullets. Far sounds also lose their top
 * end to the air and arrive late (343 m/s): you see the muzzle flash across downtown before you hear it.
 * The context is created on the first user gesture, as mobile browsers require. Before that, and in a browser
 * with no Web Audio at all, every call is a silent no-op.
 *
 * Version 2. One-shots: play(name, {x, y, z, ...}) with the catalogue in catalogue.ts and the recipes in oneshots.ts;
 * the methods of version 1 (shot, footstep, engine, ...) are kept and now run on the same engine.
 * Continuous: vehicle(), heli(), addEmitter(), drunk(), heartbeat(), coughing(): call them every frame with numbers.
 * Mixing: at most MAX_VOICES one-shots at once (mix.ts decides who gets a voice), four buses (sfx, vehicles, ambience,
 * ui) into master -> compressor -> soft limiter, so the output can never clip. Engines and rotors pass a ceiling of
 * their own before the vehicles bus, so they cannot hold the shared compressor down on every other sound.
 *
 * No call here throws, whatever numbers it is given: the game calls into this from the middle of its frame, before it
 * draws, so an exception here would freeze the picture. Bad numbers (NaN, infinities, signs, ranges) are cleaned up at
 * this boundary, and a sound whose position or range makes no sense is simply not played.
 */
import { CONFIG } from '@dr/shared';
import { settings, onSettings } from '../config/settings';
import { SOUNDS, SOUND_NAMES, LOOPS, type SoundName, type Category } from './catalogue';
import { RECIPES } from './oneshots';
import { type Kit, type Rnd, mulberry, makeNoise, pitchFor, timeFor } from './synth';
import { type Rig, type Mix, type Ear, type VehicleSound, type HeliSound, makeRig, EngineVoice, HeliVoice, Hums, DrunkBed, TAXI, MOTO, type HumKind } from './loops';
import { type Voice, fin, unit, sizeOf, rangeOf, levelOf, travelTime, chooseSlot, score, streamKey, NEAR_M } from './mix';

export { SOUNDS, SOUND_NAMES, LOOPS, LOOP_NAMES, type SoundName, type LoopName, type SoundDef, type Category } from './catalogue';
export type { HumKind, VehicleSound, HeliSound } from './loops';
export type OcclusionFn = (x: number, y: number, z: number) => boolean;
export interface PlayOpts {
  x?: number; y?: number; z?: number; // where it is. Leave x out and a world sound plays at the listener (your own body, your own hands)
  radius?: number;    // audible range in metres; default from the catalogue (grown for big emitters where the catalogue says so). 0 or less = cannot be heard
  gain?: number;      // extra level, 1 = as designed
  scale?: number;     // emitter height / 1.7 m: lowers and slows the sound for giants, raises and shortens it for six-inch players
  occluded?: boolean; // behind a building? default: ask the game's line-of-sight test
  strength?: number;  // 0..1 impact energy / effort, default 0.6
  rate?: number;      // free parameter: heartbeat = beats per minute, destruction = building size
  variant?: number;
}
export const MAX_VOICES = 32;
const MAX_ENGINES = 6, MAX_HELIS = 2, SQUEAL_R = LOOPS.tyreSqueal.radius, RUMBLE_R = LOOPS.tyreRumble.radius, HELI_R = LOOPS.heliRotor.radius;
/** A sound that needs longer than this to arrive waits in a list and takes its voice when it gets here (about 20 m). */
const HOLD = 0.06, MAX_PENDING = 96;
/** Voice levels of the continuous sounds: a taxi flat out 6 m away peaks near 0.4 and a helicopter overhead near 0.5, against 0.5 for a pistol shot at 1 m. */
const ENGINE_LEVEL = 0.225, HELI_LEVEL = 0.36;
const BUS: Record<Category, number> = { sfx: 0, vehicles: 1, ambience: 2, ui: 3 };
const INDEX = Object.fromEntries(SOUND_NAMES.map((n, i) => [n, i])) as Record<SoundName, number>;
const SHOT: Record<string, SoundName> = { pistol: 'shotPistol', smg: 'shotSmg', rifle: 'shotRifle', sniper: 'shotSniper', rocket: 'shotRocket' };
const vol = (n: SoundName) => SOUNDS[n].gain ?? 1;
/** speed (m/s) at the redline in each gear of the gearbox that version 1 callers get for free */
const GEARS = [11, 20, 31, 43, 56];
interface Slot extends Voice { id: number; alias: number; g: GainNode | null; srcs: AudioScheduledSourceNode[] }
/** A sound on its way to the listener. */
interface Pending { id: number; name: SoundName; x: number; y: number; z: number; radius: number; vol: number; occl: number; scale: number; strength: number; rate: number; variant: number; due: number; pri: number; level: number }
const soft = (knee: number, top: number, range: number) => { const c = new Float32Array(4097), w = top - knee; for (let i = 0; i < 4097; i++) { const x = (i / 2048 - 1) * range, a = Math.abs(x); c[i] = a <= knee ? x : Math.sign(x) * (knee + w * Math.tanh((a - knee) / w)); } return c; };
/**
 * Last stage before the speakers. Straight line up to 0.7, then bends over and never passes 0.98, whatever comes in.
 * Sampled over an input range of +-4 (the node in front scales by 1/4) so a pile-up 12 dB over full scale still lands on the curve.
 */
const LIMIT = soft(0.7, 0.98, 4);
/**
 * The same shape for the continuous vehicle voices alone: straight to 0.25, never past 0.48. One car stays on the straight
 * part; a rotor's blade thump has its tips rounded; six cars and two helicopters together still come out near 0.5, which
 * the master compressor answers with under 3 dB. Before this a single helicopter held it 10 dB down on everything else.
 */
const VEHICLE_LIMIT = soft(0.25, 0.48, 4);

export class GameAudio {
  ctx: BaseAudioContext | null = null;
  occluded: OcclusionFn = () => false;
  /** Sound takes time to arrive (distance / 343 m/s, at most 3 s). Turn off for instant audio. */
  propagation = true;
  private offline = false; private rnd: Rnd = Math.random; private vol: number[] | null = null;
  private master!: GainNode; private loops!: GainNode; private comp: DynamicsCompressorNode | null = null; private world!: BiquadFilterNode; private buses: GainNode[] = []; private noise!: AudioBuffer; private rig!: Rig;
  // Numbers that are worked out every frame live in fields and records, not in arguments (loops.ts says why).
  private ear: Ear = { x: 0, y: 0, z: 0, rx: 1, rz: 0, t: 0 };            // listener; t = the audio clock as read in setListener()
  private px = 0; private py = 0; private pz = 0; private pr = 1;          // spatial() input: source position and radius
  private sg = 0; private sp = 0; private sd = 0; private sf = 0;          // spatial() output: gain, pan, distance, how far toward the edge of the radius
  private mix: Mix = { t: 0, gain: 0, pan: 0, cut: 0 };
  private v1: VehicleSound = { kind: 'car', x: 0, y: 0, z: 0, rpm: 0, load: 0, throttle: 0, slip: 0, rumble: 0, speed: 0, on: true, radius: 1, own: false }; // what engine() fills in for the version 1 call
  private slots: Slot[] = []; private gen = 0; private pend: Pending[] = []; private pendN = 0;
  // A "frame" is one setListener() call (or 50 ms of audio when nobody calls it, as in the menus). Budgets below are per frame.
  private frame = 0; private listens = 0; private frameT = -1; private listenT = -9; private dt = 0; private allow = 4; private made = 0; private nameAt = new Int32Array(SOUND_NAMES.length); private nameN = new Uint8Array(SOUND_NAMES.length);
  private kit: Kit = { ctx: null as unknown as BaseAudioContext, out: null as unknown as AudioNode, noise: null as unknown as AudioBuffer, rnd: Math.random, t: 0, s: 1, p: 1, d: 1, f: 0.6, rate: 0, v: 0, end: 0, srcs: [] };
  private eng: EngineVoice[] = []; private helis: HeliVoice[] = []; private hums = new Hums(); private bed: DrunkBed | null = null;
  private dying: { at: number; v: { dispose(): void } }[] = []; // voices fading out: unplugged once they are silent
  private sweepAt = 0; private drunkAmt = 0; private bedAmt = -1; private muffleAmt = 0; private worldCut = 20000; private beatAt = 0; private coughAt = new Map<number, number>();

  /** Call from a click / touch handler. Safe to call repeatedly. */
  unlock() {
    if (this.ctx) { const c = this.ctx as AudioContext; if (c.state === 'suspended' && c.resume) void c.resume(); return; }
    if (typeof window === 'undefined') return;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext; if (!AC) return;
    let ctx: AudioContext; try { ctx = new AC(); } catch { return; }
    this.attach(ctx); onSettings(() => this.applyVolumes()); void ctx.resume();
  }
  /**
   * Build the mixer on a context. unlock() does this for the game; tools pass an OfflineAudioContext (offline: true) to
   * render the very same code to a buffer, with every volume at 1, no wind bed and a fixed random seed.
   * tap: the context has four output channels and the tool wants what goes INTO the compressor on channels 3 and 4,
   * next to the finished mix on 1 and 2. Levels can only be judged there: after the limiter nothing ever passes 0.98.
   */
  attach(ctx: BaseAudioContext, o: { offline?: boolean; seed?: number; wind?: boolean; tap?: boolean } = {}) {
    this.ctx = ctx; this.offline = !!o.offline; this.rnd = o.seed ? mulberry(o.seed) : Math.random; this.vol = o.offline ? [1, 1, 1, 1, 1] : null;
    const comp = (this.comp = ctx.createDynamicsCompressor()), pre = ctx.createGain(), lim = ctx.createWaveShaper(); pre.gain.value = 0.25; lim.curve = LIMIT;
    this.master = ctx.createGain(); this.master.connect(comp); comp.connect(pre); pre.connect(lim);
    if (o.tap) {
      const out = ctx.createChannelMerger(4), stereo = (n: AudioNode, to: number) => { const g = ctx.createGain(), s = ctx.createChannelSplitter(2); g.channelCount = 2; g.channelCountMode = 'explicit'; n.connect(g); g.connect(s); s.connect(out, 0, to); s.connect(out, 1, to + 1); };
      stereo(lim, 0); stereo(this.master, 2); ctx.destination.channelInterpretation = 'discrete'; out.connect(ctx.destination);
    } else lim.connect(ctx.destination);
    // everything in the world passes one low-pass that is normally wide open: drunk() and muffle() close it. Web Audio reads a low-pass Q in
    // decibels: -6 is no resonance at all. With the 0.5 this had, a flat-topped wave from the vehicle ceiling overshot it by 15%
    this.world = ctx.createBiquadFilter(); this.world.type = 'lowpass'; this.world.frequency.value = 20000; this.world.Q.value = -6; this.world.connect(this.master);
    this.buses = [0, 1, 2, 3].map((i) => { const g = ctx.createGain(); g.connect(i === 3 ? this.master : this.world); return g; });
    // engines and rotors (not the crash or the horn, which are one-shots on the same bus) go through their own ceiling first
    const vlim = ctx.createWaveShaper(); this.loops = ctx.createGain(); this.loops.gain.value = 0.25; vlim.curve = VEHICLE_LIMIT; this.loops.connect(vlim); vlim.connect(this.buses[1]);
    this.noise = makeNoise(ctx, this.rnd); this.rig = makeRig(ctx, this.noise, this.rnd);
    this.slots = []; for (let i = 0; i < MAX_VOICES; i++) this.slots.push({ id: 0, alias: 0, pri: 0, level: 0, start: 0, end: 0, far: false, key: 0, frame: -1, g: null, srcs: [] });
    this.pend = []; for (let i = 0; i < MAX_PENDING; i++) this.pend.push({ id: 0, name: 'uiClick', x: 0, y: 0, z: 0, radius: 0, vol: 0, occl: 0, scale: 1, strength: 0, rate: 0, variant: 0, due: 0, pri: 0, level: 0 });
    this.pendN = 0; this.frame = this.listens = 0; this.frameT = -1; this.listenT = -9; this.nameAt.fill(-1); this.dying.length = 0;
    this.eng = []; this.helis = []; this.bed = null; this.bedAmt = -1; this.applyVolumes(); // emitters registered before the first click stay registered
    // night ambience: a very quiet wind bed
    if (o.wind !== false) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 260; const g = ctx.createGain(); g.gain.value = 0.05; this.rig.noise.connect(f); f.connect(g); g.connect(this.buses[2]); }
  }
  private applyVolumes() {
    if (!this.ctx) return; const v = this.vol; this.master.gain.value = v ? v[0] : unit(settings.master, 0.8); // a settings record damaged in storage must not throw here
    this.buses[0].gain.value = v ? v[1] : unit(settings.sfx, 1); this.buses[1].gain.value = v ? v[2] : unit(settings.engine, 0.9); this.buses[2].gain.value = v ? v[3] : unit(settings.ambience, 0.5);
    this.buses[3].gain.value = v ? v[4] : unit(settings.sfx, 1); // interface cues follow the effects slider until the settings screen grows one of its own
  }
  private live() { return this.offline || this.ctx!.state === 'running'; }
  /** A new frame for the budgets: `allow` plays of one sound, three times that of everything under rank 7. A long frame gets more, because more happened in it. */
  private tick(t: number) { const dt = this.frameT < 0 ? 0 : t - this.frameT; this.frame++; this.frameT = t; this.dt = dt; this.allow = Math.min(12, 4 + Math.floor(dt * 60)); this.made = 0; }
  /**
   * Camera position and its right vector. Call once per frame: the audio clock is read here, once, for every continuous
   * voice updated this frame, and the continuous voices do their housekeeping here. Sounds still on their way to the
   * listener are let in from here too.
   */
  setListener(x: number, y: number, z: number, rightX: number, rightZ: number) {
    const e = this.ear, p = x + y + z, r = rightX + rightZ; if (p - p === 0) { e.x = x; e.y = y; e.z = z; } if (r - r === 0) { e.rx = rightX; e.rz = rightZ; } // a camera gone bad for a frame keeps the last good ear
    const ctx = this.ctx; if (!ctx || !this.live()) return; const t = (e.t = ctx.currentTime);
    // tick(), written out: a fractional number handed to a call that is not inlined costs the collector 12 bytes a frame (loops.ts)
    this.dt = this.frameT < 0 ? 0 : t - this.frameT; this.frame++; this.listens++; this.frameT = this.listenT = t; this.allow = Math.min(12, 4 + Math.floor(this.dt * 60)); this.made = 0;
    this.hums.update(this.rig, this.buses[2], e, this.occluded);
    if (this.pendN) this.arrive();
    if (this.dying.length) this.reap();
    if (t < this.sweepAt) return; this.sweepAt = t + 0.2;
    // Vehicles that stopped being updated (despawned, out of the snapshot) fade, and free their nodes 2 s after that. "Stopped" is
    // counted in frames as well as seconds: a slow machine that draws two frames a second must not lose its engine between them.
    // The 2 s run from the fade, not from the last update: after one very long frame a voice would otherwise be unplugged while still sounding
    for (let i = this.eng.length - 1; i >= 0; i--) { const v = this.eng[i]; if (this.listens - v.seen < 3 || t - v.at <= 0.3) continue; if (!v.quiet) { v.quiet = v.wt = t; v.mute(); } else if (t - v.quiet > 2) { v.dispose(); this.eng.splice(i, 1); } }
    for (let i = this.helis.length - 1; i >= 0; i--) { const v = this.helis[i]; if (this.listens - v.seen < 3 || t - v.at <= 0.3) continue; if (!v.quiet) { v.quiet = v.wt = t; v.mute(); } else if (t - v.quiet > 2) { v.dispose(); this.helis.splice(i, 1); } }
  }
  /** Fade a continuous voice out over 20 ms and unplug it once it is silent: cutting an engine off mid-wave is a click. */
  private retire(v: { fade(t: number): void; dispose(): void }) {
    const t = this.ctx!.currentTime; v.fade(t); this.dying.push({ at: t + 0.06, v });
    if (!this.offline && typeof setTimeout === 'function') setTimeout(() => this.reap(), 90); // the match may be over and setListener() may never come again
  }
  private reap() { const t = this.ctx ? this.ctx.currentTime : Infinity; for (let i = this.dying.length - 1; i >= 0; i--) if (t >= this.dying[i].at) { this.dying[i].v.dispose(); this.dying.splice(i, 1); } }

  /** Distance and direction model shared by one-shots and loops. In: px, py, pz, pr. Out: sg, sp, sd, sf. A position or radius that is not a number comes out as "cannot be heard". */
  private spatial(falloff = 2) {
    const e = this.ear, dx = this.px - e.x, dy = this.py - e.y, dz = this.pz - e.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz), k = 1 - d / this.pr, hd = Math.sqrt(dx * dx + dz * dz);
    if (!(k > 0)) { this.sg = this.sp = 0; this.sd = 1e9; this.sf = 1; return; }
    this.sd = d; this.sf = 1 - k; this.sg = falloff === 2 ? k * k : Math.pow(k, falloff);
    this.sp = hd > 0.05 ? Math.max(-1, Math.min(1, ((dx * e.rx + dz * e.rz) / hd) * Math.min(1, hd / 0.5))) : 0;
  }

  // ---- voice pool
  private cut(s: Slot, now: number, fade: number) {
    if (s.g) { s.g.gain.cancelScheduledValues(now); s.g.gain.setTargetAtTime(0, now, fade / 3); } const at = now + fade + 0.004;
    for (const n of s.srcs) { try { n.stop(at); } catch { /* already ended */ } } s.end = at;
  }
  /**
   * Start one sound. Every one-shot goes through here, so this is where numbers from outside are cleaned up.
   * A world sound (catalogue radius above 0) needs a real position and a range above 0, or it is not played: range is a
   * rule of this game and a weapon that reports loudness 0 must not be heard across the map.
   * arrived: the handle of a sound that has finished travelling (see defer()).
   */
  private fire(name: SoundName, x: number, y: number, z: number, radius: number, level: number, occl: number, scale: number, strength: number, rate: number, variant: number, wait = 0, arrived = 0): number {
    const ctx = this.ctx, def = SOUNDS[name]; if (!ctx || !def || !this.live()) return 0;
    const now = ctx.currentTime, positional = def.radius > 0, ni = INDEX[name]; let gain = levelOf(level), pan = 0, cutoff = 0, delay = wait > 0 ? Math.min(wait, 4) : 0, far = false, key = 0; if (!(gain > 0)) return 0;
    scale = sizeOf(scale); strength = unit(strength, 0.6); rate = fin(rate); variant = fin(variant);
    if (now - this.frameT > 0.05) this.tick(now);
    if (positional) {
      this.px = x; this.py = y; this.pz = z; this.pr = rangeOf(radius); this.spatial(def.falloff); if (this.sg <= 0.0005) return 0;
      if (!arrived && this.propagation) { const tr = travelTime(this.sd); if (tr > HOLD && now - this.listenT < 1) return this.defer(name, x, y, z, radius, gain, occl, scale, strength, rate, variant, now + delay + tr, def.priority, gain * this.sg); delay += tr; }
      const occ = occl < 0 ? this.sd > 2 && this.occluded(x, y, z) : occl > 0;
      gain *= this.sg * (occ ? 0.45 : 1); pan = this.sp; far = this.sd > NEAR_M; key = streamKey(ni, x, z);
      cutoff = Math.min((occ ? 900 : 16000) * (1 - this.sf * 0.75) + 300, 300 + 22000 / (1 + this.sd / 90)); // edge of the radius, a wall, and plain distance each take the top off
    }
    // Per-frame budget. Every play builds a node graph on the main thread; five hundred explosions in one frame must cost what a handful does.
    if (this.nameAt[ni] !== this.frame) { this.nameAt[ni] = this.frame; this.nameN[ni] = 0; }
    if (this.nameN[ni] >= this.allow || this.made >= (def.priority >= 7 ? MAX_VOICES : this.allow * 3)) return 0;
    const si = chooseSlot(this.slots, def.priority, gain, far, key, now, this.frame); if (si < 0) return 0;
    const slot = this.slots[si]; if (slot.end > now) this.cut(slot, now, 0.012); slot.srcs.length = 0; this.nameN[ni]++; this.made++;
    const g = ctx.createGain(), bus = this.buses[BUS[def.category]]; g.gain.value = gain; let out: AudioNode = g;
    if (positional) { const lp = ctx.createBiquadFilter(), p = ctx.createStereoPanner(); lp.type = 'lowpass'; lp.frequency.value = cutoff; p.pan.value = pan; lp.connect(g); g.connect(p); p.connect(bus); out = lp; } else g.connect(bus);
    const k = this.kit; k.ctx = ctx; k.out = out; k.noise = this.noise; k.rnd = this.rnd; k.t = now + delay; k.s = scale; k.p = pitchFor(scale); k.d = def.fixed ? 1 : timeFor(scale); k.f = strength; k.rate = rate; k.v = variant; k.end = k.t; k.srcs = slot.srcs;
    RECIPES[name](k);
    this.gen = (this.gen + 1) & 0x3ffffff || 1;
    slot.g = g; slot.pri = def.priority; slot.level = gain; slot.start = now; slot.end = k.end + 0.03; slot.far = far; slot.key = key; slot.frame = this.frame; slot.alias = arrived; slot.id = (this.gen << 5) | si;
    return slot.id;
  }
  /**
   * A sound that is still travelling holds no voice: it waits here and asks for one when it arrives. Before this, three
   * submachine guns 250 m away filled all 32 voices with shots nobody had heard yet and footsteps next to the listener
   * were refused. When the list is full the entry worth least goes, which may be the new one.
   */
  private defer(name: SoundName, x: number, y: number, z: number, radius: number, level: number, occl: number, scale: number, strength: number, rate: number, variant: number, due: number, pri: number, heard: number): number {
    let p: Pending;
    if (this.pendN < MAX_PENDING) p = this.pend[this.pendN++];
    else { let w = -1, ws = score(pri, heard); for (let i = 0; i < MAX_PENDING; i++) { const s = score(this.pend[i].pri, this.pend[i].level); if (s < ws) { ws = s; w = i; } } if (w < 0) return 0; p = this.pend[w]; }
    this.gen = (this.gen + 1) & 0x3ffffff || 1;
    p.id = -this.gen; p.name = name; p.x = x; p.y = y; p.z = z; p.radius = radius; p.vol = level; p.occl = occl; p.scale = scale; p.strength = strength; p.rate = rate; p.variant = variant; p.due = due; p.pri = pri; p.level = heard; return p.id;
  }
  /** Let in the sounds that arrive before the next frame is expected. Each starts at its exact time; level, pan and walls are worked out for where the listener is now. */
  private arrive() {
    const t = this.ear.t, look = Math.min(0.5, Math.max(0.05, this.dt * 1.5));
    for (let i = this.pendN - 1; i >= 0; i--) {
      const p = this.pend[i]; if (p.due > t + look) continue;
      const last = this.pend[--this.pendN]; this.pend[i] = last; this.pend[this.pendN] = p; // p now sits past the end of the list, its record free for the next defer()
      if (p.due > t - 0.5) this.fire(p.name, p.x, p.y, p.z, p.radius, p.vol, p.occl, p.scale, p.strength, p.rate, p.variant, p.due - t, p.id); // older than that: the game stood still (tab in the background); the moment has passed
    }
  }
  /**
   * Play a catalogue sound. Returns a handle for stop() (0 if nothing played: unknown name, out of range, no audio yet,
   * every voice busy with something more important, or too many of the same sound in one frame).
   */
  play(name: SoundName, o?: PlayOpts): number {
    const def = SOUNDS[name]; if (!def) return 0;
    const s = sizeOf(o?.scale ?? 1), level = vol(name) * fin(o?.gain ?? 1, 1), f = o?.strength ?? 0.6, rate = o?.rate ?? 0, v = o?.variant ?? 0;
    if (!(def.radius > 0)) return this.fire(name, 0, 0, 0, 0, level, 0, s, f, rate, v);
    const r = o?.radius ?? def.radius * (def.grow ? Math.pow(Math.max(1, s), def.grow) : 1), e = this.ear;
    if (!o || o.x === undefined) return this.fire(name, e.x, e.y, e.z, r, level, 0, s, f, rate, v);
    return this.fire(name, o.x, o.y ?? 0, o.z ?? 0, r, level, o.occluded === undefined ? -1 : o.occluded ? 1 : 0, s, f, rate, v);
  }
  /** Cut a playing sound short (a bandage interrupted, a replay skipped by a disconnect). A sound that has not arrived yet is cancelled. */
  stop(handle: number, fade = 0.04) {
    const ctx = this.ctx; if (!ctx || !handle) return; const now = ctx.currentTime, f = fade >= 0 && fade < 10 ? fade : 0.04;
    if (handle < 0) {
      for (let i = 0; i < this.pendN; i++) if (this.pend[i].id === handle) { const p = this.pend[i], last = this.pend[--this.pendN]; this.pend[i] = last; this.pend[this.pendN] = p; return; }
      for (const s of this.slots) if (s.alias === handle && s.end > now) { this.cut(s, now, f); return; }
      return;
    }
    const s = this.slots[handle & 31]; if (s && s.id === handle && s.end > now) this.cut(s, now, f);
  }
  /** How many one-shot voices are sounding right now. Sounds still on their way are not counted: debug().pending has those. */
  activeVoices() { const ctx = this.ctx; if (!ctx) return 0; let n = 0; for (const s of this.slots) if (s.end > ctx.currentTime) n++; return n; }

  // ---- the interface of version 1 (Game.ts calls these); radii are passed in by the caller as before, and a radius of 0 is silence as before
  shot(weapon: string, x: number, y: number, z: number, radius: number) { const n = SHOT[weapon] ?? 'shotPistol'; this.fire(n, x, y, z, radius, vol(n), -1, Math.max(1, radius / SOUNDS[n].radius), 0.6, 0, 0); } // a giant's gun reaches further, and now also sounds bigger
  explosion(x: number, y: number, z: number, radius: number) { this.fire('explosion', x, y, z, radius, vol('explosion'), -1, Math.max(1, radius / SOUNDS.explosion.radius), 0.6, 0, 0); }
  destruction(x: number, y: number, z: number, radius: number, size: number) { this.fire('destruction', x, y, z, radius, vol('destruction'), -1, 1, 0.6, size, 0); }
  /** size = the walker's height in metres */
  footstep(x: number, y: number, z: number, radius: number, size: number, gravel: boolean) { this.fire('footstep', x, y, z, radius, vol('footstep'), 0, size / 1.7, 0.6, 0, gravel ? 1 : 0); }
  blade(x: number, y: number, z: number, radius: number, hit: boolean) { const n = hit ? 'bladeHit' : 'blade'; this.fire(n, x, y, z, radius, vol(n), -1, Math.max(1, radius / SOUNDS.blade.radius), 0.6, 0, 0); }
  impact(x: number, y: number, z: number, radius: number) { this.fire('impact', x, y, z, radius, vol('impact'), -1, Math.max(1, radius / SOUNDS.impact.radius), 0.6, 0, 0); }
  reload(x: number, y: number, z: number, radius: number) { this.fire('reload', x, y, z, radius, vol('reload'), -1, 1, 0.6, 0, 0); }
  door(x: number, y: number, z: number) { this.fire('door', x, y, z, SOUNDS.door.radius, vol('door'), -1, 1, 0.6, 0, 0); }
  ignition(x: number, y: number, z: number, on: boolean) { const n = on ? 'ignitionOn' : 'ignitionOff'; this.fire(n, x, y, z, SOUNDS[n].radius, vol(n), -1, 1, 0.6, 0, 0); }
  // ---- interface sounds (not positional)
  click() { this.play('uiClick'); }
  empty() { this.play('uiEmpty'); }
  pickup() { this.play('pickup'); }
  heal() { this.play('heal'); }
  hitmarker() { this.play('hitmarker'); }
  hurt() { this.play('hurt'); }
  grow() { this.play('grow'); }
  death() { this.play('death'); }
  victory() { this.play('victory'); }

  // ---- continuous voices
  /** The voice of vehicle `id`; built on first use if it can be heard (spatial() has just run for it) and a voice is free or can be taken. */
  private engineFor(id: number, kind: 'car' | 'moto'): EngineVoice | null {
    for (let i = 0; i < this.eng.length; i++) if (this.eng[i].id === id) return this.eng[i];
    if (this.sg <= 0.0005) return null; // out of earshot: no voice at all
    // every voice taken: the one that is quietest at the listener gives way, and only to something half as loud again. Without that margin two equal cars would take the voice from each other every frame
    if (this.eng.length >= MAX_ENGINES) { let o = 0; for (let i = 1; i < this.eng.length; i++) if (this.eng[i].level < this.eng[o].level) o = i; if (this.eng[o].level * 1.5 > this.sg) return null; this.retire(this.eng[o]); this.eng.splice(o, 1); }
    const v = new EngineVoice(this.rig, id, kind === 'moto' ? MOTO : TAXI, this.loops); this.eng.push(v); return v;
  }
  /** spatial() has just run for s. Line of sight is asked four times a second per vehicle, not every frame. */
  private drive(v: EngineVoice, s: VehicleSound) {
    const t = this.ear.t, m = this.mix; if (!s.own && t > v.occlAt) { v.occlAt = t + 0.25; v.occl = this.sd > 3 && this.occluded(s.x, s.y, s.z) ? 0.4 : 1; }
    const o = s.own ? 1 : v.occl; v.level = this.sg; v.seen = this.listens; m.t = t; m.gain = (s.own ? 0.5 : 1) * this.sg * o * ENGINE_LEVEL; m.pan = s.own ? 0 : this.sp; m.cut = (o < 1 ? 1500 : 15000) * (1 - this.sf * 0.8) + 250; v.set(s, m);
  }
  /** Engine, tyres and road for one ground vehicle. Call every frame; a vehicle that is no longer updated fades out by itself. */
  vehicle(id: number, s: VehicleSound) {
    const ctx = this.ctx; if (!ctx || !this.live()) return; const slip = s.slip < 0 ? -s.slip : s.slip, a = s.speed < 0 ? -s.speed : s.speed; // signs are directions here; anything that is not a number counts as 0 in the comparisons below
    this.px = s.x; this.py = s.y; this.pz = s.z; this.pr = Math.max(1, s.radius > 0 && s.radius < 1e7 ? s.radius : 0, a > 2 && slip > 0 ? SQUEAL_R * (slip < 1 ? slip : 1) : 0, s.rumble > 0 ? RUMBLE_R * (s.rumble < 1 ? s.rumble : 1) : 0); this.spatial(); // a squeal or gravel carries further than a quiet engine
    const v = this.engineFor(id, s.kind); if (v) this.drive(v, s);
  }
  /**
   * Continuous taxi sound from speed alone (version 1 interface). radius comes from the speed -> audibility curve in the
   * shared config. Revs follow the speed through a five-speed gearbox, and load is read off how fast the speed changes.
   */
  engine(id: number, x: number, y: number, z: number, speed: number, engineOn: boolean, radius: number, own: boolean) {
    const ctx = this.ctx; if (!ctx || !this.live()) return; const a0 = speed < 0 ? -speed : speed, a = a0 < 150 ? a0 : a0 > 0 ? 150 : 0, t = this.ear.t, s = this.v1; // not a number = standing still
    if (!engineOn && a <= 0.15) { for (let i = 0; i < this.eng.length; i++) if (this.eng[i].id === id) { const v = this.eng[i]; v.at = v.wt = t; v.seen = this.listens; v.mute(); } return; }
    s.x = x; s.y = y; s.z = z; s.speed = a; s.on = engineOn; s.radius = radius; s.own = own; this.px = x; this.py = y; this.pz = z; this.pr = Math.max(1, radius > 0 && radius < 1e7 ? radius : 0); this.spatial();
    const v = this.engineFor(id, 'car'); if (!v) return;
    if (v.spdT >= 0 && t > v.spdT) { const dt = t - v.spdT; v.load += (Math.min(1, Math.max(0, 0.35 + ((a - v.spd) / dt) * 0.14)) - v.load) * Math.min(1, dt * 6); } v.spd = a; v.spdT = t;
    if (v.gear < 4 && a > GEARS[v.gear] * 0.93) v.gear++; else if (v.gear > 0 && a < GEARS[v.gear - 1] * 0.6) v.gear--;
    s.rpm = a / GEARS[v.gear]; s.load = s.throttle = v.load; this.drive(v, s);
  }
  /** Rotor, turbine and cabin for one helicopter. Call every frame. When there are more helicopters than voices the quietest gives way, as with engines. */
  heli(id: number, s: HeliSound) {
    const ctx = this.ctx; if (!ctx || !this.live()) return; const t = this.ear.t, m = this.mix; let v: HeliVoice | null = null;
    for (let i = 0; i < this.helis.length; i++) if (this.helis[i].id === id) v = this.helis[i];
    this.px = s.x; this.py = s.y; this.pz = s.z; this.pr = s.radius > 0 && s.radius < 1e7 ? s.radius : Math.max(30, HELI_R * (s.spool > 0 ? (s.spool < 1.1 ? s.spool : 1.1) : 0)); this.spatial();
    if (!v) {
      if (this.sg <= 0.0005) return;
      if (this.helis.length >= MAX_HELIS) { let o = 0; for (let i = 1; i < this.helis.length; i++) if (this.helis[i].level < this.helis[o].level) o = i; if (this.helis[o].level * 1.5 > this.sg) return; this.retire(this.helis[o]); this.helis.splice(o, 1); }
      v = new HeliVoice(this.rig, id, this.loops, this.buses[3]); this.helis.push(v);
    }
    if (!s.own && t > v.occlAt) { v.occlAt = t + 0.25; v.occl = this.sd > 3 && this.occluded(s.x, s.y, s.z) ? 0.5 : 1; }
    const o = s.own ? 1 : v.occl; v.level = this.sg; v.seen = this.listens; m.t = t; m.gain = this.sg * o * HELI_LEVEL; m.pan = s.own ? 0 : this.sp; m.cut = (o < 1 ? 1800 : 15000) * (1 - this.sf * 0.8) + 250; v.set(s, m);
  }
  /**
   * Register a steady source in the world: a neon sign, a streetlight, a shop fridge, an open bar. Register all of them
   * (thousands are fine); only the 20 loudest near the camera ever play. clearEmitters() when the map goes away.
   */
  addEmitter(kind: HumKind, x: number, y: number, z: number) { this.hums.add(kind, x, y, z); }
  clearEmitters() { this.hums.clear(this.ctx ? this.ctx.currentTime : 0); }
  /** 0..1 how drunk the local player is: a slow swaying bed, and the world loses a little of its top end. */
  drunk(amount: number) {
    const ctx = this.ctx, a = (this.drunkAmt = amount > 0 ? (amount < 1 ? amount : 1) : 0); if (!ctx || !this.live()) return; // written out: a helper call would box the number every frame (loops.ts)
    if (!this.bed && a > 0) this.bed = new DrunkBed(this.rig, this.buses[3]);
    if (this.bed && Math.abs(a - this.bedAmt) > 0.004) { this.bedAmt = a; this.bed.set(this.ear.t, a); } this.applyWorld();
  }
  /** 0..1 dull the whole world (knocked out, kill replay). The interface bus is not affected. */
  muffle(amount: number) { this.muffleAmt = amount > 0 ? (amount < 1 ? amount : 1) : 0; if (this.ctx && this.live()) this.applyWorld(); }
  private applyWorld() { const c = 20000 * Math.pow(0.03, Math.max(this.muffleAmt, this.drunkAmt * 0.45)); if (Math.abs(c - this.worldCut) > 20) { this.worldCut = c; this.world.frequency.setTargetAtTime(c, this.ear.t, 0.15); } }
  /** Bleeding: call every frame with the rate in beats per minute (0 = stop). Beats land on an even grid whatever the frame rate. */
  heartbeat(bpm: number, gain = 1) {
    const ctx = this.ctx; if (!ctx || !this.live() || !(bpm > 0)) { this.beatAt = 0; return; } const t = ctx.currentTime, gap = 60 / (bpm < 30 ? 30 : bpm < 220 ? bpm : 220), look = Math.min(0.5, Math.max(0.05, this.dt * 1.5));
    if (!(this.beatAt >= t - 0.2)) this.beatAt = t;
    for (let n = 0; n < 4 && this.beatAt <= t + look; n++) { this.fire('heartbeat', 0, 0, 0, 0, vol('heartbeat') * fin(gain, 1), 0, 1, 0.6, 60 / gap, 0, this.beatAt - t); this.beatAt += gap; } // a slow frame schedules every beat that falls before the next one
  }
  /**
   * The smoker's cough for callers that only know "this player has it": call every frame while player `id` coughs. A
   * single cough or a fit, CONFIG.smoke.coughInterval seconds apart, heard to SOUNDS.cough.radius. scale = the player's
   * height / 1.7. A caller that is told about each cough (the server's `cough` event) plays 'cough' or 'coughFit' itself.
   */
  coughing(id: number, x: number, y: number, z: number, scale = 1) {
    const ctx = this.ctx; if (!ctx || !this.live()) return; const t = ctx.currentTime, at = this.coughAt.get(id); if (at !== undefined && t < at && at - t < 12) return;
    const fit = this.rnd() < 0.45, n = fit ? 'coughFit' : 'cough', gap = CONFIG.smoke.coughInterval, sc = sizeOf(scale); this.fire(n, x, y, z, SOUNDS[n].radius, vol(n), -1, sc, 0.6, 0, 0);
    this.coughAt.set(id, t + (fit ? SOUNDS[n].durationS * timeFor(sc) : 0) + gap[0] + this.rnd() * (gap[1] - gap[0]));
  }
  /**
   * End of match: every continuous voice fades out in 20 ms and is then freed, the emitter list is emptied and sounds
   * still on their way are forgotten. One-shots already playing (the victory fanfare) play out.
   */
  stopAll() {
    const hums = this.hums; this.hums = new Hums();
    if (this.ctx) { for (const v of this.eng) this.retire(v); for (const v of this.helis) this.retire(v); if (this.bed) this.retire(this.bed); this.retire(hums); }
    this.eng.length = this.helis.length = 0; this.bed = null; this.bedAmt = -1; this.pendN = 0;
    this.coughAt.clear(); this.beatAt = 0; this.drunkAmt = this.muffleAmt = 0; if (this.ctx && this.live()) this.applyWorld();
  }
  /** For tools and the audition page. reduction = how far the master compressor is pulling everything down right now, in dB (0 = not at all). */
  debug() { return { voices: this.activeVoices(), pending: this.pendN, engines: this.eng.length, helis: this.helis.length, emitters: this.hums.count, emittersPlaying: this.hums.playing, reduction: this.comp ? this.comp.reduction : 0 }; }
}
export const audio = new GameAudio();
