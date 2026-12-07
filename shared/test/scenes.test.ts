/**
 * The proving ground and the scene definitions (shared/src/scenes.ts). This file owns the proof that
 *  - the map built in code is the same bytes on every call (a recorded hash), loads as a World without a file and has
 *    every feature where its doc comment says;
 *  - every scene is valid data whose cast stands on open ground at its size;
 *  - every `expect` is true of TODAY's simulation: `replay` drives the held inputs through the shared step functions
 *    (stepVehicle, stepPlayer) by the rules in sceneDef's doc comment, without a server.
 * The replay has no health and no combat, so `alive`, `fire` and the light switches are NOT checked here: they belong
 * to the server's scene runner.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONFIG, DT, World, SCENE_IDS, VEHICLE_KINDS, ITEM_KINDS, buildProvingGround, sceneDef, stepPlayer, stepVehicle, emptyInput, heightForKills, playerRadius, playerSpeed,
  type Building, type MapData, type Nearby, type SceneDef, type SceneId, type SceneStep, type InputCmd, type MoveState, type VehState,
} from '@dr/shared';

type Hold = Extract<SceneStep, { inp: unknown }>;
type Check = Extract<SceneStep, { expect: unknown }>;
type Dbg = Extract<SceneStep, { c: unknown }>;

const boise = new World(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const map = buildProvingGround(); const pg = new World(map);
const worldOf = (def: SceneDef) => (def.map === 'boise' ? boise : pg);
const near = (): Nearby => ({ b: [], c: [], t: [] });
const fnv = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); };
/** FNV-1a of JSON.stringify(buildProvingGround()). It changes only when the layout is changed on purpose, and then every recorded expect of the scenes on this map has to be recorded again. */
const PROVING_HASH = 'de8d73dd';
const [WALL, DECK, PYLON, TOWER, SHOP, BAR] = [0, 1, 2, 3, 4, 5]; // building ids, in the order of the doc comment

/** Nothing above the spot: no roof, parked car or tree top between it and the sky. */
const openSky = (w: World, x: number, z: number) => w.buildingAt(x, z) === null && w.groundBelow(x, 2000, z) === w.surfaceHeight(x, z);
/** A circle stands at (x, z) without the world pushing it: outside every solid and inside the world's edge. */
const stands = (w: World, x: number, z: number, r: number, h: number, vehicle = false) => !w.collideCircle({ x, z }, r, h, { vehicle });
/** Distance from a point to a taxi's centre line (the line its three bumper circles sit on). */
const toTaxi = (v: VehState, x: number, z: number) => { const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw); const t = Math.max(-1.45, Math.min(1.45, (x - v.x) * fx + (z - v.z) * fz)); return Math.hypot(x - v.x - fx * t, z - v.z - fz * t); };

describe('buildProvingGround', () => {
  it('returns the same bytes on every call, in a fresh object', () => {
    const a = buildProvingGround(), b = buildProvingGround();
    expect(a).toEqual(b); expect(a).not.toBe(b); expect(a.buildings[0].p).not.toBe(b.buildings[0].p);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b)); expect(fnv(JSON.stringify(a))).toBe(PROVING_HASH);
    const numbers = (v: unknown, out: number[] = []): number[] => { if (typeof v === 'number') out.push(v); else if (v && typeof v === 'object') for (const q of Object.values(v)) numbers(q, out); return out; };
    const all = numbers(a); expect(all.length).toBeGreaterThan(500);
    for (const n of all) { expect(Number.isFinite(n)).toBe(true); expect(Object.is(n, -0)).toBe(false); } // JSON would turn a negative zero into another map
  });
  it('builds and loads in a few milliseconds', () => {
    const ms: number[] = []; for (let i = 0; i < 21; i++) { const t0 = performance.now(); new World(buildProvingGround()); ms.push(performance.now() - t0); }
    expect(ms.sort((x, y) => x - y)[10]).toBeLessThan(5); // the median, so one slow run on a busy machine does not fail the suite
  });
  it('loads as a World: six buildings, six cars, ten trees, six surface features, all inside the disc', () => {
    expect(pg.radius).toBe(400); expect(pg.cars.length).toBe(6); expect(pg.trees.length).toBe(10); expect(pg.surf.length).toBe(6);
    expect(pg.buildings.map((b) => [b.name, b.h, b.cat, !!b.doorEdges])).toEqual([['Crash Wall', 6, 'industrial', false], ['Landing Deck', 12, 'industrial', false],
      ['Pylon Block', 40, 'office', false], ['Win Tower', 392, 'office', false], ['Pit Shop', 5, 'retail', true], ['Pit Bar', 5, 'restaurant', true]]);
    const t = map.meta.tallest; expect(t.i).toBe(TOWER); expect(map.buildings[t.i]).toMatchObject({ h: t.h, n: t.n }); expect(Math.max(...map.buildings.map((b) => b.h))).toBe(392); expect(pg.tallest).toBe(392);
    const inside = (p: number[]) => { for (let i = 0; i < p.length; i += 2) expect(Math.hypot(p[i], p[i + 1])).toBeLessThan(400); };
    for (const b of map.buildings) inside(b.p); for (const r of map.roads) inside(r.p); for (const a of map.areas) inside(a.p); for (const q of [...map.cars, ...map.trees, ...map.spawns]) inside(q.slice(0, 2));
    for (const b of pg.buildings) expect(b.area).toBeGreaterThan(30); // no degenerate outline
  });
  it('has eight spawn points on Pit Road, facing north, each with room for a taxi', () => {
    expect(map.spawns.length).toBe(8);
    map.spawns.forEach(([x, z, a], i) => {
      expect([x, z]).toEqual([-105 + 30 * i, 350]); expect(Math.sin(a)).toBe(-1); expect(Math.cos(a)).toBeCloseTo(0, 12); // direction of travel (cos, sin) in (x, z)
      expect(openSky(pg, x, z)).toBe(true); expect(stands(pg, x, z, 2.4, CONFIG.vehicle.height, true)).toBe(true);
    });
  });
});

describe('proving ground: surface features (surfaceHeight)', () => {
  it('the kerb pad is 0.15 m high, 6 m wide (x 1..7) and 10 m long (z 95..105)', () => {
    for (const [x, z] of [[4, 100], [1, 100], [7, 100], [4, 95], [4, 105], [1, 95], [7, 105]]) expect(pg.surfaceHeight(x, z)).toBe(0.15);
    for (const [x, z] of [[0.9, 100], [7.1, 100], [4, 94.9], [4, 105.1]]) expect(pg.surfaceHeight(x, z)).toBe(0);
  });
  it('three speed bumps at z = 60, 40, 20: 0.10 m at the crest, a parabola 1.2 m long, 7 m wide', () => {
    for (const z of [60, 40, 20]) {
      expect(pg.surfaceHeight(4, z)).toBe(0.1); expect(pg.surfaceHeight(4, z + 0.3)).toBeCloseTo(0.075, 9); expect(pg.surfaceHeight(4, z - 0.3)).toBeCloseTo(0.075, 9);
      expect(pg.surfaceHeight(4, z + 0.61)).toBe(0); expect(pg.surfaceHeight(4, z - 0.61)).toBe(0);
      expect(pg.surfaceHeight(0.5, z)).toBe(0.1); expect(pg.surfaceHeight(7.5, z)).toBe(0.1); expect(pg.surfaceHeight(0.4, z)).toBe(0); expect(pg.surfaceHeight(7.6, z)).toBe(0);
    }
    expect(pg.surfaceHeight(4, 50)).toBe(0); // flat between them
  });
  it('the ramp rises northwards from 0 m at z = -34 to 1 m at z = -46 and ends in a drop', () => {
    expect(pg.surfaceHeight(4, -33.9)).toBe(0); expect(pg.surfaceHeight(4, -34)).toBeCloseTo(0, 9); expect(pg.surfaceHeight(4, -37)).toBeCloseTo(0.25, 9);
    expect(pg.surfaceHeight(4, -40)).toBeCloseTo(0.5, 9); expect(pg.surfaceHeight(4, -46)).toBeCloseTo(1, 9); expect(pg.surfaceHeight(4, -46.1)).toBe(0);
    let last = -1; for (let z = -34; z >= -46; z -= 0.5) { const y = pg.surfaceHeight(4, z); expect(y).toBeGreaterThan(last); last = y; }
    expect(pg.surfaceHeight(1.6, -40)).toBeCloseTo(0.5, 9); expect(pg.surfaceHeight(6.4, -40)).toBeCloseTo(0.5, 9); expect(pg.surfaceHeight(1.4, -40)).toBe(0); expect(pg.surfaceHeight(6.6, -40)).toBe(0); // 5 m wide
    for (let z = -47; z >= -150; z -= 1) { expect(pg.surfaceHeight(4, z)).toBe(0); expect(openSky(pg, 4, z)).toBe(true); } // nothing solid beyond the jump
  });
  it('the helipad is a 0.2 m pad 16 m square at (160, 110)', () => {
    for (const [x, z] of [[160, 110], [152, 102], [168, 118]]) expect(pg.surfaceHeight(x, z)).toBe(0.2);
    for (const [x, z] of [[151.9, 110], [168.1, 110], [160, 101.9], [160, 118.1]]) expect(pg.surfaceHeight(x, z)).toBe(0);
    expect(pg.groundBelow(160, 50, 110)).toBe(0.2); expect(stands(pg, 160, 110, CONFIG.heli.rotorR, 3, true)).toBe(true);
  });
  it('the west lane of the Main Straight (x = -4) and Pit Exit are flat and open for 500 m', () => {
    for (let z = 350; z >= -150; z -= 1) { expect(pg.surfaceHeight(-4, z)).toBe(0); expect(openSky(pg, -4, z)).toBe(true); expect(stands(pg, -4, z, 2.4, CONFIG.vehicle.height, true)).toBe(true); }
  });
  it('every lane feature lies across the east lane, in the order the doc comment gives going north', () => {
    const lane = pg.surf.slice(0, 5); expect(lane.map((f) => f.kind)).toEqual([0, 1, 1, 1, 2]); expect(lane.map((f) => f.z)).toEqual([100, 60, 40, 20, -40]);
    for (const f of lane) { expect(f.x).toBe(4); expect(pg.surfaceHeight(4, f.z)).toBeGreaterThan(0); expect(pg.surfaceHeight(-0.1, f.z)).toBe(0); }
  });
});

describe('proving ground: solids (groundBelow, collideCircle, gather)', () => {
  it('groundBelow finds each roof, the car roofs, the tree tops and the features', () => {
    for (const b of pg.buildings) { expect(pg.groundBelow(b.cx, b.h + 5, b.cz)).toBeCloseTo(b.h, 9); expect(pg.groundBelow(b.cx, b.h + 5, b.cz, new Set([b.id]))).toBe(0); }
    expect(pg.buildings.map((b) => pg.groundBelow(b.cx, 1000, b.cz))).toEqual([6, 12, 40, 392, 5, 5]);
    for (const b of pg.buildings) expect(pg.buildingAt(b.cx, b.cz)?.id).toBe(b.id);
    expect(pg.groundBelow(160, 50, 0)).toBe(12); expect(pg.groundBelow(160, 50, 21)).toBe(0); // the Landing Deck: 40 m square around (160, 0)
    for (const c of pg.cars) expect(pg.groundBelow(c.x, 10, c.z)).toBeCloseTo(1.45, 9);
    for (const t of pg.trees) expect(pg.groundBelow(t.x, 50, t.z)).toBeCloseTo(3, 9);
    expect(pg.groundBelow(4, 10, -40)).toBeCloseTo(0.5, 9); expect(pg.groundBelow(4, 10, 100)).toBe(0.15); expect(pg.groundBelow(-4, 10, 100)).toBe(0);
  });
  it('the Crash Wall stops a circle from either side and is one metre thick', () => {
    const wall = pg.buildings[WALL]; expect([wall.minX, wall.maxX, wall.minZ, wall.maxZ]).toEqual([20, 60, -121, -120]);
    const r = playerRadius(2.4);
    const south = { x: 40, z: -119.8 }; expect(pg.collideCircle(south, r, 2.4)).toBe(true); expect(south.x).toBe(40); expect(south.z).toBeCloseTo(-120 + r, 9);
    const north = { x: 40, z: -121.2 }; expect(pg.collideCircle(north, r, 2.4)).toBe(true); expect(north.z).toBeCloseTo(-121 - r, 9);
    const inside = { x: 40, z: -120.3 }; expect(pg.collideCircle(inside, r, 2.4)).toBe(true); expect(inside.z).toBeCloseTo(-120 + r + 0.001, 9); // out through the nearer face
    const bumper = { x: 40, z: -119.5 }; expect(pg.collideCircle(bumper, 0.95, CONFIG.vehicle.height, { vehicle: true })).toBe(true); expect(bumper.z).toBeCloseTo(-119.05, 9);
    expect(stands(pg, 40, -118, r, 2.4)).toBe(true); expect(stands(pg, 19, -120.5, 0.5, 2.4)).toBe(true); // clear of it, and round its west end
  });
  it('only a body taller than a building flattens it in a rampage', () => {
    const at = (x: number, z: number, h: number) => { const pos = { x, z }; const hits: number[] = []; const moved = pg.collideCircle(pos, playerRadius(h), h, { rampage: true, hits }); return { moved, hits }; };
    expect(at(160, -90, heightForKills(8))).toEqual({ moved: true, hits: [] });        // 39 m against the 40 m Pylon Block: pushed back
    expect(at(160, -90, heightForKills(9))).toEqual({ moved: false, hits: [PYLON] });  // 78 m: through it
    expect(at(40, -115, heightForKills(8))).toEqual({ moved: false, hits: [WALL] });
    expect(at(-200, -60, heightForKills(11))).toEqual({ moved: true, hits: [] });      // nothing a Boise match can grow flattens the Win Tower
  });
  it('the line of parked cars lies broadside across Crash Lane with no gap a car fits through', () => {
    expect(pg.cars.map((c) => [c.x, c.z])).toEqual([[27.5, -60], [32.5, -60], [37.5, -60], [42.5, -60], [47.5, -60], [52.5, -60]]);
    for (const c of pg.cars) { expect(c.ux).toBe(1); expect(c.uz).toBe(0); } // long axis east-west
    const b = { x: 37.5, z: -59.5 }; expect(pg.collideCircle(b, 0.95, CONFIG.vehicle.height, { vehicle: true })).toBe(true); expect(b.z).toBeCloseTo(-60 + 0.92 + 0.95, 9);
    for (let x = 25.5; x <= 54.5; x += 0.25) expect(stands(pg, x, -60, 0.95, CONFIG.vehicle.height, true)).toBe(false);
    expect(stands(pg, 37.5, -60, playerRadius(0.1524), 0.1524)).toBe(true);  // six inches tall: under the car
    expect(stands(pg, 37.5, -60, playerRadius(2.4), 2.4)).toBe(false);
    expect(pg.buildings[WALL].maxZ - pg.cars[0].z).toBe(-60); // the wall is 60 m behind them
  });
  it('the slalom trees are posts for cars and people, and nothing to a giant', () => {
    expect(pg.trees.map((t) => [t.x, t.z, t.h])).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => [-40, 81 - 18 * i, 5]));
    for (const t of pg.trees) {
      const r = playerRadius(2.4); const p = { x: t.x + 0.2, z: t.z }; expect(pg.collideCircle(p, r, 2.4)).toBe(true); expect(p.x).toBeCloseTo(t.x + r + 0.3, 9); expect(p.z).toBe(t.z);
      const v = { x: t.x - 0.5, z: t.z }; expect(pg.collideCircle(v, 0.95, CONFIG.vehicle.height, { vehicle: true })).toBe(true); expect(v.x).toBeCloseTo(t.x - 1.25, 9);
      expect(stands(pg, t.x + 0.2, t.z, playerRadius(39), 39)).toBe(true);
      expect(stands(pg, t.x + 2.3, t.z, 0.95, CONFIG.vehicle.height, true)).toBe(true); expect(stands(pg, t.x - 2.3, t.z, 0.95, CONFIG.vehicle.height, true)).toBe(true); // the slalom gates
    }
  });
  it('gather returns sorted, unique candidates and everything that is really there', () => {
    const all = pg.gather(-400, -400, 400, 400, near());
    expect(all).toEqual({ b: [0, 1, 2, 3, 4, 5], c: [0, 1, 2, 3, 4, 5], t: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] }); // the Win Tower spans four grid cells and is listed once
    const out = near();
    for (const b of pg.buildings) expect(pg.gather(b.cx - 1, b.cz - 1, b.cx + 1, b.cz + 1, out).b).toContain(b.id);
    expect(pg.gather(25, -62, 55, -58, out).c).toEqual([0, 1, 2, 3, 4, 5]); expect(out.t).toEqual([]);
    expect(pg.gather(-41, -82, -39, 82, out).t).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]); expect(out.c).toEqual([]); // the output arrays are cleared between calls
    expect(pg.gather(-10, 200, 10, 300, out)).toEqual({ b: [], c: [], t: [] }); // Pit Exit
  });
  it('the arena is empty within 115 m of (0, -270): room for a 392 m character', () => {
    const tmp = { e: 0, x: 0, z: 0, s: 0 };
    for (const b of pg.buildings) expect(pg.closestOnOutline(b, 0, -270, tmp)).toBeGreaterThan(115);
    for (const c of pg.cars) expect(Math.hypot(c.x, c.z + 270)).toBeGreaterThan(118); for (const t of pg.trees) expect(Math.hypot(t.x, t.z + 270)).toBeGreaterThan(116);
    expect(playerRadius(392)).toBeLessThan(115); expect(270 + playerRadius(392)).toBeLessThan(pg.radius);
    expect(stands(pg, 0, -270, playerRadius(392), 392)).toBe(true);
    for (let a = 0; a < 48; a++) { const x = 114 * Math.cos(a * Math.PI / 24), z = -270 + 114 * Math.sin(a * Math.PI / 24); expect(openSky(pg, x, z)).toBe(true); expect(pg.surfaceHeight(x, z)).toBe(0); }
  });
  it('the Pit Shop and the Pit Bar are enterable, door in the north wall towards Pit Road, with a counter inside', () => {
    for (const [id, x, kind] of [[SHOP, -60, 'retail'], [BAR, 60, 'restaurant']] as [number, number, string][]) {
      const b = pg.buildings[id]; const it = pg.getInterior(b);
      expect(it.kind).toBe(kind); expect(it.doors.length).toBe(1); expect(it.doors[0]).toMatchObject({ edge: 0, x, z: 362, nx: 0, nz: -1 });
      expect(it.boxes.some((q) => q.kind === 'counter')).toBe(true); expect(it.spots.length).toBeGreaterThan(0);
      expect(pg.isEnterable(b, 1.2)).toBe(true);
      expect(stands(pg, x, 362, playerRadius(1.2), 1.2)).toBe(true);   // through the door
      expect(stands(pg, x + 5, 362, playerRadius(1.2), 1.2)).toBe(false); // not through the wall beside it
      expect(pg.lineOfSight(x, 1, 350, x, 1, 364)).toBe(true);         // and visible from Pit Road
    }
  });
});

describe('sceneDef', () => {
  it('defines every id in SCENE_IDS, as a fresh and equal object each time', () => {
    expect(SCENE_IDS).toEqual(['gfx-bench', 'phys-bench', 'veh-course', 'flight-school', 'air-vs-giant', 'slice']);
    for (const id of SCENE_IDS) {
      const a = sceneDef(id), b = sceneDef(id);
      expect(a.id).toBe(id); expect(a.title.length).toBeGreaterThan(5); expect(a).toEqual(b); expect(a).not.toBe(b); expect(a.steps).not.toBe(b.steps); expect(a.players[0]).not.toBe(b.players[0]);
      expect(JSON.parse(JSON.stringify(a))).toEqual(a); // plain data: it goes to the desktop app and the capture tools as JSON
    }
    expect(new Set(SCENE_IDS.map((id) => sceneDef(id).seed)).size).toBe(SCENE_IDS.length);
    expect(SCENE_IDS.map((id) => sceneDef(id).map)).toEqual(['boise', 'proving', 'proving', 'proving', 'proving', 'boise']);
  });
  it('rejects an unknown id, also one that names something every object has', () => {
    for (const id of ['', 'nope', 'GFX-BENCH', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) expect(() => sceneDef(id as SceneId)).toThrow('unknown scene id');
  });
  it('every definition is valid data: slots, seats, kinds and steps are in range and in tick order', () => {
    const seats = (kind: number) => (VEHICLE_KINDS[kind] === 'heli' ? CONFIG.heli : CONFIG.vehicles[VEHICLE_KINDS[kind] as 'taxi' | 'car' | 'moto']);
    for (const id of SCENE_IDS) {
      const def = sceneDef(id); const n = def.players.length;
      expect(n).toBeGreaterThanOrEqual(CONFIG.scenes.minPlayers); expect(n).toBeLessThanOrEqual(CONFIG.maxPlayers); expect(def.players[0].bot ?? 0).toBe(0); // slot 0 is the host
      expect(Number.isInteger(def.ticks) && def.ticks > 0).toBe(true); expect(Number.isInteger(def.seed) && def.seed > 0).toBe(true);
      if (def.ambient !== undefined) { expect(def.ambient).toBeGreaterThanOrEqual(0); expect(def.ambient).toBeLessThanOrEqual(1); }
      for (const v of def.vehicles) expect(VEHICLE_KINDS[v.kind]).toBeDefined(); for (const i of def.items) expect(ITEM_KINDS[i.kind]).toBeDefined();
      const taken = new Set<string>();
      for (const p of def.players) {
        expect(Number.isInteger(p.kills ?? 0) && (p.kills ?? 0) >= 0).toBe(true); if (!p.seat) continue;
        const v = def.vehicles[p.seat[0]]; expect(v).toBeDefined(); expect(p.seat[1]).toBeLessThan(seats(v.kind).seats.length);
        expect(heightForKills(p.kills ?? 0)).toBeLessThanOrEqual(seats(v.kind).maxOccupantHeight);
        expect([p.x, p.z, p.yaw]).toEqual([v.x, v.z, v.yaw]); expect(taken.has(String(p.seat))).toBe(false); taken.add(String(p.seat)); // at its vehicle's pose, one body per seat
      }
      expect(def.steps.length).toBeGreaterThan(0);
      def.steps.forEach((s, i) => {
        expect(Number.isInteger(s.at) && s.at >= 0 && s.at <= def.ticks).toBe(true); if (i) expect(s.at).toBeGreaterThanOrEqual(def.steps[i - 1].at);
        expect(Number.isInteger(s.who) && s.who >= 0 && s.who < n).toBe(true);
        expect(['c', 'inp', 'act', 'fire', 'expect'].filter((k) => k in s).length).toBe(1);
        if ('inp' in s) { expect(Number.isInteger(s.ticks) && s.ticks > 0).toBe(true); expect(s.at + s.ticks).toBeLessThanOrEqual(def.ticks); expect('seq' in s.inp).toBe(false); }
        if ('expect' in s) { expect(s.expect.r).toBeGreaterThan(0); expect(Math.hypot(s.expect.x, s.expect.z)).toBeLessThan(worldOf(def).radius); }
      });
      expect(def.steps.some((s) => 'expect' in s)).toBe(true); // every scene ends in something that can fail
    }
    expect(sceneDef('phys-bench').ticks).toBe(CONFIG.bench.physTicks);
  });
});

describe('scene casts stand on open ground', () => {
  // the contract sizes (0.1524, 2.4, 39 and 392 m) by the kill count whose ladder height is that class; a scene asks for a size through `kills`
  const CLASS = new Map([[0, 0.1524], [4, 2.4], [8, 39], [11, 392]]);
  it('the growth ladder meets the contract sizes where the map says', () => {
    expect(heightForKills(0)).toBe(0.1524); expect(heightForKills(4)).toBeCloseTo(2.4, 1); expect(heightForKills(8)).toBeCloseTo(39, 1);
    expect(heightForKills(11)).toBeLessThan(392); expect(heightForKills(12)).toBeGreaterThan(392); // 312 m is the tallest body that is still playing when 392 m wins
  });
  it('every player and vehicle of every scene starts clear of every solid, at its own height and at its contract height', () => {
    const used = new Set<number>();
    for (const id of SCENE_IDS) {
      const def = sceneDef(id); const w = worldOf(def); const where = (i: number) => `${id} slot ${i}`;
      def.players.forEach((p, i) => {
        const k = p.kills ?? 0; const sizes = [heightForKills(k)]; const c = CLASS.get(k); if (c !== undefined) { sizes.push(c); used.add(c); }
        expect(openSky(w, p.x, p.z), where(i)).toBe(true);
        for (const h of sizes) expect(stands(w, p.x, p.z, playerRadius(h), h), `${where(i)} at ${h} m`).toBe(true);
      });
      def.vehicles.forEach((v, i) => {
        const heli = VEHICLE_KINDS[v.kind] === 'heli';
        expect(openSky(w, v.x, v.z), `${id} vehicle ${i}`).toBe(true);
        expect(stands(w, v.x, v.z, heli ? CONFIG.heli.rotorR : 2.4, CONFIG.vehicle.height, true), `${id} vehicle ${i}`).toBe(true); // 2.4 m: the circle round a taxi's three bumpers, whatever its yaw
        if (heli) expect(w.groundBelow(v.x, CONFIG.deploy.heliVertical, v.z)).toBe(w.surfaceHeight(v.x, v.z));
      });
      for (const it of def.items) { expect(openSky(w, it.x, it.z), `${id} item`).toBe(true); expect(stands(w, it.x, it.z, 0.5, 1, true)).toBe(true); }
    }
    expect([...used].sort((a, b) => a - b)).toEqual([0.1524, 2.4, 39, 392]);
    expect(sceneDef('phys-bench').players.map((p) => p.kills)).toEqual([0, 4, 8, 11]); // the physics benchmark runs all four at once
  });
  it('a taxi placed at its start pose does not move until it is driven', () => {
    for (const id of SCENE_IDS) {
      const def = sceneDef(id); const w = worldOf(def);
      for (const v of def.vehicles) { if (VEHICLE_KINDS[v.kind] !== 'taxi') continue; const s: VehState = { x: v.x, z: v.z, yaw: v.yaw, speed: 0, engine: true }; stepVehicle(s, emptyInput(1), DT, w, new Set()); expect(s).toEqual({ x: v.x, z: v.z, yaw: v.yaw, speed: 0, engine: true }); }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The replay: a scene played with the shared step functions alone.

interface Seen { step: number; who: number; x: number; z: number; speed: number; why: string } // why: '' when the expect held
type Body = MoveState & { pitch: number; veh: number }; // veh: index of the taxi this body drives, -1 on foot
/**
 * Plays a scene by the rules in sceneDef's doc comment and judges every `expect` (position, maxSpeed, minY; not `alive`).
 * It models what today's six definitions use, the way the server does it: `grow`; `tp` (out of the vehicle, then pushed
 * out of solids); `exit` (to the driver's side); held inputs; a taxi that coasts once its driver has left; buildings
 * flattened in a rampage. Anything else throws, so a definition that starts using a new kind of step cannot pass
 * here unnoticed. `each` sees the vehicles and the bodies after every tick.
 */
function replay(def: SceneDef, world: World, each?: (veh: (VehState | null)[], pl: Body[]) => void): { seen: Seen[]; destroyed: Set<number> } {
  const destroyed = new Set<number>(); const seen: Seen[] = []; const hits: number[] = [];
  const veh = def.vehicles.map((v): VehState | null => (VEHICLE_KINDS[v.kind] === 'taxi' ? { x: v.x, z: v.z, yaw: v.yaw, speed: 0, engine: true } : null)); // the other kinds cannot be built yet: their crew starts on foot
  const pl = def.players.map((p): Body => {
    if (p.seat && p.seat[1] !== 0 && veh[p.seat[0]]) throw new Error('the replay cannot model a passenger');
    return { x: p.x, z: p.z, yaw: p.yaw, pitch: 0, h: heightForKills(p.kills ?? 0), cover: null, rampage: false, peek: 0, moving: 0, veh: p.seat && veh[p.seat[0]] ? p.seat[0] : -1 };
  });
  const settle = (p: Body, x: number, z: number) => { const pos = { x, z }; world.collideCircle(pos, playerRadius(p.h), p.h, { destroyed }); p.x = pos.x; p.z = pos.z; p.cover = null; };
  const exit = (p: Body) => { const v = veh[p.veh]; if (!v) return; const d = 1.25 + playerRadius(p.h); p.veh = -1; p.yaw = v.yaw; settle(p, v.x - Math.cos(v.yaw) * d, v.z + Math.sin(v.yaw) * d); };
  for (let t = 0; t <= def.ticks; t++) {
    def.steps.forEach((s, step) => {
      if (s.at !== t) return; const p = pl[s.who];
      if ('c' in s) {
        if (s.c === 'grow') p.h = heightForKills(s.a ?? 0);
        else if (s.c === 'tp') { exit(p); settle(p, s.a ?? 0, s.b ?? 0); }
        else throw new Error(`the replay cannot model dbg ${s.c}`);
      } else if ('act' in s) {
        if (s.act === 'exit') exit(p); else if (s.act !== 'lights' && s.act !== 'flash') throw new Error(`the replay cannot model act ${s.act}`);
      } else if ('expect' in s) {
        const e = s.expect; const v = veh[p.veh] ?? null; const q = e.veh ? v : p; let why = '';
        const speed = v ? Math.abs(v.speed) : p.moving * playerSpeed(p.h);
        if (!q) why = 'not in a vehicle';
        else if (!(Math.hypot(q.x - e.x, q.z - e.z) <= e.r)) why = `${Math.hypot(q.x - e.x, q.z - e.z).toFixed(2)} m from the mark`;
        else if (e.maxSpeed !== undefined && speed > e.maxSpeed) why = `moving at ${speed.toFixed(2)} m/s`;
        else if (e.minY !== undefined && e.minY > world.surfaceHeight(q.x, q.z)) why = 'on the ground'; // nothing leaves the ground in today's simulation
        seen.push({ step, who: s.who, x: q ? q.x : NaN, z: q ? q.z : NaN, speed, why });
      }
    });
    if (t === def.ticks) break;
    pl.forEach((p, who) => {
      let cur: Hold | null = null; for (const s of def.steps) if ('inp' in s && s.who === who && s.at <= t) cur = s; // the latest step that has started
      const inp: InputCmd = { ...emptyInput(t + 1), yaw: p.yaw, pitch: p.pitch, ...(cur && t < cur.at + cur.ticks ? cur.inp : {}) };
      p.pitch = inp.pitch; const v = veh[p.veh];
      if (v) { stepVehicle(v, inp, DT, world, destroyed); p.x = v.x; p.z = v.z; p.yaw = inp.yaw; }
      else { hits.length = 0; stepPlayer(p, inp, DT, world, destroyed, hits); for (const b of hits) destroyed.add(b); }
    });
    veh.forEach((v, i) => { if (v && !pl.some((p) => p.veh === i) && Math.abs(v.speed) > 0.01) stepVehicle(v, emptyInput(), DT, world, destroyed); });
    each?.(veh, pl);
  }
  return { seen, destroyed };
}
const failures = (def: SceneDef) => replay(def, worldOf(def)).seen.filter((s) => s.why).map((s) => `${def.id} step ${s.step} (slot ${s.who}): ${s.why}, at (${s.x.toFixed(2)}, ${s.z.toFixed(2)})`);
const checks = (def: SceneDef, who: number) => def.steps.filter((s): s is Check => 'expect' in s && s.who === who);

describe('scene expects are true of today\'s simulation (replayed with the shared step functions)', () => {
  // the replay is v1 (stepPlayer, stepVehicle), so the definitions are those of every switch off (sceneDef reads CONFIG.features.chassis); the server runs them with the switches on (server/test/scenes.test.ts)
  const features = { ...CONFIG.features };
  beforeEach(() => { for (const k of Object.keys(CONFIG.features) as (keyof typeof CONFIG.features)[]) CONFIG.features[k] = false; });
  afterEach(() => { Object.assign(CONFIG.features, features); });
  it.each(SCENE_IDS.map((id) => [id]))('%s: every expect holds, also for a runner that checks one tick later', (id) => {
    const def = sceneDef(id); const { seen } = replay(def, worldOf(def));
    expect(seen.length).toBe(def.steps.filter((s) => 'expect' in s).length); expect(seen.length).toBeGreaterThan(0);
    expect(failures(def)).toEqual([]);
    // sceneDef promises this, so that an off-by-one between two runners is not a failed scene (the sort is stable: a late check still comes before the steps of its new tick)
    const late = sceneDef(id); for (const s of late.steps) if ('expect' in s && s.at < late.ticks) s.at += 1; late.steps.sort((a, b) => a.at - b.at);
    expect(failures(late)).toEqual([]);
  });
  it('the replay can fail: a moved mark, a speed limit, a height and an unknown step are all caught', () => {
    const moved = sceneDef('veh-course'); checks(moved, 3)[1].expect.z += 20; expect(failures(moved).length).toBe(1); expect(failures(moved)[0]).toContain('20.0');
    const fast = sceneDef('veh-course'); checks(fast, 0)[0].expect.maxSpeed = 5; expect(failures(fast)[0]).toContain('moving at');
    const high = sceneDef('veh-course'); checks(high, 0)[2].expect.minY = 1.5; expect(failures(high)[0]).toContain('on the ground');
    const walk = sceneDef('phys-bench'); checks(walk, 1)[0].expect.z -= 1; expect(failures(walk)[0]).toContain('slot 1');
    const seat = sceneDef('flight-school'); checks(seat, 0)[0].expect.veh = true; expect(failures(seat)[0]).toContain('not in a vehicle');
    const odd = sceneDef('slice'); odd.steps.unshift({ at: 0, who: 0, c: 'veh', a: 1 }); expect(() => replay(odd, boise)).toThrow('cannot model dbg veh');
  });

  it('phys-bench: the four sizes are stopped at the same place in the first and the last cycle, and nothing is flattened', () => {
    const def = sceneDef('phys-bench'); const { seen, destroyed } = replay(def, pg);
    expect(def.players.map((p) => heightForKills(p.kills ?? 0))).toEqual([0, 4, 8, 11].map(heightForKills));
    for (let who = 0; who < 4; who++) {
      const mine = seen.filter((s) => s.who === who); expect(mine.length).toBe(2);
      expect(mine[1].x).toBeCloseTo(mine[0].x, 9); expect(mine[1].z).toBeCloseTo(mine[0].z, 9); // no creep over 60 s of shuttling
    }
    const r = (k: number) => playerRadius(heightForKills(k)); const z = (who: number) => seen.find((s) => s.who === who)!.z;
    expect(z(0)).toBeCloseTo(-120 + r(0), 6); expect(z(1)).toBeCloseTo(-120 + r(4), 6);  // against the south face of the Crash Wall
    expect(z(2)).toBeCloseTo(-95 + r(8), 6);                                             // against the Pylon Block, rampage held
    expect(z(3)).toBeCloseTo(-(400 - r(11)), 6);                                         // against the edge of the world
    expect(destroyed.size).toBe(0);
    const hold = def.steps.find((s): s is Hold => 'inp' in s && s.who === 2)!; expect(hold.inp.rampage).toBe(true); expect(heightForKills(8)).toBeGreaterThanOrEqual(CONFIG.rampage.minHeight);
    expect(def.vehicles.map((v) => VEHICLE_KINDS[v.kind])).toEqual(['car', 'moto', 'heli']); expect(def.items.map((i) => ITEM_KINDS[i.kind])).toEqual(['can', 'can', 'can', 'knife', 'weapon', 'cash', 'pack', 'crate']);
  });

  it('veh-course: the four taxis do what the doc comment says', () => {
    const def = sceneDef('veh-course'); const crossed = new Set<number>(); const side: number[] = []; let lastZ = 150, gap = 1e9, top = 0, cleanTop = 0, crash = 0;
    const { seen } = replay(def, pg, (veh) => {
      const [feature, slalom, crasher, clean] = veh as VehState[];
      pg.surf.forEach((f, i) => { const dx = feature.x - f.x, dz = feature.z - f.z; if (Math.abs(dx * f.ux + dz * f.uz) <= f.hu && Math.abs(dz * f.ux - dx * f.uz) <= f.hv) crossed.add(i); }); // its centre is inside the footprint
      top = Math.max(top, pg.surfaceHeight(feature.x, feature.z));
      pg.trees.forEach((t, k) => { gap = Math.min(gap, toTaxi(slalom, t.x, t.z)); if (lastZ > t.z && slalom.z <= t.z) side[k] = slalom.x - t.x; }); lastZ = slalom.z;
      crash = Math.max(crash, crasher.speed); cleanTop = Math.max(cleanTop, clean.speed); expect(pg.surfaceHeight(clean.x, clean.z)).toBe(0);
    });
    expect([...crossed].sort()).toEqual([0, 1, 2, 3, 4]); expect(top).toBeGreaterThan(0.9); // slot 0 drives over the kerb pad, the three bumps and the ramp
    expect(side.length).toBe(10); side.forEach((d, k) => { expect(Math.sign(d)).toBe(k % 2 ? -1 : 1); expect(Math.abs(d)).toBeGreaterThan(1.5); }); // east of the first tree, west of the second, ...
    expect(gap).toBeGreaterThan(0.3 + 0.95 + 0.2);       // trunk + bumper circle: it never touches one
    expect(crash).toBeGreaterThan(40); expect(seen.filter((s) => s.who === 2).every((s) => s.z > -60 + 0.92 && s.speed <= 3)).toBe(true); // slot 2 arrives fast and is held by the cars
    expect(cleanTop).toBeCloseTo(CONFIG.vehicle.maxSpeed, 6); // slot 3 reaches 120 mph before it brakes
    expect(def.players.map((p) => p.bot ?? 0)).toEqual([0, 1, 1, 1]);
  });

  it('gfx-bench: the poses are the ones client/src/game/bench.ts derives from the map', () => {
    // the rule of bench.ts place(): the restaurant with a door nearest the map centre, and the nearest service road beyond 60 m
    let best: Building | null = null; for (const b of boise.buildings) if (b.doorEdges && b.cat === 'restaurant' && (!best || Math.hypot(b.cx, b.cz) < Math.hypot(best.cx, best.cz))) best = b;
    expect(best!.id).toBe(2328); expect(best!.name).toBe('Union Block');
    const d = boise.getInterior(best!).doors[0]; const facing = Math.atan2(d.nx, d.nz); const out = (m: number): [number, number] => [d.x + d.nx * m, d.z + d.nz * m];
    let street = { d: 0, x: 0, z: 0, yaw: 0 };
    for (const r of boise.map.roads) {
      if (r.c !== 'service') continue; const i = Math.floor(r.p.length / 4) * 2; const x = r.p[i], z = r.p[i + 1]; const dist = Math.hypot(x, z); if (dist < 60) continue;
      if (!street.d || dist < street.d) street = { d: dist, x, z, yaw: Math.atan2(-(r.p[i + 2] - x || 1), -(r.p[i + 3] - z || 0)) };
    }
    const poses: [kills: number, x: number, z: number, yaw: number, pitch: number][] = [
      [0, ...out(3.5), facing, 0.12], [0, ...out(-2.2), facing, 0.12], [3, ...out(6), facing + Math.PI / 2, 0.02], [3, ...out(6), facing, 0.05], [3, ...out(6), facing + Math.PI / 2, -0.02],
      [3, street.x, street.z, street.yaw, 0], [7, -40, 60, 2.4, -0.1], [10, -40, 60, 2.4, -0.25],
    ];
    const def = sceneDef('gfx-bench'); const SEG = 8 * CONFIG.tickRate; expect(def.ticks).toBe(9 * SEG); // 3 s to settle + 5 s measured, as tools/bench/graphics.mjs
    const at = <T extends SceneStep>(t: number, is: (s: SceneStep) => s is T) => def.steps.filter((s): s is T => s.at === t && is(s));
    const isDbg = (s: SceneStep): s is Dbg => 'c' in s; const isHold = (s: SceneStep): s is Hold => 'inp' in s;
    expect(def.steps.filter(isHold).map((s) => [s.at, s.ticks])).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => [i * SEG, SEG]));
    expect(def.steps.find((s) => 'act' in s && s.at === 0)).toMatchObject({ act: 'lights' }); expect(def.players[0].seat).toEqual([0, 0]); expect(at(0, isHold)[0].inp.pitch).toBe(-0.12);
    poses.forEach(([kills, x, z, yaw, pitch], i) => {
      const t = (i + 1) * SEG; const cmds = at(t, isDbg); expect(cmds.map((s) => s.c)).toEqual(['grow', 'tp']); // grow first: the teleport collides at the new size
      expect(cmds[0].a).toBe(kills); expect(Math.abs(cmds[1].a! - x)).toBeLessThan(0.011); expect(Math.abs(cmds[1].b! - z)).toBeLessThan(0.011);
      const look = at(t, isHold)[0].inp; expect(Math.abs(look.yaw! - yaw)).toBeLessThan(0.002); expect(look.pitch).toBe(pitch);
    });
    expect(def.steps.filter((s) => 'act' in s && s.act === 'flash').map((s) => s.at)).toEqual([5 * SEG, 6 * SEG - 1]); // on for the flashlight pose only
    // the idle body the street poses look at: 5 m from the street pose, on the pavement
    const bot = def.players[1]; expect(bot.bot).toBe(1); expect(Math.hypot(bot.x - out(6)[0], bot.z - out(6)[1])).toBeGreaterThan(4); expect(Math.hypot(bot.x - out(6)[0], bot.z - out(6)[1])).toBeLessThan(6);
  });

  it('slice: the opening is staged at the benchmark storefront, with the opponent in the line of fire', () => {
    const def = sceneDef('slice'); const d = boise.getInterior(boise.buildings[2328]).doors[0]; const front = [d.x + d.nx * 3.5, d.z + d.nz * 3.5];
    const [, , opponent, giant] = def.players; const stops = checks(def, 0); const last = stops[stops.length - 1].expect;
    expect(Math.hypot(last.x - front[0], last.z - front[1])).toBeLessThan(0.02);                 // the walk ends on the pavement in front of the door
    const shot = def.steps.find((s) => 'fire' in s)!; const look = def.steps.filter((s): s is Hold => 'inp' in s && s.who === 0 && s.at <= shot.at).pop()!.inp;
    const range = Math.hypot(opponent.x - last.x, opponent.z - last.z); expect(range).toBeGreaterThan(9); expect(range).toBeLessThan(11);
    expect((-Math.sin(look.yaw!) * (opponent.x - last.x) - Math.cos(look.yaw!) * (opponent.z - last.z)) / range).toBeGreaterThan(0.9999); // aimed at the opponent
    expect(boise.lineOfSight(last.x, 0.12, last.z, opponent.x, 0.12, opponent.z)).toBe(true);
    expect(def.steps.filter((s) => 'act' in s).map((s) => (s as { act: string }).act)).toEqual(['lights', 'exit', 'flash']);
    expect(heightForKills(giant.kills ?? 0)).toBeCloseTo(39, 1); expect(def.players.filter((p) => !p.bot).length).toBe(2); // two human slots: driver and passenger
  });

  it('flight-school and air-vs-giant: the crew is on the helipad and the landmarks of the pattern are where the comments say', () => {
    for (const id of ['flight-school', 'air-vs-giant'] as const) {
      const def = sceneDef(id); const heli = def.vehicles[0]; expect(VEHICLE_KINDS[heli.kind]).toBe('heli'); expect([heli.x, heli.z]).toEqual([160, 110]); expect(pg.surfaceHeight(heli.x, heli.z)).toBe(0.2);
      expect(def.players.slice(0, 2).map((p) => p.seat)).toEqual([[0, 0], [0, 1]]); // pilot and gunner
    }
    expect(pg.groundBelow(160, 100, 0)).toBe(12); expect(pg.groundBelow(160, 100, -110)).toBe(40); expect(pg.groundBelow(-200, 500, -100)).toBe(392); // deck, pylon, tower
    const air = sceneDef('air-vs-giant'); const giant = air.players[2]; const heli = air.vehicles[0]; const range = Math.hypot(giant.x - heli.x, giant.z - heli.z);
    expect(heightForKills(giant.kills ?? 0)).toBeCloseTo(39, 1); expect(giant.bot).toBe(1); expect(range).toBeGreaterThan(400); expect(range).toBeLessThan(420);
    expect((-Math.sin(heli.yaw) * (giant.x - heli.x) - Math.cos(heli.yaw) * (giant.z - heli.z)) / range).toBeGreaterThan(0.999); // the helicopter starts nose-on to the giant
    expect(pg.lineOfSight(heli.x, 2, heli.z, giant.x, 20, giant.z)).toBe(true);
  });
});
