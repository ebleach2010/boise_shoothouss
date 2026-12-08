// Core-loop audit: drives the real authoritative Match directly. Read-only on the repo.
import { readFileSync } from 'node:fs';
import {
  World, MapData, CONFIG, WEAPONS, WEAPON_ORDER, heightForKills, maxHealthForKills, winHeight, killsToWin, playerRadius,
  emptyInput, F, GameEvent, LobbyPlayer,
} from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match, Player } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';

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
function arena(n = 2, opts: { winHeight?: number } = {}) {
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
const out: string[] = [];
const say = (name: string, v: unknown) => { const s = `${name}: ${typeof v === 'string' ? v : JSON.stringify(v)}`; out.push(s); console.log(s); };
const section = (s: string) => console.log('\n=== ' + s);

// ------------------------------------------------------------ A. start state
section('A start state');
{
  const m = new Match(world, roster(4));
  const ps = [...m.players.values()];
  say('A1 heights', ps.map((p) => p.h));
  say('A2 maxHp/hp', ps.map((p) => [p.maxHp, p.hp]));
  say('A3 in vehicle (vehicle id, driver matches)', ps.map((p) => [p.vehicle, m.vehicles[p.vehicle]?.driver === p.id]));
  say('A4 owned + pistol ammo', ps.map((p) => [[...p.owned], p.ammo.pistol, p.weapon]));
  say('A5 vehicles: count, engine, lights', [m.vehicles.length, m.vehicles.map((v) => v.engine), m.vehicles.map((v) => v.lights)]);
  say('A6 spawn protection at match start (protectedUntil)', ps.map((p) => p.protectedUntil));
  const snap = m.snapshot();
  say('A7 snapshot protected flag at t=0', snap.p.map((s) => !!(s.f & F.protected)));
  let minD = 1e9; for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) minD = Math.min(minD, Math.hypot(m.vehicles[i].x - m.vehicles[j].x, m.vehicles[i].z - m.vehicles[j].z));
  say('A8 min taxi separation m', +minD.toFixed(1));
  say('A9 map spawns available', world.map.spawns.length);
}

// ------------------------------------------------------------ B. growth
section('B growth');
{
  const { m, ps: [a, b], events } = arena();
  a.hp = 37; eliminate(m, a, b);
  say('B1 after 1 kill from 37/100 hp: h,maxHp,hp,kills,lifetime', [a.h, a.maxHp, a.hp, a.kills, a.lifetimeKills]);
  say('B2 kill event', events.find((e) => e.k === 'kill'));
  // table of heights
  say('B3 height table kills->m', Array.from({ length: 13 }, (_, k) => +heightForKills(k).toFixed(4)));
  say('B4 maxHp table', Array.from({ length: 13 }, (_, k) => maxHealthForKills(k)));
}

// ------------------------------------------------------------ C. death reset
section('C death reset');
{
  const { m, ps: [a, b], events } = arena();
  eliminate(m, a, b); run(m, CONFIG.respawn.delay + 0.2);
  b.x = a.x + 0.6; b.z = a.z; eliminate(m, a, b); run(m, CONFIG.respawn.delay + 0.2);
  say('C1 a before death: kills,lifetime,h,maxHp', [a.kills, a.lifetimeKills, a.h, a.maxHp]);
  a.owned.add('smg'); a.ammo.smg = { mag: 5, reserve: 5 }; a.healthPacks = 2; a.grenades = 3;
  b.x = a.x + 0.6; b.z = a.z; events.length = 0;
  const t0 = m.time; eliminate(m, b, a); const tDeath = m.time;
  say('C2 a at death: alive,kills,lifetime,h,deaths', [a.alive, a.kills, a.lifetimeKills, a.h, a.deaths]);
  let ticks = 0; while (!a.alive && ticks < 600) { m.tick(); ticks++; }
  say('C3 respawn after ticks / seconds', [ticks, +(m.time - tDeath).toFixed(3)]);
  say('C4 a after respawn: kills,lifetime,h,maxHp,hp,deaths,vehicle,owned,grenades,packs', [a.kills, a.lifetimeKills, a.h, a.maxHp, a.hp, a.deaths, a.vehicle, [...a.owned], a.grenades, a.healthPacks]);
  say('C5 snapshot k / lk / d for a', (() => { const s = m.snapshot().p.find((s) => s.i === a.id)!; return [s.k, s.lk, s.d]; })());
  say('C6 killer b got growth from killing a 2-kill player', [b.kills, b.h, b.maxHp]);
  void t0;
}

// ------------------------------------------------------------ D. respawn delay + protection
section('D respawn / protection');
{
  const { m, ps: [a, b], events } = arena();
  eliminate(m, a, b); const tDeath = m.time;
  // is the dead player targetable / can it act
  const hpBefore = a.hp; m.fire(b.id, aim(b, a)); say('D1 dead player firing does nothing (a.hp unchanged)', a.hp === hpBefore);
  let ticks = 0; while (!b.alive && ticks < 600) { m.tick(); ticks++; }
  say('D2 respawn delay seconds', +(m.time - tDeath).toFixed(3));
  say('D3 protectedUntil - now', +(b.protectedUntil - m.time).toFixed(3));
  say('D4 respawned on foot? vehicle', b.vehicle);
  say('D5 spawn event', events.filter((e) => e.k === 'spawn'));
  say('D6 distance from killer at respawn (m)', +Math.hypot(a.x - b.x, a.z - b.z).toFixed(1));
  // protection blocks all damage sources
  const tr = m.time; let firstDamageAt = -1;
  b.x = a.x + 0.6; b.z = a.z; // put next to attacker without clearing protection
  for (let i = 0; i < 200 && firstDamageAt < 0; i++) { a.ammo.pistol.mag = 8; a.reloadUntil = 0; a.nextFireAt = 0; m.fire(a.id, aim(a, b)); if (b.hp < b.maxHp) firstDamageAt = m.time - tr; m.tick(); }
  say('D7 first damage lands this long after respawn (s)', +firstDamageAt.toFixed(3));
}
{
  // firing ends own protection
  const { m, ps: [a, b] } = arena();
  eliminate(m, a, b); run(m, CONFIG.respawn.delay + 0.1);
  b.x = a.x + 0.6; b.z = a.z;
  say('D8 protected before firing', m.time < b.protectedUntil);
  m.fire(b.id, aim(b, a));
  say('D9 protected after own shot', m.time < b.protectedUntil);
  const hp = b.hp; a.ammo.pistol.mag = 8; a.reloadUntil = 0; a.nextFireAt = 0; m.fire(a.id, aim(a, b));
  say('D10 damage taken right after own shot', hp - b.hp);
}

// ------------------------------------------------------------ E. win
section('E win');
{
  say('E1 tallest / winHeight / killsToWin', [world.tallest, world.tallestName, winHeight(world.tallest), killsToWin(world.tallest)]);
  say('E2 actual max building h in data (incl. estimated)', Math.max(...world.buildings.map((b) => b.h)));
  say('E2b tallest among non-estimated', Math.max(...world.buildings.filter((b) => !b.est).map((b) => b.h)));
  say('E3 h at 11 / 12 kills', [heightForKills(11), heightForKills(12)]);
  const { m, ps: [a, b], events } = arena();
  for (const bl of world.buildings) m.destroyedSet.add(bl.id);
  const need = killsToWin(world.tallest);
  let overAt = -1;
  for (let k = 0; k < need; k++) { b.x = a.x + a.h * 0.28 + 0.1; b.z = a.z; a.weapon = 'blade'; eliminate(m, a, b); if (m.over && overAt < 0) overAt = k + 1; if (!m.over) run(m, CONFIG.respawn.delay + 0.2); }
  say('E4 match over after N kills in one life', overAt);
  say('E5 win event', events.find((e) => e.k === 'win'));
  say('E6 winner, final h, winH', [m.winner, a.h, m.winH]);
  const t = m.time; m.tick(); say('E7 sim frozen after win', m.time === t);
  const hp = b.hp; m.fire(a.id, aim(a, b)); m.action(a.id, 'flash'); say('E8 actions ignored after win', [b.hp === hp, a.flash]);
}
{
  // lifetime kills do NOT win: 12 kills with a death in between
  const { m, ps: [a, b] } = arena();
  for (const bl of world.buildings) m.destroyedSet.add(bl.id);
  for (let k = 0; k < 11; k++) { b.x = a.x + a.h * 0.28 + 0.1; b.z = a.z; a.weapon = 'blade'; eliminate(m, a, b); run(m, CONFIG.respawn.delay + 0.2); }
  say('E9 after 11 kills: h, over', [a.h, m.over]);
  // a dies
  m.damage(a, b, 1e12, 0, 1); run(m, CONFIG.respawn.delay + 0.2);
  say('E10 a died: h, kills, lifetime; b grew', [a.h, a.kills, a.lifetimeKills, b.h, b.kills]);
  b.x = a.x + 0.6; b.z = a.z; a.weapon = 'pistol'; b.kills = 0; b.h = heightForKills(0); b.maxHp = 100; b.hp = 100;
  eliminate(m, a, b);
  say('E11 a 12th lifetime kill after death: lifetime, h, over', [a.lifetimeKills, a.h, m.over]);
}
{
  // no timer: 2 idle players, 1 hour of sim
  const m = new Match(world, roster(2)); let ev = 0; m.onEvent = (e) => { if (e.k === 'win') ev++; };
  for (let i = 0; i < 30 * 3600; i++) m.tick();
  say('E12 after 3600 s idle: time, over, win events', [Math.round(m.time), m.over, ev]);
}
{
  // winHeight override option exists
  const m = new Match(world, roster(2), { winHeight: 0.3 }); say('E13 winHeight override respected', m.winH);
}

// ------------------------------------------------------------ F. attribution
section('F attribution');
{ // suicide by grenade
  const { m, ps: [a, b], events } = arena(); a.grenades = 1; m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('grenade')); b.x = a.x + 60; run(m, 0.3);
  m.fire(a.id, [0, -1, 0]); run(m, 2.6);
  say('F1 suicide: a.alive, a.deaths, a.lifetime, b.kills, kill event', [a.alive, a.deaths, a.lifetimeKills, b.kills, events.find((e) => e.k === 'kill')]);
}
{ // suicide while big: does the giant lose everything, does anybody gain
  const { m, ps: [a, b], events } = arena(); a.kills = 5; a.lifetimeKills = 5; a.h = heightForKills(5); a.maxHp = maxHealthForKills(5); a.hp = a.maxHp;
  for (const bl of world.buildings) m.destroyedSet.add(bl.id);
  b.x = a.x + 300; a.grenades = 1; m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('grenade')); run(m, 0.3);
  m.fire(a.id, [0, -1, 0]); run(m, 2.6);
  say('F2 giant own grenade at feet: alive, hp/maxHp', [a.alive, +a.hp.toFixed(0), a.maxHp]);
}
{ // collapse kill
  const { m, ps: [a, b], events } = arena();
  const bl = world.buildings.find((x) => x.h > 6 && x.h < 9 && x.area > 150 && Math.hypot(x.cx, x.cz) < 500)!; const e = world.edge(bl, 0);
  a.kills = 6; a.h = heightForKills(6); a.maxHp = maxHealthForKills(6); a.hp = a.maxHp;
  a.x = e.ax + e.tx * e.len / 2 + e.nx * 6; a.z = e.az + e.tz * e.len / 2 + e.nz * 6;
  b.x = bl.cx; b.z = bl.cz; // victim "inside" (footprint) the building
  say('F3 victim inside footprint', world.pointInBuilding(bl, b.x, b.z));
  const yaw = Math.atan2(e.nx, e.nz);
  for (let i = 0; i < 120 && !m.destroyedSet.has(bl.id); i++) { m.queueInput(a.id, { ...emptyInput(i + 1), my: 1, yaw, rampage: true }); m.tick(); }
  say('F4 collapse: destroyed, victim alive, attacker kills/h, kill event', [m.destroyedSet.has(bl.id), b.alive, a.kills, a.h, events.find((ev) => ev.k === 'kill'), events.filter((ev) => ev.k === 'dmg' && ev.i === b.id)]);
}
{ // ram kill
  const m = new Match(world, roster(2), { seed: 7 }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  const a = m.players.get(0)!, b = m.players.get(1)!; const v = m.vehicles[a.vehicle];
  m.action(b.id, 'exit');
  v.x = spot.x; v.z = spot.z; v.yaw = Math.atan2(-1, 0); v.speed = 25; a.x = v.x; a.z = v.z; // heading +x
  b.x = spot.x + 6; b.z = spot.z; b.protectedUntil = 0;
  for (let i = 0; i < 40 && b.alive; i++) { m.queueInput(0, { ...emptyInput(i + 1), throttle: 1, yaw: v.yaw }); m.tick(); }
  say('F5 ram at ~25 m/s: victim alive, dmg events, driver kills/h/vehicle, kill ev, eject', [b.alive, events.filter((e) => e.k === 'dmg'), a.kills, a.h, a.vehicle, events.find((e) => e.k === 'kill'), events.some((e) => e.k === 'eject')]);
}
{ // ram: slow speed just above threshold -> damage only
  const m = new Match(world, roster(2), { seed: 7 }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  const a = m.players.get(0)!, b = m.players.get(1)!; const v = m.vehicles[a.vehicle];
  m.action(b.id, 'exit');
  v.x = spot.x; v.z = spot.z; v.yaw = Math.atan2(-1, 0); v.speed = 4; a.x = v.x; a.z = v.z;
  b.x = spot.x + 3; b.z = spot.z; b.protectedUntil = 0;
  for (let i = 0; i < 30; i++) { m.queueInput(0, { ...emptyInput(i + 1), throttle: 0.2, yaw: v.yaw }); m.tick(); }
  say('F6 ram at ~4 m/s: victim hp, dmg events, victim moved? (x before 3 after)', [b.hp, events.filter((e) => e.k === 'dmg').map((e) => (e as { a: number }).a), +(b.x - spot.x).toFixed(2)]);
}
{ // stomp kill
  const { m, ps: [a, b], events } = arena(); for (const bl of world.buildings) m.destroyedSet.add(bl.id);
  a.h = heightForKills(6); a.kills = 6; a.maxHp = a.hp = 6400; b.x = a.x + 4; b.z = a.z;
  const yaw = Math.atan2(-1, 0);
  for (let i = 0; i < 60 && b.alive; i++) { m.queueInput(a.id, { ...emptyInput(i + 1), my: 1, yaw }); m.tick(); }
  say('F7 stomp: victim alive, a.kills, kill event, dmg', [b.alive, a.kills, events.find((e) => e.k === 'kill'), events.filter((e) => e.k === 'dmg').map((e) => (e as { a: number }).a)]);
}
{ // posthumous: rocket in flight, owner killed before impact
  const { m, ps: [a, b, c], events } = arena(3);
  for (const bl of world.buildings) m.destroyedSet.add(bl.id);
  a.owned.add('rocket'); a.ammo.rocket = { mag: 1, reserve: 0 }; m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('rocket'));
  b.x = a.x + 60; b.z = a.z; c.x = a.x; c.z = a.z + 80; run(m, 0.3);
  m.fire(a.id, aim(a, b)); m.tick();
  m.damage(a, c, 1e9, 0, 1); // c kills a while the rocket is in the air
  say('F8 owner dead while rocket flies: a.alive, projectiles', [a.alive, m.projectiles.length]);
  events.length = 0; run(m, 2.5);
  say('F9 posthumous rocket: victim alive, a.kills/lifetime, kill ev', [b.alive, a.kills, a.lifetimeKills, events.find((e) => e.k === 'kill' && e.v === b.id)]);
}
{ // rocket in flight across the owner's respawn
  const { m, ps: [a, b, c], events } = arena(3);
  for (const bl of world.buildings) m.destroyedSet.add(bl.id);
  a.kills = 6; a.h = heightForKills(6); a.maxHp = maxHealthForKills(6); a.hp = a.maxHp; // 9.75 m giant
  a.owned.add('rocket'); a.ammo.rocket = { mag: 1, reserve: 0 }; m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('rocket'));
  b.x = a.x + 900; b.z = a.z; b.h = heightForKills(8); b.maxHp = maxHealthForKills(8); b.hp = b.maxHp; b.kills = 8; c.x = a.x; c.z = a.z + 500; run(m, 0.3);
  m.fire(a.id, aim(a, b)); m.tick();
  const pr = m.projectiles[0]; say('F10 rocket life s / speed / dmgScale', pr ? [+pr.life.toFixed(2), +Math.hypot(pr.vx, pr.vy, pr.vz).toFixed(1), pr.dmgScale] : 'none');
  m.damage(a, c, 1e12, 0, 1); let n = 0; while (!a.alive && n++ < 300) m.tick();
  say('F11 owner respawned at six inches while rocket still flying', [a.alive, a.h, m.projectiles.length]);
  events.length = 0; let guard = 0; while (m.projectiles.length && guard++ < 3000) m.tick();
  say('F12 rocket landed after respawn: b.alive, b.hp/maxHp, a.kills, a.h, dmg events on b', [b.alive, +b.hp.toFixed(0), b.maxHp, a.kills, a.h, events.filter((e) => e.k === 'dmg' && e.i === b.id)]);
}
{ // mutual grenade kill: order dependence by player id
  for (const order of ['thrower=id0', 'thrower=id1'] as const) {
    const { m, ps, events } = arena(2);
    const [t, v] = order === 'thrower=id0' ? [ps[0], ps[1]] : [ps[1], ps[0]];
    t.hp = 10; v.hp = 10; v.x = t.x + 0.3; v.z = t.z;
    t.grenades = 1; m.action(t.id, 'weapon', WEAPON_ORDER.indexOf('grenade')); run(m, 0.3);
    m.fire(t.id, [0, -1, 0]); run(m, 2.6);
    say(`F13 mutual grenade (${order}): thrower alive, victim alive, thrower kills/lifetime, kill events`, [t.alive, v.alive, t.kills, t.lifetimeKills, events.filter((e) => e.k === 'kill')]);
  }
}
{ // killing a disconnected (grace period) player
  const { m, ps: [a, b], events } = arena(); b.connected = false;
  let kills = 0; const t0 = m.time;
  while (m.time - t0 < CONFIG.reconnectGraceMs / 1000) {
    if (b.alive && m.time >= b.protectedUntil) { b.x = a.x + 0.5 + a.h * 0.3; b.z = a.z; a.ammo.pistol.mag = 8; a.reloadUntil = 0; m.fire(a.id, aim(a, b)); }
    const was = b.alive; m.tick(); if (was && !b.alive) kills++;
  }
  say('F14 farming a disconnected player during 45 s grace: kills credited, a.h', [a.kills, a.h, kills]);
}
{ // killing a bot grows you
  const m = new Match(world, roster(2, [1]), { seed: 7 }); const a = m.players.get(0)!, b = m.players.get(1)!;
  m.action(a.id, 'exit'); m.action(b.id, 'exit'); a.x = spot.x; a.z = spot.z; b.x = spot.x + 0.5; b.z = spot.z;
  m.damage(b, a, 1e6, 0, 1);
  say('F15 killing a bot: a.kills, a.h', [a.kills, a.h]);
}
{ // null attacker ("environment") path
  const { m, ps: [a, b], events } = arena();
  m.damage(b, null, 1e6, -1, 1);
  say('F16 damage with null attacker: kill event, nobody grows', [events.find((e) => e.k === 'kill'), a.kills, b.deaths]);
}
{ // kill in a taxi: bullets at half damage, vehicle freed
  const m = new Match(world, roster(2), { seed: 7 }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  const a = m.players.get(0)!, b = m.players.get(1)!; const vb = m.vehicles[b.vehicle];
  m.action(a.id, 'exit'); vb.x = spot.x + 6; vb.z = spot.z; b.x = vb.x; b.z = vb.z; a.x = spot.x; a.z = spot.z;
  m.fire(a.id, aim(a, b));
  say('F17 pistol at occupied taxi: dmg', events.filter((e) => e.k === 'dmg').map((e) => (e as { a: number }).a));
  for (let i = 0; i < 400 && b.alive; i++) { a.ammo.pistol.mag = 8; a.reloadUntil = 0; m.fire(a.id, aim(a, b)); m.tick(); }
  say('F18 driver killed in taxi: b.alive, a.kills, taxi driver slot', [b.alive, a.kills, vb.driver]);
}

// ------------------------------------------------------------ G. damage scaling
section('G scaling');
{
  const rows: unknown[] = [];
  for (const [ka, kb] of [[0, 0], [1, 0], [0, 1], [3, 0], [0, 3], [3, 3], [6, 6], [0, 6], [6, 0], [11, 0], [0, 11], [11, 11]]) {
    const { m, ps: [a, b], events } = arena(); for (const bl of world.buildings) m.destroyedSet.add(bl.id);
    a.kills = ka; a.h = heightForKills(ka); a.maxHp = maxHealthForKills(ka); a.hp = a.maxHp;
    b.kills = kb; b.h = heightForKills(kb); b.maxHp = maxHealthForKills(kb); b.hp = b.maxHp;
    b.x = a.x + playerRadius(a.h) + playerRadius(b.h) + 0.3; b.z = a.z;
    const dealt = m.damage(b, a, WEAPONS.pistol.damage, 0, 1);
    rows.push({ attackerKills: ka, targetKills: kb, pistolDmg: +dealt.toFixed(2), targetMaxHp: maxHealthForKills(kb), shotsToKill: Math.ceil(maxHealthForKills(kb) / dealt) });
  }
  for (const r of rows) say('G1', r);
  say('G2 config knobs', CONFIG.growth);
}
console.log('\nDONE');
