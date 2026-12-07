/**
 * Regression tests for the Phase 0 audit's "Simulation and server" defects (docs/audit/08-defects.md) and the two
 * client-section rows whose cause was on the server. Each block reproduces the audit's case against the real Match /
 * Room / World and fails on the code the audit ran.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CONFIG, DT, WEAPONS, WEAPON_ORDER, World, emptyInput, stepPlayer, type MoveState, heightForKills, maxHealthForKills, playerRadius, playerSpeed, type GameEvent, type WeaponId } from '@dr/shared';
import { Match, type Player } from '../src/gameplay/match';
import { LobbyManager, AWAY_MS } from '../src/rooms/room';
import { arena, world, roster, sock, setSize, aim } from './helpers';

// The audit's cases are v1 cases: every switch off unless a test turns one on (the switches are on in the shipped tree)
const features = { ...CONFIG.features };
beforeEach(() => { for (const k of Object.keys(CONFIG.features) as (keyof typeof CONFIG.features)[]) CONFIG.features[k] = false; });
afterEach(() => { Object.assign(CONFIG.features, features); });

/** Gives `p` exactly `k` kills worth of size and health (the kill ladder), the way a real streak would. */
const setKills = (p: Player, k: number) => { p.kills = k; setSize(p, heightForKills(k)); p.maxHp = maxHealthForKills(k); p.hp = p.maxHp; };
const kills = (ev: GameEvent[]) => ev.filter((e): e is Extract<GameEvent, { k: 'kill' }> => e.k === 'kill');
const arm = (p: Player, w: WeaponId, mag = 1) => { p.owned.add(w); p.ammo[w] = { mag, reserve: 0 }; p.weapon = w; p.reloadUntil = 0; p.nextFireAt = 0; };
const solidAt = (w: World, x: number, z: number, h: number) => { const b = w.buildingAt(x, z); return !!b && !w.isEnterable(b, h); };

/** Long straight walls of solid buildings with open ground in front (the audit's probe_rocket selection), first `n`. */
function solidWalls(n: number) {
  const w = world(); const out: { mx: number; mz: number; nx: number; nz: number; tx: number; tz: number; b: number }[] = [];
  for (const b of w.buildings) {
    if (b.doorEdges || b.h < 6 || Math.hypot(b.cx, b.cz) > 900) continue;
    for (let e = 0; e < b.n && out.length < n; e++) {
      const ed = w.edge(b, e); if (ed.len < 10) continue;
      const mx = ed.ax + ed.tx * ed.len / 2, mz = ed.az + ed.tz * ed.len / 2; let ok = true;
      for (let d = 0.5; d <= 14 && ok; d += 0.5) for (const s of [-3, 0, 3]) { const q = { x: mx + ed.nx * d + ed.tx * s, z: mz + ed.nz * d + ed.tz * s }; if (w.buildingAt(q.x, q.z) || w.collideCircle(q, 0.3, 1.2, {})) ok = false; }
      if (ok) out.push({ mx, mz, nx: ed.nx, nz: ed.nz, tx: ed.tx, tz: ed.tz, b: b.id });
    }
    if (out.length >= n) break;
  }
  return out;
}

describe('fire rate: a shot sent on time is never refused, and nobody fires faster than the weapon', () => {
  // Room handles `fire` between ticks while Match.time moves in whole ticks: emulate that, 20 ms of latency, a client gate exactly at the interval
  const hold = (wid: WeaponId, fps: number, gateMs: number) => {
    const { m, ps, events } = arena(2); const [A, B] = ps; B.x += 1400; arm(A, wid, 9999);
    let sent = 0, last = -1e9, nextTick = 1000 / 30;
    for (let now = 0; now < 10000; now += 1000 / fps) {
      while (nextTick <= now + 20) { A.ammo[wid].mag = 9999; A.reloadUntil = 0; m.tick(); nextTick += 1000 / 30; }
      if (now - last >= gateMs) { last = now; sent++; m.fire(A.id, [1, 0, 0]); }
    }
    return { sent, accepted: events.filter((e) => e.k === 'shot').length };
  };
  for (const [wid, fps] of [['pistol', 60], ['pistol', 144], ['smg', 144], ['rifle', 60]] as [WeaponId, number][]) {
    it(`${wid} at ${fps} fps: every click the client allows lands`, () => {
      const r = hold(wid, fps, WEAPONS[wid].fireInterval * 1000); expect(r.accepted).toBe(r.sent);
    });
  }
  it('a client that ignores the gate still gets no more than the configured rate', () => {
    for (const wid of ['pistol', 'smg', 'rifle', 'sniper'] as WeaponId[]) {
      const r = hold(wid, 1000, 0); // a fire message every millisecond
      expect(r.accepted).toBeLessThanOrEqual(Math.floor((10 + DT + 0.012) / WEAPONS[wid].fireInterval) + 1); // one early allowance, never more
      expect(r.accepted).toBeGreaterThanOrEqual(Math.floor(10 / WEAPONS[wid].fireInterval) - 1);
    }
  });
});

describe('rockets and walls', () => {
  it('a rocket that bursts on a wall hurts a player standing in the open beside the impact (40 walls)', () => {
    let missed = 0;
    for (const W of solidWalls(40)) {
      const { m, ps } = arena(2); const [A, B] = ps; setKills(A, 3); setKills(B, 3); arm(A, 'rocket'); const r = playerRadius(B.h);
      A.x = W.mx + W.nx * 10; A.z = W.mz + W.nz * 10; B.x = W.mx + W.nx * (r + 0.3) + W.tx * 2; B.z = W.mz + W.nz * (r + 0.3) + W.tz * 2;
      const hp0 = B.hp; m.fire(A.id, [-W.nx, 0, -W.nz]); for (let i = 0; i < 60; i++) m.tick();
      if (!(B.hp < hp0)) missed++;
    }
    expect(missed).toBe(0);
  });
  it('a rocket fired while touching a wall bursts on this side of it, not behind the building', () => {
    const w = world(); let checked = 0;
    for (const W of solidWalls(40)) {
      const { m, ps, events } = arena(2); const [A, B] = ps; setKills(A, 4); setKills(B, 4); arm(A, 'rocket'); const r = playerRadius(A.h);
      A.x = W.mx + W.nx * (r + 0.001); A.z = W.mz + W.nz * (r + 0.001);
      let thick = 0; for (let d = 0.2; d < 60; d += 0.2) if (!w.pointInBuilding(w.buildings[W.b], W.mx - W.nx * d, W.mz - W.nz * d)) { thick = d; break; }
      if (!thick) continue; checked++;
      B.x = W.mx - W.nx * (thick + 2); B.z = W.mz - W.nz * (thick + 2); const hp0 = B.hp;
      m.fire(A.id, [-W.nx, 0, -W.nz]); for (let i = 0; i < 90; i++) m.tick();
      const boom = events.find((e): e is Extract<GameEvent, { k: 'boom' }> => e.k === 'boom')!;
      expect((boom.x - W.mx) * W.nx + (boom.z - W.mz) * W.nz).toBeGreaterThan(-0.05); // on the shooter's side of the wall line
      expect(B.hp).toBe(hp0);
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe('late grenades and rockets: the life that launched them', () => {
  it('a rocket landing after its 78 m owner died and came back at six inches hits with the 78 m size and credits nobody\'s new life', () => {
    const w = world(); const { m, ps, events } = arena(3, { winHeight: 1e9 }); const [A, B, C] = ps;
    // a clear lane long enough for a five-second flight
    let lane: [number, number] | null = null;
    for (const s of w.map.spawns) { const x0 = s[0], z0 = s[1]; if (w.lineOfSight(x0, 48, z0, x0 + 1150, 39, z0)) { lane = [x0, z0]; break; } }
    for (let x = -1000; x < 0 && !lane; x += 50) for (let z = -800; z < 800 && !lane; z += 50) if (w.lineOfSight(x, 48, z, x + 1150, 39, z) && !w.buildingAt(x, z) && !w.buildingAt(x + 1150, z)) lane = [x, z];
    expect(lane).not.toBeNull();
    setKills(A, 9); setKills(B, 9); arm(A, 'rocket'); A.x = lane![0]; A.z = lane![1]; B.x = lane![0] + 1150; B.z = lane![1]; C.x = A.x; C.z = A.z + 300;
    B.protectedUntil = 0; const hp0 = B.hp;
    m.fire(A.id, aim(A, B)); m.tick(); m.tick(); m.tick();
    A.protectedUntil = 0; m.damage(A, C, 1e12, 0, 1); expect(A.alive).toBe(false);
    for (let i = 0; i < 300 && B.alive; i++) { m.tick(); if (A.alive) A.protectedUntil = 0; }
    expect(A.alive).toBe(true); expect(A.h).toBe(heightForKills(0));   // respawned before the rocket landed
    const k = kills(events).find((e) => e.v === B.id)!;
    expect(hp0 - B.hp).toBeLessThanOrEqual(WEAPONS.rocket.damage * Math.pow(heightForKills(9) / CONFIG.growth.startHeight, CONFIG.growth.attackerDamageExponent) + 1e-6); // no underdog bonus from the tiny new body
    expect(k.by).toBe(A.id); expect(k.late).toBe(1); expect(k.w).toBe(WEAPON_ORDER.indexOf('rocket'));
    expect([A.kills, A.h, A.lifetimeKills]).toEqual([0, heightForKills(0), 1]); // on the scoreboard, but the new life did not grow
  });
  it('a grenade whose thrower is already dead still credits the thrower (never "eliminated themselves")', () => {
    const { m, ps, events } = arena(3); const [A, B, C] = ps; B.x = A.x + 1; C.x = A.x + 300; A.grenades = 1; A.weapon = 'grenade';
    m.fire(A.id, [0, -1, 0]); for (let i = 0; i < 6; i++) m.tick(); A.x -= 200; m.damage(A, C, 1e9, 0, 1); expect(A.alive).toBe(false);
    for (let i = 0; i < 90 && B.alive; i++) m.tick();
    const k = kills(events).find((e) => e.v === B.id)!;
    expect(k.by).toBe(A.id); expect(k.late).toBe(1); expect(A.lifetimeKills).toBe(1); expect(A.kills).toBe(0);
  });
  it('a grenade that kills while its thrower lives is an ordinary kill: growth, no `late`', () => {
    const { m, ps, events } = arena(2); const [A, B] = ps; B.x = A.x + 1; A.grenades = 1; A.weapon = 'grenade';
    m.fire(A.id, [0, -1, 0]); for (let i = 0; i < 6; i++) m.tick(); A.x -= 200; // out of its own blast
    for (let i = 0; i < 90 && B.alive; i++) m.tick();
    const k = kills(events).find((e) => e.v === B.id)!;
    expect(k.by).toBe(A.id); expect(k.late).toBeUndefined(); expect(A.kills).toBe(1); expect(A.h).toBe(heightForKills(1));
  });
});

describe('a connected player who goes silent (hidden tab)', () => {
  it('its taxi coasts to a stop instead of freezing at speed, and then runs nobody over', () => {
    const { m, ps, events } = arena(2); const [A, B] = ps; const veh = m.vehicles[0];
    veh.x = A.x; veh.z = A.z; veh.yaw = 0; veh.driver = A.id; A.vehicle = 0; B.x += 1000;
    let s = 0; for (let i = 0; i < 45; i++) { m.queueInput(A.id, { ...emptyInput(++s), throttle: 1 }); m.tick(); }
    expect(veh.speed).toBeGreaterThan(8);
    const x1 = veh.x, z1 = veh.z; for (let i = 0; i < 300; i++) m.tick(); // ten seconds without a word, socket still open
    expect(Math.hypot(veh.x - x1, veh.z - z1)).toBeGreaterThan(5);   // it rolled on
    expect(Math.abs(veh.speed)).toBeLessThan(CONFIG.vehicle.ramMinSpeed);
    B.protectedUntil = 0; B.x = veh.x + 0.5; B.z = veh.z + 1; const hp0 = B.hp; events.length = 0; m.tick();
    expect(B.hp).toBe(hp0);
  });
  it('a giant that stops sending stops stomping', () => {
    const { m, ps } = arena(2); const [A, B] = ps; setKills(A, 6); B.x += 50;
    let s = 0; for (let i = 0; i < 30; i++) { m.queueInput(A.id, { ...emptyInput(++s), my: 1 }); m.tick(); }
    for (let i = 0; i < 60; i++) m.tick();
    B.x = A.x + 0.2; B.z = A.z; B.protectedUntil = 0; const hp0 = B.hp; for (let i = 0; i < 10; i++) m.tick();
    expect(A.moving).toBe(0); expect(B.hp).toBe(hp0);
  });
  it('a short gap (under net.holdTicks) changes nothing: the next command carries on', () => {
    const { m, ps } = arena(2); const [A] = ps; let s = 0;
    for (let i = 0; i < 10; i++) { m.queueInput(A.id, { ...emptyInput(++s), my: 1 }); m.tick(); }
    const x = A.x, z = A.z; for (let i = 0; i < CONFIG.net.holdTicks; i++) m.tick();
    expect([A.x, A.z]).toEqual([x, z]); expect(A.lastSeq).toBe(s);
  });
});

describe('taxi doors and walls', () => {
  /** Enterable buildings' plain walls with a legal taxi pose 1 m outside (the audit's probe_misc section 1), first `n`. */
  const cases = (n: number) => {
    const w = world(); const out: { b: number; mx: number; mz: number; nx: number; nz: number; tx: number; tz: number }[] = [];
    for (const b of w.buildings) {
      if (!b.doorEdges || Math.hypot(b.cx, b.cz) > 800) continue;
      for (let e = 0; e < b.n && out.length < n; e++) {
        if (b.doorEdges.includes(e)) continue; const ed = w.edge(b, e); if (ed.len < 7) continue;
        const mx = ed.ax + ed.tx * ed.len / 2, mz = ed.az + ed.tz * ed.len / 2; const tx = mx + ed.nx, tz = mz + ed.nz;
        if ([-1.45, 0, 1.45].some((o) => w.collideCircle({ x: tx + ed.tx * o, z: tz + ed.tz * o }, 0.95, 1.5, { vehicle: true }))) continue;
        out.push({ b: b.id, mx, mz, nx: ed.nx, nz: ed.nz, tx: ed.tx, tz: ed.tz });
      }
      if (out.length >= n) break;
    }
    return out;
  };
  it('nobody gets into a taxi through a wall, and getting out never lands inside the building', () => {
    const w = world(); let n = 0;
    for (const c of cases(40)) {
      const { m, ps } = arena(2); const [A] = ps; setKills(A, 3); const r = playerRadius(A.h);
      const inn = { x: c.mx - c.nx * (r + 0.11), z: c.mz - c.nz * (r + 0.11) }; if (!w.pointInBuilding(w.buildings[c.b], inn.x, inn.z) || w.collideCircle({ ...inn }, r, A.h, {})) continue; n++;
      const veh = m.vehicles[0]; veh.x = c.mx + c.nx; veh.z = c.mz + c.nz; veh.speed = 0; veh.yaw = Math.atan2(-c.nz, c.nx); // driver's side faces the wall
      A.x = inn.x; A.z = inn.z; m.action(A.id, 'enter'); expect(A.vehicle).toBe(-1);
      A.vehicle = 0; veh.driver = A.id; m.action(A.id, 'exit');
      expect(A.vehicle).toBe(-1); expect(w.pointInBuilding(w.buildings[c.b], A.x, A.z)).toBe(false);
    }
    expect(n).toBeGreaterThan(20);
  });
  it('in the open, entering and leaving work as before (driver\'s side)', () => {
    const { m, ps } = arena(2); const [A] = ps; const veh = m.vehicles[0]; veh.x = A.x + 2; veh.z = A.z; veh.yaw = 0;
    m.action(A.id, 'enter'); expect(A.vehicle).toBe(0);
    m.action(A.id, 'exit'); expect(A.vehicle).toBe(-1); expect(A.x).toBeCloseTo(veh.x - (1.25 + playerRadius(A.h)), 9); expect(A.z).toBeCloseTo(veh.z, 9);
  });
});

describe('growing out of a place you no longer fit', () => {
  it('a kill that makes an indoor player too tall for the interior puts them outdoors, nearby, in one go', () => {
    const w = world();
    for (const bid of [256, 1059, 3696]) {
      const spot = w.getInterior(w.buildings[bid]).spots[0];
      const { m, ps } = arena(2); const [A, B] = ps; setKills(A, 3); A.x = spot[0]; A.z = spot[1]; B.x = spot[0] + 0.5; B.z = spot[1];
      let s = 0; m.queueInput(A.id, emptyInput(++s)); m.tick();
      for (let i = 0; i < 50 && B.alive; i++) { A.nextFireAt = 0; A.ammo.pistol.mag = 8; A.reloadUntil = 0; m.fire(A.id, aim(A, B)); }
      expect(A.h).toBe(heightForKills(4));
      expect(solidAt(w, A.x, A.z, A.h)).toBe(false); expect(Math.hypot(A.x - spot[0], A.z - spot[1])).toBeLessThan(40);
      const x = A.x, z = A.z; m.queueInput(A.id, emptyInput(++s)); m.tick();
      expect(Math.hypot(A.x - x, A.z - z)).toBeLessThan(playerSpeed(A.h) * DT + 1e-9); // and no push-out on the next tick
    }
  });
});

describe('giants without rampage', () => {
  it('are blocked or slide, never thrown further than a run step in a tick (78 m and 156 m on downtown streets)', () => {
    const w = world(); const { m, ps } = arena(2, { winHeight: 1e9 }); const [A, B] = ps; B.x = 1500; B.z = 0;
    const roads = w.map.roads.filter((r) => !['footway', 'path', 'steps', 'cycleway', 'service', 'pedestrian'].includes(r.c));
    let worst = 0, n = 0;
    for (const k of [9, 10]) for (const r of roads) {
      if (n >= 30 * (k - 8)) break; const i = 0; if (r.p.length < 4) continue;
      const x = (r.p[i] + r.p[i + 2]) / 2, z = (r.p[i + 1] + r.p[i + 3]) / 2; if (Math.hypot(x, z) > 450 || w.buildingAt(x, z)) continue; n++;
      setKills(A, k); A.x = x; A.z = z; A.rampage = false; const yaw = Math.atan2(-(r.p[i + 2] - r.p[i]), -(r.p[i + 3] - r.p[i + 1]));
      const step = playerSpeed(A.h) * DT; let s = A.lastSeq;
      for (let t = 0; t < 90; t++) { const px = A.x, pz = A.z; m.queueInput(A.id, { ...emptyInput(++s), my: 1, yaw }); m.tick(); if (t > 0) worst = Math.max(worst, Math.hypot(A.x - px, A.z - pz) / step); }
    }
    expect(n).toBeGreaterThan(40);
    expect(worst).toBeLessThanOrEqual(1 + 1e-9);
  });
  it('with move2 on (stepPlayer2) the bound is the contract one: no tick moves a giant further than its run step plus one radius (78 m and 156 m)', () => {
    CONFIG.features.move2 = true;
    const w = world(); const { m, ps } = arena(2, { winHeight: 1e9 }); const [A, B] = ps; B.x = 1500; B.z = 0;
    const roads = w.map.roads.filter((r) => !['footway', 'path', 'steps', 'cycleway', 'service', 'pedestrian'].includes(r.c));
    let worst = 0, n = 0;
    for (const k of [9, 10]) for (const r of roads) {
      if (n >= 30 * (k - 8)) break; if (r.p.length < 4) continue;
      const x = (r.p[0] + r.p[2]) / 2, z = (r.p[1] + r.p[3]) / 2; if (Math.hypot(x, z) > 450 || w.buildingAt(x, z)) continue; n++;
      setKills(A, k); A.x = x; A.z = z; A.vx = 0; A.vz = 0; A.rampage = false; const yaw = Math.atan2(-(r.p[2] - r.p[0]), -(r.p[3] - r.p[1]));
      const most = playerSpeed(A.h) * DT + playerRadius(A.h); let s = A.lastSeq;
      for (let t = 0; t < 90; t++) { const px = A.x, pz = A.z; m.queueInput(A.id, { ...emptyInput(++s), my: 1, yaw }); m.tick(); worst = Math.max(worst, Math.hypot(A.x - px, A.z - pz) / most); }
    }
    expect(n).toBeGreaterThan(40);
    expect(worst).toBeLessThanOrEqual(1 + 1e-9); // one measured tick: 44.8 m of the 46.2 m allowed at 156 m. A giant wider than the street still pops up to about one radius in a tick (gate note)
  });
  it('the limit never traps a body whose centre is already inside a solid building: it still walks out (review: cover slide into building 1720)', () => {
    // where cover sliding (v1, Build 2 replaces it) leaves a 4.88 m player: centre inside a solid footprint, between abutting buildings
    const w = world(); const h = heightForKills(5), none = new Set<number>();
    for (const [x, z] of [[-265.93601661657453, 162.22445019445394], [-214.03675834657906, 197.8340845385666]]) {
      expect(solidAt(w, x, z, h)).toBe(true);
      let out = false;
      for (let d = 0; d < 8 && !out; d++) {
        const p: MoveState = { x, z, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 };
        for (let t = 0; t < 90; t++) stepPlayer(p, { ...emptyInput(t + 1), yaw: d * 0.785, my: 1 }, DT, w, none);
        if (!solidAt(w, p.x, p.z, h)) out = true;
      }
      expect(out).toBe(true);
    }
  });
});

describe('lobby after a match', () => {
  const two = () => {
    const room = new LobbyManager(world(), true).create(); const [a, b] = [sock(), sock()];
    const host = room.add(a.ws, 'Host') as Exclude<ReturnType<typeof room.add>, string>; const guest = room.add(b.ws, 'Guest') as typeof host;
    room.handle(host, { t: 'start' }); expect(room.phase).toBe('match'); return { room, host, guest };
  };
  it('returning to the lobby frees the seat of a member who dropped and never came back', () => {
    const { room, host, guest } = two();
    room.disconnect(guest); expect(room.members.length).toBe(2);           // the seat is held for the reconnect grace
    room.handle(host, { t: 'lobby' }); room.sweep(guest.leftAt + AWAY_MS + 1);
    expect(room.members.map((x) => x.name)).toEqual(['Host']);
    for (let i = 0; i < 3; i++) expect(typeof room.add(sock().ws, 'New' + i)).not.toBe('string'); // all three empty seats are free
    room.stop();
  });
  it('a member reloading the page while the host returns to the lobby gets back in (review: they were told the match is gone)', () => {
    const { room, host, guest } = two();
    room.disconnect(guest); room.handle(host, { t: 'lobby' }); room.sweep(guest.leftAt + 2000);
    expect(room.rejoin(sock().ws, guest.token)).toBe(guest);
    expect(room.members.map((x) => [x.name, x.connected])).toEqual([['Host', true], ['Guest', true]]);
    room.sweep(Date.now() + AWAY_MS * 10); expect(room.members.length).toBe(2); // back, so never swept
    room.stop();
  });
  it('the host reloading the page at the victory screen is still the host (review: the role moved on every drop)', () => {
    const { room, host } = two(); room.phase = 'ended';
    room.disconnect(host); room.sweep(host.leftAt + 2000);
    expect(room.host).toBe(host.id);
    room.rejoin(sock().ws, host.token); room.sweep(Date.now() + AWAY_MS * 10);
    expect(room.host).toBe(host.id);
    room.stop();
  });
  it('when the host stays away, a player still there becomes host and can end the match', () => {
    const { room, host, guest } = two();
    room.disconnect(host); room.handle(guest, { t: 'lobby' }); expect(room.phase).toBe('match'); // not yet: it may be a reload
    room.sweep(host.leftAt + AWAY_MS + 1);
    expect(room.host).toBe(guest.id);
    room.handle(guest, { t: 'lobby' }); expect(room.phase).toBe('lobby');
    room.stop();
  });
});

describe('debug hooks stay inside the game', () => {
  it('dbg grow stops at the winning height', () => {
    const m = new Match(world(), roster(2), { seed: 7 }); const p = [...m.players.values()][0];
    m.action(p.id, 'exit'); m.debug(p.id, 'grow', 20, 0);
    expect(p.h).toBeLessThan(m.winH * 2); expect(heightForKills(p.kills)).toBeGreaterThanOrEqual(m.winH);
  });
});
