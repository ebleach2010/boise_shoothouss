// Run: cd /home/user/boise_shoothouss && npx tsx /tmp/claude-0/s/403591834359/scratchpad/audit/verify-world/fuzz2.ts
import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, LobbyPlayer, GameEvent, emptyInput, stepPlayer, playerRadius, heightForKills, maxHealthForKills, mulberry32, Building, WEAPON_ORDER } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const out = (k: string, v: unknown) => console.log(k.padEnd(60), typeof v === 'string' ? v : JSON.stringify(v));
const ent = w.buildings.filter((b) => b.doorEdges); const none = new Set<number>(); const tmp = { e: 0, x: 0, z: 0, s: 0 };
const near = (x: number, z: number, r: number) => w.buildings.filter((b) => !(x + r < b.minX || x - r > b.maxX || z + r < b.minZ || z - r > b.maxZ));
const allAt = (x: number, z: number) => w.buildings.filter((b) => w.pointInBuilding(b, x, z));

console.log('\n== 1. rampage ON from all 16 spawns, 30 s each, checked EVERY tick');
for (const k of [5, 6, 7, 8, 9]) {
  let destroyed = 0, wrong = 0, insideTaller = 0, jumps = 0, maxJump = 0, missed = 0, ticks = 0; const h = heightForKills(k), r = playerRadius(h); const step = Math.min(CONFIG.player.maxSpeed, CONFIG.player.runSpeed * Math.pow(h / 1.7, 0.62)) / 30;
  w.map.spawns.forEach((sp, si) => {
    const m = new Match(w, roster(2), { seed: 300 + k * 20 + si, winHeight: 1e9 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
    const [a, o] = [...m.players.values()]; m.action(a.id, 'exit'); m.action(o.id, 'exit'); o.x = 0; o.z = -1600 + 5; o.protectedUntil = 1e9; // far away and invulnerable so nothing changes the giant's size
    a.kills = k; a.h = h; a.maxHp = a.hp = maxHealthForKills(k); a.protectedUntil = 0;
    { const s = { x: sp[0], z: sp[1] }; w.collideCircle(s, r, h); a.x = s.x; a.z = s.z; }
    const rng = mulberry32(k * 131 + si); let yaw = 0, seq = 1;
    for (let i = 0; i < 900; i++) {
      if (i % 40 === 0) yaw = rng() * 6.28;
      const ox = a.x, oz = a.z; m.queueInput(a.id, { ...emptyInput(seq++), my: 1, yaw, rampage: true }); m.tick(); ticks++;
      const j = Math.hypot(a.x - ox, a.z - oz); if (j > step * 1.5 + 0.05) { jumps++; if (j > maxJump) maxJump = j; }
      for (const nb of near(a.x, a.z, r)) { if (m.destroyedSet.has(nb.id)) continue; if (nb.h >= a.h) { if (w.pointInBuilding(nb, a.x, a.z)) insideTaller++; } else { const d = w.closestOnOutline(nb, a.x, a.z, tmp); if (w.pointInBuilding(nb, a.x, a.z) || d < r - 0.01) missed++; } }
    }
    for (const e of ev) if (e.k === 'destroy') { destroyed++; if (!(w.buildings[e.b].h < a.h)) wrong++; }
    if (a.h !== h) console.log('   (size changed during run!)', a.h);
  });
  out(`${k} kills h=${h.toFixed(2)} r=${r.toFixed(2)}`, { ticks, destroyed, destroyedNotShorter: wrong, shorterTouchedButIntact: missed, ticksCentreInsideTallerBuilding: insideTaller, teleportTicks: jumps, maxTeleport_m: +maxJump.toFixed(1) });
}

console.log('\n== 2. rampage OFF from all 16 spawns (all buildings solid): does a giant stay outside solids?');
for (const k of [4, 6, 7, 8, 9, 10]) {
  let inside = 0, jumps = 0, maxJump = 0, ticks = 0, destroyed = 0; const h = heightForKills(k), r = playerRadius(h); const step = Math.min(CONFIG.player.maxSpeed, CONFIG.player.runSpeed * Math.pow(h / 1.7, 0.62)) / 30; let startInside = 0;
  w.map.spawns.forEach((sp, si) => {
    const p = { x: sp[0], z: sp[1], yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 };
    { const s = { x: p.x, z: p.z }; w.collideCircle(s, r, h); p.x = s.x; p.z = s.z; if (allAt(p.x, p.z).length) startInside++; }
    const rng = mulberry32(k * 77 + si); let yaw = 0; const hits: number[] = [];
    for (let i = 0; i < 900; i++) { if (i % 40 === 0) yaw = rng() * 6.28; const ox = p.x, oz = p.z; stepPlayer(p, { ...emptyInput(i + 1), my: 1, yaw, rampage: false }, 1 / 30, w, none, hits); ticks++; destroyed += hits.length;
      const j = Math.hypot(p.x - ox, p.z - oz); if (j > step * 1.5 + 0.05) { jumps++; if (j > maxJump) maxJump = j; }
      if (allAt(p.x, p.z).length) inside++; }
  });
  out(`${k} kills h=${h.toFixed(2)} r=${r.toFixed(2)} (street ~12-20 m wide)`, { ticks, destroyed, spawnsWhereItStartsInsideASolid: startInside, ticksCentreInsideSolid: inside, teleportTicks: jumps, maxTeleport_m: +maxJump.toFixed(1) });
}

console.log('\n== 3. pickup through a wall (reach scales with height)');
{
  const m = new Match(w, roster(2), { seed: 7 }); const [a] = [...m.players.values()]; m.action(a.id, 'exit'); a.kills = 5; a.h = heightForKills(5); const r = playerRadius(a.h); const reach = a.h * CONFIG.player.pickupReachPerHeight;
  const cand = m.pickups.filter((p) => (p.kind === 'health') && w.buildingAt(p.x, p.z)).map((p) => { const b = w.buildingAt(p.x, p.z)!; const d = w.closestOnOutline(b, p.x, p.z, tmp); return { p, b, d, e: tmp.e, x: tmp.x, z: tmp.z }; }).filter((c) => c.d + r + 0.1 < reach).sort((x, y) => x.d - y.d)[0];
  if (cand) { const e = w.edge(cand.b, cand.e); const pos = { x: cand.x + e.nx * (r + 0.05), z: cand.z + e.nz * (r + 0.05) }; w.collideCircle(pos, r, a.h); a.x = pos.x; a.z = pos.z;
    out('4.88 m player position is outside every footprint', !allAt(a.x, a.z).length); const d = Math.hypot(a.x - cand.p.x, a.z - cand.p.z);
    out('line of sight from player chest to the pack', w.lineOfSight(a.x, a.h * 0.5, a.z, cand.p.x, 0.2, cand.p.z));
    m.tick(); out(`health pack ${d.toFixed(2)} m away, indoors in building ${cand.b.id} (${cand.b.cat}) -> taken? / packs held`, [!cand.p.avail, a.healthPacks]); } else out('no candidate', '');
}

console.log('\n== 4. door 152 / rear doors that fail');
for (const id of [152, 1050, 1989, 2518]) { const b = w.buildings[id]; const it = w.getInterior(b); const d = it.doors[1]; const e = w.edge(b, d.edge);
  const outside = { x: d.x + d.nx * 0.6, z: d.z + d.nz * 0.6 }; const blockers = near(outside.x, outside.z, 1.5).filter((x) => x.id !== id).map((x) => ({ id: x.id, cat: x.cat, dist: +w.closestOnOutline(x, outside.x, outside.z, tmp).toFixed(2), inside: w.pointInBuilding(x, outside.x, outside.z) }));
  const cars = w.cars.filter((c) => Math.hypot(c.x - d.x, c.z - d.z) < 3.5).length, trees = w.trees.filter((t) => Math.hypot(t.x - d.x, t.z - d.z) < 1.5).length;
  const boxIn = it.boxes.filter((bx) => Math.hypot(bx.x - d.x, bx.z - d.z) < 2).map((bx) => bx.kind);
  out(`building ${id} ${b.cat} door1: width ${(d.t1 - d.t0).toFixed(2)} edgeLen ${e.len.toFixed(2)} r(dist from centre) ${Math.hypot(d.x, d.z).toFixed(0)}`, { neighbours: blockers, cars, trees, furnitureNearDoor: boxIn, partitionsNear: it.partitions.filter((p) => Math.hypot((p.ax + p.bx) / 2 - d.x, (p.az + p.bz) / 2 - d.z) < 3).length, worldRadius: w.radius }); }
