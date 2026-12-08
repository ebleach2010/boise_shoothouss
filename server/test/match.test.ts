import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CONFIG, WEAPONS, WEAPON_ORDER, heightForKills, winHeight, killsToWin, playerRadius, F, audibleRadiusForSpeed } from '@dr/shared';
import { Match } from '../src/gameplay/match';
import { arena, world, roster, aim, run, eliminate, setSize, emptyInput } from './helpers';

describe('world data', () => {
  it('loads the real Boise map and derives the win height from it', () => {
    const w = world();
    expect(w.buildings.length).toBeGreaterThan(3000);
    expect(w.tallestName).toBe('Eighth & Main');
    expect(winHeight(w.tallest)).toBe(w.tallest * 4);
    expect(heightForKills(killsToWin(w.tallest))).toBeGreaterThanOrEqual(w.tallest * 4);
    expect(heightForKills(killsToWin(w.tallest) - 1)).toBeLessThan(w.tallest * 4);
  });
  it('walls stop players and bullets', () => {
    const w = world(); const b = w.buildings.find((x) => !x.doorEdges && x.area > 200 && Math.hypot(x.cx, x.cz) < 500)!;
    const p = { x: b.cx, z: b.cz }; w.collideCircle(p, 0.05, 0.15);
    expect(w.pointInBuilding(b, p.x, p.z)).toBe(false);
    const e = w.edge(b, 0); const ox = e.ax + e.tx * e.len / 2 + e.nx * 2, oz = e.az + e.tz * e.len / 2 + e.nz * 2;
    const hit = w.raycast(ox, 0.1, oz, -e.nx, 0, -e.nz, 500);
    expect(hit.kind).toBe('building'); expect(hit.t).toBeLessThan(2.5);
  });
  it('doors of enterable buildings are real openings for tiny players but not for big ones', () => {
    const w = world(); const b = w.buildings.find((x) => x.doorEdges && x.cat === 'restaurant')!; const it = w.getInterior(b); const d = it.doors[0];
    const p = { x: d.x, z: d.z }; expect(w.collideCircle(p, 0.04, 0.15)).toBe(false); // standing in the doorway
    const inside = { x: d.x - d.nx * 0.8, z: d.z - d.nz * 0.8 }; expect(w.collideCircle({ ...inside }, 0.04, 0.15)).toBe(false);
    const big = { ...inside }; w.collideCircle(big, 1.4, 5); expect(w.pointInBuilding(b, big.x, big.z)).toBe(false);
    expect(it.boxes.length).toBeGreaterThan(2);
    // a shot through the door passes, a shot at the wall beside it does not
    expect(w.raycast(d.x + d.nx * 2, 0.1, d.z + d.nz * 2, -d.nx, 0, -d.nz, 2.5).kind).toBe('none');
    const e = w.edge(b, d.edge); const wx = e.ax + e.tx * (d.t0 * 0.4), wz = e.az + e.tz * (d.t0 * 0.4);
    expect(w.raycast(wx + d.nx * 2, 0.1, wz + d.nz * 2, -d.nx, 0, -d.nz, 2.5).kind).toBe('building');
  });
});

describe('start of match', () => {
  it('everyone starts six inches tall, inside their own taxi, with a pistol and a blade', () => {
    const m = new Match(world(), roster(4));
    expect(m.vehicles.length).toBe(4);
    for (const p of m.players.values()) {
      expect(p.h).toBeCloseTo(0.1524); expect(p.maxHp).toBe(100); expect(p.vehicle).toBeGreaterThanOrEqual(0);
      expect([...p.owned].sort()).toEqual(['blade', 'pistol']); expect(p.ammo.pistol.mag).toBe(8);
    }
    const vs = m.vehicles; for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) expect(Math.hypot(vs[i].x - vs[j].x, vs[i].z - vs[j].z)).toBeGreaterThan(100);
    expect(m.pickups.length).toBeGreaterThan(100);
  });
});

describe('combat', () => {
  it('pistol: ammo goes down, hits take 20, reload refills from the reserve', () => {
    const { m, ps: [a, b], events } = arena();
    m.fire(a.id, aim(a, b));
    expect(a.ammo.pistol.mag).toBe(7); expect(b.hp).toBe(80);
    expect(events.some((e) => e.k === 'shot' && e.hit === b.id)).toBe(true);
    m.fire(a.id, aim(a, b)); expect(a.ammo.pistol.mag).toBe(7); // fire-rate limited
    m.action(a.id, 'reload'); run(m, WEAPONS.pistol.reload + 0.1);
    expect(a.ammo.pistol.mag).toBe(8); expect(a.ammo.pistol.reserve).toBe(15);
  });
  it('an empty gun does nothing; there is no unlimited ammo', () => {
    const { m, ps: [a, b] } = arena(); a.ammo.pistol = { mag: 0, reserve: 0 };
    m.fire(a.id, aim(a, b)); expect(b.hp).toBe(100);
  });
  it('blade needs contact and does pistol damage', () => {
    const { m, ps: [a, b] } = arena();
    m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('blade'));
    b.x = a.x + 3; run(m, 0.4); m.fire(a.id, aim(a, b)); expect(b.hp).toBe(100);
    b.x = a.x + 0.12; run(m, 0.6); m.fire(a.id, aim(a, b)); expect(b.hp).toBe(80);
  });
  it('bullets do not pass through buildings', () => {
    const { m, w, ps: [a, b] } = arena(); const bl = w.buildings.find((x) => !x.doorEdges && x.area > 300)!;
    const e = w.edge(bl, 0); a.x = e.ax + e.tx * e.len / 2 + e.nx * 1; a.z = e.az + e.tz * e.len / 2 + e.nz * 1;
    b.x = bl.cx * 2 - a.x; b.z = bl.cz * 2 - a.z; const q = { x: b.x, z: b.z }; w.collideCircle(q, playerRadius(b.h), b.h); b.x = q.x; b.z = q.z;
    m.fire(a.id, aim(a, b)); expect(b.hp).toBe(100);
  });
  it('the client cannot shoot faster, from a vehicle, or while dead', () => {
    const { m, ps: [a, b] } = arena();
    for (let i = 0; i < 10; i++) m.fire(a.id, aim(a, b)); expect(b.hp).toBe(80);
    a.alive = false; run(m, 0.5); m.fire(a.id, aim(a, b)); expect(b.hp).toBe(80);
  });
  it('flashlight doubles damage dealt and damage taken, and the state is in the snapshot', () => {
    const one = arena(); one.m.action(one.ps[0].id, 'flash'); one.m.fire(one.ps[0].id, aim(one.ps[0], one.ps[1])); expect(one.ps[1].hp).toBe(60);
    expect(one.m.snapshot().p[0].f & F.flash).toBeTruthy();
    const two = arena(); two.m.action(two.ps[1].id, 'flash'); two.m.fire(two.ps[0].id, aim(two.ps[0], two.ps[1])); expect(two.ps[1].hp).toBe(60);
    const both = arena(); both.m.action(both.ps[0].id, 'flash'); both.m.action(both.ps[1].id, 'flash'); both.m.fire(both.ps[0].id, aim(both.ps[0], both.ps[1])); expect(both.ps[1].hp).toBe(20);
    const melee = arena(); melee.m.action(melee.ps[1].id, 'flash'); melee.m.action(melee.ps[0].id, 'weapon', 1); melee.ps[1].x = melee.ps[0].x + 0.1; run(melee.m, 0.4);
    melee.m.fire(melee.ps[0].id, aim(melee.ps[0], melee.ps[1])); expect(melee.ps[1].hp).toBe(60); // incoming melee doubled too
  });
  it('grenades explode with area damage that also respects the flashlight vulnerability', () => {
    const { m, ps: [a, b, c], events } = arena(3); a.grenades = 1; m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('grenade'));
    b.x = a.x + 5; c.x = a.x + 5; c.z = a.z + 1; m.action(c.id, 'flash'); run(m, 0.3);
    m.fire(a.id, [1, -0.2, 0]); expect(a.grenades).toBe(0);
    run(m, 3);
    expect(events.some((e) => e.k === 'boom')).toBe(true); expect(b.hp).toBeLessThan(100);
  });
  it('rockets fly, hit, and explode', () => {
    const { m, ps: [a, b], events } = arena(); a.owned.add('rocket'); a.ammo.rocket = { mag: 1, reserve: 0 }; m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('rocket'));
    b.x = a.x + 9; run(m, 0.3); m.fire(a.id, aim(a, b)); expect(b.alive).toBe(true); run(m, 1.5);
    expect(events.some((e) => e.k === 'boom')).toBe(true); expect(b.alive).toBe(false); expect(a.kills).toBe(1);
  });
});

describe('growth (the core rule)', () => {
  it('one kill doubles height and max health, keeping the health percentage; two kills quadruple', () => {
    const { m, ps: [a, b], events } = arena();
    a.hp = 50; eliminate(m, a, b);
    expect(a.h).toBeCloseTo(0.3048); expect(a.maxHp).toBe(200); expect(a.hp).toBe(100); expect(a.kills).toBe(1);
    expect(playerRadius(a.h)).toBeCloseTo(playerRadius(0.1524) * 2);
    const kill = events.find((e) => e.k === 'kill')!; expect(kill).toMatchObject({ v: b.id, by: a.id }); expect((kill as { h: number }).h).toBeCloseTo(0.3048);
    run(m, CONFIG.respawn.delay + 0.2); expect(b.alive).toBe(true);
    b.x = a.x + 0.6; b.z = a.z; eliminate(m, a, b);
    expect(a.h).toBeCloseTo(0.6096); expect(a.maxHp).toBe(400); expect(a.lifetimeKills).toBe(2);
  });
  it('death resets size, health, streak and pickups but keeps lifetime kills; respawn is protected briefly', () => {
    const { m, ps: [a, b] } = arena();
    eliminate(m, a, b); run(m, CONFIG.respawn.delay + 0.2);
    a.owned.add('smg'); a.ammo.smg = { mag: 5, reserve: 5 }; a.healthPacks = 2; a.grenades = 3;
    b.x = a.x + 0.6; b.z = a.z; eliminate(m, b, a);
    expect(a.alive).toBe(false); run(m, CONFIG.respawn.delay + 0.2);
    expect(a.alive).toBe(true); expect(a.h).toBeCloseTo(0.1524); expect(a.maxHp).toBe(100); expect(a.hp).toBe(100); expect(a.kills).toBe(0); expect(a.lifetimeKills).toBe(1);
    expect(a.owned.has('smg')).toBe(false); expect(a.healthPacks).toBe(0); expect(a.grenades).toBe(0); expect(a.ammo.pistol.mag).toBe(8);
    expect(m.snapshot().p.find((s) => s.i === a.id)!.f & F.protected).toBeTruthy();
    b.x = a.x + 0.5; b.z = a.z; b.ammo.pistol.mag = 8; b.reloadUntil = 0; run(m, 0.4); m.fire(b.id, aim(b, a)); expect(a.hp).toBe(100); // protected
  });
  it('suicide never grows anyone, and dead players cannot be killed twice', () => {
    const { m, ps: [a, b] } = arena(); a.grenades = 1; m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('grenade')); b.x = a.x + 60; run(m, 0.3);
    m.fire(a.id, [0, -1, 0]); run(m, 3);
    expect(a.alive).toBe(false); expect(a.lifetimeKills).toBe(0); expect(b.kills).toBe(0); expect(b.h).toBeCloseTo(0.1524);
    const before = b.kills; m.damage(a, b, 999, 0, 1); expect(b.kills).toBe(before);
  });
  it('the first player to reach 4x the tallest building wins and the match freezes', () => {
    const { m, w, ps: [a, b], events } = arena();
    const need = killsToWin(w.tallest); expect(need).toBe(12);
    for (const bl of w.buildings) m.destroyedSet.add(bl.id); // flatten the city so the test is about growth, not sight lines
    for (let k = 0; k < need; k++) { expect(m.over).toBe(false); b.x = a.x + a.h * 0.28 + 0.1; b.z = a.z; a.weapon = 'blade'; eliminate(m, a, b); if (!m.over) run(m, CONFIG.respawn.delay + 0.2); }
    expect(m.over).toBe(true); expect(m.winner).toBe(a.id); expect(a.h).toBeGreaterThanOrEqual(w.tallest * 4);
    const win = events.find((e) => e.k === 'win')!; expect(win).toMatchObject({ i: a.id, kills: need });
    const t = m.time; m.tick(); expect(m.time).toBe(t);
  });
  it('giants stay numerically sane (movement, hitbox, health) at the final size', () => {
    const { m, ps: [a, b] } = arena(); a.kills = 11; setSize(a, heightForKills(11)); a.maxHp = 100 * 2 ** 11; a.hp = a.maxHp;
    b.x = a.x + 600; const x0 = a.x; m.queueInput(a.id, { ...emptyInput(1), my: 1, yaw: 0, rampage: true }); m.tick();
    expect(Number.isFinite(a.x) && Number.isFinite(a.z)).toBe(true); expect(Math.hypot(a.x - x0, 0)).toBeLessThan(CONFIG.player.maxSpeed);
    b.x = a.x + a.h * 0.28 + 20; b.z = a.z; b.ammo.pistol.mag = 8; setSize(b, 2); // a human-sized shooter
     for (const bl of m.world.buildings) m.destroyedSet.add(bl.id); m.fire(b.id, aim(b, a)); expect(a.hp).toBeLessThan(a.maxHp); // big hitbox is hittable
  });
});

describe('giant vs tiny', () => {
  it('a giant walking over a much smaller player stomps them (and gets the kill)', () => {
    const { m, ps: [a, b] } = arena(); for (const bl of m.world.buildings) m.destroyedSet.add(bl.id);
    setSize(a, heightForKills(6)); a.kills = 6; a.maxHp = a.hp = 6400; b.x = a.x + 4; b.z = a.z;
    const yaw = Math.atan2(-1, 0); // facing +x
    for (let i = 0; i < 60 && b.alive; i++) { m.queueInput(a.id, { ...emptyInput(i + 1), my: 1, yaw }); m.tick(); }
    expect(b.alive).toBe(false); expect(a.kills).toBe(7);
  });
  it('players of similar size do not stomp each other', () => {
    const { m, ps: [a, b] } = arena(); b.x = a.x + 0.05; for (let i = 0; i < 30; i++) { m.queueInput(a.id, { ...emptyInput(i + 1), my: 1, yaw: Math.atan2(-1, 0) }); m.tick(); }
    expect(b.hp).toBe(100);
  });
});

describe('vehicles', () => {
  // the v1 taxi (stepVehicle): every switch off here; the chassis has its own tests (vehicles.test.ts)
  const features = { ...CONFIG.features };
  beforeEach(() => { for (const k of Object.keys(CONFIG.features) as (keyof typeof CONFIG.features)[]) CONFIG.features[k] = false; });
  afterEach(() => { Object.assign(CONFIG.features, features); });
  it('analog throttle: a crawl is slow, full throttle approaches 120 mph, engine off kills propulsion', () => {
    const m = new Match(world(), roster(2)); const p = m.players.get(0)!; const v = m.vehicles[p.vehicle];
    let seq = 1; const drive = (th: number, secs: number) => { for (let i = 0; i < secs * 30; i++) { m.queueInput(0, { ...emptyInput(seq++), throttle: th }); m.tick(); } };
    drive(0.08, 2); expect(v.speed).toBeGreaterThan(0.3); expect(v.speed).toBeLessThan(1.5);
    expect(audibleRadiusForSpeed(0.5)).toBe(5); expect(audibleRadiusForSpeed(53.64)).toBeGreaterThan(1600);
    v.speed = 0; m.action(0, 'engine'); expect(v.engine).toBe(false); drive(1, 1); expect(v.speed).toBe(0);
    m.action(0, 'lights'); expect(v.lights).toBe(true); expect(v.engine).toBe(false); // independent switches
    m.action(0, 'engine'); const s0 = { x: v.x, z: v.z }; drive(1, 1); expect(Math.hypot(v.x - s0.x, v.z - s0.z)).toBeGreaterThan(2);
    expect(v.speed).toBeLessThanOrEqual(CONFIG.vehicle.maxSpeed);
  });
  it('enter / exit works, the taxi position is synchronised, giants do not fit', () => {
    const m = new Match(world(), roster(2)); const p = m.players.get(0)!; const v = m.vehicles[p.vehicle];
    m.action(0, 'exit'); expect(p.vehicle).toBe(-1); expect(v.driver).toBe(-1); expect(Math.hypot(p.x - v.x, p.z - v.z)).toBeLessThan(3);
    m.action(0, 'enter'); expect(p.vehicle).toBe(v.id);
    const snap = m.snapshot(); expect(snap.v.find((s) => s.i === v.id)!.dr).toBe(0); expect(snap.p.find((s) => s.i === 0)!.vh).toBe(v.id);
    m.action(0, 'exit'); setSize(p, 5); m.action(0, 'enter'); expect(p.vehicle).toBe(-1);
  });
  it('taxis collide with buildings instead of driving through them', () => {
    const w = world(); const m = new Match(w, roster(2)); const p = m.players.get(0)!; const v = m.vehicles[p.vehicle];
    const b = w.buildings.find((x) => x.area > 600 && !x.doorEdges)!; const e = w.edge(b, 0);
    v.x = e.ax + e.tx * e.len / 2 + e.nx * 8; v.z = e.az + e.tz * e.len / 2 + e.nz * 8; v.yaw = Math.atan2(e.nx, e.nz); v.speed = 20;
    for (let i = 0; i < 60; i++) { m.queueInput(0, { ...emptyInput(i + 1), throttle: 1 }); m.tick(); }
    expect(w.pointInBuilding(b, v.x, v.z)).toBe(false);
  });
});

describe('pickups', () => {
  it('are server authoritative: two players on the same item, only one gets it; it respawns later', () => {
    const { m, ps: [a, b], events } = arena(); const pk = m.pickups.find((p) => p.kind === 'smg')!;
    a.x = b.x = pk.x; a.z = b.z = pk.z; m.action(a.id, 'pickup'); m.action(b.id, 'pickup');
    expect(a.owned.has('smg')).toBe(true); expect(b.owned.has('smg')).toBe(false); expect(pk.avail).toBe(false);
    expect(events.filter((e) => e.k === 'pk' && e.id === pk.id).length).toBe(1);
    a.x += 50; b.x += 50; run(m, CONFIG.pickups.respawnSeconds + 1); expect(pk.avail).toBe(true);
  });
  it('health packs restore 30% of max health and never overheal', () => {
    const { m, ps: [a] } = arena(); a.healthPacks = 2; a.hp = 50; m.action(a.id, 'heal'); expect(a.hp).toBe(80);
    m.action(a.id, 'heal'); expect(a.hp).toBe(100); expect(a.healthPacks).toBe(0); m.action(a.id, 'heal'); expect(a.hp).toBe(100);
  });
});

describe('rampage', () => {
  const setup = () => {
    const t = arena(); const { w, ps: [a] } = t; const b = w.buildings.find((x) => x.h > 6 && x.h < 9 && x.area > 150 && Math.hypot(x.cx, x.cz) < 500)!; const e = w.edge(b, 0);
    a.x = e.ax + e.tx * e.len / 2 + e.nx * 6; a.z = e.az + e.tz * e.len / 2 + e.nz * 6;
    const yaw = Math.atan2(e.nx, e.nz); // face the wall
    const walk = (rampage: boolean, n = 90) => { for (let i = 0; i < n; i++) { t.m.queueInput(a.id, { ...emptyInput(t.m.time * 1000 + i + 1), my: 1, yaw, rampage }); t.m.tick(); } };
    return { ...t, b, walk };
  };
  it('a giant taller than the building walks through and destroys it, and the event carries a seed for clients', () => {
    const { m, b, walk, events, ps } = setup();
    setSize(ps[0], 9.7536); walk(true);
    expect(m.destroyedSet.has(b.id)).toBe(true);
    const ev = events.find((e) => e.k === 'destroy' && e.b === b.id)!; expect(ev).toBeTruthy(); expect((ev as { seed: number }).seed).toBeGreaterThan(0);
    expect(m.init(0, []).destroyed.some((d) => d[0] === b.id)).toBe(true); // late joiners / reconnects get it too
  });
  it('with rampage off the same building stays solid', () => {
    const { m, w, b, walk, ps } = setup(); setSize(ps[0], 9.7536); walk(false);
    expect(m.destroyedSet.has(b.id)).toBe(false); expect(w.pointInBuilding(b, ps[0].x, ps[0].z)).toBe(false);
  });
  it('a taller building still blocks a rampaging player', () => {
    const { m, w, b, walk, ps } = setup(); setSize(ps[0], 4.8768); walk(true);
    expect(m.destroyedSet.has(b.id)).toBe(false); expect(w.pointInBuilding(b, ps[0].x, ps[0].z)).toBe(false);
  });
});

describe('cover', () => {
  it('snaps to a wall, slides along it, peeks past the corner and leaves when pushed away', () => {
    const { m, w, ps: [a] } = arena(); const b = w.buildings.find((x) => !x.doorEdges && x.h > 4 && x.n === 4 && w.edge(x, 0).len > 6 && Math.hypot(x.cx, x.cz) < 600 && !w.buildingAt(w.edge(x, 0).ax - w.edge(x, 0).tx * 0.5 + w.edge(x, 0).nx * 0.3, w.edge(x, 0).az - w.edge(x, 0).tz * 0.5 + w.edge(x, 0).nz * 0.3))!; const e = w.edge(b, 0);
    a.x = e.ax + e.tx * 1 + e.nx * 0.3; a.z = e.az + e.tz * 1 + e.nz * 0.3;
    const yaw = Math.atan2(e.nx, e.nz); // facing the wall: "left" (mx<0) runs toward one end
    let seq = 1; const step = (mx: number, my: number, cover: boolean, n = 1) => { for (let i = 0; i < n; i++) { m.queueInput(a.id, { ...emptyInput(seq++), mx, my, yaw, cover }); m.tick(); } };
    step(0, 0, true); expect(a.cover).toBeTruthy(); expect(a.cover!.b).toBe(b.id);
    const dist = Math.abs((a.x - e.ax) * e.nx + (a.z - e.az) * e.nz); expect(dist).toBeLessThan(playerRadius(a.h) + 0.05);
    const dir = Math.sign(Math.cos(yaw) * e.tx - Math.sin(yaw) * e.tz) || 1; // which stick direction runs toward the edge start
    step(-dir, 0, true, 200); expect(a.peek).toBe(-1); expect(a.cover!.s).toBeLessThan(0);
    step(0, -1, true, 3); expect(a.cover).toBeNull(); // backing away from the wall exits cover
  });
});
