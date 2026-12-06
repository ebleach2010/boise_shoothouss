import { readFileSync } from 'node:fs';
import path from 'node:path';
import { World, MapData, LobbyPlayer, GameEvent, emptyInput } from '@dr/shared';
import { Match, Player } from '../src/gameplay/match';

let cached: World | null = null;
export function world() { return (cached ??= new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData)); }
export const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));

/** A match with everyone on foot, standing in a line on an open stretch of road, protection expired. */
export function arena(n = 2, opts: { winHeight?: number } = {}) {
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
export const aim = (a: Player, b: Player) => { const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz); return [dx / d, dy / d, dz / d]; };
export function run(m: Match, seconds: number) { for (let i = 0; i < Math.round(seconds * 30); i++) m.tick(); }
/** Have `a` shoot `b` until b dies (refilling ammo so the test is about damage, not scarcity). */
export function eliminate(m: Match, a: Player, b: Player) {
  for (let i = 0; i < 4000 && b.alive; i++) { a.ammo[a.weapon] && (a.ammo[a.weapon].mag = 8); a.reloadUntil = 0; b.protectedUntil = 0; m.fire(a.id, aim(a, b)); m.tick(); }
  if (b.alive) throw new Error('could not eliminate');
}
export { emptyInput };
