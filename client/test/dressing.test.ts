import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { CONFIG, World, generateStaticLights, mulberry32, streamSeed, type MapData, type StaticLight } from '@dr/shared';
import { FX_ARM, FX_BRACKET, FX_CANOPY, FX_PENDANT, FX_POST, LitFacts, RoadIndex, SIGN_WORDS, Soup, facadePieces, isShopfront, planFixture, puddleFor, roadSurface, signFor, wallTop, windowSpec, type Fixture } from '../src/lighting/dressing/plan';
import { DRESS, reachFor, type Reach } from '../src/lighting/dressing/presets';

/**
 * The dressing on the real map: every fixture holds its lamp head exactly where the model has the light, every lit
 * window and sign is on a building the model lights, and no sign carries anything but the generic words.
 */
const WS = 7;
let world: World, lights: StaticLight[], roads: RoadIndex, facts: LitFacts;
beforeAll(() => {
  world = new World(JSON.parse(readFileSync('assets/maps/boise.json', 'utf8')) as MapData);
  lights = generateStaticLights(world, [], WS); roads = new RoadIndex(world); while (!roads.step(400)); facts = new LitFacts(world, lights);
}, 60000);
const fx = (): Fixture => ({ kind: 0, bx: 0, bz: 0, ux: 0, uz: 0, len: 0, ry: 0, edge: -1 });

describe('dressing plan on Boise', () => {
  it('every street lamp gets a post whose head is the light: an arm reaching towards the road it lights, or a lantern right under it', () => {
    const REACH = 2.37; let arms = 0, posts = 0;
    for (const l of lights) {
      if (l.kind !== 'street') continue; const f = planFixture(l, world, roads, facts, REACH, fx());
      expect([FX_ARM, FX_POST]).toContain(f.kind);
      // head = foot + reach along the arm, turned by ry: exactly the light
      const hx = f.bx + Math.sin(f.ry) * f.len, hz = f.bz + Math.cos(f.ry) * f.len;
      expect(Math.hypot(hx - l.x, hz - l.z)).toBeLessThan(1e-6);
      if (f.kind === FX_ARM) { arms++; expect(f.len).toBe(REACH); expect(world.buildingAt(f.bx, f.bz)).toBeNull(); } else { posts++; expect(f.len).toBe(0); }
    }
    expect(arms).toBeGreaterThan(300); expect(posts).toBeGreaterThan(300);
  });

  it('door lamps hang from their own wall: the bracket or canopy is fixed on the outline of the lamp\'s building, facing out towards the lamp', () => {
    let canopies = 0, brackets = 0;
    for (const l of lights) {
      if (l.kind !== 'door') continue; const f = planFixture(l, world, roads, facts, 2.37, fx()); const b = world.buildings[l.bid];
      expect([FX_CANOPY, FX_BRACKET]).toContain(f.kind);
      const near = { e: 0, x: 0, z: 0, s: 0 }; expect(world.closestOnOutline(b, f.bx, f.bz, near)).toBeLessThan(1e-6);
      expect(Math.hypot(f.bx + f.ux * f.len - l.x, f.bz + f.uz * f.len - l.z)).toBeLessThan(1e-3);   // out of the wall along its normal to the lamp
      expect(f.len).toBeGreaterThan(0.3); expect(f.len).toBeLessThanOrEqual(CONFIG.light.door.out + 1e-6);
      if (f.kind === FX_CANOPY) { canopies++; expect(facts.lit.has(l.bid)).toBe(true); } else brackets++;
      if (isShopfront(l)) expect(f.kind).toBe(FX_CANOPY);   // every shopfront lamp hangs under a canopy
    }
    expect(canopies).toBeGreaterThan(1000); expect(brackets).toBeGreaterThan(200);
    for (const l of lights) if (l.kind === 'interior') expect(planFixture(l, world, roads, facts, 2.37, fx()).kind).toBe(FX_PENDANT);
  });

  it('lit tonight is the model\'s own seeded draw: a building has interior lamps exactly when mulberry32(streamSeed(ws, "lit") ^ id) < litFrac', () => {
    let n = 0;
    for (const b of world.buildings) {
      if (!b.doorEdges) continue; const it = world.getInterior(b); if (!it.doors.length) continue;
      const draw = mulberry32((streamSeed(WS, 'lit') ^ b.id) >>> 0)() < (CONFIG.light.interior.litFrac[b.cat] ?? 0);
      if (facts.lit.has(b.id)) { expect(draw).toBe(true); n++; } else if (draw) expect(it.spots.length).toBe(0);   // lit but nowhere to hang a lamp: the model has none, so the dressing calls it dark too
    }
    expect(n).toBeGreaterThan(100);
  });

  it('windows glow only on buildings the model lights tonight; enterable buildings the model leaves dark stay dark', () => {
    let lit = 0, dark = 0;
    for (const b of world.buildings) {
      const w = windowSpec(b, facts, WS);
      if (b.doorEdges) { expect(!!w).toBe(facts.lit.has(b.id)); if (w) { expect(w.groundFront).toBe(1); lit++; } else dark++; }
      for (const v of w ? [w.upper, w.groundFront, w.groundOther] : []) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    }
    expect(lit).toBeGreaterThan(100); expect(dark).toBeGreaterThan(50);
  });

  it('facade pieces follow CityRenderer: u runs on along the outline, doors are cut out below the door height', () => {
    const b = world.buildings.find((x) => x.doorEdges && world.getInterior(x).doors.length)!; let len = 0; for (let e = 0; e < b.n; e++) len += world.edge(b, e).len;
    let maxU = 0, area = 0; facadePieces(world, b, (_e, ax, az, bx, bz, y0, y1, u0, u1) => { maxU = Math.max(maxU, u1); area += (u1 - u0) * (y1 - y0); expect(Math.abs(Math.hypot(bx - ax, bz - az) - (u1 - u0))).toBeLessThan(1e-6); });
    expect(maxU).toBeCloseTo(len, 6);
    const doors = world.getInterior(b).doors; let cut = 0; for (const d of doors) cut += (d.t1 - d.t0) * CONFIG.interior.doorHeight;
    expect(area).toBeCloseTo(len * wallTop(b) - cut, 4);
  });

  it('signs: generic words only, on lit shops, over a door lamp of the model, on a shopfront wall', () => {
    let n = 0; const words = new Set<string>();
    for (const l of lights) {
      if (l.kind !== 'door' || isShopfront(l)) continue; const b = world.buildings[l.bid]; const s = signFor(b, l, world, facts, WS); if (!s) continue;
      n++; words.add(s.word); expect(Object.keys(SIGN_WORDS)).toContain(s.word); expect(facts.lit.has(b.id)).toBe(true); expect(s.light).toBe(l.id);
      const near = { e: 0, x: 0, z: 0, s: 0 }; expect(world.closestOnOutline(b, s.x, s.z, near)).toBeLessThan(0.05); expect(facts.isFront(b.id, near.e)).toBe(true);
    }
    expect(n).toBeGreaterThan(20); expect(words.size).toBeGreaterThan(2);
  });

  it('kerbs and paint never run into another street: no kerb sample lies on another street\'s surface', () => {
    const kerb = new Soup(), paint = new Soup(); let roadsDone = 0;
    for (let ri = 0; ri < world.map.roads.length; ri++) { roadSurface(roads, ri, kerb, paint); roadsDone++; }
    expect(kerb.verts).toBeGreaterThan(10000); expect(paint.verts).toBeGreaterThan(10000);
    const p = kerb.p.a; let bad = 0, n = 0;
    for (let i = 0; i < kerb.p.n; i += 18 * 3) { const x = (p[i] + p[i + 3]) / 2, z = (p[i + 2] + p[i + 5]) / 2; n++; if (roads.covered(x, z, -0.3)) bad++; }
    expect(bad / n).toBeLessThan(0.02);   // the corners of a bend may graze a crossing road by a few centimetres
    expect(roadsDone).toBe(world.map.roads.length);
  });

  it('damp patches lie on the road near their lamp, about a third of the lamps', () => {
    let n = 0, street = 0;
    for (const l of lights) { if (l.kind !== 'street') continue; street++; const p = puddleFor(l, roads, WS); if (!p) continue; n++; expect(Math.hypot(p.x - l.x, p.z - l.z)).toBeLessThan(30); }
    expect(n / street).toBeGreaterThan(0.1); expect(n / street).toBeLessThan(0.4);
  });

  it('reach follows the player: six inches to 392 m, each layer stops where it is smaller than a pixel', () => {
    const r: Reach = { detail: 0, posts: 0, doors: 0, puddles: 0, street: 0, rooms: 0 };
    for (const q of ['low', 'medium', 'high'] as const) {
      reachFor(0.15, DRESS[q], r); expect(r.posts).toBeGreaterThan(100); expect(r.street).toBeGreaterThan(50); expect(r.rooms).toBeGreaterThan(0);
      reachFor(2.4, DRESS[q], r); expect(r.detail).toBeGreaterThan(20);
      reachFor(39, DRESS[q], r); expect(r.street).toBe(0); expect(r.rooms).toBe(0); expect(r.posts).toBeGreaterThan(500);
      reachFor(392, DRESS[q], r); expect(r.posts).toBe(0); expect(r.doors).toBe(0);
    }
  });
});

describe('dressing start-up', () => {
  it('compiles every dressing program before showing any of it: nothing is shown until api.warm resolves, then the fixtures appear', async () => {
    const THREE = await import('three'); const dressing = await import('../src/lighting/dressing/index');
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
    const g = { world, scene, camera, destroyed: new Set<number>(), quality: 'high', me: { x: 0, z: 0, h: 1.2 } };
    const warmed: THREE.Object3D[] = []; let release = () => {}; const gate = new Promise<void>((r) => { release = r; });
    const api = { g, scene, lights, lit: <T>(m: T) => m, litObject: <T>(o: T) => o, warm: (root: THREE.Object3D) => { warmed.push(root); return gate; } } as unknown as import('../src/lighting/api').LightingApi;
    dressing.start(api);
    for (let i = 0; i < 20000 && !warmed.length; i++) dressing.update(api, 1 / 60);
    expect(warmed.length).toBe(2);   // the fixtures (pools, far heads) and stand-ins for the window, kerb and paint meshes
    const fixtures = scene.getObjectByName('dressing-fixtures')!, surfaces = scene.getObjectByName('dressing-surfaces')!;
    const mats = new Set<string>(); for (const r of warmed) r.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) mats.add(m.name); });
    for (const n of ['dressing-metal', 'dressing-puddle', 'dressing-head', 'dressing-far-heads', 'dressing-kerb', 'dressing-paint', 'dressing-neon']) expect(mats.has(n), n).toBe(true);
    expect(fixtures.visible).toBe(false);
    for (let i = 0; i < 30; i++) dressing.update(api, 1 / 60);   // still compiling: no sector is built, nothing shows
    expect(fixtures.visible).toBe(false); expect(surfaces.children.length).toBe(0);
    release(); await gate; await Promise.resolve(); await Promise.resolve();
    expect(fixtures.visible).toBe(true);
    dressing.dispose(api);
  }, 120000);
});
