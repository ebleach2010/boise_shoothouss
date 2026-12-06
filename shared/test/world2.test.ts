import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { World, type MapData, type Nearby, SURFACE_KINDS } from '@dr/shared';

const map = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData;
const w = new World(map);
const near = (): Nearby => ({ b: [], c: [], t: [] });
const ascending = (a: number[]) => a.every((v, i) => i === 0 || v > a[i - 1]);

/** A flat test map with one feature of each kind, long axis along +x (angle 0) except the ramp, which points along +z. */
const flat = (surf: number[][]): MapData => ({
  meta: { name: 't', radius: 500, source: '', license: '', seed: 1, tallest: { i: 0, h: 10, n: 't' }, center: { lon: 0, lat: 0, label: '' } },
  buildings: [{ h: 10, c: 'office', p: [100, 100, 110, 100, 110, 110, 100, 110] }], roads: [], areas: [], waterways: [], cars: [], trees: [], spawns: [[0, 0, 0]], surf,
});

describe('World.gather', () => {
  it('returns ascending ids without repeats, also across many cells', () => {
    const n = w.gather(-200, -200, 200, 200, near());
    expect(n.b.length).toBeGreaterThan(50); expect(ascending(n.b)).toBe(true); expect(ascending(n.c)).toBe(true); expect(ascending(n.t)).toBe(true);
  });
  it('contains everything that is really there and reuses the output arrays', () => {
    const out = near(); const b = w.buildings[3], c = w.cars[0], t = w.trees[0];
    expect(w.gather(b.cx - 1, b.cz - 1, b.cx + 1, b.cz + 1, out).b).toContain(3);
    expect(w.gather(c.x - 1, c.z - 1, c.x + 1, c.z + 1, out).c).toContain(0); expect(out.b).not.toContain(3); // cleared between calls
    expect(w.gather(t.x - 1, t.z - 1, t.x + 1, t.z + 1, out).t).toContain(0);
    // a big building spanning several cells is still listed once
    const big = w.buildings.reduce((a, q) => (q.area > a.area ? q : a)); const g = w.gather(big.minX, big.minZ, big.maxX, big.maxZ, out);
    expect(g.b.filter((id) => id === big.id).length).toBe(1);
    expect(w.gather(5000, 5000, 5001, 5001, out)).toEqual({ b: [], c: [], t: [] });
  });
  it('is a superset of what collideCircle can touch', () => {
    const out = near(); let checked = 0;
    for (let i = 0; i < 400; i++) {
      const x = ((i * 37) % 600) - 300, z = ((i * 91) % 600) - 300; const hits: number[] = []; const pos = { x, z };
      w.collideCircle(pos, 3, 50, { rampage: true, hits }); if (!hits.length) continue;
      w.gather(x - 3, z - 3, x + 3, z + 3, out); for (const id of hits) expect(out.b).toContain(id); checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe('World.surfaceHeight and groundBelow', () => {
  it('Boise is flat and has no surface features', () => {
    expect(w.surf).toEqual([]); for (const s of map.spawns.slice(0, 20)) expect(w.surfaceHeight(s[0], s[1])).toBe(0);
  });
  it('groundBelow finds roofs, parked cars, tree tops and the street', () => {
    const b = w.buildings[3]; expect(b.doorEdges).toBeUndefined(); expect(w.pointInBuilding(b, b.cx, b.cz)).toBe(true);
    expect(w.groundBelow(b.cx, b.h + 5, b.cz)).toBeCloseTo(b.h, 9);
    expect(w.groundBelow(b.cx, b.h + 5, b.cz, new Set([3]))).toBe(0); // a destroyed building has no roof
    const c = w.cars[0]; expect(w.groundBelow(c.x, 10, c.z)).toBeCloseTo(1.45, 9);
    const t = w.trees[0]; expect(w.groundBelow(t.x, 50, t.z)).toBeCloseTo(t.h * 0.6, 9);
    const s = map.spawns[0]; expect(w.buildingAt(s[0], s[1])).toBeNull(); expect(w.groundBelow(s[0], 5, s[1])).toBe(0);
    const hollow = w.buildings.find((q) => !!q.doorEdges && w.pointInBuilding(q, q.cx, q.cz))!;
    expect(w.groundBelow(hollow.cx, hollow.h + 2, hollow.cz)).toBeCloseTo(hollow.h, 9);
  });
  it('pads, bumps and ramps have the documented profiles', () => {
    expect(SURFACE_KINDS).toEqual(['pad', 'bump', 'ramp']);
    const t = new World(flat([[0, 0, 0, 0, 4, 2, 0.15], [1, 20, 0, 0, 3, 0.5, 0.1], [2, 40, 0, Math.PI / 2, 5, 2, 1]]));
    expect(t.surf.length).toBe(3);
    // pad: flat top inside, nothing outside
    expect(t.surfaceHeight(0, 0)).toBe(0.15); expect(t.surfaceHeight(3.9, 1.9)).toBe(0.15); expect(t.surfaceHeight(4.1, 0)).toBe(0); expect(t.surfaceHeight(0, 2.1)).toBe(0);
    // bump: parabola across the short axis, 0 at the edges
    expect(t.surfaceHeight(20, 0)).toBe(0.1); expect(t.surfaceHeight(20, 0.25)).toBeCloseTo(0.075, 12); expect(t.surfaceHeight(22, -0.25)).toBeCloseTo(0.075, 12);
    expect(t.surfaceHeight(20, 0.5)).toBe(0); expect(t.surfaceHeight(20, 0.6)).toBe(0);
    // ramp along +z (angle pi / 2): 0 at z = -5, 0.5 at the middle, 1 at z = +5; 2 m to each side
    expect(t.surfaceHeight(40, 0)).toBeCloseTo(0.5, 12); expect(t.surfaceHeight(40, -5)).toBeCloseTo(0, 12); expect(t.surfaceHeight(40, 4.999)).toBeCloseTo(0.9999, 4);
    expect(t.surfaceHeight(41.9, 2.5)).toBeCloseTo(0.75, 12); expect(t.surfaceHeight(42.1, 0)).toBe(0); expect(t.surfaceHeight(40, 5.2)).toBe(0);
    // groundBelow sees features, and a roof above one wins
    expect(t.groundBelow(0, 3, 0)).toBe(0.15); expect(t.groundBelow(200, 3, 200)).toBe(0); expect(t.groundBelow(105, 30, 105)).toBeCloseTo(10, 9);
  });
  it('overlapping features: the highest wins', () => {
    const t = new World(flat([[0, 0, 0, 0, 4, 4, 0.2], [0, 1, 0, 0, 1, 1, 0.5]]));
    expect(t.surfaceHeight(1, 0)).toBe(0.5); expect(t.surfaceHeight(-2, 0)).toBe(0.2);
  });
});
