import { readFileSync } from 'node:fs';
import { World, MapData, LobbyPlayer, GameEvent, emptyInput, CONFIG, WEAPONS, heightForKills, maxHealthForKills, playerRadius, playerSpeed, DT, mulberry32 } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match, Player } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
export * from '/home/user/boise_shoothouss/shared/src/index.ts';
export { Match };
export type { Player };
let cached: World | null = null;
export function world() { return (cached ??= new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData)); }
export const roster = (n: number, bots = 0): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: i >= n - bots }));
export function mk(n = 2, opts: { winHeight?: number; seed?: number; bots?: number } = {}) {
  const w = world(); const m = new Match(w, roster(n, opts.bots ?? 0), { seed: opts.seed ?? 7, winHeight: opts.winHeight }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  return { m, w, ps: [...m.players.values()], events };
}
export function openSpot(w: World, R = 12) {
  for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) {
    let ok = true;
    for (let a = 0; a < 8 && ok; a++) for (const d of [0, 3, 6, 9, 12]) { const p = { x: x + Math.cos(a * 0.785) * d, z: z + Math.sin(a * 0.785) * d }; const q = { ...p }; if (w.collideCircle(q, 0.5, 1.2) || w.buildingAt(p.x, p.z)) { ok = false; break; } }
    if (ok) return { x, z };
  }
  throw new Error('no open spot');
}
/** everyone on foot at an open spot, protection off */
export function arena(n = 2, opts: { winHeight?: number; seed?: number } = {}) {
  const r = mk(n, opts); const spot = openSpot(r.w);
  r.ps.forEach((p, i) => { r.m.action(p.id, 'exit'); p.x = spot.x + i * 0.5; p.z = spot.z; p.protectedUntil = 0; });
  r.events.length = 0; return { ...r, spot };
}
export const aim = (a: Player, b: Player) => { const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz); return [dx / d, dy / d, dz / d]; };
export function run(m: Match, seconds: number) { for (let i = 0; i < Math.round(seconds * 30); i++) m.tick(); }
export function setKills(p: Player, k: number) { p.kills = k; p.h = heightForKills(k); p.maxHp = maxHealthForKills(k); p.hp = p.maxHp; }
export { emptyInput };
