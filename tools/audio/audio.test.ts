/**
 * The audio library under node, no browser: the arithmetic of the mixer (mix.ts), the size laws (synth.ts), the
 * catalogue, and the real GameAudio driven against a stand-in for the Web Audio API that makes no sound but throws
 * exactly where Chrome throws. What things SOUND like is checked by tools/audio/render.mjs in a real browser.
 */
import { describe, it, expect } from 'vitest';
import { CONFIG, WEAPONS } from '@dr/shared';
import { fin, unit, mag, sizeOf, rangeOf, levelOf, MAX_GAIN, distanceGain, travelTime, MAX_DELAY, score, chooseSlot, streamKey, QUIET, STREAM_MAX, NEAR_RESERVED, type Voice } from '../../client/src/audio/mix';
import { pitchFor, timeFor, clamp, mulberry } from '../../client/src/audio/synth';
import { SOUNDS, SOUND_NAMES, LOOPS } from '../../client/src/audio/catalogue';
import { RECIPES } from '../../client/src/audio/oneshots';
import { GameAudio, MAX_VOICES, type VehicleSound, type HeliSound } from '../../client/src/audio/Audio';
import { hostile } from '../../client/src/audio/offline';

// ---------------------------------------------------------------- a strict stand-in for the browser
const num = (what: string, ...v: number[]) => { for (const x of v) if (typeof x !== 'number' || !Number.isFinite(x)) throw new TypeError(`${what}: the provided float value is non-finite`); };
const notNeg = (what: string, ...v: number[]) => { for (const x of v) if (x < 0) throw new RangeError(`${what}: must be non-negative`); };
class FakeParam {
  private v = 0; writes = 0;
  get value() { return this.v; } set value(x: number) { num('value', x); this.v = x; this.writes++; }
  setValueAtTime(x: number, t: number) { num('setValueAtTime', x, t); notNeg('setValueAtTime', t); this.v = x; this.writes++; return this; }
  linearRampToValueAtTime(x: number, t: number) { num('linearRampToValueAtTime', x, t); notNeg('linearRampToValueAtTime', t); this.writes++; return this; }
  exponentialRampToValueAtTime(x: number, t: number) { num('exponentialRampToValueAtTime', x, t); notNeg('exponentialRampToValueAtTime', t); if (x === 0) throw new RangeError('exponentialRampToValueAtTime: the value may not be 0'); this.writes++; return this; }
  setTargetAtTime(x: number, t: number, tc: number) { num('setTargetAtTime', x, t, tc); notNeg('setTargetAtTime', t, tc); this.v = x; this.writes++; return this; }
  setValueCurveAtTime(c: Float32Array, t: number, d: number) { num('setValueCurveAtTime', t, d, ...c); notNeg('setValueCurveAtTime', t); if (!(d > 0) || c.length < 2) throw new RangeError('setValueCurveAtTime: bad curve or duration'); this.writes++; return this; }
  cancelScheduledValues(t: number) { num('cancelScheduledValues', t); notNeg('cancelScheduledValues', t); return this; }
}
class FakeNode { [k: string]: unknown }
(globalThis as Record<string, unknown>).AudioNode = FakeNode; // loops.ts asks `instanceof AudioNode`
interface Fake { currentTime: number; created: number; started: number }
/** Any createX() gives a node on which connect / start / stop behave and every other property is an AudioParam. */
function fakeContext(): BaseAudioContext & Fake {
  const node = (own: Record<string, unknown> = {}) => {
    let started = false; ctx.created++;
    const fns: Record<string, unknown> = {
      connect: (d: unknown) => d, disconnect: () => undefined, setPeriodicWave: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined,
      start: (when = 0, off = 0) => { num('start', when, off); notNeg('start', when, off); if (started) throw new Error('InvalidStateError: cannot call start more than once'); started = true; ctx.started++; },
      stop: (when = 0) => { num('stop', when); notNeg('stop', when); if (!started) throw new Error('InvalidStateError: cannot call stop without calling start first'); },
    };
    return new Proxy(Object.assign(new FakeNode(), own), { get: (t, p) => (typeof p !== 'string' || p === 'then' ? undefined : p in t ? t[p] : p in fns ? fns[p] : (t[p] = new FakeParam())), set: (t, p, v) => { t[p as string] = v; return true; } });
  };
  const ctx = {
    currentTime: 0, sampleRate: 48000, state: 'running', created: 0, started: 0,
    createBuffer: (_c: number, len: number, sr: number) => ({ length: len, sampleRate: sr, duration: len / sr, getChannelData: () => new Float32Array(len) }), createPeriodicWave: () => ({}),
    createDynamicsCompressor: () => node({ reduction: 0 }),
  } as Record<string, unknown> & Fake;
  ctx.destination = node();
  return new Proxy(ctx, { get: (t, p) => (typeof p !== 'string' ? undefined : p in t ? t[p] : p.startsWith('create') ? () => node() : undefined), set: (t, p, v) => { t[p as string] = v; return true; } }) as unknown as BaseAudioContext & Fake;
}
const EAR = 1.6;
function mixer(seed = 3) { const ctx = fakeContext(), a = new GameAudio(); a.attach(ctx, { offline: true, seed, wind: false }); a.setListener(0, EAR, 0, 1, 0); return { a, ctx, frame: (dt = 1 / 60) => { ctx.currentTime += dt; a.setListener(0, EAR, 0, 1, 0); } }; }
const inside = (a: GameAudio) => a as unknown as { eng: { id: number; level: number }[]; helis: { id: number; level: number }[] };
const taxi = (o: Partial<VehicleSound> = {}): VehicleSound => ({ kind: 'car', x: 0, y: 0.8, z: -6, rpm: 0.9, load: 1, throttle: 1, slip: 0, rumble: 0, speed: 30, on: true, radius: 400, own: false, ...o });
const heli = (o: Partial<HeliSound> = {}): HeliSound => ({ x: 0, y: 30, z: 0, spool: 1, load: 0.9, bank: 0.3, cabin: 0, lowRotor: false, radius: 1600, own: false, ...o });

// ---------------------------------------------------------------- mix.ts
describe('numbers from outside', () => {
  const junk = [NaN, Infinity, -Infinity, undefined as unknown as number, null as unknown as number, 'x' as unknown as number];
  it('fin, unit and mag never return anything but a finite number in range', () => {
    for (const v of [...junk, -5, -1e-9, 0, 0.3, 1, 7, 1e9]) { for (const f of [fin, unit, mag]) expect(Number.isFinite(f(v)), `${f.name}(${v})`).toBe(true); expect(unit(v)).toBeGreaterThanOrEqual(0); expect(unit(v)).toBeLessThanOrEqual(1); expect(mag(v)).toBeGreaterThanOrEqual(0); expect(mag(v)).toBeLessThanOrEqual(1); }
    expect(unit(0.3)).toBe(0.3); expect(unit(-0.001)).toBe(0); expect(unit(7)).toBe(1); expect(unit(NaN, 0.6)).toBe(0.6); expect(mag(-0.4)).toBe(0.4); expect(mag(-9)).toBe(1); expect(fin(NaN, 2)).toBe(2); expect(fin(-3)).toBe(-3);
  });
  it('a size that makes no sense is human size, and extreme sizes are held in', () => { for (const v of [...junk, 0, -1]) expect(sizeOf(v)).toBe(1); expect(sizeOf(1e-12)).toBe(0.01); expect(sizeOf(1e9)).toBe(2000); expect(sizeOf(176)).toBe(176); });
  it('a range of zero, below zero or not a number means it cannot be heard', () => { for (const v of [...junk, 0, -1, -1e-9]) expect(rangeOf(v)).toBe(0); expect(rangeOf(9)).toBe(9); });
  it('one sound cannot be more than MAX_GAIN times its designed level', () => { for (const v of [...junk.slice(0, 1), -3, 0]) expect(levelOf(v)).toBe(0); expect(levelOf(1e6)).toBe(MAX_GAIN); expect(levelOf(Infinity)).toBe(MAX_GAIN); expect(levelOf(0.5)).toBe(0.5); });
});
describe('distance', () => {
  it('full level at the source, nothing at the edge of the radius or past it', () => { expect(distanceGain(0, 300)).toBe(1); expect(distanceGain(300, 300)).toBe(0); expect(distanceGain(301, 300)).toBe(0); expect(distanceGain(150, 300)).toBeCloseTo(0.25, 10); expect(distanceGain(150, 300, 1)).toBeCloseTo(0.5, 10); expect(distanceGain(150, 300, 1.5)).toBeCloseTo(Math.pow(0.5, 1.5), 10); });
  it('falls all the way, never rises', () => { for (const f of [1, 1.5, 2]) { let last = 1; for (let d = 0; d <= 760; d += 5) { const g = distanceGain(d, 750, f); expect(g).toBeLessThanOrEqual(last); expect(g).toBeGreaterThanOrEqual(0); last = g; } expect(last).toBe(0); } });
  it('a radius of 0, below 0 or not a number is silence, not "everywhere"', () => { for (const r of [0, -1, -1e-9, NaN, -Infinity]) for (const d of [0, 1, 500]) expect(distanceGain(d, r), `d ${d} r ${r}`).toBe(0); for (const d of [NaN, Infinity]) expect(distanceGain(d, 300)).toBe(0); });
  it('sound takes distance / 343 s, capped', () => { expect(travelTime(343)).toBeCloseTo(1, 10); expect(travelTime(34.3)).toBeCloseTo(0.1, 10); expect(travelTime(1e6)).toBe(MAX_DELAY); for (const d of [0, -5, NaN]) expect(travelTime(d)).toBe(0); });
});
describe('who gets a voice', () => {
  const idle = (): Voice => ({ pri: 0, level: 0, start: 0, end: 0, far: false, key: 0, frame: -1 });
  const pool = (n: number, f: (i: number) => Partial<Voice>) => Array.from({ length: n }, (_, i) => ({ ...idle(), end: 10, ...f(i) }));
  it('rank counts first while a sound can be heard', () => { expect(score(8, 0.2)).toBeGreaterThan(score(7, 1)); expect(score(3, 0.5)).toBeGreaterThan(score(3, 0.2)); expect(score(9, 4)).toBeGreaterThan(score(8, 4)); });
  it('a rank the listener can barely hear stops protecting the sound', () => { expect(score(8, QUIET / 2)).toBeLessThan(score(3, 0.13)); expect(score(8, QUIET / 2)).toBeLessThanOrEqual(score(2, QUIET) + 0.1); expect(score(8, 0)).toBe(0); expect(score(8, QUIET)).toBeGreaterThan(score(7, QUIET)); });
  it('a free slot is used first', () => { const s = pool(4, (i) => ({ pri: 5, level: 0.5, end: i === 2 ? 0 : 10 })); expect(chooseSlot(s, 1, 0.1, false, 77, 1, 5)).toBe(2); });
  it('full: the voice worth least gives way, and only to a sound worth as much', () => {
    const s = pool(8, (i) => ({ pri: i === 5 ? 2 : 8, level: 0.5, start: i }));
    expect(chooseSlot(s, 3, 0.3, false, 77, 1, 5)).toBe(5); expect(chooseSlot(s, 1, 0.3, false, 77, 1, 5)).toBe(-1); expect(chooseSlot(pool(8, () => ({ pri: 8, level: 0.5 })), 9, 0.5, false, 77, 1, 5)).toBeGreaterThanOrEqual(0);
  });
  it('32 gunshots half a kilometre off do not keep a footstep behind you out (the reviewer\'s starvation case)', () => {
    const far = pool(32, (i) => ({ pri: 8, level: 0.02, far: true, key: 1000 + i, start: i * 0.01 })), footstep = chooseSlot(far, 3, 0.13, false, 77, 1, 5);
    expect(footstep).toBeGreaterThanOrEqual(0); expect(score(far[footstep].pri, far[footstep].level)).toBeLessThan(score(3, 0.13));
  });
  it('distant sounds leave NEAR_RESERVED voices alone', () => {
    const s = [...pool(32 - NEAR_RESERVED, () => ({ pri: 8, level: 0.9, far: true })), ...Array.from({ length: NEAR_RESERVED }, idle)];
    const far = chooseSlot(s, 8, 0.9, true, 77, 1, 5); expect(far).toBeLessThan(32 - NEAR_RESERVED); expect(far).toBeGreaterThanOrEqual(0); // takes over a far voice
    expect(chooseSlot(s, 8, 0.5, true, 77, 1, 5)).toBe(-1); // worth less than every far voice: dropped, the free slots stay free
    expect(chooseSlot(s, 3, 0.1, false, 77, 1, 5)).toBeGreaterThanOrEqual(32 - NEAR_RESERVED); // a near sound gets a reserved one
  });
  it('one stream holds STREAM_MAX voices: the next shot replaces its own oldest', () => {
    const s = [...pool(STREAM_MAX, (i) => ({ pri: 8, level: 0.5, key: 42, start: 5 - i })), ...Array.from({ length: 4 }, idle)];
    expect(chooseSlot(s, 8, 0.5, false, 42, 1, 5)).toBe(STREAM_MAX - 1); expect(chooseSlot(s, 8, 0.5, false, 43, 1, 5)).toBe(STREAM_MAX); expect(chooseSlot(s, 5, 0.5, false, 0, 1, 5)).toBe(STREAM_MAX);
  });
  it('a voice taken in this frame only gives way to a higher rank', () => {
    const s = pool(4, () => ({ pri: 9, level: 1, frame: 5 })); expect(chooseSlot(s, 9, 1, false, 77, 1, 5)).toBe(-1); expect(chooseSlot(s, 9, 1, false, 77, 1, 6)).toBeGreaterThanOrEqual(0);
  });
  it('stream keys: same sound within the same few metres', () => { expect(streamKey(3, 10.1, -20.2)).toBe(streamKey(3, 11.9, -21.9)); expect(streamKey(3, 10, -20)).not.toBe(streamKey(4, 10, -20)); expect(streamKey(3, 10, -20)).not.toBe(streamKey(3, 50, -20)); expect(streamKey(0, 0, 0)).not.toBe(0); });
});

// ---------------------------------------------------------------- synth.ts and the catalogue
describe('size', () => {
  it('a human is the reference; bigger is lower and longer, within limits', () => {
    expect(pitchFor(1)).toBe(1); expect(timeFor(1)).toBe(1);
    let p = Infinity, t = 0; for (const s of [0.01, 0.0896, 0.5, 1, 2, 8, 64, 176, 2000]) { expect(pitchFor(s)).toBeLessThanOrEqual(p); expect(timeFor(s)).toBeGreaterThanOrEqual(t); p = pitchFor(s); t = timeFor(s); }
    expect(pitchFor(1e-9)).toBe(2.4); expect(pitchFor(1e9)).toBe(0.2); expect(timeFor(1e-9)).toBe(0.6); expect(timeFor(1e9)).toBe(3.2); expect(pitchFor(0.0896)).toBeGreaterThan(1.9); expect(pitchFor(176)).toBeLessThan(0.25);
  });
  it('clamp turns not-a-number into the lower bound', () => { expect(clamp(NaN, 2, 5)).toBe(2); expect(clamp(9, 2, 5)).toBe(5); expect(clamp(-9, 2, 5)).toBe(2); expect(clamp(3, 2, 5)).toBe(3); });
  it('the seeded generator repeats and stays in [0, 1)', () => { const a = mulberry(7), b = mulberry(7), c = mulberry(8); let same = true, diff = false; for (let i = 0; i < 2000; i++) { const x = a(), y = b(), z = c(); if (x !== y) same = false; if (x !== z) diff = true; expect(x >= 0 && x < 1).toBe(true); } expect(same && diff).toBe(true); });
});
describe('catalogue', () => {
  it('every sound has a recipe and sane numbers', () => {
    expect(Object.keys(RECIPES).sort()).toEqual([...SOUND_NAMES].sort()); expect(SOUND_NAMES.length).toBeGreaterThanOrEqual(74);
    for (const n of SOUND_NAMES) { const d = SOUNDS[n]; expect(d.radius, n).toBeGreaterThanOrEqual(0); expect(Number.isInteger(d.priority) && d.priority >= 0 && d.priority <= 9, n).toBe(true); expect(d.durationS, n).toBeGreaterThan(0); expect(d.gain ?? 1, n).toBeGreaterThan(0); expect(d.gain ?? 1, n).toBeLessThanOrEqual(1.5); if (d.category === 'ui') expect(d.radius, n).toBe(0); }
  });
  it('ranges come from the game rules', () => {
    expect(SOUNDS.shotPistol.radius).toBe(WEAPONS.pistol.loudness); expect(SOUNDS.shotSmg.radius).toBe(WEAPONS.smg.loudness); expect(SOUNDS.shotRifle.radius).toBe(WEAPONS.rifle.loudness); expect(SOUNDS.shotSniper.radius).toBe(WEAPONS.sniper.loudness);
    expect(SOUNDS.footstep.radius).toBe(CONFIG.sound.footstepRadius); expect(SOUNDS.cough.radius).toBe(CONFIG.smoke.coughRadius); expect(SOUNDS.explosion.radius).toBe(CONFIG.sound.explosionRadius); expect(LOOPS.carEngine.radius).toBe(CONFIG.vehicle.idleAudibleRadius);
  });
  it('the guns differ in length by a third or more, shortest to longest', () => { const d = [SOUNDS.shotSmg, SOUNDS.shotPistol, SOUNDS.shotRifle, SOUNDS.shotSniper].map((s) => s.durationS); for (let i = 1; i < d.length; i++) expect(d[i] / d[i - 1]).toBeGreaterThanOrEqual(1.3); });
});

// ---------------------------------------------------------------- the real mixer on the stand-in
describe('GameAudio never throws into the game\'s frame', () => {
  const cases = hostile();
  it(`${cases.length} hostile calls, each twice on a mixer of its own`, () => {
    expect(cases.length).toBeGreaterThan(300); const threw: string[] = [];
    for (const [name, f] of cases) { const { a, frame } = mixer(); try { f(a); frame(); f(a); frame(); a.stopAll(); frame(0.1); } catch (e) { threw.push(`${name}: ${String(e)}`); } }
    expect(threw).toEqual([]);
  });
  it('all of them in one frame, then the mixer still plays', () => { const { a, frame } = mixer(); for (const [, f] of cases) f(a); frame(); for (const [, f] of cases) f(a); frame(8); a.stopAll(); frame(0.2); a.propagation = false; expect(a.play('shotPistol', { x: 0, y: EAR, z: -3 })).not.toBe(0); });
  it('every recipe builds for a six-inch player, a human and a 300 m giant, soft and hard', () => {
    for (const scale of [0.0896, 1, 176]) for (const strength of [0, 1]) { const { a, frame } = mixer(); a.propagation = false; for (const n of SOUND_NAMES) { frame(12); expect(a.play(n, { x: 0, y: EAR, z: -1, scale, strength, rate: 90, radius: 50 }), `${n} at scale ${scale}`).not.toBe(0); } }
  });
  it('before unlock() every call is a silent no-op', () => { const a = new GameAudio(); for (const [, f] of cases) f(a); expect(a.activeVoices()).toBe(0); expect(a.ctx).toBe(null); expect(a.play('explosion', { x: 0, y: 0, z: -3 })).toBe(0); a.stopAll(); });
});
describe('range is a rule of the game', () => {
  it('a world sound with no range is not played, by either interface', () => {
    for (const r of [0, -1, -1e-9, NaN, Infinity, -Infinity]) {
      const { a } = mixer(); a.propagation = false;
      expect(a.play('cough', { x: 0, y: EAR, z: -500, radius: r }), `radius ${r}`).toBe(0); expect(a.play('footstep', { x: 0, y: 0, z: -1, radius: r }), `radius ${r}`).toBe(0);
      a.shot('pistol', 0, EAR, -500, r); a.footstep(0, 0, -1, r, 1.7, false); a.explosion(0, 0, -3, r); a.blade(0, 0, -1, r, true); a.impact(0, 0, -1, r); a.reload(0, 0, -1, r); a.destruction(0, 0, -3, r, 40);
      expect(a.activeVoices(), `radius ${r}`).toBe(0); expect(a.debug().pending).toBe(0);
      a.vehicle(1, taxi({ z: -500, radius: r })); a.engine(2, 0, 0.8, -500, 20, true, r, false); expect(a.debug().engines, `engine, radius ${r}`).toBe(0);
    }
  });
  it('out of range is silent, in range plays, and an interface cue needs no position', () => { const { a } = mixer(); a.propagation = false; expect(a.play('footstep', { x: 0, y: 0, z: -40 })).toBe(0); expect(a.play('footstep', { x: 0, y: 0, z: -3 })).not.toBe(0); expect(a.play('uiClick')).not.toBe(0); expect(a.play('cough')).not.toBe(0); });
});
describe('voices', () => {
  it('never more than MAX_VOICES, and a nearby step always finds one under far-off automatic fire', () => {
    const { a, frame } = mixer(); let refused = 0, asked = 0, most = 0, waiting = 0;
    for (let f = 1; f <= 240; f++) { // four seconds at 60 frames a second: three submachine guns 250 m away, ten shots a second each
      if (f % 6 === 0) for (let i = 0; i < 3; i++) a.shot('smg', i * 40, EAR, -250, 300);
      if (f % 30 === 0) { asked += 2; if (!a.play('footstep', { x: 2, y: 0, z: -3, occluded: false })) refused++; if (!a.play('reload', { x: 2, y: 1, z: -3, occluded: false })) refused++; }
      frame(); most = Math.max(most, a.activeVoices()); waiting = Math.max(waiting, a.debug().pending);
    }
    expect(asked).toBe(16); expect(refused).toBe(0); expect(most).toBeLessThanOrEqual(MAX_VOICES); expect(most).toBeLessThan(20); expect(waiting).toBeGreaterThan(10); // the shots wait in the list while they travel, they do not sit on voices
  });
  it('a sound that has not arrived yet holds no voice, arrives on time, and can be cancelled', () => {
    const { a, frame, ctx } = mixer(); const h = a.play('cough', { x: 0, y: EAR, z: -343, occluded: false }); expect(h).toBeLessThan(0); expect(a.activeVoices()).toBe(0); expect(a.debug().pending).toBe(1);
    while (ctx.currentTime < 0.9) frame(); expect(a.activeVoices()).toBe(0); while (ctx.currentTime < 1.05) frame(); expect(a.activeVoices()).toBe(1); expect(a.debug().pending).toBe(0);
    const g = a.play('cough', { x: 0, y: EAR, z: -343, occluded: false }); a.stop(g); expect(a.debug().pending).toBe(0); while (ctx.currentTime < 2.6) frame(); expect(a.activeVoices()).toBe(0);
  });
  it('one frame cannot build five hundred voices', () => {
    const { a, ctx, frame } = mixer(); a.propagation = false; frame(); const before = ctx.created; let ok = 0; for (let i = 0; i < 500; i++) if (a.play('explosion', { x: (i % 9) * 5 - 20, y: EAR, z: -3 - (i % 7) * 5, occluded: false })) ok++;
    expect(ok).toBeLessThanOrEqual(12); expect(ctx.created - before).toBeLessThan(400);
    frame(); const b2 = ctx.created; ok = 0; for (let i = 0; i < 500; i++) { const n = SOUND_NAMES[i % SOUND_NAMES.length]; if (a.play(n, SOUNDS[n].radius > 0 ? { x: (i % 9) - 4, y: EAR, z: -2 - (i % 5), occluded: false } : undefined)) ok++; }
    expect(ok).toBeLessThanOrEqual(MAX_VOICES + 12); expect(a.activeVoices()).toBeLessThanOrEqual(MAX_VOICES); expect(ctx.created - b2).toBeLessThan(1500);
  });
  it('one gun firing holds at most STREAM_MAX voices', () => { const { a, frame } = mixer(); a.propagation = false; for (let i = 0; i < 12; i++) { a.shot('smg', 3, EAR, -6, 300); frame(0.001); } expect(a.activeVoices()).toBe(STREAM_MAX); });
  it('stop() ends a voice and takes any handle without complaint', () => { const { a, frame } = mixer(); const h = a.play('bandage', { x: 0, y: 1, z: -0.5 }); expect(a.activeVoices()).toBe(1); a.stop(h); frame(0.1); expect(a.activeVoices()).toBe(0); for (const x of [0, -1, 31, 1e12, NaN, undefined as unknown as number]) a.stop(x); a.stop(h, NaN); a.stop(h, -1); });
});
describe('continuous voices', () => {
  it('six engine voices and two helicopter voices, the nearest keep them', () => {
    const { a, frame } = mixer();
    for (let f = 0; f < 30; f++) { for (let i = 0; i < 9; i++) a.vehicle(i + 1, taxi({ z: -300 + i * 30 })); a.heli(1, heli({ x: 900 })); a.heli(2, heli({ x: -900 })); if (f > 10) a.heli(3, heli({ y: 40 })); frame(); }
    const d = a.debug(); expect(d.engines).toBe(6); expect(d.helis).toBe(2); expect(inside(a).helis.map((v) => v.id)).toContain(3); // the helicopter overhead took a voice from one 900 m away
    expect(inside(a).eng.map((v) => v.id).sort()).toEqual([4, 5, 6, 7, 8, 9]);
  });
  it('an engine holds through slow frames and goes quiet when its vehicle is no longer updated', () => {
    const { a, frame } = mixer(); const t = taxi();
    for (let f = 0; f < 8; f++) { a.vehicle(1, t); frame(0.5); } expect(inside(a).eng[0].level).toBeGreaterThan(0.5); // two frames a second: 0.5 s without an update is not "gone"
    for (let f = 0; f < 4; f++) { a.vehicle(1, t); frame(2.5); } expect(a.debug().engines).toBe(1);
    for (let f = 0; f < 40; f++) frame(); expect(a.debug().engines).toBe(1); expect(inside(a).eng[0].level).toBe(0); // 40 frames with no update: faded, and still plugged in although its last update is 3 s old
    for (let f = 0; f < 150; f++) frame(); expect(a.debug().engines).toBe(0); // freed two seconds after the fade
  });
  it('stopAll() empties everything and can be followed by a new match', () => {
    const { a, frame } = mixer(); for (const k of ['neonBuzz', 'lampHum', 'fridgeHum', 'barMurmur'] as const) a.addEmitter(k, 1, EAR, -2);
    a.vehicle(1, taxi()); a.heli(1, heli()); a.drunk(1); a.heartbeat(90); a.play('cough', { x: 0, y: EAR, z: -300 }); frame(); expect(a.debug().emittersPlaying).toBe(4);
    a.stopAll(); const d = a.debug(); expect([d.engines, d.helis, d.emitters, d.pending]).toEqual([0, 0, 0, 0]); frame(0.1); frame(0.1);
    a.addEmitter('barMurmur', 1, EAR, -2); a.vehicle(1, taxi()); frame(); expect(a.debug().engines).toBe(1); expect(a.debug().emittersPlaying).toBe(1); a.stopAll(); a.stopAll();
  });
  it('holding every input still writes no AudioParam at all', () => {
    const { a, frame } = mixer(); const t = taxi({ rpm: 0.37, load: 0.63, throttle: 0.37, slip: 0.2, rumble: 0.6 }), h = heli({ own: true, cabin: 0.4 }), params = new Set<FakeParam>();
    const step = () => { a.vehicle(1, t); a.heli(1, h); a.drunk(0.5); a.muffle(0.2); frame(); }; for (let i = 0; i < 30; i++) step();
    const q = (a as unknown as { eng: { ps: FakeParam[] }[]; helis: { ps: FakeParam[] }[] }); for (const v of [...q.eng, ...q.helis]) for (const p of v.ps) if (p) params.add(p);
    const before = [...params].reduce((s, p) => s + p.writes, 0); for (let i = 0; i < 60; i++) step(); expect(params.size).toBeGreaterThan(30); expect([...params].reduce((s, p) => s + p.writes, 0)).toBe(before);
  });
});
