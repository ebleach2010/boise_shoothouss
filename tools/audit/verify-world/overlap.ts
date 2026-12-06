// Run: cd /home/user/boise_shoothouss && npx tsx /tmp/claude-0/s/403591834359/scratchpad/audit/verify-world/overlap.ts
import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, LobbyPlayer, emptyInput, stepPlayer, playerRadius, heightForKills, mulberry32 } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const out = (k: string, v: unknown) => console.log(k.padEnd(72), typeof v === 'string' ? v : JSON.stringify(v));
const ent = w.buildings.filter((b) => b.doorEdges); const none = new Set<number>();
const allAt = (x: number, z: number) => w.buildings.filter((b) => w.pointInBuilding(b, x, z));

// 1. overlapping footprints in the shipped map (centroid of one building inside another footprint)
let nested = 0, entInSolid = 0, solidInEnt = 0, entInEnt = 0; const ex: unknown[] = [];
for (const b of w.buildings) { const o = allAt(b.cx, b.cz).filter((x) => x.id !== b.id); if (!o.length) continue; if (!w.pointInBuilding(b, b.cx, b.cz)) continue; nested++;
  for (const x of o) { if (b.doorEdges && !x.doorEdges) entInSolid++; else if (!b.doorEdges && x.doorEdges) solidInEnt++; else if (b.doorEdges && x.doorEdges) entInEnt++; if (ex.length < 6) ex.push({ b: b.id, cat: b.cat, h: b.h, inside: x.id, cat2: x.cat, h2: x.h }); } }
out('buildings whose centroid lies inside ANOTHER footprint', nested); out('  enterable-in-solid / solid-in-enterable / enterable-in-enterable', [entInSolid, solidInEnt, entInEnt]); out('  samples', ex);

// 2. interior spots that sit inside a second footprint
let spots = 0, spotInOther = 0, spotInSolid = 0;
for (const b of ent) for (const s of w.getInterior(b).spots) { spots++; const o = allAt(s[0], s[1]).filter((x) => x.id !== b.id); if (o.length) spotInOther++; if (o.some((x) => !x.doorEdges)) spotInSolid++; }
out('interior spots / also inside another footprint / inside a SOLID (non-enterable) footprint', [spots, spotInOther, spotInSolid]);

// 3. pickup reachability for the starting size, over 30 seeds: stand a six-inch player on each pickup; if the server pushes them further than pickup reach the item cannot be taken at that size
const h0 = heightForKills(0), r0 = playerRadius(h0), reach0 = Math.max(CONFIG.player.pickupReachMin, h0 * CONFIG.player.pickupReachPerHeight);
let pk = 0, unreachable = 0, indoor = 0; const bad: unknown[] = [];
for (let seed = 1; seed <= 30; seed++) { const m = new Match(w, roster(2), { seed });
  for (const p of m.pickups) { pk++; if (w.buildingAt(p.x, p.z)) indoor++; const pos = { x: p.x, z: p.z }; w.collideCircle(pos, r0, h0); const d = Math.hypot(pos.x - p.x, pos.z - p.z); if (d > reach0) { unreachable++; if (bad.length < 6) bad.push({ seed, id: p.id, kind: p.kind, x: p.x, z: p.z, pushed: +d.toFixed(2), in: allAt(p.x, p.z).map((b) => `${b.id}:${b.cat}:${b.doorEdges ? 'ent' : 'solid'}`) }); } }
}
out(`pickups over 30 seeds / indoors / pushed further than reach ${reach0} m at six inches (static check)`, [pk, indoor, unreachable]); out('  samples', bad);

// 4. hard softlock check for grow-inside: 60 s of random walking after growing to 2.44 m at each spot
const h = heightForKills(4); let stuck60 = 0, checked = 0; const st: unknown[] = [];
for (const b of ent) for (const s of w.getInterior(b).spots) {
  const p = { x: s[0], z: s[1], yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 };
  stepPlayer(p, emptyInput(1), 1 / 30, w, none); if (!allAt(p.x, p.z).length) continue; checked++;
  const rng = mulberry32(b.id * 13 + 1); let yaw = 0, free = false;
  for (let i = 0; i < 1800 && !free; i++) { if (i % 30 === 0) yaw = rng() * 6.28; stepPlayer(p, { ...emptyInput(i + 2), my: 1, yaw }, 1 / 30, w, none); if (i % 10 === 0 && !allAt(p.x, p.z).length) free = true; }
  if (!free) { stuck60++; if (st.length < 6) st.push({ b: b.id, cat: b.cat, name: b.name ?? '', in: allAt(p.x, p.z).map((x) => x.id) }); }
}
out('spots where the grown player starts inside a solid / still inside after 60 s of random walking', [checked, stuck60]); out('  samples', st);
