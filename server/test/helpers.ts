import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { WebSocket } from 'ws';
import { World, MapData, LobbyPlayer, GameEvent, MeSnap, ServerMsg, Snapshot, emptyInput } from '@dr/shared';
import { Match, MatchOpts, Player } from '../src/gameplay/match';
import type { HookName, MatchSystem, SystemId } from '../src/gameplay/system';

let cached: World | null = null;
export function world() { return (cached ??= new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData)); }
export const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));

/** A match with everyone on foot, standing in a line on an open stretch of road, protection expired. */
export function arena(n = 2, opts: MatchOpts = {}) {
  const w = world(); const m = new Match(w, roster(n), { seed: 7, ...opts }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  const ps = [...m.players.values()];
  const spot = openSpot(w);
  ps.forEach((p, i) => { m.action(p.id, 'exit'); p.x = spot.x + i * 0.5; p.z = spot.z; p.protectedUntil = 0; });
  events.length = 0;
  return { m, w, ps, events, spot };
}
/** find a place with no obstacles within 12 m */
export function openSpot(w: World) {
  for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) {
    let ok = true;
    for (let a = 0; a < 8 && ok; a++) for (const d of [0, 3, 6, 9, 12]) { const p = { x: x + Math.cos(a * 0.785) * d, z: z + Math.sin(a * 0.785) * d }; const q = { ...p }; if (w.collideCircle(q, 0.5, 1.2) || w.buildingAt(p.x, p.z)) { ok = false; break; } }
    if (ok) return { x, z };
  }
  throw new Error('no open spot');
}
/** Makes `p` permanently `h` metres tall, the way a test says "this one is a giant": the body and the height that counts for damage and victory together. */
export const setSize = (p: Player, h: number) => { p.baseH = h; p.h = h; };
/** The private block of a per-recipient snapshot without the movement state every recipient gets (size.test.ts owns `mv`). */
export const priv = (s: Snapshot): MeSnap => { const { mv: _mv, ...rest } = s.me ?? {}; return rest; };
export const aim = (a: Player, b: Player) => { const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz); return [dx / d, dy / d, dz / d]; };
export function run(m: Match, seconds: number) { for (let i = 0; i < Math.round(seconds * 30); i++) m.tick(); }
/** Have `a` shoot `b` until b dies (refilling ammo so the test is about damage, not scarcity). */
export function eliminate(m: Match, a: Player, b: Player) {
  for (let i = 0; i < 4000 && b.alive; i++) { a.ammo[a.weapon] && (a.ammo[a.weapon].mag = 8); a.reloadUntil = 0; b.protectedUntil = 0; m.fire(a.id, aim(a, b)); m.tick(); }
  if (b.alive) throw new Error('could not eliminate');
}
export { emptyInput };

/** Stand-in for a socket: records everything the server sends to this client. */
export function sock() { const out: ServerMsg[] = []; return { ws: { readyState: 1, send: (s: string) => out.push(JSON.parse(s)), close() {} } as unknown as WebSocket, out }; }

// one entry per hook of the contract: the Record type makes a hook added to MatchSystem a compile error here until it is listed
const EVERY_HOOK: Record<HookName, 1> = { init: 1, onSpawn: 1, onRemove: 1, onRejoin: 1, preTick: 1, playerPre: 1, onInput: 1, move: 1, postMove: 1, playerPost: 1, tick: 1, postTick: 1,
  onAction: 1, allowFire: 1, onFire: 1, modifyShot: 1, afterFire: 1, modifyDamage: 1, onDamage: 1, onKill: 1, onDestroy: 1, writePlayer: 1, writeVehicle: 1, writeSnapshot: 1, writeMe: 1,
  hidePlayer: 1, writeInit: 1, onDebug: 1 };
export const HOOKS = Object.keys(EVERY_HOOK) as HookName[];
/**
 * A system that writes `<id>.<hook>` into `log` for every hook of the contract and then runs the matching function of
 * `act`, if any, returning what it returns. `only` limits what is logged (the functions of `act` always run).
 */
export function recorder(id: SystemId, log: string[], act: Partial<MatchSystem> = {}, only?: HookName[]): MatchSystem {
  const s: Record<string, unknown> = { id };
  for (const h of HOOKS) s[h] = (...a: unknown[]) => { if (!only || only.includes(h)) log.push(`${id}.${h}`); return (act[h] as ((...x: unknown[]) => unknown) | undefined)?.(...a); };
  return s as unknown as MatchSystem;
}
