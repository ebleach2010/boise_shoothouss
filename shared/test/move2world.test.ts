import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONFIG, World, type MapData, type InputCmd, type MoveState, type MoveState2, MODE, MM, DT, MOVE_N, makeMoveState, emptyInput, newMoveOut,
  stepPlayer, stepPlayer2, applyKnock, packMove, unpackMove, inertiaScale, playerSpeed, playerRadius, sprintSpeed, kneeHeight, stepHeight, mulberry32, buildProvingGround,
} from '@dr/shared';

/**
 * Movement v2 on the real maps (the rules themselves are in move2.test.ts): nothing ends inside a solid, the state
 * stays sane under random inputs and knocks, the step is bit-for-bit repeatable and replays from packMove, and how it
 * differs from v1 when no v2 feature is used.
 */
const HEIGHTS = [0.1524, 2.4, 39, 392];
const M = CONFIG.move, NONE = new Set<number>();
const boise = new World(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const proving = new World(buildProvingGround());
const MAPS: [string, World][] = [['the proving ground', proving], ['Boise', boise]];
const open = new World({ meta: { name: 'open', radius: 1e5, source: '', license: '', seed: 1, tallest: { i: 0, h: 0, n: '' }, center: { lon: 0, lat: 0, label: '' } }, buildings: [], roads: [], areas: [], waterways: [], cars: [], trees: [], spawns: [[0, 0, 0]] });
const out = newMoveOut();

/** The building whose footprint holds the point and which is solid for a character h tall, or -1. Every building is asked, not the grid: independent of the code under test. */
function solidAt(w: World, x: number, z: number, h: number): number {
  for (const b of w.buildings) if (!w.isEnterable(b, h) && w.pointInBuilding(b, x, z)) return b.id;
  return -1;
}
/** Inside the box of a parked car that is solid for this height, or -1. */
function carAt(w: World, x: number, z: number, h: number): number {
  if (h < 0.19 || h > 5) return -1;
  for (let i = 0; i < w.cars.length; i++) { const c = w.cars[i], dx = x - c.x, dz = z - c.z; if (Math.abs(dx * c.ux + dz * c.uz) < c.hu && Math.abs(-dx * c.uz + dz * c.ux) < c.hv) return i; }
  return -1;
}
/** Somewhere to stand: a spawn point; on the proving ground the crash lane, between the parked cars and the wall (a six-inch body right at the wall: it is slow), and for a 392 m body the arena, its only room. */
function startOn(w: World, h: number, k = 0): [number, number] {
  if (w === proving) return h > 100 ? [0, -270] : h < 1 ? [40, -118] : [40, -95];
  for (let i = 0; i < w.map.spawns.length; i++) { const s = w.map.spawns[(k + i) % w.map.spawns.length]; if (solidAt(w, s[0], s[1], h) < 0) return [s[0], s[1]]; }
  throw new Error('no free spawn');
}
const at = (w: World, h: number, k = 0): MoveState2 => { const p = makeMoveState(h); [p.x, p.z] = startOn(w, h, k); return p; };
/**
 * A restless player from a seed: every 40 ticks a new heading (two times in three straight at the middle of a
 * building, so it really runs INTO things), mostly forward and sprinting, a dive as
 * soon as it has run long enough for one and a stray roll press now and then. `wild` adds rampage, sneaking and cover.
 */
function driver(w: World, seed: number, wild: boolean) {
  const rnd = mulberry32(seed), inp = emptyInput();
  return (t: number, p: MoveState2): InputCmd => {
    if (t % 40 === 0) {
      inp.yaw = (rnd() * 2 - 1) * Math.PI;
      if (rnd() < 0.66) { // at a building: one picked at random if it is near enough to reach, else the nearest wall
        let b = w.buildings[Math.floor(rnd() * w.buildings.length)];
        if (Math.hypot(b.cx - p.x, b.cz - p.z) > 20 * playerSpeed(p.h)) { const n = w.nearestWall(p.x, p.z, 60 + 2 * p.h, 0); if (n) b = w.buildings[n.b]; }
        inp.yaw = Math.atan2(-(b.cx - p.x), -(b.cz - p.z));
      }
      inp.mx = rnd() < 0.3 ? rnd() * 2 - 1 : 0; inp.my = rnd() < 0.9 ? 1 : rnd() * 2 - 1; inp.sprint = rnd() < 0.85;
      inp.sneak = wild && rnd() < 0.06; inp.cover = wild && rnd() < 0.15; inp.rampage = wild && rnd() < 0.3;
    }
    inp.roll = rnd() < (p.sprintT >= M.dive.minSprintTicks ? 0.2 : 0.01); inp.seq = t;
    return inp;
  };
}
const bytes = (a: number[]) => Buffer.from(new Float64Array(a).buffer).toString('hex');

describe('no tunnelling: a body that starts outside every solid stays outside', () => {
  for (const [name, w] of MAPS) for (const h of HEIGHTS) {
    it(`10,000 steps of sprinting, rolling and diving into things on ${name} [h = ${h}]`, () => {
      const p = at(w, h), drive = driver(w, 1000 + Math.round(h * 10), false), r = playerRadius(h), seen = new Set<string>();
      let dives = 0, slams = 0, kos = 0, trips = 0, blocked = 0, touched = 0, path = 0, bad = '';
      for (let t = 0; t < 10000 && !bad; t++) {
        if (t % 40 === 0) { p.stam = 1; p.mods &= ~MM.noSprint; } // a second wind every 40 ticks: this body is here to hit things as often as the cooldown allows, not to pace itself
        const x0 = p.x, z0 = p.z; stepPlayer2(p, drive(t, p), DT, w, NONE, undefined, out);
        path += Math.hypot(p.x - x0, p.z - z0);
        if (out.started === MODE.dive) dives++; if (out.started === MODE.ko) kos++; if (out.slam > 0) slams++; if (out.trip) trips++; if (out.rollBlocked) blocked++;
        if (out.hit.kind !== 'none') { touched++; seen.add(out.hit.kind); }
        const b = solidAt(w, p.x, p.z, h), c = carAt(w, p.x, p.z, h);
        if (b >= 0) bad = `tick ${t}: centre inside building ${b} at ${p.x}, ${p.z}`; else if (c >= 0) bad = `tick ${t}: centre inside car ${c}`;
        else if (Math.hypot(p.x, p.z) > w.radius - r + 1e-6) bad = `tick ${t}: over the world edge`;
        else if (Math.hypot(p.x - x0, p.z - z0) > Math.min(CONFIG.player.maxSpeed, 2.2 * playerSpeed(h)) * DT + r + 1e-9) bad = `tick ${t}: thrown ${Math.hypot(p.x - x0, p.z - z0)} m in one step`; // its speed, and at most one radius of push-out
      }
      expect(bad).toBe('');
      // and it was a real test: it ran, dived and hit things all the time
      expect(dives).toBeGreaterThan(5);   // 39 m on Boise trips over the many buildings between its step and knee height (about 80 times) and dives least expect(touched).toBeGreaterThan(500); if (h < 100) expect(slams + trips + blocked).toBeGreaterThan(10); expect(path).toBeGreaterThan(playerSpeed(h) * 20); expect(seen.has('building')).toBe(true);
      if (h === 392 && w === proving) expect(kos).toBeGreaterThan(0); // it knocked itself out on the Win Tower or the world edge. On Boise nothing is a wall to it (the tallest building is 98 m, under its knee) and it wades between footprints
    });
  }
  it('straight at it: a 392 m body sprints and dives into the Win Tower, a 2.4 m one into the Crash Wall, a 39 m one trips over it', () => {
    const run = (h: number, x: number, z: number, tx: number, tz: number, diveAt: number) => {
      const p = makeMoveState(h); p.x = x; p.z = z; const yaw = Math.atan2(-(tx - x), -(tz - z)); const ev: string[] = []; let slam = 0, n = 0;
      for (let t = 0; t < 400; t++) {
        const d = Math.hypot(tx - p.x, tz - p.z);
        stepPlayer2(p, { ...emptyInput(t), my: p.mode === MODE.normal && n < 2 ? 1 : 0, sprint: true, yaw, roll: p.mode === MODE.normal && n === 0 && d < diveAt }, DT, proving, NONE, undefined, out);
        if (out.started >= 0) { ev.push(Object.keys(MODE)[out.started]); n++; } if (out.trip) ev.push('TRIP'); if (out.slam > slam) slam = out.slam;
        expect(solidAt(proving, p.x, p.z, h)).toBe(-1);
      }
      return { ev: ev.join(' '), slam, p };
    };
    // from the arena towards the middle of the Win Tower's nearest corner region: the dive starts 60 m before the body would touch
    const giant = run(392, 0, -270, -200, -100, playerRadius(392) + 30 * Math.SQRT2 + 60);
    expect(giant.ev).toBe('dive ko getup normal'); expect(giant.slam).toBeGreaterThan(M.dive.koFrac * playerSpeed(392)); expect(giant.slam).toBeLessThanOrEqual(CONFIG.player.maxSpeed);
    const human = run(2.4, 40, -100, 40, -120.5, 0.5 + playerRadius(2.4) + 3);
    expect(human.ev).toBe('dive ko getup normal'); expect(human.slam).toBeCloseTo(M.dive.speedFrac * playerSpeed(2.4), 6); expect(human.p.z).toBeGreaterThan(-120 + playerRadius(2.4) - 1e-9);
    const big = run(39, 40, -30, 40, -120.5, 0);            // the 6 m wall is between its step (4.7 m) and its knee (10.9 m): no dive needed
    expect(stepHeight(39)).toBeLessThan(6); expect(kneeHeight(39)).toBeGreaterThan(6);
    expect(big.ev).toBe('down TRIP getup normal'); expect(big.p.z).toBeGreaterThan(-120 + playerRadius(39) - 1e-9);
    const tiny = run(0.1524, 40, -117.5, 40, -120.5, 0.5 + playerRadius(0.1524) + 0.2);
    expect(tiny.ev).toBe('dive ko getup normal'); expect(tiny.p.z).toBeGreaterThan(-120 + playerRadius(0.1524) - 1e-9);
  });
  for (const h of [0.1524, 1.7]) it(`a body small enough for doors only ever enters or leaves a building through one [h = ${h}]`, () => {
    const on = { e: 0, x: 0, z: 0, s: 0 }; let crossings = 0, inside = 0, bad = '';
    const enterable = (w: World, x: number, z: number) => { const b = w.buildingAt(x, z); return b && w.isEnterable(b, h) ? b : null; };
    for (const [, w] of MAPS) for (let k = 0; k < 6 && !bad; k++) {
      // start at a door, facing in: half the walk happens indoors, among the furniture and the partitions
      const doors = w.buildings.filter((b) => b.doorEdges); const b0 = doors[(k * 37) % doors.length], d0 = w.getInterior(b0).doors[0];
      const p = makeMoveState(h); p.x = d0.x + d0.nx * (playerRadius(h) + 0.3); p.z = d0.z + d0.nz * (playerRadius(h) + 0.3);
      const rnd = mulberry32(50 + k); let yaw = Math.atan2(d0.nx, d0.nz);
      for (let t = 0; t < 2500 && !bad; t++) {
        if (t % 45 === 44) yaw = (rnd() * 2 - 1) * Math.PI;
        const x0 = p.x, z0 = p.z, was = enterable(w, x0, z0);
        stepPlayer2(p, { ...emptyInput(t), my: 1, yaw, sprint: rnd() < 0.8, roll: rnd() < 0.05 }, DT, w, NONE, undefined, out);
        const now = enterable(w, p.x, p.z); if (now) inside++;
        if (solidAt(w, p.x, p.z, h) >= 0) bad = `tick ${t}: inside a solid`;
        if (was === now) continue;
        crossings++; const b = (was ?? now)!; w.closestOnOutline(b, (x0 + p.x) / 2, (z0 + p.z) / 2, on);
        const door = w.getInterior(b).doors.find((d) => d.edge === on.e && on.s > d.t0 && on.s < d.t1);
        if (!door || (was && now)) bad = `tick ${t}: crossed the outline of building ${b.id} at edge ${on.e}, s ${on.s}: not a doorway`;
      }
    }
    expect(bad).toBe(''); expect(crossings).toBeGreaterThan(6); expect(inside).toBeGreaterThan(1000);
  });
});

describe('no tunnelling from an overlapping start: a body that grew in place, or whose rampage ended, beside buildings', () => {
  /** The first solid footprint a point of the chord from (x0, z0) to (x1, z1) falls in, sampled 16 times, or ''. Candidates from World.gather of the chord's box. */
  const near = { b: [] as number[], c: [] as number[], t: [] as number[] };
  const crossed = (w: World, h: number, x0: number, z0: number, x1: number, z1: number) => {
    w.gather(Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), near);
    for (let k = 1; k <= 16; k++) { const t = k / 16, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t; for (const id of near.b) { const b = w.buildings[id]; if (!w.isEnterable(b, h) && w.pointInBuilding(b, x, z)) return `building ${id}`; } }
    return '';
  };
  for (const h of [39, 392]) it(`Boise [h = ${h}]: 1500 starts overlapping a building, centre outside; the centre never crosses a footprint`, () => {
    const rnd = mulberry32(4321 + h), r = playerRadius(h), ps = playerSpeed(h); let starts = 0, bad = '';
    for (let a = 0; a < 1500 && !bad; a++) {
      const b = boise.buildings[Math.floor(rnd() * boise.buildings.length)], e = Math.floor(rnd() * b.n), E = boise.edge(b, e), s = rnd() * E.len, d = r * (0.2 + rnd() * 0.8);
      const p = makeMoveState(h); p.x = E.ax + E.tx * s + E.nx * d; p.z = E.az + E.tz * s + E.nz * d; if (crossed(boise, h, p.x, p.z, p.x, p.z)) continue;
      starts++; const head = Math.atan2(-E.nx, -E.nz) + (rnd() - 0.5) * 2.4, act = Math.floor(rnd() * 3), yaw = Math.atan2(-Math.sin(head), -Math.cos(head));
      p.vx = Math.sin(head) * ps * M.sprintMult; p.vz = Math.cos(head) * ps * M.sprintMult; p.sprintT = act === 0 ? 30 : 0;
      for (let t = 0; t < 25 && !bad; t++) {
        const x0 = p.x, z0 = p.z; stepPlayer2(p, { ...emptyInput(t), yaw, my: 1, sprint: act !== 1, roll: t === 0 && act !== 2 }, DT, boise, NONE, undefined, out);
        const c = crossed(boise, h, x0, z0, p.x, p.z); if (c) bad = `start ${a} tick ${t}: from ${x0}, ${z0} to ${p.x}, ${p.z} through ${c}`;
      }
    }
    expect(bad).toBe(''); expect(starts).toBeGreaterThan(1000);
  });
});

describe('20,000 steps of random inputs, effects and knocks: the state stays sane', () => {
  const int = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
  for (const [name, w] of MAPS) for (const h of HEIGHTS) it(`${name} [h = ${h}]`, () => {
    const p = at(w, h, 3), drive = driver(w, 7 + Math.round(h * 100), true), rnd = mulberry32(99), ps = playerSpeed(h), a: number[] = []; let bad = '', knocks = 0;
    const modes = new Set<number>();
    for (let t = 0; t < 20000 && !bad; t++) {
      if (t % 50 === 0) { p.mods = (p.mods & MM.noSprint) | (rnd() < 0.1 ? MM.rooted : 0) | (rnd() < 0.2 ? MM.energy : 0) | (Math.floor(rnd() * 4) << 3) | (rnd() < 0.1 ? MM.braced : 0); p.spd = rnd() < 0.5 ? 1 : 0.3 + rnd() * 1.4; }
      stepPlayer2(p, drive(t, p), DT, w, NONE, undefined, out); modes.add(p.mode);
      if (rnd() < 0.02) { const v = [ps, 5 * ps, 1e9, -3 * ps, 0, NaN, Infinity][Math.floor(rnd() * 7)]; if (applyKnock(p, v, (rnd() - 0.5) * 4 * ps, [1, 30, 500, NaN, -5][Math.floor(rnd() * 5)])) knocks++; }
      packMove(p, a);
      const fail = (why: string) => { bad = `tick ${t}: ${why}: ${JSON.stringify(p)}`; };
      if (a.length !== MOVE_N || !a.every(Number.isFinite) || !Number.isFinite(p.moving) || !Number.isFinite(p.yaw)) fail('not finite');
      else if (!int(p.mode, 0, 6) || !int(p.mt, 0, 255) || !int(p.stamT, 0, M.stamina.regenDelayTicks) || !int(p.rollBuf, 0, M.roll.bufferTicks + 1) || !int(p.rollCd, 0, M.roll.cooldownTicks) || !int(p.sprintT, 0, 255) || !int(p.ph, 0, 63) || !int(p.dirQ, -3217, 3217) || !int(p.braceT!, 0, 255) || !int(p.downT!, 0, 255)) fail('a counter out of range');
      else if ((p.mode === MODE.normal) !== (p.mt === 0)) fail('mode and timer disagree');
      else if (p.stam < 0 || p.stam > 1) fail('stamina out of range');
      else if (Math.hypot(p.vx, p.vz) > CONFIG.player.maxSpeed * (1 + 1e-12)) fail('faster than player.maxSpeed');
      else if (p.cover && (p.mode !== MODE.normal || Math.hypot(p.vx, p.vz) > playerSpeed(h) * p.spd * CONFIG.player.coverSpeedFactor * (1 + 1e-9))) fail('in cover and not on its feet, or faster than a slide along the wall');
      else if (p.rampage && (p.mode !== MODE.normal || h < CONFIG.rampage.minHeight)) fail('rampaging off its feet');
      else if (p.sprintT > 0 && (p.mode !== MODE.normal || (p.mods & (MM.rooted | MM.noSprint)) !== 0 && p.stam > 0)) fail('sprinting when it may not');
      else if (Math.hypot(p.x, p.z) > w.radius) fail('outside the world');
      else if (!int(out.started, -1, 6) || !(out.slam >= 0) || !Number.isFinite(out.slam) || !Number.isFinite(out.hit.depth)) fail('MoveOut');
    }
    expect(bad).toBe(''); expect(knocks).toBeGreaterThan(50);
    for (const m of [MODE.normal, MODE.roll, MODE.down, MODE.getup]) expect(modes.has(m), `mode ${m}`).toBe(true); expect(modes.size).toBeGreaterThanOrEqual(5); // it went through the modes, not just stood there
  });
});

describe('determinism', () => {
  /** One run: `steps` of the wild driver with knocks, every state packed (plus cover, peek, moving, rampage) into one long record. */
  function record(w: World, h: number, steps: number): string {
    const p = at(w, h, 1), drive = driver(w, 31 + Math.round(h), true), rnd = mulberry32(5), ps = playerSpeed(h), a: number[] = [], rec: number[] = [];
    for (let t = 0; t < steps; t++) {
      stepPlayer2(p, drive(t, p), DT, w, NONE, undefined, out);
      if (rnd() < 0.01) applyKnock(p, (rnd() - 0.5) * 6 * ps, (rnd() - 0.5) * 6 * ps, 20 + Math.floor(rnd() * 80));
      packMove(p, a); for (let i = 0; i < MOVE_N; i++) rec.push(a[i]);
      rec.push(p.cover ? p.cover.b : -1, p.cover ? p.cover.e : -1, p.cover ? p.cover.s : 0, p.peek, p.moving, +p.rampage, out.started, out.slam, out.hit.depth);
    }
    return bytes(rec);
  }
  for (const [name, w] of MAPS) it(`two runs are the same bytes at every size on ${name}`, () => {
    for (const h of HEIGHTS) { const a = record(w, h, 3000); expect(a.length).toBe(3000 * (MOVE_N + 9) * 16); expect(record(w, h, 3000) === a, `h ${h}`).toBe(true); }
  });
  for (const [name, w] of MAPS) it(`a state rebuilt from packMove steps exactly like the original at every size on ${name} (what the owner's client does)`, () => {
    for (const h of HEIGHTS) {
      const p = at(w, h, 2), drive = driver(w, 61 + Math.round(h), true), rnd = mulberry32(8), ps = playerSpeed(h), a: number[] = [], b: number[] = [], o2 = newMoveOut(); let moved = 0;
      for (let t = 0; t < 3000; t++) {
        const q = makeMoveState(h); expect(unpackMove(q, packMove(p, a))).toBe(true); q.cover = p.cover ? { ...p.cover } : null; // MeSnap.mv and MeSnap.cv; nothing else crosses the wire
        const inp = drive(t, p), x0 = p.x;
        stepPlayer2(p, inp, DT, w, NONE, undefined, out); stepPlayer2(q, inp, DT, w, NONE, undefined, o2);
        if (bytes(packMove(p, a)) !== bytes(packMove(q, b)) || JSON.stringify(p.cover) !== JSON.stringify(q.cover) || p.peek !== q.peek || p.moving !== q.moving || p.rampage !== q.rampage || p.yaw !== q.yaw || JSON.stringify(out) !== JSON.stringify(o2)) throw new Error(`h ${h} tick ${t}: the replayed state differs\n${JSON.stringify(p)}\n${JSON.stringify(q)}`);
        if (p.x !== x0) moved++;
        if (rnd() < 0.01) applyKnock(p, (rnd() - 0.5) * 6 * ps, (rnd() - 0.5) * 6 * ps, 20 + Math.floor(rnd() * 80));
      }
      expect(moved).toBeGreaterThan(300);
    }
  });
  it('unpackMove refuses anything that is not MOVE_N finite numbers and then changes nothing', () => {
    const p = makeMoveState(2.4); p.x = 5; const good = packMove(p);
    for (const bad of [good.slice(1), [...good, 0], good.map((v, i) => (i === 3 ? NaN : v)), good.map((v, i) => (i === 7 ? Infinity : v))]) { const q = makeMoveState(2.4); expect(unpackMove(q, bad)).toBe(false); expect(q).toEqual(makeMoveState(2.4)); }
  });
});

describe('v2 next to v1 with no v2 feature used (no sprint, no roll, no effect)', () => {
  const v1 = (h: number): MoveState => ({ x: 0, z: 0, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 });
  /** Distance v2 gives away while it speeds up, and carries on after the stick is released, in ticks of running: 2.50 and 1.62 at 1.7 m, growing with inertiaScale. */
  const lag = (h: number) => { const acc = (M.accelTime * inertiaScale(h)) / DT; let s = 0; for (let k = 1; k < acc - 1e-9; k++) s += 1 - k / acc; return s; };
  const carry = (h: number) => { const brk = (M.brakeTime * inertiaScale(h)) / DT; let s = 0; for (let k = 1; k < brk; k++) s += 1 - k / brk; return s; };
  for (const h of HEIGHTS) it(`same top speed and heading; v2 starts ${lag(h).toFixed(2)} ticks of running behind and stops ${carry(h).toFixed(2)} further on [h = ${h}]`, () => {
    const ps = playerSpeed(h), tick = ps * DT, warm = 30 + Math.ceil((M.accelTime * inertiaScale(h)) / DT);
    for (const yaw of [0, 0.7, 2.5, -1.9]) {
      const a = v1(h), b = makeMoveState(h), go = { ...emptyInput(), my: 1, yaw };
      for (let t = 0; t < warm; t++) { stepPlayer(a, go, DT, open, NONE); stepPlayer2(b, go, DT, open, NONE); }
      const ax = a.x, az = a.z; stepPlayer(a, go, DT, open, NONE); const bx = b.x, bz = b.z; stepPlayer2(b, go, DT, open, NONE);
      expect(Math.hypot(b.x - bx, b.z - bz) / Math.hypot(a.x - ax, a.z - az)).toBeCloseTo(1, 12);               // the same step once up to speed
      expect((a.x * b.z - a.z * b.x) / (Math.hypot(a.x, a.z) * Math.hypot(b.x, b.z))).toBeCloseTo(0, 12);        // along the same line (dsin / dcos against Math.sin / cos)
      expect((Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z)) / tick).toBeCloseTo(lag(h), 9); expect(b.moving).toBeCloseTo(a.moving, 12);
      const stop = { ...emptyInput(), yaw }; for (let t = 0; t < warm; t++) { stepPlayer(a, stop, DT, open, NONE); stepPlayer2(b, stop, DT, open, NONE); }
      expect((Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z)) / tick).toBeCloseTo(lag(h) - carry(h), 9); expect(lag(1.7)).toBeCloseTo(2.5, 9); expect(carry(1.7)).toBeCloseTo(1.619, 3);
    }
  });
  for (const h of HEIGHTS) it(`a quarter turn: v1 turns on the spot, v2 swings wide by a fixed amount and is then on a parallel line [h = ${h}]`, () => {
    const acc = (M.accelTime * inertiaScale(h)) / DT, n = 2 * Math.ceil(acc) + 10, tick = playerSpeed(h) * DT, a = v1(h), b = makeMoveState(h);
    for (let t = 0; t < n; t++) { stepPlayer(a, { ...emptyInput(), my: 1 }, DT, open, NONE); stepPlayer2(b, { ...emptyInput(), my: 1 }, DT, open, NONE); }
    const off: number[] = []; for (let t = 0; t < n; t++) { stepPlayer(a, { ...emptyInput(), mx: 1 }, DT, open, NONE); stepPlayer2(b, { ...emptyInput(), mx: 1 }, DT, open, NONE); off.push(Math.hypot(a.x - b.x, a.z - b.z) / tick); }
    expect(off[n - 1]).toBeCloseTo(off[n - 8], 9);           // constant after the turn
    expect(off[n - 1] / acc).toBeGreaterThan(0.4); expect(off[n - 1] / acc).toBeLessThan(1.1);   // a fixed share of the ticks it takes to reach a run
  });
  /**
   * Places to take cover on Boise for a body h tall: 0.3 m off a wall of a building whose height passes `ok`, facing it
   * (stick right slides along it, stick back pushes away), where the body touches nothing. `frac` = how far along the
   * wall; `joined` asks for a wall whose next segment carries straight on, to slide over the joint.
   */
  function wallSpots(h: number, ok: (wallH: number) => boolean, max: number, frac = 0.5, joined = false) {
    const r = playerRadius(h), spots: { x: number; z: number; yaw: number; b: number }[] = [];
    for (const b of boise.buildings) {
      if (spots.length >= max) break; if (!ok(b.h)) continue;
      for (let e = 0; e < b.n; e++) {
        const ed = boise.edge(b, e), nx = boise.edge(b, (e + 1) % b.n); if (ed.len <= 2 * r + 1 || (joined && (nx.len <= 2 * r + 1 || nx.tx * ed.tx + nx.tz * ed.tz < 0.9))) continue;
        const x = ed.ax + ed.tx * ed.len * frac + ed.nx * (r + 0.3), z = ed.az + ed.tz * ed.len * frac + ed.nz * (r + 0.3), pos = { x, z };
        if (boise.collideCircle(pos, r, h, {}) || boise.nearestWall(x, z, Math.max(0.5, h * 1.6) + r, h)?.b !== b.id) continue;
        spots.push({ x, z, yaw: Math.atan2(ed.nx, ed.nz), b: b.id }); break;
      }
    }
    return spots;
  }
  it('in cover the two agree: same wall, same place on it, same peeking, the same hops along it and the same moment of leaving', () => {
    let tested = 0, peeks = 0, hops = 0, same = 0, jumps = 0;
    for (const h of [0.1524, 1.7, 2.4, 39]) for (const st of [...wallSpots(h, (wallH) => wallH >= h, 12), ...wallSpots(h, (wallH) => wallH >= h, 12, 0.97, true)]) {
      const a = v1(h), b = makeMoveState(h); a.x = b.x = st.x; a.z = b.z = st.z; let both = 0, edge = -1;
      for (let t = 0; t < 420; t++) {
        const inp = { ...emptyInput(t), cover: t < 380, yaw: st.yaw, mx: t < 150 ? 1 : t < 340 ? -1 : 0, my: t >= 360 ? -1 : 0, sneak: t > 200 && t < 230 };
        const s0 = b.cover ? b.cover.s : NaN, e0 = b.cover ? b.cover.e : -1;
        stepPlayer(a, inp, DT, boise, NONE); stepPlayer2(b, inp, DT, boise, NONE);
        expect(b.cover === null, `h ${h} at ${st.x}, ${st.z} tick ${t}`).toBe(a.cover === null);
        if (!a.cover || !b.cover) break;                      // a joint in the wall turned them out, or the push away at the end: free again, and from here v2 has inertia
        both++; if (a.peek) peeks++; if (edge >= 0 && a.cover.e !== edge) hops++; edge = a.cover.e;
        expect(b.cover.b).toBe(a.cover.b); expect(b.cover.e).toBe(a.cover.e); expect(b.cover.s, `h ${h} at ${st.x}, ${st.z} tick ${t}`).toBeCloseTo(a.cover.s, 9);
        expect(b.x).toBeCloseTo(a.x, 9); expect(b.z).toBeCloseTo(a.z, 9); expect(b.peek).toBe(a.peek); expect(b.moving).toBeCloseTo(a.moving, 12);
        if (b.cover.e === e0) {                                // its velocity is its slide along the wall, but a jump back from a blocked peek is no speed
          const v = Math.hypot(b.vx, b.vz), slid = Math.abs(b.cover.s - s0) / DT, walk = playerSpeed(h) * CONFIG.player.coverSpeedFactor * (inp.sneak ? CONFIG.player.sneakFactor : 1);
          expect(v).toBeLessThanOrEqual(Math.min(slid, walk) * (1 + 1e-9)); if (Math.abs(v - slid) < 1e-9 * walk) same++; else jumps++;
        }
      }
      if (both >= 100) tested++;
    }
    expect(tested).toBeGreaterThanOrEqual(60); expect(peeks).toBeGreaterThan(500); expect(hops).toBeGreaterThan(10); expect(jumps).toBeLessThan(same / 100);
  });
  it('turned out of cover at a joint in the wall, v2 walks on as v1 does (it leaves with its sliding speed, so it does not hang there)', () => {
    const h = 2.4, a = v1(h), b = makeMoveState(h); a.x = b.x = -948.8009667195059; a.z = b.z = 559.2820899193986;   // building 494: 21 short segments round a curve
    const w0 = boise.nearestWall(a.x, a.z, 5, h)!, e = boise.edge(boise.buildings[w0.b], w0.e), yaw = Math.atan2(e.nx, e.nz); let out2 = 0;
    for (let t = 0; t < 150; t++) { const inp = { ...emptyInput(t), cover: true, yaw, mx: 1 }; stepPlayer(a, inp, DT, boise, NONE); stepPlayer2(b, inp, DT, boise, NONE); if (!b.cover) out2++; }
    expect(w0.b).toBe(494); expect(out2).toBeGreaterThan(60);
    expect(Math.hypot(b.x + 948.8, b.z - 559.28)).toBeGreaterThan(0.7 * Math.hypot(a.x + 948.8, a.z - 559.28)); expect(Math.hypot(a.x + 948.8, a.z - 559.28)).toBeGreaterThan(10);
  });
  it('the one difference in cover: against a wall between 0.75 x and 1 x its height v1 flickers in and out, v2 stays', () => {
    const spots = wallSpots(39, (wallH) => wallH >= 39 * 0.75 && wallH < 39, 5); expect(spots.length).toBeGreaterThan(0);
    for (const st of spots) {
      const a = v1(39), b = makeMoveState(39); a.x = b.x = st.x; a.z = b.z = st.z; let inA = 0, inB = 0;
      for (let t = 0; t < 60; t++) { const inp = { ...emptyInput(t), cover: true, yaw: st.yaw }; stepPlayer(a, inp, DT, boise, NONE); stepPlayer2(b, inp, DT, boise, NONE); if (a.cover) inA++; if (b.cover) inB++; }
      expect(inA).toBe(30); expect(inB).toBe(60);
    }
    // a wall that has become too low (the body grew) is still left at once
    const c = makeMoveState(39), low = boise.buildings.find((q) => q.h < 39 * 0.75)!; c.x = low.cx; c.z = low.minZ - 60; c.cover = { b: low.id, e: 0, s: 1 };
    stepPlayer2(c, { ...emptyInput(), cover: true }, DT, boise, NONE); expect(c.cover === null || c.cover.b !== low.id).toBe(true);
  });
  it('through the streets of Boise on the same inputs: neither is ever in a solid, and they cover the same ground', () => {
    const rows: string[] = [];
    for (const h of HEIGHTS) {
      let pa = 0, pb = 0, apart = 0, n = 0, maxA = 0, maxB = 0;
      for (let k = 0; k < 6; k++) {
        const a = v1(h), b = makeMoveState(h); [a.x, a.z] = startOn(boise, h, k * 7); b.x = a.x; b.z = a.z; const rnd = mulberry32(k + 1); let yaw = 0, mx = 0;
        for (let t = 0; t < 900; t++) {
          if (t % 60 === 0) { yaw = (rnd() * 2 - 1) * Math.PI; mx = rnd() < 0.3 ? rnd() * 2 - 1 : 0; }
          const inp = { ...emptyInput(t), my: 1, mx, yaw }; const ax = a.x, az = a.z, bx = b.x, bz = b.z;
          stepPlayer(a, inp, DT, boise, NONE); stepPlayer2(b, inp, DT, boise, NONE);
          const da = Math.hypot(a.x - ax, a.z - az), db = Math.hypot(b.x - bx, b.z - bz); if (da > maxA) maxA = da; if (db > maxB) maxB = db;
          pa += da; pb += db; apart += Math.hypot(a.x - b.x, a.z - b.z); n++;
          expect(solidAt(boise, b.x, b.z, h)).toBe(-1); expect(b.mode).toBe(MODE.normal); expect(b.stam).toBe(1); // v2 used none of its features
        }
      }
      rows.push(`h ${h}: path v1 ${pa.toFixed(1)} m, v2 ${pb.toFixed(1)} m (${((pb / pa) * 100).toFixed(1)} %), mean distance apart ${(apart / n).toFixed(2)} m = ${(apart / n / h).toFixed(2)} h, longest single step v1 ${maxA.toFixed(2)} m, v2 ${maxB.toFixed(2)} m (a tick of running is ${(playerSpeed(h) * DT).toFixed(2)} m)`);
      expect(maxB).toBeLessThanOrEqual(playerSpeed(h) * DT + playerRadius(h) + 1e-9);                     // v2 is never thrown further than a radius
      if (h < 100) { expect(pb / pa).toBeGreaterThan(h < 10 ? 0.9 : 0.8); expect(pb / pa).toBeLessThan(1.02); } // the same ground, a little less of it: v2 has to speed up after every turn and bump (at 39 m that takes 20 ticks)
      else expect(maxA).toBeLessThanOrEqual(playerSpeed(h) * DT + playerRadius(h) + 1e-9);                 // 392 m does not fit between Boise's buildings: v1 (its collision limited to one run step a sub-step) stays wedged far more than v2, so the path ratio is no measure; neither is thrown
    }
    console.log('v2 against v1 on Boise, 6 walks of 900 ticks each:\n  ' + rows.join('\n  '));
  });
});

describe('sprint speed helper', () => {
  it('sprintSpeed(h) is what a sprinting body reaches', () => {
    for (const h of HEIGHTS) { const p = makeMoveState(h); for (let t = 0; t < 30 + Math.ceil((M.sprintMult * M.accelTime * inertiaScale(h)) / DT); t++) stepPlayer2(p, { ...emptyInput(), my: 1, sprint: true }, DT, open, NONE); expect(Math.hypot(p.vx, p.vz)).toBeCloseTo(sprintSpeed(h), 9); }
  });
});
