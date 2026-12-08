// Skeptic checks for the core loop. Drives the real Match directly. Read-only on the repo.
import { readFileSync } from 'node:fs';
import {
  World, MapData, CONFIG, WEAPONS, WEAPON_ORDER, heightForKills, maxHealthForKills, winHeight, killsToWin, playerRadius, playerSpeed,
  emptyInput, F, GameEvent, LobbyPlayer, InputCmd,
} from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match, Player, vehBox } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';

const world = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number, bots: number[] = []): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: bots.includes(i) }));
function openSpot(w: World) {
  for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) {
    let ok = true;
    for (let a = 0; a < 8 && ok; a++) for (const d of [0, 3, 6, 9, 12]) { const p = { x: x + Math.cos(a * 0.785) * d, z: z + Math.sin(a * 0.785) * d }; const q = { ...p }; if (w.collideCircle(q, 0.5, 1.2) || w.buildingAt(p.x, p.z)) { ok = false; break; } }
    if (ok) return { x, z };
  }
  throw new Error('no open spot');
}
const spot = openSpot(world);
function arena(n = 2, opts: { winHeight?: number; seed?: number } = {}) {
  const m = new Match(world, roster(n), { seed: 7, ...opts }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  const ps = [...m.players.values()];
  ps.forEach((p, i) => { m.action(p.id, 'exit'); p.x = spot.x + i * 0.5; p.z = spot.z; p.protectedUntil = 0; });
  events.length = 0;
  return { m, ps, events };
}
const aim = (a: Player, b: Player) => { const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz); return [dx / d, dy / d, dz / d]; };
const run = (m: Match, s: number) => { for (let i = 0; i < Math.round(s * 30); i++) m.tick(); };
function eliminate(m: Match, a: Player, b: Player) {
  for (let i = 0; i < 4000 && b.alive; i++) { a.ammo[a.weapon] && (a.ammo[a.weapon].mag = 8); a.reloadUntil = 0; b.protectedUntil = 0; m.fire(a.id, aim(a, b)); m.tick(); }
  if (b.alive) throw new Error('could not eliminate');
}
const say = (name: string, v: unknown) => console.log(`${name}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const section = (s: string) => console.log('\n=== ' + s);
let seqN = 1;
const walk = (m: Match, p: Player, yaw: number, opts: Partial<InputCmd> = {}) => m.queueInput(p.id, { ...emptyInput(seqN++), my: 1, yaw, ...opts });
const grow = (m: Match, p: Player, k: number) => m.debug(p.id, 'grow', k, 0);

// ---------------------------------------------------------------- S1 giant scale: tick cost + mobility
section('S1 extreme scale: server tick cost and mobility of giants');
for (const k of [0, 5, 8, 10, 11]) {
  for (const rampage of [false, true]) {
    if (rampage && heightForKills(k) < CONFIG.rampage.minHeight) continue;
    const { m, ps: [a, b], events } = arena(2);
    b.x = spot.x + 900; b.z = spot.z; // far away
    grow(m, a, k); a.x = 0; a.z = 0;
    const x0 = a.x, z0 = a.z; let worst = 0, total = 0; const N = 150;
    for (let i = 0; i < N; i++) { walk(m, a, Math.PI / 2 * 1, { rampage }); const t = performance.now(); m.tick(); const d = performance.now() - t; total += d; worst = Math.max(worst, d); }
    say(`S1 k=${k} h=${a.h.toFixed(2)}m rampage=${rampage}`, { expectSpeed: +playerSpeed(a.h).toFixed(1), movedIn5s: +Math.hypot(a.x - x0, a.z - z0).toFixed(1), avgTickMs: +(total / N).toFixed(2), worstTickMs: +worst.toFixed(1), destroyed: m.destroyed.size, events: events.length });
  }
}

// ---------------------------------------------------------------- S2 weapon code on rocket kill
section('S2 kill event weapon code for a rocket kill');
{
  const { m, ps: [a, b], events } = arena(2);
  b.x = a.x + 20; m.debug(a.id, 'give', 0, 0); m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('rocket')); run(m, 0.5);
  m.fire(a.id, aim(a, b)); run(m, 2);
  const kill = events.find((e) => e.k === 'kill');
  say('S2 rocket kill event (WEAPON_ORDER index of rocket = ' + WEAPON_ORDER.indexOf('rocket') + ', grenade = ' + WEAPON_ORDER.indexOf('grenade') + ')', kill ?? 'no kill');
}

// ---------------------------------------------------------------- S3 denying a kill
section('S3 denying kill credit: suicide at 1 hp, leave at 1 hp');
{
  const { m, ps: [a, b], events } = arena(2);
  b.x = a.x + 3; for (let i = 0; i < 4; i++) { a.ammo.pistol.mag = 8; m.fire(a.id, aim(a, b)); run(m, 0.35); }
  say('S3a victim hp after 4 pistol hits', b.hp);
  b.grenades = 1; m.action(b.id, 'weapon', WEAPON_ORDER.indexOf('grenade')); run(m, 0.3); m.fire(b.id, [0, -1, 0]); run(m, 3);
  say('S3a victim blew itself up: victim alive/deaths, attacker kills/h, kill events', [b.alive, b.deaths, a.kills, a.h, events.filter((e) => e.k === 'kill')]);
}
{
  const { m, ps: [a, b], events } = arena(2);
  b.x = a.x + 3; for (let i = 0; i < 4; i++) { a.ammo.pistol.mag = 8; m.fire(a.id, aim(a, b)); run(m, 0.35); }
  m.removePlayer(b.id); run(m, 1); // what Room.remove() does on a 'leave' message
  a.ammo.pistol.mag = 8; m.fire(a.id, aim(a, b)); run(m, 0.5);
  say('S3b victim sent leave at 20 hp: attacker kills/h, kill events, victim in snapshot', [a.kills, a.h, events.filter((e) => e.k === 'kill'), m.snapshot().p.some((s) => s.i === b.id)]);
}

// ---------------------------------------------------------------- S4 respawn mobility
section('S4 where a killed player comes back, and how far that is from anything');
{
  const rows: number[][] = [];
  for (let seed = 1; seed <= 12; seed++) {
    const m = new Match(world, roster(4), { seed }); const ps = [...m.players.values()]; const [a, b] = ps;
    // a drives to b and both get out next to b's taxi; a kills b there
    m.action(a.id, 'exit'); m.action(b.id, 'exit'); a.x = b.x + 0.4; a.z = b.z; a.protectedUntil = 0;
    eliminate(m, a, b); run(m, 3.2);
    const dKiller = Math.hypot(b.x - a.x, b.z - a.z);
    let dTaxi = 1e9; for (const v of m.vehicles) if (v.driver < 0) dTaxi = Math.min(dTaxi, Math.hypot(v.x - b.x, v.z - b.z));
    let dAny = 1e9; for (const q of ps) if (q !== b) dAny = Math.min(dAny, Math.hypot(q.x - b.x, q.z - b.z));
    rows.push([Math.round(dKiller), Math.round(dTaxi), Math.round(dAny), b.vehicle]);
  }
  const sp = playerSpeed(CONFIG.growth.startHeight);
  say('S4 six-inch walking speed m/s', +sp.toFixed(3));
  say('S4 per seed [dist to killer, dist to nearest FREE taxi, dist to nearest other player, respawned vehicle id]', rows);
  const avg = (i: number) => rows.reduce((s, r) => s + r[i], 0) / rows.length;
  say('S4 mean walk time (min) to nearest free taxi / nearest opponent', [+(avg(1) / sp / 60).toFixed(1), +(avg(2) / sp / 60).toFixed(1)]);
}

// ---------------------------------------------------------------- S5 start state is usable from every spawn
section('S5 every start: taxi can drive away; respawn point is not inside a solid');
{
  const seen = new Map<string, { moved: number }>();
  for (let seed = 1; seed <= 60 && seen.size < world.map.spawns.length; seed++) {
    const m = new Match(world, roster(4), { seed }); const ps = [...m.players.values()];
    const start = m.vehicles.map((v) => ({ x: v.x, z: v.z }));
    for (let i = 0; i < 120; i++) { for (const p of ps) m.queueInput(p.id, { ...emptyInput(i + 1), throttle: 1, yaw: p.yaw }); m.tick(); }
    m.vehicles.forEach((v, i) => { const k = start[i].x.toFixed(1) + ',' + start[i].z.toFixed(1); if (!seen.has(k)) seen.set(k, { moved: +Math.hypot(v.x - start[i].x, v.z - start[i].z).toFixed(1) }); });
  }
  const moved = [...seen.values()].map((v) => v.moved);
  say('S5 distinct spawn points exercised / total', [seen.size, world.map.spawns.length]);
  say('S5 metres driven in 4 s of full throttle from each (sorted)', moved.sort((a, b) => a - b));
  const bad: unknown[] = [];
  for (const s of world.map.spawns) {
    const pos = { x: s[0] + Math.sin(s[2]) * 3.2, z: s[1] - Math.cos(s[2]) * 3.2 };
    world.collideCircle(pos, playerRadius(0.1524), 0.1524, {});
    const b = world.buildingAt(pos.x, pos.z);
    if (b) bad.push([s[0], s[1], b.id, b.name ?? '', !!b.doorEdges]);
  }
  say('S5 respawn points that land inside a building footprint', bad);
}

// ---------------------------------------------------------------- S7 protected player can still deal damage without losing protection
section('S7 spawn-protected player rams with a taxi');
{
  const { m, ps: [a, b], events } = arena(2);
  b.x = a.x + 3; eliminate(m, a, b); run(m, 3.1); // b respawned and protected
  const prot0 = m.time < b.protectedUntil;
  // put a free taxi under b and the (now 1-kill) killer 12 m ahead of it
  const v = m.vehicles[0]; v.x = spot.x; v.z = spot.z; v.yaw = 0; v.speed = 0; v.driver = -1;
  b.x = v.x + 1; b.z = v.z; m.action(b.id, 'enter');
  a.x = v.x; a.z = v.z - 9; a.hp = a.maxHp; events.length = 0;
  let hitAt = -1; const t0 = m.time;
  for (let i = 0; i < 80 && hitAt < 0; i++) { m.queueInput(b.id, { ...emptyInput(1000 + i), throttle: 1, yaw: 0 }); m.tick(); if (events.some((e) => e.k === 'dmg' && e.i === a.id && e.by === b.id)) hitAt = m.time - t0; }
  say('S7 protected at respawn / in taxi / ram dmg event / still protected when it landed / seconds after boarding', [prot0, b.vehicle, events.find((e) => e.k === 'dmg' && e.i === a.id) ?? null, m.time < b.protectedUntil, +hitAt.toFixed(2)]);
}

// ---------------------------------------------------------------- S8 one blast, two victims
section('S8 one grenade, two victims: double credit in one tick, win check');
{
  const { m, ps: [a, b, c], events } = arena(3);
  b.x = a.x + 12; c.x = a.x + 12.3; c.z = a.z + 0.2; a.grenades = 1; b.hp = 5; c.hp = 5;
  m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('grenade')); run(m, 0.3); m.fire(a.id, aim(a, b)); run(m, 3);
  say('S8 thrower kills/h, kill events', [a.kills, a.h, events.filter((e) => e.k === 'kill')]);
}

// ---------------------------------------------------------------- S9 win boundary
section('S9 win boundary');
{
  say('S9 winH, kills needed, h(11), h(12)', [winHeight(world.tallest), killsToWin(world.tallest), heightForKills(11), heightForKills(12)]);
  const { m, ps: [a, b], events } = arena(2);
  grow(m, a, 11); b.x = a.x + 120; run(m, 0.1);
  say('S9 grown to 11 by debug: over?', m.over);
  // 12th kill delivered by stomp (walk over the tiny player)
  b.x = a.x + 30; b.z = a.z;
  for (let i = 0; i < 60 && !m.over; i++) { walk(m, a, -Math.PI / 2); m.tick(); }
  say('S9 12th kill by stomp: over, winner, a.h, win event', [m.over, m.winner, a.h, events.find((e) => e.k === 'win') ?? null]);
  const t = m.time; run(m, 2); say('S9 clock frozen after win', m.time === t);
}

// ---------------------------------------------------------------- S10 growing indoors
section('S10 growing past the interior height limit while inside a building');
{
  let done = 0;
  for (const bd of world.buildings) {
    if (!bd.doorEdges || bd.area < 200 || done >= 4) continue;
    const it = world.getInterior(bd); if (!it.spots.length) continue;
    const { m, ps: [a, b] } = arena(2);
    grow(m, a, 3); a.x = it.spots[0][0]; a.z = it.spots[0][1]; b.x = a.x + 0.3; b.z = a.z + 0.3; grow(m, b, 0);
    const insideBefore = world.pointInBuilding(bd, a.x, a.z);
    eliminate(m, a, b); // a becomes 2.4384 m (> interior.maxPlayerHeight 2.3)
    const p0 = { x: a.x, z: a.z };
    for (let i = 0; i < 30; i++) { m.queueInput(a.id, { ...emptyInput(5000 + i), yaw: 0 }); m.tick(); }
    const at = world.buildingAt(a.x, a.z);
    say(`S10 building ${bd.id} (${bd.cat}, ${bd.h} m)`, { insideBefore, h: a.h, jumpedMetres: +Math.hypot(a.x - p0.x, a.z - p0.z).toFixed(2), nowInsideBuilding: at ? at.id : null });
    done++;
  }
}

// ---------------------------------------------------------------- S11 disconnected player is farmable (re-check of the MISSING row)
section('S11 disconnected player');
{
  const { m, ps: [a, b], events } = arena(2);
  b.connected = false; b.x = a.x + 2;
  let kills = 0; const t0 = m.time;
  while (m.time - t0 < 45) { if (b.alive && m.time >= b.protectedUntil) { b.x = a.x + Math.max(2, a.h * 2); b.z = a.z; a.ammo.pistol.mag = 8; a.reloadUntil = 0; m.fire(a.id, aim(a, b)); } m.tick(); }
  kills = events.filter((e) => e.k === 'kill' && e.by === a.id).length;
  say('S11 kills on a disconnected player inside 45 s (teleporting to their respawn), a.h', [kills, a.h]);
}
