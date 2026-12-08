// Audit probe (read-only against the repo). Run: cd /home/user/boise_shoothouss && npx tsx /tmp/claude-0/s/403591834359/scratchpad/audit/world/probe.ts
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  World, MapData, CONFIG, WEAPONS, WEAPON_ORDER, LobbyPlayer, GameEvent, emptyInput, stepPlayer, playerRadius, heightForKills, maxHealthForKills, PICKUP_KINDS, F,
} from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match, Player } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';

const MAP = '/home/user/boise_shoothouss/assets/maps/boise.json';
const load = () => new World(JSON.parse(readFileSync(MAP, 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const out = (k: string, v: unknown) => console.log(k.padEnd(46), typeof v === 'string' ? v : JSON.stringify(v));
const hdr = (s: string) => console.log('\n===== ' + s);
function openSpot(w: World) {
  for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) {
    let ok = true;
    for (let a = 0; a < 8 && ok; a++) for (const d of [0, 3, 6, 9, 12]) { const p = { x: x + Math.cos(a * 0.785) * d, z: z + Math.sin(a * 0.785) * d }; const q = { ...p }; if (w.collideCircle(q, 0.5, 1.2) || w.buildingAt(p.x, p.z)) { ok = false; break; } }
    if (ok) return { x, z };
  }
  throw new Error('no open spot');
}
function arena(n = 2, seed = 7) {
  const w = load(); const m = new Match(w, roster(n), { seed }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  const ps = [...m.players.values()]; const spot = openSpot(w);
  ps.forEach((p, i) => { m.action(p.id, 'exit'); p.x = spot.x + i * 0.5; p.z = spot.z; p.protectedUntil = 0; });
  events.length = 0; return { m, w, ps, events, spot };
}
const run = (m: Match, s: number) => { for (let i = 0; i < Math.round(s * 30); i++) m.tick(); };

// ------------------------------------------------------------------ A. interiors
hdr('A. INTERIORS');
{
  const w1 = load(), w2 = load();
  const ent = w1.buildings.filter((b) => b.doorEdges);
  out('buildings / enterable', [w1.buildings.length, ent.length]);
  const byCat: Record<string, number> = {}; for (const b of ent) byCat[b.cat] = (byCat[b.cat] ?? 0) + 1; out('enterable by category', byCat);
  const allCat: Record<string, number> = {}; for (const b of w1.buildings) allCat[b.cat] = (allCat[b.cat] ?? 0) + 1; out('all building categories', allCat);
  // determinism between two independent World instances (server vs client run the same code)
  const h1 = createHash('sha256'), h2 = createHash('sha256'); let same = true;
  const kinds: Record<string, number> = {}; let noBoxes = 0, noSpots = 0, withCounter = 0, doors = 0, twoDoors = 0, parts = 0, capped = 0;
  const counterByCat: Record<string, number> = {};
  for (const b of ent) {
    const a = JSON.stringify(w1.getInterior(b)), c = JSON.stringify(w2.getInterior(w2.buildings[b.id])); h1.update(a); h2.update(c); if (a !== c) same = false;
    const it = w1.getInterior(b); doors += it.doors.length; if (it.doors.length > 1) twoDoors++; parts += it.partitions.length;
    if (!it.boxes.length) noBoxes++; if (!it.spots.length) noSpots++; if (it.boxes.length >= 80) capped++;
    if (it.boxes.some((x) => x.kind === 'counter')) { withCounter++; counterByCat[b.cat] = (counterByCat[b.cat] ?? 0) + 1; }
    for (const x of it.boxes) kinds[x.kind] = (kinds[x.kind] ?? 0) + 1;
  }
  out('interiors identical across 2 World instances', same); out('sha256(all interiors)', h1.digest('hex').slice(0, 16) + ' / ' + h2.digest('hex').slice(0, 16));
  out('doors total / buildings with 2 doors', [doors, twoDoors]); out('partition walls total', parts);
  out('interiors with 0 furniture / 0 spots / capped80', [noBoxes, noSpots, capped]);
  out('interiors with a "counter" box', withCounter); out('  counters by category', counterByCat); out('furniture kinds', kinds);
  out('Interior type keys', Object.keys(w1.getInterior(ent[0])));
  // can a player actually walk in through door 0?  (walk from 1.2 m outside, straight in, 4 s)
  const walk = (h: number) => {
    let ok = 0; const fail: number[] = [];
    for (const b of ent) {
      const d = w1.getInterior(b).doors[0]; const p = { x: d.x + d.nx * 1.2, z: d.z + d.nz * 1.2, yaw: Math.atan2(d.nx, d.nz), h, cover: null, rampage: false, peek: 0, moving: 0 };
      const start = { x: p.x, z: p.z }; w1.collideCircle(start, playerRadius(h), h); p.x = start.x; p.z = start.z;
      let inside = false;
      for (let i = 0; i < 30 * 6 && !inside; i++) { stepPlayer(p, { ...emptyInput(i + 1), my: 1, yaw: p.yaw }, 1 / 30, w1, new Set()); inside = w1.pointInBuilding(b, p.x, p.z) && Math.hypot(p.x - d.x, p.z - d.z) > 0.3 + playerRadius(h); }
      if (inside) ok++; else fail.push(b.id);
    }
    return { ok, fail: fail.length, sample: fail.slice(0, 6) };
  };
  for (const k of [0, 1, 2, 3, 4]) out(`walk-in via door0, h=${heightForKills(k).toFixed(4)} (${k} kills)`, walk(heightForKills(k)));
  out('interior.maxPlayerHeight / isEnterable(2.4384)', [CONFIG.interior.maxPlayerHeight, w1.isEnterable(ent[0], heightForKills(4))]);
  // named buildings that sound like bars / gas stations and whether they are enterable
  const re = /\bbar\b|pub|tavern|saloon|brew|lounge|chevron|shell|sinclair|stinker|jacksons|texaco|extramile|maverik/i;
  out('name-matched bar/gas buildings', w1.buildings.filter((b) => b.name && re.test(b.name)).map((b) => `${b.id}:${b.name}:${b.cat}:${b.doorEdges ? 'enterable' : 'solid'}`));
}

// ------------------------------------------------------------------ B. rampage
hdr('B. RAMPAGE');
{
  const t = arena(3); const { m, w, events } = t; const [a, b, c] = t.ps;
  const bl = w.buildings.find((x) => x.doorEdges && x.h > 6 && x.h < 9 && x.area > 150 && Math.hypot(x.cx, x.cz) < 500)!; const e = w.edge(bl, 0);
  out('target building', { id: bl.id, h: bl.h, cat: bl.cat, enterable: !!bl.doorEdges });
  const place = () => { a.x = e.ax + e.tx * e.len / 2 + e.nx * 6; a.z = e.az + e.tz * e.len / 2 + e.nz * 6; };
  const yaw = Math.atan2(e.nx, e.nz); let seq = 1;
  const walk = (rampage: boolean, n = 90) => { for (let i = 0; i < n; i++) { m.queueInput(a.id, { ...emptyInput(seq++), my: 1, yaw, rampage }); m.tick(); } };
  // tiny player hiding inside, and one far away
  const it = w.getInterior(bl); b.x = it.spots[0][0]; b.z = it.spots[0][1]; c.x = a.x + 400; out('victim inside building before', w.pointInBuilding(bl, b.x, b.z));
  // 1. equal height is NOT enough (rule is strictly taller)
  place(); a.h = bl.h; a.kills = 6; a.maxHp = a.hp = 6400; walk(true); out('h == building.h, rampage on -> destroyed?', m.destroyedSet.has(bl.id));
  // 2. below rampage.minHeight the flag is refused by the server even if the client sends it
  const shed = w.buildings.find((x) => x.h < 2.6 && x.area > 30 && Math.hypot(x.cx, x.cz) < 900)!; const se = w.edge(shed, 0);
  a.h = 2.9; a.x = se.ax + se.tx * se.len / 2 + se.nx * 3; a.z = se.az + se.tz * se.len / 2 + se.nz * 3;
  for (let i = 0; i < 90; i++) { m.queueInput(a.id, { ...emptyInput(seq++), my: 1, yaw: Math.atan2(se.nx, se.nz), rampage: true }); m.tick(); }
  out(`h=2.9 (<minHeight ${CONFIG.rampage.minHeight}) vs ${shed.h} m shed, rampage sent -> destroyed? / p.rampage`, [m.destroyedSet.has(shed.id), a.rampage]);
  // 3. taller + rampage -> destroyed, event has id+seed, victim inside takes damage credited to the giant
  events.length = 0; place(); a.h = heightForKills(6); const hpB = b.hp; walk(true);
  const ev = events.find((x) => x.k === 'destroy') as Extract<GameEvent, { k: 'destroy' }> | undefined;
  out('h=9.75 rampage on -> destroyed? / event', [m.destroyedSet.has(bl.id), ev]);
  out('victim inside: hp before -> after, alive, killer kills', [hpB, b.hp, b.alive, a.kills]);
  out('dmg events on victim', events.filter((x) => x.k === 'dmg' && x.i === b.id)); out('kill events', events.filter((x) => x.k === 'kill'));
  out('init().destroyed for late joiners', m.init(0, []).destroyed);
  // 4. after destruction the footprint is no obstacle for anyone and rays pass through (rubble has no collision)
  const q = { x: bl.cx, z: bl.cz }; out('collideCircle at centre after destroy (tiny) moved?', w.collideCircle(q, 0.05, 0.15, { destroyed: m.destroyedSet }));
  out('raycast through footprint after destroy', w.raycast(a.x, 1, a.z, -e.nx, 0, -e.nz, 12, m.destroyedSet).kind);
  out('raycast through footprint ignoring destroyed set', w.raycast(e.ax + e.tx * e.len / 2 + e.nx * 6, 1, e.az + e.tz * e.len / 2 + e.nz * 6, -e.nx, 0, -e.nz, 12).kind);
  // 5. destroying twice does nothing
  const n0 = events.filter((x) => x.k === 'destroy').length; place(); walk(true, 60); out('destroy events for same building after 2nd pass', events.filter((x) => x.k === 'destroy' && x.b === bl.id).length + ' (was ' + n0 + ')');
  // 6. pickups that sat inside the destroyed building are still there
  out('pickups still available inside destroyed footprint', m.pickups.filter((p) => p.avail && w.pointInBuilding(bl, p.x, p.z)).length);
  // 7. how much of the city can be flattened at each growth step
  const steps: Record<string, number> = {}; for (let k = 0; k <= 12; k++) { const h = heightForKills(k); steps[`${k}k=${h.toFixed(2)}m`] = h >= CONFIG.rampage.minHeight ? w.buildings.filter((x) => h > x.h).length : 0; } out('destroyable buildings by kills', steps);
  // 8. a driver cannot rampage (vehicles never pass rampage to collision)
  const src = readFileSync('/home/user/boise_shoothouss/shared/src/sim.ts', 'utf8'); out('stepVehicle passes rampage opt?', /vehicle: true[^}]*rampage/.test(src));
}

// ------------------------------------------------------------------ C. health packs
hdr('C. HEALTH PACKS');
{
  const { m, ps: [a, b], events } = arena(2);
  const hk = m.pickups.filter((p) => p.kind === 'health'); out('pickups total / health / by kind', [m.pickups.length, hk.length, PICKUP_KINDS.map((k) => `${k}:${m.pickups.filter((p) => p.kind === k).length}`).join(' ')]);
  // auto pickup by walking over (no key), cap of 2
  a.x = hk[0].x; a.z = hk[0].z; m.tick(); out('walk over pack #1 -> healthPacks / pk event', [a.healthPacks, events.some((e) => e.k === 'pk' && e.id === hk[0].id)]);
  a.x = hk[1].x; a.z = hk[1].z; m.tick(); a.x = hk[2].x; a.z = hk[2].z; m.tick(); out('after 3 packs -> healthPacks (cap) / 3rd still avail', [a.healthPacks, hk[2].avail]);
  // full hp: not consumed
  m.action(a.id, 'heal'); out('heal at full hp -> packs, hp', [a.healthPacks, a.hp]);
  a.hp = 50; m.action(a.id, 'heal'); out('heal at 50/100 -> hp, packs', [a.hp, a.healthPacks]);
  a.hp = 95; m.action(a.id, 'heal'); out('heal at 95/100 -> hp (clamped), packs', [a.hp, a.healthPacks]);
  m.action(a.id, 'heal'); out('heal with 0 packs -> hp', a.hp);
  out('snd heal events', events.filter((e) => e.k === 'snd' && e.s === 'heal').length);
  // scales with growth: 30% of max
  a.kills = 2; a.h = heightForKills(2); a.maxHp = maxHealthForKills(2); a.hp = 100; a.healthPacks = 1; m.action(a.id, 'heal'); out('heal at 100/400 -> hp (+30% of max)', a.hp);
  // in a taxi: allowed (action() has no vehicle check) ; pickup while driving: refused
  const m2 = new Match(load(), roster(2), { seed: 3 }); const d = m2.players.get(0)!; d.healthPacks = 1; d.hp = 10; m2.action(0, 'heal'); out('heal while driving -> hp, packs', [d.hp, d.healthPacks]);
  // instant: no cast time, usable while reloading / right after firing
  a.healthPacks = 1; a.hp = 10; a.reloadUntil = m.time + 5; const t0 = m.time; m.action(a.id, 'heal'); out('heal while reloading -> hp, sim time advanced', [a.hp, m.time - t0]);
  // dead players cannot heal
  b.healthPacks = 1; b.alive = false; b.hp = 0; m.action(b.id, 'heal'); out('heal while dead -> hp, packs', [b.hp, b.healthPacks]);
  // snapshot field
  out('PSnap.hk for player a', m.snapshot().p.find((s) => s.i === a.id)!.hk);
}

// ------------------------------------------------------------------ D. inventory / replicated state
hdr('D. INVENTORY + REPLICATION');
{
  const { m, ps: [a] } = arena(2);
  out('Player own keys', Object.keys(a).sort().join(','));
  m.debug(a.id, 'give', 0, 0);
  out('after dbg give: owned / ammo / grenades / packs', [[...a.owned], a.ammo, a.grenades, a.healthPacks]);
  const s = m.snapshot().p.find((x) => x.i === a.id)!; out('PSnap keys', Object.keys(s).join(',')); out('PSnap', s);
  out('inv bitmask decoded', WEAPON_ORDER.filter((_, i) => s.inv & (1 << i)));
  out('Snapshot top-level keys', Object.keys(m.snapshot())); out('MatchInit keys', Object.keys(m.init(0, [])));
  // unknown intents are no-ops
  const before = JSON.stringify(m.snapshot().p);
  for (const act of ['buy', 'drink', 'eat', 'bandage', 'use', 'open', 'throw', 'smoke', 'shop', 'deploy']) m.action(a.id, act, 1);
  out('unknown actions (buy/drink/bandage/...) change state?', JSON.stringify(m.snapshot().p) !== before);
  // does everyone receive everyone's inventory?  (single broadcast snapshot, no per-recipient filtering)
  out('snapshot() takes a recipient argument?', Match.prototype.snapshot.length);
}

// ------------------------------------------------------------------ E. pickup table (the only "loot table" that exists)
hdr('E. PICKUP TABLE');
{
  const w = load(); const tot: Record<string, number> = {}; let inside = 0, all = 0; const N = 40;
  for (let seed = 1; seed <= N; seed++) { const m = new Match(w, roster(2), { seed }); for (const p of m.pickups) { tot[p.kind] = (tot[p.kind] ?? 0) + 1; all++; const b = w.buildingAt(p.x, p.z); if (b) inside++; } }
  const wsum = Object.values(CONFIG.pickups.weights).reduce((x, y) => x + y, 0);
  out('config weights', CONFIG.pickups.weights);
  out(`observed share over ${N} seeds (vs weight share)`, Object.fromEntries(PICKUP_KINDS.map((k) => [k, `${((tot[k] ?? 0) / all * 100).toFixed(1)}% (${(CONFIG.pickups.weights[k] / wsum * 100).toFixed(1)}%)`])));
  out('share of pickups placed inside an enterable building', (inside / all * 100).toFixed(1) + '%');
  const m1 = new Match(w, roster(2), { seed: 5 }), m2 = new Match(w, roster(2), { seed: 5 }), m3 = new Match(w, roster(2), { seed: 6 });
  out('same seed -> same pickups / different seed -> different', [JSON.stringify(m1.pickups) === JSON.stringify(m2.pickups), JSON.stringify(m1.pickups) !== JSON.stringify(m3.pickups)]);
  const cats: Record<string, number> = {}; for (const p of m1.pickups) { const b = w.buildingAt(p.x, p.z); cats[b ? b.cat : 'street'] = (cats[b ? b.cat : 'street'] ?? 0) + 1; } out('seed 5: pickups by location category', cats);
}

// ------------------------------------------------------------------ F. things the directive needs that have no base mechanic
hdr('F. MOVEMENT / DAMAGE HOOKS');
{
  const { m, ps: [a, b] } = arena(2);
  // speed is a pure function of height: there is no sprint input
  out('InputCmd keys', Object.keys(emptyInput())); out('B bits', 'sneak,cover,rampage,brake');
  // no damage over time: hp is constant while idle
  a.hp = 37; run(m, 20); out('hp after 20 s idle at 37 (no regen, no DoT)', a.hp);
  // overheal impossible: every hp write clamps to maxHp
  a.healthPacks = 2; a.hp = 99; m.action(a.id, 'heal'); out('hp can exceed maxHp?', a.hp > a.maxHp);
  // car strike = flat damage per m/s, can kill outright
  const m2 = new Match(load(), roster(2), { seed: 9 }); const drv = m2.players.get(0)!, vic = m2.players.get(1)!; m2.action(1, 'exit'); const veh = m2.vehicles[drv.vehicle];
  const sp = openSpot(m2.world); veh.x = sp.x; veh.z = sp.z; veh.yaw = 0; vic.protectedUntil = 0; vic.x = sp.x; vic.z = sp.z - 1.5; drv.protectedUntil = 0;
  const evs: GameEvent[] = []; m2.onEvent = (e) => evs.push(e); veh.speed = 20; m2.queueInput(0, { ...emptyInput(1), throttle: 1 }); m2.tick();
  out('taxi at 20 m/s hits a 100 hp pedestrian ->', { hp: vic.hp, alive: vic.alive, driverKills: drv.kills, driverH: drv.h, ev: evs.filter((e) => e.k === 'dmg' || e.k === 'kill') });
  void b; void WEAPONS; void F;
}
