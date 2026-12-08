import { describe, it, expect } from 'vitest';
import {
  CONFIG, World, type MapData, type MapBuilding, type MapRoad, type Interior, mulberry32, lightFalloff, luminance, LightField, generateStaticLights, type LightTile, type RGB, type StaticLight, type Venue,
} from '@dr/shared';

/**
 * The baked field against geometry small enough to work out by hand: one east-west road, a solid house S south of it
 * (walls off the grid lines on purpose) and an empty enterable shop H north of it with a door in its south and north walls.
 */
const NONE = new Set<number>(); const S = 0, H = 1; const F = CONFIG.light.field, Q = F.maxLum / 255;
const WALL = 0.03;   // ground within a cell of a wall is interpolated towards the light at the wall's foot: off by less than the light changes over that cell
const mkMap = (buildings: MapBuilding[], roads: MapRoad[] = [], cars: number[][] = []): MapData => ({
  meta: { name: 'test', radius: 400, source: '', license: '', seed: 1, tallest: { i: 0, h: 10, n: 't' }, center: { lon: 0, lat: 0, label: '' } },
  buildings, roads, areas: [], waterways: [], cars, trees: [], spawns: [],
});
const rect = (x0: number, z0: number, x1: number, z1: number, h: number, c = 'house', d?: number[]): MapBuilding => ({ h, c, p: [x0, z0, x1, z0, x1, z1, x0, z1], ...(d ? { d } : {}) });
const ROAD: MapRoad = { c: 'primary', w: 10, p: [-150, 0, 150, 0] };
const town = (more: MapBuilding[] = []) => {
  const w = new World(mkMap([rect(-10.5, 12.3, 10.5, 22.3, 9), rect(30.5, -28.5, 50.5, -8.5, 6, 'retail', [2, 0]), ...more], [ROAD]));
  const room = w.getInterior(w.buildings[H]); room.boxes.length = 0; room.partitions.length = 0;   // an empty room: every shadow in these tests is a wall
  return w;
};
const lamp = (id: number, x: number, y: number, z: number, range: number, o: Partial<StaticLight> = {}): StaticLight => ({ id, kind: 'street', x, y, z, range, cr: 1, cg: 1, cb: 1, bid: -1, inside: false, ...o });
/** What a lamp would throw on the ground at (x, z) with nothing in the way. */
const open = (l: StaticLight, x: number, z: number) => l.cr * lightFalloff((x - l.x) ** 2 + (F.sampleY - l.y) ** 2 + (z - l.z) ** 2, l.range);
const rgb: RGB = { r: 0, g: 0, b: 0 };
const at = (f: LightField, x: number, z: number, destroyed = NONE, lod: 0 | 1 | 2 = 0) => f.sample(x, z, destroyed, rgb, lod).r;
/** LightTile.data filtered the way a GPU does it: plain bilinear, no idea of walls. */
const gpu = (f: LightField, x: number, z: number) => {
  const ix = Math.floor(x / 40), iz = Math.floor(z / 40), t = f.tile(ix, iz, 0, NONE), i = Math.floor(x - ix * 40), j = Math.floor(z - iz * 40), fx = x - ix * 40 - i, fz = z - iz * 40 - j, o = (j * 41 + i) * 3;
  return ((t.data[o] * (1 - fx) + t.data[o + 3] * fx) * (1 - fz) + (t.data[o + 123] * (1 - fx) + t.data[o + 126] * fx) * fz) * Q;
};
const corner = (t: LightTile, x: number, z: number, layer: Uint8Array | null = t.data) => layer![((z - t.iz * 40) * 41 + (x - t.ix * 40)) * 3];

describe('light field: one lamp on an open street', () => {
  const street = lamp(0, 0, 7.5, 6.2, 20); const f = new LightField(town(), [street]);
  it('is bright under the lamp, falls off monotonically along the street and ends at the range', () => {
    expect(at(f, 0.5, 6.5)).toBeGreaterThan(0.7); expect(at(f, 0.5, 6.5)).toBeCloseTo(open(street, 0.5, 6.5), 1.7);
    let prev = at(f, 0.5, 0.5);
    for (let x = 1.5; x < 30; x++) {
      const v = at(f, x, 0.5); expect(v).toBeLessThanOrEqual(prev); if (prev > 0.02) expect(v).toBeLessThan(prev);
      expect(Math.abs(v - open(street, x, 0.5))).toBeLessThan(0.02); expect(at(f, -x, 0.5)).toBeCloseTo(v, 12);
      prev = v;
    }
    const reach = Math.sqrt(20 * 20 - 7.4 * 7.4);   // 18.6 m along the ground
    expect(at(f, reach - 4, 6.2)).toBeGreaterThan(0.02); for (const x of [reach + 2, 25, 60]) expect(at(f, x, 6.2)).toBe(0);
  });
  it('holds the documented bytes: quantised raw light, then the one-tap bounce over the four neighbours', () => {
    const t = f.tile(0, 0, 0, NONE); const raw = (x: number, z: number) => Math.min(255, Math.round(open(street, x, z) * 255 / F.maxLum));
    for (const [x, z] of [[3, 2], [8, 5], [12, 1], [15, 9], [1, 6]]) {   // corners in the open, clear of both buildings
      const want = Math.round(raw(x, z) * (1 - F.bounce) + F.bounce * (raw(x - 1, z) + raw(x + 1, z) + raw(x, z - 1) + raw(x, z + 1)) / 4);
      expect([corner(t, x, z), t.data[((z * 41) + x) * 3 + 1], t.data[((z * 41) + x) * 3 + 2]]).toEqual([want, want, want]);
      expect(at(f, x, z)).toBe(want * Q);   // a sample on a corner is that corner's byte, exactly
    }
    for (let b = 0; b < 256; b++) expect(Math.round(b * Q * 255 / F.maxLum)).toBe(b);   // byte -> light -> byte
  });
  it('quantises per channel and clamps at light.field.maxLum', () => {
    const keep = F.bounce; F.bounce = 0;
    try {
      const hot = lamp(0, 5, 3, 5, 10, { cr: 6, cg: 0.7, cb: 0.2 }); const g = new LightField(town(), [hot]); const t = g.tile(0, 0, 0, NONE);
      for (const [x, z] of [[5, 5], [7, 6], [2, 9], [11, 3]]) {
        const k = lightFalloff((x - 5) ** 2 + 2.9 ** 2 + (z - 5) ** 2, 10), o = (z * 41 + x) * 3;
        expect([t.data[o], t.data[o + 1], t.data[o + 2]]).toEqual([6 * k, 0.7 * k, 0.2 * k].map((v) => Math.min(255, Math.round(v * 255 / F.maxLum))));
      }
      expect(g.sample(5, 5, NONE, rgb)).toEqual({ r: F.maxLum, g: Math.round(0.7 * lightFalloff(2.9 ** 2, 10) * 127.5) * Q, b: Math.round(0.2 * lightFalloff(2.9 ** 2, 10) * 127.5) * Q });
    } finally { F.bounce = keep; }
  });
});

describe('light field: walls', () => {
  const flood = lamp(0, 0, 7.5, 6.2, 40);   // 6 m north of the house, strong enough to reach well past it
  it('a solid building leaves the ground behind it dark, and its own footprint', () => {
    const f = new LightField(town(), [flood]);
    for (let x = -8.5; x <= 8.5; x += 1.7) for (let z = 22.31; z < 31; z += 1.3) expect(at(f, x, z)).toBe(0);          // the alley behind the house
    expect(open(flood, 0.5, 24.5)).toBeGreaterThan(0.5);                                                                 // ...which the lamp would light well
    expect(at(f, 24.5, 16.5)).toBeCloseTo(open(flood, 24.5, 16.5), 1.7); expect(at(f, 24.5, 16.5)).toBeGreaterThan(0.2); // further away, but beside the house
    for (let x = -10; x <= 10; x += 2.5) for (let z = 12.5; z < 22.3; z += 1.1) expect(at(f, x, z)).toBe(0);            // inside the solid house
    const t = f.tile(0, 0, 0, NONE); for (const [x, z] of [[0, 15], [5, 17], [9, 20], [3, 14]]) expect(corner(t, x, z)).toBe(0);   // corners deeper than the skirt hold nothing
    expect(f.tile(-1, 0, 0, NONE).data.some((b) => b > 0)).toBe(true);
    const idle = new LightField(town(), [flood]); expect(at(idle, 0.5, 17.5)).toBe(0); expect(idle.peek(0, 0, 0)).toBeUndefined(); expect(idle.rays).toBe(0);   // and asking about a point inside one costs nothing
  });
  it('light runs right up to a lit wall and stops there: half a metre either side differs by everything', () => {
    const f = new LightField(town(), [flood]);
    for (const x of [-7.3, 0.5, 4.2, 8.4]) {   // clear of the house's corners, where the shadow of its side walls begins
      expect(at(f, x, 11.8)).toBeCloseTo(open(flood, x, 11.8), 1.7); expect(at(f, x, 11.8)).toBeGreaterThan(0.7);
      expect(Math.abs(at(f, x, 12.29) - open(flood, x, 12.29))).toBeLessThan(WALL);   // at the foot of the wall: no dark fringe from the corners inside
      expect(Math.abs(gpu(f, x, 12.29) - open(flood, x, 12.29))).toBeLessThan(WALL);  // ...also for a renderer that only filters the bytes
      expect(at(f, x, 12.8)).toBe(0); expect(at(f, x, 12.31)).toBe(0);
      expect(gpu(f, x, 22.31)).toBe(0);                                  // and nothing comes out of the far wall
    }
  });
  it('an enterable building is lit from outside only through its door openings', () => {
    const door = lamp(0, 40.5, 2.6, -5, 12); const f = new LightField(town(), [door]);   // 3.5 m in front of the south door (door centre x = 40.5, 1.7 m wide)
    for (const x of [33.5, 36.5, 46.2]) {
      expect(at(f, x, -8.0)).toBeCloseTo(open(door, x, -8.0), 1.5); expect(Math.abs(at(f, x, -8.49) - open(door, x, -8.49))).toBeLessThan(WALL);   // pavement, up to the wall
      expect(Math.abs(gpu(f, x, -8.49) - open(door, x, -8.49))).toBeLessThan(WALL);
      expect(open(door, x, -9.0)).toBeGreaterThan(0.15); expect(at(f, x, -8.51)).toBe(0); expect(at(f, x, -9.0)).toBe(0); expect(at(f, x, -12.5)).toBe(0);   // behind the wall
    }
    expect(at(f, 40.5, -9.0)).toBeGreaterThan(0.6);                                                          // in line with the door: the fan of light it lets in
    expect(at(f, 40.5, -12.5)).toBeCloseTo(open(door, 40.5, -12.5), 1.5); expect(at(f, 40.5, -12.5)).toBeGreaterThan(0.25);   // ...is exact where it is wider than the blur
    expect(open(door, 36.5, -12.5)).toBeGreaterThan(0.15); expect(at(f, 36.5, -12.5)).toBe(0);               // and has an edge: the door jamb's shadow
    expect(at(f, 33.5, -20.5)).toBe(0); expect(at(f, 47.5, -15.5)).toBe(0);   // inside, but the doorway is not between it and the lamp
    expect(f.tile(0, -1, 0, NONE).inner).not.toBeNull(); expect(f.tile(-2, 0, 0, NONE).inner).toBeNull();
  });
  it('an interior lamp lights its room, the doorstep, and nothing else outside', () => {
    const bulb = lamp(0, 40.5, 2.8, -13.5, 12, { kind: 'interior', bid: H, inside: true }); const f = new LightField(town(), [bulb]);
    for (const [x, z] of [[36.5, -13.5], [44.5, -18.5], [40.5, -9.5], [31.2, -12.5]]) { expect(at(f, x, z)).toBeCloseTo(open(bulb, x, z), 1.5); expect(at(f, x, z)).toBeGreaterThan(0.1); }
    expect(at(f, 30.51, -12.5)).toBeGreaterThan(0.08);                        // lit right up to the inside of the west wall...
    for (const x of [30.49, 30.0, 29.5, 27]) expect(at(f, x, -12.5)).toBe(0);  // ...and dark from the first centimetre outside it
    expect(gpu(f, 30.3, -12.5)).toBe(0);
    expect(at(f, 40.5, -8.0)).toBeGreaterThan(0.2);                           // on the doorstep, within light.door.out of the door
    expect(open(bulb, 40.5, -5)).toBeGreaterThan(0.05); expect(at(f, 40.5, -5.0)).toBe(0); expect(at(f, 40.5, -6.0)).toBe(0);   // further out the rule cuts it off
  });
  it('a partition stops light and the bounce does not carry it across', () => {
    const w = town(); w.getInterior(w.buildings[H]).partitions.push({ ax: 30.5, az: -16.4, bx: 50.5, bz: -16.4 });
    const bulb = lamp(0, 40.5, 2.8, -13.5, 12, { kind: 'interior', bid: H, inside: true }); const f = new LightField(w, [bulb]), g = new LightField(town(), [bulb]);
    expect(at(g, 40.5, -18.5)).toBeGreaterThan(0.3); expect(at(f, 40.5, -18.5)).toBe(0); expect(at(f, 36.5, -17.5)).toBe(0);
    for (let x = 32; x <= 49; x++) {   // the lit row, then nothing: not even the 15 % blur
      const t = f.tile(Math.floor(x / 40), -1, 0, NONE); expect(corner(t, x, -17, t.inner)).toBe(0); expect(corner(t, x, -16, t.inner)).toBeGreaterThan(15);
    }
    expect(at(f, 36.5, -15.5)).toBeCloseTo(at(g, 36.5, -15.5), 2);
  });
  it('a sample never reads a corner across a partition: the next room is dark from the first centimetres behind it', () => {
    const sealed = { kind: 'interior' as const, bid: H, inside: true };
    for (const pz of [-16.4, -16, -15.75]) {   // between two grid lines; ON one (its corners are lit from both rooms); a quarter of a cell off one
      const w = town(); w.getInterior(w.buildings[H]).partitions.push({ ax: 30.5, az: pz, bx: 50.5, bz: pz });
      const bulb = lamp(0, 40.5, 2.8, -13.5, 12, sealed), dim = lamp(1, 40.5, 2.8, -20.5, 12, { ...sealed, cr: 0.3, cg: 0.3, cb: 0.3 });   // one lamp either side of it
      const f = new LightField(w, [bulb]), both = new LightField(w, [bulb, dim]), only = new LightField(w, [{ ...dim, id: 0 }]);
      for (const d of [0.1, 0.35, 0.6, 0.9]) for (const x of [34.5, 37.5, 40.5, 44.2, 46.5]) {
        expect(open(bulb, x, pz - d)).toBeGreaterThan(0.25);                                   // what would leak
        expect(at(f, x, pz - d)).toBe(0);                                                      // behind the partition: nothing of the lamp
        expect(at(only, x, pz - d)).toBeGreaterThan(0.01); expect(at(both, x, pz - d)).toBe(at(only, x, pz - d));   // with a lamp of its own that room holds exactly that lamp's light
        expect(Math.abs(at(f, x, pz + d) - open(bulb, x, pz + d))).toBeLessThan(0.1); expect(at(f, x, pz + d)).toBeGreaterThan(0.25);   // the lit room stays lit right up to the partition
      }
      if (pz === -16) for (let x = 32; x <= 49; x++) {   // the corners on the partition see both lamps; their neighbours take no bounce from them
        const t = both.tile(Math.floor(x / 40), -1, 0, NONE), u = only.tile(Math.floor(x / 40), -1, 0, NONE), lit = f.tile(Math.floor(x / 40), -1, 0, NONE);
        expect(corner(lit, x, -16, lit.inner)).toBeGreaterThan(15); expect(corner(lit, x, -17, lit.inner)).toBe(0); expect(corner(t, x, -17, t.inner)).toBe(corner(u, x, -17, u.inner));
      }
    }
  });
  it('the bounce runs along the floor: a shelf takes none of it, and the dark under the shelf dims nothing beside it', () => {
    const w = town(); w.getInterior(w.buildings[H]).boxes.push({ x: 36, z: -20, hu: 1.5, hv: 0.6, ux: 1, uz: 0, h: 1.2, clear: 0, kind: 'shelf' });   // over the corners (35..37, -20)
    const bulb = lamp(0, 40.5, 2.8, -13.5, 12, { kind: 'interior', bid: H, inside: true }); const f = new LightField(w, [bulb]), sharp = new LightField(w, [bulb]); const keep = F.bounce;
    F.bounce = 0; try { sharp.tile(0, -1, 0, NONE); } finally { F.bounce = keep; }   // bounce 0: the final bytes ARE the raw bytes
    const t = f.tile(0, -1, 0, NONE), s = sharp.peek(0, -1, 0)!, raw = (x: number, z: number) => corner(s, x, z, s.inner);
    for (const x of [35, 36, 37]) {
      expect(raw(x, -20)).toBe(0); expect(raw(x, -19)).toBeGreaterThan(30);   // under the shelf; the lit floor in front of it
      expect(corner(t, x, -20, t.inner)).toBe(0);
      expect(corner(t, x, -19, t.inner)).toBe(Math.round(raw(x, -19) * (1 - keep) + (raw(x - 1, -19) + raw(x + 1, -19) + raw(x, -18)) * (keep / 3)));   // the three neighbours it sees along the floor
    }
  });
  it('a floor corner within the ray tolerance of its wall stays dark: light from outside is judged by the door openings before any ray', () => {
    const w = town([rect(59.99, -28.5, 79.99, -8.5, 6, 'retail', [2])]); const room = w.getInterior(w.buildings[2]); room.boxes.length = 0; room.partitions.length = 0;   // its west wall 1 cm outside the grid line x = 60
    const post = lamp(0, 56, 2.6, -18.5, 12); const f = new LightField(w, [post]), t = f.tile(1, -1, 0, NONE);
    for (const z of [-20, -18, -16]) {
      expect(w.buildingAt(60, z)?.id).toBe(2); expect(w.lineOfSight(post.x, post.y, post.z, 60, F.sampleY, z)).toBe(true);   // World.lineOfSight forgives the last 2 cm: the ray alone would light the corner through the wall
      expect(corner(t, 60, z, t.inner)).toBe(0); expect(at(f, 60, z)).toBe(0); expect(at(f, 60.4, z + 0.5)).toBe(0);
      expect(at(f, 59.9, z)).toBeGreaterThan(0.2);   // the pavement is lit up to that wall
    }
  });
  it('a lit shop does not light the dark shop next door, nor one whose footprint overlaps its own', () => {
    for (const [x0, lx] of [[50.5, 44.5], [48.5, 49.5]]) {   // sharing H's east wall; then pushed 2 m into H (the map has such pairs), with H's lamp hanging in the overlap
      const w = town([rect(x0, -28.5, x0 + 20, -8.5, 6, 'retail', [2])]); const next = w.getInterior(w.buildings[2]); next.boxes.length = 0; next.partitions.length = 0;
      const bulb = lamp(0, lx, 2.8, -18.5, 12, { kind: 'interior', bid: H, inside: true }); const f = new LightField(w, [bulb]);
      expect(w.buildingAt(50, -18)?.id).toBe(H); expect(at(f, 50.3, -18.5)).toBeGreaterThan(0.25);   // H is lit up to its east wall (x = 50.5)
      for (const x of [50.6, 50.85, 51.1, 51.4]) for (const z of [-18.5, -17.75, -16.2]) {   // 0.1 to 0.9 m beyond the wall
        expect(w.buildingAt(x, z)?.id).toBe(2); expect(open(bulb, x, z)).toBeGreaterThan(0.25); expect(at(f, x, z)).toBe(0);
      }
    }
  });
  it('at the coarse levels a parked car casts no shadow (a corner under one would smear over its whole cell); buildings still do', () => {
    const w = new World(mkMap([rect(-10.5, 12.3, 10.5, 22.3, 9)], [], [[8, 0, 0, 0]]));   // a car 5.75..10.25 m east of the lamp, the solid house south of it
    const post = lamp(0, 0, 7.5, 0, 40); const f = new LightField(w, [post]);
    for (const x of [8, 11]) {   // under the car; in its shadow behind it (which ends 12.5 m out)
      expect(open(post, x, 0)).toBeGreaterThan(0.6); expect(at(f, x, 0)).toBe(0);
      for (const lod of [1, 2] as const) expect(Math.abs(at(f, x, 0, NONE, lod) - open(post, x, 0))).toBeLessThan(0.03);
    }
    expect(at(f, 16, 0)).toBeGreaterThan(0.4);   // past the shadow the fine level is lit again
    for (const lod of [0, 1, 2] as const) { expect(at(f, 0.5, 24.5, NONE, lod)).toBe(0); expect(at(f, 5, 27, NONE, lod)).toBe(0); expect(at(f, -20, 0, NONE, lod)).toBeGreaterThan(0.4); }   // the alley behind the house; the open street
  });
  it('a point is judged by where it stands, not by its cell: a wall thinner than a cell, a tip of a room no corner falls in', () => {
    const spike: MapBuilding = { h: 6, c: 'retail', d: [0], p: [70.5, -10.5, 80.5, -10.5, 80.5, -0.5, 75.9, -0.5, 75.55, 2.4, 75.2, -0.5, 70.5, -0.5] };   // a shop with a 0.7 m wide tip pointing south
    const w = town([rect(60.3, -20, 60.7, 30, 4), spike]); const room = w.getInterior(w.buildings[3]); room.boxes.length = 0; room.partitions.length = 0;
    const street = lamp(0, 66, 7.5, 3, 30), ceiling = lamp(1, 75.5, 2.8, -5.5, 12, { kind: 'interior', bid: 3, inside: true });
    const f = new LightField(w, [street, ceiling]), dark = new LightField(w, [street]);
    for (const [x, z] of [[60.5, 6.5], [60.31, 3.2], [60.69, -4.5]]) { expect(w.buildingAt(x, z)?.id).toBe(2); expect(at(f, x, z)).toBe(0); expect(gpu(f, x, z)).toBeGreaterThan(0.1); }   // inside the wall, between lit and dark corners
    expect(at(f, 61.5, 6.5)).toBeGreaterThan(0.6); expect(at(f, 59, 6.5)).toBe(0); expect(at(f, 57.5, 2.5)).toBe(0);   // its lit side; its shadow, whole from the first corner behind it
    expect(w.buildingAt(75.55, 0.5)?.id).toBe(3); for (const [i, j] of [[75, 0], [76, 0], [75, 1], [76, 1]]) expect(w.buildingAt(i, j)).toBeNull();
    expect(at(f, 75.55, 0.5)).toBe(Math.round(open(ceiling, 75.55, 0.5) * 255 / F.maxLum) * Q); expect(at(f, 75.55, 0.5)).toBeGreaterThan(0.4);   // the room's own lamp, worked out on the spot
    expect(at(dark, 75.55, 0.5)).toBe(0);                                                                   // and none of the street light around it
    expect(at(dark, 75.1, 0.5)).toBeGreaterThan(0.5); expect(at(f, 75.1, 0.5)).toBe(at(dark, 75.1, 0.5));   // 20 cm outside the tip: the street, and nothing of the room
  });
  it('destroying a building removes its lights and lets light through where it stood, after invalidate', () => {
    const sign = lamp(1, 15, 2.6, 30, 9, { kind: 'door', bid: S }); const f = new LightField(town(), [flood, sign]);
    while (f.bake(0, 20, 70, 0, NONE, 1e9)) { /* everything around it is baked with the house standing */ }
    expect(at(f, 0.5, 24.5)).toBe(0); expect(at(f, 0.5, 12.8)).toBe(0); expect(at(f, 0.5, 42.5)).toBe(0); expect(at(f, 15.5, 30.5)).toBeGreaterThan(0.6); expect(f.version).toBe(0);
    const gone = new Set([S]); f.invalidate(S); expect(f.version).toBe(1);
    expect(at(f, 0.5, 42.5, gone)).toBeGreaterThan(0.01);   // the far end of its shadow lay in the next tile: that one was dropped too
    expect(at(f, 0.5, 24.5, gone)).toBeCloseTo(open(flood, 0.5, 24.5), 1.7); expect(at(f, 0.5, 24.5, gone)).toBeGreaterThan(0.5);   // the shadow lifts
    expect(at(f, 0.5, 12.8, gone)).toBeCloseTo(open(flood, 0.5, 12.8), 1.7);                                                        // light where the wall stood
    expect(at(f, 15.5, 30.5, gone)).toBeCloseTo(open(flood, 15.5, 30.5), 1.7); expect(at(f, 15.5, 30.5, gone)).toBeLessThan(0.3);   // its own lamp is out
    const fresh = new LightField(town(), [flood, sign]);   // a field that never saw the building standing agrees to the bit
    for (let i = 0; i < 300; i++) { const x = -30 + (i % 20) * 3.1, z = -5 + Math.floor(i / 20) * 3.9; expect(f.sample(x, z, gone, { r: 0, g: 0, b: 0 })).toEqual(fresh.sample(x, z, gone, { r: 0, g: 0, b: 0 })); }
    f.invalidate(99999); expect(f.version).toBe(1);   // not a building: nothing happens
  });
  it('invalidate drops every tile the building or one of its lamps can change: a full light range away, plus the cells a skirt and the bounce reach', () => {
    const R = 20, reach = Math.sqrt(R * R - (2.6 - F.sampleY) ** 2);   // how far along the ground a door lamp at 2.6 m throws light
    // The house's own lamp stands (a) 15 m, (b) just over a light range short of the tile that begins at x = 40: in (b) its light ends in the
    // last cell before the edge, and reaches the tile's first column of corners only through the one-tap bounce.
    for (const [lx, cr] of [[25, 1], [40 - reach - 0.4, 60]]) {
      const sign = lamp(0, lx, 2.6, 30, R, { kind: 'door', bid: S, cr, cg: cr, cb: cr }); const f = new LightField(town(), [sign]), gone = new Set([S]);
      const before = f.tile(1, 0, 0, NONE); expect(before.left).toBe(0); expect(corner(before, 40, 30)).toBeGreaterThan(0); if (cr > 1) { expect(40 - lx).toBeGreaterThan(R); expect(corner(before, 41, 30)).toBe(0); }
      f.invalidate(S); expect(f.peek(1, 0, 0)).toBeUndefined();
      const after = f.tile(1, 0, 0, gone), fresh = new LightField(town(), [sign]).tile(1, 0, 0, gone);
      expect(Buffer.compare(after.data, fresh.data)).toBe(0); expect(after.data.every((v) => v === 0)).toBe(true);
    }
    const far = new LightField(town(), [lamp(0, 25, 2.6, 30, R, { kind: 'door', bid: S })]); far.tile(2, 0, 0, NONE); far.tile(1, 2, 0, NONE);
    far.invalidate(S); expect(far.peek(2, 0, 0)?.left).toBe(0); expect(far.peek(1, 2, 0)?.left).toBe(0);   // and no further: a tile 55 m east and one 50 m south stay
  });
  it('the bounce is the documented one-tap blur also across a hard shadow edge, where it shows', () => {
    const flood = lamp(0, 0, 7.5, 6.2, 40); const blurred = new LightField(town(), [flood]), sharp = new LightField(town(), [flood]); const keep = F.bounce;
    const w = town(), tiles: [number, number][] = [[0, 0], [-1, 0], [0, -1], [-1, -1]]; let lifted = 0, dimmed = 0, n = 0;
    F.bounce = 0; try { for (let ix = -2; ix <= 1; ix++) for (let iz = -2; iz <= 1; iz++) sharp.tile(ix, iz, 0, NONE); } finally { F.bounce = keep; }   // bounce 0: the final bytes ARE the raw bytes
    const raw = (x: number, z: number) => { const t = sharp.peek(Math.floor(x / 40), Math.floor(z / 40), 0)!; return corner(t, x, z); };
    for (const [ix, iz] of tiles) {
      const t = blurred.tile(ix, iz, 0, NONE);
      for (let z = iz * 40; z < iz * 40 + 40; z++) for (let x = ix * 40; x < ix * 40 + 40; x++) {
        if ([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([i, j]) => w.buildingAt(x + i, z + j))) continue;   // in the open with four open neighbours
        const want = Math.round(raw(x, z) * (1 - keep) + (raw(x - 1, z) + raw(x + 1, z) + raw(x, z - 1) + raw(x, z + 1)) * (keep / 4)); n++;
        expect(corner(t, x, z)).toBe(want); if (raw(x, z) === 0 && want > 0) lifted++; if (want < raw(x, z) - 2) dimmed++;
      }
    }
    expect(n).toBeGreaterThan(5000); expect(lifted).toBeGreaterThan(10); expect(dimmed).toBeGreaterThan(10);   // shadow corners along the edge of the house's shadow gain light, lit ones beside them lose some
  });
});

describe('light field: one answer whatever the order, the budget or the tile', () => {
  const world = town(); const lights = generateStaticLights(world, [], 3);
  const tiles: [number, number][] = []; for (let ix = -3; ix <= 2; ix++) for (let iz = -2; iz <= 1; iz++) tiles.push([ix, iz]);
  const same = (a: LightField, b: LightField, lod: 0 | 1 | 2 = 0) => {
    for (const [ix, iz] of tiles) {
      const p = a.tile(ix, iz, lod, NONE), q = b.tile(ix, iz, lod, NONE);
      expect(Buffer.compare(p.data, q.data)).toBe(0); expect(p.inner === null).toBe(q.inner === null); if (p.inner) expect(Buffer.compare(p.inner, q.inner!)).toBe(0);
      expect(p.left).toBe(0); expect(q.left).toBe(0);
    }
  };
  it('the generated town has every kind of light in it', () => {
    const kinds = new Set(lights.map((l) => l.kind)); expect([...kinds].sort()).toEqual(['door', 'interior', 'street']); expect(lights.length).toBeGreaterThan(15);
  });
  it('bakes the same bytes row by row, from a small prefetch budget, and corner by corner from samples', () => {
    const whole = new LightField(world, lights); for (const [ix, iz] of tiles) whole.tile(ix, iz, 0, NONE);
    const budgeted = new LightField(world, lights); let calls = 0, charged = 0;
    for (;;) { const used = budgeted.bake(13, -7, 135, 0, NONE, 37); if (!used) break; expect(used).toBeLessThan(37 + 120); charged += used; calls++; }   // a call may finish the corner it is on, no more
    expect(calls).toBeGreaterThan(50); expect(charged).toBeGreaterThanOrEqual(budgeted.rays);
    for (const [ix, iz] of tiles) expect(budgeted.peek(ix, iz, 0)?.left).toBe(0);
    const before = budgeted.rays; same(whole, budgeted); expect(budgeted.rays).toBe(before);   // the prefetch left nothing to do
    const sampled = new LightField(world, lights), rng = mulberry32(5), probe = new LightField(world, lights), a: RGB = { r: 0, g: 0, b: 0 }, b: RGB = { r: 0, g: 0, b: 0 };
    for (let i = 0; i < 4000; i++) {
      const x = -120 + rng() * 240, z = -80 + rng() * 160;
      sampled.sample(x, z, NONE, a); whole.sample(x, z, NONE, b); expect(a).toEqual(b);          // lazily baked corners against the finished tiles
      if (i % 40 === 0) { probe.sample(x, z, NONE, a); expect(a).toEqual(b); }
    }
    expect(sampled.rays).toBeLessThan(whole.rays); same(whole, sampled);
    expect(probe.rays).toBeLessThan(whole.rays / 5);   // a hundred samples do not bake the town
  });
  it('coarser levels are just as order-free', () => {
    for (const lod of [1, 2] as const) {
      const whole = new LightField(world, lights); for (const [ix, iz] of [...tiles].reverse()) whole.tile(ix, iz, lod, NONE);
      const budgeted = new LightField(world, lights); while (budgeted.bake(-40, 20, 200, lod, NONE, 11)) { /* until done */ }
      same(whole, budgeted, lod); expect(whole.tile(0, 0, lod, NONE).data.length).toBe((F.cells[lod] + 1) ** 2 * 3);
    }
  });
  it('neighbouring tiles hold identical bytes along their shared edge, and samples are continuous across it', () => {
    const f = new LightField(world, lights); let lit = 0;
    for (const [ix, iz] of tiles) {
      const t = f.tile(ix, iz, 0, NONE), east = f.tile(ix + 1, iz, 0, NONE), south = f.tile(ix, iz + 1, 0, NONE);
      for (let k = 0; k <= 40; k++) for (let c = 0; c < 3; c++) {
        expect(t.data[(k * 41 + 40) * 3 + c]).toBe(east.data[k * 41 * 3 + c]); expect(t.data[(40 * 41 + k) * 3 + c]).toBe(south.data[k * 3 + c]);
        if (t.data[(k * 41 + 40) * 3 + c]) lit++;
      }
    }
    expect(lit).toBeGreaterThan(50);   // the comparison saw light, not just darkness
    for (let i = 0; i < 400; i++) {
      const s = -79 + i * 0.397, e = 1e-7;
      for (const edge of [-40, 0, 40]) { expect(Math.abs(at(f, edge - e, s) - at(f, edge, s))).toBeLessThan(1e-5); expect(Math.abs(at(f, s, edge - e) - at(f, s, edge))).toBeLessThan(1e-5); }
      expect(Math.abs(at(f, 17 - e, s) - at(f, 17, s))).toBeLessThan(1e-5);   // and across an ordinary cell edge
    }
  });
  it('a skirt corner on a tile edge is the same byte in both tiles, also where the foot of its wall takes light the second tile is out of range of', () => {
    const w = new World(mkMap([rect(38.7, 10, 60, 30, 9)])); const door = lamp(0, 31, 2.6, 20, 9);   // 9 m west of the edge x = 40: out of range of the tile east of it, in range of the foot of the wall 1.35 m west of that edge
    const f = new LightField(w, [door]), a = f.tile(0, 0, 0, NONE), b = f.tile(1, 0, 0, NONE);
    expect(corner(a, 40, 20)).toBeGreaterThan(3);
    for (let z = 0; z <= 40; z++) expect(corner(b, 40, z)).toBe(corner(a, 40, z));
  });
  it('the cache cap evicts tiles without changing an answer, each level of detail on its own', () => {
    const keep = F.maxTiles; const ref = new LightField(world, lights), small = new LightField(world, lights), a: RGB = { r: 0, g: 0, b: 0 };
    const pts: [number, number][] = []; for (let i = 0; i < 600; i++) pts.push([-118 + (i * 37 % 236), -78 + (i * 91 % 157) + 0.37]);
    const want = ([0, 1, 2] as const).map((lod) => pts.map(([x, z]) => ({ ...ref.sample(x, z, NONE, a, lod) }))); for (const l of want) expect(l.filter((s) => s.r > 0).length).toBeGreaterThan(100);
    const once = new LightField(world, lights); for (const [x, z] of pts) once.sample(x, z, NONE, a);   // what the fine level costs when nothing is thrown away
    const held = (lod: 0 | 1 | 2) => { let n = 0; for (let ix = -4; ix <= 3; ix++) for (let iz = -3; iz <= 2; iz++) if (small.peek(ix, iz, lod)) n++; return n; };
    F.maxTiles = [6, 4, 3];   // the cap is read on every tile fetch
    try {
      for (let pass = 0; pass < 2; pass++) pts.forEach(([x, z], i) => expect(small.sample(x, z, NONE, a)).toEqual(want[0][i]));
      expect([held(0), held(1), held(2)]).toEqual([6, 0, 0]); expect(small.rays).toBeGreaterThan(once.rays * 2);   // it did throw work away and redo it
      pts.forEach(([x, z], i) => { expect(small.sample(x, z, NONE, a, 2)).toEqual(want[2][i]); expect(small.sample(x, z, NONE, a, 1)).toEqual(want[1][i]); });
      expect([held(0), held(1), held(2)]).toEqual([6, 4, 3]);   // the coarse levels filled their own caps and took nothing from the fine one
    } finally { F.maxTiles = keep; }
  });
  it('a bake request larger than the cache ends: it holds the nearest tiles, eight short of the cap, and reports 0', () => {
    const keep = F.maxTiles, cx = 13, cz = -7, R = 200; const capped = new LightField(world, lights), ref = new LightField(world, lights);
    const near: [number, number, number][] = [];   // every tile reaching into the radius, nearest centre first (ties: lower ix, then lower iz)
    for (let ix = -6; ix <= 6; ix++) for (let iz = -6; iz <= 6; iz++) {
      const nx = Math.max(ix * 40 - cx, cx - ix * 40 - 40, 0), nz = Math.max(iz * 40 - cz, cz - iz * 40 - 40, 0); if (nx * nx + nz * nz <= R * R) near.push([ix, iz, (ix * 40 + 20 - cx) ** 2 + (iz * 40 + 20 - cz) ** 2]);
    }
    near.sort((a, b) => a[2] - b[2] || a[0] - b[0] || a[1] - b[1]); expect(near.length).toBeGreaterThan(60);
    F.maxTiles = [20, 20, 20];
    try {
      let calls = 0; while (calls < 400 && capped.bake(cx, cz, R, 0, NONE, 3000)) calls++;
      expect(calls).toBeGreaterThan(3); expect(calls).toBeLessThan(400);   // it stops (before: the same tiles were baked and dropped for ever)
      near.forEach(([ix, iz], i) => { const t = capped.peek(ix, iz, 0); if (i < 12) expect(t?.left).toBe(0); else expect(t?.left ?? 1).toBeGreaterThan(0); });
      const rays = capped.rays; expect(capped.bake(cx, cz, R, 0, NONE, 3000)).toBe(0); expect(capped.rays).toBe(rays);
      for (const [ix, iz] of near.slice(0, 12)) ref.tile(ix, iz, 0, NONE);
      expect(capped.rays).toBeLessThan(ref.rays * 1.5);   // no tile was baked twice: the work is that of the twelve tiles and the edge corners of their neighbours
      for (const [ix, iz] of near.slice(0, 12)) expect(Buffer.compare(capped.peek(ix, iz, 0)!.data, ref.tile(ix, iz, 0, NONE).data)).toBe(0);
      // another request of the same level moves the window: the old request's tiles are the ones dropped
      while (capped.bake(cx + 400, cz, 30, 0, NONE, 1e6)) { /* until done */ }
      expect(capped.peek(Math.floor((cx + 400) / 40), Math.floor(cz / 40), 0)?.left).toBe(0);
    } finally { F.maxTiles = keep; }
  });
  it('peek never bakes; sample bakes four corners, tile the rest', () => {
    const f = new LightField(world, lights); expect(f.peek(0, 0, 0)).toBeUndefined(); expect(f.rays).toBe(0);
    f.sample(12.5, 6.5, NONE, rgb); const t = f.peek(0, 0, 0)!; expect(t.left).toBe(41 * 41 - 4); expect(f.peek(0, 0, 1)).toBeUndefined();
    expect(f.tile(0, 0, 0, NONE)).toBe(t); expect(t.left).toBe(0); expect(t.done.every((b, i) => b === (i < 210 ? 255 : 1))).toBe(true);
  });
});

describe('static lights: generation rules on the hand-built town', () => {
  const L = CONFIG.light, ST = L.street;
  const extra = [rect(60, 5.5, 100, 9, 5), rect(-60, 5.3, -50, 12, 5, 'retail', [0]), rect(-40, 6, -30, 12, 5, 'retail', [0]), rect(80, -40, 100, -20, 8, 'office', [2])];   // K, N and M on the south kerb (N and M with their doors on it); an office
  const inWay = (x: number) => x > 60 && x < 100 || x > -60 && x < -50 || x > -40 && x < -30;   // a south-side lamp here would stand inside K, N or M
  const step = (c: string) => ST.spacing * (ST.spacingMult[c] ?? 1), clear = (w: number) => w / 2 + ST.setback;
  /** The documented rule for one block of `len` m with clearances c0 and c1 at its ends: where its lamps stand, as distances from its start. */
  const stations = (len: number, c0: number, c1: number, pitch: number): number[] => {
    const usable = len - c0 - c1; if (usable < 0) return []; if (usable < ST.minGap) return [c0 + usable / 2];
    const n = Math.max(1, Math.round(usable / pitch)); return Array.from({ length: n + 1 }, (_, k) => c0 + usable * k / n);
  };
  const streetLamps = (roads: MapRoad[], seed: number) => generateStaticLights(new World(mkMap([], roads)), [], seed).filter((l) => l.kind === 'street');
  const near = (got: number[], want: number[]) => { expect(got.length).toBe(want.length); got.forEach((v, i) => expect(v).toBeCloseTo(want[i], 9)); };
  const asc = (v: number[]) => v.sort((a, b) => a - b);
  it('street lamps stand at an even pitch between the clearances at the ends of a block, a setback outside the kerb, on alternating sides, never in a building', () => {
    const want = stations(300, clear(10), clear(10), step('primary')).map((s) => -150 + s); let flipped = 0, northFirst = 0;
    expect(want.length).toBeGreaterThan(9); expect(want[0]).toBe(-150 + clear(10)); expect(Math.abs((want[1] - want[0]) / step('primary') - 1)).toBeLessThan(0.1);   // 300 m of road: the pitch is the class step, stretched to fit
    for (let seed = 1; seed <= 40; seed++) {
      const w = town(extra); const lamps = generateStaticLights(w, [], seed).filter((l) => l.kind === 'street').sort((a, b) => a.x - b.x);
      near(lamps.map((l) => l.x), want);
      lamps.forEach((l, i) => {
        expect(Math.abs(l.z)).toBeCloseTo(clear(ROAD.w), 9); expect(l.y).toBe(ST.height); expect(l.range).toBe(ST.range); expect(w.buildingAt(l.x, l.z)).toBeNull();
        expect([l.cr, l.cg, l.cb]).toEqual(ST.color.map((c) => c * ST.power)); expect(l.bid).toBe(-1); expect(l.inside).toBe(false);
        if (inWay(l.x)) { flipped++; expect(l.z).toBeLessThan(0); }
        if (i && Math.sign(l.z) === Math.sign(lamps[i - 1].z)) expect(inWay(l.x) || inWay(lamps[i - 1].x)).toBe(true);
      });
      if (lamps[0].z < 0) northFirst++;
    }
    expect(flipped).toBeGreaterThan(40);   // stations where a building stands on the south kerb: the lamp went across the road instead
    expect(northFirst).toBeGreaterThan(8); expect(northFirst).toBeLessThan(32);   // the side of the first lamp is the one thing drawn at random
  });
  it('the wider the road class the closer its lamps; pedestrian streets and motorways are lit, lanes and paths are not', () => {
    const on = (c: string) => asc(streetLamps([{ c, w: 8, p: [-150, 0, 150, 0] }], 4).map((l) => l.x + 150));
    for (const c of ST.classes) near(on(c), stations(300, clear(8), clear(8), step(c)));
    expect(ST.classes).toEqual(expect.arrayContaining(['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'pedestrian']));
    expect(on('primary').length).toBeGreaterThan(on('secondary').length); expect(on('secondary').length).toBeGreaterThan(on('tertiary').length); expect(on('tertiary').length).toBeGreaterThan(on('residential').length);
    expect(on('pedestrian').length).toBe(on('tertiary').length); expect(on('motorway').length).toBe(on('tertiary').length);
    for (const c of ['service', 'footway', 'cycleway', 'path', 'track']) expect(on(c)).toEqual([]);
  });
  it('a block ends where three or more arms of lit roads meet, and the lamps of that junction stand on its corners', () => {
    // a crossroads of four roads that end at (0, 0): a 10 m primary east-west, an 8 m tertiary north-south
    const cross: MapRoad[] = [{ c: 'primary', w: 10, p: [-150, 0, 0, 0] }, { c: 'primary', w: 10, p: [0, 0, 150, 0] }, { c: 'tertiary', w: 8, p: [0, -100, 0, 0] }, { c: 'tertiary', w: 8, p: [0, 0, 0, 100] }];
    const c = clear(10), ew = stations(150, clear(10), c, step('primary')), ns = stations(100, clear(8), c, step('tertiary'));   // at the junction every arm keeps clear by half the WIDEST road + setback
    const rgb: RGB = { r: 0, g: 0, b: 0 };
    for (let seed = 1; seed <= 30; seed++) {
      const lamps = streetLamps(cross, seed), onEW = lamps.filter((l) => Math.abs(Math.abs(l.z) - clear(10)) < 1e-9 && Math.abs(Math.abs(l.x) - clear(8)) > 1e-9), onNS = lamps.filter((l) => !onEW.includes(l));
      near(asc(onEW.filter((l) => l.x < 0).map((l) => l.x + 150)), ew); near(asc(onEW.filter((l) => l.x > 0).map((l) => 150 - l.x)), ew);   // both primaries carry every station, the last one c short of the junction
      for (const l of onNS) { expect(Math.abs(l.x)).toBeCloseTo(clear(8), 9); expect(ns.some((s) => Math.abs(100 - Math.abs(l.z) - s) < 1e-9)).toBe(true); }
      expect(onNS.length).toBeGreaterThanOrEqual(2 * ns.length - 2); expect(onNS.length).toBeLessThan(2 * ns.length);   // of each side road only the corner lamp can go: the primaries were first, and at least one of them is within minGap of that corner
      const corner = lamps.filter((l) => Math.abs(l.x) < 10 && Math.abs(l.z) < 10);
      expect(corner.length).toBeGreaterThanOrEqual(2); for (const l of corner) { expect(Math.abs(l.z)).toBeCloseTo(c, 9); expect([clear(8), c].some((v) => Math.abs(Math.abs(l.x) - v) < 1e-9)).toBe(true); }
      for (const l of lamps) for (const o of lamps) if (o !== l) expect(Math.hypot(o.x - l.x, o.z - l.z)).toBeGreaterThanOrEqual(ST.minGap);
      new LightField(new World(mkMap([], cross)), lamps.map((l, i) => ({ ...l, id: i }))).sample(0, 0, NONE, rgb);
      expect(L.ambient + luminance(rgb.r, rgb.g, rgb.b)).toBeGreaterThan(CONFIG.exposure.seeFar);   // the middle of the junction is lit well enough to be seen from any distance
    }
    // a T: the side road ends on an interior vertex of the main road, which is cut into two blocks there. Its own lamps stand 5.2 m from x = 0
    const main: MapRoad = { c: 'primary', w: 10, p: [-150, 0, 0, 0, 150, 0] }, half = stations(150, clear(10), clear(10), step('primary'));
    const mainX = (roads: MapRoad[]) => asc(streetLamps(roads, 2).filter((l) => Math.abs(l.x) > 6).map((l) => l.x));
    near(mainX([main, { c: 'tertiary', w: 8, p: [0, 0, 0, 100] }]), asc([...half.map((s) => -150 + s), ...half]));
    const through = stations(300, clear(10), clear(10), step('primary')).map((s) => -150 + s);
    near(asc(streetLamps([main], 2).map((l) => l.x)), through);                                                   // a vertex the road merely runs through is no block end
    near(mainX([main, { c: 'footway', w: 2.2, p: [0, 0, 0, 100] }]), through.filter((x) => Math.abs(x) > 6));   // nor is one where a path without lamps joins
    // two roads that meet end to end are one street going on: half a step either side of the joint, so the pitch carries across it
    const joint = asc(streetLamps([{ c: 'primary', w: 10, p: [-150, 0, 0, 0] }, { c: 'primary', w: 10, p: [0, 0, 150, 0] }], 2).map((l) => l.x)), part = stations(150, clear(10), step('primary') / 2, step('primary'));
    near(joint, asc([...part.map((s) => -150 + s), ...part.map((s) => 150 - s)])); near(joint.filter((x) => Math.abs(x) < step('primary')).map((x) => Math.abs(x)), [step('primary') / 2, step('primary') / 2]);
    // short blocks: one lamp in the middle of less than minGap of usable length, none where the clearances overlap, two at the first length that holds them
    near(streetLamps([{ c: 'primary', w: 10, p: [0, 0, 2 * c + ST.minGap - 2, 0] }], 1).map((l) => l.x), [c + ST.minGap / 2 - 1]);
    expect(streetLamps([{ c: 'primary', w: 10, p: [0, 0, 2 * c - 1, 0] }], 1)).toEqual([]);
    near(asc(streetLamps([{ c: 'primary', w: 10, p: [0, 0, 2 * c + ST.minGap, 0] }], 1).map((l) => l.x)), [c, c + ST.minGap]);
  });
  it('on a bridge the lamps stand on the edge of the deck, where a lamp beside the road would hang over the water', () => {
    const bridge: MapRoad = { c: 'primary', w: 10, p: [-150, 0, 150, 0], b: 1 }, want = stations(300, clear(10), clear(10), step('primary')).map((s) => -150 + s);
    for (let seed = 1; seed <= 12; seed++) {
      const lamps = streetLamps([bridge], seed).sort((a, b) => a.x - b.x); near(lamps.map((l) => l.x), want);
      lamps.forEach((l, i) => { expect(Math.abs(l.z)).toBe(bridge.w / 2); if (i) expect(Math.sign(l.z)).toBe(-Math.sign(lamps[i - 1].z)); });
      // its own deck is the one carriageway a bridge lamp may stand in: the other half of a divided road still keeps it out
      const pair = streetLamps([bridge, { c: 'primary', w: 10, p: [-150, 9, 150, 9] }], seed);
      expect(pair.length).toBe(2 * want.length); for (const l of pair) expect([-bridge.w / 2, 9 + clear(10)].some((z) => Math.abs(l.z - z) < 1e-9)).toBe(true);
    }
  });
  it('lamps keep out of every carriageway and off each other', () => {
    const cross: MapRoad = { c: 'service', w: 6, p: [24, -80, 24, 80] }, twin: MapRoad = { c: 'primary', w: 10, p: [-150, 9, 150, 9] };   // a lane crossing, and the other half of a divided road
    const want = stations(300, clear(10), clear(10), step('primary')).map((s) => -150 + s), kept = want.filter((x) => Math.abs(x - 24) >= 3 + ST.setback / 2);
    expect(kept.length).toBe(want.length - 1);   // one station lies in the mouth of the lane, on either side of both roads
    for (let seed = 1; seed <= 30; seed++) {
      const lamps = streetLamps([ROAD, cross, twin], seed);
      for (const l of lamps) {
        expect(Math.abs(l.x - 24)).toBeGreaterThanOrEqual(3 + ST.setback / 2); expect(Math.abs(l.z)).toBeGreaterThanOrEqual(5 + ST.setback / 2); expect(Math.abs(l.z - 9)).toBeGreaterThanOrEqual(5 + ST.setback / 2);
        for (const o of lamps) if (o !== l) expect(Math.hypot(o.x - l.x, o.z - l.z)).toBeGreaterThanOrEqual(ST.minGap);
      }
      expect(lamps.every((l) => l.z < -5 || l.z > 14)).toBe(true); expect(lamps.length).toBe(2 * kept.length);   // the two halves touch: every lamp ends up on an outer kerb
    }
    let fewest = 99, most = 0;   // two roads 14 m apart: their facing lamp rows are 1.6 m from each other, so a lamp of the second road within minGap of one of the first is left out
    for (let seed = 1; seed <= 30; seed++) {
      const lamps = streetLamps([ROAD, { c: 'primary', w: 10, p: [-150, 14, 150, 14] }], seed);
      for (const l of lamps) for (const o of lamps) if (o !== l) expect(Math.hypot(o.x - l.x, o.z - l.z)).toBeGreaterThanOrEqual(ST.minGap);
      expect(lamps.length).toBeGreaterThanOrEqual(want.length); fewest = Math.min(fewest, lamps.length); most = Math.max(most, lamps.length);
    }
    expect(fewest).toBeLessThan(2 * want.length - 4); expect(most).toBe(2 * want.length);   // out of step about half of the second road's lamps go; in step none
  });
  it('doors get a pool, lit buildings a shopfront row and ceiling lamps, all owned by the building', () => {
    const w = town(extra), lights = generateStaticLights(w, [], 1), of = (bid: number, kind: string) => lights.filter((l) => l.bid === bid && l.kind === kind);
    lights.forEach((l, i) => expect(l.id).toBe(i));
    const doorH = of(H, 'door'), pool = L.door.power * L.door.color[0];
    expect(doorH.filter((l) => l.cr === pool).map((l) => [l.x, l.y, l.z]).sort((a, b) => a[2] - b[2])).toEqual([[40.5, L.door.height, -28.5 - L.door.out], [40.5, L.door.height, -8.5 + L.door.out]]);
    const front = doorH.filter((l) => l.cr !== pool); expect(front.length).toBe(8);   // 20 m walls: 4 and 8 m either side of each door
    expect(front.map((l) => l.x).sort((a, b) => a - b)).toEqual([32.5, 32.5, 36.5, 36.5, 44.5, 44.5, 48.5, 48.5]); for (const l of front) { expect(l.cr).toBeCloseTo(pool * L.door.front, 12); expect([-7, -30]).toContain(l.z); }
    const inside = of(H, 'interior'), full = L.interior.power * L.interior.color[0], spot = inside.filter((l) => l.cr === full), grid = inside.filter((l) => l.cr !== full);
    expect(spot.map((l) => [l.x, l.z])).toEqual(w.getInterior(w.buildings[H]).spots); expect(spot.length).toBeGreaterThanOrEqual(1); expect(spot.length).toBeLessThanOrEqual(4);   // one over each interior spot (here no two share a 4 m cell)
    const cells = new Set(spot.map((l) => `${Math.floor(l.x / L.door.every)},${Math.floor(l.z / L.door.every)}`)); expect(cells.size).toBe(spot.length);
    for (const l of inside) { expect(l.inside).toBe(true); expect(l.y).toBeCloseTo(CONFIG.interior.ceiling - L.interior.drop, 12); expect(w.pointInBuilding(w.buildings[H], l.x, l.z)).toBe(true); expect(l.range).toBe(L.interior.range); }
    // the floor grid of this 20 x 20 m shop is 2 x 2 cells: a lamp in the middle of each (5 m from the walls) unless a spot lamp hangs within half a step
    const cellsOf = [[35.5, -13.5], [45.5, -13.5], [35.5, -23.5], [45.5, -23.5]];
    for (const [x, z] of cellsOf) expect(grid.some((l) => l.x === x && l.z === z)).toBe(!spot.some((l) => Math.hypot(l.x - x, l.z - z) < L.interior.grid / 2));
    expect(grid.length).toBeGreaterThanOrEqual(1); expect(grid.every((l) => cellsOf.some(([x, z]) => l.x === x && l.z === z) && Math.abs(l.cr - full * L.interior.gridPower) < 1e-12)).toBe(true);
    for (const l of lights) if (!l.inside) expect(w.buildingAt(l.x, l.z)).toBeNull();
    // a door on the kerb: its pool is pulled in to half the distance if that clears the carriageway, else left out
    expect(of(3, 'door').filter((l) => l.cr === pool)).toEqual([]); expect(of(4, 'door').filter((l) => l.cr === pool).map((l) => [l.x, l.z])).toEqual([[-35, 6 - L.door.out / 2]]);
    expect(of(S, 'door').length + of(S, 'interior').length + of(2, 'door').length).toBe(0);   // houses have no doors to light
  });
  it('an office is lit on about light.interior.litFrac of the nights; a shop on all of them; the choice follows the seed alone', () => {
    let office = 0, shop = 0; const w = town(extra);
    for (let seed = 1; seed <= 300; seed++) {
      const l = generateStaticLights(w, [], seed), mine = l.filter((x) => x.bid === 5), lamps = mine.filter((x) => x.inside).length;
      if (lamps) office++; if (l.some((x) => x.bid === H && x.inside)) shop++;
      expect(mine.length).toBe(lamps ? 1 + 4 + lamps : 1);   // dark tonight: the door pool and nothing else; lit: the pool, four shopfront lamps on its 20 m wall, the ceiling lamps
    }
    expect(shop).toBe(300); expect(office / 300).toBeGreaterThan(L.interior.litFrac.office - 0.08); expect(office / 300).toBeLessThan(L.interior.litFrac.office + 0.08);
    expect(generateStaticLights(w, [], 77)).toEqual(generateStaticLights(town(extra), [], 77)); expect(generateStaticLights(w, [], 77)).not.toEqual(generateStaticLights(w, [], 78));
  });
  it('a lit building gets its shopfront row only on door walls that are fronts: not where a lane without lamps comes first', () => {
    const shop = rect(-20, 8, 0, 28, 6, 'retail', [0, 2]), pool = L.door.power * L.door.color[0];   // doors north (the lit street is 3 m away) and south
    const rows = (...behind: MapRoad[]) => {
      const ls = generateStaticLights(new World(mkMap([shop], [ROAD, ...behind])), [], 1).filter((l) => l.kind === 'door');
      return { north: ls.filter((l) => l.z < 8 && l.cr !== pool).length, south: ls.filter((l) => l.z > 28 && l.cr !== pool).length, pools: ls.filter((l) => l.cr === pool).length };
    };
    const lane = (z: number): MapRoad => ({ c: 'service', w: 4.5, p: [-80, z, 80, z] }), street = (z: number, c = 'tertiary'): MapRoad => ({ c, w: 8, p: [-80, z, 80, z] });
    expect(rows()).toEqual({ north: 4, south: 4, pools: 2 });                                             // nothing behind it: a wall is a front unless shown otherwise
    expect(rows(lane(36))).toEqual({ north: 4, south: 0, pools: 2 });                                     // a service lane 6 m behind the back door: no row there, the door keeps its pool
    expect(rows(lane(28 + L.door.frontReach + 2.25 + 0.5))).toEqual({ north: 4, south: 4, pools: 2 });    // the same lane just beyond light.door.frontReach
    expect(rows(street(40))).toEqual({ north: 4, south: 4, pools: 2 });                                   // a lamp-lit street behind it instead: a second front
    expect(rows({ c: 'pedestrian', w: 5, p: [-80, 34, 80, 34] })).toEqual({ north: 4, south: 4, pools: 2 });   // a pedestrian street is one too
    expect(rows(lane(33), street(41.5))).toEqual({ north: 4, south: 0, pools: 2 });                       // lane first, street beyond it: the back
    expect(rows(street(34), lane(41.5))).toEqual({ north: 4, south: 4, pools: 2 });                       // street first: a front
  });
  it('a lit building gets a ceiling lamp in every cell of its floor grid, clear of walls, partitions and tall furniture, and more where the grid does not reach', () => {
    const N = L.interior, G = N.grid, y = Math.min(CONFIG.interior.ceiling, 6) - N.drop; expect(G).toBe(10); expect(N.gridInset).toBe(1);   // the coordinates below are written for these
    const hall = rect(-30, 10, 30, 50, 6, 'retail', [0]);   // 60 x 40 m, the front door in the middle of its north wall: 6 x 4 cells of 10 m, lamps at x = +-5, +-15, +-25 and z = 15, 25, 35, 45
    const lampsOf = (shape: MapBuilding, prep: (room: Interior) => void = () => {}) => {
      const w = new World(mkMap([shape], [ROAD])), room = w.getInterior(w.buildings[0]); room.boxes.length = 0; room.partitions.length = 0; room.spots.length = 0; prep(room);
      const ls = generateStaticLights(w, [], 1).filter((l) => l.inside); for (const l of ls) { expect([l.kind, l.bid, l.y, l.range]).toEqual(['interior', 0, y, N.range]); expect(w.buildingAt(l.x, l.z)?.id).toBe(0); }
      return ls;
    };
    const at = (ls: StaticLight[]) => ls.map((l) => `${+l.x.toFixed(6)},${+l.z.toFixed(6)}`).sort(), cols = [-25, -15, -5, 5, 15, 25], cells = (zs: number[], xs = cols) => zs.flatMap((z) => xs.map((x) => `${x},${z}`));
    const plain = lampsOf(hall); expect(at(plain)).toEqual(cells([15, 25, 35, 45]).sort());
    for (const l of plain) expect([l.cr, l.cg, l.cb]).toEqual(N.color.map((c) => c * (N.power * N.gridPower)));
    // the pitch is stretched to the building: 47 m of wall is cut in five cells of 9.4, 14 m is one cell, and the outer lamps hang half a pitch from the walls
    expect(at(lampsOf(rect(-23.5, 10, 23.5, 24, 6, 'retail', [0])))).toEqual([-18.8, -9.4, 0, 9.4, 18.8].map((x) => `${x},17`).sort());
    // a partition through a row of lamps, and one 0.4 m beside it: the lamps of that row move straight off it, to gridInset
    expect(at(lampsOf(hall, (r) => r.partitions.push({ ax: -30, az: 25, bx: 30, bz: 25 })))).toEqual([...cells([15, 35, 45]), ...cells([24])].sort());
    expect(at(lampsOf(hall, (r) => r.partitions.push({ ax: -30, az: 25.4, bx: 30, bz: 25.4 })))).toEqual([...cells([15, 35, 45]), ...cells([24.4])].sort());
    // shelving up to the ceiling takes the lamp of the cell it stands in the middle of; a counter does not
    const box = (x: number, z: number, h: number) => ({ x, z, hu: 1.5, hv: 0.6, ux: 1, uz: 0, h, clear: 0, kind: 'shelf' });
    expect(at(lampsOf(hall, (r) => r.boxes.push(box(15, 35, y + 0.2), box(-15, 35, 1.1), box(20.5, 45.9, y + 0.2))))).toEqual(cells([15, 25, 35, 45]).filter((n) => n !== '15,35').sort());
    // a spot lamp (World.getInterior's) within half a step of a cell's middle stands in for its lamp, at full power
    const spotted = lampsOf(hall, (r) => r.spots.push([3, 16], [-14, 30]));
    expect(at(spotted)).toEqual([...cells([15, 25, 35, 45]).filter((n) => n !== '5,15'), '3,16', '-14,30'].sort());
    expect(spotted.filter((l) => l.cr === N.color[0] * N.power).map((l) => [l.x, l.z])).toEqual([[3, 16], [-14, 30]]);
    // an L: only the cells whose middle is inside the footprint
    const ell: MapBuilding = { h: 6, c: 'retail', d: [0], p: [-30, 10, 30, 10, 30, 50, 0, 50, 0, 30, -30, 30] };
    expect(at(lampsOf(ell))).toEqual([...cells([15, 25]), ...cells([35, 45], [5, 15, 25])].sort());
    // a 3.5 m wing that runs between two rows of the grid is lit by the fill: one lamp a whole step from the last, along the quarter-step lattice
    const winged: MapBuilding = { h: 6, c: 'retail', d: [0], p: [-10, 10, 10, 10, 10, 26.5, 50, 26.5, 50, 30, -10, 30] };
    expect(at(lampsOf(winged))).toEqual([...cells([15, 25], [-5, 5]), ...cells([28.75], [16.25, 26.25, 36.25, 46.25])].sort());
    // so is a back room the grid's rows miss: the lamps beyond its partition do not count as lighting it
    expect(at(lampsOf(hall, (r) => r.partitions.push({ ax: -30, az: 46.5, bx: 30, bz: 46.5 })))).toEqual([...cells([15, 25, 35, 45]), ...cells([48.75], [-28.75, -18.75, -8.75, 1.25, 11.25, 21.25])].sort());
    // a low building hangs them under its own roof
    const shed = new World(mkMap([rect(-30, 10, 30, 50, 2.5, 'retail', [0])], [ROAD])); for (const l of generateStaticLights(shed, [], 1)) if (l.inside) expect(l.y).toBeCloseTo(2.5 - N.drop, 12);
  });
  it('every venue gets its sign light at its door, in its own colour', () => {
    const w = town(extra); const v = (id: number, kind: number, b: number, dx: number, dz: number): Venue => ({ id, kind, b, name: 'x', x: dx, z: dz - 3, dx, dz, nx: 0, nz: 1 });
    const venues = [v(0, 0, H, 40.5, -8.2), v(1, 1, 3, -55, 4.9), v(2, 2, 4, -35, 5.5), v(3, 0, H, 40.5, -12)];   // the last one's door point is inside the building: no light
    const signs = generateStaticLights(w, venues, 1).filter((l) => l.kind !== 'street' && l.kind !== 'door' && l.kind !== 'interior');
    expect(signs.map((l) => [l.kind, l.bid, l.x, l.y, l.z, l.inside])).toEqual([['bar', H, 40.5, L.door.height, -8.2, false], ['shop', 3, -55, L.door.height, 4.9, false], ['gas', 4, -35, L.door.height, 5.5, false]]);
    signs.forEach((l) => { const c = L.venue[l.kind as 'bar']; expect([l.range, l.cr, l.cg, l.cb]).toEqual([c.range, ...c.color.map((x) => x * c.power)]); });
    expect(generateStaticLights(w, venues, 1).length).toBe(generateStaticLights(w, [], 1).length + 3);
  });
});
