/**
 * All sound is synthesised with the Web Audio API (no audio files to license or download).
 * Tactical model: every sound has an audible radius in metres. Gain falls off with distance inside that radius,
 * the stereo pan comes from where the source is relative to the camera, and sources behind buildings are
 * muffled (low-pass + quieter) using the same ray test the game uses for bullets.
 * The context is created on the first user gesture, as mobile browsers require.
 */
import { settings, onSettings } from '../config/settings';

export type OcclusionFn = (x: number, y: number, z: number) => boolean;
interface Loop { src: AudioNode[]; gain: GainNode; pan: StereoPannerNode; lp: BiquadFilterNode; osc?: OscillatorNode; osc2?: OscillatorNode; tyreGain?: GainNode; engGain?: GainNode; occl: number; occlAt: number }

export class GameAudio {
  ctx: AudioContext | null = null;
  private master!: GainNode; private sfx!: GainNode; private eng!: GainNode; private amb!: GainNode; private noise!: AudioBuffer;
  private lx = 0; private ly = 0; private lz = 0; private rx = 1; private rz = 0;
  private loops = new Map<number, Loop>();
  occluded: OcclusionFn = () => false;

  /** Call from a click / touch handler. Safe to call repeatedly. */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext; if (!AC) return;
    const ctx = new AC(); this.ctx = ctx;
    this.master = ctx.createGain(); const comp = ctx.createDynamicsCompressor(); this.master.connect(comp); comp.connect(ctx.destination);
    this.sfx = ctx.createGain(); this.eng = ctx.createGain(); this.amb = ctx.createGain(); this.sfx.connect(this.master); this.eng.connect(this.master); this.amb.connect(this.master);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.applyVolumes(); onSettings(() => this.applyVolumes());
    // night ambience: a very quiet wind bed
    const n = ctx.createBufferSource(); n.buffer = this.noise; n.loop = true; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 260; const g = ctx.createGain(); g.gain.value = 0.05;
    n.connect(f); f.connect(g); g.connect(this.amb); n.start();
    void ctx.resume();
  }
  private applyVolumes() { if (!this.ctx) return; this.master.gain.value = settings.master; this.sfx.gain.value = settings.sfx; this.eng.gain.value = settings.engine; this.amb.gain.value = settings.ambience; }
  setListener(x: number, y: number, z: number, rightX: number, rightZ: number) { this.lx = x; this.ly = y; this.lz = z; this.rx = rightX; this.rz = rightZ; }

  /** distance/direction model shared by one-shots and loops */
  private spatial(x: number, y: number, z: number, radius: number) {
    const dx = x - this.lx, dy = y - this.ly, dz = z - this.lz; const d = Math.hypot(dx, dy, dz);
    const k = Math.max(0, 1 - d / radius); const hd = Math.hypot(dx, dz);
    return { gain: k * k, pan: hd > 0.05 ? Math.max(-1, Math.min(1, ((dx * this.rx + dz * this.rz) / hd) * Math.min(1, hd / 0.5))) : 0, d, far: 1 - k };
  }
  private voice(x: number, y: number, z: number, radius: number, vol: number, checkOccl = true) {
    const ctx = this.ctx; if (!ctx || ctx.state !== 'running') return null;
    const s = this.spatial(x, y, z, radius); if (s.gain <= 0.0005) return null;
    const occ = checkOccl && s.d > 2 && this.occluded(x, y, z);
    const g = ctx.createGain(); g.gain.value = vol * s.gain * (occ ? 0.45 : 1);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = (occ ? 900 : 16000) * (1 - s.far * 0.75) + 300;
    const pan = ctx.createStereoPanner(); pan.pan.value = s.pan;
    lp.connect(g); g.connect(pan); pan.connect(this.sfx);
    return { ctx, out: lp, t: ctx.currentTime };
  }
  private burst(v: { ctx: AudioContext; out: AudioNode; t: number }, dur: number, type: BiquadFilterType, f0: number, f1: number, gain: number, q = 1, delay = 0) {
    const src = v.ctx.createBufferSource(); src.buffer = this.noise; src.loop = true; const f = v.ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    const t = v.t + delay; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = v.ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(v.out); src.start(t, Math.random()); src.stop(t + dur + 0.02);
  }
  private tone(v: { ctx: AudioContext; out: AudioNode; t: number }, type: OscillatorType, f0: number, f1: number, dur: number, gain: number, delay = 0) {
    const o = v.ctx.createOscillator(); o.type = type; const t = v.t + delay; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = v.ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(v.out); o.start(t); o.stop(t + dur + 0.02);
  }

  shot(weapon: string, x: number, y: number, z: number, radius: number) {
    const v = this.voice(x, y, z, radius, 0.9); if (!v) return;
    if (weapon === 'sniper') { this.burst(v, 0.5, 'lowpass', 5000, 200, 1); this.tone(v, 'sine', 140, 40, 0.45, 0.9); }
    else if (weapon === 'rifle') { this.burst(v, 0.2, 'lowpass', 4200, 400, 0.9); this.tone(v, 'triangle', 190, 60, 0.14, 0.6); }
    else if (weapon === 'smg') { this.burst(v, 0.1, 'bandpass', 2600, 900, 0.8, 0.8); this.tone(v, 'square', 260, 110, 0.06, 0.2); }
    else if (weapon === 'rocket') { this.burst(v, 0.9, 'bandpass', 500, 2600, 0.8, 0.7); this.tone(v, 'sawtooth', 90, 50, 0.4, 0.4); }
    else { this.burst(v, 0.15, 'lowpass', 3600, 500, 0.9); this.tone(v, 'triangle', 240, 80, 0.1, 0.5); }
  }
  explosion(x: number, y: number, z: number, radius: number) { const v = this.voice(x, y, z, radius, 1.2); if (!v) return; this.burst(v, 1.4, 'lowpass', 1800, 60, 1.2); this.tone(v, 'sine', 90, 28, 1.0, 1.1); this.burst(v, 0.25, 'highpass', 2000, 6000, 0.3); }
  destruction(x: number, y: number, z: number, radius: number, size: number) {
    const v = this.voice(x, y, z, radius, 1.2); if (!v) return; const d = 1.8 + Math.min(2.5, size * 0.02);
    this.burst(v, d, 'lowpass', 900, 50, 1.2); this.tone(v, 'sine', 55, 24, d, 0.9);
    for (let i = 0; i < 9; i++) this.burst(v, 0.12 + Math.random() * 0.2, 'bandpass', 500 + Math.random() * 2500, 200, 0.5, 2, 0.1 + Math.random() * d); // cracks + falling rubble
  }
  footstep(x: number, y: number, z: number, radius: number, size: number, gravel: boolean) {
    const v = this.voice(x, y, z, radius, 0.5, false); if (!v) return;
    if (size > 6) { this.tone(v, 'sine', 70, 30, 0.35, 1.2); this.burst(v, 0.3, 'lowpass', 400, 60, 1); } // giant stomp
    else if (gravel) this.burst(v, 0.09, 'bandpass', 3200, 1400, 0.35, 1.5); else this.burst(v, 0.05, 'lowpass', 700, 200, 0.5);
  }
  blade(x: number, y: number, z: number, radius: number, hit: boolean) { const v = this.voice(x, y, z, radius, 0.6); if (!v) return; this.burst(v, 0.18, 'bandpass', 900, 5200, 0.6, 3); if (hit) this.burst(v, 0.08, 'lowpass', 1500, 300, 0.9, 1, 0.08); }
  impact(x: number, y: number, z: number, radius: number) { const v = this.voice(x, y, z, radius, 0.35); if (v) this.burst(v, 0.05, 'bandpass', 3000, 900, 0.7, 2); }
  reload(x: number, y: number, z: number, radius: number) { const v = this.voice(x, y, z, radius, 0.5); if (!v) return; this.burst(v, 0.03, 'bandpass', 2400, 1800, 0.8, 4); this.burst(v, 0.04, 'bandpass', 1500, 1100, 0.9, 4, 0.22); }
  door(x: number, y: number, z: number) { const v = this.voice(x, y, z, 25, 0.7); if (v) { this.burst(v, 0.12, 'lowpass', 500, 90, 1); this.tone(v, 'sine', 110, 60, 0.1, 0.5); } }
  ignition(x: number, y: number, z: number, on: boolean) {
    const v = this.voice(x, y, z, 40, 0.6); if (!v) return;
    if (on) { for (let i = 0; i < 4; i++) this.tone(v, 'sawtooth', 70 + i * 6, 95 + i * 6, 0.09, 0.5, i * 0.1); this.tone(v, 'sawtooth', 60, 110, 0.35, 0.6, 0.42); } else this.tone(v, 'sawtooth', 90, 30, 0.5, 0.5);
  }
  // ---- interface sounds (not positional)
  private ui() { const ctx = this.ctx; if (!ctx || ctx.state !== 'running') return null; const g = ctx.createGain(); g.gain.value = 0.5; g.connect(this.sfx); return { ctx, out: g as AudioNode, t: ctx.currentTime }; }
  click() { const v = this.ui(); if (v) this.burst(v, 0.03, 'bandpass', 2000, 1500, 0.5, 5); }
  empty() { const v = this.ui(); if (v) this.burst(v, 0.025, 'bandpass', 3500, 2500, 0.6, 6); }
  pickup() { const v = this.ui(); if (v) { this.tone(v, 'triangle', 660, 660, 0.08, 0.4); this.tone(v, 'triangle', 990, 990, 0.12, 0.4, 0.08); } }
  heal() { const v = this.ui(); if (v) [440, 554, 659, 880].forEach((f, i) => this.tone(v, 'sine', f, f, 0.12, 0.35, i * 0.07)); }
  hitmarker() { const v = this.ui(); if (v) this.tone(v, 'square', 1400, 1100, 0.04, 0.2); }
  hurt() { const v = this.ui(); if (v) this.tone(v, 'sawtooth', 220, 90, 0.16, 0.45); }
  grow() { const v = this.ui(); if (v) { this.tone(v, 'sawtooth', 110, 660, 0.7, 0.4); this.tone(v, 'square', 220, 1320, 0.7, 0.15); this.tone(v, 'sine', 660, 880, 0.3, 0.4, 0.7); } }
  death() { const v = this.ui(); if (v) { this.tone(v, 'triangle', 500, 120, 0.5, 0.5); this.tone(v, 'triangle', 380, 90, 0.5, 0.4, 0.12); } }
  victory() { const v = this.ui(); if (v) [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => this.tone(v, 'triangle', f, f, 0.25, 0.45, i * 0.16)); }

  /** Continuous taxi sound. radius comes from the speed -> audibility curve in the shared config. */
  engine(id: number, x: number, y: number, z: number, speed: number, engineOn: boolean, radius: number, own: boolean) {
    const ctx = this.ctx; if (!ctx || ctx.state !== 'running') return;
    const moving = Math.abs(speed) > 0.15;
    let L = this.loops.get(id);
    if (!engineOn && !moving) { if (L) { L.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.08); } return; }
    if (!L) {
      const gain = ctx.createGain(); gain.gain.value = 0; const pan = ctx.createStereoPanner(); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1200;
      const osc = ctx.createOscillator(); osc.type = 'sawtooth'; const osc2 = ctx.createOscillator(); osc2.type = 'square'; const engGain = ctx.createGain(); const g2 = ctx.createGain(); g2.gain.value = 0.35;
      osc.connect(engGain); osc2.connect(g2); g2.connect(engGain); engGain.connect(lp);
      const n = ctx.createBufferSource(); n.buffer = this.noise; n.loop = true; const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 0.6; const tyreGain = ctx.createGain(); tyreGain.gain.value = 0;
      n.connect(bp); bp.connect(tyreGain); tyreGain.connect(lp); lp.connect(gain); gain.connect(pan); pan.connect(this.eng);
      osc.start(); osc2.start(); n.start();
      L = { src: [osc, osc2, n], gain, pan, lp, osc, osc2, tyreGain, engGain, occl: 1, occlAt: 0 }; this.loops.set(id, L);
    }
    const s = this.spatial(x, y, z, Math.max(radius, 1)); const t = ctx.currentTime; const a = Math.abs(speed);
    if (!own && t > L.occlAt) { L.occlAt = t + 0.25; L.occl = s.d > 3 && this.occluded(x, y, z) ? 0.4 : 1; }
    const f = 42 + a * 2.6; L.osc!.frequency.setTargetAtTime(f, t, 0.05); L.osc2!.frequency.setTargetAtTime(f * 0.5, t, 0.05);
    L.engGain!.gain.setTargetAtTime(engineOn ? 0.22 + Math.min(0.5, a / 60) : 0, t, 0.05);
    L.tyreGain!.gain.setTargetAtTime(Math.min(0.9, a < 3 ? a * 0.05 : 0.15 + a / 70), t, 0.05); // soft gravel crunch at a crawl -> road roar at speed
    L.lp.frequency.setTargetAtTime((400 + a * 60) * (own ? 1 : L.occl < 1 ? 0.5 : 1) * (1 - s.far * 0.6) + 150, t, 0.1);
    L.gain.gain.setTargetAtTime((own ? 0.5 : 1) * s.gain * L.occl * 0.8, t, 0.06); L.pan.pan.setTargetAtTime(own ? 0 : s.pan, t, 0.06);
  }
  stopAll() { for (const L of this.loops.values()) { L.gain.disconnect(); for (const s of L.src) try { (s as OscillatorNode).stop(); } catch { /* already stopped */ } } this.loops.clear(); }
}
export const audio = new GameAudio();
