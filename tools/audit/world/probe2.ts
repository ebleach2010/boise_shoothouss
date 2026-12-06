// cd /home/user/boise_shoothouss && npx tsx /tmp/claude-0/s/403591834359/scratchpad/audit/world/probe2.ts
import { readFileSync } from 'node:fs';
import { World, MapData, LobbyPlayer, GameEvent, emptyInput, heightForKills, maxHealthForKills, WEAPON_ORDER, CONFIG, playerSpeed } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const load = () => new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const out = (k: string, v: unknown) => console.log(k.padEnd(60), typeof v === 'string' ? v : JSON.stringify(v));
const w = load();
// --- 1. pickups inside a building survive its destruction
{
  const m = new Match(w, roster(2), { seed: 7 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e); const a = m.players.get(0)!; m.action(0, 'exit'); m.action(1, 'exit'); m.players.get(1)!.x = 1200;
  const pk = m.pickups.find((p) => { const b = w.buildingAt(p.x, p.z); return !!b && b.h < 9 && p.kind !== 'ammo' && p.kind !== 'health'; })!; const b = w.buildingAt(pk.x, pk.z)!; const e = w.edge(b, 0);
  a.kills = 6; a.h = heightForKills(6); a.maxHp = a.hp = maxHealthForKills(6); a.protectedUntil = 0; a.x = e.ax + e.tx * e.len / 2 + e.nx * 8; a.z = e.az + e.tz * e.len / 2 + e.nz * 8; const yaw = Math.atan2(e.nx, e.nz);
  for (let i = 0; i < 60 && !m.destroyedSet.has(b.id); i++) { m.queueInput(0, { ...emptyInput(i + 1), my: 1, yaw, rampage: true }); m.tick(); }
  out('1. building destroyed / pickup inside it still avail / kind', [m.destroyedSet.has(b.id), pk.avail, pk.kind]);
}
// --- 2. a thrown grenade has no contact with players: it passes through a body and only its blast matters
{
  const m = new Match(w, roster(2), { seed: 7 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e); const [a, b] = [...m.players.values()]; m.action(0, 'exit'); m.action(1, 'exit');
  let spot = { x: 0, z: 0 }; outer: for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) { let ok = true; for (let k = 0; k < 8 && ok; k++) for (const d of [0, 3, 6, 9, 12]) { const p = { x: x + Math.cos(k * 0.785) * d, z: z + Math.sin(k * 0.785) * d }; const q = { ...p }; if (w.collideCircle(q, 0.5, 1.2) || w.buildingAt(p.x, p.z)) { ok = false; break; } } if (ok) { spot = { x, z }; break outer; } }
  for (const p of [a, b]) { p.kills = 4; p.h = heightForKills(4); p.maxHp = p.hp = maxHealthForKills(4); p.protectedUntil = 0; } // 2.44 m tall so the body is a big target
  a.x = spot.x; a.z = spot.z; b.x = spot.x + 3; b.z = spot.z; a.grenades = 1; m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('grenade')); for (let i = 0; i < 12; i++) m.tick();
  m.fire(a.id, [1, 0, 0]); const pr = m.projectiles[0]; let passed = false, hpAtPass = -1;
  for (let i = 0; i < 20; i++) { m.tick(); if (m.projectiles[0] && m.projectiles[0].x > b.x + 1 && !passed) { passed = true; hpAtPass = b.hp; } }
  out('2. grenade thrown straight at a 2.4 m player 3 m away: passed through body? / victim hp at that moment / maxHp', [passed, hpAtPass, b.maxHp]);
  out('2. dmg events before the fuse blew', ev.filter((e) => e.k === 'dmg').length + ' (boom events: ' + ev.filter((e) => e.k === 'boom').length + ')');
  out('2. Projectile fields', pr ? Object.keys(pr).join(',') : 'n/a'); out('2. snapshot pr tuple', m.snapshot().pr[0] ?? '(exploded)');
}
// --- 3. size / win coupling: h is the only size field; the win check reads it directly
{
  const m = new Match(w, roster(2), { seed: 7, winHeight: 0.5 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e); const [a, b] = [...m.players.values()]; m.action(0, 'exit'); m.action(1, 'exit'); a.protectedUntil = b.protectedUntil = 0;
  a.h = 0.4; // pretend something temporarily made the player bigger without a kill
  b.x = a.x + 0.3; b.z = a.z; m.damage(b, a, 9999, 0, 1);
  out('3. h forced to 0.4 (no kills), then 1 kill with winHeight 0.5 -> h, kills, over', [a.h, a.kills, m.over]);
  a.h = 5; m.tick(); out('3. h forced to 5 with 1 kill: maxHp unchanged? / snapshot h', [a.maxHp, m.snapshot().p[0].h]);
  out('3. playerSpeed is f(h) only -> speed @1.7 m', playerSpeed(1.7)); out('3. CONFIG keys', Object.keys(CONFIG).join(','));
}
