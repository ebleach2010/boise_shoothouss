/**
 * The arithmetic of the mixer with no Web Audio in it, so it can be unit-tested under node (tools/audio/audio.test.ts):
 * cleaning up numbers that arrive from the game, the distance law, and who gets a voice when all of them are busy.
 */

// ---- numbers from outside. The game hands over physics values; one NaN in an AudioParam call throws out of the caller's frame.
/** `v` if it is a real number, else `d`. */
export const fin = (v: number, d = 0) => (Number.isFinite(v) ? v : d);
/** 0..1; anything that is not a number becomes `d`. */
export const unit = (v: number, d = 0) => (typeof v !== 'number' ? d : v >= 0 ? (v <= 1 ? v : v === Infinity ? d : 1) : v < 0 ? (v === -Infinity ? d : 0) : d); // typeof: null >= 0 is true in JavaScript, and a message can carry a null
/** 0..1 for values that come signed (tyre slip, bank): the sign is only a direction. */
export const mag = (v: number, d = 0) => (typeof v !== 'number' ? d : unit(v < 0 ? -v : v, d));
/** Emitter height / 1.7 m. Zero, negative and non-numbers mean "nobody told us": human. */
export const sizeOf = (s: number) => (typeof s === 'number' && s > 0 && s < Infinity ? (s < 0.01 ? 0.01 : s > 2000 ? 2000 : s) : 1);
/** An audible range in metres, or 0 for "cannot be heard" (zero, negative, not a number, infinite). */
export const rangeOf = (r: number) => (typeof r === 'number' && r > 0 && r < 1e7 ? r : 0);
/** Extra level on a voice: 0..MAX_GAIN, 0 for anything else. One sound must not be able to hold the compressor shut for everything after it. */
export const MAX_GAIN = 4;
export const levelOf = (g: number) => (typeof g === 'number' && g > 0 ? (g < MAX_GAIN ? g : MAX_GAIN) : 0);

// ---- distance
/** Gain at `d` metres of a sound heard to `radius`: 1 at the source, 0 at the edge and beyond. NaN in = 0 out. */
export function distanceGain(d: number, radius: number, falloff = 2): number {
  const k = 1 - d / radius; if (!(k > 0) || !(radius > 0)) return 0; return k >= 1 ? 1 : falloff === 2 ? k * k : falloff === 1 ? k : Math.pow(k, falloff);
}
export const SOUND_SPEED = 343, MAX_DELAY = 3;
/** Seconds a sound takes to cover `d` metres (capped, so a rocket two kilometres off is not forgotten before it lands). */
export const travelTime = (d: number) => (d > 0 ? Math.min(MAX_DELAY, d / SOUND_SPEED) : 0);

// ---- the voice pool
export interface Voice {
  pri: number;      // catalogue rank 0..9
  level: number;    // gain at the listener when it started
  start: number; end: number; // context clock; the slot is free once end <= now
  far: boolean;     // further than NEAR_M from the listener when it started
  key: number;      // stream: the same sound from the same few metres (one gun firing)
  frame: number;    // mixer frame in which the slot was claimed
}
/** Under this gain at the listener a sound's rank stops protecting it: a gunshot half a kilometre off is not worth more than the footstep behind you. */
export const QUIET = 0.05;
/** One stream (a gun firing, a can bouncing) holds at most this many voices; the oldest gives way to the next shot. */
export const STREAM_MAX = 4;
/** Sounds starting within NEAR_M metres always find NEAR_RESERVED voices that distant sounds may not use. */
export const NEAR_M = 15, NEAR_RESERVED = 4;
/**
 * How much a voice is worth keeping: rank first, loudness at the listener second. Below QUIET the rank fades with the
 * square of the level, so at half of QUIET a rank 8 gunshot is worth what a rank 2 sound is.
 */
export function score(pri: number, level: number): number { const a = level >= QUIET ? 1 : level > 0 ? (level / QUIET) * (level / QUIET) : 0; return pri * a * 4 + Math.min(3.5, level * 3); }
/** Stream key: sound index and a 4 m cell. Two guns side by side share a stream, which is what the ear does with them too. */
export const streamKey = (sound: number, x: number, z: number) => ((sound + 1) * 73856093) ^ (Math.floor(x / 4) * 19349663) ^ (Math.floor(z / 4) * 83492791);
/**
 * Which slot a new sound gets: the index of a free one, or of a busy one it may cut off (slots[i].end > now tells the
 * caller which), or -1 = the new sound is dropped. In order:
 *  1. its own stream is at STREAM_MAX: the oldest voice of that stream;
 *  2. a free slot, unless the sound is far and distant sounds already hold all but NEAR_RESERVED;
 *  3. the busy slot worth least, if it is worth no more than the new sound. A slot claimed in this same frame only gives
 *     way to a higher rank, so a burst of equal sounds in one frame cannot rebuild the same voice over and over.
 * `key` 0 = no stream (interface sounds).
 */
export function chooseSlot(slots: readonly Voice[], pri: number, level: number, far: boolean, key: number, now: number, frame: number): number {
  let free = -1, same = 0, oldest = -1, fars = 0, worst = -1, worstScore = Infinity, worstFar = -1, worstFarScore = Infinity;
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i]; if (s.end <= now) { if (free < 0) free = i; continue; }
    if (key !== 0 && s.key === key) { same++; if (oldest < 0 || s.start < slots[oldest].start) oldest = i; }
    if (s.far) fars++;
    if (s.frame === frame && s.pri >= pri) continue; // taken this frame by something at least as important: not up for grabs
    const sc = score(s.pri, s.level);
    if (sc < worstScore || (sc === worstScore && s.start < slots[worst].start)) { worstScore = sc; worst = i; }
    if (s.far && (sc < worstFarScore || (sc === worstFarScore && s.start < slots[worstFar].start))) { worstFarScore = sc; worstFar = i; }
  }
  if (same >= STREAM_MAX) return oldest;
  const full = far && fars >= slots.length - NEAR_RESERVED; // distant sounds have had their share
  if (free >= 0 && !full) return free;
  const mine = score(pri, level); if (full) return worstFar >= 0 && worstFarScore <= mine ? worstFar : -1;
  return worst >= 0 && worstScore <= mine ? worst : -1;
}
