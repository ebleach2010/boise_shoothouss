/**
 * Renders the real audio engine into a buffer instead of the speakers, for the audition page and for
 * tools/audio/render.mjs (the "proof without ears"). Nothing here synthesises anything: it builds a GameAudio on an
 * OfflineAudioContext and calls the same play() / vehicle() / heli() the game calls, through the same buses,
 * compressor and limiter, with every volume slider at 1. Continuous voices are driven the way the game drives them:
 * the render is paused 60 times per second of audio and the per-frame calls are made.
 * What comes back is the finished mix AND two numbers taken in front of the protection: the loudest sample that went
 * into the compressor, and how far the compressor pulled down. After the limiter every sound peaks under 0.98 whatever
 * it is, so a sound that is far too loud can only be seen there.
 */
import { GameAudio, SOUNDS, SOUND_NAMES, MAX_VOICES, type SoundName, type PlayOpts, type VehicleSound, type HeliSound, type HumKind } from './Audio';
import { timeFor, clamp } from './synth';
import { paramStats } from './loops';

/** l, r: what reaches the speakers. pre: loudest sample into the compressor. red: deepest compressor reduction in dB (0 or below), read once a frame from SETTLE on. */
export interface Rendered { sr: number; seconds: number; l: Float32Array; r: Float32Array; wallMs: number; pre: number; red: number }
type Frame = (a: GameAudio, t: number) => void;
const SR = 48000, EAR = 1.6;
/**
 * Chrome's compressor lets a new context through at full level after 0.2 s, but its reduction meter starts at -14 dB and
 * needs 1.5 s to come back to 0 (measured: -6.8 dB at 0.3 s, -0.4 at 1.2 s, -0.1 at 1.6 s). The game's context has been
 * running for minutes, so one-shots start after LEAD and the meter is not believed before SETTLE.
 */
const LEAD = 1.5, SETTLE = 1.2;
const mixer = (off: OfflineAudioContext, seed: number, tap = false) => { const a = new GameAudio(); a.attach(off, { offline: true, seed, wind: false, tap }); a.setListener(0, EAR, 0, 1, 0); return a; };

/** from: first frame (the frames before a one-shot starts are not needed). every: seconds between frames, 1/60 unless a slow machine is being played. tap: false = two channels, no measuring (for timing the mixer itself). */
async function run(seconds: number, setup: (a: GameAudio) => void, frame?: Frame, o: { seed?: number; from?: number; every?: number; tap?: boolean } = {}): Promise<Rendered> {
  const tap = o.tap !== false, off = new OfflineAudioContext(tap ? 4 : 2, Math.ceil(seconds * SR), SR), a = mixer(off, o.seed ?? 7, tap), step = o.every ?? 1 / 60; let red = 0, pre = 0;
  setup(a);
  if (frame) for (let t = Math.max(step, o.from ?? 0); t < seconds - 0.02; t += step) void off.suspend(t).then(() => { frame(a, t); a.setListener(0, EAR, 0, 1, 0); if (t >= SETTLE) red = Math.min(red, a.debug().reduction); void off.resume(); });
  const t0 = performance.now(), b = await off.startRendering(), wallMs = performance.now() - t0;
  if (tap) { const p = b.getChannelData(2), q = b.getChannelData(3); for (let i = 0; i < p.length; i++) { const v = Math.abs(p[i]), w = Math.abs(q[i]); if (v > pre) pre = v; if (w > pre) pre = w; } }
  return { sr: SR, seconds, l: b.getChannelData(0), r: b.getChannelData(1), wallMs, pre, red };
}
const rms = (x: Float32Array, t0: number, t1: number) => { const i0 = Math.max(0, Math.floor(t0 * SR)), i1 = Math.min(x.length, Math.floor(t1 * SR)); let s = 0; for (let i = i0; i < i1; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, i1 - i0)); };
const peakOf = (r: Rendered, t0: number, t1: number) => { let p = 0; for (let i = Math.max(0, Math.floor(t0 * SR)); i < Math.min(r.l.length, t1 * SR); i++) p = Math.max(p, Math.abs(r.l[i]), Math.abs(r.r[i])); return p; };
const bad = (r: Rendered) => { let n = 0; for (let i = 0; i < r.l.length; i++) if (!Number.isFinite(r.l[i]) || !Number.isFinite(r.r[i])) n++; return n; };
const dB = (v: number) => (v > 0 ? 20 * Math.log10(v) : -200);

/** One catalogue sound, `distance` metres straight ahead of the listener (default 1 m: full level, no pan). */
export function renderOneShot(name: SoundName, o: PlayOpts & { distance?: number; seconds?: number } = {}): Promise<Rendered> {
  const def = SOUNDS[name], d = o.distance ?? 1, secs = o.seconds ?? def.durationS * (def.fixed ? 1 : timeFor(o.scale ?? 1)) * 1.3 + 0.45 + d / 343; let done = false;
  return run(secs + LEAD, () => {}, (a, t) => { if (!done && t >= LEAD) { done = true; a.play(name, def.radius > 0 ? { ...o, x: 0, y: EAR, z: -d } : o); } }, { from: LEAD - 2 / 60 });
}

const car = (kind: 'car' | 'moto'): VehicleSound => ({ kind, x: 0, y: 0.8, z: -6, rpm: 0, load: 0, throttle: 0, slip: 0, rumble: 0, speed: 0, on: true, radius: 90, own: false });
const heli = (): HeliSound => ({ x: 0, y: EAR, z: 0, spool: 0, load: 0.3, bank: 0, cabin: 0, lowRotor: false, radius: 1600, own: true });
const tri = (t: number, len: number) => clamp(1 - Math.abs((2 * t) / len - 1), 0, 1); // 0 -> 1 -> 0 over len
/** A taxi flat out `z` metres ahead, and a helicopter at full power `y` metres up: the loudest a vehicle gets. */
const flat = (kind: 'car' | 'moto' = 'car', z = -6): VehicleSound => ({ ...car(kind), z, rpm: 0.9, load: 1, throttle: 1, speed: 30, radius: 400 });
const above = (y: number, own = false): HeliSound => ({ ...heli(), y, spool: 1, load: 0.9, bank: 0.6, own });
function revs(kind: 'car' | 'moto'): Frame { const s = car(kind); return (a, t) => { const on = t > 1 && t < 4; s.rpm = t < 4 ? clamp((t - 1) / 3, 0, 1) : Math.max(0, 1 - (t - 4) / 1.5); s.throttle = on ? 1 : 0; s.load = on ? 0.8 : 0.05; s.speed = s.rpm * 30; a.vehicle(1, s); }; }

/** Parameter sweeps of the continuous voices. Each entry is a factory so two renders never share state. */
export const SWEEPS: Record<string, { seconds: number; note: string; fft?: number; limit?: { peak?: number; red?: number }; make: () => { setup?: (a: GameAudio) => void; frame: Frame } }> = {
  // Vehicles with no one-shot anywhere. These are the renders that fail when a vehicle alone leans on the master compressor
  // (tools/audio/render.mjs: more than 3 dB down, or a sample past 0.7, on any sweep). A helicopter used to hold it 10 dB down.
  // `limit` is for the few sweeps that are more than one continuous voice: a whole scene, or a one-shot played over and over.
  carPlusHeli: { seconds: 5, note: 'nothing else playing: taxi flat out 6 m away under a helicopter 30 m up', make: () => { const c = flat(), h = above(30); return { frame: (a) => { a.vehicle(1, c); a.heli(1, h); } }; } },
  ownHeliCabin: { seconds: 4, fft: 1024, note: 'inside your own helicopter: full power, banking, cabin view', make: () => { const h = above(EAR, true); h.cabin = 1; return { frame: (a) => a.heli(1, h) }; } },
  everyVehicle: { seconds: 5, limit: { red: 4 }, note: 'every vehicle voice there is: six cars and motorcycles 6 to 11 m away, helicopters 30 and 60 m up', make: () => { const cs = [0, 1, 2, 3, 4, 5].map((i) => ({ ...flat(i % 2 ? 'moto' : 'car', -6 - i), x: i * 2 - 5, rpm: 0.5 + i * 0.08 })), h1 = above(30), h2 = above(60); return { frame: (a) => { for (let i = 0; i < 6; i++) a.vehicle(i + 1, cs[i]); a.heli(1, h1); a.heli(2, h2); } }; } },
  matchEnd: { seconds: 2.4, limit: { peak: 1, red: 5 }, note: 'taxi flat out, own helicopter, a bar, drunk; stopAll() at 1.5 s. Must fade, not click', make: () => { const c = flat(), h = above(EAR, true); let cut = false; return { setup: (a) => a.addEmitter('barMurmur', 0, EAR, -3), frame: (a, t) => { if (t < 1.5) { a.vehicle(1, c); a.heli(1, h); a.drunk(0.8); } else if (!cut) { cut = true; a.stopAll(); } } }; } },
  carEngine: { seconds: 7, note: 'idle 1 s; full throttle, idle to redline by 4 s; lift off, revs fall by 5.5 s; idle', make: () => ({ frame: revs('car') }) },
  motoEngine: { seconds: 7, note: 'same sweep, motorcycle', make: () => ({ frame: revs('moto') }) },
  carBySpeed: { seconds: 8, note: 'version 1 call engine(): 0 to 50 m/s in 6 s, brake to 0 by 8 s (gear changes show as steps)', make: () => ({ frame: (a, t) => { const v = t < 6 ? (50 * t) / 6 : Math.max(0, 50 - (t - 6) * 26); a.engine(1, 0, 0.8, -6, v, true, 400, false); } }) },
  tyreSqueal: { seconds: 4, note: 'engine off, 14 m/s, slip 0 -> 1 -> 0', make: () => { const s = car('car'); s.on = false; s.speed = 14; return { frame: (a, t) => { s.slip = tri(t, 4); a.vehicle(1, s); } }; } },
  tyreRumble: { seconds: 4, note: 'engine off, 12 m/s, gravel 0 -> 1 -> 0', make: () => { const s = car('car'); s.on = false; s.speed = 12; return { frame: (a, t) => { s.rumble = tri(t, 4); a.vehicle(1, s); } }; } },
  heliRotor: { seconds: 10, fft: 1024, note: 'spool 0 -> 1 by 5 s; collective 0.3 -> 1 by 7 s; bank 0 -> 1 by 8.5 s; then outside -> cabin', make: () => { const s = heli(); return { frame: (a, t) => { s.spool = clamp(t / 5, 0, 1); s.load = 0.3 + 0.7 * clamp((t - 5) / 2, 0, 1); s.bank = clamp((t - 7) / 1.5, 0, 1); s.cabin = clamp((t - 8.5) / 1.2, 0, 1); a.heli(1, s); } }; } },
  heliLowRotor: { seconds: 3, note: 'own helicopter at 55% rotor speed, warning on from 0.5 s to 2.5 s', make: () => { const s = heli(); s.spool = 0.55; return { frame: (a, t) => { s.lowRotor = t > 0.5 && t < 2.5; a.heli(1, s); } }; } },
  neonBuzz: { seconds: 3, note: 'one sign 1.2 m away', make: () => ({ setup: (a) => a.addEmitter('neonBuzz', 0, EAR, -1.2), frame: () => {} }) },
  lampHum: { seconds: 3, note: 'one streetlight ballast 1.2 m away', make: () => ({ setup: (a) => a.addEmitter('lampHum', 0, EAR, -1.2), frame: () => {} }) },
  fridgeHum: { seconds: 3, note: 'one shop fridge 1.2 m away', make: () => ({ setup: (a) => a.addEmitter('fridgeHum', 0, EAR, -1.2), frame: () => {} }) },
  barMurmur: { seconds: 8, note: 'inside a bar, 3 m from the middle of the room', make: () => ({ setup: (a) => a.addEmitter('barMurmur', 0, EAR, -3), frame: () => {} }) },
  drunkBed: { seconds: 5, note: 'drunk 0 -> 1 -> 0', make: () => ({ frame: (a, t) => a.drunk(tri(t, 5)) }) },
  heartbeatLoop: { seconds: 6, fft: 1024, limit: { red: 4 }, note: '60 -> 160 beats per minute', make: () => ({ frame: (a, t) => a.heartbeat(60 + (100 * t) / 6) }) },
  coughing: { seconds: 14, fft: 1024, limit: { peak: 1, red: 8 }, note: 'coughing() called every frame for a player 5 m away: single coughs and fits', make: () => ({ frame: (a) => a.coughing(1, 0, EAR, -5) }) },
  bandageCut: { seconds: 3.2, fft: 1024, note: 'bandage started, stop() at 1.6 s (interrupted treatment)', make: () => { let h = 0, cut = false; return { setup: (a) => { h = a.play('bandage', { x: 0, y: EAR, z: -1 }); }, frame: (a, t) => { if (!cut && t >= 1.6) { cut = true; a.stop(h); } } }; } },
};
export function renderSweep(name: string): Promise<Rendered> { const s = SWEEPS[name], m = s.make(); return run(s.seconds, (a) => m.setup?.(a), m.frame); }

/** Twenty emitters and the listener walking 12 m through them: what a street corner costs. */
function street(a: GameAudio) { const k = ['neonBuzz', 'lampHum', 'neonBuzz', 'fridgeHum', 'lampHum', 'neonBuzz', 'barMurmur', 'lampHum', 'neonBuzz', 'lampHum'] as const; for (let i = 0; i < 20; i++) a.addEmitter(k[i % 10], ((i % 5) - 2) * 2.2, EAR + (i % 3), -1.5 - Math.floor(i / 5) * 2); }

/**
 * Steady-state cost of each continuous voice with every layer sounding: 5 s rendered in one go (no pauses, so the
 * wall time is DSP only). The answer is wall-clock milliseconds per second of audio on this machine.
 */
export const COSTS: Record<string, (a: GameAudio) => void> = {
  carEngine: (a) => a.vehicle(1, { ...car('car'), rpm: 0.7, load: 0.8, throttle: 1, slip: 0.6, rumble: 0.6, speed: 20 }),
  motoEngine: (a) => a.vehicle(1, { ...car('moto'), rpm: 0.7, load: 0.8, throttle: 1, slip: 0.6, rumble: 0.6, speed: 20 }),
  sixEngines: (a) => { for (let i = 0; i < 6; i++) a.vehicle(i + 1, { ...car(i % 2 ? 'moto' : 'car'), x: i * 3 - 8, rpm: 0.3 + i * 0.1, load: 0.8, throttle: 1, slip: 0.5, rumble: 0.5, speed: 20 }); },
  heliRotor: (a) => a.heli(1, { ...heli(), spool: 1, load: 0.9, bank: 0.6, lowRotor: true }),
  emitters20: (a) => { street(a); a.setListener(0, EAR, 0, 1, 0); },
  drunkBed: (a) => a.drunk(1),
  emptyMixer: () => {},
};
export async function renderCost(name: string, seconds = 5): Promise<{ msPerSecond: number; peak: number }> {
  const r = await run(seconds, (a) => COSTS[name](a), undefined, { tap: false }); let peak = 0; for (let i = 0; i < r.l.length; i++) peak = Math.max(peak, Math.abs(r.l[i]), Math.abs(r.r[i]));
  return { msPerSecond: r.wallMs / seconds, peak };
}

const LOUD: SoundName[] = ['explosion', 'shotSniper', 'crashCrunch', 'shotRifle', 'heliCrash', 'coughFit', 'destruction', 'shotRocket', 'bodyCarHit', 'weaponClatterHeavy'];
/**
 * Worst case for the mixer: `n` of the loudest sounds started within 100 ms, 2 to 6 m from the listener, on top of a
 * car at full throttle and a helicopter overhead. `voices` is how many one-shot voices were sounding at once.
 */
export async function renderPileup(n = 30): Promise<Rendered & { voices: number; started: number }> {
  let voices = 0, started = 0; const s = car('car'), h = heli(); Object.assign(s, { rpm: 0.9, load: 1, throttle: 1, speed: 30 }); Object.assign(h, { spool: 1, load: 0.8, own: false, y: 30 });
  const r = await run(4, () => {}, (a, t) => {
    a.vehicle(1, s); a.heli(1, h);
    if (t > 0.5 && started < n) { for (let i = 0; i < 6 && started < n; i++, started++) if (a.play(LOUD[started % LOUD.length], { x: (started % 5) - 2, y: EAR, z: -2 - (started % 4), occluded: false })) voices = Math.max(voices, a.activeVoices()); }
  });
  return { ...r, voices, started };
}

/**
 * Pool behaviour as numbers. The contexts here never render, so the clock stands at 0, nothing ever ends, and every
 * setListener() is a new frame. Sound travel is off: this is about who gets a voice, not when.
 */
export function poolTest() {
  const mk = () => { const a = mixer(new OfflineAudioContext(2, SR, SR), 3); a.propagation = false; return a; }, next = (a: GameAudio) => a.setListener(0, EAR, 0, 1, 0);
  const cell = (i: number) => ({ x: ((i % 6) - 2.5) * 4, y: EAR, z: (Math.floor(i / 6) % 6 - 2.5) * 4, occluded: false }); // 36 different 4 m squares, all within 15 m
  // the cap, and equals taking turns: 40 bullet impacts (rank 2) four a frame
  let a = mk(), lowPlayed = 0; for (let i = 0; i < 40; i++) { if (i % 4 === 0) next(a); if (a.play('impact', cell(i))) lowPlayed++; } const fullAt = a.activeVoices();
  // six explosions always get in
  let highPlayed = 0; for (let i = 0; i < 6; i++) { if (i % 3 === 0) next(a); if (a.play('explosion', cell(i * 5))) highPlayed++; } const afterSteal = a.activeVoices();
  // full of rifle shots: a drop of blood is refused, an explosion is not
  a = mk(); for (let i = 0; i < 32; i++) { if (i % 4 === 0) next(a); a.play('shotRifle', cell(i)); } next(a);
  const rifles = a.activeVoices(), lowestRefusedWhenFull = a.play('bloodDrip', { x: 0, y: EAR, z: -1 }) === 0, highStealsWhenFull = a.play('explosion', cell(7)) !== 0, afterFlood = a.activeVoices();
  // one gun is one stream: 12 shots from the same spot hold STREAM_MAX voices, not 12
  a = mk(); for (let i = 0; i < 12; i++) { next(a); a.shot('smg', 3, EAR, -6, 300); } const streamVoices = a.activeVoices();
  // distant sounds leave voices for near ones: 40 coughs 100 m off, then a footstep 2 m away
  a = mk(); for (let i = 0; i < 40; i++) { if (i % 4 === 0) next(a); a.play('cough', { x: i * 8 - 160, y: EAR, z: -100, occluded: false }); } next(a);
  const farHeld = a.activeVoices(), nearGetsVoice = a.play('footstep', { x: 2, y: 0, z: -2 }) !== 0;
  // one frame cannot build 500 voices
  a = mk(); next(a); let floodAccepted = 0, t0 = performance.now(); for (let i = 0; i < 500; i++) if (a.play('explosion', cell(i))) floodAccepted++; const floodMs = performance.now() - t0;
  a = mk(); next(a); let mixedAccepted = 0; t0 = performance.now(); for (let i = 0; i < 500; i++) { const n = SOUND_NAMES[i % SOUND_NAMES.length]; if (a.play(n, SOUNDS[n].radius > 0 ? cell(i) : undefined)) mixedAccepted++; } const mixedMs = performance.now() - t0;
  return { cap: MAX_VOICES, fullAt, lowPlayed, highPlayed, afterSteal, rifles, lowestRefusedWhenFull, highStealsWhenFull, afterFlood, streamVoices, farHeld, nearGetsVoice, floodAccepted, floodMs, mixedAccepted, mixedMs };
}

/**
 * Far-off automatic fire against the sounds next to you, rendered for real (sound takes its time to arrive here).
 * Three submachine guns 250 m away, ten shots a second each; then two giants 900 m away whose guns carry 1500 m.
 * Twice a second a footstep and a reload 3 m from the listener ask for a voice. None may be refused.
 */
export async function floodTest() {
  const out = { asked: 0, refused: 0, voices: 0, pending: 0, giantAsked: 0, giantRefused: 0, giantVoices: 0, giantPending: 0 };
  await run(4, () => {}, (a, t) => {
    const f = Math.round(t * 60); if (f % 6 === 0) for (let i = 0; i < 3; i++) { a.shot('smg', i * 40, EAR, -250, 300); a.impact(i * 40, 1, -240, 30); }
    if (f % 30 === 0) { out.asked += 2; if (!a.play('footstep', { x: 2, y: 0, z: -3, occluded: false })) out.refused++; if (!a.play('reload', { x: 2, y: 1, z: -3, occluded: false })) out.refused++; }
    const d = a.debug(); out.voices = Math.max(out.voices, d.voices); out.pending = Math.max(out.pending, d.pending);
  }, { tap: false });
  await run(6, () => {}, (a, t) => {
    const f = Math.round(t * 60); if (t < 3.2 && f % 6 === 0) { a.shot('smg', 0, EAR, -900, 1500); a.shot('smg', 30, EAR, -900, 1500); }
    if (f % 30 === 0) { out.giantAsked += 3; if (!a.play('footstep', { x: 2, y: 0, z: -3, occluded: false })) out.giantRefused++; if (!a.play('reload', { x: 2, y: 1, z: -3, occluded: false })) out.giantRefused++; const b = a.play('bandage', { x: 0, y: 1, z: -0.5 }); if (!b) out.giantRefused++; a.stop(b); }
    const d = a.debug(); out.giantVoices = Math.max(out.giantVoices, d.voices); out.giantPending = Math.max(out.giantPending, d.pending);
  }, { tap: false });
  return out;
}

/** Continuous voices when things go wrong, as numbers. */
export async function voiceTest() {
  const taxi = flat();
  // a machine that draws two frames a second: the engine must hold between frames (it used to cut out after 0.3 s without an update)
  const slow = await run(4, () => {}, (a) => a.vehicle(1, taxi), { every: 0.5 }); let lo = Infinity, hi = 0; for (let t = 1.2; t < 3.9; t += 0.05) { const v = rms(slow.l, t, t + 0.05); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  // a vehicle that is no longer updated (despawned) is silent well inside a second
  const lost = await run(3, () => {}, (a, t) => { if (t < 1) a.vehicle(1, taxi); });
  // two helicopters far away have the two voices; a third one overhead must take one
  const f1 = { ...above(30), x: 900 }, f2 = { ...above(30), x: -900 }, near = above(40); let helis = 0;
  const third = await run(3.4, () => {}, (a, t) => { a.heli(1, f1); a.heli(2, f2); if (t > 1.6) a.heli(3, near); helis = Math.max(helis, a.debug().helis); });
  // end of match with everything running: the biggest jump from one sample to the next around the cut, against the biggest while it was all playing
  const end = await renderSweep('matchEnd'), jump = (t0: number, t1: number) => { let m = 0; for (let i = Math.floor(t0 * SR) + 1; i < t1 * SR; i++) m = Math.max(m, Math.abs(end.l[i] - end.l[i - 1]), Math.abs(end.r[i] - end.r[i - 1])); return m; };
  // the frame in which the first bar comes into earshot (it used to cost 130 ms). Median of five fresh mixers
  const ms: number[] = []; for (let i = 0; i < 5; i++) { const a = mixer(new OfflineAudioContext(2, SR, SR), 3), t0 = performance.now(); a.addEmitter('barMurmur', 0, EAR, -3); a.setListener(0, EAR, 0, 1, 0); ms.push(performance.now() - t0); a.stopAll(); }
  return {
    slowFramesMinOverMax: hi > 0 ? lo / hi : 0, slowFramesRmsDb: dB(rms(slow.l, 1.2, 3.9)),
    lostRmsDbWhileUpdated: dB(rms(lost.l, 0.5, 1)), lostRmsDbOneSecondLater: dB(rms(lost.l, 2, 2.9)),
    helis, thirdHeliBeforeDb: dB(rms(third.l, 0.9, 1.5)), thirdHeliAfterDb: dB(rms(third.l, 2.6, 3.3)),
    cutJump: jump(1.48, 1.64), runningJump: jump(1.0, 1.46), afterCutPeak: peakOf(end, 1.75, 2.38), firstBarFrameMs: ms.sort((x, y) => x - y)[2],
  };
}

/** Numbers a game having a bad frame could hand over, tried in every argument of every call. Also run under node against a strict stand-in for the browser (tools/audio/audio.test.ts). */
export function hostile(): [string, (a: GameAudio) => unknown][] {
  const P = { x: 0, y: EAR, z: -3 }, L: [string, (a: GameAudio) => unknown][] = [], c = (o: Partial<VehicleSound>): VehicleSound => ({ ...car('car'), rpm: 0.5, load: 0.5, throttle: 0.5, speed: 10, ...o }), h = (o: Partial<HeliSound>): HeliSound => ({ ...heli(), y: 20, spool: 1, own: false, radius: 0, ...o });
  for (const v of [NaN, Infinity, -Infinity, -1, -1e-9, 0, 1e9]) {
    const add = (what: string, f: (a: GameAudio) => unknown) => L.push([`${what} = ${v}`, f]);
    add('play x', (a) => a.play('cough', { x: v, y: 0, z: 0 })); add('play y', (a) => a.play('cough', { x: 0, y: v, z: 0 })); add('play radius', (a) => a.play('cough', { ...P, radius: v })); add('play scale', (a) => a.play('footstep', { ...P, scale: v }));
    add('play strength', (a) => a.play('bodyThud', { ...P, strength: v })); add('play strength (crash)', (a) => a.play('crashCrunch', { ...P, strength: v })); add('play gain', (a) => a.play('explosion', { ...P, gain: v })); add('play rate (heartbeat)', (a) => a.play('heartbeat', { rate: v }));
    add('play rate (destruction)', (a) => a.play('destruction', { ...P, rate: v })); add('play variant', (a) => a.play('footstep', { ...P, variant: v }));
    add('shot x', (a) => a.shot('pistol', v, 1, -3, 300)); add('shot radius', (a) => a.shot('rifle', 0, 1, -3, v)); add('explosion radius', (a) => a.explosion(0, 0, -3, v)); add('destruction radius', (a) => a.destruction(0, 0, -3, v, 40)); add('destruction size', (a) => a.destruction(0, 0, -3, 1800, v));
    add('footstep radius', (a) => a.footstep(0, 0, -3, v, 1.7, false)); add('footstep size', (a) => a.footstep(0, 0, -3, 9, v, true)); add('blade radius', (a) => a.blade(0, 0, -3, v, true)); add('impact radius', (a) => a.impact(0, 0, -3, v)); add('reload radius', (a) => a.reload(0, 0, -3, v)); add('door z', (a) => a.door(0, 0, v)); add('ignition x', (a) => a.ignition(v, 0, -3, true));
    add('engine x', (a) => a.engine(1, v, 0.8, -6, 10, true, 90, false)); add('engine speed', (a) => a.engine(1, 0, 0.8, -6, v, true, 90, false)); add('engine radius', (a) => a.engine(1, 0, 0.8, -6, 10, true, v, false));
    for (const k of ['x', 'y', 'rpm', 'load', 'throttle', 'slip', 'rumble', 'speed', 'radius'] as const) add(`vehicle ${k}`, (a) => a.vehicle(1, c({ [k]: v, ...(k === 'slip' ? { speed: 30 } : {}) })));
    for (const k of ['x', 'y', 'spool', 'load', 'bank', 'cabin', 'radius'] as const) add(`heli ${k}`, (a) => a.heli(1, h({ [k]: v }))); add('own heli cabin', (a) => a.heli(1, h({ cabin: v, own: true, lowRotor: true })));
    add('setListener position', (a) => { a.addEmitter('neonBuzz', 0, EAR, -1); a.setListener(v, EAR, 0, 1, 0); }); add('setListener right', (a) => { a.addEmitter('neonBuzz', 0.5, EAR, -1); a.setListener(0, EAR, 0, v, v); }); add('addEmitter position', (a) => a.addEmitter('barMurmur', v, v, v));
    add('drunk', (a) => a.drunk(v)); add('muffle', (a) => a.muffle(v)); add('heartbeat', (a) => { a.heartbeat(v); a.heartbeat(v); }); add('heartbeat gain', (a) => a.heartbeat(80, v)); add('coughing x', (a) => a.coughing(1, v, 0, 0)); add('coughing scale', (a) => a.coughing(1, 0, EAR, -3, v));
    add('stop handle', (a) => a.stop(v)); add('stop fade', (a) => a.stop(a.play('bandage', P), v)); add('stop fade of a sound still on its way', (a) => a.stop(a.play('cough', { x: 0, y: EAR, z: -200 }), v));
  }
  const any = (x: unknown) => x as never; // things TypeScript would refuse but a JSON message can contain
  L.push(['play unknown name', (a) => a.play(any('noSuchSound'), P)], ['play with a string position', (a) => a.play('cough', any({ x: '3', y: null, z: undefined }))], ['shot unknown weapon', (a) => a.shot('banana', 0, 1, -3, 300)], ['vehicle of unknown kind', (a) => a.vehicle(1, c({ kind: any('truck') }))],
    ['vehicle with fields missing', (a) => a.vehicle(1, any({ kind: 'car', x: 0, y: 0, z: -6, on: true }))], ['heli with fields missing', (a) => a.heli(1, any({ x: 0, y: 20, z: 0 }))], ['addEmitter unknown kind', (a) => a.addEmitter(any('toaster') as HumKind, 0, EAR, -1)],
    ['stop undefined', (a) => a.stop(any(undefined))], ['stop a handle from long ago', (a) => { a.stop(31); a.stop(1e12); a.stop(-5); }], ['numbers as strings', (a) => { a.drunk(any('0.5')); a.muffle(any('x')); a.heartbeat(any('90')); }]);
  return L;
}
const everyCall = (a: GameAudio) => {
  a.setListener(0, 1, 0, 1, 0); a.shot('rifle', 1, 1, 1, 400); a.explosion(0, 0, 0, 900); a.destruction(0, 0, 0, 1800, 50); a.footstep(0, 0, 0, 9, 1.7, true); a.blade(0, 0, 0, 12, true); a.impact(0, 0, 0, 30); a.reload(0, 0, 0, 10);
  a.door(0, 0, 0); a.ignition(0, 0, 0, true); a.click(); a.empty(); a.pickup(); a.heal(); a.hitmarker(); a.hurt(); a.grow(); a.death(); a.victory(); a.engine(1, 0, 0, 0, 10, true, 90, false);
  const h = a.play('coughFit', { x: 0, y: 0, z: 0 }); a.stop(h); a.play('exposureSting'); a.vehicle(1, car('car')); a.heli(1, heli()); a.addEmitter('neonBuzz', 0, 0, 0); a.drunk(0.5); a.muffle(0.5); a.heartbeat(90); a.coughing(1, 0, 0, 0); return h;
};
/**
 * Nothing in the mixer may throw: the game calls it from the middle of its frame.
 *  - every public call before unlock(), and with Web Audio missing from the browser: silent, no error;
 *  - every hostile call on a working mixer, twice (a per-frame caller repeats), each on a mixer of its own so that a
 *    voice built by one case cannot hide the next;
 *  - a world sound whose range is zero, negative or not a number is not played at all.
 */
export function safetyTest() {
  const all = (a: GameAudio) => { const h = everyCall(a); a.clearEmitters(); a.stopAll(); return h === 0 && a.activeVoices() === 0 && a.ctx === null; };
  const out = { beforeUnlock: false, noWebAudio: false, error: '', hostileCases: 0, hostileThrew: [] as string[], rangeless: 0, rangelessPlayed: [] as string[] };
  try {
    out.beforeUnlock = all(new GameAudio());
    const w = window as unknown as Record<string, unknown>, AC = w.AudioContext, WAC = w.webkitAudioContext; w.AudioContext = undefined; w.webkitAudioContext = undefined;
    try { const a = new GameAudio(); a.unlock(); out.noWebAudio = all(a); } finally { w.AudioContext = AC; w.webkitAudioContext = WAC; }
  } catch (e) { out.error = String(e); }
  const fresh = () => mixer(new OfflineAudioContext(2, 128, SR), 3); // a context each, so the last case's nodes can be collected
  for (const [name, f] of hostile()) { out.hostileCases++; const a = fresh(); try { f(a); a.setListener(0, EAR, 0, 1, 0); f(a); a.setListener(0, EAR, 0, 1, 0); a.stopAll(); } catch (e) { out.hostileThrew.push(`${name}: ${String(e).slice(0, 90)}`); } }
  for (const r of [0, -1, -1e-9, NaN, Infinity, -Infinity]) {
    const a = fresh(), far = { x: 0, y: EAR, z: -500 }; a.propagation = false; out.rangeless += 4;
    if (a.play('cough', { ...far, radius: r })) out.rangelessPlayed.push(`play cough radius ${r}`); if (a.play('footstep', { x: 0, y: 0, z: -1, radius: r })) out.rangelessPlayed.push(`play footstep 1 m away radius ${r}`);
    a.shot('pistol', 0, EAR, -500, r); a.footstep(0, 0, -1, r, 1.7, false); a.explosion(0, 0, -3, r); if (a.activeVoices() || a.debug().pending) out.rangelessPlayed.push(`version 1 calls with radius ${r}: ${a.activeVoices()} voices`);
    a.vehicle(1, { ...flat(), z: -500, radius: r }); a.engine(2, 0, 0.8, -500, 20, true, r, false); if (a.debug().engines) out.rangelessPlayed.push(`engine 500 m away with radius ${r}`);
  }
  return out;
}
/**
 * The same hostile calls all in one frame of a mixer that is rendering, then (seven seconds later, when whatever they
 * started has died away) a plain pistol shot 3 m off. No sample may be NaN, and the shot must come out as it does on
 * a mixer that was never abused.
 */
export async function hostileRender() {
  const H = hostile(); let threw = 0, did = 0;
  const shot = (a: GameAudio) => a.shot('pistol', 0, EAR, -3, 320), at = 7, len = at + 0.6;
  const r = await run(len, () => {}, (a, t) => {
    if (did < 2 && t >= 0.3 + did * 0.1) { did++; for (const [, f] of H) { try { f(a); } catch { threw++; } } a.setListener(0, EAR, 0, 1, 0); }
    else if (did === 2 && t >= 0.6) { did = 3; a.clearEmitters(); a.drunk(0); a.muffle(0); a.heartbeat(0); }
    else if (did === 3 && t >= at) { did = 4; shot(a); }
  });
  let done = false; const clean = await run(len, () => {}, (a, t) => { if (!done && t >= at) { done = true; shot(a); } }, { from: at - 2 / 60 });
  return { calls: H.length * 2, threw, badSamples: bad(r), shotPeak: peakOf(r, at, at + 0.4), cleanShotPeak: peakOf(clean, at, at + 0.4), peakWhileAbused: peakOf(r, 0.3, 3) };
}

export type AllocMode = 'moving' | 'steady' | 'steady+object' | 'calls';
/**
 * What the per-frame calls leave for the garbage collector. Runs `frames` frames of everything continuous (5 vehicles
 * by record + 1 by the version 1 call = every engine voice there is, a helicopter, 200 emitters, drunk, muffle, listener) and returns the growth of the
 * JS heap in bytes per frame, with how many AudioParam targets were written and how many line-of-sight questions were
 * put to the game per frame (the two things that cost: the browser and the game take numbers, and V8 boxes a number
 * handed to code it has not inlined).
 *   moving         every input changes every frame: the worst case
 *   steady         inputs hold still: all the code runs, nothing needs writing
 *   steady+object  control: steady, plus one small object per frame on purpose. Must read higher than steady, or the measurement is blind
 *   calls          control: nothing but `calls` bare AudioParam.setTargetAtTime calls per frame, to price a write
 * Needs Chrome started with --enable-precise-memory-info and --js-flags="--expose-gc --min-semi-space-size=32
 * --max-semi-space-size=32" (a young generation big enough that no collection runs inside the measured loop, so the
 * growth is every byte allocated). Returns -1 where the heap cannot be read.
 * The offline context here never renders, so its clock stands at 0: the test advances the mixer's copy of the clock by
 * hand (a fractional time, as in the game) and re-arms the timed work itself.
 */
export function allocTest(mode: AllocMode = 'moving', frames = 1500, calls = 0) {
  const perf = performance as unknown as { memory?: { usedJSHeapSize: number } }, gc = (globalThis as unknown as { gc?: () => void }).gc; if (!perf.memory) return { mode, bytesPerFrame: -1, writesPerFrame: 0, questionsPerFrame: 0, frames, exact: false };
  const off = new OfflineAudioContext(2, SR, SR), a = new GameAudio(); a.attach(off, { offline: true, seed: 5, wind: false });
  const cars = [0, 1, 2, 3, 4].map((i) => car(i % 2 ? 'moto' : 'car')), h = heli(), dummies: AudioParam[] = []; for (let i = 0; i < calls; i++) dummies.push(off.createGain().gain);
  for (let i = 0; i < 200; i++) a.addEmitter(i % 2 ? 'neonBuzz' : 'lampHum', (i % 20) * 3 - 30.3, 3.1, -Math.floor(i / 20) * 4 - 0.7); // positions with fractions, like real ones: V8 boxes a fraction, not a whole number
  // Stand-ins for the game's line-of-sight test. Five different functions take turns at first so that V8 cannot inline the call (it gives up past four targets), as it cannot inline the game's real ray test.
  let asked = 0; const los = [(x: number, y: number, z: number) => { asked++; return x + y + z > 1e9; }, (x: number, y: number, z: number) => { asked++; return x * y * z > 1e12; }, (x: number, y: number, z: number) => { asked++; return x - y - z > 1e9; },
    (x: number, y: number, z: number) => { asked++; return x * x + y * y + z * z > 1e12; }, (x: number, y: number, z: number) => { asked++; return x + y - z > 1e9; }];
  const inner = a as unknown as { hums: { pickAt: number }; sweepAt: number; ear: { t: number } }, moving = mode === 'moving', object = mode === 'steady+object'; let junk: { i: number; w: number } | null = null;
  const game = (i: number) => {
    const w = moving ? (i % 600) / 600 : 0.37; if (i % 15 === 0) inner.hums.pickAt = inner.sweepAt = 0; if (i < 300) a.occluded = los[i % 5];
    // whole numbers for the plain-number calls when steady: a fraction passed to any function costs the CALLER 12 bytes, and that would be this test's garbage, not the mixer's
    if (moving) { a.setListener(w * 20 - 10, EAR, -w * 30, 1, 0); a.drunk(w); a.muffle(1 - w); a.engine(9, 0, 0.8, -8, 50 * w, true, 400, false); } else { a.setListener(-3, EAR, -11, 1, 0); a.drunk(1); a.muffle(0); a.engine(9, 0, 0.8, -8, 18, true, 400, false); }
    inner.ear.t = 0.25 + i / 60;
    for (let c = 0; c < 5; c++) { const s = cars[c]; s.rpm = (w + c * 0.1) % 1; s.throttle = w; s.load = 1 - w; s.slip = w * 0.5; s.rumble = 1 - w; s.speed = 40 * w; s.x = c * 4 - 9.6; s.z = -6.3; a.vehicle(c + 1, s); }
    h.spool = w; h.load = 1 - w; h.bank = w; h.cabin = w; a.heli(1, h);
    if (object) junk = { i, w };
  };
  const bare = (i: number) => { const t = 0.25 + i / 60; for (let j = 0; j < calls; j++) dummies[j].setTargetAtTime(0.1 + ((i * 7 + j) % 97) * 0.0013, t, 0.05); };
  // warm up: voices built, emitter slots seated, and at least half a second so the optimising compiler (a background thread) has delivered. Unoptimised code boxes every number and would be measured instead
  const frame = mode === 'calls' ? bare : game, until = performance.now() + 500; let n = 0; for (; n < 1500 || performance.now() < until; n++) frame(n);
  gc?.(); const w0 = paramStats.writes, q0 = asked, before = perf.memory.usedJSHeapSize; for (let i = 0; i < frames; i++) frame(n + i); const after = perf.memory.usedJSHeapSize; // performance.memory is a snapshot taken when it is read: ask again each time
  return { mode, bytesPerFrame: (after - before) / frames, writesPerFrame: mode === 'calls' ? calls : (paramStats.writes - w0) / frames, questionsPerFrame: (asked - q0) / frames, frames, exact: !!gc && (!object || junk !== null) };
}
