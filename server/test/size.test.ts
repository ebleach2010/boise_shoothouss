/**
 * Migration step S4: the two heights of a player (baseH, the permanent one that kills give; h = baseH x hMult, the
 * body in the world), the one cylinder every hit test sees (hitCylinder and the history samples behind it), and the
 * exact movement state each recipient is sent (MeSnap.mv). None of it may show in the public snapshot of a v1 match:
 * golden.test.ts hashes that.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  CONFIG, CAUSE, MM, MODE, MOVE_N, WEAPONS, heightForKills, maxHealthForKills, makeMoveState, packMove, unpackMove, playerRadius, playerSpeed,
  type GameEvent, type Snapshot,
} from '@dr/shared';
import { Match, type Player } from '../src/gameplay/match';
import type { HitCyl, Services, ShotHit } from '../src/gameplay/system';
import { LobbyManager } from '../src/rooms/room';
import { arena, world, roster, aim, run, recorder, setSize, sock, emptyInput } from './helpers';

// S4 is pinned on the v1 core: every switch off unless a test turns one on (the shipped tree has switches on)
const features = { ...CONFIG.features };
beforeEach(() => { for (const k of Object.keys(CONFIG.features) as (keyof typeof CONFIG.features)[]) CONFIG.features[k] = false; });
afterEach(() => { Object.assign(CONFIG.features, features); });

const CYL: HitCyl = { x: 0, y: 0, z: 0, r: 0, h: 0 };
const SHOT: ShotHit = { t: 0, x: 0, y: 0, z: 0, player: null, vehicle: -1 };
const START = heightForKills(0);
const EAST = Math.atan2(-1, 0); // the yaw that walks towards +x
const dmgTo = (events: GameEvent[], p: Player) => events.filter((e) => e.k === 'dmg' && e.i === p.id).length;
/** A match on a city with every building flattened, so that a test about cylinders is not about sight lines. */
const flat = (n = 2) => { const t = arena(n); for (const b of t.w.buildings) t.m.destroyedSet.add(b.id); return t; };

describe('a player\'s movement state', () => {
  it('is whole from creation: every field of makeMoveState at its default, one height in two fields, nothing of a later build', () => {
    const { ps: [a] } = arena(2); const st = a as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(makeMoveState(0))) if (!['x', 'z', 'yaw', 'h'].includes(k)) expect([k, st[k]]).toEqual([k, v]);
    expect([a.baseH, a.h]).toEqual([START, START]);
    for (const k of ['hMult', 'y', 'seat']) expect(k in a).toBe(false);
  });
});

describe('baseH and h', () => {
  it('a temporary multiplier changes the body: its hitbox, its speed and what the snapshot shows', () => {
    const { m, ps: [a, b] } = arena(2); const head = (y: number) => { b.nextFireAt = 0; m.fire(b.id, [a.x - b.x, y - b.h * CONFIG.player.muzzleHeight, a.z - b.z]); return 100 - a.hp; };
    expect(head(0.6)).toBe(0); expect('bh' in m.snapshot().p[0]).toBe(false);                          // 0.6 m up is thin air over a six-inch player
    m.services.setHeightMult(a, 8);
    expect([a.h, a.baseH, a.hMult, a.maxHp]).toEqual([START * 8, START, 8, maxHealthForKills(0)]);
    expect(m.hitCylinder(a, 0, CYL)).toBe(true); expect([CYL.r, CYL.h]).toEqual([playerRadius(START * 8), START * 8]);
    expect(head(0.6)).toBe(WEAPONS.pistol.damage);                                                      // and the middle of an inflated one
    const s = m.snapshot().p[0]; expect([s.h, s.bh, s.mh]).toEqual([START * 8, START, maxHealthForKills(0)]);
    const walked = (mult: number) => {
      const t = arena(2); const p = t.ps[0]; t.m.services.setHeightMult(p, mult); const x0 = p.x;
      for (let i = 1; i <= 15; i++) { t.m.queueInput(p.id, { ...emptyInput(i), my: 1, yaw: EAST }); t.m.tick(); }
      return p.x - x0;
    };
    expect(walked(8) / walked(1)).toBeCloseTo(playerSpeed(START * 8) / playerSpeed(START), 6);        // the stride of the body it has now
  });

  it('damage dealt and the bonus against the bigger read the permanent height only', () => {
    const dealt = (prep: (a: Player, b: Player, S: Services) => void) => {
      const { m, ps: [a, b] } = arena(2); b.maxHp = b.hp = 1e6; prep(a, b, m.services); m.fire(a.id, aim(a, b)); return 1e6 - b.hp;
    };
    const plain = dealt(() => {}); expect(plain).toBe(WEAPONS.pistol.damage);
    expect(dealt((a, _b, S) => S.setHeightMult(a, 8))).toBe(plain);                                    // an inflated shooter hits no harder
    expect(dealt((_a, b, S) => S.setHeightMult(b, 16))).toBe(plain);                                   // an inflated target is nobody's underdog prize
    expect(dealt((a) => setSize(a, heightForKills(3)))).toBe(plain * 8);                               // earned size does both: attack scale ...
    expect(dealt((_a, b) => setSize(b, heightForKills(4)))).toBe(plain * 4);                           // ... and sqrt(16) against the bigger
  });

  it('a kill climbs the ladder from the permanent height, keeps the multiplier on the body and takes max health from the kills', () => {
    const { m, ps: [a, b], events } = arena(2); m.services.setHeightMult(a, 3);
    m.damageExact(b, a, b.hp, CAUSE.env);
    expect([a.kills, a.baseH, a.h, a.hMult, a.maxHp]).toEqual([1, heightForKills(1), heightForKills(1) * 3, 3, maxHealthForKills(1)]);
    expect(events.find((e) => e.k === 'kill')).toMatchObject({ by: a.id, h: heightForKills(1), streak: 1 });
    m.debug(a.id, 'grow', 4, 0); expect([a.baseH, a.h]).toEqual([heightForKills(4), heightForKills(4) * 3]); // the debug hook sets the rung, not the body
  });

  it('victory is measured on the permanent height: an inflated body crosses no finish line', () => {
    const { m, ps: [a, b, c], events } = arena(3, { winHeight: heightForKills(2) });
    m.services.setHeightMult(a, 64); expect(a.h).toBeGreaterThan(m.winH);
    m.damageExact(b, a, b.hp, CAUSE.env); expect([m.over, a.baseH]).toEqual([false, heightForKills(1)]);
    m.damageExact(c, a, c.hp, CAUSE.env); expect([m.over, m.winner]).toEqual([true, a.id]);
    expect(events.find((e) => e.k === 'win')).toMatchObject({ i: a.id, h: heightForKills(2) });
  });

  it('setHeightMult: 1, and anything that is not a positive finite number, mean no multiplier; the body is then exactly its permanent height', () => {
    const { m, ps: [a] } = arena(2); const S = m.services;
    S.setHeightMult(a, 1.37); expect(a.h).toBe(START * 1.37);
    for (const none of [1, 0, -2, NaN, Infinity]) {
      S.setHeightMult(a, 2); expect(m.snapshot().p[0].bh).toBe(START);
      S.setHeightMult(a, none); expect([a.h, a.hMult]).toEqual([START, undefined]); expect('bh' in m.snapshot().p[0]).toBe(false);
    }
  });

  it('a body that outgrows its seat is thrown out, with the `eject` event; one that outgrows its wall loses the cover', () => {
    const m = new Match(world(), roster(2), { seed: 7 }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e); const a = m.players.get(0)!;
    m.services.setHeightMult(a, 9); expect(a.h).toBeLessThan(CONFIG.vehicle.maxDriverHeight); expect(a.vehicle).toBe(0); expect(events).toEqual([]);
    m.services.setHeightMult(a, 10); expect([a.vehicle, m.vehicles[0].driver]).toEqual([-1, -1]);
    expect(events).toEqual([{ k: 'snd', s: 'door', i: a.id }, { k: 'eject', i: a.id }]);
    const t = arena(2); const p = t.ps[0]; const wall = t.w.buildings.find((q) => q.h > 3 && q.h < 30)!;
    p.cover = { b: wall.id, e: 0, s: 0 }; t.m.services.setHeightMult(p, (wall.h - 0.5) / START); expect(p.cover).not.toBeNull();
    t.m.services.setHeightMult(p, (wall.h + 0.5) / START); expect(p.cover).toBeNull();
  });

  it('death takes the temporary size too: the next life starts on the first rung, uninflated', () => {
    const { m, ps: [a, b] } = arena(2); setSize(a, heightForKills(3)); a.kills = 3; m.services.setHeightMult(a, 4);
    m.damageExact(a, b, a.hp, CAUSE.env); expect(a.alive).toBe(false);
    run(m, CONFIG.respawn.delay + 0.2);
    expect([a.alive, a.baseH, a.h, a.hMult, a.kills]).toEqual([true, START, START, undefined, 0]); expect('bh' in m.snapshot().p[0]).toBe(false);
    expect(a.hist.every((e) => e.hh === START)).toBe(true); expect(b.baseH).toBe(heightForKills(1));
  });
});

describe('hitCylinder', () => {
  it.each([0.1524, 2.4, 39, 392])('at %s m the cylinder is the body: radius, height and feet; rays agree with it to a thousandth', (h) => {
    const { m, ps: [a, b] } = flat(); setSize(b, h); const r = playerRadius(h);
    const down = (off: number) => m.hitscan(a, b.x + off, h + 50, b.z, 0, -1, 0, 5000, 0, SHOT);
    const level = (y: number) => m.hitscan(a, b.x - r - 5, y, b.z, 1, 0, 0, 10, 0, SHOT);
    expect(m.hitCylinder(b, 0, CYL)).toBe(true); expect(CYL).toEqual({ x: b.x, y: 0, z: b.z, r, h });
    expect(down(r * 0.999)).toBe(true); expect(SHOT.player).toBe(b); expect(SHOT.t).toBeCloseTo(50, 6); expect(SHOT.y).toBeCloseTo(h, 6); // onto the head
    expect(down(r * 1.001)).toBe(false);                                                                // past the shoulder
    expect(level(h * 0.999)).toBe(true); expect(SHOT.player).toBe(b); expect(SHOT.vehicle).toBe(-1); expect(SHOT.t).toBeCloseTo(5, 6);
    expect(level(h * 1.001)).toBe(false);                                                               // over the head
    b.y = 12; expect(m.hitCylinder(b, 0, CYL)).toBe(true); expect([CYL.y, CYL.h]).toEqual([12, h]);    // a rider's feet are off the ground: the cylinder goes up with them
    expect(level(12 + h * 0.999)).toBe(true); expect(SHOT.t).toBeCloseTo(5, 6); expect(level(11.99)).toBe(false);
  });

  it('the dead, the gone and the riders of a later build\'s vehicle are nobody\'s target', () => {
    const { m, ps: [, b] } = arena(2); const veh = m.vehicles[1];
    veh.kind = 0; b.vehicle = 1; expect(m.hitCylinder(b, 0, CYL)).toBe(false);                         // reached through services.damageVehicle only
    delete veh.kind; expect(m.hitCylinder(b, 0, CYL)).toBe(true);                                      // a v1 taxi driver still has a cylinder: v1's own tests skip the seated
    b.vehicle = -1; b.alive = false; expect(m.hitCylinder(b, 0, CYL)).toBe(false);
    b.alive = true; b.gone = true; expect(m.hitCylinder(b, 0, CYL)).toBe(false);
  });

  it('every tick records where the cylinder stood and the shape its stance gave it; fourteen samples are kept', () => {
    const { m, ps: [a] } = arena(2); const r = playerRadius(a.h), M = CONFIG.move;
    m.tick(); expect(a.hist).toEqual([{ t: m.time, x: a.x, y: 0, z: a.z, hh: a.h, hr: r }]);
    a.mode = MODE.roll; a.y = 3; m.tick(); expect(a.hist[1]).toEqual({ t: m.time, x: a.x, y: 3, z: a.z, hh: a.h * M.roll.hitboxFrac, hr: r });
    a.mode = MODE.down; m.tick(); expect([a.hist[2].hh, a.hist[2].hr]).toEqual([a.h * M.down.hitboxFrac, r * M.down.radiusMult]);
    run(m, 1); expect(a.hist.length).toBe(14); expect(a.hist[13].t).toBe(m.time);
  });

  it('a rewound test sees the place AND the stance of that moment, and now is now', () => {
    const { m, ps: [a, b] } = flat(); const x0 = b.x, roll = b.h * CONFIG.move.roll.hitboxFrac;
    expect(m.hitCylinder(b, 0.2, CYL)).toBe(true); expect([CYL.x, CYL.h]).toEqual([x0, b.h]);          // nothing recorded yet: the player as it stands
    b.mode = MODE.roll; run(m, 0.5); b.mode = MODE.normal; b.x = x0 + 5; m.tick(); m.tick();           // rolled on the spot, then stood up 5 m away two ticks ago
    m.hitCylinder(b, 0, CYL); expect([CYL.x, CYL.h]).toEqual([x0 + 5, b.h]);
    m.hitCylinder(b, 0.02, CYL); expect([CYL.x, CYL.h]).toEqual([x0 + 5, b.h]);
    m.hitCylinder(b, 0.09, CYL); expect([CYL.x, CYL.y, CYL.z, CYL.h, CYL.r]).toEqual([x0, 0, b.z, roll, playerRadius(b.h)]);
    const across = (x: number, y: number, rewind: number) => m.hitscan(a, x, y, b.z - 3, 0, 0, 1, 6, rewind, SHOT);
    expect(across(x0, b.h * 0.8, 0.09)).toBe(false);                                                    // where the head would be: it was rolling then
    expect(across(x0, roll * 0.8, 0.09)).toBe(true); expect(SHOT.player).toBe(b);
    expect(across(x0, roll * 0.8, 0)).toBe(false); expect(across(x0 + 5, b.h * 0.8, 0)).toBe(true);    // un-rewound, the same ray finds nobody there
  });

  it('the rewind is capped at net.rewindMaxMs, and never reaches past the oldest sample', () => {
    const { m, ps: [, b] } = arena(2); const x0 = b.x; const cap = CONFIG.net.rewindMaxMs / 1000;
    m.tick(); b.x = x0 + 1; m.tick();
    m.hitCylinder(b, cap, CYL); expect(CYL.x).toBe(x0);                                                 // two samples: the oldest is all there is
    for (let i = 2; i <= 20; i++) { b.x = x0 + i; m.tick(); }                                           // a metre per tick: every sample is somewhere else
    m.hitCylinder(b, cap, CYL); const atCap = CYL.x; const ago = x0 + 20 - atCap;
    expect(Math.abs(ago - cap * CONFIG.tickRate)).toBeLessThanOrEqual(1); expect(atCap).toBeGreaterThan(b.hist[0].x);
    m.hitCylinder(b, 5, CYL); expect(CYL.x).toBe(atCap);
  });

  it('a size change carries the recorded stances along: a rewind goes back to where a target was, never to how big it was', () => {
    const { m, ps: [a, b] } = arena(2); const frac = CONFIG.move.roll.hitboxFrac;
    b.mode = MODE.roll; run(m, 0.2);
    m.damageExact(a, b, a.hp, CAUSE.env); expect(b.h).toBe(heightForKills(1));                         // b doubles
    m.hitCylinder(b, 0.1, CYL); expect([CYL.h, CYL.r]).toEqual([heightForKills(1) * frac, playerRadius(heightForKills(1))]);
    m.services.setHeightMult(b, 3);
    m.hitCylinder(b, 0.1, CYL); expect(CYL.h).toBeCloseTo(heightForKills(1) * 3 * frac, 12); expect(CYL.r).toBeCloseTo(playerRadius(heightForKills(1) * 3), 12);
  });

  it('a blast and a rocket test that same cylinder: a body lifted off the road is out of what happens on it', () => {
    const grenade = (y: number) => {
      const { m, ps: [a, b], events } = arena(2); a.maxHp = a.hp = b.maxHp = b.hp = 1e5; if (y) b.y = y;
      a.grenades = 1; a.weapon = 'grenade'; m.fire(a.id, [0.3, -0.95, 0]); run(m, WEAPONS.grenade.fuse! + 0.2);
      return [events.filter((e) => e.k === 'boom').length, dmgTo(events, b)];
    };
    expect(grenade(0)).toEqual([1, 1]); expect(grenade(30)).toEqual([1, 0]);
    const rocket = (y: number) => {
      const { m, ps: [a, b], events } = flat(); b.maxHp = b.hp = 1e5; setSize(b, heightForKills(4)); b.x = a.x + 9;
      a.owned.add('rocket'); a.ammo.rocket = { mag: 1, reserve: 0 }; a.weapon = 'rocket'; m.fire(a.id, aim(a, b)); if (y) b.y = y; run(m, 0.35);
      return [events.filter((e) => e.k === 'boom').length, dmgTo(events, b)];
    };
    expect(rocket(0)).toEqual([1, 1]); expect(rocket(30)).toEqual([0, 0]);                              // it flew on underneath
  });

  it('a collapsing building crushes the cylinders standing in it, and only those', () => {
    const { m, w, ps: [a, b, c, d], events } = arena(4);
    const bld = w.buildings.find((x) => x.h > 6 && x.h < 9 && x.area > 150 && Math.hypot(x.cx, x.cz) < 500)!; const e = w.edge(bld, 0);
    const mid = { x: e.ax + e.tx * e.len / 2, z: e.az + e.tz * e.len / 2 };
    for (const p of [b, d]) { p.x = mid.x - e.nx * 2; p.z = mid.z - e.nz * 2; p.maxHp = p.hp = 1e6; }  // b and d two metres inside the wall, c stays out in the street
    expect(w.pointInBuilding(bld, b.x, b.z)).toBe(true); m.vehicles[3].kind = 0; d.vehicle = 3;        // d rides a later build's vehicle: not a cylinder of its own
    a.x = mid.x + e.nx * 6; a.z = mid.z + e.nz * 6; setSize(a, heightForKills(6));
    for (let i = 0; i < 90 && !m.destroyedSet.has(bld.id); i++) { m.queueInput(a.id, { ...emptyInput(i + 1), my: 1, yaw: Math.atan2(e.nx, e.nz), rampage: true }); m.tick(); }
    expect(m.destroyedSet.has(bld.id)).toBe(true);
    expect([dmgTo(events, b), dmgTo(events, c), dmgTo(events, d)]).toEqual([1, 0, 0]);
  });
});

describe('MeSnap.mv', () => {
  const FIELDS = ['x', 'z', 'vx', 'vz', 'mode', 'mt', 'dirQ', 'stam', 'stamT', 'rollBuf', 'rollCd', 'sprintT', 'spd', 'mods', 'ph'] as const;

  it('round-trips through JSON and unpackMove to the exact server state, where the public entry is only rounded', () => {
    const slow = recorder('effects', [], { preTick: (h) => { const p = h.players.get(0)!; p.spd *= 0.5; p.mods |= MM.rooted; } });
    const { m, ps: [a, b] } = arena(2, { systems: [slow] });
    for (let i = 1; i <= 7; i++) { m.queueInput(a.id, { ...emptyInput(i), my: 1, mx: 0.3, yaw: 0.4321 }); m.tick(); } // somewhere no rounding survives
    Object.assign(a, { vx: 1 / 3, vz: -Math.SQRT2, mode: MODE.dive, mt: 9, dirQ: -2217, stam: 0.123456789, stamT: 4, rollBuf: 2, rollCd: 11, sprintT: 255, ph: 63 }); a.mods |= MM.noSprint;
    const wire = JSON.parse(JSON.stringify(m.snapshotFor(a.id))) as Snapshot; const mv = wire.me!.mv!;
    expect(mv.length).toBe(MOVE_N);
    const got = makeMoveState(0); expect(unpackMove(got, mv)).toBe(true);
    for (const k of FIELDS) expect([k, got[k]]).toEqual([k, a[k]]);
    expect([got.spd, got.mods]).toEqual([0.5, MM.rooted | MM.noSprint]);                                // what the systems composed this tick travels too
    const pub = wire.p.find((s) => s.i === a.id)!; expect(pub.x).not.toBe(a.x); expect(pub.x).toBeCloseTo(a.x, 3);
    const other = JSON.stringify(m.snapshotFor(b.id));
    expect(m.snapshotFor(b.id).me!.mv).toEqual(packMove(b)); expect(other).not.toContain(String(a.x)); expect(other).not.toContain(String(a.z)); // each its own, nobody else's
  });

  it('goes to the living and the dead alike, never to a stranger or about someone who left; the public snapshot has none', () => {
    const { m, ps: [a, b] } = arena(2);
    expect('me' in m.snapshot()).toBe(false);
    m.damageExact(a, null, a.hp, CAUSE.env); expect(a.alive).toBe(false); expect(m.snapshotFor(a.id).me!.mv).toEqual(packMove(a));
    m.removePlayer(b.id); expect(m.snapshotFor(b.id).me).toEqual({}); expect(m.snapshotFor(99).me).toEqual({});
  });

  it('Room sends it: the snapshot on each socket carries that member\'s own state', () => {
    const room = new LobbyManager(world(), true, { seed: 7 }).create(); const socks = [sock(), sock()];
    const members = socks.map((s, i) => room.add(s.ws, 'P' + i) as Exclude<ReturnType<typeof room.add>, string>);
    room.handle(members[0], { t: 'start' }); const m = room.match!; m.tick(); room.sendSnapshots(); room.stop();
    socks.forEach((s, i) => { const snap = s.out.filter((x) => x.t === 'snap').at(-1) as Snapshot; expect(snap.me!.mv).toEqual(packMove(m.players.get(members[i].id)!)); });
  });
});
