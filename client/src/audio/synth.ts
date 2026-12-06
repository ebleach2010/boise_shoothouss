/**
 * Synthesis building blocks. Everything works on a BaseAudioContext, so the exact same code plays live in the game
 * and renders offline in tools/audio/render.mjs. A Kit is one playing voice: where it connects, when it starts and
 * how the emitter's size bends pitch and time. Recipes (oneshots.ts) are written for a 1.7 m human; the kit scales
 * every frequency by `p` and every time by `d`, so a giant's version of any sound is lower and slower for free.
 */
export type Rnd = () => number;
/**
 * Small seeded generator, so an offline render repeats: same recipe, same seed, same sound. "Same" is to within one 16-bit
 * step, not bit for bit: two renders of one sound in Chromium differ in a few samples by a single LSB (measured: 70 of 126
 * files, never more than 1 LSB). That is why tools/audio/render.mjs compares against its reference with tolerances.
 */
export const mulberry = (seed: number): Rnd => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
/** Not-a-number comes out as `lo`: a recipe must never hand NaN to the browser. */
export const clamp = (v: number, lo: number, hi: number) => (v > lo ? (v < hi ? v : hi) : lo);

export interface Kit {
  ctx: BaseAudioContext; out: AudioNode; noise: AudioBuffer; rnd: Rnd;
  t: number;      // start time (context clock); already includes the speed-of-sound delay
  s: number;      // emitter height / 1.7 m
  p: number;      // pitch factor from s
  d: number;      // time factor from s
  f: number;      // strength 0..1 (impact energy, effort)
  rate: number;   // free parameter (heartbeat bpm)
  v: number;      // variant
  end: number;    // latest stop time scheduled so far: the voice pool frees the slot then
  srcs: AudioScheduledSourceNode[]; // everything that must be stopped to cut the voice off
}
/** A 300 m giant (s = 176) plays 2.2 octaves down and 3x slower; a six-inch player (s = 0.09) an octave up and nearly 2x faster. */
export const pitchFor = (s: number) => clamp(Math.pow(s, -0.3), 0.2, 2.4);
export const timeFor = (s: number) => clamp(Math.pow(s, 0.22), 0.6, 3.2);

export function makeNoise(ctx: BaseAudioContext, rnd: Rnd): AudioBuffer { const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1; return b; }

const at = (k: Kit, s: number) => k.t + s * k.d;
function track(k: Kit, s: AudioScheduledSourceNode, t1: number) { s.stop(t1); k.srcs.push(s); if (t1 > k.end) k.end = t1; }
/**
 * White noise through a filter is much quieter than the raw noise (a Q 5 band at 700 Hz keeps 1% of the power), so
 * the level-based helpers below multiply by this to make `level` mean roughly "peak amplitude of what comes out".
 */
const makeup = (type: BiquadFilterType, f: number, q: number) => { const bw = type === 'bandpass' ? 1.57 * f / Math.max(q, 0.3) : type === 'highpass' ? Math.max(2000, 22000 - f) : 1.2 * f; return Math.min(16, 0.58 / Math.sqrt(Math.min(1, bw / 24000))); };

// ---- sources and stages
export function noise(k: Kit, t: number, dur: number): AudioBufferSourceNode {
  const s = k.ctx.createBufferSource(); s.buffer = k.noise; s.loop = true; const t0 = at(k, t); s.start(t0, k.rnd() * 1.9); track(k, s, t0 + dur * k.d + 0.02); return s;
}
/** Oscillator gliding f0 -> f1. Audio-rate pitches never go below 24 Hz: under that a giant's boom is only cone flap. */
export function osc(k: Kit, t: number, dur: number, wave: OscillatorType, f0: number, f1 = f0): OscillatorNode {
  const o = k.ctx.createOscillator(); o.type = wave; const t0 = at(k, t); o.frequency.setValueAtTime(Math.max(24, f0 * k.p), t0);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(24, f1 * k.p), t0 + dur * k.d);
  o.start(t0); track(k, o, t0 + dur * k.d + 0.02); return o;
}
export function bq(k: Kit, type: BiquadFilterType, f: number, q = 1): BiquadFilterNode { const b = k.ctx.createBiquadFilter(); b.type = type; b.frequency.value = clamp(f * k.p, 20, 20000); b.Q.value = q; return b; }
const glide = (k: Kit, p: AudioParam, t: number, dur: number, f0: number, f1: number, fm = 0, pk = 0.5) => {
  const t0 = at(k, t), c = (f: number) => clamp(f * k.p, 20, 20000); p.setValueAtTime(c(f0), t0);
  if (fm) { p.exponentialRampToValueAtTime(c(fm), t0 + dur * k.d * pk); p.exponentialRampToValueAtTime(c(f1), t0 + dur * k.d); } else if (f1 !== f0) p.exponentialRampToValueAtTime(c(f1), t0 + dur * k.d);
};
/** Struck: fast attack, exponential decay to silence at `dur`. `hold` (fraction of dur) keeps it at full level first: a blast of air rather than a tap. */
export function perc(k: Kit, t: number, dur: number, gain: number, atk = 0.004, hold = 0): GainNode {
  const g = k.ctx.createGain(), t0 = at(k, t), D = dur * k.d, a = Math.min(atk * k.d, D * 0.4), v = Math.max(0.0001, gain); g.gain.value = 0;
  g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(v, t0 + a); if (hold > 0) g.gain.setValueAtTime(v, t0 + a + hold * (D - a)); g.gain.exponentialRampToValueAtTime(0.0001, t0 + D); return g;
}
/** Swell: smooth rise to the peak at `pk` (fraction of dur) and smooth fall. Whooshes, breaths, cloth. */
export function swell(k: Kit, t: number, dur: number, gain: number, pk = 0.4): GainNode {
  const g = k.ctx.createGain(), c = new Float32Array(32); g.gain.value = 0;
  for (let i = 0; i < 32; i++) { const x = i / 31, u = x < pk ? 0.5 * x / pk : 0.5 + 0.5 * (x - pk) / (1 - pk), s = Math.sin(Math.PI * u); c[i] = gain * s * s; }
  g.gain.setValueCurveAtTime(c, at(k, t), dur * k.d); return g;
}
/** Held: flat with short fades (horns, hums inside a one-shot). */
export function hold(k: Kit, t: number, dur: number, gain: number, a = 0.01, r = 0.03): GainNode {
  const g = k.ctx.createGain(), t0 = at(k, t), t1 = t0 + dur * k.d; g.gain.value = 0;
  g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(gain, t0 + a * k.d); g.gain.setValueAtTime(gain, t1 - r * k.d); g.gain.linearRampToValueAtTime(0, t1); return g;
}
/** Connect in a row; returns the last node. */
export function ch<T extends AudioNode>(...n: [...AudioNode[], T]): T { for (let i = 0; i + 1 < n.length; i++) n[i].connect(n[i + 1]); return n[n.length - 1] as T; }
/**
 * Tremolo stage: gain wobbles between 1 - depth and 1 at r0 -> r1 Hz. This is what turns a smooth noise into a
 * flutter, a ratchet, a rasp or a rolling rattle. Already connected to `dst`; feed it.
 */
export function am(k: Kit, t: number, dur: number, wave: OscillatorType, r0: number, r1: number, depth: number, dst: AudioNode = k.out): GainNode {
  const g = k.ctx.createGain(), d = k.ctx.createGain(), o = k.ctx.createOscillator(), t0 = at(k, t); g.gain.value = 1 - depth / 2; d.gain.value = depth / 2; o.type = wave;
  o.frequency.setValueAtTime(r0 / k.d, t0); if (r1 !== r0) o.frequency.exponentialRampToValueAtTime(Math.max(0.05, r1 / k.d), t0 + dur * k.d);
  o.connect(d); d.connect(g.gain); g.connect(dst); o.start(t0); track(k, o, t0 + dur * k.d + 0.02); return g;
}
/** Pitch wobble on an oscillator or filter frequency, `depth` in Hz at human scale. */
export function vib(k: Kit, p: AudioParam, t: number, dur: number, wave: OscillatorType, r0: number, r1: number, depth: number) {
  const d = k.ctx.createGain(), o = k.ctx.createOscillator(), t0 = at(k, t); d.gain.value = depth * k.p; o.type = wave;
  o.frequency.setValueAtTime(r0 / k.d, t0); if (r1 !== r0) o.frequency.exponentialRampToValueAtTime(Math.max(0.05, r1 / k.d), t0 + dur * k.d);
  o.connect(d); d.connect(p); o.start(t0); track(k, o, t0 + dur * k.d + 0.02);
}
/** Parallel resonances (f, q, gain triples): a mouth, a wooden box, a horn bell. Returns the input to feed. */
export function bank(k: Kit, spec: readonly number[], dst: AudioNode = k.out): GainNode {
  const inp = k.ctx.createGain();
  for (let i = 0; i < spec.length; i += 3) { const g = k.ctx.createGain(); g.gain.value = spec[i + 2]; ch(inp, bq(k, 'bandpass', spec[i], spec[i + 1]), g, dst); }
  return inp;
}

// ---- the two primitives of the first version of this library: gains are raw, kept so the old sounds stay as they were
export function burst(k: Kit, t: number, dur: number, type: BiquadFilterType, f0: number, f1: number, gain: number, q = 1, dst: AudioNode = k.out) {
  const f = bq(k, type, f0, q); glide(k, f.frequency, t, dur, f0, Math.max(20 / k.p, f1)); ch(noise(k, t, dur), f, perc(k, t, dur, gain), dst);
}
export function tone(k: Kit, t: number, dur: number, wave: OscillatorType, f0: number, f1: number, gain: number, atk = 0.008, dst: AudioNode = k.out) {
  ch(osc(k, t, dur, wave, f0, f1), perc(k, t, dur, gain, atk), dst);
}

// ---- level-based primitives
/** Struck noise: the filter sweeps f0 -> f1 while the level dies away. */
export function hit(k: Kit, t: number, dur: number, type: BiquadFilterType, f0: number, f1: number, level: number, q = 1, atk = 0.003, dst: AudioNode = k.out) {
  const f = bq(k, type, f0, q); glide(k, f.frequency, t, dur, f0, f1); ch(noise(k, t, dur), f, perc(k, t, dur, level * makeup(type, f0 * k.p, q), atk), dst);
}
/** Swelling noise: the filter goes f0 -> fm at the loudest point -> f1. */
export function whoosh(k: Kit, t: number, dur: number, type: BiquadFilterType, f0: number, fm: number, f1: number, level: number, q = 1, pk = 0.4, dst: AudioNode = k.out) {
  const f = bq(k, type, f0, q); glide(k, f.frequency, t, dur, f0, f1, fm, pk); ch(noise(k, t, dur), f, swell(k, t, dur, level * makeup(type, fm * k.p, q), pk), dst);
}
/** Swelling tone gliding f0 -> f1. */
export function sing(k: Kit, t: number, dur: number, wave: OscillatorType, f0: number, f1: number, level: number, pk = 0.4, dst: AudioNode = k.out) {
  ch(osc(k, t, dur, wave, f0, f1), swell(k, t, dur, level, pk), dst);
}
const ONE = [0, 1];
/**
 * A struck rigid object: one sine per vibration mode, higher modes quieter and shorter. `hits` (time, strength pairs)
 * strikes the same object again and again, each strike exciting the modes by a different amount as a real bounce does,
 * which is the difference between a clatter and a row of identical beeps.
 */
export function modes(k: Kit, t: number, fs: readonly number[], decay: number, level: number, hits: readonly number[] = ONE, dst: AudioNode = k.out) {
  const n = hits.length >> 1, t0 = at(k, t), first = t0 + hits[0] * k.d;
  for (let i = 0; i < fs.length; i++) {
    const tau = (decay * k.d) / (1 + i * 0.45), w = level / (1 + i * 0.5), o = k.ctx.createOscillator(), g = k.ctx.createGain(); let te = first;
    o.frequency.value = clamp(fs[i] * k.p * (1 + (k.rnd() - 0.5) * 0.016), 24, 20000); g.gain.value = 0; g.gain.setValueAtTime(0.0001, first);
    for (let h = 0; h < n; h++) {
      const th = t0 + hits[h * 2] * k.d, a = Math.max(0.0002, w * hits[h * 2 + 1] * (n > 1 ? 0.5 + k.rnd() : 1)); te = h + 1 < n ? t0 + hits[h * 2 + 2] * k.d : th + tau * 6.5;
      g.gain.linearRampToValueAtTime(a, th + 0.0012); g.gain.exponentialRampToValueAtTime(Math.max(0.0001, a * Math.exp(-(te - th - 0.0012) / tau)), te);
    }
    ch(o, g, dst); o.start(first); track(k, o, te + 0.02);
  }
}
/** A train of short noise ticks through one filter (ratchets, crackle, contact clicks). `hits` = time, strength pairs in time order. */
export function ticks(k: Kit, t: number, hits: readonly number[], len: number, type: BiquadFilterType, f: number, q: number, level: number, dst: AudioNode = k.out) {
  const n = hits.length >> 1; if (!n) return; const g = k.ctx.createGain(), t0 = at(k, t), peak = level * makeup(type, f * k.p, q); g.gain.value = 0;
  for (let h = 0; h < n; h++) {
    const th = t0 + hits[h * 2] * k.d, L = Math.min(len * k.d, h + 1 < n ? (hits[h * 2 + 2] - hits[h * 2]) * k.d * 0.92 : 1); if (L < 0.0012) continue;
    g.gain.setValueAtTime(0.0001, th); g.gain.linearRampToValueAtTime(Math.max(0.0002, peak * hits[h * 2 + 1]), th + Math.min(0.0008, L * 0.3)); g.gain.exponentialRampToValueAtTime(0.0001, th + L);
  }
  ch(noise(k, t + hits[0], hits[(n - 1) * 2] - hits[0] + len), bq(k, type, f, q), g, dst);
}
/** n random (time, strength) pairs between t0 and t1 in time order; `fade` thins the strength toward the end. */
export function scatter(k: Kit, n: number, t0: number, t1: number, g0 = 0.3, g1 = 1, fade = 0): number[] {
  const ts: number[] = [], o: number[] = []; for (let i = 0; i < n; i++) ts.push(t0 + k.rnd() * (t1 - t0)); ts.sort((a, b) => a - b);
  for (const t of ts) o.push(t, (g0 + k.rnd() * (g1 - g0)) * (1 - fade * (t - t0) / Math.max(1e-6, t1 - t0))); return o;
}
/** A dropped object bouncing: every gap is `ratio` of the one before, every hit `loss` of the one before. */
export function bounces(k: Kit, n: number, gap: number, ratio: number, loss = ratio): number[] {
  const o: number[] = []; let t = 0, a = 1; for (let i = 0; i < n; i++) { o.push(t, a); t += gap * (0.88 + k.rnd() * 0.24); gap *= ratio; a *= loss; } return o;
}
