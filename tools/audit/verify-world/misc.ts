// Run: cd /home/user/boise_shoothouss && npx tsx /tmp/claude-0/s/403591834359/scratchpad/audit/verify-world/misc.ts
import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, LobbyPlayer, GameEvent, emptyInput, stepVehicle, playerRadius, heightForKills, WEAPON_ORDER } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const out = (k: string, v: unknown) => console.log(k.padEnd(66), typeof v === 'string' ? v : JSON.stringify(v));
const ent = w.buildings.filter((b) => b.doorEdges);
// counters
const byCat: Record<string, [number, number]> = {}; let withC = 0;
for (const b of ent) { const has = w.getInterior(b).boxes.some((x) => x.kind === 'counter'); (byCat[b.cat] ??= [0, 0])[1]++; if (has) { byCat[b.cat][0]++; withC++; } }
out('interiors with a counter box / enterable; by category [with, total]', [withC, ent.length, byCat]);
const re = /\bbar\b|pub\b|tavern|saloon|brew|lounge|chevron|shell|sinclair|stinker|jacksons|extramile|maverik/i;
out('bar/gas-named buildings: id:name:cat:enterable:hasCounter', w.buildings.filter((b) => b.name && re.test(b.name)).map((b) => `${b.id}:${b.name}:${b.cat}:${b.doorEdges ? 'ent' : 'solid'}:${b.doorEdges ? w.getInterior(b).boxes.some((x) => x.kind === 'counter') : '-'}`));
// is there standing room on BOTH sides of a counter (staff side + customer side)? free = inside footprint, >0.5 m from outline, not in another box
let both = 0, tested = 0; const tmp = { e: 0, x: 0, z: 0, s: 0 };
for (const b of ent) { const it = w.getInterior(b); const c = it.boxes.find((x) => x.kind === 'counter'); if (!c) continue; tested++;
  const side = (sgn: number) => { const x = c.x - c.uz * (c.hv + 0.5) * sgn, z = c.z + c.ux * (c.hv + 0.5) * sgn; if (!w.pointInBuilding(b, x, z) || w.closestOnOutline(b, x, z, tmp) < 0.35) return false; const pos = { x, z }; return !w.collideCircle(pos, 0.3, 1.2); };
  if (side(1) && side(-1)) both++; }
out('counters with 0.3 m-radius standing room on both long sides (collision-free)', `${both}/${tested}`);
// vehicle at the boundary
{ const v = { x: w.radius - 30, z: 0, yaw: -Math.PI / 2, speed: 0, engine: true }; const des = new Set<number>(w.buildings.map((b) => b.id));
  for (let i = 0; i < 30 * 20; i++) stepVehicle(v, { ...emptyInput(i + 1), throttle: 1 }, 1 / 30, w, des); out('taxi driven east at full throttle for 20 s: centre radius / world radius', [+Math.hypot(v.x, v.z).toFixed(2), w.radius]); }
// projectile past the boundary
{ const m = new Match(w, roster(2), { seed: 7 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e); const [a] = [...m.players.values()]; m.action(a.id, 'exit'); m.debug(a.id, 'give', 0, 0); m.debug(a.id, 'tp', w.radius - 2, 0); m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('rocket')); for (let i = 0; i < 15; i++) m.tick();
  m.fire(a.id, [1, 0.05, 0]); let maxR = 0; for (let i = 0; i < 120; i++) { m.tick(); for (const p of m.projectiles) maxR = Math.max(maxR, Math.hypot(p.x, p.z)); }
  out('rocket fired outward from the boundary: farthest radius reached (m) / boom at', [+maxR.toFixed(0), ev.filter((e) => e.k === 'boom').map((e) => e.k === 'boom' ? Math.round(Math.hypot(e.x, e.z)) : 0)]); }
// giants vacuum auto-pickups
{ const m = new Match(w, roster(2), { seed: 7 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e); const [a, o] = [...m.players.values()]; m.action(a.id, 'exit'); m.debug(o.id, 'tp', 1500, 0); m.debug(a.id, 'grow', 10, 0); a.x = 0; a.z = 0; a.ammo.pistol.reserve = 0;
  for (let i = 0; i < 30 * 30; i++) { a.x = 0; a.z = 0; a.ammo.pistol.reserve = 0; a.healthPacks = 0; m.tick(); }
  out('156 m player standing at 0,0 for 30 s (reach 187 m): auto pickups taken (ammo+health) / of auto pickups in the whole map', [ev.filter((e) => e.k === 'pk').length, m.pickups.filter((p) => p.kind === 'ammo' || p.kind === 'health').length]); }
