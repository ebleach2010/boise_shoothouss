import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONFIG, World, type MapData, type MapRoad, fnv1a, mulberry32, lightFalloff, luminance, LightField, generateStaticLights, type RGB, type StaticLight, type Venue,
} from '@dr/shared';

/** The lighting model on the real map: the rules of generateStaticLights and of the baked field hold for every lamp of Boise, not just for a hand-built street. */
const world = new World(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const L = CONFIG.light, NONE = new Set<number>(), Q = L.field.maxLum / 255;
const lights = generateStaticLights(world, [], 1);
const SIGNATURE = 1185180647;   // of the night of world seed 1, see the first test
const signature = (ls: readonly StaticLight[]) => fnv1a(ls.map((l) => `${l.id}${l.kind}${l.x.toFixed(3)},${l.y.toFixed(3)},${l.z.toFixed(3)},${l.range},${l.cr.toFixed(4)},${l.cg.toFixed(4)},${l.cb.toFixed(4)},${l.bid},${l.inside}`).join(';'));
const count = (ls: readonly StaticLight[]) => { const k: Record<string, number> = {}; for (const l of ls) k[l.kind] = (k[l.kind] ?? 0) + 1; return k; };
const cell = (x: number, z: number) => Math.floor(x / 40) * 4096 + Math.floor(z / 40);
const byCell = new Map<number, StaticLight[]>(); for (const l of lights) { const k = cell(l.x, l.z); const c = byCell.get(k); if (c) c.push(l); else byCell.set(k, [l]); }
/** Every light within `r` m (in plan) of the box (x0..x1, z0..z1). */
const around = (x0: number, z0: number, x1: number, z1: number, r: number) => {
  const out: StaticLight[] = [];
  for (let ix = Math.floor((x0 - r) / 40); ix <= Math.floor((x1 + r) / 40); ix++) for (let iz = Math.floor((z0 - r) / 40); iz <= Math.floor((z1 + r) / 40); iz++) out.push(...(byCell.get(ix * 4096 + iz) ?? []));
  return out;
};
const pool = L.door.power * L.door.color[0];
const lamps = lights.filter((l) => l.kind === 'street'), litRoads = world.map.roads.filter((r) => L.street.classes.includes(r.c));
/** Distance from a point to a segment in plan, and how far along it the nearest point lies (0..1), in `along`. */
let along = 0;
const toSeg = (x: number, z: number, ax: number, az: number, bx: number, bz: number) => {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz; along = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
  return Math.hypot(x - ax - dx * along, z - az - dz * along);
};
const inPoly = (p: number[], x: number, z: number) => { let inside = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if (p[i + 1] > z !== p[j + 1] > z && x < (p[j] - p[i]) * (z - p[i + 1]) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside; return inside; };
/** Street lamps that stand on the edge of a bridge deck: exactly half the width from the centre line of a lit road flagged as a bridge. Lamp id -> that road. */
const deck = new Map<number, MapRoad>();
for (const r of litRoads) if (r.b) for (let i = 0; i + 3 < r.p.length; i += 2) for (const l of lamps) if (Math.abs(toSeg(l.x, l.z, r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3]) - r.w / 2) < 1e-6 && along > 0 && along < 1) deck.set(l.id, r);

describe('static lights of Boise', () => {
  it('are the same list every time, on a fresh world too, and match the recorded night of world seed 1', () => {
    expect(generateStaticLights(world, [], 1)).toEqual(lights);
    const again = generateStaticLights(new World(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData), [], 1);
    expect(again).toEqual(lights);
    // Recorded with the tunables of CONFIG.light as shipped. A change to them (or to the map) moves lamps: look at the
    // new night with tools/lighting/render.ts, then record its numbers here.
    expect(count(lights)).toEqual({ street: 2553, door: 3589, interior: 4998 });
    expect(lights.filter((l) => l.kind === 'door' && l.cr === pool).length).toBe(1472);
    expect(lights.filter((l) => l.inside && l.cr === L.interior.power * L.interior.color[0]).length).toBe(1795);   // over the interior spots; the other 3,203 are the floor grid
    expect(signature(lights)).toBe(SIGNATURE);
  });
  it('another world seed lights other windows and shifts the lamp posts, in the same amounts', () => {
    const other = generateStaticLights(world, [], 2), a = count(lights), b = count(other);
    expect(signature(other)).not.toBe(signature(lights));
    for (const k of ['street', 'door', 'interior']) expect(Math.abs(b[k] - a[k]) / a[k]).toBeLessThan(0.1);
    const litNow = new Set(lights.filter((l) => l.inside).map((l) => l.bid)), litThen = new Set(other.filter((l) => l.inside).map((l) => l.bid));
    let changed = 0; for (const id of litNow) if (!litThen.has(id)) changed++; expect(changed).toBeGreaterThan(30);
    expect(other.filter((l) => l.kind === 'door' && l.cr === pool).length).toBe(1472);   // door pools do not depend on the seed
  });
  it('ids are the indices; every light is inside the world; owners are real enterable buildings', () => {
    lights.forEach((l, i) => {
      expect(l.id).toBe(i); expect(l.x * l.x + l.z * l.z).toBeLessThan(world.radius * world.radius); expect(l.range).toBeGreaterThan(0);
      if (l.kind === 'street') expect(l.bid).toBe(-1); else expect(world.buildings[l.bid].doorEdges).toBeTruthy();
    });
  });
  it('no lamp stands in a building footprint unless it is an interior lamp, and those hang in their own building', () => {
    for (const l of lights) {
      if (!l.inside) { expect(world.buildingAt(l.x, l.z)).toBeNull(); continue; }
      const b = world.buildings[l.bid]; expect(l.kind).toBe('interior'); expect(world.pointInBuilding(b, l.x, l.z)).toBe(true); expect(l.y).toBeLessThan(b.h); expect(l.y).toBeGreaterThan(1.5);
    }
  });
  it('no lamp post or wall fixture stands in a carriageway', () => {
    let checked = 0;
    for (const r of world.map.roads) {
      if (!L.street.carriageway.includes(r.c)) continue;
      for (let i = 0; i + 3 < r.p.length; i += 2) {
        const ax = r.p[i], az = r.p[i + 1], dx = r.p[i + 2] - ax, dz = r.p[i + 3] - az, l2 = dx * dx + dz * dz;
        for (const l of around(Math.min(ax, ax + dx), Math.min(az, az + dz), Math.max(ax, ax + dx), Math.max(az, az + dz), r.w / 2 + 2)) {
          if (l.inside || deck.get(l.id) === r) continue;   // a bridge lamp stands ON its own deck (on its edge: the next test)
          const t = l2 > 0 ? Math.max(0, Math.min(1, ((l.x - ax) * dx + (l.z - az) * dz) / l2)) : 0, d = Math.hypot(l.x - ax - dx * t, l.z - az - dz * t);
          expect(d).toBeGreaterThanOrEqual(r.w / 2 + (l.kind === 'street' ? L.street.setback / 2 : 0) - 1e-9); checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(5000);
  });
  it('street lamps keep light.street.minGap from each other and stand a setback outside a lit road, or on the deck edge of a bridge', () => {
    const lit = litRoads.filter((r) => !r.b);
    for (const l of lamps) for (const o of around(l.x, l.z, l.x, l.z, L.street.minGap)) if (o.kind === 'street' && o !== l) expect(Math.hypot(o.x - l.x, o.z - l.z)).toBeGreaterThanOrEqual(L.street.minGap);
    const kerb = new Set<number>();   // lamps found exactly w / 2 + setback from the centre line of some lit road
    for (const r of lit) for (let i = 0; i + 3 < r.p.length; i += 2) {
      const ax = r.p[i], az = r.p[i + 1], dx = r.p[i + 2] - ax, dz = r.p[i + 3] - az, l2 = dx * dx + dz * dz; if (l2 < 1e-12) continue;
      for (const l of around(Math.min(ax, ax + dx), Math.min(az, az + dz), Math.max(ax, ax + dx), Math.max(az, az + dz), r.w / 2 + 2)) {
        if (l.kind !== 'street') continue;
        const t = ((l.x - ax) * dx + (l.z - az) * dz) / l2; if (t < -1e-9 || t > 1 + 1e-9) continue;
        if (Math.abs(Math.hypot(l.x - ax - dx * t, l.z - az - dz * t) - (r.w / 2 + L.street.setback)) < 1e-6) kerb.add(l.id);
      }
    }
    for (const l of lamps) expect(kerb.has(l.id) || deck.has(l.id)).toBe(true);
    expect(deck.size).toBe(91); expect(kerb.size).toBeGreaterThan(2400);
    for (const l of lamps) expect([l.y, l.range]).toEqual([L.street.height, L.street.range]);
    // nothing but those deck lamps hangs over water (a setback outside a bridge is the river)
    const water = world.map.areas.filter((a) => a.t === 'water'), wet = lights.filter((l) => !l.inside && water.some((a) => inPoly(a.p, l.x, l.z)));
    expect(wet.length).toBeGreaterThan(4); for (const l of wet) expect(deck.has(l.id)).toBe(true);
  });
  it('every junction of lit roads has a lamp on one of its corners, and its middle is lit', () => {
    const arms = new Map<number, { x: number; z: number; n: number }>();   // per road vertex: a road's end is one arm, a vertex it runs through two
    for (const r of litRoads) for (let i = 0; i + 1 < r.p.length; i += 2) {
      const k = Math.round(r.p[i] * 2) * 16384 + Math.round(r.p[i + 1] * 2); let a = arms.get(k); if (!a) arms.set(k, a = { x: r.p[i], z: r.p[i + 1], n: 0 });
      a.n += i === 0 || i + 2 === r.p.length ? 1 : 2;
    }
    const field = new LightField(world, lights), s: RGB = { r: 0, g: 0, b: 0 }; let n = 0, close = 0;
    for (const j of arms.values()) {
      if (j.n < 3 || j.x * j.x + j.z * j.z > (world.radius - 25) ** 2) continue; n++;   // no lamp stands beyond the world radius
      const d = Math.min(...around(j.x, j.z, j.x, j.z, 20).filter((l) => l.kind === 'street').map((l) => Math.hypot(l.x - j.x, l.z - j.z)));
      if (d <= 12) close++;
      if (j.x * j.x + j.z * j.z > 1000 * 1000) continue;   // the rule is the same out to the rim; there a river bank or a ramp can take the corners away
      expect(d).toBeLessThanOrEqual(12); field.sample(j.x, j.z, NONE, s); expect(L.ambient + luminance(s.r, s.g, s.b)).toBeGreaterThan(0.2);
    }
    expect(n).toBeGreaterThan(500); expect(close).toBeGreaterThanOrEqual(n - 2);
  });
  it('the wider the street the better lit its middle; the pedestrian street and the connector are lit at all', () => {
    const field = new LightField(world, lights), s: RGB = { r: 0, g: 0, b: 0 };
    const unseen = (c: string, within: number) => {   // share of the centre line, sampled every 4 m, that is not made out even from close by
      let n = 0, dark = 0;
      for (const r of world.map.roads) if (r.c === c) for (let i = 0; i + 3 < r.p.length; i += 2) {
        const ax = r.p[i], az = r.p[i + 1], dx = r.p[i + 2] - ax, dz = r.p[i + 3] - az, len = Math.hypot(dx, dz);
        for (let t = 2; t < len; t += 4) {
          const x = ax + dx / len * t, z = az + dz / len * t; if (x * x + z * z > within * within || world.buildingAt(x, z)) continue;
          field.sample(x, z, NONE, s); n++; if (L.ambient + luminance(s.r, s.g, s.b) < CONFIG.exposure.seeThreshold) dark++;
        }
      }
      expect(n).toBeGreaterThan(80); return dark / n;
    };
    const primary = unseen('primary', 500), secondary = unseen('secondary', 500), tertiary = unseen('tertiary', 500), residential = unseen('residential', 500);
    expect(primary).toBeLessThan(0.1); expect(secondary).toBeLessThan(0.15); expect(primary).toBeLessThan(tertiary); expect(secondary).toBeLessThan(tertiary); expect(tertiary).toBeLessThan(0.25);
    expect(residential).toBeGreaterThan(0.4);   // side streets keep their dark stretches
    expect(unseen('pedestrian', world.radius - 25)).toBeLessThan(0.3); expect(unseen('motorway', world.radius - 25)).toBeLessThan(0.35);   // N 8th Street; the connector and its bridges
  });
  it('a lit building is lit through: a lamp for every 125 m2 of floor at the least, and no part of the floor more than a grid step from one', () => {
    const own = new Map<number, StaticLight[]>(); for (const l of lights) if (l.inside) { const c = own.get(l.bid); if (c) c.push(l); else own.set(l.bid, [l]); }
    const at = { e: 0, x: 0, z: 0, s: 0 }; let big = 0, most = 0;
    for (const [id, ls] of own) {
      const b = world.buildings[id]; expect(b.area / ls.length).toBeLessThan(125); if (b.area >= 400) { big++; expect(ls.length).toBeGreaterThanOrEqual(5); } most = Math.max(most, ls.length);
      for (let z = Math.floor(b.minZ) + 0.5; z < b.maxZ; z += 2) for (let x = Math.floor(b.minX) + 0.5; x < b.maxX; x += 2) {
        if (world.buildingAt(x, z) !== b || world.closestOnOutline(b, x, z, at) < 2) continue;
        expect(Math.min(...ls.map((l) => Math.hypot(l.x - x, l.z - z)))).toBeLessThan(L.interior.grid);
      }
    }
    expect(own.size).toBe(475); expect(big).toBeGreaterThan(250); expect(most).toBeGreaterThan(40);
    // the big restaurant north of the centre, 2,700 m2: most of its floor is bright
    const hall = world.buildings[1878], field = new LightField(world, lights), s: RGB = { r: 0, g: 0, b: 0 }; let n = 0, bright = 0;
    expect(hall.area).toBeGreaterThan(2500); expect(own.get(1878)!.length).toBeGreaterThan(20);
    for (let z = Math.floor(hall.minZ) + 0.5; z < hall.maxZ; z += 3) for (let x = Math.floor(hall.minX) + 0.5; x < hall.maxX; x += 3) {
      if (world.buildingAt(x, z) !== hall) continue; field.sample(x, z, NONE, s); n++; if (L.ambient + luminance(s.r, s.g, s.b) > 0.3) bright++;
    }
    expect(n).toBeGreaterThan(200); expect(bright / n).toBeGreaterThan(0.8);
  });
  it('shopfront rows hang on fronts only: never on a door wall that looks onto a lane without lamps first', () => {
    const D = L.door, roads = world.map.roads.filter((r) => L.street.classes.includes(r.c) || L.street.carriageway.includes(r.c));
    /** What the door looks onto: marching straight out in 1 m steps, the first road surface within frontReach. 'lane' = a carriageway without lamps and no lit road at that step. */
    const faces = (x: number, z: number, nx: number, nz: number) => {
      for (let o = 1; o <= D.frontReach; o++) {
        const px = x + nx * o, pz = z + nz * o; let lane = false, lit = false;
        for (const r of roads) for (let i = 0; i + 3 < r.p.length; i += 2) {
          if (Math.abs(r.p[i] - px) > 400 || Math.abs(r.p[i + 1] - pz) > 400) continue;
          if (toSeg(px, pz, r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3]) < r.w / 2) { if (L.street.classes.includes(r.c)) lit = true; else lane = true; }
        }
        if (lit) return 'street'; if (lane) return 'lane';
      }
      return 'nothing';
    };
    const fronts = new Map<number, StaticLight[]>(); for (const l of lights) if (l.kind === 'door' && l.cr !== pool) { const c = fronts.get(l.bid); if (c) c.push(l); else fronts.set(l.bid, [l]); }
    const litNow = new Set(lights.filter((l) => l.inside).map((l) => l.bid)); let rows = 0, backs = 0;
    for (const id of litNow) for (const d of world.getInterior(world.buildings[id]).doors) {
      const row = (fronts.get(id) ?? []).filter((l) => { const o = (l.x - d.x) * d.nx + (l.z - d.z) * d.nz, s = Math.abs((l.x - d.x) * d.nz - (l.z - d.z) * d.nx) / D.every; return o > D.out / 2 - 1e-6 && o < D.out + 1e-6 && Math.abs(s - Math.round(s)) < 1e-6; });
      const what = faces(d.x, d.z, d.nx, d.nz);
      if (what === 'lane') { backs++; expect(row.length).toBe(0); } else if (row.length) rows++;
    }
    expect(rows).toBeGreaterThan(300); expect(backs).toBeGreaterThan(150);   // the pool at such a back door stays: the pool count of the first test did not change with this rule
  });
  it('the commercial core carries several times the lamps of a residential neighbourhood', () => {
    const within = (cx: number, cz: number) => lights.filter((l) => (l.x - cx) ** 2 + (l.z - cz) ** 2 < 300 * 300).length;
    const core = within(0, 0); expect(core).toBeGreaterThan(500);
    for (const [x, z] of [[60, -1050], [1065, 208]]) { const n = within(x, z); expect(n).toBeGreaterThan(50); expect(n * 3).toBeLessThan(core); }   // the North End, the east side
  });
  it('venues get their sign at the door point', () => {
    const shops = world.buildings.filter((b) => b.doorEdges).slice(0, 3);
    const venues: Venue[] = shops.map((b, i) => { const d = world.getInterior(b).doors[0]; return { id: i, kind: i, b: b.id, name: 'v' + i, x: d.x - d.nx * 2, z: d.z - d.nz * 2, dx: d.x + d.nx * 0.4, dz: d.z + d.nz * 0.4, nx: d.nx, nz: d.nz }; });
    const withSigns = generateStaticLights(world, venues, 1);
    expect(withSigns.slice(0, lights.length)).toEqual(lights);   // signs come last: no other id moves
    expect(withSigns.slice(lights.length).map((l) => [l.kind, l.bid, l.x, l.z, l.range])).toEqual(venues.map((v, i) => [['bar', 'shop', 'gas'][i], v.b, v.dx, v.dz, L.venue[(['bar', 'shop', 'gas'] as const)[i]].range]));
  });
});

describe('baked light of Boise', () => {
  const field = new LightField(world, lights), s: RGB = { r: 0, g: 0, b: 0 };
  const il = (x: number, z: number, f = field, destroyed = NONE) => { f.sample(x, z, destroyed, s); return Math.min(1, L.ambient + luminance(s.r, s.g, s.b)); };
  /** The light every lamp in range would throw on the ground here if nothing stood in the way (red channel). */
  const unoccluded = (x: number, z: number) => { let v = 0; for (const l of around(x, z, x, z, 24)) v += l.cr * lightFalloff((x - l.x) ** 2 + (L.field.sampleY - l.y) ** 2 + (z - l.z) ** 2, l.range); return v; };
  it('the ground under every street lamp is bright', () => {
    let n = 0; for (const l of lights) if (l.kind === 'street') { expect(il(l.x, l.z)).toBeGreaterThan(0.3); n++; }
    expect(n).toBe(lamps.length); expect(n).toBeGreaterThan(2000);
  });
  it('there is no light inside a solid building', () => {
    let n = 0;
    for (const b of world.buildings) {
      if (b.doorEdges || b.id % 5) continue;
      const x = (b.minX + b.maxX) / 2, z = (b.minZ + b.maxZ) / 2; if (world.buildingAt(x, z) !== b) continue;
      field.sample(x, z, NONE, s); expect([s.r, s.g, s.b]).toEqual([0, 0, 0]); n++;
    }
    expect(n).toBeGreaterThan(400);
  });
  it('walls only take light away: nowhere downtown is brighter than its lamps allow, much of it is darker, the open street is not', () => {
    const rng = mulberry32(11); let n = 0, shadowed = 0, full = 0;
    while (n < 3000) {
      const x = Math.round(-300 + rng() * 600), z = Math.round(-300 + rng() * 600);   // on a corner: its bytes are one corner's, blurred with its four neighbours
      if ([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([i, j]) => world.buildingAt(x + i, z + j))) continue;
      const u = unoccluded(x, z), cap = Math.max(u, unoccluded(x + 1, z), unoccluded(x - 1, z), unoccluded(x, z + 1), unoccluded(x, z - 1)); n++;
      field.sample(x, z, NONE, s); expect(s.r).toBeLessThanOrEqual(Math.min(L.field.maxLum, cap) + Q);
      if (u > 0.1) { if (s.r < u * 0.5) shadowed++; else if (Math.abs(s.r - u) < 0.03) full++; }
    }
    expect(shadowed).toBeGreaterThan(100); expect(full).toBeGreaterThan(300);
  });
  it('light does not cross a wall of a dark solid building: lit pavement on one side, nothing a metre away inside', () => {
    let n = 0; const at = { e: 0, x: 0, z: 0, s: 0 };
    for (const l of lights) {
      if (l.kind !== 'street') continue;
      const hit = world.nearestWall(l.x, l.z, 9, 1); if (!hit || hit.d < 1 || world.buildings[hit.b].doorEdges) continue;   // a lamp post within 9 m of a solid wall
      world.closestOnOutline(world.buildings[hit.b], l.x, l.z, at); const nx = (l.x - at.x) / hit.d, nz = (l.z - at.z) / hit.d;
      const ox = at.x + nx * 0.5, oz = at.z + nz * 0.5, ix = at.x - nx * 0.5, iz = at.z - nz * 0.5;   // half a metre outside the wall, facing the lamp, and half a metre inside it
      if (world.buildingAt(ox, oz) || world.buildingAt(ix, iz)?.id !== hit.b || !world.lineOfSight(l.x, l.y, l.z, ox, L.field.sampleY, oz)) continue;
      expect(il(ox, oz)).toBeGreaterThan(0.25);
      field.sample(ix, iz, NONE, s); expect(s.r + s.g + s.b).toBe(0); n++;
    }
    expect(n).toBeGreaterThan(30);
  });
  it('downtown tiles agree byte for byte along shared edges and whatever way they were baked', () => {
    const whole = new LightField(world, lights), budgeted = new LightField(world, lights), lazy = new LightField(world, lights), rng = mulberry32(3), a: RGB = { r: 0, g: 0, b: 0 };
    while (budgeted.bake(20, 20, 30, 0, NONE, 900)) { /* until done */ }
    for (let i = 0; i < 1500; i++) lazy.sample(-40 + rng() * 120, -40 + rng() * 120, NONE, a);
    let lit = 0;
    for (let ix = 1; ix >= -1; ix--) for (let iz = -1; iz <= 1; iz++) {
      const t = whole.tile(ix, iz, 0, NONE), east = whole.tile(ix + 1, iz, 0, NONE), south = whole.tile(ix, iz + 1, 0, NONE);
      for (let k = 0; k <= 40; k++) for (let c = 0; c < 3; c++) { expect(t.data[(k * 41 + 40) * 3 + c]).toBe(east.data[k * 41 * 3 + c]); expect(t.data[(40 * 41 + k) * 3 + c]).toBe(south.data[k * 3 + c]); lit += t.data[(k * 41 + 40) * 3 + c] ? 1 : 0; }
      expect(budgeted.peek(ix, iz, 0)?.left).toBe(0);
      for (const f of [budgeted, lazy]) { const o = f.tile(ix, iz, 0, NONE); expect(Buffer.compare(o.data, t.data)).toBe(0); expect(o.inner === null).toBe(t.inner === null); if (t.inner) expect(Buffer.compare(o.inner!, t.inner)).toBe(0); }
    }
    expect(lit).toBeGreaterThan(200); expect(whole.rays).toBeGreaterThan(5000);
  });
  it('destroying a lit building puts its lamps out and re-bakes only around it', () => {
    const f = new LightField(world, lights);
    const lamp = lights.find((l) => l.inside && l.x * l.x + l.z * l.z < 250 * 250)!, b = world.buildings[lamp.bid];
    expect(il(lamp.x, lamp.z, f)).toBeGreaterThan(0.3);                                   // under its ceiling lamp
    const far = [Math.floor((b.maxX + 400) / 40), Math.floor(b.minZ / 40)] as const; f.tile(far[0], far[1], 0, NONE);
    const gone = new Set([b.id]); f.invalidate(b.id); expect(f.version).toBe(1);
    expect(f.peek(Math.floor(lamp.x / 40), Math.floor(lamp.z / 40), 0)).toBeUndefined(); expect(f.peek(far[0], far[1], 0)?.left).toBe(0);   // dropped here, kept 400 m away
    const fresh = new LightField(world, lights), a: RGB = { r: 0, g: 0, b: 0 }, c: RGB = { r: 0, g: 0, b: 0 }, rng = mulberry32(8); let changed = 0;
    for (let i = 0; i < 600; i++) {
      const x = b.minX - 15 + rng() * (b.maxX - b.minX + 30), z = b.minZ - 15 + rng() * (b.maxZ - b.minZ + 30);
      expect(f.sample(x, z, gone, a)).toEqual(fresh.sample(x, z, gone, c));                // a field that never saw it standing agrees to the bit
      field.sample(x, z, NONE, c); if (a.r !== c.r) changed++;
    }
    expect(changed).toBeGreaterThan(50);
    const own = lights.filter((l) => l.bid === b.id), others = around(lamp.x, lamp.z, lamp.x, lamp.z, 24).filter((l) => l.bid !== b.id);
    f.sample(lamp.x, lamp.z, gone, a); expect(own.length).toBeGreaterThan(1);
    if (!others.length) expect(a.r).toBe(0); else expect(a.r).toBeLessThanOrEqual(others.reduce((v, l) => v + l.cr * lightFalloff((lamp.x - l.x) ** 2 + (L.field.sampleY - l.y) ** 2 + (lamp.z - l.z) ** 2, l.range), 0) + 0.06);
  });
});
