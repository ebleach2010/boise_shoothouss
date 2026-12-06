/**
 * Prop kit contract (node, no WebGL, no canvas): every factory in the catalog hands back the documented anchors and a
 * non-empty materials list, survives nonsense parameters (and null), stays inside the triangle and draw-call budget it
 * states at its defaults AND at its most expensive legal parameters, and gives everything back on dispose().
 * Textures are null here (no DOM), which is itself part of the contract: the kit must build without one.
 *
 * The second half pins down what an adversarial review found: signs that z-fought, markers seen through walls, anchors
 * inside stools and cars, items that looked alike in the dark. What only a GPU can show (the z-fight itself, a marker
 * behind a roof) is checked in the browser by tools/capture/props.mjs; here the geometry behind each fix is checked.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as THREE from 'three';
import { WEAPON_ORDER, playerRadius } from '@dr/shared';
import {
  ACCENT, BEACON_STYLES, CATALOG, DECAL, FX_KINDS, ITEM_INFO, ITEM_KINDS, NEON_GLYPHS, RARITY, beaconSize, boardBias, boardHeight, boardLift, catalogEntry, forecourt, liveResources, makeBackBar, makeBandageRing,
  makeBarCounter, makeBarSet, makeBeacon, makeBeaconField, makeBleedIndicator, makeCanopy, makeCheckout, makeCrate, makeDeployRefused, makeDroppedWeapon, makeExposureMarker, makeFascia, makeFridge, makeFuelPump,
  makeGasStation, makeItem, makeItemField, makeKiosk, makeNeonSign, makePendantLamp, makePriceTag, makePriceTotem, makePrompt, makePropFx, makeSeatPrompt, makeShelving, makeShopSet, makeStool, makeStreetlamp,
  makeStreetlampField, makeTable, onPropMaterial, stoolRow, type LightHint, type Prop,
} from '../src/props';

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyProp = Prop<any>;
const ZERO = { geometries: 0, materials: 0, textures: 0 };
const camera = () => { const c = new THREE.PerspectiveCamera(62, 16 / 9, 0.01, 4000); c.position.set(0.6, 1.6, 4); c.lookAt(0, 1, 0); c.updateMatrixWorld(true); return c; };
/** triangles and draw calls actually in the group, counted from the buffers the way renderer.info counts them (a point cloud is a draw call with no triangles) */
function count(p: { group: THREE.Group }) {
  let tris = 0, draws = 0, finite = true, verts = 0;
  p.group.traverse((o) => {
    const m = o as THREE.Mesh; if ((o as THREE.Sprite).isSprite) { tris += 2; draws++; return; } if ((o as THREE.Points).isPoints) { draws++; return; } if (!m.isMesh) return;
    const im = m as unknown as THREE.InstancedMesh, g = m.geometry, pos = g.attributes.position, n = im.isInstancedMesh ? im.count : 1; if (im.isInstancedMesh && (!im.visible || n === 0)) return;
    draws++; tris += (g.index ? g.index.count : pos.count) / 3 * n;
    const a = pos.array as Float32Array; verts += pos.count; for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) { finite = false; break; }
  });
  return { tris, draws, finite, verts };
}
const STATES: unknown[] = [0, 1.37, { t: 2, viewerHeight: 0.15 }, { t: 0.01, viewerHeight: 300, ownerHeight: 300, lid: 0.5, on: 0.5, progress: 0.4 }, {}, undefined, null, NaN, { t: NaN, lid: NaN, on: NaN, viewerHeight: NaN, ownerHeight: -3, progress: 9, remaining: NaN, rarity: 'nope', duration: NaN }];
/** parameters nobody should pass, all at once and one at a time */
const ODD: (Record<string, unknown> | null | undefined)[] = [
  null, undefined, {},
  { scale: NaN }, { scale: -5 }, { scale: 0 }, { scale: 1e9 }, { scale: 'big' },
  { length: -3, stools: 1e6, tables: -2, ceiling: NaN, width: NaN, depth: -1, clear: Infinity, height: -Infinity, doors: 99, sides: 7, seed: NaN, drop: NaN },
  { text: '', name: '', label: '', key: '', seat: '', prices: [], rarity: 'nope', style: 'weird', color: 'red', accent: null, bg: {}, stripe: -1 },
  { text: '@#日本 {nosuch} {mug', name: 12345, prices: ['x', NaN, -4, 1e12], price: -5, label: null, key: {}, duration: 0, lid: 7, looted: 'no', viewerHeight: -1, size: -1, flicker: 9, broken: 99, detail: -4, awning: 'yes', awningDepth: 1e9, rim: 5, rimGlow: NaN, on: -2, fake: 0, lit: 'x' },
  { text: 'OPEN '.repeat(200), size: 1e6, width: 1e6, height: 1e6, length: 1e6, depth: 1e6, viewerHeight: 1e9, price: 1e15, seat: 'X'.repeat(300), label: 'Y'.repeat(300) },
];
const short = (v: unknown) => (JSON.stringify(v) ?? 'undefined').slice(0, 60);
const world = (p: AnyProp, n: string) => { p.group.updateMatrixWorld(true); return p.anchors[n].getWorldPosition(new THREE.Vector3()); };
const ray = new THREE.Raycaster();
/** everything the prop puts in the way of a ray, nearest first (front faces only, as drawn) */
const hits = (p: AnyProp, from: THREE.Vector3, to: THREE.Vector3) => { p.group.updateMatrixWorld(true); const d = to.clone().sub(from), len = d.length(); ray.set(from, d.normalize()); ray.near = 0; ray.far = len; return ray.intersectObject(p.group, true); };
const hueOf = (c: number) => { const o = { h: 0, s: 0, l: 0 }; new THREE.Color(c).getHSL(o, THREE.SRGBColorSpace); return o; };
const hueGap = (a: number, b: number) => { const d = Math.abs(a - b) * 360; return Math.min(d, 360 - d); };

afterEach(() => { expect(liveResources()).toEqual(ZERO); });

describe('prop catalog', () => {
  it('lists every deliverable once', () => {
    const ids = CATALOG.map((e) => e.id); expect(new Set(ids).size).toBe(ids.length);
    for (const k of ITEM_KINDS) expect(ids).toContain(k);
    for (const id of ['item_field', 'beacon', 'beacon_field', 'crate', 'bar_counter', 'back_bar', 'stool', 'table', 'bar_set', 'shelving', 'fridge', 'checkout', 'shop_set', 'fuel_pump', 'canopy', 'price_totem', 'kiosk', 'gas_station', 'neon', 'fascia', 'lamp_post', 'lamp_arm',
      'lamp_field', 'bb_exposure', 'bb_prompt', 'bb_seat', 'bb_bandage', 'bb_bleed', 'bb_price', 'bb_refused', ...WEAPON_ORDER.map((w) => 'dropped_' + w)]) expect(ids, id).toContain(id);
    expect(ids).not.toContain('atm'); expect(catalogEntry('crate')?.set).toBe('crate'); expect(catalogEntry('nope')).toBeUndefined();
  });

  for (const e of CATALOG) for (const [vi, v] of [undefined, ...(e.variants ?? [])].entries()) {
    it(`${e.id}${vi ? ' variant ' + vi : ''}: anchors, materials, budget, dispose`, () => {
      const p = e.make(v) as AnyProp, scene = new THREE.Scene(), cam = camera(); scene.add(p.group); scene.updateMatrixWorld(true);
      // documented anchors: present, inside the group, never scaled, finite
      for (const name of e.anchors) { const a = p.anchors[name]; expect(a, `anchor ${name}`).toBeInstanceOf(THREE.Object3D); let up: THREE.Object3D | null = a; while (up && up !== p.group) up = up.parent; expect(up, `anchor ${name} is under the group`).toBe(p.group);
        expect(a.scale.toArray()).toEqual([1, 1, 1]); expect(a.position.toArray().every(Number.isFinite)).toBe(true); }
      for (const a of Object.values(p.anchors)) { const l = a.userData.light as LightHint | undefined; if (l) { expect(['point', 'spot']).toContain(l.kind); expect(Number.isFinite(l.intensity) && l.intensity >= 0 && l.distance > 0 && Number.isFinite(l.color)).toBe(true); } }
      // materials: non-empty, real, standard (sprite and probe point for the UI), every drawn material listed
      expect(p.materials.length).toBeGreaterThan(0);
      for (const m of p.materials) expect((m as THREE.MeshStandardMaterial).isMeshStandardMaterial || (m as THREE.SpriteMaterial).isSpriteMaterial || (m as THREE.PointsMaterial).isPointsMaterial, `${e.id} material ${m.type}`).toBe(true);
      p.group.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) expect(p.materials, `${e.id}: ${o.name} draws with an unlisted material`).toContain(m); });
      p.group.traverse((o) => { expect((o as THREE.Light).isLight, 'props carry anchors, not lights').toBeFalsy(); });
      // budget: what is stated covers what is there, and it is inside the catalog's ceiling
      const c = count(p); expect(c.finite).toBe(true); expect(c.tris).toBeGreaterThan(0);
      expect(p.tris).toBe(c.tris); expect(p.draws).toBe(c.draws); expect(c.tris, `${e.id} triangles`).toBeLessThanOrEqual(e.maxTris); expect(c.draws, `${e.id} draw calls`).toBeLessThanOrEqual(e.maxDraws);
      // update: any state, any order, never a throw, never a new resource (nothing is allocated on the GPU side per frame)
      const before = liveResources();
      for (const s of STATES) expect(() => p.update?.(s)).not.toThrow();
      for (let i = 0; i < 30; i++) p.update?.({ t: i / 60, camera: cam, viewerHeight: 1.7, ownerHeight: 1.7 });
      expect(liveResources()).toEqual(before); expect(count(p).finite).toBe(true);
      p.group.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (m?.isMeshStandardMaterial) expect(Number.isFinite(m.emissiveIntensity), `${e.id} emissive after odd states`).toBe(true); });
      // dispose: leaves the scene, releases everything (afterEach checks the ledger), twice is harmless
      p.dispose(); expect(p.group.parent).toBeNull(); expect(() => p.dispose()).not.toThrow();
    });
  }

  it('the most expensive legal parameters stay inside their own ceiling, and nothing costs more than them', () => {
    const worst = CATALOG.filter((e) => e.worst); expect(worst.map((e) => e.id)).toEqual(expect.arrayContaining(['bar_counter', 'back_bar', 'bar_set', 'shelving', 'fridge', 'checkout', 'shop_set', 'canopy', 'gas_station', 'neon', 'fascia']));
    for (const e of worst) {
      const w = e.worst!, p = e.make(w.p) as AnyProp, c = count(p); expect(c.tris, `${e.id} worst case triangles`).toBeLessThanOrEqual(w.maxTris); expect(c.draws, `${e.id} worst case draws`).toBeLessThanOrEqual(w.maxDraws); expect(p.tris).toBe(c.tris);
      expect(c.tris, `${e.id}: the worst case is at least the default`).toBeGreaterThanOrEqual((() => { const d = e.make() as AnyProp, t = d.tris; d.dispose(); return t; })());
      // far outside the legal range the factory clamps: it can never cost more than its worst case
      const mad: Record<string, unknown> = {}; for (const [k, v] of Object.entries(w.p)) mad[k] = typeof v === 'number' ? v * 1000 : typeof v === 'string' ? v.repeat(20) : v;
      const q = e.make(mad) as AnyProp; expect(count(q).tris, `${e.id}: clamped at ${short(mad)}`).toBeLessThanOrEqual(w.maxTris); expect(count(q).draws).toBeLessThanOrEqual(w.maxDraws); p.dispose(); q.dispose();
    }
  });

  it('tolerates odd parameters, null and nothing at all on every catalog entry', () => {
    for (const e of CATALOG) for (const odd of ODD) {
      let p!: AnyProp; expect(() => { p = e.make(odd as never) as AnyProp; }, `${e.id} ${short(odd)}`).not.toThrow();
      const c = count(p); expect(c.finite, `${e.id} ${short(odd)} finite`).toBe(true); expect(p.materials.length).toBeGreaterThan(0); expect(c.tris).toBeLessThan(400000);
      // numbered anchors (seat_3, stop_7 ...) follow the size; the rest are always there
      for (const name of e.anchors) if (!/_\d+$/.test(name) || odd == null) expect(p.anchors[name], `${e.id} anchor ${name} with ${short(odd)}`).toBeInstanceOf(THREE.Object3D);
      for (const a of Object.values(p.anchors)) expect(a.position.toArray().every(Number.isFinite), `${e.id} anchor ${a.name} finite`).toBe(true);
      expect(() => { for (const s of STATES) p.update?.(s); }).not.toThrow(); p.dispose();
    }
  });

  it('every factory takes null for its options', () => {
    const N = null, makers: [string, () => { dispose(): void }][] = [
      ['item', () => makeItem('beer', N)], ['itemField', () => makeItemField(N)], ['beacon', () => makeBeacon(N)], ['beaconField', () => makeBeaconField(N)], ['crate', () => makeCrate(N)], ['dropped', () => makeDroppedWeapon('pistol', N)],
      ['barCounter', () => makeBarCounter(N)], ['backBar', () => makeBackBar(N)], ['stool', () => makeStool(N)], ['table', () => makeTable(N)], ['pendant', () => makePendantLamp(N)], ['barSet', () => makeBarSet(N)],
      ['shelving', () => makeShelving(N)], ['fridge', () => makeFridge(N)], ['checkout', () => makeCheckout(N)], ['shopSet', () => makeShopSet(N)], ['fuelPump', () => makeFuelPump(N)], ['canopy', () => makeCanopy(N)],
      ['totem', () => makePriceTotem(N)], ['kiosk', () => makeKiosk(N)], ['gasStation', () => makeGasStation(N)], ['neon', () => makeNeonSign(N)], ['fascia', () => makeFascia(N)], ['lamp', () => makeStreetlamp(N)],
      ['lampField', () => makeStreetlampField(N)], ['prompt', () => makePrompt(N)], ['seatPrompt', () => makeSeatPrompt(N)], ['bandageRing', () => makeBandageRing(N)], ['priceTag', () => makePriceTag(N)], ['refused', () => makeDeployRefused(N)],
      ['fx', () => makePropFx(N)],
    ];
    for (const [name, make] of makers) { let p!: { dispose(): void }; expect(() => { p = make(); }, name).not.toThrow(); p.dispose(); }
  });

  it('shares materials between props and still frees them', () => {
    const a = makeItem('cash_s'), b = makeItem('cash_l'), shared = a.materials.filter((m) => b.materials.includes(m)); expect(shared.length).toBeGreaterThan(0);
    const seen: THREE.Material[] = []; onPropMaterial((m) => seen.push(m)); for (const m of a.materials) expect(seen).toContain(m);
    const c = makeCrate(); for (const m of c.materials) expect(seen, 'hook sees materials made later').toContain(m); onPropMaterial(null);
    a.dispose(); expect(liveResources().materials).toBeGreaterThan(0); b.dispose(); c.dispose();
  });
});

describe('ground items', () => {
  it('every kind has an accent, a budget and the common anchors; unknown kinds fall back', () => {
    for (const k of ITEM_KINDS) { const p = makeItem(k, { lit: false }); expect(p.anchors.grip && p.anchors.top, k).toBeTruthy(); expect(p.tris).toBeLessThanOrEqual(ITEM_INFO[k].maxTris); expect(ITEM_INFO[k].accent).toBeGreaterThan(0); expect(BEACON_STYLES[ITEM_INFO[k].beacon], k).toBeTruthy(); p.dispose(); }
    const p = makeItem('nonsense' as never); expect(p.tris).toBeGreaterThan(0); p.dispose();
  });
  it('items are real-world sized and scale as a whole', () => {
    const size = (p: AnyProp) => new THREE.Box3().setFromObject(p.group).getSize(new THREE.Vector3());
    const can = makeItem('energy'), big = makeItem('energy', { scale: 10 }), cig = makeItem('cigarette'), s = size(can), sb = size(big);
    expect(s.y).toBeGreaterThan(0.1); expect(s.y).toBeLessThan(0.2); expect(sb.y / s.y).toBeCloseTo(10, 3); expect(size(cig).x).toBeLessThan(0.1);
    expect(big.anchors.mouth.position.y / can.anchors.mouth.position.y).toBeCloseTo(10, 3); expect(big.anchors.mouth.scale.x).toBe(1);
    can.dispose(); big.dispose(); cig.dispose();
  });
  it('an item is one draw call (its live parts are extra) and casts no shadow', () => {
    for (const k of ITEM_KINDS) { const p = makeItem(k), want = k.startsWith('deploy') ? 3 : k === 'cigarette' || k === 'lighter' ? 2 : 1; expect(p.draws, k).toBe(want); expect(count(p).draws, k).toBe(want);
      p.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) expect((o as THREE.Mesh).castShadow, `${k}: a can on the pavement is not worth a shadow pass`).toBe(false); }); p.dispose(); }
  });
  it('categories are told apart by colour: accents are spread round the hue wheel', () => {
    const names = Object.keys(ACCENT) as (keyof typeof ACCENT)[];
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
      const a = hueOf(ACCENT[names[i]]), b = hueOf(ACCENT[names[j]]), gap = hueGap(a.h, b.h), pair = names[i] + ' / ' + names[j];
      if (pair === 'knife / weapon') continue; // one family on purpose: a knife is a weapon
      expect(gap, `${pair} hue`).toBeGreaterThanOrEqual(15); if (gap < 20) expect(Math.abs(a.l - b.l), `${pair}: close in hue, so apart in lightness`).toBeGreaterThanOrEqual(0.2);
    }
    for (const c of Object.values(ACCENT)) for (const r of Object.values(RARITY)) expect(c, 'an item accent is never a rarity colour').not.toBe(r);
  });
  it('every item glows in its own accent with no light on it', () => {
    for (const k of ITEM_KINDS) {
      const p = makeItem(k), want = hueOf(ITEM_INFO[k].accent).h, lit: number[] = []; p.update?.(0);
      p.group.traverse((o) => { const mesh = o as THREE.Mesh, m = mesh.material as THREE.MeshStandardMaterial | undefined; if (!mesh.isMesh || !m) return;
        const map = m.emissiveMap as THREE.DataTexture | null;
        if (!map) { if (m.emissiveIntensity > 0 && m.visible) lit.push(m.emissive.getHex(THREE.SRGBColorSpace)); return; } // a live part: ember, flame, hologram
        // the one-draw material: each vertex looks its glow up in the palette texture, so read what the GPU would
        const d = map.image.data as Uint8Array, W = map.image.width, uv = mesh.geometry.attributes.uv, seen = new Set<number>();
        for (let i = 0; i < uv.count; i++) { const x = Math.min(W - 1, Math.floor(uv.getX(i) * W)), y = Math.min(W - 1, Math.floor(uv.getY(i) * W)), at = (y * W + x) * 4; if (Math.max(d[at], d[at + 1], d[at + 2]) > 60) seen.add((d[at] << 16) | (d[at + 1] << 8) | d[at + 2]); }
        lit.push(...seen); });
      expect(lit.length, `${k} has a lit part`).toBeGreaterThan(0);
      expect(Math.min(...lit.map((c) => hueGap(hueOf(c).h, want))), `${k}: one lit part is in its accent colour`).toBeLessThan(15); p.dispose();
    }
  });
  it('no two cash stacks lie in one plane: upward faces at one height never overlap', () => {
    // 2D separating axes with a 0.1 mm margin: faces that only share an edge do not count
    type P = [number, number]; const apart = (a: P[], b: P[]) => { for (const t of [a, b]) for (let i = 0; i < 3; i++) { const p = t[i], q = t[(i + 1) % 3], nx = q[1] - p[1], nz = p[0] - q[0], len = Math.hypot(nx, nz) || 1, pr = (v: P) => (v[0] * nx + v[1] * nz) / len;
      const A = a.map(pr), B = b.map(pr); if (Math.min(Math.max(...A), Math.max(...B)) - Math.max(Math.min(...A), Math.min(...B)) < 1e-4) return true; } return false; };
    for (const kind of ['cash_s', 'cash_m', 'cash_l'] as const) {
      const p = makeItem(kind), g = (p.group.children.find((o) => (o as THREE.Mesh).isMesh) as THREE.Mesh).geometry, pos = g.attributes.position, idx = g.index!, v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], n = new THREE.Vector3(), up: { y: number; t: P[] }[] = [];
      for (let i = 0; i < idx.count; i += 3) { for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, idx.getX(i + k)); n.subVectors(v[1], v[0]).cross(v[2].clone().sub(v[0])); if (n.y / (n.length() || 1) > 0.999) up.push({ y: v[0].y, t: v.map((q): P => [q.x, q.z]) }); }
      const clash: string[] = []; for (let i = 0; i < up.length; i++) for (let j = i + 1; j < up.length; j++) if (Math.abs(up[i].y - up[j].y) < 5e-4 && !apart(up[i].t, up[j].t)) clash.push(`y ${up[i].y.toFixed(4)}`);
      expect(up.length, kind).toBeGreaterThanOrEqual(6); expect(clash, `${kind}: overlapping coplanar tops`).toEqual([]); p.dispose();
    }
    const pile = makeItem('cash_l'); expect(pile.anchors.top.position.y).toBeCloseTo(0.09); pile.dispose();
  });
  it('the cigarette ember and the lighter flame answer to state', () => {
    const own = (p: AnyProp) => p.materials.filter((m) => m.userData.propKey === undefined) as THREE.MeshStandardMaterial[];
    const cig = makeItem('cigarette'), ember = own(cig).find((m) => m.emissiveIntensity > 0)!; expect(ember).toBeTruthy();
    cig.update!({ t: 0, drag: 0 }); const idle = ember.emissiveIntensity; cig.update!({ t: 0, drag: 1 }); expect(ember.emissiveIntensity).toBeGreaterThan(idle * 2); cig.update!({ lit: false }); expect(ember.emissiveIntensity).toBe(0); cig.dispose();
    const out = makeItem('cigarette', { lit: false }); out.update!(1); for (const m of own(out)) expect(m.emissiveIntensity).toBe(0); out.dispose();
    const lighter = makeItem('lighter'), flame = own(lighter)[0]; lighter.update!(0.3); expect(flame.visible && flame.emissiveIntensity > 0).toBe(true); lighter.update!({ lit: false }); expect(flame.visible).toBe(false); lighter.dispose();
  });
  it('an item field draws a kind once however many lie about, and reuses slots', () => {
    const f = makeItemField({ max: 6 }), ids = [f.add('beer', 0, 0, 0), f.add('beer', 1, 0, 0, 1), f.add('beer', 2, 0, 0, 0, 2), f.add('cigarette', 0, 0, 1), f.add('deploy_car', 0, 0, 2)]; expect(ids.every((i) => i > 0)).toBe(true); expect(f.count).toBe(5);
    f.update(0); const beer = makeItem('beer'); expect(f.draws).toBe(1 + 2 + 3); expect(count(f).draws).toBe(6); expect(f.tris).toBe(count(f).tris);
    expect(f.tris).toBe(3 * beer.tris + f.proto('cigarette').tris + f.proto('deploy_car').tris); beer.dispose();
    for (let i = 0; i < 40; i++) f.add('beer', i, 0, 3); f.update(0.1); expect(f.count, 'a full layer refuses with 0').toBe(5 + 3); expect(f.draws, '40 more bottles, not one more draw').toBe(6); expect(f.add('beer', 0, 0, 0)).toBe(0);
    // move and remove keep the instances packed
    const mesh = f.group.children.find((o) => o.name.startsWith('beer:')) as THREE.InstancedMesh, m = new THREE.Matrix4(), at = (i: number) => { mesh.getMatrixAt(i, m); return new THREE.Vector3().setFromMatrixPosition(m); };
    f.move(ids[1], 9, 0, 9); expect(at(1).toArray()).toEqual([9, 0, 9]); f.remove(ids[0]); f.remove(ids[0]); f.remove(12345); f.update(0.2); expect(f.count).toBe(7); expect(mesh.count).toBe(5); expect(at(0).z, 'the last bottle moved into the hole').toBe(3);
    const before = liveResources(); for (let i = 0; i < 60; i++) f.update(i / 60); f.update({ t: NaN }); f.update(null); expect(liveResources()).toEqual(before); expect(f.add('nonsense' as never, 0, 0, 0)).toBeGreaterThan(0);
    f.dispose(); f.dispose();
  });
  it('the beacon is one shape scaled by the viewer: a post for a six-inch player, a searchlight for a giant', () => {
    expect(beaconSize(0.15).r).toBeCloseTo(0.012, 6); expect(beaconSize(0.15).h).toBeCloseTo(0.72, 6); expect(beaconSize(20).h).toBeCloseTo(13.2, 6); expect(beaconSize(NaN).h).toBeCloseTo(1.122, 3); expect(beaconSize(300).r / beaconSize(1.7).r).toBeGreaterThan(100);
    const b = makeBeacon({ color: 0x00ff00 }), box = (v: number) => { b.update!({ viewerHeight: v, t: 0 }); return new THREE.Box3().setFromObject(b.group).getSize(new THREE.Vector3()); }, small = box(0.15), big = box(20);
    expect(small.y, 'taller than a kerb').toBeGreaterThan(0.7); expect(small.x / small.y, 'not a thread: the cap and ring are an eighth of its height across').toBeGreaterThan(0.1); expect(big.y / small.y).toBeCloseTo(20 * 0.011 / 0.012, 1);
    expect(big.x, 'ground ring stays inside 2 m for a 20 m giant, so neighbours do not merge').toBeLessThan(4); expect(b.anchors.top.position.y).toBeCloseTo(beaconSize(20).r * 67, 5); b.update!({ on: false }); b.dispose();
  });
  it('beacon caps differ by the kind of loot', () => {
    const shapes = BEACON_STYLES.map((_, s) => { const b = makeBeacon({ style: s }), t = b.tris; b.dispose(); return t; }); expect(new Set(shapes).size, `triangle counts ${shapes}`).toBeGreaterThanOrEqual(4);
    const odd = makeBeacon({ style: 99 }), money = makeBeacon({ style: 0 }); expect(odd.tris).toBe(money.tris); odd.dispose(); money.dispose();
    expect(new Set(ITEM_KINDS.map((k) => ITEM_INFO[k].beacon)).size, 'the item table uses several caps').toBeGreaterThanOrEqual(4);
  });
  it('a beacon field is one draw call per colour and cap, and reuses slots', () => {
    const one = (s: number) => { const b = makeBeacon({ style: s }), t = b.tris; b.dispose(); return t; };
    const f = makeBeaconField({ max: 4 }), ids = [f.add(0, 0, 0, 0xff0000), f.add(1, 0, 0, 0xff0000), f.add(2, 0, 0, 0x00ff00), f.add(3, 0, 0, 0xff0000, 1, 2)]; expect(ids.every((i) => i > 0)).toBe(true); expect(f.count).toBe(4);
    f.update({ t: 1, viewerHeight: 20 }); expect(f.draws).toBe(3); expect(count(f).draws).toBe(3); expect(f.tris).toBe(3 * one(0) + one(2)); expect(f.tris).toBe(count(f).tris);
    f.remove(ids[0]); f.remove(ids[0]); f.remove(999); expect(f.count).toBe(3); f.update({ t: 1.1, viewerHeight: 20 }); expect(f.tris).toBe(2 * one(0) + one(2));
    const more = Array.from({ length: 10 }, (_, i) => f.add(i, 0, 0, 0xff0000)); expect(more.filter((i) => i > 0).length, 'a full layer refuses with 0').toBe(3); expect(f.count).toBe(6);
    const before = liveResources(); for (let i = 0; i < 30; i++) f.update({ t: i / 60, viewerHeight: 20 }); expect(liveResources()).toEqual(before);
    f.update({ t: 2, viewerHeight: NaN }); f.update({ on: false }); expect(f.draws).toBe(0); f.dispose(); f.dispose();
  });
});

describe('loot crate', () => {
  it('lid, glow and light hint follow the state', () => {
    const c = makeCrate({ rarity: 'rare' }), hint = () => (c.anchors.light.userData.light as LightHint), lid = c.group.getObjectByName('lid')!;
    c.update!({ lid: 0 }); expect(lid.rotation.x).toBeCloseTo(0); expect(hint().intensity).toBe(0);
    c.update!({ lid: 0.5 }); const half = lid.rotation.x; expect(half).toBeLessThan(-0.5);
    c.update!({ lid: 1 }); expect(lid.rotation.x).toBeLessThan(half); expect(hint().intensity).toBeGreaterThan(0); expect(hint().color).toBe(RARITY.rare);
    c.update!({ rarity: 'veryRare' }); expect(hint().color).toBe(RARITY.veryRare);
    c.update!({ looted: true }); expect(hint().intensity).toBe(0); for (const m of c.materials) if ((m as THREE.MeshStandardMaterial).userData.propKey === undefined) expect((m as THREE.MeshStandardMaterial).emissiveIntensity).toBe(0);
    c.update!({ looted: false, lid: 7 }); expect(hint().intensity).toBeGreaterThan(0); c.dispose();
  });
  it('the light shaft is a thread for a small viewer and a column for a giant', () => {
    const c = makeCrate({ lid: 1 }), shaft = c.group.getObjectByName('shaft')!; c.update!({ viewerHeight: 0.15 }); const small = shaft.scale.y; c.update!({ viewerHeight: 20 }); expect(shaft.scale.y).toBeGreaterThan(small * 10); expect(shaft.scale.x).toBeGreaterThan(1); c.dispose();
  });
  it('a sealed crate glows in no rarity colour, an open one in its own', () => {
    const glowing = (c: AnyProp) => (c.materials as THREE.MeshStandardMaterial[]).filter((m) => m.userData.propKey === undefined && m.emissiveIntensity > 0).map((m) => m.emissive.clone());
    const far = (a: THREE.Color, hex: number) => { const b = new THREE.Color(hex); return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b); };
    for (const rarity of ['common', 'rare', 'veryRare'] as const) {
      const shut = makeCrate({ rarity, lid: 0 }), open = makeCrate({ rarity, lid: 1 }), s = glowing(shut), o = glowing(open); expect(s.length).toBeGreaterThan(0); expect(o.length).toBeGreaterThan(0);
      for (const col of s) for (const r of Object.values(RARITY)) expect(far(col, r), `sealed ${rarity} crate against rarity colour ${r.toString(16)}`).toBeGreaterThan(0.5);
      for (const col of o) expect(far(col, RARITY[rarity]), `open ${rarity} crate`).toBeLessThan(0.02); shut.dispose(); open.dispose();
    }
  });
});

describe('dropped weapon', () => {
  it('wraps every weapon model without owning its materials', () => {
    for (const w of WEAPON_ORDER) {
      const p = makeDroppedWeapon(w), foreign = p.materials.filter((m) => m.userData.propKey === undefined && (m as THREE.MeshStandardMaterial).side !== THREE.BackSide); expect(foreign.length, w).toBeGreaterThan(0);
      let disposed = 0; const on = () => { disposed++; }; for (const m of foreign) m.addEventListener('dispose', on);
      expect(p.anchors.muzzle.position.z).toBeLessThan(p.anchors.grip.position.z); expect(new THREE.Box3().setFromObject(p.group).min.y).toBeGreaterThan(-1e-6);
      expect(p.draws, `${w}: one draw per material plus the rim`).toBe(foreign.length + 1); p.dispose(); expect(disposed, `${w}: the weapon module's materials stay alive`).toBe(0); for (const m of foreign) m.removeEventListener('dispose', on);
    }
    const flat = makeDroppedWeapon('pistol', { rim: 0 }), rimmed = makeDroppedWeapon('pistol'); expect(flat.tris).toBeLessThan(rimmed.tris); flat.dispose(); rimmed.dispose();
  });
});

describe('shop kit', () => {
  it('counters put staff behind, the customer in front and the goods between, at counter height', () => {
    for (const id of ['bar_counter', 'checkout', 'kiosk', 'bar_set', 'shop_set', 'gas_station']) {
      const p = catalogEntry(id)!.make() as AnyProp, serve = world(p, 'serve'), cust = world(p, 'customer'), item = world(p, 'item');
      const fwd = cust.clone().sub(serve); fwd.y = 0; const d = fwd.length(); expect(d, `${id} serve to customer`).toBeGreaterThan(0.6); expect(d).toBeLessThan(3);
      const along = item.clone().sub(serve).dot(fwd) / (d * d); expect(along, `${id} item lies between serve and customer`).toBeGreaterThan(0); expect(along).toBeLessThan(1);
      expect(item.y, `${id} counter height`).toBeGreaterThan(0.7); expect(item.y).toBeLessThan(1.35); expect(Math.abs(serve.y - cust.y), `${id}: staff floor within a step of the customer's`).toBeLessThan(0.3);
      // the serve anchor faces the customer (-Z of an anchor is its facing)
      const face = new THREE.Vector3(0, 0, -1).applyQuaternion(p.anchors.serve.getWorldQuaternion(new THREE.Quaternion())); expect(face.dot(fwd.normalize()), `${id} staff face the customer`).toBeGreaterThan(0.9);
      p.dispose();
    }
  });
  it('the goods are handed over on the line between staff and customer, whatever the counter length', () => {
    for (const length of [1.6, 2.4, 3.6, 6, 9.7, 14]) for (const make of [makeBarCounter, makeBarSet]) {
      const p = make({ length }) as AnyProp, serve = world(p, 'serve'), cust = world(p, 'customer'), item = world(p, 'item'), tap = world(p, 'tap');
      expect(Math.abs(item.x - serve.x), `bar ${length} m: item sideways of the staff`).toBeLessThan(0.05); expect(Math.abs(cust.x - serve.x)).toBeLessThan(0.05);
      expect(Math.hypot(tap.x - serve.x, tap.z - serve.z), `bar ${length} m: the taps are within reach of the till`).toBeLessThan(0.9); p.dispose();
    }
    const k = makeKiosk() as AnyProp, s = world(k, 'serve'), c = world(k, 'customer'), i = world(k, 'item'); expect(Math.abs(s.x - c.x)).toBeLessThan(1e-6); expect(Math.abs(i.x - c.x)).toBeLessThan(1e-6);
    // through the open half of the window: nothing (no glass, no mullion) between the two heads, and no slab where the staff stand
    for (const h of [1.25, 1.5]) expect(hits(k, s.clone().setY(h), c.clone().setY(h)).map((x) => x.object.name), `kiosk at ${h} m`).toEqual([]);
    const down = hits(k, s.clone().setY(2.0), s.clone().setY(0)); expect(down[0].point.y, 'the first thing under the staff is the floor').toBeLessThan(0.2); k.dispose();
  });
  it('stools leave the till point clear and never overlap', () => {
    for (let L = 1.6; L <= 14.001; L += 0.1) for (const n of [0, 1, 2, 3, 4, 5, 7, 8, 11, 16, 99]) {
      const xs = stoolRow(L, n), tag = `L ${L.toFixed(1)} n ${n}`; expect(xs.length, tag).toBeLessThanOrEqual(n);
      for (const [i, x] of xs.entries()) { expect(Math.abs(x), `${tag}: clear of the customer's spot`).toBeGreaterThanOrEqual(0.7); expect(Math.abs(x), `${tag}: on the bar`).toBeLessThanOrEqual(L / 2); if (i) expect(x - xs[i - 1], `${tag}: spacing`).toBeGreaterThanOrEqual(0.55 - 1e-9); }
    }
    expect(stoolRow(3.6, 4).length).toBe(4); expect(stoolRow(3.6, 3).length, 'an odd count is honoured').toBe(3); expect(stoolRow(1.6, 5).length, 'a bar too short for the aisle has no stools').toBe(0); expect(stoolRow(14, 99).length).toBeLessThanOrEqual(24);
    // in the built set: the customer stands in nothing, whatever was asked for (stool base radius 0.21 m)
    for (const o of [undefined, { length: 6, stools: 7 }, { length: 3.9 }, { length: 4.2, stools: 3 }, { length: 12, stools: 99 }, { length: 2.2, stools: 9 }]) {
      const p = makeBarSet(o) as AnyProp, c = world(p, 'customer'), seats = Object.keys(p.anchors).filter((k) => k.startsWith('seat_')).map((k) => world(p, k));
      for (const s of seats) expect(Math.hypot(s.x - c.x, s.z - c.z) - 0.21, `bar ${short(o)}: stool to customer`).toBeGreaterThanOrEqual(playerRadius(1.7) - 1e-6);
      expect(hits(p, c.clone().setY(2.2), c.clone().setY(0.02)).length, `bar ${short(o)}: nothing stands on the customer anchor`).toBe(0);
      const tables = Object.keys(p.anchors).filter((k) => k.startsWith('table_')).map((k) => world(p, k)).sort((a, b) => a.x - b.x); for (let i = 1; i < tables.length; i++) expect(tables[i].x - tables[i - 1].x, `bar ${short(o)}: tables (0.72 m tops) do not touch`).toBeGreaterThan(0.8);
      p.dispose();
    }
  });
  it('price tags stand at the front edge of the counter, where a six-inch customer can see them', () => {
    for (const id of ['bar_counter', 'checkout', 'kiosk', 'bar_set', 'shop_set', 'gas_station']) {
      const p = catalogEntry(id)!.make() as AnyProp, serve = world(p, 'serve'), cust = world(p, 'customer'), item = world(p, 'item'), tag = world(p, 'tag'), fwd = cust.clone().sub(serve).setY(0).normalize();
      expect(tag.clone().sub(item).dot(fwd), `${id}: the tag is on the customer's side of the goods`).toBeGreaterThan(0.1); expect(tag.y).toBeGreaterThan(0.7); expect(tag.y).toBeLessThan(1.35);
      // from an eye 0.13 m off the floor at the customer anchor, the lower part of the tag is in the clear (the goods' own anchor is not: that was the bug)
      const eye = cust.clone().setY(cust.y + 0.13), aim = tag.clone().setY(tag.y + 0.05); expect(hits(p, eye, aim).map((h) => h.object.name), `${id}: six-inch eye to the tag`).toEqual([]);
      expect(hits(p, eye, item.clone().setY(item.y + 0.05)).length, `${id}: the same eye cannot see the item anchor`).toBeGreaterThan(0); p.dispose();
    }
  });
  it('sets are in real-world metres and grow with their parameters', () => {
    const size = (p: AnyProp) => new THREE.Box3().setFromObject(p.group).getSize(new THREE.Vector3());
    const bar = makeBarCounter() as AnyProp, long = makeBarCounter({ length: 8 }) as AnyProp; expect(size(bar).x).toBeGreaterThan(3); expect(size(bar).x).toBeLessThan(4.5); expect(size(long).x).toBeGreaterThan(7.5);
    const stool = makeStool() as AnyProp; expect(stool.anchors.seat.position.y).toBeGreaterThan(0.65); expect(stool.anchors.seat.position.y).toBeLessThan(0.9);
    const set = makeBarSet({ stools: 3, tables: 1 }) as AnyProp; expect(set.anchors.seat_0 && set.anchors.seat_2 && !set.anchors.seat_3).toBeTruthy(); expect(set.anchors.table_0 && !set.anchors.table_1).toBeTruthy();
    for (const p of [bar, long, stool, set]) p.dispose();
  });
});

describe('gas station', () => {
  const CAR = { len: 4.6, wide: 1.9, high: 1.1 }; // the taxi's collision box: half extents 0.95 x 0.55 x 2.3
  for (const width of [9, 12, 17, 24]) it(`${width} m forecourt: every pump face has a driver, a nozzle and a place to stop, and cars fit`, () => {
    const p = makeGasStation({ width }) as AnyProp, n = forecourt(width).n, faces = n * 4, box = new THREE.Box3().setFromObject(p.group); expect(n).toBeGreaterThanOrEqual(1);
    const stops = new Map<string, THREE.Vector3>();
    for (let f = 0; f < faces; f++) {
      for (const a of ['pump_', 'nozzle_', 'stop_']) expect(p.anchors[a + f], `${a}${f}`).toBeInstanceOf(THREE.Object3D);
      const driver = world(p, 'pump_' + f), nozzle = world(p, 'nozzle_' + f), stop = world(p, 'stop_' + f);
      expect(driver.y, `pump_${f}: the driver stands on the road`).toBeCloseTo(0, 6); expect(stop.y).toBeCloseTo(0, 6); expect(nozzle.y, `nozzle_${f}: at hand height`).toBeGreaterThan(0.9); expect(nozzle.y).toBeLessThan(1.3);
      expect(Math.abs(stop.x - driver.x), `stop_${f} is beside its pump`).toBeLessThan(1e-6); expect(Math.sign(stop.z - driver.z), `stop_${f} is on the driver's side`).toBe(Math.sign(driver.z - nozzle.z) || Math.sign(stop.z - driver.z));
      expect(Math.abs(stop.z - driver.z) - CAR.wide / 2, `pump_${f}: room for the driver between kerb and car`).toBeGreaterThanOrEqual(playerRadius(1.7));
      // the driver faces the pump (-Z of the anchor), the vehicle faces along the lane
      const face = new THREE.Vector3(0, 0, -1).applyQuaternion(p.anchors['pump_' + f].getWorldQuaternion(new THREE.Quaternion())); expect(face.dot(nozzle.clone().sub(driver).setY(0).normalize()), `pump_${f} faces its pump`).toBeGreaterThan(0.7);
      const head = new THREE.Vector3(0, 0, -1).applyQuaternion(p.anchors['stop_' + f].getWorldQuaternion(new THREE.Quaternion())); expect(Math.abs(head.x), `stop_${f} points along the lane`).toBeGreaterThan(0.99);
      stops.set(stop.x.toFixed(3) + ':' + stop.z.toFixed(3), stop);
      expect(box.containsPoint(driver.clone().setY(0.5)) && box.containsPoint(stop.clone().setY(0.5)), `face ${f} is inside the stated footprint`).toBe(true);
    }
    expect(p.anchors['pump_' + faces], 'no anchors beyond the last face').toBeUndefined(); expect(stops.size, 'the two faces on the middle lane share a stop').toBe(n * 3);
    // nothing of the station inside a car stopped at any stop, and cars in one lane are nose to tail, not inside each other
    const list = [...stops.values()];
    for (const s of list) {
      for (const y of [0.25, 0.6, CAR.high]) for (const dz of [-CAR.wide / 2, 0, CAR.wide / 2]) expect(hits(p, new THREE.Vector3(s.x - CAR.len / 2, y, s.z + dz), new THREE.Vector3(s.x + CAR.len / 2, y, s.z + dz)).length, `car at ${s.x.toFixed(1)}, ${s.z.toFixed(1)}: lengthways`).toBe(0);
      for (const y of [0.25, CAR.high]) for (const dx of [-CAR.len / 2, 0, CAR.len / 2]) expect(hits(p, new THREE.Vector3(s.x + dx, y, s.z - CAR.wide / 2), new THREE.Vector3(s.x + dx, y, s.z + CAR.wide / 2)).length, `car at ${s.x.toFixed(1)}, ${s.z.toFixed(1)}: across`).toBe(0);
      for (const o of list) if (o !== s && Math.abs(o.z - s.z) < 0.01) expect(Math.abs(o.x - s.x), 'two cars in one lane').toBeGreaterThanOrEqual(CAR.len);
    }
    // the middle lane between the kerbs takes a car and a driver on each side
    const kerbs = [1, -1].map((s) => hits(p, new THREE.Vector3(0.5, 0.08, 0), new THREE.Vector3(0.5, 0.08, s * 6))[0]?.distance ?? 6); expect(kerbs[0] + kerbs[1], 'kerb to kerb').toBeGreaterThanOrEqual(3.4);
    // the canopy's columns stand on the islands, not in a lane
    const cols = forecourt(width).cols; for (const x of cols) expect(Math.abs(x), 'column inside the roof').toBeLessThan(width / 2);
    for (const s of list) for (const x of cols) for (const z of [-2.4, 2.4]) expect(Math.abs(s.x - x) > CAR.len / 2 + 0.25 || Math.abs(s.z - z) > CAR.wide / 2 + 0.25, `column at ${x.toFixed(1)}, ${z} is clear of the car at ${s.x.toFixed(1)}, ${s.z.toFixed(1)}`).toBe(true);
    p.dispose();
  });
  it('the footprint is the one its doc states, and it grows with the width', () => {
    const p = makeGasStation() as AnyProp, b = new THREE.Box3().setFromObject(p.group), W = 12, D = 10.5; // doc: x from -width/2 to width/2 + 3, z from -depth/2 - 4.5 to depth/2 + 1.8
    expect(b.min.x).toBeGreaterThanOrEqual(-W / 2 - 0.01); expect(b.max.x).toBeLessThanOrEqual(W / 2 + 3); expect(b.min.z).toBeGreaterThanOrEqual(-D / 2 - 4.5 - 0.01); expect(b.max.z).toBeLessThanOrEqual(D / 2 + 1.8 + 0.01);
    expect(b.max.x - b.min.x).toBeGreaterThan(14); expect(b.max.z - b.min.z).toBeGreaterThan(16); expect(b.max.y).toBeGreaterThan(4.5); expect(b.max.y).toBeLessThan(9);
    const wide = makeGasStation({ width: 24 }) as AnyProp, bw = new THREE.Box3().setFromObject(wide.group); expect(bw.max.x - bw.min.x).toBeGreaterThan(26); expect(forecourt(24).n).toBe(4); expect(forecourt(9).n).toBe(1); expect(forecourt(12).n).toBe(2);
    for (const w of [9, 12, 17, 24]) { const f = forecourt(w); for (let i = 1; i < f.pumps.length; i++) expect(f.pumps[i] - f.pumps[i - 1], `${w} m: pumps a car length apart`).toBeGreaterThanOrEqual(4.6); expect(f.len).toBeCloseTo(w - 4.4); }
    p.dispose(); wide.dispose();
  });
  it('the pump display is at standing eye height and each face has its own anchors', () => {
    const p = makeFuelPump() as AnyProp, screen = p.group.getObjectByName('screen') as THREE.Mesh, sb = new THREE.Box3().setFromObject(screen), ISLAND = 0.16;
    expect(sb.min.y + ISLAND, 'bottom of the display above the road').toBeGreaterThanOrEqual(1.2); expect(sb.max.y + ISLAND, 'top of the display above the road').toBeLessThanOrEqual(1.7);
    expect(world(p, 'pump_0').z).toBeGreaterThan(0.5); expect(world(p, 'pump_1').z).toBeLessThan(-0.5); expect(world(p, 'stop_0').z).toBeGreaterThan(1.9); expect(world(p, 'stop_1').z).toBeLessThan(-1.9); expect(world(p, 'nozzle_0').z * world(p, 'nozzle_1').z).toBeLessThan(0);
    const top = new THREE.Box3().setFromObject(p.group).max.y; expect(top, 'a pump is not taller than a person can read').toBeLessThan(1.9); p.dispose();
    const c = makeCanopy({ width: 24 }) as AnyProp, narrow = makeCanopy({ width: 9 }) as AnyProp; expect(new THREE.Box3().setFromObject(c.group).getSize(new THREE.Vector3()).x).toBeCloseTo(24, 1); expect(c.tris).toBeGreaterThan(narrow.tris); c.dispose(); narrow.dispose();
  });
});

describe('signs do not z-fight', () => {
  it('every printed or lit face draws with a depth offset', () => {
    expect(DECAL.polygonOffset).toBe(true); expect(DECAL.polygonOffsetFactor).toBeLessThan(0); expect(DECAL.polygonOffsetUnits).toBeLessThan(0);
    const decal = (p: AnyProp, name: string) => { const m = (p.group.getObjectByName(name) as THREE.Mesh | undefined)?.material as THREE.Material | undefined; expect(m, `${p.group.name} has a ${name} mesh`).toBeTruthy(); expect(m!.polygonOffset && m!.polygonOffsetFactor < 0 && m!.polygonOffsetUnits < 0, `${p.group.name} ${name}`).toBe(true); };
    const totem = makePriceTotem() as AnyProp, fascia = makeFascia({ text: 'MARKET' }), kiosk = makeKiosk() as AnyProp, pump = makeFuelPump() as AnyProp, back = makeBackBar() as AnyProp, till = makeCheckout() as AnyProp;
    decal(totem, 'own:totem'); decal(fascia, 'own:face'); decal(kiosk, 'screen'); decal(pump, 'screen'); decal(back, 'screen'); decal(till, 'label');
    for (const p of [totem, fascia, kiosk, pump, back, till]) p.dispose();
  });
  it('outdoor sign faces replace the front of their box: nothing lies in the plane behind them', () => {
    // a ray into the face: the face first, and then nothing for at least `clear` metres (0.9 mm was the bug: a quad laid on a slab)
    const behind = (p: AnyProp, from: THREE.Vector3, to: THREE.Vector3, face: string, clear: number, what: string) => { const h = hits(p, from, to); expect(h[0]?.object.name, `${what}: the lit face is what you see`).toBe(face); if (h[1]) expect(h[1].distance - h[0].distance, `${what}: gap to the ${h[1].object.name} behind`).toBeGreaterThanOrEqual(clear); };
    const totem = makePriceTotem() as AnyProp; for (const s of [1, -1]) for (const [x, y] of [[0.1, 3.4], [-0.7, 1.8], [0.7, 5.3]]) behind(totem, new THREE.Vector3(x, y, s * 3), new THREE.Vector3(x, y, -s * 3), 'own:totem', 0.3, `totem ${s > 0 ? 'front' : 'back'} at ${x}, ${y}`); totem.dispose();
    for (const o of [{ width: 6 }, { width: 60, height: 4 }, { width: 0.8, height: 0.2 }, { width: 8, awning: true }]) { const W = o.width, Hh = (o as { height?: number }).height ?? 0.7, f = makeFascia(o);
      for (const [x, y] of [[W * 0.11, Hh * 0.4], [-W / 2 + 0.02, 0.03], [W / 2 - 0.03, Hh - 0.02]]) behind(f, new THREE.Vector3(x, y, 2), new THREE.Vector3(x, y, -1), 'own:face', 0.15, `fascia ${short(o)} at ${x.toFixed(2)}, ${y.toFixed(2)}`); f.dispose(); }
    const kiosk = makeKiosk() as AnyProp; behind(kiosk, new THREE.Vector3(0, 2.245, 3), new THREE.Vector3(0, 2.245, 0.5), 'screen', 0.03, 'kiosk sign');
    // the OPEN sign hangs OUTSIDE the glazing (behind it, its own depth offset pulled it through the glass)
    const open = hits(kiosk, new THREE.Vector3(-0.62, 1.82, 3), new THREE.Vector3(-0.62, 1.82, 0.5)); expect(open[0].object.name).toBe('screen'); const glass = open.find((h) => h.object.name === 'glass'); expect(glass, 'the glazing is behind the sign').toBeTruthy(); expect(glass!.distance - open[0].distance).toBeGreaterThanOrEqual(0.03); kiosk.dispose();
    // the canopy's soffit is the underside of the roof, not a sheet under it
    const can = makeCanopy() as AnyProp, up = hits(can, new THREE.Vector3(2.5, 1, 1), new THREE.Vector3(2.5, 6, 1)); expect(up.length).toBeGreaterThan(0); for (let i = 1; i < up.length; i++) expect(up[i].distance - up[i - 1].distance, `canopy from below: ${up[i - 1].object.name} then ${up[i].object.name}`).toBeGreaterThan(0.02); can.dispose();
  });
});

describe('signage and street lamps', () => {
  it('neon: every glyph builds, unknown ones are skipped, the plate grows with the text', () => {
    const all = makeNeonSign({ text: NEON_GLYPHS.join('').slice(0, 40) }); expect(count(all).finite).toBe(true); all.dispose();
    for (const g of NEON_GLYPHS) { const p = makeNeonSign({ text: g }); expect(count(p).finite, g).toBe(true); if (g !== ' ') expect(p.tris, g).toBeGreaterThan(20); p.dispose(); }
    const a = makeNeonSign({ text: 'BAR' }), b = makeNeonSign({ text: 'B@A#R' }), c = makeNeonSign({ text: 'LIQUOR' }); expect(b.tris).toBe(a.tris); expect(c.group.userData.width).toBeGreaterThan(a.group.userData.width);
    const bare = makeNeonSign({ text: 'BAR', plate: false }); expect(bare.tris).toBeLessThan(a.tris);
    for (const p of [a, b, c, bare]) p.dispose();
    const big = makeNeonSign({ text: 'X'.repeat(500) }); expect(big.tris, 'text is capped at 40 glyphs').toBeLessThan(20000); big.dispose();
  });
  it('neon flicker is deterministic in t and off means dark', () => {
    const s = makeNeonSign({ text: 'OPEN', flicker: 1, seed: 3 }), tube = s.materials.find((m) => (m as THREE.MeshStandardMaterial).emissiveIntensity > 1) as THREE.MeshStandardMaterial, hint = s.anchors.light.userData.light as LightHint;
    const at = (t: number) => { s.update!(t); return tube.emissiveIntensity; }, a = at(0.4), b = at(7.1); expect(at(0.4)).toBe(a); expect(at(7.1)).toBe(b);
    let lo = Infinity, hi = 0; for (let t = 0; t < 4; t += 1 / 30) { const v = at(t); lo = Math.min(lo, v); hi = Math.max(hi, v); } expect(lo).toBeLessThan(hi * 0.8); expect(lo).toBeGreaterThan(0);
    s.update!({ t: 1, on: 0 }); expect(tube.emissiveIntensity).toBe(0); expect(hint.intensity).toBe(0); s.dispose();
  });
  it('fascia: one downlight anchor about every 1.6 m, awning optional', () => {
    const a = makeFascia({ width: 4, text: 'MARKET' }), b = makeFascia({ width: 12, text: 'MARKET', awning: true }), lights = (p: AnyProp) => Object.keys(p.anchors).filter((k) => k.startsWith('light_')).length;
    expect(lights(a)).toBeGreaterThanOrEqual(2); expect(lights(b)).toBeGreaterThan(lights(a)); expect(b.tris).toBeGreaterThan(a.tris); expect(b.group.userData.width).toBe(12);
    const box = new THREE.Box3().setFromObject(b.group); expect(box.max.x - box.min.x).toBeGreaterThan(11.9); expect(box.max.x - box.min.x).toBeLessThan(12.4); a.dispose(); b.dispose();
  });
  it('streetlamps: lamp anchor at the head, removable stand-in light, dimmable', () => {
    for (const style of ['post', 'arm'] as const) {
      const p = makeStreetlamp({ style }), hint = p.anchors.lamp.userData.light as LightHint, top = new THREE.Box3().setFromObject(p.group).max.y; expect(p.anchors.lamp.position.y).toBeGreaterThan(top * 0.8); expect(p.anchors.pool.position.y).toBe(0);
      const cone = p.group.getObjectByName('own:cone') as THREE.Mesh, pool = p.group.getObjectByName('own:pool') as THREE.Mesh, cm = cone.material as THREE.Material, pm = pool.material as THREE.Material; expect(cm.visible && pm.visible).toBe(true);
      const full = hint.intensity; expect(full).toBeGreaterThan(0); p.update!({ fake: false }); expect(cm.visible || pm.visible).toBe(false); p.update!({ on: 0.5, fake: true }); expect(hint.intensity).toBeCloseTo(full / 2); expect(cm.visible).toBe(true);
      p.update!({ on: 0 }); expect(hint.intensity).toBe(0); expect(cm.visible).toBe(false); p.dispose();
    }
    const tall = makeStreetlamp({ style: 'arm', height: 12 }); expect(tall.anchors.lamp.position.y).toBeGreaterThan(11); tall.dispose();
  });
  it('the stand-in light cone is one soft-edged layer, not a hard pyramid', () => {
    const p = makeStreetlamp(), cone = p.group.getObjectByName('own:cone') as THREE.Mesh, m = cone.material as THREE.MeshStandardMaterial, g = cone.geometry, sh = { uniforms: {}, vertexShader: '', fragmentShader: 'A\n#include <emissivemap_fragment>\nB' };
    expect(g.index!.count / 3, 'one open cone').toBeLessThanOrEqual(16 * 3 * 2); expect(m.blending).toBe(THREE.AdditiveBlending); expect(m.depthWrite).toBe(false);
    // the fade toward the silhouette is in the shader, and it is part of the program's cache key (an unpatched twin must not be reused for it)
    m.onBeforeCompile(sh as never, null as never); expect(sh.fragmentShader).toMatch(/totalEmissiveRadiance \*= pow\( abs\( dot\( normal, normalize\( vViewPosition \) \) \)/); expect(m.customProgramCacheKey()).toContain('soft');
    // and along its length it is brightest under the head and gone at the ground
    const pos = g.attributes.position, col = g.attributes.color; let top = -Infinity, bottom = Infinity, aTop = 0, aBottom = 1; for (let i = 0; i < pos.count; i++) { const y = pos.getY(i); if (y > top) { top = y; aTop = col.getW(i); } if (y < bottom) { bottom = y; aBottom = col.getW(i); } }
    expect(aTop).toBeGreaterThan(0.9); expect(aBottom).toBeLessThan(0.01); p.dispose();
  });
  it('a lamp field is four draw calls for a whole street, and each lamp still switches on its own', () => {
    for (const style of ['post', 'arm'] as const) {
      const one = makeStreetlamp({ style }), f = makeStreetlampField({ style, max: 30 }); for (let i = 0; i < 30; i++) expect(f.add(i % 2 ? 7 : -7, 0, i * 6, i % 2 ? -Math.PI / 2 : Math.PI / 2, { flicker: i === 4 ? 1 : 0, seed: 9 })).toBe(i);
      expect(f.add(0, 0, 0), 'a full field refuses with -1').toBe(-1); expect(f.count).toBe(30); f.update(0);
      expect(f.draws).toBe(4); expect(count(f).draws).toBe(4); expect(f.tris).toBe(30 * one.tris); expect(f.tris).toBe(count(f).tris); expect(one.draws * 30, 'what thirty single lamps cost').toBe(120);
      f.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) expect((o as THREE.Mesh).castShadow).toBe(false); });
      // anchors: where the lamp was put, turned with it, each with its own hint
      const hint = (i: number) => f.anchors['lamp_' + i].userData.light as LightHint, full = hint(0).intensity; expect(full).toBeGreaterThan(0); expect(hint(0)).not.toBe(hint(1));
      expect(f.anchors.pool_3.position.y).toBe(0); expect(f.anchors.lamp_3.position.z).toBeCloseTo(style === 'arm' ? 18 : 18, 0); expect(Math.abs(f.anchors.lamp_3.position.x - 7), 'the arm reaches over the road').toBeLessThan(style === 'arm' ? 3 : 0.01);
      if (style === 'arm') expect(f.anchors.lamp_3.position.x, 'an arm lamp on the +x kerb turned -90 degrees reaches toward -x').toBeLessThan(6);
      // one lamp shot out: its hint goes dark and its lit parts collapse to nothing, the ironwork stays
      const lit = f.group.children.filter((o) => (o as THREE.InstancedMesh).isInstancedMesh && o.name !== 'lamps:metal') as THREE.InstancedMesh[], iron = f.group.getObjectByName('lamps:metal') as THREE.InstancedMesh, m = new THREE.Matrix4(); expect(lit.length).toBe(3);
      const scaleOf = (im: THREE.InstancedMesh, i: number) => { im.getMatrixAt(i, m); return new THREE.Vector3().setFromMatrixScale(m).x; };
      f.setOn(3, false); f.update(0.1); expect(hint(3).intensity).toBe(0); expect(hint(2).intensity).toBe(full); for (const im of lit) { expect(scaleOf(im, 3)).toBe(0); expect(scaleOf(im, 2)).toBe(1); } expect(scaleOf(iron, 3)).toBe(1); expect(f.draws).toBe(4);
      f.setOn(3, true); f.update(0.2); expect(hint(3).intensity).toBe(full); for (const im of lit) expect(scaleOf(im, 3)).toBe(1); f.setOn(99, false);
      // the failing lamp blinks, deterministically; the rest are steady
      const seen = new Set<number>(); for (let t = 0; t < 4; t += 1 / 30) { f.update(t); seen.add(hint(4).intensity); expect(hint(5).intensity).toBe(full); } expect(seen.size).toBeGreaterThan(1); f.update(1.23); const a = hint(4).intensity; f.update(2); f.update(1.23); expect(hint(4).intensity).toBe(a);
      // the whole street dims, and the stand-in cones and pools go when real lights take over
      f.update({ on: 0.5 }); expect(hint(0).intensity).toBeCloseTo(full / 2); f.update({ on: 1, fake: false }); expect(f.draws).toBe(2); expect(f.tris).toBeLessThan(30 * one.tris); f.update({ fake: true }); expect(f.draws).toBe(4);
      const before = liveResources(); for (let i = 0; i < 60; i++) f.update(i / 60); f.update(null); f.update(NaN); expect(liveResources()).toEqual(before); f.dispose(); f.dispose(); one.dispose();
    }
  });
});

describe('world-space billboards', () => {
  const sprite = (p: AnyProp) => { let s!: THREE.Sprite; p.group.traverse((o) => { if ((o as THREE.Sprite).isSprite) s = o as THREE.Sprite; }); return s; };
  const probe = (p: AnyProp) => { let s: THREE.Points | undefined; p.group.traverse((o) => { if ((o as THREE.Points).isPoints) s = o as THREE.Points; }); return s; };
  /** WebGL2's occlusion-query calls, scripted: `answer(n)` makes the pending query report n samples; until then it is still in flight */
  const fakeGL = () => { const log: string[] = []; let ready = false, samples = 0;
    const gl = { ANY_SAMPLES_PASSED: 1, QUERY_RESULT_AVAILABLE: 2, QUERY_RESULT: 3, createQuery: () => ({}), deleteQuery: () => { log.push('delete'); }, beginQuery: () => { log.push('begin'); ready = false; }, endQuery: () => { log.push('end'); }, getQueryParameter: (_q: unknown, what: number) => (what === 2 ? ready : samples) };
    return { gl, log, answer(n: number) { ready = true; samples = n; } }; };
  /** one frame as the renderer runs it: update(), then the probe point (renderOrder 19), then the sprite (20). Returns the opacity the sprite was drawn with (0 = nothing drawn). */
  const frame = (p: AnyProp, gl: unknown, cam: THREE.Camera, drawn = true) => { p.update!({ camera: cam, ownerHeight: 1.7, t: 1 }); const d = probe(p), s = sprite(p);
    if (drawn && d?.visible) { (d.onBeforeRender as any)({ getContext: () => gl }); (d.onAfterRender as any)(); } return s.visible ? (s.material as THREE.SpriteMaterial).opacity : 0; };

  it('boardHeight clamps the apparent size', () => {
    expect(boardHeight(0.5, 1, 0.05, 0.2)).toBeCloseTo(0.2); expect(boardHeight(0.5, 5, 0.05, 0.2)).toBeCloseTo(0.5); expect(boardHeight(0.5, 300, 0.05, 0.2)).toBeCloseTo(15); expect(boardHeight(0.5, 0, 0.05, 0.2)).toBeGreaterThan(0);
  });
  it('stays readable from a six-inch eye to a 300 m giant, whatever the parent scale', () => {
    for (const make of [makeExposureMarker, makeBleedIndicator, () => makePrompt({ text: 'BUY BEER', price: 20 }), makeSeatPrompt, makeBandageRing, makePriceTag, () => makeDeployRefused({ text: 'NO ROOM' })]) {
      const p = make() as AnyProp, parent = new THREE.Group(), scene = new THREE.Scene(); parent.scale.setScalar(7); parent.add(p.group); scene.add(parent); p.group.position.y = 0.3; scene.updateMatrixWorld(true);
      for (const [eye, dist] of [[0.13, 1], [1.6, 4], [280, 300], [18, 60]]) {
        const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.01, 4000); cam.position.set(0, eye, dist); cam.updateMatrixWorld(true); p.update!({ camera: cam, ownerHeight: 1.7, t: 1 });
        const s = sprite(p), world = s.getWorldScale(new THREE.Vector3()), d = s.getWorldPosition(new THREE.Vector3()).distanceTo(cam.position), apparent = world.y / d;
        expect(apparent, `apparent size at ${dist} m`).toBeGreaterThan(0.035); expect(apparent).toBeLessThan(0.25); expect(s.visible).toBe(true); expect(world.x / world.y).toBeGreaterThan(0.3);
      }
      p.dispose();
    }
  });
  it('the "!" pops in, and timed markers fade out', () => {
    const p = makeExposureMarker(), cam = camera(), h = (t: number, duration?: number) => { p.update!({ camera: cam, ownerHeight: 1.7, t, duration }); return sprite(p).scale.y; };
    expect(h(0.01)).toBeLessThan(h(1) * 0.5); expect(Math.max(h(0.1), h(0.13), h(0.16))).toBeGreaterThan(h(1)); h(2.5, 2); expect(sprite(p).visible).toBe(false); h(1, 2); expect(sprite(p).visible).toBe(true);
    p.update!({ camera: cam, visible: false }); expect(sprite(p).visible).toBe(false); p.dispose();
    const r = makeDeployRefused(); r.update!({ camera: cam, t: 0.1 }); expect(sprite(r).position.x).not.toBe(0); r.update!({ camera: cam, t: 1 }); r.dispose();
  });
  it('prompts re-letter and the bandage ring takes progress or seconds', () => {
    const p = makePrompt({ key: 'e', text: 'buy beer', price: 20 }), cam = camera(); p.update!({ camera: cam }); const wide = sprite(p).scale.x / sprite(p).scale.y;
    p.update!({ camera: cam, text: 'OPEN', price: null }); expect(sprite(p).scale.x / sprite(p).scale.y).toBeLessThan(wide); p.update!({ camera: cam, afford: false }); p.dispose();
    const ring = makeBandageRing({ duration: 3 }); for (const s of [{ progress: 0 }, { progress: 0.5 }, { remaining: 0.4 }, { remaining: -1 }, { progress: 2 }]) ring.update!({ camera: cam, ...s }); ring.dispose();
  });

  it('a marker is never moved toward the camera: only its depth is biased, by less than its owner is thick', () => {
    for (const own of [0.15, 1.7, 40, 312]) for (const dist of [0.05, 1, 12, 400]) { const b = boardBias(0.1, own, dist); expect(b).toBeGreaterThanOrEqual(0); expect(b, `owner ${own} m at ${dist} m`).toBeLessThan(playerRadius(own)); expect(b).toBeLessThanOrEqual(dist * 0.45); }
    expect(boardBias(0.1, 1.7, NaN)).not.toBeGreaterThan(0.17); expect(boardBias(-1, 1.7, 5)).toBe(0);
    for (const make of [makeExposureMarker, makeBleedIndicator, makePriceTag]) for (const own of [0.15, 1.7, 40]) {
      const p = make(), scene = new THREE.Scene(); scene.add(p.group); p.group.position.set(3, own * 1.1, -2); scene.updateMatrixWorld(true);
      for (const at of [[3, own * 1.1, 10], [20, own * 3, -2], [3.4, 0.13, -1.2], [-30, own * 1.1 + 15, -40], [3, 300, -2.01]]) {
        const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.01, 4000); cam.position.set(at[0], at[1], at[2]); cam.updateMatrixWorld(true); p.update!({ camera: cam, ownerHeight: own, t: 1 });
        const s = sprite(p), d = probe(p)!; expect(s.position.x, 'no sideways move').toBe(0); expect(s.position.z, 'no move toward the camera').toBe(0); expect(d.position.x).toBe(0); expect(d.position.z).toBe(0);
        expect(s.position.y, 'raised by at most half the owner, and only straight up').toBeGreaterThanOrEqual(0); expect(s.position.y).toBeLessThanOrEqual(own * 0.5 + 1e-9); if (at[1] >= own * 1.1) expect(s.position.y, 'a viewer level with it or above sees it where it is').toBe(0);
        expect(p.depthBias).toBeLessThan(playerRadius(own)); expect(p.depthBias).toBeGreaterThanOrEqual(0); expect(d.position.y, 'the probe point sits just over the anchor').toBeLessThanOrEqual(s.position.y + own * 0.1 + 1e-9);
      }
      p.dispose();
    }
  });
  it('a viewer looking up past the chin sees the "!" raised; a price tag never moves', () => {
    expect(boardLift(1.7, 5, 5, true)).toBe(0); expect(boardLift(1.7, 5, 5, false)).toBe(0); expect(boardLift(1.7, 5, 0, false), 'from straight above: none').toBe(0); expect(boardLift(1.7, 2, 0.5, true)).toBeGreaterThan(0.5); expect(boardLift(1.7, 2, 0, true)).toBeCloseTo(0.85); expect(boardLift(1.7, 0, 0, true)).toBe(0);
    const p = makeExposureMarker(), tag = makePriceTag(), scene = new THREE.Scene(); scene.add(p.group, tag.group); p.group.position.set(0, 1.9, 0); tag.group.position.set(0, 1.1, 0); scene.updateMatrixWorld(true);
    const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.01, 4000); cam.position.set(0.3, 0.13, 0.3); cam.updateMatrixWorld(true); p.update!({ camera: cam, ownerHeight: 1.7 }); tag.update!({ camera: cam, ownerHeight: 1.7 });
    expect(sprite(p).position.y).toBeGreaterThan(0.4); expect(sprite(tag).position.y).toBe(0); p.dispose(); tag.dispose();
  });
  it('markers other players see are depth-tested and probed; prompts for the local player are not', () => {
    for (const make of [makeExposureMarker, makeBleedIndicator, makePriceTag]) { const p = make(), s = sprite(p), d = probe(p)!; expect((s.material as THREE.SpriteMaterial).depthTest).toBe(true); expect(d, 'has an occlusion probe').toBeTruthy(); expect(p.draws).toBe(2);
      const pm = d.material as THREE.PointsMaterial; expect(pm.colorWrite, 'the probe draws nothing you can see').toBe(false); expect(pm.depthWrite).toBe(false); expect(pm.depthTest).toBe(true); expect(d.renderOrder).toBeLessThan(s.renderOrder); expect(p.occluded).toBe(false); p.dispose(); }
    for (const make of [() => makePrompt(), makeSeatPrompt, makeBandageRing, makeDeployRefused]) { const p = make() as AnyProp; expect(probe(p)).toBeUndefined(); expect(p.draws).toBe(1); p.dispose(); }
  });
  it('a fresh marker draws nothing until its anchor is known to be in view', () => {
    const p = makeExposureMarker(), cam = camera(), g = fakeGL();
    expect(frame(p, g.gl, cam), 'first frame: asked, not yet answered').toBe(0); expect(g.log).toEqual(['begin', 'end']); expect(frame(p, g.gl, cam), 'still in flight').toBe(0); expect(g.log, 'no new question while one is pending').toEqual(['begin', 'end']);
    g.answer(1); expect(frame(p, g.gl, cam), 'the answer is in: drawn').toBe(1); expect(p.occluded).toBe(false); expect(g.log).toEqual(['begin', 'end', 'begin', 'end']); p.dispose(); expect(g.log.at(-1)).toBe('delete');
  });
  it('a marker whose anchor is behind a wall or under a roof is hidden, and comes back when it is not', () => {
    for (const make of [makeExposureMarker, makeBleedIndicator, makePriceTag]) {
      const p = make(), cam = camera(), g = fakeGL(); frame(p, g.gl, cam); g.answer(0); expect(frame(p, g.gl, cam), 'the frame the answer arrives nothing is drawn').toBe(0); expect(p.occluded).toBe(true);
      g.answer(0); expect(frame(p, g.gl, cam)).toBe(0); expect(sprite(p).visible, 'hidden outright while occluded').toBe(false); expect(probe(p)!.visible, 'but the probe keeps asking').toBe(true);
      g.answer(1); frame(p, g.gl, cam); expect(p.occluded).toBe(false); g.answer(1); expect(frame(p, g.gl, cam)).toBe(1); expect(sprite(p).visible).toBe(true);
      g.answer(0); frame(p, g.gl, cam); g.answer(0); expect(frame(p, g.gl, cam), 'walks back behind the wall').toBe(0); p.dispose();
    }
  });
  it('falls back to the plain depth test when nobody answers: no queries, a driver that never reports, a marker off screen', () => {
    const cam = camera();
    const old = makeExposureMarker(); for (let i = 0; i < 4; i++) expect(frame(old, {}, cam), 'WebGL 1: no createQuery').toBe(1); old.dispose();
    const none = makeExposureMarker(); for (let i = 0; i < 4; i++) expect(frame(none, { createQuery: () => null }, cam), 'createQuery gave nothing').toBe(1); none.dispose();
    const mute = makeExposureMarker(), g = fakeGL(); const drawn: number[] = []; for (let i = 0; i < 14; i++) drawn.push(frame(mute, g.gl, cam)); expect(drawn.slice(0, 9).every((v) => v === 0)).toBe(true); expect(drawn.slice(10).every((v) => v === 1), `a driver that never answers must not hide the marker for good: ${drawn}`).toBe(true); mute.dispose();
    // hidden by an answer, and then the driver goes quiet: the marker comes back rather than staying hidden for good
    const stuck = makeExposureMarker(), q = fakeGL(); frame(stuck, q.gl, cam); q.answer(0); frame(stuck, q.gl, cam); frame(stuck, q.gl, cam); expect(sprite(stuck).visible).toBe(false); const later: number[] = []; for (let i = 0; i < 14; i++) later.push(frame(stuck, q.gl, cam)); expect(later.at(-1), `${later}`).toBe(1); stuck.dispose();
    // hidden by an answer, then not rendered at all (off screen, or the scene is not drawn): after two such frames it is shown again rather than stuck hidden
    const off = makeExposureMarker(), h = fakeGL(); frame(off, h.gl, cam); h.answer(0); frame(off, h.gl, cam); frame(off, h.gl, cam); expect(sprite(off).visible).toBe(false); for (let i = 0; i < 3; i++) frame(off, h.gl, cam, false); expect(sprite(off).visible).toBe(true); expect(off.occluded).toBe(false); off.dispose();
    // a new GL context (context loss) starts over instead of reading a dead query
    const lost = makeExposureMarker(), a = fakeGL(), b = fakeGL(); frame(lost, a.gl, cam); a.answer(1); frame(lost, a.gl, cam); expect(frame(lost, b.gl, cam)).toBe(1); expect(b.log).toEqual(['begin', 'end']); lost.dispose();
  });
});

describe('pooled effects', () => {
  const buffers = (fx: ReturnType<typeof makePropFx>) => { const out: number[] = []; fx.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) out.push(...(m.geometry.attributes.position.array as Float32Array)); }); return out; };
  it('every effect spawns, lives and dies inside a fixed pool', () => {
    const fx = makePropFx({ seed: 5 }), cam = camera(), before = liveResources(); expect(fx.draws).toBe(3); expect(fx.materials.length).toBe(3); let meshes = 0; fx.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes++; }); expect(meshes).toBe(3);
    for (const k of FX_KINDS) {
      fx.clear(); expect(fx.alive).toBe(0); fx.emit(k, 0, 1.4, 0, 1.7, 0, 0.2, 1); expect(fx.alive, k).toBeGreaterThan(0); fx.update(1 / 60, cam); expect(buffers(fx).every(Number.isFinite), k).toBe(true);
      for (let i = 0; i < 60 * 22; i++) fx.update(1 / 60, cam); expect(fx.alive, `${k} is gone after 22 s`).toBe(0);
    }
    expect(liveResources()).toEqual(before); fx.dispose(); fx.dispose();
  });
  it('a drip leaves a spot where it lands', () => {
    const fx = makePropFx({ seed: 2 }), cam = camera(); fx.bloodDrip(0, 1, 0, 1.7, 0); const drips = fx.alive; for (let i = 0; i < 120; i++) fx.update(1 / 60, cam); expect(fx.alive).toBe(drips);
    const ys: number[] = []; const lit = fx.group.getObjectByName('fx_lit') as THREE.Mesh, a = lit.geometry.attributes.position.array as Float32Array, n = lit.geometry.drawRange.count / 6 * 12; for (let i = 1; i < n; i += 3) if (a[i] !== 0) ys.push(a[i]);
    expect(ys.length).toBeGreaterThan(0); expect(Math.max(...ys)).toBeLessThan(0.05); fx.dispose();
  });
  it('is deterministic for a seed, overflows quietly and shrugs off bad numbers', () => {
    const run = (seed: number) => { const fx = makePropFx({ seed }), cam = camera(); fx.cashBurst(0, 0.1, 0, 1.7, 3); fx.cough(0, 1.4, 0, 0, 0, 1, 1.7); for (let i = 0; i < 20; i++) fx.update(1 / 60, cam); const b = buffers(fx); fx.dispose(); return b; };
    expect(run(9)).toEqual(run(9)); expect(run(9)).not.toEqual(run(10));
    const small = makePropFx({ max: 8, soft: 8, glow: 4, decals: 2 }), cam = camera(); for (let i = 0; i < 50; i++) for (const k of FX_KINDS) small.emit(k, 0, 1, 0, 1.7); expect(small.alive).toBeLessThanOrEqual(8 + 8 + 4 + 2); small.update(0.016, cam);
    small.clear(); small.emit('smoke', NaN, 1, 0, 1.7); small.emit('cashBurst', 0, 1, 0, NaN); small.cough(0, 1, 0, Infinity, 0, 0, 1.7); small.bloodSpot(0, 0, 0, NaN); small.update(NaN, cam); small.update(-5); small.update(1e9, cam);
    expect(buffers(small).every(Number.isFinite)).toBe(true); small.dispose();
    const odd = makePropFx({ max: NaN, soft: -4, glow: 1e9, decals: -1, selfLit: NaN, seed: NaN }); expect(odd.tris).toBeLessThanOrEqual((4096 + 4096 + 1024 + 512) * 2); odd.emit('nonsense' as never, 0, 0, 0, 1); odd.dispose();
  });
  it('scales with the emitter: a giant coughs a giant cloud', () => {
    const extent = (h: number) => { const fx = makePropFx({ seed: 4 }), cam = camera(); fx.cough(0, h, 0, 0, 0, 1, h); for (let i = 0; i < 12; i++) fx.update(1 / 60, cam); const soft = fx.group.getObjectByName('fx_soft') as THREE.Mesh; soft.geometry.computeBoundingBox(); const s = soft.geometry.boundingBox!.getSize(new THREE.Vector3()).length(); fx.dispose(); return s; };
    const small = extent(0.15), big = extent(60); expect(big / small).toBeGreaterThan(200); expect(big / small).toBeLessThan(600);
  });
});
