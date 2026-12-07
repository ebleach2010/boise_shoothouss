/**
 * Shared set-up of the Build 3 server tests (vehicles, seats2, deploy): a proving-ground match with the vehicles and
 * deploy systems and a stand-in for Build 2's knockdown that records services.knock. Not a test file itself.
 */
import { World, buildProvingGround, emptyInput, type GameEvent, type InputCmd } from '@dr/shared';
import { Match, type Player } from '../src/gameplay/match';
import { vehicles } from '../src/gameplay/systems/vehicles';
import { deploy } from '../src/gameplay/systems/deploy';
import type { MatchSystem } from '../src/gameplay/system';
import { roster } from './helpers';

/** A stand-in for Build 2's knockdown system: records services.knock. */
export function knockRecorder(log: { id: number; vx: number; vz: number; ticks: number; cause: number; by: number }[]): MatchSystem {
  return { id: 'knockdown', init(m) { m.services.knock = (p, vx, vz, ticks, cause, by) => { log.push({ id: p.id, vx, vz, ticks, cause, by }); return true; }; } };
}
export function setup(n: number, opts: { seed?: number; systems?: MatchSystem[] } = {}) {
  const vs = vehicles(), knocks: { id: number; vx: number; vz: number; ticks: number; cause: number; by: number }[] = [];
  const m = new Match(new World(buildProvingGround()), roster(n), { seed: opts.seed ?? 3, systems: [vs, deploy(), knockRecorder(knocks), ...(opts.systems ?? [])] });
  const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e); m.onPrivate = (id, msg) => { if (msg.t === 'ev') ev.push({ ...msg.e, to: id } as GameEvent); };
  const ps = [...m.players.values()]; for (const p of ps) p.protectedUntil = 0;
  return { m, vs, ev, ps, knocks };
}
let seq = 1;
/** The next input sequence number (one counter for every test file, so a command is never stale). */
export const nextSeq = () => seq++;
/** `ticks` ticks, each with one command of `p` carrying `inp`. */
export const drive = (m: Match, p: Player, inp: Partial<InputCmd>, ticks: number) => {
  for (let t = 0; t < ticks; t++) { m.queueInput(p.id, { ...emptyInput(seq++), yaw: p.yaw, pitch: p.pitch, ...inp }); m.tick(); }
};
export const idle = (m: Match, ticks: number) => { for (let t = 0; t < ticks; t++) m.tick(); };
/** Moves a vehicle the way a scene's set-up does: the system rebuilds the body at rest there. */
export const put = (m: Match, id: number, x: number, z: number, yaw: number) => { const v = m.vehicles[id]; v.x = x; v.z = z; v.yaw = yaw; v.speed = 0; };
