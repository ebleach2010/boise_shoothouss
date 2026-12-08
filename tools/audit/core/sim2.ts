// Follow-up checks. Read-only on the repo.
import { readFileSync } from 'node:fs';
import {
  World, MapData, CONFIG, WEAPONS, WEAPON_ORDER, heightForKills, maxHealthForKills, playerRadius, playerSpeed,
  emptyInput, GameEvent, LobbyPlayer,
} from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match, Player } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';

const world = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
function openSpot(w: World) {
  for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) {
    let ok = true;
    for (let a = 0; a < 8 && ok; a++) for (const d of [0, 3, 6, 9, 12]) { const p = { x: x + Math.cos(a * 0.785) * d, z: z + Math.sin(a * 0.785) * d }; const q = { ...p }; if (w.collideCircle(q, 0.5, 1.2) || w.buildingAt(p.x, p.z)) { ok = false; break; } }
    if (ok) return { x, z };
  }
  throw new Error('no open spot');
}
const spot = openSpot(world);
function arena(n = 2) {
  const m = new Match(world, roster(n), { seed: 7 }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  const ps = [...m.players.values()];
  ps.forEach((p, i) => { m.action(p.id, 'exit'); p.x = spot.x + i * 0.5; p.z = spot.z; p.protectedUntil = 0; });
  events.length = 0;
  return { m, ps, events };
}
const aim = (a: Player, b: Player) => { const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz); return [dx / d, dy / d, dz / d]; };
const run = (m: Match, s: number) => { for (let i = 0; i < Math.round(s * 30); i++) m.tick(); };
const say = (name: string, v: unknown) => console.log(`${name}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);

{ // posthumous rocket: owner dies one tick after firing, target 9 m away (same geometry as the repo's own rocket test)
  const { m, ps: [a, b, c], events } = arena(3);
  a.owned.add('rocket'); a.ammo.rocket = { mag: 1, reserve: 0 }; m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('rocket'));
  b.x = a.x + 9; b.z = a.z; c.x = a.x; c.z = a.z + 80; run(m, 0.3);
  m.fire(a.id, aim(a, b)); m.tick();
  m.damage(a, c, 1e9, 0, 1);
  const cGrew = [c.kills, c.h];
  events.length = 0; run(m, 1.5);
  say('H1 posthumous rocket: owner alive, victim alive, owner kills/lifetime, c kills/h, boom, kill events', [a.alive, b.alive, a.kills, a.lifetimeKills, cGrew, events.filter((e) => e.k === 'boom').length, events.filter((e) => e.k === 'kill')]);
}
{ // control: same without the owner dying
  const { m, ps: [a, b], events } = arena(2);
  a.owned.add('rocket'); a.ammo.rocket = { mag: 1, reserve: 0 }; m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('rocket'));
  b.x = a.x + 9; b.z = a.z; run(m, 0.3);
  m.fire(a.id, aim(a, b)); run(m, 1.5);
  say('H2 control rocket: victim alive, owner kills, kill events', [b.alive, a.kills, events.filter((e) => e.k === 'kill')]);
}
{ // shooting the driver of a taxi (aim at the body, not under it)
  const m = new Match(world, roster(2), { seed: 7 }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  const a = m.players.get(0)!, b = m.players.get(1)!; const vb = m.vehicles[b.vehicle];
  m.action(a.id, 'exit'); vb.x = spot.x + 6; vb.z = spot.z; b.x = vb.x; b.z = vb.z; a.x = spot.x; a.z = spot.z; a.protectedUntil = 0;
  const up = () => { const dx = vb.x - a.x, dy = 0.8 - a.h * 0.62, dz = vb.z - a.z; const d = Math.hypot(dx, dy, dz); return [dx / d, dy / d, dz / d]; };
  m.fire(a.id, up());
  say('H3 pistol at occupied taxi body: dmg events', events.filter((e) => e.k === 'dmg'));
  for (let i = 0; i < 400 && b.alive; i++) { a.ammo.pistol.mag = 8; a.reloadUntil = 0; m.fire(a.id, up()); m.tick(); }
  say('H4 driver killed in taxi: b.alive, a.kills/h, taxi driver slot, kill ev', [b.alive, a.kills, a.h, vb.driver, events.find((e) => e.k === 'kill')]);
  // flat shot from a six-inch player goes under the taxi (clearance 0.2 m > muzzle 0.094 m)
  const m2 = new Match(world, roster(2), { seed: 7 }); const ev2: GameEvent[] = []; m2.onEvent = (e) => ev2.push(e);
  const a2 = m2.players.get(0)!, b2 = m2.players.get(1)!; const v2 = m2.vehicles[b2.vehicle];
  m2.action(a2.id, 'exit'); v2.x = spot.x + 6; v2.z = spot.z; b2.x = v2.x; b2.z = v2.z; a2.x = spot.x; a2.z = spot.z;
  m2.fire(a2.id, [1, 0, 0]);
  say('H5 flat shot at taxi from six-inch muzzle height: dmg events, shot hit', [ev2.filter((e) => e.k === 'dmg').length, ev2.find((e) => e.k === 'shot')]);
}
{ // growing past 1.4 m while driving ejects
  const m = new Match(world, roster(2), { seed: 7 }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  const a = m.players.get(0)!, b = m.players.get(1)!; const v = m.vehicles[a.vehicle];
  m.action(b.id, 'exit');
  a.kills = 3; a.h = heightForKills(3); a.maxHp = maxHealthForKills(3); a.hp = a.maxHp;
  v.x = spot.x; v.z = spot.z; v.yaw = Math.atan2(-1, 0); v.speed = 25; a.x = v.x; a.z = v.z;
  b.x = spot.x + 6; b.z = spot.z; b.protectedUntil = 0;
  for (let i = 0; i < 40 && b.alive; i++) { m.queueInput(0, { ...emptyInput(i + 1), throttle: 1, yaw: v.yaw }); m.tick(); }
  say('H6 4th kill while driving (1.22 -> 2.44 m): kills, h, vehicle, eject event, taxi driver', [a.kills, a.h, a.vehicle, events.some((e) => e.k === 'eject'), v.driver]);
}
{ // respawn: on foot, how far from the nearest taxi, walking speed
  const m = new Match(world, roster(4), { seed: 99 }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e);
  const ps = [...m.players.values()];
  say('I1 vehicles in a 4-player match', m.vehicles.length);
  say('I2 vehicles in a 2-player match', new Match(world, roster(2)).vehicles.length);
  const d: number[] = [];
  for (let k = 0; k < 20; k++) {
    const v = ps[1 + (k % 3)]; m.damage(v, ps[0], 1e12, 0, 1); let n = 0; while (!v.alive && n++ < 200) m.tick();
    d.push(Math.round(Math.min(...m.vehicles.filter((x) => x.driver < 0).map((x) => Math.hypot(x.x - v.x, x.z - v.z)))));
    ps[0].kills = 0; ps[0].h = heightForKills(0);
  }
  say('I3 distance (m) from each respawn to the nearest EMPTY taxi, 20 respawns', d);
  say('I4 six-inch walking speed m/s; sneak', [+playerSpeed(0.1524).toFixed(3), +(playerSpeed(0.1524) * CONFIG.player.sneakFactor).toFixed(3)]);
  say('I5 map radius m', world.radius);
}
{ // spawn protection also blocks ram / stomp / blast; a protected player can still be the attacker
  const { m, ps: [a, b] } = arena(2); for (const bl of world.buildings) m.destroyedSet.add(bl.id);
  b.protectedUntil = m.time + 3;
  a.h = heightForKills(6); a.kills = 6; a.maxHp = a.hp = 6400; b.x = a.x + 1; b.z = a.z;
  const yaw = Math.atan2(-1, 0);
  for (let i = 0; i < 30; i++) { m.queueInput(a.id, { ...emptyInput(i + 1), my: 1, yaw }); m.tick(); }
  say('J1 protected player under a stomping giant for 1 s: hp', b.hp);
  for (let i = 0; i < 90 && b.alive; i++) { b.x = a.x; b.z = a.z; m.queueInput(a.id, { ...emptyInput(100 + i), mx: (i % 2 ? 1 : -1), yaw }); m.tick(); }
  say('J2 once protection lapses the same player is stomped: alive', b.alive);
}
{ // players removed mid-match: match cannot end by forfeit
  const m = new Match(world, roster(2), { seed: 7 }); let win = 0; m.onEvent = (e) => { if (e.k === 'win') win++; };
  m.removePlayer(1); for (let i = 0; i < 30 * 120; i++) m.tick();
  say('K1 one player left after the other is removed, 120 s later: over, winner, win events', [m.over, m.winner, win]);
}
{ // kill credit when the killer is at low hp: percentage kept exactly, no heal
  const { m, ps: [a, b] } = arena(2); a.hp = 1; m.damage(b, a, 1e6, 0, 1);
  say('L1 killer at 1/100 hp after a kill: hp/maxHp', [a.hp, a.maxHp]);
}
console.log('DONE');
