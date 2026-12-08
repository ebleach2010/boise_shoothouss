// Run: cd /home/user/boise_shoothouss && npx tsx /tmp/claude-0/s/403591834359/scratchpad/audit/verify-world/grow_inside.ts
import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, LobbyPlayer, GameEvent, emptyInput, stepPlayer, playerRadius, heightForKills, maxHealthForKills, WEAPON_ORDER } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const out = (k: string, v: unknown) => console.log(k.padEnd(70), typeof v === 'string' ? v : JSON.stringify(v));
const ent = w.buildings.filter((b) => b.doorEdges); const none = new Set<number>(); const tmp = { e: 0, x: 0, z: 0, s: 0 };
const insideAny = (x: number, z: number) => { for (const b of w.buildings) if (w.pointInBuilding(b, x, z)) return b; return null; };

// 1. For every interior spot: grow to 2.44 m, then TRY TO WALK OUT for 6 s in each of 8 directions. Stuck = centre is inside some footprint at the end of all 8 attempts.
const h = heightForKills(4), r = playerRadius(h);
let total = 0, stuck = 0, freeImmediately = 0, freeAfterWalking = 0; const stuckBuildings = new Map<number, number>(); const samples: unknown[] = [];
for (const b of ent) for (const s of w.getInterior(b).spots) {
  total++;
  const p0 = { x: s[0], z: s[1], yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 };
  stepPlayer(p0, emptyInput(1), 1 / 30, w, none);
  if (!insideAny(p0.x, p0.z)) { freeImmediately++; continue; }
  let escaped = false;
  for (let d = 0; d < 8 && !escaped; d++) {
    const p = { ...p0 }; const yaw = d * Math.PI / 4;
    for (let i = 0; i < 180; i++) stepPlayer(p, { ...emptyInput(i + 2), my: 1, yaw }, 1 / 30, w, none);
    if (!insideAny(p.x, p.z)) escaped = true;
  }
  if (escaped) freeAfterWalking++; else { stuck++; stuckBuildings.set(b.id, (stuckBuildings.get(b.id) ?? 0) + 1); if (samples.length < 5) samples.push({ b: b.id, name: b.name ?? '', cat: b.cat, spot: s, in: insideAny(p0.x, p0.z)!.id }); }
}
out('spots / out of all footprints after 1 tick / only after walking / STUCK inside solids (8 directions x 6 s)', [total, freeImmediately, freeAfterWalking, stuck]);
out('buildings with at least one stuck spot / of enterable', [stuckBuildings.size, ent.length]); out('samples', samples);

// 2. End to end through Match: a 3-kill player indoors gets a 4th kill with the blade (kill credit = server-side growth).
const pick = samples[0] as { b: number; spot: [number, number] } | undefined;
const b = pick ? w.buildings[pick.b] : ent[0]; const it = w.getInterior(b); const spot = pick ? pick.spot : it.spots[0];
const m = new Match(w, roster(2), { seed: 7 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
const [a, v] = [...m.players.values()]; m.action(a.id, 'exit'); m.action(v.id, 'exit');
a.kills = 3; a.h = heightForKills(3); a.maxHp = a.hp = maxHealthForKills(3); a.x = spot[0]; a.z = spot[1]; a.protectedUntil = 0;
v.x = a.x + 0.45; v.z = a.z; v.protectedUntil = 0; v.hp = 1;
m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('blade')); for (let i = 0; i < 12; i++) m.tick();
m.fire(a.id, [1, 0, 0]);
out('building', [b.id, b.name ?? '', b.cat]); out('kill event', ev.find((e) => e.k === 'kill') ?? 'none');
out('killer h, inside own building right after the kill', [a.h, w.pointInBuilding(b, a.x, a.z)]);
let seq = 1; const trace: string[] = [];
for (let i = 0; i < 6; i++) { m.queueInput(a.id, emptyInput(seq++)); m.tick(); const ib = insideAny(a.x, a.z); trace.push(`${a.x.toFixed(2)},${a.z.toFixed(2)}@${ib ? ib.id : 'street'}`); }
out('server position over the next 6 ticks (standing still) x,z@building', trace);
let got = false;
for (let d = 0; d < 8 && !got; d++) { for (let i = 0; i < 180; i++) { m.queueInput(a.id, { ...emptyInput(seq++), my: 1, yaw: d * Math.PI / 4 }); m.tick(); } if (!insideAny(a.x, a.z)) got = true; }
out('after walking 6 s in up to 8 directions: on the street?', got);
out('can it rampage out? h >= rampage.minHeight', [a.h, CONFIG.rampage.minHeight, a.h >= CONFIG.rampage.minHeight]);
m.queueInput(a.id, { ...emptyInput(seq++), my: 1, yaw: 0, rampage: true }); m.tick(); out('rampage flag accepted / buildings destroyed', [a.rampage, m.destroyedSet.size]);

// 3. Why do some rear doors fail? what is right outside each door
let blockedByBuilding = 0, total2 = 0; const blk: unknown[] = [];
for (const bb of ent) w.getInterior(bb).doors.forEach((d, di) => { total2++; const ob = insideAny(d.x + d.nx * 0.5, d.z + d.nz * 0.5) ?? insideAny(d.x + d.nx * 0.15, d.z + d.nz * 0.15); if (ob && ob.id !== bb.id) { blockedByBuilding++; if (blk.length < 8) blk.push({ b: bb.id, door: di, opensInto: ob.id, intoEnterable: !!ob.doorEdges, name: bb.name ?? '' }); } });
out('doors / doors that open straight into ANOTHER building footprint', [total2, blockedByBuilding]); out('samples', blk);
