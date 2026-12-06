/**
 * Continuous voices: engines and tyres, the helicopter, the hum emitters and the beds. Each is a fixed graph built
 * once; after that the game only moves parameters. The per-frame path (`set`, `Hums.update`) creates no objects:
 * numbers in, AudioParam targets out, and a target is only written when it has actually moved.
 *
 * Per-frame numbers travel here in records and typed arrays, never as function arguments. The reason is V8: a
 * floating-point value lives unboxed inside one optimised function, but is boxed (12 bytes of garbage) to be passed to
 * any call that was not inlined. Thirty such arguments per vehicle per frame is a steady trickle for the collector. So
 * the inputs come in as the caller's VehicleSound / HeliSound record, the listener model's answer as a Mix record, and
 * each voice puts its targets in a Float64Array that flush() compares and writes. What is left is what the browser
 * charges for the write itself (tools/audio/render.mjs measures both).
 */
import { LOOPS } from './catalogue';
import type { Rnd } from './synth';

/** Keep one of these per vehicle and change its fields: vehicle() is called every frame and must not allocate. */
export interface VehicleSound {
  kind: 'car' | 'moto'; x: number; y: number; z: number;
  rpm: number;        // 0 idle .. 1 redline
  load: number;       // 0..1 how hard the engine is working (pulling uphill, accelerating)
  throttle: number;   // 0..1 pedal
  slip: number;       // 0..1 tyres sliding: squeal (a signed slip is fine: only its size is used)
  rumble: number;     // 0..1 gravel or kerb under the wheels
  speed: number;      // m/s
  on: boolean;        // engine running
  radius: number;     // audible range in metres (audibleRadiusForSpeed in the shared config)
  own: boolean;       // the listener is inside it
}
export interface HeliSound {
  x: number; y: number; z: number;
  spool: number;      // 0 stopped .. 1 flight rpm
  load: number;       // 0..1 collective
  bank: number;       // 0..1 how hard it is turning or flaring: blade slap (signed is fine)
  cabin: number;      // 0 heard from outside .. 1 heard from the seat
  lowRotor: boolean;  // sound the cockpit warning (own helicopter only)
  radius: number;     // audible range in metres; 0 = default (LOOPS.heliRotor.radius x spool)
  own: boolean;
}
/** The listener model's answer for one source this frame. */
export interface Mix { t: number; gain: number; pan: number; cut: number }
/** Where the camera is, its right vector, and the audio clock as read once this frame. */
export interface Ear { x: number; y: number; z: number; rx: number; rz: number; t: number }

/** What every continuous voice shares: one copy of each noise source and wave table per context, fanned out. */
export interface Rig {
  ctx: BaseAudioContext; noiseBuf: AudioBuffer; rnd: Rnd;
  noise: AudioNode;     // white, audio rate
  slow: AudioNode;      // random, about 100 Hz wide: roughness
  drift: AudioNode;     // random, about 6 Hz wide: wander, flicker, idle hunting
  crackle: AudioNode;   // `slow` with everything but its peaks removed: 0 most of the time, bursts to 1
  exhaust: PeriodicWave; buzz: PeriodicWave; pulse: PeriodicWave;
}
function table(ctx: BaseAudioContext, n: number, amp: (h: number) => number, phase: (h: number) => number): PeriodicWave {
  const re = new Float32Array(n + 1), im = new Float32Array(n + 1); for (let h = 1; h <= n; h++) { const a = amp(h), p = phase(h); re[h] = a * Math.cos(p); im[h] = a * Math.sin(p); } return ctx.createPeriodicWave(re, im);
}
export function makeRig(ctx: BaseAudioContext, noiseBuf: AudioBuffer, rnd: Rnd): Rig {
  const src = (rate: number) => { const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.playbackRate.value = rate; s.start(0, rnd() * 1.9); return s; };
  const slow = src(0.004), peaks = ctx.createWaveShaper(), c = new Float32Array(513); for (let i = 0; i < 513; i++) { const x = Math.abs(i / 256 - 1); c[i] = x > 0.5 ? (x - 0.5) * 2 : 0; } peaks.curve = c; slow.connect(peaks);
  return {
    ctx, noiseBuf, rnd, noise: src(1), slow, drift: src(0.00025), crackle: peaks,
    // four-cylinder exhaust: harmonics falling off gently with an uneven comb, random phases so it is not a clean saw
    exhaust: table(ctx, 24, (h) => (1 + 0.6 * Math.cos(h * 1.9)) / Math.pow(h, 0.9), () => rnd() * 6.283),
    // small high-revving engine: far more upper harmonics, odd ones stronger
    buzz: table(ctx, 40, (h) => (h % 2 ? 1 : 0.55) / Math.pow(h, 0.55), () => rnd() * 6.283),
    // one narrow pulse per cycle (all harmonics in phase): a rotor blade going past
    pulse: table(ctx, 16, (h) => Math.exp(-h / 5), () => 0),
  };
}
/** How many AudioParam targets the continuous voices have written since the page loaded (tools/audio reads it). */
export const paramStats = { writes: 0 };
/** has the target moved enough (0.3%) to be worth a write? Written out where it is used: see the note at the top */
const MOVED = 0.003;
/** Shared by the voices: the parameters a voice steers, and what to stop and unplug when it goes. */
class Graph {
  at = 0;   // audio-clock time of the last update; the owner mutes, then frees, voices nobody updates
  seen = 0; // the owner's frame count at the last update: a voice is only "not updated" after frames have gone by without it, however long one frame takes
  wt = 0;   // time stamped on the writes of the next flush()
  quiet = 0; // when the owner muted it for not being updated (0 = it has not): freed a while after that, so that it always fades first
  protected q = new Float64Array(24);   // this frame's targets, by parameter index
  protected slow = 99;                  // parameters from this index on follow slowly (0.25 s), the rest in 0.05 s
  private was = new Float64Array(24).fill(NaN); private ps: AudioParam[] = [];
  protected nodes: AudioNode[] = []; protected oscs: OscillatorNode[] = []; private taps: [AudioNode, AudioNode | AudioParam][] = []; protected outs: AudioParam[] = []; // outs: the gains that let this voice into a bus
  constructor(protected rig: Rig) {}
  /** Steer `p` through q[i]. */
  protected P(i: number, p: AudioParam) { this.ps[i] = p; }
  /**
   * Write every target that moved since it was last written. A voice whose inputs hold still writes nothing and
   * allocates nothing, so the clock (`wt`) is not even read until something has moved: reading it costs 12 bytes.
   */
  protected flush() {
    const q = this.q, was = this.was, n = this.ps.length; let i = 0;
    for (; i < n; i++) { const v = q[i]; if (!(Math.abs(v - was[i]) <= 1e-5 + Math.abs(v) * MOVED)) break; }
    if (i < n) this.write(i);
  }
  /** One clock read for all the writes of this call; the time constants are literals at two call sites because a chosen one would be boxed per write. */
  private write(from: number) {
    const q = this.q, was = this.was, ps = this.ps, n = ps.length, slow = this.slow, t = this.wt;
    for (let i = from; i < n; i++) {
      const v = q[i]; if (!(v - v === 0) || Math.abs(v - was[i]) <= 1e-5 + Math.abs(v) * MOVED) continue; // a target that is not a number is never written: the browser throws on it
      was[i] = v; paramStats.writes++; if (i < slow) ps[i].setTargetAtTime(v, t, 0.05); else ps[i].setTargetAtTime(v, t, 0.25);
    }
  }
  protected G(v = 0) { const g = this.rig.ctx.createGain(); g.gain.value = v; this.nodes.push(g); return g; }
  protected B(type: BiquadFilterType, f: number, q = 1, db = 0) { const b = this.rig.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = db; this.nodes.push(b); return b; }
  protected O(wave: OscillatorType | PeriodicWave, f = 100) { const o = this.rig.ctx.createOscillator(); if (typeof wave === 'string') o.type = wave as OscillatorType; else o.setPeriodicWave(wave); o.frequency.value = f; o.start(); this.oscs.push(o); this.nodes.push(o); return o; }
  protected shaper(curve: Float32Array<ArrayBuffer>) { const s = this.rig.ctx.createWaveShaper(); s.curve = curve; this.nodes.push(s); return s; }
  /** connect one of the rig's shared sources; remembered so dispose() can unplug exactly this connection */
  protected tap(src: AudioNode, dst: AudioNode | AudioParam) { if (dst instanceof AudioNode) src.connect(dst); else src.connect(dst); this.taps.push([src, dst]); }
  /** Silent within 20 ms of `t`, whatever was scheduled. The owner calls dispose() after that: unplugging a sounding voice is a step in the output, which is a click. */
  fade(t: number) { for (const p of this.outs) { p.cancelScheduledValues(t); p.setTargetAtTime(0, t, 0.005); } }
  dispose() {
    for (const [s, d] of this.taps) { try { if (d instanceof AudioNode) s.disconnect(d); else s.disconnect(d); } catch { /* already gone */ } }
    for (const o of this.oscs) { try { o.stop(); } catch { /* already stopped */ } } for (const n of this.nodes) n.disconnect(); this.nodes.length = this.oscs.length = this.taps.length = 0;
  }
}
const line = (...n: AudioNode[]) => { for (let i = 0; i + 1 < n.length; i++) n[i].connect(n[i + 1]); };
const curve = (f: (x: number) => number, n = 1025) => { const c = new Float32Array(n); for (let i = 0; i < n; i++) c[i] = f((i / (n - 1)) * 2 - 1); return c; };
/** combustion: soft, lopsided saturation. More drive (load) = more harmonics, the way an engine gets harsher when it works */
const SAT = curve((x) => (Math.tanh(1.6 * x + 0.3) - Math.tanh(0.3)) / 0.63);
/** keep only the tip of the rotor pulse: the short moment a blade slaps the wake of the one before */
const TIP = curve((x) => (x > 0.3 ? Math.pow((x - 0.3) / 0.7, 3) : 0));

export interface EngineSpec {
  wave: 'exhaust' | 'buzz'; fire: number /* firings per crank turn */; idle: number; red: number /* rpm */;
  lump: number /* how uneven it is at idle */; formants: readonly number[] /* f, q, dB: resonances of exhaust and body, fixed while the harmonics sweep through them */;
  lpBase: number; lpSpan: number; level: number; intake: number;
}
/** Small naturally aspirated four: 780 rpm idle to 6200, firing 26 to 207 times a second. No turbo, so no whistle and no blow-off. */
export const TAXI: EngineSpec = { wave: 'exhaust', fire: 2, idle: 780, red: 6200, lump: 0.55, formants: [95, 1.2, 6, 310, 2, 7, 820, 2.5, 5, 1900, 2, 2], lpBase: 380, lpSpan: 3000, level: 1, intake: 1 };
/** Motorcycle: revs to 11500 (47 to 383 firings a second), brighter resonances, smoother idle. Higher and buzzier. */
export const MOTO: EngineSpec = { wave: 'buzz', fire: 2, idle: 1400, red: 11500, lump: 0.22, formants: [160, 1.5, 4, 720, 3, 8, 1750, 3.5, 8, 3600, 3, 5], lpBase: 900, lpSpan: 6500, level: 0.85, intake: 0.7 };

// EngineVoice parameter indices
const eF = 0, eH = 1, eQ = 2, egH = 3, egQ = 4, eDrive = 5, eLP = 6, eEng = 7, eIf = 8, eInt = 9, eTyre = 10, eSf = 11, eSn = 12, eSb = 13, eSq = 14, eRum = 15, eCr = 16, eCut = 17, eGain = 18, ePan = 19, eJit = 20; // eJit is the slow one
/** One ground vehicle: engine, intake, road roar, tyre squeal, gravel and kerb rumble. */
export class EngineVoice extends Graph {
  gear = 0; spd = 0; spdT = -1; load = 0.3; // state of the speed-only interface (version 1 callers): a made-up gearbox
  occl = 1; occlAt = 0; level = 0;          // level = how loud it is at the listener before walls and mixing (the owner sets it): when voices run out the quietest gives way
  constructor(rig: Rig, public id: number, public spec: EngineSpec, bus: AudioNode) {
    super(rig); const sum = this.G(1), f = spec.formants;
    // engine: firing-rate wave + half and quarter orders (the lumpiness), saturated, through fixed resonances. The saturation is lopsided on
    // purpose and so leaves a standing offset (a tenth of full scale at full throttle): the 20 Hz high-pass behind it takes that out
    const oF = this.O(rig[spec.wave]), oH = this.O('triangle'), oQ = this.O('sine'), gH = this.G(), gQ = this.G(), drive = this.G(1), lp = this.B('lowpass', 800, 0.8), gEng = this.G();
    line(oH, gH, drive); line(oQ, gQ, drive); line(oF, drive, this.shaper(SAT), this.B('highpass', 20, 0.7), this.B('peaking', f[0], f[1], f[2]), this.B('peaking', f[3], f[4], f[5]), this.B('peaking', f[6], f[7], f[8]), this.B('peaking', f[9], f[10], f[11]), lp, gEng, sum);
    const jit = this.G(); this.tap(rig.drift, jit); jit.connect(oF.detune); jit.connect(oH.detune); jit.connect(oQ.detune); // idle hunting, in cents so the three stay locked
    // intake: noise that breathes once per firing
    const bpI = this.B('bandpass', 600, 0.9), gAm = this.G(0.5), gDepth = this.G(0.5), gInt = this.G(); this.tap(rig.noise, bpI); line(oF, gDepth); gDepth.connect(gAm.gain); line(bpI, gAm, gInt, sum);
    // road roar
    const bpT = this.B('bandpass', 1100, 0.6), gTyre = this.G(); this.tap(rig.noise, bpT); line(bpT, gTyre, sum);
    // squeal: a rough, wandering tone (rubber sticking and slipping) plus a narrow band of noise at the same pitch
    const oS = this.O('sawtooth', 900), bpS = this.B('bandpass', 1400, 1.1), bpN = this.B('bandpass', 900, 14), gN = this.G(3.5), gSq = this.G(), wA = this.G(150), wB = this.G(18);
    this.tap(rig.drift, wA); this.tap(rig.slow, wB); wA.connect(oS.detune); wB.connect(oS.detune); this.tap(rig.noise, bpN); line(oS, bpS, gSq, sum); line(bpN, gN, gSq);
    // rumble: low body under the car, and crunch that comes in bursts
    const lpR = this.B('lowpass', 150, 1), gRum = this.G(), bpC = this.B('bandpass', 1900, 0.8), gC = this.G(), gCa = this.G(); this.tap(rig.noise, lpR); this.tap(rig.noise, bpC); this.tap(rig.crackle, gCa); gCa.connect(gC.gain); line(lpR, gRum, sum); line(bpC, gC, sum);
    const cut = this.B('lowpass', 8000, 0.7), out = this.G(), pan = rig.ctx.createStereoPanner(); this.nodes.push(pan); line(sum, cut, out, pan, bus);
    this.P(eF, oF.frequency); this.P(eH, oH.frequency); this.P(eQ, oQ.frequency); this.P(egH, gH.gain); this.P(egQ, gQ.gain); this.P(eDrive, drive.gain); this.P(eLP, lp.frequency); this.P(eEng, gEng.gain);
    this.P(eIf, bpI.frequency); this.P(eInt, gInt.gain); this.P(eTyre, gTyre.gain); this.P(eSf, oS.frequency); this.P(eSn, bpN.frequency); this.P(eSb, bpS.frequency); this.P(eSq, gSq.gain);
    this.P(eRum, gRum.gain); this.P(eCr, gCa.gain); this.P(eCut, cut.frequency); this.P(eGain, out.gain); this.P(ePan, pan.pan); this.P(eJit, jit.gain); this.slow = eJit; this.outs.push(out.gain);
  }
  /**
   * s: rpm 0..1 = idle..redline; load, throttle, slip, rumble 0..1; speed m/s. m: gain, pan, cut from the listener model.
   * The numbers come straight from a physics model, so every one is brought into range here: a slip of -0.001 or a NaN from
   * a divide by zero must give a sound, not an exception in the middle of the game's frame.
   */
  set(s: VehicleSound, m: Mix) {
    // Written out, not calls to the helpers in mix.ts: a number handed to a call V8 has not inlined is boxed (top of this file), and with
    // the helpers the allocation test read 200 bytes a frame from here. "x > 0 ? ... : 0" also turns a NaN into 0
    const q = this.q, sp = this.spec, on = s.on, load = s.load > 0 ? (s.load < 1 ? s.load : 1) : 0, thr = s.throttle > 0 ? (s.throttle < 1 ? s.throttle : 1) : 0, sl = s.slip < 0 ? -s.slip : s.slip, slip = sl > 0 ? (sl < 1 ? sl : 1) : 0, rumble = s.rumble > 0 ? (s.rumble < 1 ? s.rumble : 1) : 0;
    const r = s.rpm > 0 ? (s.rpm < 1.05 ? s.rpm : 1.05) : 0, f = ((sp.idle + (sp.red - sp.idle) * r) / 60) * sp.fire, a0 = s.speed < 0 ? -s.speed : s.speed, a = a0 < 150 ? a0 : a0 > 0 ? 150 : 0, coast = (1 - thr) * r;
    this.at = this.wt = m.t; this.quiet = 0; q[eF] = f; q[eH] = f / 2; q[eQ] = f / 4;
    q[egH] = sp.lump * (1 - 0.55 * r) + 0.35 * coast; q[egQ] = sp.lump * 0.7 * (1 - r) * (1 - r) + 0.25 * coast; // lumpy at idle and on the overrun, smooth under power
    q[eDrive] = 0.55 + 1.5 * load + 0.4 * thr; q[eLP] = sp.lpBase + sp.lpSpan * (0.25 * r + 0.75 * thr * (0.35 + 0.65 * r));
    q[eEng] = on ? sp.level * (0.33 + 0.17 * r + 0.2 * load * (0.4 + 0.6 * r)) : 0; q[eJit] = on ? 3 + 24 * (1 - r) * (1 - r) : 0;
    q[eIf] = 350 + 1500 * r; q[eInt] = on ? sp.intake * thr * (0.04 + 0.3 * r) : 0;
    q[eTyre] = Math.min(0.9, a < 3 ? a * 0.05 : 0.15 + a / 70); // soft crunch at a crawl -> road roar at speed (as in version 1)
    const sf = 760 + 520 * slip + 5 * a; q[eSf] = sf; q[eSn] = sf; q[eSb] = sf * 1.5; q[eSq] = Math.pow(slip, 1.6) * Math.min(1, a / 5) * 0.8; // the howl carries it: fundamental and two harmonics, the noise only roughens them
    q[eRum] = rumble * Math.min(1, Math.max(0.15, a / 8)) * 3.4; q[eCr] = rumble * Math.min(1, a / 6) * 2.6;
    q[eCut] = m.cut; q[eGain] = m.gain; q[ePan] = m.pan; this.flush();
  }
  /** Fade out from `wt` (set it first). */
  mute() { this.level = 0; this.q[eGain] = 0; this.flush(); }
}

// HeliVoice parameter indices (hWarn last: its parameter only exists once the warning has been built)
const hR = 0, hT = 1, hThump = 2, hWf = 3, hWhop = 4, hSlapF = 5, hSlap = 6, hTail = 7, hW1 = 8, hW2 = 9, hWhine = 10, hHiss = 11, hGf = 12, hGear = 13, hShelf = 14, hCab = 15, hCut = 16, hGain = 17, hPan = 18, hWarn = 19;
/** Helicopter: main rotor (thump + noise that whops once per blade), blade slap, tail rotor, turbine, gearbox; cabin or outside. */
export class HeliVoice extends Graph {
  occl = 1; occlAt = 0; level = 0; private warn = false; // level: as for engines, how loud it is at the listener: with more helicopters than voices the quietest gives way
  constructor(rig: Rig, public id: number, bus: AudioNode, private ui: AudioNode) {
    super(rig); const sum = this.G(1), oR = this.O(rig.pulse, 1), lpT = this.B('lowpass', 220, 0.8), gThump = this.G(); line(oR, lpT, gThump, sum);
    // the whop: broadband noise whose loudness follows the blade pulse
    const lpW = this.B('lowpass', 700, 0.7), gW = this.G(0.3), dW = this.G(0.8), gWhop = this.G(); this.tap(rig.noise, lpW); line(oR, dW); dW.connect(gW.gain); line(lpW, gW, gWhop, sum);
    // blade slap: only the tip of each pulse opens a mid band; grows with load and bank
    const bpS = this.B('bandpass', 950, 1), gS = this.G(0), gSlap = this.G(), tip = this.shaper(TIP); this.tap(rig.noise, bpS); oR.connect(tip); tip.connect(gS.gain); line(bpS, gS, gSlap, sum);
    const oT = this.O('sawtooth', 5), bpT = this.B('bandpass', 480, 1.5), gTail = this.G(); line(oT, bpT, gTail, sum);
    const o1 = this.O('sine', 900), o2 = this.O('sine', 400), gWhine = this.G(), g2 = this.G(0.6), bpH = this.B('bandpass', 3000, 0.5), gHiss = this.G(); line(o1, gWhine, sum); line(o2, g2, gWhine); this.tap(rig.noise, bpH); line(bpH, gHiss, sum);
    const oG = this.O('triangle', 100), gGear = this.G(); line(oG, gGear, sum);
    // cabin: the airframe passes the low thump and little else
    const shelf = this.B('lowshelf', 140, 1, 0), cab = this.B('lowpass', 18000, 0.7), cut = this.B('lowpass', 12000, 0.7), out = this.G(), pan = rig.ctx.createStereoPanner(); this.nodes.push(pan); line(sum, shelf, cab, cut, out, pan, bus);
    this.P(hR, oR.frequency); this.P(hT, oT.frequency); this.P(hThump, gThump.gain); this.P(hWf, lpW.frequency); this.P(hWhop, gWhop.gain); this.P(hSlapF, bpS.frequency); this.P(hSlap, gSlap.gain); this.P(hTail, gTail.gain);
    this.P(hW1, o1.frequency); this.P(hW2, o2.frequency); this.P(hWhine, gWhine.gain); this.P(hHiss, gHiss.gain); this.P(hGf, oG.frequency); this.P(hGear, gGear.gain);
    this.P(hShelf, shelf.gain); this.P(hCab, cab.frequency); this.P(hCut, cut.frequency); this.P(hGain, out.gain); this.P(hPan, pan.pan); this.outs.push(out.gain);
  }
  /** s: spool 0..1 (rotor speed; blades pass 21 times a second at 1), load 0..1 (collective), bank 0..1, cabin 0 outside .. 1 inside (own machine only). */
  set(s: HeliSound, m: Mix) {
    const q = this.q, sp = s.spool > 0 ? (s.spool < 1.1 ? s.spool : 1.1) : 0, load = s.load > 0 ? (s.load < 1 ? s.load : 1) : 0, bk = s.bank < 0 ? -s.bank : s.bank, bank = bk > 0 ? (bk < 1 ? bk : 1) : 0, cabin = s.own && s.cabin > 0 ? (s.cabin < 1 ? s.cabin : 1) : 0; // written out: see EngineVoice.set
    const low = s.own && s.lowRotor, fb = Math.max(0.5, 21 * sp), fw = 900 + 5200 * Math.pow(sp, 0.6);
    this.at = this.wt = m.t; this.quiet = 0; q[hR] = fb; q[hT] = fb * 5.3; q[hThump] = Math.pow(sp, 1.5) * (0.8 + 0.5 * load); q[hWf] = 350 + 800 * sp + 500 * load; q[hWhop] = sp * (0.5 + 0.5 * load) * 2.4;
    q[hSlapF] = 700 + 600 * load; q[hSlap] = sp * Math.min(1.6, 0.12 + Math.pow(load, 1.5) * 0.9 + bank * 0.9) * 2.6; q[hTail] = 0.14 * sp;
    q[hW1] = fw; q[hW2] = fw * 0.413; q[hWhine] = 0.035 * Math.sqrt(sp) * (1 - 0.5 * cabin); q[hHiss] = 0.16 * sp; q[hGf] = 60 + 640 * sp; q[hGear] = 0.03 * sp;
    q[hShelf] = 9 * cabin; q[hCab] = 18000 * (1 - cabin) * (1 - cabin) + 700; q[hCut] = m.cut; q[hGain] = m.gain; q[hPan] = m.pan;
    if (low && !this.warn) this.warning(); q[hWarn] = low ? 0.11 : 0; this.flush();
  }
  /** Low-rotor warning: a pulsing, warbling tone in the cockpit. Built the first time it is needed (only the pilot's own machine has one). */
  private warning() {
    const o = this.O('triangle', 1250), gate = this.G(0.5), lfo = this.O('sine', 5.5), d = this.G(0.5), warble = this.O('sine', 2.75), wd = this.G(110), g = this.G();
    line(lfo, d); d.connect(gate.gain); line(warble, wd); wd.connect(o.frequency); line(o, gate, g, this.ui); this.P(hWarn, g.gain); this.outs.push(g.gain); this.warn = true;
  }
  /** Fade out from `wt` (set it first). */
  mute() { this.level = 0; this.q[hGain] = 0; this.q[hWarn] = 0; this.flush(); }
}

// ---- hum emitters
export const HUM_KINDS = ['neonBuzz', 'lampHum', 'fridgeHum', 'barMurmur'] as const;
export type HumKind = (typeof HUM_KINDS)[number];
const HUM_RADIUS = HUM_KINDS.map((k) => LOOPS[k].radius), HUM_LEVEL = [0.5, 0.4, 0.45, 0.7];
export const HUM_SLOTS = 20;
export type Occl = (x: number, y: number, z: number) => boolean;

/**
 * Bar murmur. No speech in it, recorded or modelled: it is the shared noise source through pairs of resonances, let
 * through in short bursts at about the pace people talk at (four to six a second, in runs with pauses between), which is
 * what makes a room full of people sound like one and not like wind. No words, no voices, nothing to recognise.
 * Made from live nodes, not a rendered loop: the loop took 130 ms of the frame in which the first bar came into
 * earshot, and again after every match. This costs a few milliseconds once, never repeats, and needs no memory.
 */
const TALK = curve((x) => (x > 0.05 ? Math.pow((x - 0.05) / 0.95, 1.4) : 0)), RUN = curve((x) => Math.min(1, Math.max(0, (x + 0.15) * 5))), CLINK = curve((x) => (x > 0.8 ? 1 : 0), 4097), STEP = curve((x) => (x > 0.5 ? 1 : 0), 4097);
/** how many groups talk at once, and the gain that brings a burst of filtered noise up to the level of the other hums */
const TABLES = 6, MURMUR = 4;

/**
 * Many small steady sources (neon signs, streetlights, shop fridges, open bars) for the price of a few.
 * The game registers every emitter once; this plays only the HUM_SLOTS loudest near the listener. Each kind is ONE
 * shared source graph, and a playing emitter is just a gain and a panner hanging off it.
 */
export class Hums {
  private n = 0; private pos = new Float32Array(64 * 4); private mark = new Int32Array(64); private stamp = 0; private dirty = false;
  private beds: (AudioNode | null)[] = [null, null, null, null]; private bedNodes: AudioNode[] = []; private bedSrc: AudioScheduledSourceNode[] = []; private bedTaps: [AudioNode, AudioNode | AudioParam][] = [];
  private g: GainNode[] = []; private gp: AudioParam[] = []; private pp: AudioParam[] = []; private gWas = new Float64Array(HUM_SLOTS).fill(NaN); private pWas = new Float64Array(HUM_SLOTS).fill(NaN); private em = new Int32Array(HUM_SLOTS).fill(-1); private kind = new Int8Array(HUM_SLOTS).fill(-1); private occ = new Float32Array(HUM_SLOTS).fill(1);
  private best = new Int32Array(HUM_SLOTS); private bestK = new Float32Array(HUM_SLOTS); private pickAt = 0; private rr = 0;
  get count() { return this.n; }
  get playing() { let c = 0; for (let s = 0; s < HUM_SLOTS; s++) if (this.em[s] >= 0) c++; return c; }
  add(kind: HumKind, x: number, y: number, z: number) {
    const ki = HUM_KINDS.indexOf(kind), p = x + y + z; if (ki < 0 || !(p - p === 0)) return; // a kind this build does not know, or a position that is not a number: not registered
    if (this.n * 4 >= this.pos.length) { const p = new Float32Array(this.pos.length * 2); p.set(this.pos); this.pos = p; this.mark = new Int32Array(p.length / 4); }
    const o = this.n++ * 4; this.pos[o] = x; this.pos[o + 1] = y; this.pos[o + 2] = z; this.pos[o + 3] = ki; this.dirty = true;
  }
  clear(t = 0) { this.n = 0; this.dirty = true; for (let s = 0; s < this.gp.length; s++) { this.em[s] = -1; this.gWas[s] = 0; this.gp[s].setTargetAtTime(0, t, 0.06); } }
  /** Every playing emitter silent within 20 ms of `t` (end of match); dispose() follows. */
  fade(t: number) { for (const p of this.gp) { p.cancelScheduledValues(t); p.setTargetAtTime(0, t, 0.005); } }
  /** Frees every node (end of match). The registry is emptied too. */
  dispose() {
    for (const [s, d] of this.bedTaps) { try { if (d instanceof AudioNode) s.disconnect(d); else s.disconnect(d); } catch { /* gone */ } } for (const s of this.bedSrc) { try { s.stop(); } catch { /* stopped */ } } for (const n of this.bedNodes) n.disconnect(); for (const g of this.g) g.disconnect();
    this.bedNodes.length = this.bedSrc.length = this.bedTaps.length = this.g.length = this.gp.length = this.pp.length = 0; this.beds.fill(null); this.em.fill(-1); this.kind.fill(-1); this.gWas.fill(NaN); this.pWas.fill(NaN); this.n = 0;
  }
  private bed(rig: Rig, kind: number): AudioNode {
    const have = this.beds[kind]; if (have) return have;
    const c = rig.ctx, out = c.createGain(), N = this.bedNodes, G = (v: number) => { const g = c.createGain(); g.gain.value = v; N.push(g); return g; };
    const B = (type: BiquadFilterType, f: number, q = 1) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; N.push(b); return b; };
    const O = (wave: OscillatorType, f: number) => { const o = c.createOscillator(); o.type = wave; o.frequency.value = f; o.start(); N.push(o); this.bedSrc.push(o); return o; };
    const tap = (s: AudioNode, d: AudioNode | AudioParam) => { if (d instanceof AudioNode) s.connect(d); else s.connect(d); this.bedTaps.push([s, d]); };
    N.push(out);
    if (kind === 0) { // neon: transformer buzz at twice mains (120 Hz) with a bright edge that flickers, and the odd tick from the tube
      const a = O('sawtooth', 120), b = O('sawtooth', 119.4), hi = G(0.55), fl = G(0.4), tick = G(0), td = G(0.5), hp = B('highpass', 5200, 0.7);
      line(a, B('bandpass', 2400, 0.7), hi, out); line(b, B('bandpass', 4100, 1.2), hi); line(a, B('lowpass', 380, 0.7), G(0.28), out); tap(rig.drift, fl); fl.connect(hi.gain); tap(rig.noise, hp); tap(rig.crackle, td); td.connect(tick.gain); line(hp, tick, out);
    } else if (kind === 1) { // streetlight ballast: a soft 120 Hz hum, two lamps slowly beating, a little hiss
      const hiss = B('bandpass', 3000, 0.8); line(O('sine', 120), G(0.5), out); line(O('sine', 120.35), G(0.35), out); line(O('triangle', 240), G(0.14), out); line(O('sine', 360), G(0.07), out); tap(rig.noise, hiss); line(hiss, G(0.02), out);
    } else if (kind === 2) { // fridge: compressor hum on mains (60 Hz and harmonics), a loose-panel rattle, a thin whine
      const rat = B('bandpass', 340, 2), rg = G(0.5), rd = G(1.2); line(O('triangle', 60), G(0.5), out); line(O('sine', 120), G(0.35), out); line(O('sine', 180), G(0.2), out); line(O('sine', 300), G(0.06), out); line(O('sine', 1920), G(0.012), out);
      tap(rig.noise, rat); tap(rig.slow, rd); rd.connect(rg.gain); line(rat, rg, out);
    } else { // bar: TABLES groups talking over each other, the room under them, a glass now and then
      const lp = B('lowpass', 3800, 0.7), rnd = rig.rnd, sr = c.sampleRate, rum = B('lowpass', 110, 0.7);
      // a slowly moving random level: the noise buffer played `hz` samples a second, the browser drawing straight lines between them
      const wander = (hz: number) => { const b = c.createBufferSource(); b.buffer = rig.noiseBuf; b.loop = true; b.playbackRate.value = hz / sr; b.start(0, rnd() * 1.9); N.push(b); this.bedSrc.push(b); return b; };
      const shape = (src: AudioNode, cv: Float32Array<ArrayBuffer>) => { const w = c.createWaveShaper(); w.curve = cv; N.push(w); src.connect(w); return w; };
      for (let v = 0; v < TABLES; v++) {
        const lo = B('bandpass', 260 + rnd() * 380, 4.5), hi = B('bandpass', 1100 + rnd() * 1100, 6), talk = G(0), run = G(0), syl = wander(13 + rnd() * 6), wl = G(380), wh = G(-520), loud = 0.5 + rnd() * 0.5;
        lo.detune.automationRate = hi.detune.automationRate = 'k-rate'; // the resonances move with the bursts; once per block is plenty and far cheaper than per sample
        tap(rig.noise, lo); tap(rig.noise, hi); line(lo, G(MURMUR * loud), talk); line(hi, G(MURMUR * 0.35 * loud), talk); line(talk, run, lp);
        shape(syl, TALK).connect(talk.gain); shape(wander(1 + rnd() * 0.8), RUN).connect(run.gain); line(syl, wl); wl.connect(lo.detune); line(syl, wh); wh.connect(hi.detune);
      }
      tap(rig.noise, rum); line(rum, G(0.9), out);
      // a glass: the moment a slow random level crosses a line is a step (two shapers in a row make it one sample sharp), and a step rings two narrow resonances
      const edge = shape(shape(wander(2.2), CLINK), STEP), ring = G(5 + rnd() * 3); for (const f of [2900 + rnd() * 500, 4600 + rnd() * 900]) line(edge, B('bandpass', f, 200), ring); line(ring, out);
      line(lp, out);
    }
    return (this.beds[kind] = out);
  }
  /** Per frame. Picks which emitters play four times a second, checks one emitter's line of sight per frame, moves gains and pans. */
  update(rig: Rig, bus: AudioNode, ear: Ear, occluded: Occl) {
    const N = HUM_SLOTS, pos = this.pos, lx = ear.x, ly = ear.y, lz = ear.z, rx = ear.rx, rz = ear.rz, gW = this.gWas, pW = this.pWas; if (!this.n && !this.g.length) return; // ear.t is read where a write happens, never up front (see Graph.flush)
    if (!this.g.length) for (let s = 0; s < N; s++) { const g = rig.ctx.createGain(), p = rig.ctx.createStereoPanner(); g.gain.value = 0; g.connect(p); p.connect(bus); this.g.push(g); this.gp.push(g.gain); this.pp.push(p.pan); }
    if (this.dirty || ear.t >= this.pickAt) {
      this.pickAt = ear.t + 0.25; this.dirty = false; let m = 0, worst = 0;
      for (let i = 0; i < this.n; i++) {
        const o = i * 4, R = HUM_RADIUS[pos[o + 3]], dx = pos[o] - lx, dy = pos[o + 1] - ly, dz = pos[o + 2] - lz, d2 = dx * dx + dy * dy + dz * dz; if (d2 >= R * R) continue;
        const k = 1 - Math.sqrt(d2) / R; if (m < N) { this.best[m] = i; this.bestK[m] = k; m++; } else if (k > this.bestK[worst]) { this.best[worst] = i; this.bestK[worst] = k; } else continue;
        if (m === N) { worst = 0; for (let j = 1; j < N; j++) if (this.bestK[j] < this.bestK[worst]) worst = j; }
      }
      // keep emitters that are already playing in their slot, free the rest, then seat the newcomers
      const st = ++this.stamp; for (let j = 0; j < m; j++) this.mark[this.best[j]] = st;
      for (let s = 0; s < N; s++) { const e = this.em[s]; if (e < 0) continue; if (e < this.n && this.mark[e] === st) this.mark[e] = -st; else { this.em[s] = -1; if (gW[s] !== 0) { gW[s] = 0; this.gp[s].setTargetAtTime(0, ear.t, 0.06); } } }
      for (let j = 0, s = 0; j < m; j++) {
        const e = this.best[j]; if (this.mark[e] !== st) continue; while (s < N && this.em[s] >= 0) s++; if (s === N) break;
        const kd = pos[e * 4 + 3]; if (this.kind[s] !== kd) { if (this.kind[s] >= 0) this.beds[this.kind[s]]!.disconnect(this.g[s]); this.bed(rig, kd).connect(this.g[s]); this.kind[s] = kd; } this.em[s] = e; this.occ[s] = 1;
      }
    }
    this.rr = (this.rr + 1) % N;
    for (let s = 0; s < N; s++) {
      const e = this.em[s]; if (e < 0) continue; const o = e * 4, R = HUM_RADIUS[pos[o + 3]], dx = pos[o] - lx, dy = pos[o + 1] - ly, dz = pos[o + 2] - lz, d = Math.sqrt(dx * dx + dy * dy + dz * dz), k = Math.max(0, 1 - d / R), hd = Math.sqrt(dx * dx + dz * dz);
      if (s === this.rr) this.occ[s] = d > 2 && occluded(pos[o], pos[o + 1], pos[o + 2]) ? 0.3 : 1;
      const gv = k * k * HUM_LEVEL[pos[o + 3]] * this.occ[s], pv = hd > 0.05 ? Math.max(-1, Math.min(1, ((dx * rx + dz * rz) / hd) * Math.min(1, hd / 0.5))) : 0;
      if (!(Math.abs(gv - gW[s]) <= 1e-5 + gv * MOVED)) { gW[s] = gv; paramStats.writes++; this.gp[s].setTargetAtTime(gv, ear.t, 0.08); }
      if (!(Math.abs(pv - pW[s]) <= 0.004)) { pW[s] = pv; paramStats.writes++; this.pp[s].setTargetAtTime(pv, ear.t, 0.08); }
    }
  }
}

/** Drunk: a slow, seasick pair of beating tones swaying left and right under everything. Subtle on purpose. */
export class DrunkBed extends Graph {
  constructor(rig: Rig, bus: AudioNode) {
    super(rig); const lp = this.B('lowpass', 420, 0.7), g = this.G(), pan = rig.ctx.createStereoPanner(), sway = this.O('sine', 0.31), sd = this.G(0.7), trem = this.G(0.75), td = this.G(0.25); this.nodes.push(pan);
    for (const [f, a] of [[98, 0.5], [98.9, 0.5], [146.2, 0.3], [147.5, 0.3], [196.6, 0.12]] as const) line(this.O('triangle', f), this.G(a), lp); line(sway, sd); sd.connect(pan.pan); this.tap(rig.drift, td); td.connect(trem.gain); line(lp, trem, g, pan, bus); this.P(0, g.gain); this.slow = 0; this.outs.push(g.gain);
  }
  /** The owner only calls this when the amount has changed. */
  set(t: number, amount: number) { this.wt = t; this.q[0] = 0.1 * amount; this.flush(); }
}
