// Run: cd /home/user/boise_shoothouss && npx tsx /tmp/claude-0/s/403591834359/scratchpad/audit/verify-world/stuck.ts
import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, LobbyPlayer, GameEvent, emptyInput, stepPlayer, playerRadius, heightForKills, maxHealthForKills, mulberry32, WEAPON_ORDER } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const out = (k: string, v: unknown) => console.log(k.padEnd(66), typeof v === 'string' ? v : JSON.stringify(v));
const ent = w.buildings.filter((b) => b.doorEdges); const none = new Set<number>();
const allAt = (x: number, z: number) => w.buildings.filter((b) => w.pointInBuilding(b, x, z));

// 1. Real kill indoors at every interior spot of every enterable building, through Match: 3 kills -> blade kill -> 4 kills. Then the player tries to leave:
//    8 compass directions x 6 s (cumulative, like a human turning and pushing), then 60 s of random walking. Count who is still embedded.
let total = 0, embedded1 = 0, afterCompass = 0, afterRandom = 0; const hard: { b: number; name: string; cat: string; x: number; z: number; }[] = []; const byCat: Record<string, number> = {};
for (const b of ent) for (const s of w.getInterior(b).spots) {
  total++;
  const m = new Match(w, roster(2), { seed: 7 }); const [a, v] = [...m.players.values()]; m.action(a.id, 'exit'); m.action(v.id, 'exit');
  a.kills = 3; a.h = heightForKills(3); a.maxHp = a.hp = maxHealthForKills(3); a.x = s[0]; a.z = s[1]; a.protectedUntil = 0; a.weapon = 'blade';
  v.x = a.x + 0.3; v.z = a.z; v.protectedUntil = 0; v.hp = 1;
  m.fire(a.id, [1, 0, 0]);
  if (a.h < 2.4) { console.log('kill failed at', b.id); continue; }
  v.respawnAt = 1e9; // keep the victim out of the way
  let seq = 1; m.queueInput(a.id, emptyInput(seq++)); m.tick();
  if (!allAt(a.x, a.z).length) continue; embedded1++;
  let free = false;
  for (let d = 0; d < 8 && !free; d++) for (let i = 0; i < 180 && !free; i++) { m.queueInput(a.id, { ...emptyInput(seq++), my: 1, yaw: d * Math.PI / 4 }); m.tick(); if (i % 15 === 14 && !allAt(a.x, a.z).length) free = true; }
  if (free) continue; afterCompass++;
  const rng = mulberry32(b.id + 5); let yaw = 0;
  for (let i = 0; i < 1800 && !free; i++) { if (i % 30 === 0) yaw = rng() * 6.28; m.queueInput(a.id, { ...emptyInput(seq++), my: 1, yaw }); m.tick(); if (i % 15 === 14 && !allAt(a.x, a.z).length) free = true; }
  if (free) continue; afterRandom++; byCat[b.cat] = (byCat[b.cat] ?? 0) + 1; hard.push({ b: b.id, name: b.name ?? '', cat: b.cat, x: s[0], z: s[1] });
}
out('indoor spots where a real 4th kill was made', total);
out('  killer embedded in a solid footprint on the next tick', embedded1);
out('  still embedded after pushing 6 s in each of 8 directions (48 s)', afterCompass);
out('  still embedded after a further 60 s of random walking', afterRandom);
out('  those by category', byCat); out('  list', hard.map((h) => `${h.b}:${h.cat}:${h.name}@${h.x.toFixed(2)},${h.z.toFixed(2)}`));
console.log(JSON.stringify(hard.slice(0, 4)));

// 2. final-size giant, rampage OFF, standing still: does the server keep it in place?
for (const k of [9, 10, 11, 12]) {
  const m = new Match(w, roster(2), { seed: 11, winHeight: 1e9 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
  const [a, o] = [...m.players.values()]; m.action(a.id, 'exit'); m.action(o.id, 'exit'); m.debug(o.id, 'tp', 1500, 0); o.protectedUntil = 0;
  m.debug(a.id, 'grow', k, 0); m.debug(a.id, 'tp', 0, 0); const start = { x: a.x, z: a.z }; let path = 0, maxStep = 0, far = 0; let seq = 1;
  for (let i = 0; i < 90; i++) { const ox = a.x, oz = a.z; m.queueInput(a.id, emptyInput(seq++)); m.tick(); const d = Math.hypot(a.x - ox, a.z - oz); path += d; if (d > maxStep) maxStep = d; far = Math.max(far, Math.hypot(a.x - start.x, a.z - start.z)); }
  out(`${k} kills (${heightForKills(k).toFixed(0)} m, r ${playerRadius(heightForKills(k)).toFixed(0)} m) tp to 0,0 rampage OFF, NO stick input, 3 s`, { landedAt: [Math.round(start.x), Math.round(start.z)], distanceTravelled_m: Math.round(path), biggestTickJump_m: Math.round(maxStep), farthestFromStart_m: Math.round(far), kills: a.kills, otherPlayerDeaths: o.deaths, killEvents: ev.filter((e) => e.k === 'kill').length });
}
