export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export function angleDelta(a: number, b: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
export const lerpAngle = (a: number, b: number, t: number) => a + angleDelta(a, b) * t;
export const finite = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
/** FNV-1a 32-bit hash of a string (unsigned). Exact integer maths: identical on every engine. Used for RNG stream seeds and the config fingerprint. */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
/**
 * Seed of a named random stream: mulberry32(streamSeed(key, 'loot')). The mix is the first output of mulberry32 over
 * key + fnv1a(name): lossy (mulberry32's output is not a permutation of its state), so one stream's seed does not
 * hand back the key, or another stream's seed, by arithmetic. A 32-bit number can still be searched: the rule that
 * actually protects server-only streams is that neither their key nor anything derived from it is ever sent. The
 * server's key is MatchOpts.sk, drawn apart from the match seed (which the start message gives away); the public
 * world seed MatchInit.ws is a third, independent random number (docs/BUILD_CONTRACTS.md, determinism rule 5).
 */
export const streamSeed = (seed: number, stream: string): number => Math.floor(mulberry32(((seed >>> 0) + fnv1a(stream)) >>> 0)() * 4294967296) >>> 0;
