import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONFIG, World, type MapData, type MapBuilding, mulberry32, lightFalloff, luminance, heightFade, seeThreshold, quantIllum, exposureTicks, newDynLight, LightField, collectDynamicLights,
  illuminationAt, actorIllumination, dynLightAt, beamHits, canSeeTarget, canSeeMarker, bulbRange, sizeScale, qfromYaw, quat,
  type DynLight, type LightActor, type LightVehicle, type Seen, type StaticLight,
} from '@dr/shared';

const HEIGHTS = [0.1524, 2.4, 39, 392];
const NONE = new Set<number>();
const mkMap = (buildings: MapBuilding[]): MapData => ({
  meta: { name: 'test', radius: 1e5, source: '', license: '', seed: 1, tallest: { i: 0, h: 10, n: 't' }, center: { lon: 0, lat: 0, label: '' } },
  buildings, roads: [], areas: [], waterways: [], cars: [], trees: [], spawns: [],
});
const rect = (x0: number, z0: number, x1: number, z1: number, h: number, c = 'house', d?: number[]): MapBuilding => ({ h, c, p: [x0, z0, x1, z0, x1, z1, x0, z1], ...(d ? { d } : {}) });
/** Open ground with one solid slab across the view to the north: its near face at z = -dist, tall and wide enough to hide anything of the sizes used. */
const slabWorld = (dist: number, thick: number, halfWidth: number, height: number) => new World(mkMap([rect(-halfWidth, -dist - thick, halfWidth, -dist, height)]));
const actor = (id: number, h: number, o: Partial<LightActor> = {}): LightActor => ({ id, x: 0, z: 0, h, yaw: 0, pitch: 0, y: 0, flash: false, firearm: false, muzzleTick: -1, ember: false, hidden: false, ...o });
const seen = (x: number, z: number, h: number, il: number, y = 0): Seen => ({ x, y, z, h, il });

describe('lighting: live pure pieces', () => {
  it('falloff is 1 at the source, 0 at the range and beyond, smooth and monotone in between', () => {
    expect(lightFalloff(0, 17)).toBe(1); expect(lightFalloff(17 * 17, 17)).toBe(0); expect(lightFalloff(400, 17)).toBe(0); expect(lightFalloff(NaN, 17)).toBe(0);
    expect(lightFalloff(8.5 * 8.5, 17)).toBeCloseTo(0.5625, 12);
    let prev = 1; for (let d = 0.5; d <= 17; d += 0.5) { const v = lightFalloff(d * d, 17); expect(v).toBeLessThan(prev); expect(v).toBeGreaterThanOrEqual(0); prev = v; }
    expect(lightFalloff(16.99 * 16.99, 17)).toBeLessThan(1e-5); // zero slope at the edge: no visible ring
  });
  it('the under-barrel bulb reaches past the holder at every size and scales with it', () => {
    for (const h of HEIGHTS) { const r = bulbRange(h); expect(lightFalloff((h * 0.5) ** 2, r)).toBeGreaterThan(0.5); expect(lightFalloff(r * r, r)).toBe(0); }
    expect(bulbRange(392) / bulbRange(39)).toBeCloseTo(392 / 39, 9);
  });
  it('luminance weights sum to 1; static light fades with sample height', () => {
    expect(luminance(1, 1, 1)).toBeCloseTo(1, 12); expect(luminance(0, 1, 0)).toBeGreaterThan(luminance(1, 0, 0)); expect(luminance(1, 0, 0)).toBeGreaterThan(luminance(0, 0, 1));
    const ref = CONFIG.light.heightFadeRef;
    expect(heightFade(0)).toBe(1); expect(heightFade(ref)).toBe(1); expect(heightFade(2 * ref)).toBe(0.5);
    // chest height of each test size: small and human bodies get the full street light, giants almost none
    expect(HEIGHTS.map((h) => heightFade(h * 0.5))).toEqual([1, 1, ref / 19.5, ref / 196]);
  });
  it('visibility threshold rises with distance between its two configured ends', () => {
    const E = CONFIG.exposure;
    expect(seeThreshold(0)).toBe(E.seeThreshold); expect(seeThreshold(-5)).toBe(E.seeThreshold); expect(seeThreshold(E.farDist)).toBe(E.seeFar); expect(seeThreshold(1e6)).toBe(E.seeFar);
    expect(seeThreshold(E.farDist / 2)).toBeCloseTo((E.seeThreshold + E.seeFar) / 2, 12);
    expect(CONFIG.light.ambient).toBeLessThan(E.seeThreshold); // an unlit player in the open is NOT visible by ambient light alone
    expect(CONFIG.light.bulb.self).toBeGreaterThan(E.seeThreshold); // holding a lit firearm makes you visible up close
  });
  it('quantised illumination and exposure lengths', () => {
    expect(quantIllum(0)).toBe(0); expect(quantIllum(1)).toBe(15); expect(quantIllum(7)).toBe(15); expect(quantIllum(-1)).toBe(0); expect(quantIllum(0.5)).toBe(8);
    expect(exposureTicks('flash')).toBe(38); expect(exposureTicks('muzzle')).toBe(12);
    expect(sizeScale(392) * CONFIG.exposure.markerMaxDist).toBeGreaterThan(392); // a giant's marker carries farther than it is tall
  });
  it('tile sizes match the world grid', () => {
    const F = CONFIG.light.field; expect(F.tile).toBe(40); expect(F.cells).toEqual([40, 20, 10]); for (const n of F.cells) expect(F.tile % n).toBe(0);
  });
  it('a muzzle flash stamped with the first tick that simulates it is seen by an evaluation, whichever tick it was fired after', () => {
    const ticks = CONFIG.light.muzzle.ticks, every = CONFIG.exposure.evalTicks; expect(ticks).toBeGreaterThanOrEqual(every);
    for (let tickN = 0; tickN < 12; tickN++) { // fire() runs between ticks: tickN ticks are done, the shot is stamped tickN + 1
      const muzzleTick = tickN + 1; let seen = 0;
      for (let t = tickN + 1; t <= tickN + 8; t++) if (t % every === 0 && t - muzzleTick >= 0 && t - muzzleTick < ticks) seen++;
      expect(seen).toBeGreaterThanOrEqual(1);
    }
    // the bake budgets are milliseconds for the caller to convert; one first-touch sample (12 raw corners x some tens of lights) stays far below a tick
    const F = CONFIG.light.field; expect(F.serverMsPerTick).toBeLessThan(CONFIG.bench.tickBudgetMs); expect(F.clientMsPerFrame).toBeLessThan(1000 / 60 / 2);
    expect((12 * 30 * F.rayCostUs) / 1000).toBeLessThan(CONFIG.bench.tickBudgetMs);
  });
});

describe('lighting: dynamic lights from replicated state', () => {
  const P = CONFIG.player, L = CONFIG.light;
  it('ranges scale with the owner at 0.1524, 2.4, 39 and 392 m; the cone angle does not', () => {
    for (const h of HEIGHTS) {
      const out: DynLight[] = []; const n = collectDynamicLights([actor(3, h, { flash: true, firearm: true, muzzleTick: 10, ember: true })], [], 10, out);
      expect(out.slice(0, n).map((l) => l.kind)).toEqual(['flash', 'bulb', 'muzzle', 'ember']);
      const [flash, bulb, muzzle, ember] = out; const s = Math.max(1, h / P.refHeight);
      expect(flash.range).toBeCloseTo(CONFIG.flashlight.range * s, 9); expect(flash.cos).toBeCloseTo(Math.cos(CONFIG.flashlight.angle), 12); expect(flash.power).toBe(L.flash.power);
      expect(bulb.range).toBe(bulbRange(h)); expect(bulb.range).toBeCloseTo(Math.max(L.bulb.minRange, h * L.bulb.rangeHeights), 12);
      expect(muzzle.range).toBeCloseTo(L.muzzle.range * s, 9); expect(ember.range).toBeCloseTo(L.ember.range * s, 9);
      for (const l of [flash, bulb, muzzle]) { expect(l.owner).toBe(3); expect([l.x, l.y, l.z]).toEqual([0, h * P.muzzleHeight, 0]); }
      expect([bulb.cos, muzzle.cos, ember.cos]).toEqual([-1, -1, -1]);
      // the bulb is the weaker and the shorter light at every size
      expect(bulb.power).toBeLessThan(flash.power); expect(bulb.range).toBeLessThan(flash.range);
    }
    const r = HEIGHTS.map((h) => { const o: DynLight[] = []; collectDynamicLights([actor(0, h, { flash: true })], [], 0, o); return o[0].range; });
    expect(r[0]).toBe(CONFIG.flashlight.range); expect(r[3] / r[2]).toBeCloseTo(392 / 39, 9); expect(r[2] / r[1]).toBeCloseTo(39 / 2.4, 9);
  });
  it('the under-barrel bulb is lit exactly when a firearm is in hand, exposes nobody and knows nothing about damage', () => {
    const out: DynLight[] = [];
    for (const firearm of [false, true]) for (const flash of [false, true]) {
      const n = collectDynamicLights([actor(1, 1.7, { firearm, flash })], [], 0, out); const kinds = out.slice(0, n).map((l) => l.kind);
      expect(kinds.includes('bulb')).toBe(firearm); expect(kinds.includes('flash')).toBe(flash);
      for (let i = 0; i < n; i++) expect(out[i].exposes).toBe(out[i].kind === 'flash');
    }
    expect(Object.keys(L.bulb).sort()).toEqual(['minRange', 'power', 'rangeHeights', 'self']);
    const dir = path.resolve(__dirname, '../src/lighting');
    for (const f of fs.readdirSync(dir)) expect(fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')).not.toMatch(/damage/i);
  });
  it('a muzzle flash is lit for its configured ticks and no longer', () => {
    const out: DynLight[] = []; const lit: number[] = [];
    for (let tick = 95; tick < 110; tick++) if (collectDynamicLights([actor(0, 1.7, { muzzleTick: 100 })], [], tick, out) === 1 && out[0].kind === 'muzzle') lit.push(tick);
    expect(lit).toEqual(Array.from({ length: L.muzzle.ticks }, (_, i) => 100 + i));
    expect(collectDynamicLights([actor(0, 1.7, { muzzleTick: -1 })], [], 0, out)).toBe(0);
  });
  it('vehicles come first with two forward cones when their lights are on; hidden actors emit nothing; objects are reused', () => {
    const q = qfromYaw(quat(), Math.PI / 2);   // facing -x (west)
    const veh = (id: number, lights: boolean, kind = 0): LightVehicle => ({ id, kind, x: 100, y: 0.6, z: 50, qx: q.x, qy: q.y, qz: q.z, qw: q.w, lights });
    const out: DynLight[] = []; const actors = [actor(0, 1.7, { firearm: true }), actor(1, 1.7, { firearm: true, flash: true, hidden: true }), actor(2, 1.7, { ember: true })];
    const n = collectDynamicLights(actors, [veh(0, false), veh(1, true), veh(2, true, 2)], 0, out);
    expect(out.slice(0, n).map((l) => `${l.kind}${l.owner}`)).toEqual(['head1', 'head1', 'head2', 'head2', 'bulb0', 'ember2']);
    const half = CONFIG.vehicles.taxi.half;
    for (const l of [out[0], out[1]]) {
      expect(l.dx).toBeCloseTo(-1, 12); expect(l.dy).toBeCloseTo(0, 12); expect(l.dz).toBeCloseTo(0, 12); expect(l.cos).toBeCloseTo(Math.cos(L.head.angle), 12);
      expect(l.x).toBeCloseTo(100 - half[2], 9); expect(l.y).toBeCloseTo(0.6, 12); expect(Math.abs(l.z - 50)).toBeCloseTo(half[0] * 0.7, 9);
      expect(l.range).toBe(L.head.range); expect(l.exposes).toBe(CONFIG.exposure.headlightsExpose);
    }
    expect(out[0].z + out[1].z).toBeCloseTo(100, 9);   // one lamp each side of the centre line
    expect(Math.abs(out[2].z - 50)).toBeCloseTo(CONFIG.vehicles.moto.half[0] * 0.7, 9);
    const first = out[0]; expect(collectDynamicLights(actors, [], 0, out)).toBe(2); expect(out[0]).toBe(first); expect(out[0].kind).toBe('bulb'); expect(out[0].cos).toBe(-1);
  });
  it('a pitched flashlight points where the player looks', () => {
    const out: DynLight[] = []; collectDynamicLights([actor(0, 1.7, { flash: true, yaw: 0.7, pitch: -0.4 })], [], 0, out); const l = out[0];
    expect(l.dx).toBeCloseTo(-Math.sin(0.7) * Math.cos(0.4), 12); expect(l.dy).toBeCloseTo(-Math.sin(0.4), 12); expect(l.dz).toBeCloseTo(-Math.cos(0.7) * Math.cos(0.4), 12);
    expect(l.dx * l.dx + l.dy * l.dy + l.dz * l.dz).toBeCloseTo(1, 12);
  });
});

describe('lighting: beams, illumination and sight against hand-built geometry at four sizes', () => {
  for (const h of HEIGHTS) {
    const s = sizeScale(h), R = CONFIG.flashlight.range * s, my = h * CONFIG.player.muzzleHeight;
    // a wall half a flashlight range to the north, wider than the cone and taller than anyone here
    const world = slabWorld(0.5 * R, Math.max(1, 0.02 * R), 2 * R, 3 * h + 10); const open = new Set([0]);
    const dyn: DynLight[] = []; const n = collectDynamicLights([actor(7, h, { flash: true, firearm: true })], [], 0, dyn); const flash = dyn[0], bulb = dyn[1];
    const at = (dist: number, angle: number): [number, number] => [-dist * Math.sin(angle), -dist * Math.cos(angle)];
    it(`h = ${h}: the flashlight lights what is inside its cone, in range and in line of sight`, () => {
      expect(n).toBe(2);
      const full = (x: number, z: number) => flash.power * lightFalloff(x * x + z * z, R);
      expect(dynLightAt(flash, 0, my, -0.3 * R, world, NONE)).toBeCloseTo(full(0, 0.3 * R), 12);
      expect(dynLightAt(flash, 0, my, -0.3 * R, world, NONE)).toBeGreaterThan(1);                    // a direct hit at a third of the range saturates the meter
      const [ix, iz] = at(0.3 * R, 0.3); expect(dynLightAt(flash, ix, my, iz, world, NONE)).toBeCloseTo(full(ix, iz), 12);   // well inside the cone: full strength
      const [ex, ez] = at(0.3 * R, 0.47); const edge = dynLightAt(flash, ex, my, ez, world, NONE); expect(edge).toBeGreaterThan(0); expect(edge).toBeLessThan(0.5 * full(ex, ez)); // fading towards the rim
      const [ox, oz] = at(0.3 * R, 0.55); expect(dynLightAt(flash, ox, my, oz, world, NONE)).toBe(0);  // outside the cone
      expect(dynLightAt(flash, 0, my, 0.3 * R, world, NONE)).toBe(0);                                  // behind the holder
      expect(dynLightAt(flash, 0, my, -0.7 * R, world, NONE)).toBe(0);                                 // behind the wall
      expect(dynLightAt(flash, 0, my, -0.7 * R, world, open)).toBeCloseTo(full(0, 0.7 * R), 12);       // ...and lit once the wall is gone
      expect(dynLightAt(flash, 0, my, -0.98 * R, world, open)).toBeGreaterThan(0);
      expect(dynLightAt(flash, 0, my, -1.01 * R, world, open)).toBe(0);                                // beyond range
      // the bulb: all round, short, and stopped by the same wall
      expect(dynLightAt(bulb, 0, my, 0.5 * bulb.range, world, NONE)).toBeCloseTo(bulb.power * 0.5625, 12);
      expect(dynLightAt(bulb, 0.5 * bulb.range, my, 0, world, NONE)).toBeCloseTo(bulb.power * 0.5625, 12);
      expect(dynLightAt(bulb, 0, my, -1.01 * bulb.range, world, NONE)).toBe(0);
    });
    it(`h = ${h}: a beam exposes exactly the bodies it reaches`, () => {
      expect(beamHits(flash, 0, 0, -0.3 * R, h, world, NONE)).toBe(true);
      const [ix, iz] = at(0.3 * R, 0.45); expect(beamHits(flash, ix, 0, iz, h, world, NONE)).toBe(true);
      const [ox, oz] = at(0.3 * R, 0.6); expect(beamHits(flash, ox, 0, oz, h, world, NONE)).toBe(false);
      expect(beamHits(flash, 0, 0, -0.7 * R, h, world, NONE)).toBe(false);         // never through the wall
      expect(beamHits(flash, 0, 0, -0.7 * R, h, world, open)).toBe(true);
      expect(beamHits(flash, 0, 0, -1.01 * R, h, world, open)).toBe(false);
      expect(beamHits(flash, 0, 0, 0.2 * R, h, world, NONE)).toBe(false);          // behind the holder
      expect(beamHits(bulb, 0, 0, -0.2 * bulb.range, h, world, NONE)).toBe(false); // the bulb lights but never exposes
      // a body mostly outside the cone is caught by the one sample that is inside: here only the head of a target standing below the beam
      const low = newDynLight(); Object.assign(low, flash, { y: 0.9 * h + 0.3 * R * Math.tan(0.45), dy: 0 });
      expect(beamHits(low, 0, 0, -0.3 * R, h, world, NONE)).toBe(true); low.y = 0.9 * h + 0.3 * R * Math.tan(0.52); expect(beamHits(low, 0, 0, -0.3 * R, h, world, NONE)).toBe(false);
    });
    it(`h = ${h}: sight needs a clear line, and light or closeness or sheer size`, () => {
      const E = CONFIG.exposure, giant = h >= CONFIG.light.giantVisibleHeight, a = seen(0, 0, h, 0);
      const near = 3 * h, far = 0.4 * R, dist = (D: number) => Math.hypot(D, 0.42 * h);   // eye at 92 % to mid body at 50 %
      expect(far).toBeGreaterThan(E.nearHeights * h); expect(far).toBeLessThan(0.5 * R);
      expect(canSeeTarget(a, seen(0, -far, h, 1), world, NONE)).toBe(true);                             // lit, in the open
      expect(canSeeTarget(a, seen(0, -far, h, CONFIG.light.ambient), world, NONE)).toBe(giant);         // dark and far: only a giant's silhouette shows
      expect(canSeeTarget(a, seen(0, -far, h, seeThreshold(dist(far)) + 1e-9), world, NONE)).toBe(true);
      expect(canSeeTarget(a, seen(0, -far, h, seeThreshold(dist(far)) - 1e-9), world, NONE)).toBe(giant);
      expect(canSeeTarget(a, seen(0, -near, h, 0), world, NONE)).toBe(true);                            // you cannot hide at arm's length
      expect(canSeeTarget(a, seen(0, -0.7 * R, h, 1), world, NONE)).toBe(false);                        // fully lit behind the wall: unseen
      expect(canSeeTarget(a, seen(0, -0.7 * R, h, 1), world, open)).toBe(true);
      const close = slabWorld(1.5 * h, 0.2 * h, 40 * h, 3 * h + 10);                                    // a wall between two characters three heights apart
      expect(canSeeTarget(a, seen(0, -near, h, 1), close, NONE)).toBe(false);
      expect(canSeeMarker(a, seen(0, -near, h, 0), close, NONE)).toBe(false);
      // the "!" marker: line of sight and range only
      const m = E.markerMaxDist * s; const wide = slabWorld(2 * m, 1, 10, 1);
      expect(canSeeMarker(a, seen(0, -0.95 * m, h, 0), wide, NONE)).toBe(true); expect(canSeeMarker(a, seen(0, -1.05 * m, h, 0), wide, NONE)).toBe(false);
      expect(canSeeMarker(a, seen(0, -0.7 * R, h, 1), world, NONE)).toBe(false); expect(canSeeMarker(a, seen(0, -0.3 * R, h, 0), world, NONE)).toBe(0.3 * R < m);
    });
  }
  it('nobody sees into a closed building except through its door', () => {
    const world = new World(mkMap([rect(30.5, -28.5, 50.5, -8.5, 6, 'retail', [2, 0])])); const room = world.getInterior(world.buildings[0]); room.boxes.length = 0; room.partitions.length = 0;
    for (const h of [0.1524, 2.4]) {
      const inside = seen(40.5, -18.5, h, 1);
      expect(canSeeTarget(seen(40.5, -2, h, 0), inside, world, NONE)).toBe(true);     // in line with the south door
      expect(canSeeTarget(seen(20, -2, h, 0), inside, world, NONE)).toBe(false);      // the west wall is in the way
      expect(canSeeTarget(seen(60, -18.5, h, 0), inside, world, NONE)).toBe(false);   // so is the east wall
      expect(canSeeMarker(seen(20, -2, h, 0), inside, world, NONE)).toBe(false); expect(canSeeMarker(seen(40.5, -2, h, 0), inside, world, NONE)).toBe(true);
      const beam: DynLight[] = []; collectDynamicLights([actor(0, h, { x: 40.5, z: -2, flash: true })], [], 0, beam);
      expect(beamHits(beam[0], 40.5, 0, -18.5, h, world, NONE)).toBe(true);           // a beam through the doorway
      collectDynamicLights([actor(0, h, { x: 20, z: -2, flash: true, yaw: Math.atan2(-20.5, 16.5) })], [], 0, beam);
      expect(beam[0].dx * 20.5 - beam[0].dz * 16.5).toBeGreaterThan(26);              // aimed straight at the target (|(20.5, -16.5)| = 26.3)
      expect(beamHits(beam[0], 40.5, 0, -18.5, h, world, NONE)).toBe(false);          // ...and stopped by the wall
      expect(beamHits(beam[0], 40.5, 0, -18.5, h, world, new Set([0]))).toBe(true);
    }
  });
});

describe('lighting: illumination of points and characters', () => {
  const world = new World(mkMap([rect(-10.5, 12.3, 10.5, 22.3, 9)])); const amb = CONFIG.light.ambient;
  const lamp: StaticLight = { id: 0, kind: 'street', x: 0, y: 7.5, z: 6.2, range: 20, cr: 1, cg: 1, cb: 1, bid: -1, inside: false };
  const field = new LightField(world, [lamp]);
  it('adds ambient, the static field faded with height, and dynamic lights; caps at 1', () => {
    const dark = illuminationAt(100, 1, 100, field, [], 0, world, NONE, amb); expect(dark).toBe(amb);
    const under = illuminationAt(0, 1, 6, field, [], 0, world, NONE, amb); expect(under).toBeCloseTo(amb + lightFalloff(7.4 * 7.4 + 0.04, 20), 1);
    const ref = CONFIG.light.heightFadeRef;
    expect(illuminationAt(0, ref, 6, field, [], 0, world, NONE, amb)).toBe(under);
    expect(illuminationAt(0, 2 * ref, 6, field, [], 0, world, NONE, amb) - amb).toBeCloseTo((under - amb) / 2, 12);
    const dyn: DynLight[] = []; const n = collectDynamicLights([actor(1, 1.7, { x: 100, z: 110, flash: true }), actor(2, 1.7, { x: 100, z: 96, firearm: true })], [], 0, dyn);
    const y = 1.7 * CONFIG.player.muzzleHeight, f = dynLightAt(dyn[0], 100, y, 100, world, NONE), b = dynLightAt(dyn[1], 100, y, 100, world, NONE);
    expect(n).toBe(2); expect(f).toBeGreaterThan(1); expect(b).toBeCloseTo(CONFIG.light.bulb.power * lightFalloff(16, bulbRange(1.7)) , 12); expect(b).toBe(0);   // a human's bulb reaches 2.55 m
    expect(illuminationAt(100, y, 100, field, dyn, n, world, NONE, amb)).toBe(1);
    expect(illuminationAt(100, y, 100, field, dyn, 0, world, NONE, amb)).toBe(amb);       // nDyn limits the list
    expect(illuminationAt(100, y, 98, field, dyn.slice(1), 1, world, NONE, amb)).toBeCloseTo(amb + CONFIG.light.bulb.power * lightFalloff(4, bulbRange(1.7)), 12);
  });
  it('a character takes its best-lit body sample, skips its own lights, and a held bulb keeps it from vanishing', () => {
    const dyn: DynLight[] = []; const me = actor(5, 1.7, { x: 100, z: 100, flash: true, firearm: true, muzzleTick: 0, pitch: -1.2 }); let n = collectDynamicLights([me], [], 0, dyn);
    expect(n).toBe(3);
    expect(actorIllumination(5, 100, 0, 100, 1.7, false, field, dyn, n, world, NONE, amb)).toBe(amb);                 // my own flashlight, bulb and muzzle flash do not light me
    expect(actorIllumination(5, 100, 0, 100, 1.7, true, field, dyn, n, world, NONE, amb)).toBe(CONFIG.light.bulb.self);
    expect(actorIllumination(6, 100, 0, 100, 1.7, false, field, dyn, n, world, NONE, amb)).toBe(1);                   // the same lights on somebody else standing there
    expect(actorIllumination(5, 0, 0, 6, 1.7, true, field, dyn, 0, world, NONE, amb)).toBeGreaterThan(0.7);           // under the street lamp the lamp wins over the bulb floor
    // a headlight is owned by a vehicle: vehicle 5 lights player 5
    const q = qfromYaw(quat(), 0); n = collectDynamicLights([], [{ id: 5, kind: 0, x: 100, y: 0.6, z: 120, qx: q.x, qy: q.y, qz: q.z, qw: q.w, lights: true }], 0, dyn);
    expect(actorIllumination(5, 100, 0, 100, 1.7, false, field, dyn, n, world, NONE, amb)).toBe(1);
    // only the head of a tall character reaches into a beam passing overhead: the best sample counts
    const beam = newDynLight(); Object.assign(beam, { kind: 'flash', owner: 9, x: 100, y: 9, z: 130, dx: 0, dy: 0, dz: -1, cos: Math.cos(0.05), range: 80, power: 1.4 });
    expect(illuminationAt(100, 0.5 * 10, 100, field, [beam], 1, world, NONE, amb)).toBe(amb); expect(illuminationAt(100, 0.9 * 10, 100, field, [beam], 1, world, NONE, amb)).toBeGreaterThan(0.5);
    expect(actorIllumination(1, 100, 0, 100, 10, false, field, [beam], 1, world, NONE, amb)).toBe(illuminationAt(100, 9, 100, field, [beam], 1, world, NONE, amb));
    // a rider is lit where it is, not at the street below it
    expect(actorIllumination(1, 100, 7.3, 100, 1.7, false, field, [beam], 1, world, NONE, amb)).toBeGreaterThan(0.5); expect(actorIllumination(1, 100, 0, 100, 1.7, false, field, [beam], 1, world, NONE, amb)).toBe(amb);
  });
  it('giants always count as lit; street light fades up their bodies below that size', () => {
    for (const h of HEIGHTS) {
      const il = actorIllumination(1, 100, 0, 100, h, false, field, [], 0, world, NONE, amb);
      expect(il).toBe(h >= CONFIG.light.giantVisibleHeight ? 1 : amb);
    }
    const under = (h: number) => actorIllumination(1, 0, 0, 6, h, false, field, [], 0, world, NONE, amb);
    expect(under(0.1524)).toBe(under(2.4)); expect(under(11)).toBe(under(2.4));   // the lowest sample of an 11 m body is still under the fade height
    expect(under(0.1524)).toBeGreaterThan(0.7); expect(under(39)).toBe(1);
    expect(quantIllum(under(2.4))).toBe(Math.round(under(2.4) * 15)); for (let k = 0; k <= 15; k++) expect(quantIllum(k / 15)).toBe(k);
    // a rider 30 m above the lamp: every body sample is far over the fade height, the lowest (15 % up) keeps the most
    const ground = under(1.7) - amb, rider = actorIllumination(1, 0, 30, 6, 1.7, false, field, [], 0, world, NONE, amb);
    expect(rider).toBeCloseTo(amb + ground * heightFade(30 + 0.15 * 1.7), 12); expect(rider - amb).toBeLessThan(ground * 0.3); expect(rider).toBeGreaterThan(amb + 0.1);
  });
  it('the lowest body sample is 15 % up: a small light by the ankle of a tall character lights it, one at 30 % would not', () => {
    const ember = newDynLight(); Object.assign(ember, { kind: 'ember', owner: 9, x: 101, y: 1.5, z: 100, cos: -1, range: 1.2, power: 0.5 });   // 1 m beside a 10 m body, level with 15 % of it
    expect(actorIllumination(1, 100, 0, 100, 10, false, field, [ember], 1, world, NONE, amb)).toBeCloseTo(amb + 0.5 * lightFalloff(1, 1.2), 12);
    expect(dynLightAt(ember, 100, 3, 100, world, NONE)).toBe(0); ember.y = 3; expect(actorIllumination(1, 100, 0, 100, 10, false, field, [ember], 1, world, NONE, amb)).toBe(amb);   // raised to 30 %: between two samples, out of reach of both
  });
  it('a dynamic light does not pass a building either', () => {
    const dyn: DynLight[] = []; const n = collectDynamicLights([actor(1, 1.7, { x: 0, z: 2, flash: true, yaw: Math.PI })], [], 0, dyn);   // looking south at the house
    expect(dyn[0].dz).toBeCloseTo(1, 12);
    expect(actorIllumination(2, 0, 0, 10, 1.7, false, field, dyn, n, world, NONE, 0)).toBe(1);          // in front of the wall
    expect(illuminationAt(0, 1, 26, new LightField(world, []), dyn, n, world, NONE, amb)).toBe(amb);    // in the alley behind it
    expect(illuminationAt(0, 1, 26, new LightField(world, []), dyn, n, world, new Set([0]), amb)).toBeCloseTo(amb + CONFIG.light.flash.power * lightFalloff(24 * 24 + (1 - dyn[0].y) * (1 - dyn[0].y), 28), 12);
  });
});

describe('lighting: riders, giants, and the stretch of a body between its samples', () => {
  const P = CONFIG.player, E = CONFIG.exposure, open = new World(mkMap([]));
  it('a character 30 m up (a rider, a pilot) carries its lights, is hit and is seen up there, not at the street below', () => {
    const up: DynLight[] = [], down: DynLight[] = [];
    const n = collectDynamicLights([actor(4, 1.7, { y: 30, flash: true, firearm: true, muzzleTick: 0, ember: true })], [], 0, up); collectDynamicLights([actor(5, 1.7, { flash: true })], [], 0, down);
    expect(up.slice(0, n).map((l) => [l.kind, l.x, l.y, l.z])).toEqual([['flash', 0, 30 + 1.7 * P.muzzleHeight, 0], ['bulb', 0, 30 + 1.7 * P.muzzleHeight, 0], ['muzzle', 0, 30 + 1.7 * P.muzzleHeight, 0], ['ember', 0, 30 + 1.7 * 0.9, 0]]);
    // level beams, pointing north: one held 30 m up, one held in the street
    expect(beamHits(up[0], 0, 30, -10, 1.7, open, NONE)).toBe(true); expect(beamHits(up[0], 0, 0, -10, 1.7, open, NONE)).toBe(false);      // the rider ahead; the pedestrian under the beam
    expect(beamHits(down[0], 0, 0, -10, 1.7, open, NONE)).toBe(true); expect(beamHits(down[0], 0, 30, -10, 1.7, open, NONE)).toBe(false);  // and the other way round
    // a 10 m wall 10 m north of the observer hides the street behind it, not what is 30 m up, and not from someone 30 m up
    const wall = slabWorld(10, 1, 200, 10), me = seen(0, 0, 1.7, 0), street = seen(0, -20, 1.7, 1), above = seen(0, -20, 1.7, 1, 30);
    expect(canSeeTarget(me, street, wall, NONE)).toBe(false); expect(canSeeTarget(me, above, wall, NONE)).toBe(true); expect(canSeeTarget(seen(0, 0, 1.7, 0, 30), street, wall, NONE)).toBe(true);
    expect(canSeeMarker(me, street, wall, NONE)).toBe(false); expect(canSeeMarker(me, above, wall, NONE)).toBe(true); expect(canSeeMarker(seen(0, 0, 1.7, 0, 30), street, wall, NONE)).toBe(true);
    expect(canSeeTarget(above, me, wall, NONE)).toBe(false);   // ...whose own illumination still decides: `me` is dark and 35 m away
  });
  it("nobody hides at arm's length of the one who looks: the near rule goes by the OBSERVER's size", () => {
    const giant = seen(0, 0, 39, 1), human = seen(0, 0, 1.7, 1);
    expect(canSeeTarget(giant, seen(0, -100, 1.7, 0), open, NONE)).toBe(true);    // a dark human 100 m from a 39 m giant is at its feet (6 heights = 234 m)
    expect(canSeeTarget(human, seen(0, -30, 11, 0), open, NONE)).toBe(false);     // a dark 11 m body 30 m from a human is not (6 heights = 10.2 m), though it is within six of its own heights
    expect(canSeeTarget(human, seen(0, -30, 11, seeThreshold(30.3)), open, NONE)).toBe(true);
    const reach = Math.sqrt((E.nearHeights * 1.7) ** 2 - (0.92 * 1.7 - 0.5 * 1.7) ** 2);   // eye to mid body
    expect(canSeeTarget(human, seen(0, -(reach - 0.01), 1.7, 0), open, NONE)).toBe(true); expect(canSeeTarget(human, seen(0, -(reach + 0.01), 1.7, 0), open, NONE)).toBe(false);
  });
  it('the "!" carries as far as the EXPOSED character is big, whoever looks', () => {
    const giant = seen(0, 0, 39, 0), human = seen(0, 0, 1.7, 0); expect(E.markerMaxDist).toBeLessThan(150);
    expect(canSeeMarker(giant, seen(0, -150, 1.7, 0), open, NONE)).toBe(false);   // a human's marker ends at 120 m, also for a giant
    expect(canSeeMarker(human, seen(0, -150, 39, 0), open, NONE)).toBe(true);     // a giant's is seen from 150 m, also by a human
  });
  it('a beam that lights a body only between its samples still exposes it, and never through a wall', () => {
    const beam: DynLight[] = []; collectDynamicLights([actor(0, 1.7, { flash: true })], [], 0, beam); const flash = beam[0], top = flash.y + 5 * Math.tan(CONFIG.flashlight.angle);
    for (const h of [39, 392]) {   // a human's flashlight on a giant 5 m away: the cone ends 3.8 m up, the giant's lowest sample is at 15 % of its height
      expect(top).toBeLessThan(0.15 * h); expect(dynLightAt(flash, 0, 0.15 * h, -5, open, NONE)).toBe(0);
      expect(beamHits(flash, 0, 0, -5, h, open, NONE)).toBe(true);
      const wall = slabWorld(2, 0.5, 50, 500); expect(beamHits(flash, 0, 0, -5, h, wall, NONE)).toBe(false); expect(beamHits(flash, 0, 0, -5, h, wall, new Set([0]))).toBe(true);
      expect(beamHits(flash, 0, top + 0.1, -5, h, open, NONE)).toBe(false);   // standing on something just above the cone: not lit at all
    }
    // a giant's level beam passes over a human 20 m ahead and comes down to the ground by 60 m
    collectDynamicLights([actor(0, 39, { flash: true })], [], 0, beam);
    expect(beamHits(beam[0], 0, 0, -20, 1.7, open, NONE)).toBe(false); expect(beamHits(beam[0], 0, 0, -60, 1.7, open, NONE)).toBe(true);
    // the end of the range grazes a 10 m body between its samples at 1.5 and 5 m
    const short = newDynLight(); Object.assign(short, { kind: 'flash', owner: 1, y: 3, cos: Math.cos(0.5), range: 5, power: 1, exposes: true });
    expect(beamHits(short, 0, 0, -4.9, 10, open, NONE)).toBe(true); expect(beamHits(short, 0, 0, -5.1, 10, open, NONE)).toBe(false);
    for (const sy of [1.5, 5, 9]) expect(dynLightAt(short, 0, sy, -4.9, open, NONE)).toBe(0);
  });
  it('agrees with a dense scan of the body axis, for beams from anywhere in any direction', () => {
    const rng = mulberry32(77), l = newDynLight(); l.kind = 'flash'; l.exposes = true; l.power = 1; let hits = 0, clear = 0, thin = 0, between = 0;
    for (let i = 0; i < 6000; i++) {
      const h = HEIGHTS[i % 4];   // everything in body heights: lights within two of them, reaching a fifth of one to three
      l.x = (rng() - 0.5) * 4 * h; l.y = (rng() * 2.4 - 0.7) * h; l.z = (rng() - 0.5) * 4 * h; l.range = (0.2 + rng() * 2.8) * h; l.cos = Math.cos(0.05 + rng() * 0.6);
      const ax = -l.x, ay = (rng() * 1.6 - 0.3) * h - l.y, az = -l.z, d = Math.hypot(ax, ay, az), j = 0.9 * d;   // aimed at the body or a little past it, then knocked off by up to 40 degrees or so
      const vx = ax + (rng() - 0.5) * j, vy = ay + (rng() - 0.5) * j, vz = az + (rng() - 0.5) * j, v = Math.hypot(vx, vy, vz); l.dx = vx / v; l.dy = vy / v; l.dz = vz / v;
      const got = beamHits(l, 0, 0, 0, h, open, NONE); let dense = false;
      for (let k = 0; k <= 2000 && !dense; k++) dense = dynLightAt(l, 0, h * k / 2000, 0, open, NONE) > 0;
      if (dense) expect(got).toBe(true);   // no part of the body is lit without the beam counting as a hit
      if (got) hits++; else clear++; if (got && !dense) thin++;
      if (got && ![0.15, 0.5, 0.9].some((k) => dynLightAt(l, 0, h * k, 0, open, NONE) > 0)) between++;
    }
    expect(hits).toBeGreaterThan(600); expect(clear).toBeGreaterThan(600); expect(between).toBeGreaterThan(100); expect(thin).toBeLessThan(hits / 100);   // a hit the scan missed is a stretch thinner than the scan's step
  });
});
