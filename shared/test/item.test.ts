import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  World, CONFIG, ITEM_KINDS, buildProvingGround, stepItem, itemDef, itemStrike, throwVelocity, launchItem, playerSpeed, newItemBody, newItemHit, newStrike, packItem, unpackItem,
  ITEM_N, ITEM_PATH, sizeScale, sprintSpeed, playerRadius, charMass, rayBox,
  type MapData, type ItemBody, type ItemDef, type ItemTarget, type PhysEnv, type Building, type Nearby,
} from '../src';

/**
 * Build 5, shared half: physical items (shared/src/physics/item.ts). Drops come to rest, throws follow the parabola,
 * bounces lose energy, nothing tunnels (every sub-step segment is checked against every wall it could cross),
 * destroyed supports wake items, character hits, itemStrike, determinism and the allocation rule.
 */
const HEIGHTS = [0.1524, 2.4, 39, 392];
const G = CONFIG.physics.gravity, DT = 1 / CONFIG.tickRate;
const boise = new World(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const proving = new World(buildProvingGround());
const open = new World({ meta: { name: 'open', radius: 1e5, source: '', license: '', seed: 0, tallest: { i: 0, h: 0, n: '' }, center: { lon: 0, lat: 0, label: '' } }, buildings: [], roads: [], areas: [], waterways: [], cars: [], trees: [], spawns: [[0, 0, 0]] });
const envOf = (world: World, destroyed = new Set<number>()): PhysEnv => ({ world, destroyed, others: [], actors: [] });
const def = (kind: string, scale = 1): ItemDef => itemDef(CONFIG.items.defs[kind], scale, { r: 0, mass: 0, bounce: 0, friction: 0, drag: 0, stick: false });
const body = (x: number, y: number, z: number, vx = 0, vy = 0, vz = 0): ItemBody => Object.assign(newItemBody(), { x, y, z, vx, vy, vz });
let seed = 7; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
/** Steps until rest (or `max` ticks); returns the ticks used. */
function settle(b: ItemBody, d: ItemDef, env: PhysEnv, max = 90, targets: ItemTarget[] = []): number {
  const hit = newItemHit(); let t = 0; while (!b.rest && t < max) { stepItem(b, d, env, targets, -1, hit); t++; }
  return t;
}
const LIMIT = 90; // 3 s

describe('drops come to rest and sleep within 3 s', () => {
  const cases: [string, World, number, number, number, number][] = [   // name, world, x, z, support height, building id or -1
    ['flat ground', proving, 0, -270, 0, -1], ['the kerb pad', proving, 4, 100, 0.15, -1], ['the Landing Deck roof', proving, 160, 0, 12, 1],
    ['inside the Pit Shop', proving, -60, 370, 0, 4], ['inside a Boise shop', boise, 0, 0, 0, 1311],
  ];
  for (const [name, w, x0, z0, top, bid] of cases) it(name, () => {
    let x = x0, z = z0;
    if (w === boise) { const s = w.getInterior(w.buildings[bid]).spots[0]; x = s[0]; z = s[1]; }
    for (const kind of ['can', 'weapon', 'cash', 'pack']) {
      const d = def(kind); const b = body(x, top + 1.2, z, 0.7, 0, -0.4);
      const t = settle(b, d, envOf(w));
      expect(b.rest, `${kind} on ${name}`).toBe(true); expect(t).toBeLessThanOrEqual(LIMIT);
      expect(b.y).toBeCloseTo(top + d.r, 4);
      if (bid >= 0 && top === 0) expect(w.pointInBuilding(w.buildings[bid], b.x, b.z)).toBe(true);   // stayed inside
      const before = JSON.stringify(b); const hit = newItemHit(); stepItem(b, d, envOf(w), [], -1, hit);    // asleep: a call changes nothing
      expect(JSON.stringify(b)).toBe(before); expect(ITEM_PATH.n).toBe(0); expect(hit.solid).toBe(false);
    }
  });
  it('on the ramp: slides down a little and stops on the slope (1:12 is below every friction coefficient)', () => {
    const d = def('can'); const b = body(4, 2, -40); const t = settle(b, d, envOf(proving));
    expect(b.rest).toBe(true); expect(t).toBeLessThanOrEqual(LIMIT);
    expect(b.y).toBeGreaterThan(proving.surfaceHeight(b.x, b.z) + d.r - 1e-3); expect(b.y).toBeLessThan(proving.surfaceHeight(b.x, b.z) + d.r + 0.01);
    expect(b.z).toBeGreaterThan(-40); expect(b.z).toBeLessThan(-39.5);   // downhill is south (+z), a few cm
  });
  it('at every size: a dropped weapon lands and sleeps within 3 s of touching down; a 4 m/s skid stops', () => {
    for (const h of HEIGHTS) {
      const d = def('weapon', sizeScale(h)); const b = body(0, d.r + 1, 0, 0.3, 0, 0); const hit = newItemHit();
      let t = 0, down = -1; while (!b.rest && t < 400) { stepItem(b, d, envOf(open), [], -1, hit); t++; if (hit.solid && down < 0) down = t; }
      expect(b.rest, `h ${h}`).toBe(true); expect(t - down).toBeLessThanOrEqual(LIMIT); expect(b.y).toBeCloseTo(d.r, 5);
      const k = body(0, d.r, 0, CONFIG.disarm.dropSpeed, 0, 0); t = settle(k, d, envOf(open));   // knocked from the hands along the ground
      const v = CONFIG.disarm.dropSpeed; expect(k.rest).toBe(true); expect(t).toBeLessThanOrEqual(LIMIT);
      expect(k.x).toBeGreaterThan(0.8 * v * v / (2 * d.friction * G)); expect(k.x).toBeLessThan(1.2 * v * v / (2 * d.friction * G));   // Coulomb skid: v^2 / (2 mu g)
    }
  });
  it('a resting item on a building that is destroyed wakes and falls to the ground', () => {
    const destroyed = new Set<number>(); const env = envOf(proving, destroyed); const d = def('can'); const b = body(160, 13, 0);
    settle(b, d, env); expect(b.rest).toBe(true); expect(b.y).toBeCloseTo(12 + d.r, 5);
    destroyed.add(1); settle(b, d, env); expect(b.y).toBeCloseTo(12 + d.r, 5);   // still asleep: the SERVER wakes it (onDestroy)
    b.rest = false; b.restT = 0; const t = settle(b, d, env, 200);
    expect(b.rest).toBe(true); expect(b.y).toBeCloseTo(d.r, 5); expect(t).toBeGreaterThan(30);   // 12 m takes 1.6 s
  });
  it('rest comes exactly restTicks ticks after the first slow tick on a support, counting it', () => {
    for (const kind of ['can', 'weapon', 'pack']) {
      const d = def(kind), b = body(0, d.r + 0.8, -270, 1.5, 0, 0.5), hit = newItemHit(); let run = 0, t = 0;
      for (; t < 300 && !b.rest; t++) {
        const before = b.restT; stepItem(b, d, envOf(proving), [], -1, hit);
        if (b.rest) break;
        expect(b.restT).toBeLessThan(CONFIG.items.restTicks); if (b.restT === before + 1) run++; else { expect(b.restT).toBe(0); run = 0; }
      }
      expect(b.rest).toBe(true); expect(hit.rested).toBe(true); expect(run + 1).toBe(CONFIG.items.restTicks); expect(b.restT).toBe(CONFIG.items.restTicks);
    }
  });
  it('a knife thrown at the world edge does not stick in it: it bounces off and ends on the ground (39 m and 392 m throwers)', () => {
    const R = 2000, w = new World({ ...JSON.parse(JSON.stringify(open.map)), meta: { ...open.map.meta, radius: R } });
    for (const h of [2.4, 39, 392]) {
      const d = def('knife', sizeScale(h)), b = body(R - 3 * h, 0.8 * h, 0); throwVelocity(h, -Math.PI / 2, 0.1, CONFIG.knife.speed, 0, 0, b);   // yaw -90 degrees: towards +x, the edge
      expect(b.vx).toBeGreaterThan(0); settle(b, d, envOf(w), 3000);
      expect(b.rest, `h ${h}`).toBe(true); expect(b.y, `h ${h}`).toBeLessThan(d.r + 1e-3); expect(Math.hypot(b.x, b.z)).toBeLessThanOrEqual(R - d.r + 1e-6);
    }
  });
  it('a knife sticks at its first solid contact, at the angle it came in', () => {
    const d = def('knife'); const b = body(30, 2, 0, 20, 0, 0);   // flat across open ground: it lands nose first
    const hit = newItemHit(); let t = 0; while (!b.rest && t < 200) { stepItem(b, d, envOf(proving), [], -1, hit); t++; }
    expect(b.rest).toBe(true); expect(hit.rested).toBe(true); expect(hit.solid).toBe(true);
    expect(b.pitch).toBeGreaterThan(0.1); expect(b.pitch).toBeLessThan(Math.PI / 2); expect(b.y).toBeCloseTo(d.r, 4);
    const w = body(40, 3, -110, 0, 0, -25); t = 0; while (!w.rest && t < 60) { stepItem(w, d, envOf(proving), [], -1, hit); t++; }   // into the Crash Wall's south face (z = -120)
    expect(w.rest).toBe(true); expect(hit.nz).toBeCloseTo(1, 9); expect(w.z).toBeCloseTo(-120 + d.r, 4); expect(w.y).toBeGreaterThan(1);
  });
});

describe('throws', () => {
  it('throwVelocity: look direction x speed x sqrt(sizeScale) + the up share + the thrower velocity', () => {
    const o = newItemBody(); const s = CONFIG.items.throw.speed, up = CONFIG.items.throw.up;
    throwVelocity(1.7, 0, 0, s, 0, 0, o); expect(o.vx).toBeCloseTo(0, 12); expect(o.vy).toBeCloseTo(up * s, 12); expect(o.vz).toBeCloseTo(-s, 12);
    throwVelocity(1.7, Math.PI / 2, 0, s, 1, 2, o); expect(o.vx).toBeCloseTo(-s + 1, 12); expect(o.vz).toBeCloseTo(2, 12);   // positive yaw turns left: forward -x
    throwVelocity(392, 0.3, 0.4, CONFIG.knife.speed, 0, 0, o); const k = CONFIG.knife.speed * Math.sqrt(392 / 1.7);
    expect(Math.hypot(o.vx, o.vz)).toBeCloseTo(k * Math.cos(0.4), 8); expect(o.vy).toBeCloseTo(k * (Math.sin(0.4) + up), 8);
    throwVelocity(0.1524, 0, 0, s, 0, 0, o); expect(o.vz).toBeCloseTo(-s, 12);   // below human size, throws are not slower (sizeScale >= 1)
  });
  /** Landing distance of the linear-drag ballistic curve (drag 0 = the parabola), from launch height y0 above the landing plane. */
  function analytic(vh: number, vy: number, y0: number, k: number): number {
    const y = (t: number) => k === 0 ? y0 + vy * t - 0.5 * G * t * t : y0 + ((vy + G / k) / k) * (1 - Math.exp(-k * t)) - (G * t) / k;
    let lo = 1e-6, hi = 1; while (y(hi) > 0) hi *= 2;
    for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (y(m) > 0) lo = m; else hi = m; }
    return k === 0 ? vh * lo : (vh / k) * (1 - Math.exp(-k * lo));
  }
  for (const h of HEIGHTS) it(`a can thrown by a ${h} m character lands where the ballistic curve says, within 1 %`, () => {
    for (const drag of [false, true]) for (const pitch of [-0.1, 0.3, 0.7]) {
      const d = def('can', sizeScale(h)); if (!drag) d.drag = 0;
      const b = body(0, h * 0.8 + d.r, 0); throwVelocity(h, 0.4, pitch, CONFIG.items.throw.speed, 0, 0, b);
      const vh = Math.hypot(b.vx, b.vz), want = analytic(vh, b.vy, h * 0.8, d.drag);
      const hit = newItemHit(); let t = 0; while (!hit.solid && t < 2000) { stepItem(b, d, envOf(open), [], -1, hit); t++; }
      const got = Math.hypot(hit.x, hit.z); const err = Math.abs(got - want) / want;
      expect(err, `h ${h} pitch ${pitch} drag ${drag}: ${got} vs ${want}`).toBeLessThan(0.01);
      if (!drag) expect(err).toBeLessThan(1e-3);   // the move is the exact parabola's chord: only the contact search approximates
      expect(hit.ny).toBe(1); expect(hit.y).toBeCloseTo(0, 5);
    }
  });
  it('bounces lose energy and never gain it; every bounce costs energy', () => {
    const E = (b: ItemBody) => 0.5 * (b.vx * b.vx + b.vy * b.vy + b.vz * b.vz) + G * b.y;
    let bounces = 0;
    for (let i = 0; i < 300; i++) {
      const kind = ['can', 'weapon', 'pack'][i % 3]; const d = def(kind); if (i % 2) d.drag = 0;
      // the Crash Wall (x 20..60, z -121..-120) and the open lane in front of it: walls, ground, corners
      const b = body(20 + rnd() * 40, 0.5 + rnd() * 4, -100 - rnd() * 15, (rnd() - 0.5) * 30, (rnd() - 0.3) * 15, -rnd() * 30);
      const hit = newItemHit();
      for (let t = 0; t < 150 && !b.rest; t++) {
        const e0 = E(b); stepItem(b, d, envOf(proving), [], -1, hit); const e1 = b.rest ? G * b.y : E(b);
        expect(e1, `throw ${i} tick ${t}`).toBeLessThanOrEqual(e0 + G * 2e-6);   // at most the 1 um the centre stops short of a contact
        if (hit.solid && hit.speed > 5 && -(hit.vx * hit.nx + hit.vy * hit.ny + hit.vz * hit.nz) > 2) { bounces++; expect(e1).toBeLessThan(e0 - 0.1); }
      }
      expect(b.rest, `throw ${i}`).toBe(true);
    }
    expect(bounces).toBeGreaterThan(200);
  });
});

// ---- the tunnelling referee: everything the centre did in one stepItem call, checked against the real geometry ----
const near: Nearby = { b: [], c: [], t: [] };
/** Parameter (0..1) at which segment p crosses segment q in the plan, or -1. */
function crossAt(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): number {
  const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz; const den = rx * sz - rz * sx; if (Math.abs(den) < 1e-15) return -1;
  const t = ((cx - ax) * sz - (cz - az) * sx) / den, u = ((cx - ax) * rz - (cz - az) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : -1;
}
const I = CONFIG.interior;
/** Throws if a leg of ITEM_PATH crosses a wall, partition, lintel, roof or ceiling, or the end state breaks an invariant. */
function referee(w: World, r: number, destroyed: Set<number>, tag: string, stats: { legs: number; doors: number }) {
  const P = ITEM_PATH.p, n = ITEM_PATH.n;
  for (let i = 0; i + 1 < n; i++) {
    const ax = P[i * 3], ay = P[i * 3 + 1], az = P[i * 3 + 2], bx = P[i * 3 + 3], by = P[i * 3 + 4], bz = P[i * 3 + 5]; stats.legs++;
    w.gather(Math.min(ax, bx) - 1, Math.min(az, bz) - 1, Math.max(ax, bx) + 1, Math.max(az, bz) + 1, near);
    for (const id of near.b) {
      if (destroyed.has(id)) continue; const bd: Building = w.buildings[id];
      const yAt = (t: number) => ay + (by - ay) * t;
      const wall = (cx: number, cz: number, dx: number, dz: number, lo: number, hi: number, what: string) => {
        const t = crossAt(ax, az, bx, bz, cx, cz, dx, dz); if (t >= 0 && yAt(t) >= lo && yAt(t) <= hi) throw new Error(`${tag}: crossed ${what} of building ${id} at y ${yAt(t)}`);
      };
      const ins = (x: number, z: number) => w.pointInBuilding(bd, x, z);
      if (bd.doorEdges) {
        const it = w.getInterior(bd); const nOuter = it.walls.length - it.partitions.length;
        it.walls.forEach((q, k) => wall(q.ax, q.az, q.bx, q.bz, -1, k < nOuter ? bd.h : I.ceiling, k < nOuter ? 'an outer wall' : 'a partition'));
        for (const d of it.doors) {
          const e = w.edge(bd, d.edge); wall(e.ax + e.tx * d.t0, e.az + e.tz * d.t0, e.ax + e.tx * d.t1, e.az + e.tz * d.t1, I.doorHeight, bd.h, 'a lintel');
          if (crossAt(ax, az, bx, bz, e.ax + e.tx * d.t0, e.az + e.tz * d.t0, e.ax + e.tx * d.t1, e.az + e.tz * d.t1) >= 0) stats.doors++;
        }
        if (ay < I.ceiling && by >= I.ceiling && ins(bx, bz)) throw new Error(`${tag}: through the ceiling of ${id}`);
      } else for (let e = 0; e < bd.n; e++) { const q = w.edge(bd, e); wall(q.ax, q.az, q.bx, q.bz, -1, bd.h, 'a solid wall'); }
      if (ay > bd.h && by <= bd.h && ins(bx, bz)) throw new Error(`${tag}: through the roof of ${id}`);
    }
  }
  const x = P[(n - 1) * 3], y = P[(n - 1) * 3 + 1], z = P[(n - 1) * 3 + 2];
  if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) throw new Error(`${tag}: not finite`);
  if (x * x + z * z > w.radius * w.radius) throw new Error(`${tag}: outside the world`);
  if (y - r < w.groundBelow(x, y, z, destroyed) - 1e-3) throw new Error(`${tag}: ${w.groundBelow(x, y, z, destroyed) - (y - r)} m under what is below it`);
  w.gather(x - 1, z - 1, x + 1, z + 1, near);
  for (const id of near.b) {
    if (destroyed.has(id)) continue; const bd = w.buildings[id]; if (!w.pointInBuilding(bd, x, z)) continue;
    if (!bd.doorEdges && y < bd.h) throw new Error(`${tag}: inside solid building ${id}`);
    if (bd.doorEdges) for (const o of w.getInterior(bd).boxes) if (rayBox(o, x, y, z, 0, 1, 0, 0) === 0 && y > o.clear && y < o.h) throw new Error(`${tag}: inside a ${o.kind} of ${id}`);
  }
  for (const id of near.c) { const o = w.cars[id]; if (rayBox(o, x, y, z, 0, 1, 0, 0) === 0 && y > o.clear && y < o.h) throw new Error(`${tag}: inside parked car ${id}`); }
}
/** The fastest an item can leave a hand: a 392 m character's knife, thrown upwards with the up share, while sprinting. */
const VMAX = CONFIG.knife.speed * Math.sqrt(sizeScale(392)) * (1 + CONFIG.items.throw.up) + sprintSpeed(392);

describe('no tunnelling', () => {
  it(`the referee catches a crossing (a wall moved under a finished path)`, () => {
    const d = def('can'); const b = body(40, 1, -110, 0, 0, -40); stepItem(b, d, envOf(proving), [], -1, newItemHit());
    const stats = { legs: 0, doors: 0 }; expect(() => referee(proving, d.r, new Set(), 'ok', stats)).not.toThrow();
    ITEM_PATH.p[ITEM_PATH.n * 3 - 1] = -125; expect(() => referee(proving, d.r, new Set(), 'moved', stats)).toThrow(/crossed a solid wall/);
  });
  it(`5,000 random throws inside an enterable Boise shop, up to ${VMAX.toFixed(0)} m/s: no wall, partition, lintel, ceiling, furniture or floor is crossed`, () => {
    const bd = boise.buildings[1311]; const it = boise.getInterior(bd); expect(it.partitions.length).toBeGreaterThanOrEqual(3); expect(it.boxes.length).toBeGreaterThan(40);
    seed = 1; const env = envOf(boise); const stats = { legs: 0, doors: 0 }; const hit = newItemHit(); let out = 0, rested = 0;
    for (let i = 0; i < 5000; i++) {
      let x = 0, z = 0;
      do { x = bd.minX + rnd() * (bd.maxX - bd.minX); z = bd.minZ + rnd() * (bd.maxZ - bd.minZ); }
      while (!boise.pointInBuilding(bd, x, z) || it.boxes.some((o) => rayBox(o, x, 1, z, 0, -1, 0, 1) < 2) || it.walls.some((q) => segDist(x, z, q.ax, q.az, q.bx, q.bz) < 0.3));
      const kind = ['can', 'knife', 'weapon', 'cash'][i % 4]; const d = def(kind);
      const b = body(x, 1.2, z); throwVelocity(1.7, rnd() * 6.3, rnd() * 1.6 - 0.6, 1, 0, 0, b);
      const s = (i % 10 === 0 ? 1 : rnd()) * VMAX; b.vx *= s; b.vy *= s; b.vz *= s; const from = JSON.stringify(b);
      for (let t = 0; t < 150 && !b.rest; t++) { stepItem(b, d, env, [], -1, hit); referee(boise, d.r, env.destroyed, `indoor throw ${i} (${kind}) tick ${t} from ${from}`, stats); }
      if (b.rest) rested++; if (!boise.pointInBuilding(bd, b.x, b.z)) out++;
    }
    expect(stats.legs).toBeGreaterThan(100000); expect(rested).toBeGreaterThan(4900);
    expect(out).toBeGreaterThan(0); expect(stats.doors).toBeGreaterThan(0);   // some left through the door: the opening is open
  }, 240000);
  it('5,000 random throws outdoors on Boise at the four sizes, up to the same speed', () => {
    seed = 2; const env = envOf(boise); const stats = { legs: 0, doors: 0 }; const hit = newItemHit(); let rested = 0;
    for (let i = 0; i < 5000; i++) {
      const h = HEIGHTS[i % 4]; const kind = ['can', 'knife', 'weapon', 'pack'][(i >> 2) % 4]; const d = def(kind, sizeScale(h));
      let x = 0, z = 0; do { x = (rnd() - 0.5) * 900; z = (rnd() - 0.5) * 900; } while (boise.buildingAt(x, z) || boise.collideCircle({ x, z }, 0.5, 1.7));
      const b = body(x, h * 0.8 + d.r, z); throwVelocity(1.7, rnd() * 6.3, rnd() * 1.6 - 0.6, 1, 0, 0, b);
      const s = (i % 10 === 0 ? 1 : rnd()) * VMAX; b.vx *= s; b.vy *= s; b.vz *= s; const from = JSON.stringify(b);
      for (let t = 0; t < 150 && !b.rest; t++) { stepItem(b, d, env, [], -1, hit); referee(boise, d.r, env.destroyed, `outdoor throw ${i} (h ${h}, ${kind}) tick ${t} from ${from}`, stats); }
      if (b.rest) rested++;
    }
    expect(stats.legs).toBeGreaterThan(100000); expect(rested).toBeGreaterThan(1000);   // the fastest ones are still skidding after 5 s
  }, 240000);
  it('every throw a character can make comes to rest: 400 throws at the four sizes, sprinting, on Boise', () => {
    seed = 3; const env = envOf(boise); let worst = 0;
    for (let i = 0; i < 400; i++) {
      const h = HEIGHTS[i % 4]; const kind = ['can', 'knife', 'weapon'][(i >> 2) % 3]; const d = def(kind, sizeScale(h));
      let x = 0, z = 0; do { x = (rnd() - 0.5) * 900; z = (rnd() - 0.5) * 900; } while (boise.buildingAt(x, z) || boise.collideCircle({ x, z }, 0.5, 1.7));
      const yaw = rnd() * 6.3, run = sprintSpeed(h) * rnd();
      const b = body(x, h * 0.8 + d.r, z); throwVelocity(h, yaw, rnd() * 1.4 - 0.4, kind === 'knife' ? CONFIG.knife.speed : CONFIG.items.throw.speed, -Math.sin(yaw) * run, -Math.cos(yaw) * run, b);
      const from = JSON.stringify(b); const t = settle(b, d, env, 1800); expect(b.rest, `throw ${i} (h ${h}, ${kind}) from ${from}`).toBe(true); worst = Math.max(worst, t);
    }
    expect(worst).toBeGreaterThan(30);
  }, 240000);
  it('a 0.2 m partition stops a knife thrown at the fastest speed square on, and a can skimming along it', () => {
    const bd = boise.buildings[1311]; const it = boise.getInterior(bd); const q = it.partitions[0];
    const mx = (q.ax + q.bx) / 2, mz = (q.az + q.bz) / 2, l = Math.hypot(q.bx - q.ax, q.bz - q.az), nx = (q.bz - q.az) / l, nz = -(q.bx - q.ax) / l;
    for (const side of [1, -1]) for (const kind of ['knife', 'can']) {
      const d = def(kind); const b = body(mx + nx * side * 0.5, 1.5, mz + nz * side * 0.5, -nx * side * VMAX, 0, -nz * side * VMAX);
      const stats = { legs: 0, doors: 0 };
      for (let t = 0; t < 60 && !b.rest; t++) { stepItem(b, d, envOf(boise), [], -1, newItemHit()); referee(boise, d.r, new Set(), `${kind} side ${side}`, stats); }
      expect(((b.x - q.ax) * nx + (b.z - q.az) * nz) * side, `${kind} side ${side}`).toBeGreaterThan(0);   // still on its own side
    }
  });
});
function segDist(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az; const l2 = dx * dx + dz * dz || 1e-9; const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}

describe('release point (launchItem)', () => {
  const h = 1.2192, r = playerRadius(h), shop = boise.buildings[1311], part = boise.getInterior(shop).partitions[0];
  const L = Math.hypot(part.bx - part.ax, part.bz - part.az), nx = (part.bz - part.az) / L, nz = -(part.bx - part.ax) / L;
  const side = (x: number, z: number) => (x - part.ax) * nx + (z - part.az) * nz;   // signed distance from the partition line, positive on the thrower's side
  it('a thrower pressed against a partition cannot throw through it (the reviewer\'s case: Boise shop 1311, hand half a height ahead)', () => {
    const mx = (part.ax + part.bx) / 2, mz = (part.az + part.bz) / 2, cx = mx + nx * (r + CONFIG.interior.wall / 2), cz = mz + nz * (r + CONFIG.interior.wall / 2), yaw = Math.atan2(nx, nz);
    expect(boise.collideCircle({ x: cx, z: cz }, r, h, {})).toBe(false);                                      // where movement leaves a body pressed against it
    const d = def('can', sizeScale(h)), y = 0.7 * h;
    for (const reach of [0, 0.3, 0.5, 0.8]) {
      const b = launchItem(newItemBody(), d, envOf(boise), cx, y, cz, cx - nx * reach * h, y, cz - nz * reach * h);
      expect(side(b.x, b.z), `reach ${reach}`).toBeGreaterThan(reach === 0 ? r : d.r * 0.99);   // walls are zero-thickness for items (as World.raycast): at least one item radius off the line expect([b.rest, b.restT, b.age]).toEqual([false, 0, 0]);
      throwVelocity(h, yaw, 0, CONFIG.items.throw.speed, 0, 0, b); settle(b, d, envOf(boise), 300);
      expect(side(b.x, b.z), `reach ${reach}`).toBeGreaterThan(0);                                            // and it stays on the thrower's side
    }
    // what the rule prevents: placed straight at a hand 0.5 h ahead, the can starts and ends beyond the partition
    const raw = body(cx - nx * 0.5 * h, y, cz - nz * 0.5 * h); throwVelocity(h, yaw, 0, CONFIG.items.throw.speed, 0, 0, raw); settle(raw, def('can', sizeScale(h)), envOf(boise), 300);
    expect(side(raw.x, raw.z)).toBeLessThan(0);
  });
  it('in the open the item starts at the hand; against a wall one BACK short of the grown wall; at every size', () => {
    for (const hh of HEIGHTS) {
      const d = def('weapon', sizeScale(hh)), b = launchItem(newItemBody(), d, envOf(open), 5, 0.7 * hh + d.r, 7, 5 + 0.4 * hh, 0.7 * hh + d.r, 7);
      expect([b.x, b.y, b.z]).toEqual([5 + 0.4 * hh, 0.7 * hh + d.r, 7]);
    }
    const d = def('can'), x = 40, z = -118, y = 1;   // the Crash Wall's face is z = -120 on the proving ground
    const b = launchItem(newItemBody(), d, envOf(proving), x, y, z, x, y, z - 5);
    expect(b.z).toBeGreaterThan(-120 + d.r - 1e-5); expect(b.z).toBeLessThan(-120 + d.r + 1e-3); expect(b.x).toBe(x);
  });
});

describe('hits on characters', () => {
  it('report the right id, the point on the cylinder and the closing velocity at the four sizes', () => {
    for (const h of HEIGHTS) {
      const R = playerRadius(h), L = 0.5 + 4 * R; const d = def('can', sizeScale(h)); d.drag = 0;   // no drag: the flight has a closed form
      const decoy: ItemTarget = { id: 2, x: 50 * R + 10, y: 0, z: 0, r: R, h }, tgt: ItemTarget = { id: 5, x: 0, y: 0, z: -L, r: R, h };
      // thrown flat at mid-height from L metres; the parabola drops a little on the way
      const y0 = h * 0.5, v = 18 + h * 0.2; const b = body(0, y0, 0, 0, 0, -v); const hit = newItemHit();
      let t = 0; while (hit.target < 0 && t < 600) { stepItem(b, d, envOf(open), [decoy, tgt], -1, hit); t++; }
      expect(hit.target, `h ${h}`).toBe(5);
      expect(Math.hypot(hit.x - tgt.x, hit.z - tgt.z)).toBeCloseTo(R, 5);          // on the side of the cylinder
      expect(hit.nz).toBeCloseTo(1, 6); expect(hit.ny).toBe(0);                      // facing the thrower
      const tFlight = (L - R - d.r) / v; expect(hit.y).toBeCloseTo(y0 - 0.5 * G * tFlight * tFlight, 2);
      const closing = -(hit.vx * hit.nx + hit.vy * hit.ny + hit.vz * hit.nz); expect(closing).toBeCloseTo(v, 6);
      expect(hit.speed).toBeCloseTo(Math.hypot(v, G * tFlight), 2);
      expect(b.vz).toBeGreaterThan(0);   // rebounds next tick
    }
  });
  it('a can hits a six-inch player rolling along the ground, and the foot of a 392 m one', () => {
    const small: ItemTarget = { id: 1, x: 0, y: 0, z: -2, r: playerRadius(0.1524), h: 0.1524 };
    const d = def('can'); const b = body(0, d.r, 0, 0, 0, -6); const hit = newItemHit();
    let t = 0; while (hit.target < 0 && t < 60) { stepItem(b, d, envOf(open), [small], -1, hit); t++; }
    expect(hit.target).toBe(1); expect(hit.y).toBeLessThan(0.1524); expect(hit.z).toBeCloseTo(-2 + small.r, 4);
    const R = playerRadius(392); const giant: ItemTarget = { id: 3, x: 0, y: 0, z: -(R + 8), r: R, h: 392 };
    const c = body(0, 1, 0, 0, 1, -16); const hit2 = newItemHit(); t = 0;
    while (hit2.target < 0 && t < 60) { stepItem(c, d, envOf(open), [giant], -1, hit2); t++; }
    expect(hit2.target).toBe(3); expect(hit2.y).toBeLessThan(2); expect(hit2.z).toBeCloseTo(-8, 4);
  });
  it('a can dropped on a head hits the top; the thrower is skipped while the item is young; a slow touch is no hit', () => {
    const p: ItemTarget = { id: 4, x: 0, y: 0, z: 0, r: 0.5, h: 1.8 }; const d = def('can');
    const b = body(0.1, 5, 0); const hit = newItemHit(); let t = 0; while (hit.target < 0 && t < 60) { stepItem(b, d, envOf(open), [p], -1, hit); t++; }
    expect(hit.target).toBe(4); expect(hit.ny).toBe(1); expect(hit.y).toBeCloseTo(1.8, 5);
    const rider: ItemTarget = { id: 6, x: 0, y: 1.1, z: 0, r: 0.4, h: 1.2 }; const up = body(0.1, 0.3, 0, 0, 9, 0); const hu = newItemHit();   // a seated rider, hit from below
    for (let i = 0; i < 10 && hu.target < 0; i++) stepItem(up, d, envOf(open), [rider], -1, hu); expect(hu.target).toBe(6); expect(hu.ny).toBe(-1); expect(hu.y).toBeCloseTo(1.1, 5);
    const own = body(0.6, 1, 0, -8, 0, 0); const h1 = newItemHit();
    stepItem(own, d, envOf(open), [p], 4, h1); expect(h1.target).toBe(-1);               // the thrower: skipped
    const other = body(0.6, 1, 0, -8, 0, 0); stepItem(other, d, envOf(open), [p], 9, h1); expect(h1.target).toBe(4);
    const late = body(0.6, 1, 0, -8, 0, 0); late.age = CONFIG.items.pickupDelayTicks; stepItem(late, d, envOf(open), [p], 4, h1); expect(h1.target).toBe(4);
    const slow = body(0.6, 0.06, 0, -1, 0, 0); for (let i = 0; i < 20; i++) { stepItem(slow, d, envOf(open), [p], -1, h1); expect(h1.target).toBe(-1); }
  });
});

describe('itemStrike', () => {
  const C = CONFIG.can, s = newStrike(), CAN = ITEM_KINDS.indexOf('can'), KNIFE = ITEM_KINDS.indexOf('knife'), m = CONFIG.items.defs.can.mass;
  it('truth table across the thresholds', () => {
    const row = (v: number) => { const ok = itemStrike(CAN, m, v, 1.7, 1.7, 0, -1, s); return [ok, s.knock, s.wound, s.damageFrac > 0]; };
    expect(row(C.minSpeed - 0.01)).toEqual([false, false, 0, false]);
    expect(row((C.minSpeed + C.knockSpeed) / 2)).toEqual([true, false, 0, true]);
    expect(row(C.knockSpeed - 1e-9)).toEqual([true, false, 0, true]);
    expect(row(C.knockSpeed)).toEqual([true, true, 0, true]); expect(s.downTicks).toBe(CONFIG.move.down.minTicks);
    expect(row(C.bleedSpeed - 1e-9)).toEqual([true, true, 0, true]);
    expect(row(C.bleedSpeed)).toEqual([true, true, 1, true]);
    expect(row(500)).toEqual([true, true, 1, true]); expect(s.damageFrac).toBe(C.damageFrac);   // capped, and never a major wound
    for (const v of [4, 6, 9, 11, 14, 30, 300]) { itemStrike(CAN, m, v, 1.7, 1.7, 0, -1, s); expect(s.damageFrac).toBeLessThanOrEqual(C.damageFrac); }
    itemStrike(CAN, m, 20, 1.7, 1.7, 0.6, -0.8, s); expect(s.vx / s.vz).toBeCloseTo(0.6 / -0.8, 9);   // pushed along n
    expect(s.felt).toBeCloseTo((m / (m + charMass(1.7))) * 20 * (1 + CONFIG.strike.restitution), 12);
  });
  it('no effect on a target more than can.sizeRatioMax x the thrower', () => {
    for (const ht of HEIGHTS) {
      expect(itemStrike(CAN, m, 20, ht * C.sizeRatioMax, ht, 0, -1, s)).toBe(true);
      expect(itemStrike(CAN, m, 20, ht * C.sizeRatioMax * 1.001, ht, 0, -1, s)).toBe(false);
      expect([s.felt, s.knock, s.vx, s.vz, s.downTicks, s.damageFrac, s.wound, s.slow]).toEqual([0, false, 0, 0, 0, 0, 0, 0]);
      expect(itemStrike(KNIFE, 0.3, 26, ht * C.sizeRatioMax * 1.001, ht, 0, -1, s)).toBe(false);
    }
    expect(itemStrike(CAN, m, 16, 2.4, 0.1524, 0, -1, s)).toBe(false);   // six inches cannot topple a 2.4 m player with a can
  });
  it('the launch speed of a knock is capped at strike.maxDvFrac x playerSpeed: a dropped weapon on a six-inch player', () => {
    const W = ITEM_KINDS.indexOf('weapon'), mw = CONFIG.items.defs.weapon.mass, h = 0.1524;
    expect(itemStrike(W, mw, 20, h, h, 0.6, -0.8, s)).toBe(true); expect(s.knock).toBe(true); expect(s.felt).toBeGreaterThan(CONFIG.strike.maxDvFrac * playerSpeed(h));
    expect(Math.hypot(s.vx, s.vz)).toBeCloseTo(CONFIG.strike.maxDvFrac * playerSpeed(h), 12);
    expect(itemStrike(CAN, m, 12, 1.7, 1.7, 1, 0, s)).toBe(true); expect(s.knock).toBe(true); expect(Math.hypot(s.vx, s.vz)).toBeCloseTo(s.felt, 12);   // below the cap: the felt speed itself
  });
  it('knockdown and wound need a felt push of can.feltFrac x playerSpeed: same size yes, one kill bigger no (damage only)', () => {
    const o = newItemBody();
    for (const ht of HEIGHTS) {
      throwVelocity(ht, 0, 0, CONFIG.items.throw.speed, 0, 0, o); const d = def('can', sizeScale(ht)), v = Math.hypot(o.vx, o.vz);
      expect(itemStrike(CAN, d.mass, v, ht, ht, 0, -1, s)).toBe(true); expect(s.felt / playerSpeed(ht)).toBeGreaterThan(2 * C.feltFrac);   // same size: well clear of the gate
      if (ht < 1.7) continue;   // below 1.7 m the can does not shrink with its thrower: it is heavy for a small target, and knocks down up to sizeRatioMax
      for (const k of [2, 4]) {
        expect(itemStrike(CAN, d.mass, v, k * ht, ht, 0, -1, s)).toBe(true);
        expect([s.knock, s.wound, s.vx, s.vz], `thrower ${ht}, target ${k} x`).toEqual([false, 0, 0, 0]); expect(s.damageFrac).toBeGreaterThan(0); expect(s.felt / playerSpeed(k * ht)).toBeLessThan(C.feltFrac);
      }
    }
    throwVelocity(0.1524, 0, 0, CONFIG.items.throw.speed, 0, 0, o);
    expect(itemStrike(CAN, m, Math.hypot(o.vx, o.vz), 0.6096, 0.1524, 0, -1, s)).toBe(true); expect([s.knock, s.wound]).toEqual([true, 1]);  // a full-size can on a two-foot player
    expect(itemStrike(CAN, m, 20, 1.7, 1.7, 0, -1, s)).toBe(true); expect(s.felt).toBeGreaterThanOrEqual(C.feltFrac * playerSpeed(1.7));
    expect(itemStrike(CAN, m, 20, 1.7 * 1.9, 1.7, 0, -1, s)).toBe(true); expect(s.knock).toBe(false);
  });
  it('a can thrown by each size at its throw speed knocks a same-size target down; a knife only sets the wound', () => {
    const o = newItemBody();
    for (const h of HEIGHTS) {
      throwVelocity(h, 0, 0, CONFIG.items.throw.speed, 0, 0, o); const d = def('can', sizeScale(h));
      expect(itemStrike(CAN, d.mass, Math.hypot(o.vx, o.vz), h, h, 0, -1, s)).toBe(true); expect(s.knock, `h ${h}`).toBe(true); expect(s.wound).toBe(1);
      expect(itemStrike(KNIFE, 0.3, 30, h, h, 0, -1, s)).toBe(true);
      expect([s.knock, s.damageFrac, s.wound]).toEqual([false, 0, CONFIG.wounds.triggers.knife]);
    }
  });
});

describe('determinism and the allocation rule', () => {
  /** A weapon in the shop, picked up and thrown again whenever it rests; `rng` is the thrower's generator state. Returns the packed state after every tick. */
  function run(b: ItemBody, ticks: number, rng: { s: number }): number[][] {
    const d = def('weapon'); const sp = boise.getInterior(boise.buildings[1311]).spots[1]; const env = envOf(boise); const hit = newItemHit();
    const tgt: ItemTarget[] = [{ id: 0, x: sp[0] + 3, y: 0, z: sp[1], r: 0.5, h: 1.7 }]; const trace: number[][] = [];
    const r = () => { rng.s = (Math.imul(rng.s, 1664525) + 1013904223) >>> 0; return rng.s / 4294967296; };
    for (let t = 0; t < ticks; t++) {
      if (b.rest) { b.rest = false; b.restT = 0; throwVelocity(1.7, r() * 6.3, r() - 0.3, 12 + r() * 30, 0, 0, b); }
      stepItem(b, d, env, tgt, -1, hit); const p: number[] = []; packItem(b, p); trace.push(p);
    }
    return trace;
  }
  const start = () => { const sp = boise.getInterior(boise.buildings[1311]).spots[1]; return body(sp[0], 1.5, sp[1]); };
  it('two runs are bit-identical, and a run resumed from a packed state continues bit-identically', () => {
    const a = run(start(), 1500, { s: 99 }), b = run(start(), 1500, { s: 99 });
    for (let t = 0; t < a.length; t++) for (let i = 0; i < ITEM_N; i++) if (!Object.is(a[t][i], b[t][i])) throw new Error(`tick ${t} field ${i}`);
    const rng = { s: 99 }; const head = run(start(), 700, rng); const resumed = newItemBody(); unpackItem(resumed, head[699]);
    const tail = run(resumed, 800, rng);
    for (let t = 0; t < 800; t++) for (let i = 0; i < ITEM_N; i++) if (!Object.is(tail[t][i], a[700 + t][i])) throw new Error(`resumed tick ${t} field ${i}`);
    // every awake tick, restarted from its packed state in a fresh body, steps to exactly the next packed state
    const d = def('weapon'); const sp = boise.getInterior(boise.buildings[1311]).spots[1]; const tgt: ItemTarget[] = [{ id: 0, x: sp[0] + 3, y: 0, z: sp[1], r: 0.5, h: 1.7 }];
    let checked = 0;
    for (let t = 0; t + 1 < a.length; t++) {
      if (a[t][9] === 1) continue; const it = newItemBody(); unpackItem(it, a[t]); stepItem(it, d, envOf(boise), tgt, -1, newItemHit());
      const p: number[] = []; packItem(it, p); for (let i = 0; i < ITEM_N; i++) if (!Object.is(p[i], a[t + 1][i])) throw new Error(`restart at tick ${t} field ${i}`);
      checked++;
    }
    expect(checked).toBeGreaterThan(1000);
    expect(a.filter((r) => r[9] === 1).length).toBeGreaterThan(20); expect(a.filter((r) => r[9] === 0).length).toBeGreaterThan(500);   // it flew, bounced and rested, many times
  });
  it('the step code makes no object, array or closure per call', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/physics/item.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/(\w)\[\]/g, '$1s');   // a type like ItemTarget[] is not an array literal
    const body = src.slice(src.indexOf('function nearby('), src.indexOf('export function throwVelocity')); expect(body).toContain('export function stepItem');
    const bad: string[] = [];
    for (const re of [/\bnew /, /\[\]/, /=>\s*\{/, /\.(map|filter|slice|concat|push|sort|forEach|some)\(/, /\{ *\w+: /, /\.\.\./]) if (re.test(body)) bad.push(String(re));
    expect(bad).toEqual([]);
  });
});
