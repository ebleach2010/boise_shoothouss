import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONFIG, World, type MapData, type Venue, type VenueReport, VENUE_KINDS, buildProvingGround, generateVenues, venueInReach, offersAt, litTonight,
  generateStaticLights, reachFor, playerRadius,
} from '@dr/shared';
import { floodFromDoor, reached } from '../../tools/venues/flood';

const boiseMap = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData;
const boise = new World(boiseMap), proving = new World(buildProvingGround());
const V = CONFIG.venues, none = new Set<number>();
const BAR = VENUE_KINDS.indexOf('bar'), SHOP = VENUE_KINDS.indexOf('shop'), GAS = VENUE_KINDS.indexOf('gas');
const dist = (ax: number, az: number, bx: number, bz: number) => Math.sqrt((ax - bx) * (ax - bx) + (az - bz) * (az - bz));
/** Does a body of radius r and height h fit at (x, z)? Asked of the real collision code. */
const fits = (w: World, x: number, z: number, r = V.body, h = 1.8) => { const p = { x, z }; w.collideCircle(p, r, h); return p.x === x && p.z === z; };
const seed1 = generateVenues(boise, 1);

describe('generateVenues: determinism', () => {
  it('kinds are the VENUE_KINDS indices the code assumes', () => expect([BAR, SHOP, GAS]).toEqual([0, 1, 2]));
  it('same seed, same list (also on a fresh World); another seed, another list', () => {
    expect(generateVenues(new World(boiseMap), 1)).toEqual(seed1);
    const two = generateVenues(boise, 2); expect(two).not.toEqual(seed1);
    expect(two.map((v) => v.b)).not.toEqual(seed1.map((v) => v.b));   // different buildings, not just different names
    expect(generateVenues(new World(buildProvingGround()), 5)).toEqual(generateVenues(proving, 5));
  });
  it('ids are list indices; bars, then shops by building id, then gas; offers come from the price list', () => {
    seed1.forEach((v, i) => { expect(v.id).toBe(i); expect(v.offers).toEqual(offersAt(v.kind)); });
    expect(seed1.map((v) => v.kind)).toEqual(seed1.map((v) => v.kind).sort((a, b) => a - b));
    for (const k of [BAR, SHOP]) { const b = seed1.filter((v) => v.kind === k).map((v) => v.b); expect(b).toEqual(b.slice().sort((x, y) => x - y)); }
  });
  it('names are generic labels from the short lists, never the map\'s names', () => {
    const lists = [['BAR', 'PUB', 'TAVERN', 'LOUNGE'], ['CORNER SHOP', 'LIQUOR', '24 HR', 'EATS', 'MARKET'], ['GAS', 'FUEL', 'GAS & GO']];
    expect(V.useMapNames).toBe(false);
    for (const v of seed1) { expect(lists[v.kind]).toContain(v.name); if (v.b >= 0 && boise.buildings[v.b].name) expect(v.name).not.toBe(boise.buildings[v.b].name); }
  });
});

describe('generateVenues: counts', () => {
  it('meets the minimums on Boise for 50 seeds', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const r = {} as VenueReport; const vs = generateVenues(boise, seed * 7919, r);
      const n = (k: number) => vs.filter((v) => v.kind === k).length;
      expect(n(BAR)).toBeGreaterThanOrEqual(V.minBars); expect(n(SHOP)).toBe(V.shopCount); expect(n(GAS)).toBeGreaterThanOrEqual(V.minGas);
      expect([r.bars, r.shops, r.gas]).toEqual([n(BAR), n(SHOP), n(GAS)]); expect(r.floods).toBeLessThanOrEqual(V.maxFloods); expect(r.sites).toBeLessThanOrEqual(V.maxSites);
      expect(new Set(vs.filter((v) => v.b >= 0).map((v) => v.b)).size).toBe(n(BAR) + n(SHOP));   // one venue per building
    }
  });
  it('degrades on the proving ground: what fits, reported, never a throw', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const r = {} as VenueReport; const vs = generateVenues(proving, seed, r);
      expect([r.bars, r.shops, r.gas]).toEqual([1, 1, 1]);   // one restaurant, one retail; the 400 m disc holds one forecourt at gasSpacing
      expect(r.wantBars).toBeGreaterThan(r.bars); expect(vs.map((v) => v.kind)).toEqual([BAR, SHOP, GAS]);
      expect(vs.map((v) => v.b)).toEqual([5, 4, -1]);
    }
  });
  it('hard caps end the search: with no floods allowed there are no indoor venues, with no sites no gas', () => {
    const keep = [V.maxFloods, V.maxSites]; V.maxFloods = 0; V.maxSites = 0;
    try { const r = {} as VenueReport; expect(generateVenues(new World(boiseMap), 1, r)).toEqual([]); expect([r.floods, r.sites]).toEqual([0, 0]); }
    finally { [V.maxFloods, V.maxSites] = keep; }
  });
});

describe('generateVenues: geometry (seeds 1-3 on Boise, and the proving ground)', () => {
  const cases: [World, Venue[]][] = [[boise, seed1], [boise, generateVenues(boise, 2)], [boise, generateVenues(boise, 3)], [proving, generateVenues(proving, 1)]];
  it('bars and shops: enterable building, counter inside it, buyer and staff spots clear, buyer reachable from the door', () => {
    let checked = 0;
    for (const [w, vs] of cases) for (const v of vs) {
      if (v.kind === GAS) continue; const b = w.buildings[v.b];
      expect(b.doorEdges?.length).toBeGreaterThan(0); expect(w.isEnterable(b, V.maxBuyerHeight - 0.01)).toBe(true);
      expect(v.kind === BAR ? ['restaurant', 'retail'] : ['retail']).toContain(b.cat);
      const it = w.getInterior(b), c = it.boxes.find((o) => o.kind === 'counter')!;
      expect([v.cx, v.cz, v.hu, v.hv, v.ch]).toEqual([c.x, c.z, c.hu, c.hv, c.h]);
      expect(w.buildingAt(v.cx, v.cz)).toBe(b);
      for (const [x, z] of [[v.x, v.z], [v.sx, v.sz]]) { expect(w.buildingAt(x, z)).toBe(b); expect(fits(w, x, z)).toBe(true); }
      // buyer in front of the customer face, staff behind the other one
      expect((v.x - v.cx) * v.fx + (v.z - v.cz) * v.fz).toBeCloseTo(v.hv + V.standOff, 9); expect((v.sx - v.cx) * v.fx + (v.sz - v.cz) * v.fz).toBeCloseTo(-v.hv - V.staffOff, 9);
      // the door: sign point outside every building, on a door of this building
      expect(w.buildingAt(v.dx, v.dz)).toBe(null);
      const k = it.doors.findIndex((d) => Math.abs(d.x + d.nx * V.doorOut - v.dx) < 1e-9 && Math.abs(d.z + d.nz * V.doorOut - v.dz) < 1e-9); expect(k).toBeGreaterThanOrEqual(0);
      expect(reached(floodFromDoor(w, b, k), v.x, v.z)).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThan(150);
  });
  it('the buyer stands on the side with the room: more reachable floor in front of the customer face than behind the counter', () => {
    for (const v of seed1.slice(0, 12)) {
      if (v.kind === GAS) continue; const b = boise.buildings[v.b], it = boise.getInterior(b);
      const k = it.doors.findIndex((d) => Math.abs(d.x + d.nx * V.doorOut - v.dx) < 1e-9 && Math.abs(d.z + d.nz * V.doorOut - v.dz) < 1e-9);
      const f = floodFromDoor(boise, b, k); let front = 0, back = 0;
      for (let s = 0; s < f.nx * f.nz; s++) if (f.seen[s]) { const a = (f.x0 + (s % f.nx + 0.5) * f.g - v.cx) * v.fx + (f.z0 + (Math.floor(s / f.nx) + 0.5) * f.g - v.cz) * v.fz; if (a > v.hv) front++; else if (a < -v.hv) back++; }
      expect(front).toBeGreaterThan(back);
    }
  });
  it('gas forecourts: open ground beside an arterial, free of buildings, trees and parked cars, off map areas and water', () => {
    for (const [w, vs] of cases) for (const v of vs) {
      if (v.kind !== GAS) continue; const R = v.r;
      expect(v.b).toBe(-1); expect(R).toBe(V.gasRadius); expect(dist(v.dx, v.dz, 0, 0) + R).toBeLessThanOrEqual(w.radius);
      const tmp = { e: 0, x: 0, z: 0, s: 0 };
      for (const b of w.buildings) { expect(w.pointInBuilding(b, v.dx, v.dz)).toBe(false); expect(w.closestOnOutline(b, v.dx, v.dz, tmp)).toBeGreaterThanOrEqual(R); }
      for (const t of w.trees) expect(dist(t.x, t.z, v.dx, v.dz)).toBeGreaterThan(R);
      for (const c of w.cars) expect(dist(c.x, c.z, v.dx, v.dz)).toBeGreaterThan(R + 2);
      for (let a = 0; a < 64; a++) { const x = v.dx + R * Math.cos(a / 10), z = v.dz + R * Math.sin(a / 10); expect(w.buildingAt(x, z)).toBe(null); }
      for (const ar of w.map.areas) if (V.gasAvoid.includes(ar.t)) for (let i = 0; i < ar.p.length; i += 2) expect(dist(ar.p[i], ar.p[i + 1], v.dx, v.dz)).toBeGreaterThanOrEqual(R);
      // an arterial passes the forecourt's edge on the side the counter faces
      const sx = v.dx + v.nx * R, sz = v.dz + v.nz * R;
      expect(w.map.roads.some((r) => V.gasRoads.includes(r.c) && r.p.some((_, i) => i % 2 === 0 && i + 3 < r.p.length && segDist(sx, sz, r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3]) <= r.w / 2 + 0.01))).toBe(true);
      expect(dist(v.x, v.z, v.cx, v.cz)).toBeCloseTo(v.hv + V.standOff, 9); expect(fits(w, v.x, v.z)).toBe(true);
    }
  });
  it('spacing: bars, shops and gas stations keep their distances', () => {
    for (const [, vs] of cases) for (const [k, s] of [[BAR, V.barSpacing], [SHOP, V.shopSpacing], [GAS, V.gasSpacing]]) {
      const l = vs.filter((v) => v.kind === k);
      for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
        const [a, b] = [l[i], l[j]], w = boise;
        const d = k === GAS ? dist(a.dx, a.dz, b.dx, b.dz) : dist(w.buildings[a.b].cx, w.buildings[a.b].cz, w.buildings[b.b].cx, w.buildings[b.b].cz);
        expect(d).toBeGreaterThanOrEqual(s);
      }
    }
  });
  it('no venue in a building the map does not mark enterable', () => {
    for (const [w, vs] of cases) for (const v of vs) if (v.b >= 0) expect(w.buildings[v.b].doorEdges).toBeTruthy();
  });
  it('every venue building is lit tonight, and the lights put its sign at the door point', () => {
    const lights = generateStaticLights(boise, seed1, 1);
    for (const v of seed1) {
      const sign = lights.filter((l) => l.kind === VENUE_KINDS[v.kind] && l.x === v.dx && l.z === v.dz); expect(sign.length).toBe(1); expect(sign[0].bid).toBe(v.b);
      if (v.b >= 0) { expect(litTonight(boise.buildings[v.b], 1)).toBe(true); expect(lights.some((l) => l.kind === 'interior' && l.bid === v.b)).toBe(true); }
    }
  });
  it('litTonight agrees with the light model building by building, also when only some shops are lit', () => {
    const lf = CONFIG.light.interior.litFrac, keep = [lf.retail, lf.restaurant]; lf.retail = 0.5; lf.restaurant = 0.5;
    try {
      const w = new World(boiseMap), lights = generateStaticLights(w, [], 9); const lit = new Set(lights.filter((l) => l.kind === 'interior').map((l) => l.bid));
      let on = 0, off = 0;
      for (const b of w.buildings) if (b.doorEdges && (b.cat === 'retail' || b.cat === 'restaurant') && w.getInterior(b).spots.length) { expect(litTonight(b, 9)).toBe(lit.has(b.id)); if (lit.has(b.id)) on++; else off++; }
      expect(on).toBeGreaterThan(50); expect(off).toBeGreaterThan(50);
      for (const v of generateVenues(w, 9)) if (v.b >= 0) expect(lit.has(v.b)).toBe(true);
    } finally { [lf.retail, lf.restaurant] = keep; }
  });
  it('cost on Boise (fresh World: interiors built on demand)', () => {
    const w = new World(boiseMap); const t0 = performance.now(); generateVenues(w, 1); const cold = performance.now() - t0;
    const t1 = performance.now(); generateVenues(w, 2); const warm = performance.now() - t1;
    console.log(`generateVenues on Boise: ${cold.toFixed(0)} ms cold, ${warm.toFixed(0)} ms warm`);
    expect(cold).toBeLessThan(3000);
  });
});

function segDist(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz; let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0; t = Math.max(0, Math.min(1, t));
  return dist(x, z, ax + dx * t, az + dz * t);
}

describe('venueInReach', () => {
  const vs = generateVenues(proving, 1), bar = vs[0], HB = 1.2192;   // the tallest height a player really has below maxBuyerHeight
  it('truth table on the proving ground bar', () => {
    expect(venueInReach(bar.x, bar.z, HB, vs, proving, none)).toBe(bar);                       // fine
    expect(venueInReach(bar.x, bar.z, 0.1524, vs, proving, none)).toBe(bar);                    // a six-inch player may buy too
    expect(venueInReach(bar.x, bar.z, V.maxBuyerHeight, vs, proving, none)).toBe(bar);          // exactly maxBuyerHeight
    expect(venueInReach(bar.x, bar.z, V.maxBuyerHeight + 0.01, vs, proving, none)).toBe(null);  // too tall
    expect(venueInReach(bar.x, bar.z, 2.4384, vs, proving, none)).toBe(null);
    expect(venueInReach(bar.x, bar.z, 39, vs, proving, none)).toBe(null);
    expect(venueInReach(bar.x, bar.z, 392, vs, proving, none)).toBe(null);
    for (const h of [0.1524, HB, V.maxBuyerHeight]) expect(venueInReach(bar.sx, bar.sz, h, vs, proving, none)).toBe(null);   // behind the counter: the staff's side
    const gas = vs[2]; expect(venueInReach(gas.x, gas.z, HB, vs, proving, none)).toBe(gas);   // the outdoor kiosk: no wall, no counter box in the way,
    expect(venueInReach(gas.sx, gas.sz, HB, vs, proving, none)).toBe(null);                    // so only the side rule keeps the staff's side out
    const far = reachFor('counter', HB) + 0.05, fx = bar.cx + bar.fx * (bar.hv + far), fz = bar.cz + bar.fz * (bar.hv + far);
    expect(venueInReach(fx, fz, HB, vs, proving, none)).toBe(null);                            // too far
    const ok = reachFor('counter', HB) - 0.05;
    expect(venueInReach(bar.cx + bar.fx * (bar.hv + ok), bar.cz + bar.fz * (bar.hv + ok), HB, vs, proving, none)).toBe(bar);
    expect(venueInReach(bar.x, bar.z, HB, vs, proving, new Set([bar.b]))).toBe(null);          // building destroyed
    expect(venueInReach(bar.x, bar.z, HB, vs, proving, new Set([bar.b + 1]))).toBe(bar);
  });
  it('a wall between the player and the counter blocks it; flatten the wall and it does not', () => {
    // a counter tucked behind the 1 m Crash Wall (building 0, x 20..60, z -121..-120), customer face to the south
    const v: Venue = { ...bar, id: 0, b: -1, cx: 40, cz: -121.7, fx: 0, fz: 1, hu: 1, hv: 0.2, ch: 1.05, x: 40, z: -121.1 };
    const h = V.maxBuyerHeight, z = -119.95; expect(dist(40, z, 40, -121.5)).toBeLessThan(reachFor('counter', h));
    expect(venueInReach(40, z, h, [v], proving, none)).toBe(null);
    expect(venueInReach(40, z, h, [v], proving, new Set([0]))).toBe(v);
  });
  it('every player venueInReach serves can walk to a buyer spot: maxBuyerHeight is no taller than the walk-in check\'s body', () => {
    expect(playerRadius(V.maxBuyerHeight)).toBeLessThanOrEqual(V.body + 1e-12); expect(V.standOff).toBeGreaterThanOrEqual(V.body);
    for (let k = 0; 0.1524 * 2 ** k <= V.maxBuyerHeight; k++) expect(venueInReach(bar.x, bar.z, 0.1524 * 2 ** k, vs, proving, none)).toBe(bar);   // every real height that may buy, at the generated spot
  });
  it('the nearest open counter wins, ties to the lower id', () => {
    const a: Venue = { ...bar, id: 3 }, b: Venue = { ...bar, id: 1 }, c: Venue = { ...bar, id: 0, cx: bar.cx + bar.fx * 0.3, cz: bar.cz + bar.fz * 0.3 };
    expect(venueInReach(bar.x, bar.z, HB, [a, b], proving, none)).toBe(b);
    expect(venueInReach(bar.x, bar.z, HB, [a, b, c], proving, none)).toBe(c);
  });
});
