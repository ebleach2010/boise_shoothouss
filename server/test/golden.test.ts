/**
 * Golden traces: whole matches driven by seeded pseudo-random inputs, reduced to one hash of every snapshot and
 * every event. They exist to catch ACCIDENTAL behaviour changes while match.ts is being split into systems:
 * a refactor must leave these hashes exactly as they are.
 *
 * If you change gameplay ON PURPOSE the hashes will change. Then (and only then) update the constants below in the
 * same commit and say in the commit message what changed and why. To print the current values:
 *   GOLDEN_PRINT=1 npx vitest run server/test/golden.test.ts
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CONFIG, emptyInput, LobbyPlayer } from '@dr/shared';
import { Match } from '../src/gameplay/match';
import { world, arena } from './helpers';

const ACTIONS = ['reload', 'flash', 'enter', 'exit', 'engine', 'lights', 'pickup', 'heal', 'weapon'];
function lcg(seed: number) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
function hasher() { let h = 0x811c9dc5; return { add(str: string) { for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); } }, get: () => (h >>> 0).toString(16).padStart(8, '0') }; }

/** Drive every player of `m` with seeded random movement, aiming, firing and actions for `ticks` ticks. */
function drive(m: Match, ticks: number, seed: number, opts: { grow?: boolean } = {}) {
  const rnd = lcg(seed); const H = hasher(); let events = 0; m.onEvent = (e) => { events++; H.add(JSON.stringify(e)); };
  const ids = [...m.players.keys()]; const seq = new Map(ids.map((id) => [id, 0]));
  for (let t = 0; t < ticks; t++) {
    for (const id of ids) {
      const p = m.players.get(id)!; if (p.bot) continue;
      const s = seq.get(id)! + 1; seq.set(id, s);
      const other = m.players.get(ids[Math.floor(rnd() * ids.length)])!;
      const toward = Math.atan2(-(other.x - p.x), -(other.z - p.z));
      const yaw = rnd() < 0.7 ? toward + (rnd() - 0.5) * 0.3 : rnd() * Math.PI * 2;
      m.queueInput(id, { ...emptyInput(s), mx: rnd() * 2 - 1, my: rnd() * 2 - 0.5, yaw, pitch: (rnd() - 0.5) * 0.4, sneak: rnd() < 0.1, cover: rnd() < 0.15, rampage: rnd() < 0.5, throttle: rnd() * 2 - 0.6, steer: rnd() * 2 - 1, brake: rnd() < 0.05 });
      if (rnd() < 0.25) { const dx = other.x - p.x, dy = other.h * 0.5 - p.h * 0.62 + (rnd() - 0.5) * 0.2, dz = other.z - p.z; const d = Math.hypot(dx, dy, dz) || 1; m.fire(id, [dx / d, dy / d, dz / d], rnd() * 0.1); }
      if (rnd() < 0.06) m.action(id, ACTIONS[Math.floor(rnd() * ACTIONS.length)], Math.floor(rnd() * 8));
      if (opts.grow && rnd() < 0.004) m.debug(id, 'grow', Math.floor(rnd() * 9), 0);
      if (rnd() < 0.003) m.debug(id, 'give', 0, 0);
    }
    m.tick();
    if (t % 3 === 0) H.add(JSON.stringify(m.snapshot()));
  }
  const kills = [...m.players.values()].reduce((n, p) => n + p.lifetimeKills, 0);
  return { hash: H.get(), events, kills, destroyed: m.destroyed.size };
}
const roster = (n: number, bots: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: i >= n - bots }));
const print = process.env.GOLDEN_PRINT === '1';
const check = (name: string, got: ReturnType<typeof drive>, want: string) => { if (print) console.log(`GOLDEN ${name}: '${got.hash}'  (${got.events} events, ${got.kills} kills, ${got.destroyed} buildings destroyed)`); else expect(got.hash).toBe(want); };

describe('golden traces (behaviour must not drift during refactors)', () => {
  it('is deterministic: the same seed gives the same trace twice', () => {
    const a = drive(arena(4).m, 600, 99), b = drive(arena(4).m, 600, 99);
    expect(a.hash).toBe(b.hash); expect(a.events).toBeGreaterThan(20);
  });
  it('A: four players on foot at close range, 60 s of chaos', () => {
    const got = drive(arena(4).m, 1800, 1234); if (!print) { expect(got.kills).toBeGreaterThan(0); } check('A', got, GOLDEN.A);
  });
  it('B: same, with growth changes so rampage, stomps and building destruction run', () => {
    const got = drive(arena(4).m, 1800, 4321, { grow: true }); check('B', got, GOLDEN.B);
  });
  it('C: a normal match start (taxis at spawn points), two humans and two bots, 100 s', () => {
    const got = drive(new Match(world(), roster(4, 2), { seed: 2024 }), 3000, 777); check('C', got, GOLDEN.C);
  });
});

describe('golden traces with every switch off: the v1 game is still there, byte for byte', () => {
  const features = { ...CONFIG.features };
  beforeEach(() => { for (const k of Object.keys(CONFIG.features) as (keyof typeof CONFIG.features)[]) CONFIG.features[k] = false; });
  afterEach(() => { Object.assign(CONFIG.features, features); });
  it('A, B and C hash as before any build switched on (the registered systems of the builds do nothing while their switch is off)', () => {
    check('A0', drive(arena(4).m, 1800, 1234), GOLDEN_OFF.A);
    check('B0', drive(arena(4).m, 1800, 4321, { grow: true }), GOLDEN_OFF.B);
    check('C0', drive(new Match(world(), roster(4, 2), { seed: 2024 }), 3000, 777), GOLDEN_OFF.C);
  });
});

// The switches as the tree has them. move2 on (Build 2): characters accelerate (stepPlayer2) instead of v1's instant
// speed (A e1c35271, B 1af39004, C 7184f0ef). chassis on (Build 3): taxis are rigid bodies (VSnap.y q sa, VF.grounded)
// and a driven taxi in C crashes into another (vhit, CAUSE.crash damage). lighting on (Build 1): C 91564489 -> 53b5532a, A and B
// unchanged (they have no bots). C's two bots now target only someone services.canSee says they can make out (light system,
// canSeeTarget); at night across this map they never can (0 of 17,634 asks), so they wander instead of chasing, from tick 4,
// and the humans' "aim at a random other player" follows the moved bots (player 0's own grenade kills him twice, not once).
// With canSee forced to true and the light system on, C hashes 91564489 again (b1i gate, golden.md).
const GOLDEN = { A: '280efc69', B: '947996b8', C: '53b5532a' };
const GOLDEN_OFF = { A: 'f2f0faff', B: 'aa8e11c5', C: 'ab3bccf5' }; // every switch off: the v1 prototype (+ rejoin fix 485495b)
