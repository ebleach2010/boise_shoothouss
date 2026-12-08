/**
 * Contact-sheet definitions for the prop viewer: which props, in which state, from which camera, under which light.
 * A sheet is a grid of tiles; a tile is one Spec. Kept next to the props so a new prop gets its picture in the same change.
 */
import * as THREE from 'three';
import { WEAPON_ORDER } from '@dr/shared';
import type { Prop } from './kit';
import { ITEM_INFO, ITEM_KINDS, makeBeaconField, makeItem, makeItemField } from './items';
import { CATALOG, Params } from './catalog';
import { makeBarSet, makeGasStation, makeShopSet } from './shop';
import { makeFascia, makeNeonSign, makeStreetlampField } from './signs';
import { makeBandageRing, makeBleedIndicator, makeDeployRefused, makeExposureMarker, makePriceTag, makePrompt, makeSeatPrompt } from './billboards';
import { FX_KINDS, FxKind, makePropFx } from './effects';

export interface Spec {
  obj?: string; fx?: string; bb?: string; scene?: string; p?: Params; state?: Params; cam?: 'hero' | 'front' | 'six' | 'human' | 'giant' | 'top'; light?: 'day' | 'night' | 'dark';
  t?: number; viewer?: number; ref?: number; bloom?: boolean; ground?: boolean; fov?: number; yaw?: number; lightDist?: number; lift?: number;
  eye?: [number, number, number]; look?: [number, number, number]; fit?: [number, number, number, number];
  /** eye height of a player whose GAME camera planes to use: near = clamp(0.035 x eye, 0.006, 25), far = 400 (client/src/game/Game.ts) */
  game?: number;
  /** show only the middle of a frame `zoom` times the tile: a 480 x 270 tile at zoom 4 is the centre of a 1080p frame, pixel for pixel */
  zoom?: number;
  /** stand-ins on the prop's anchors: people on serve / customer / pump_n, a taxi-sized box on every stop_n, a ball on item and tag */
  people?: boolean;
  /** a price tag standing on this anchor of the prop */
  tag?: string;
  /** camera at this anchor: [anchor, eye height, metres further back along +Z]; it looks at the tag when there is one */
  from?: [string, number, number];
  /** frames to render before the picture is taken (occlusion probes answer a frame late) */
  frames?: number;
}
export interface Tile { cap: string; spec: Spec }
export interface Sheet { title: string; cols: number; w: number; h: number; tiles: () => Tile[] }
/** `marks`: what a visibility check hides to count the pixels it covered */
export interface Extra { handle: { update(t: number, cam: THREE.Camera): void; dispose(): void }; center: THREE.Vector3; radius: number; marks?: THREE.Object3D[] }

const SIX = 0.1524;
/* eslint-disable @typescript-eslint/no-explicit-any */
const BOARDS: Record<string, () => Prop<any>> = {
  exposure: makeExposureMarker, prompt: () => makePrompt({ key: 'E', text: 'BUY BEER', price: 20 }), seat: () => makeSeatPrompt({ key: 'F', seat: 'GUNNER' }), bandage: () => makeBandageRing(),
  bleed: makeBleedIndicator, price: () => makePriceTag({ price: 20, label: 'BEER' }), refused: () => makeDeployRefused({ text: 'NO ROOM' }),
};
/** where the fx sheet emits from, for an emitter `h` metres tall: mouth, hand or feet */
const FX_AT: Record<FxKind, [y: number, dz: number]> = { smoke: [0.8, 0.25], exhale: [0.8, 0.2], cough: [0.8, 0.2], bloodDrip: [0.55, 0.28], bloodSpot: [0, 0.4], bandageScrap: [0.6, 0.3], canSpray: [0.7, 0.3], cashBurst: [0.1, 0.6], crateDust: [0, 0.7] };
const FX_CAM: Record<FxKind, Pick<Spec, 'eye' | 'look'>> = { smoke: { eye: [1.0, 1.55, 1.9], look: [0, 1.6, 0.35] }, exhale: { eye: [1.5, 1.5, 1.6], look: [0, 1.45, 0.75] }, cough: { eye: [1.5, 1.5, 1.6], look: [0, 1.4, 0.7] }, bloodDrip: { eye: [1.2, 0.75, 1.8], look: [0, 0.45, 0.45] }, bloodSpot: { eye: [0.9, 0.7, 1.7], look: [0, 0.05, 0.65] },
  bandageScrap: { eye: [1.3, 0.9, 2.0], look: [0, 0.55, 0.5] }, canSpray: { eye: [1.3, 1.4, 1.7], look: [0, 1.35, 0.6] }, cashBurst: { eye: [1.8, 1.1, 2.9], look: [0, 0.6, 1.0] }, crateDust: { eye: [2.0, 1.2, 3.4], look: [0, 0.4, 1.1] } };
const FX_TIMES: Record<FxKind, number[]> = { smoke: [0.1, 0.5, 1, 1.6, 2.4], exhale: [0.05, 0.25, 0.6, 1.1, 1.8], cough: [0.03, 0.1, 0.2, 0.35, 0.55], bloodDrip: [0.05, 0.2, 0.4, 1.5, 12], bloodSpot: [0.1, 2, 8, 11.5, 13.3], bandageScrap: [0.05, 0.3, 0.6, 1, 1.5], canSpray: [0.03, 0.1, 0.2, 0.32, 0.45], cashBurst: [0.05, 0.25, 0.5, 0.8, 1.2], crateDust: [0.05, 0.2, 0.45, 0.75, 1.1] };

/**
 * The worst street the brief asks the kit to carry: 30 streetlamps, 20 signs, 40 loose items each under a beacon and
 * 3 shop sets, built the way the game should build it: an instanced field for everything that repeats.
 */
export function worstStreet() {
  const group = new THREE.Group(), props: Prop<any>[] = [], Hf = Math.PI / 2;
  const put = (p: Prop<any>, x: number, y: number, z: number, ry: number) => { p.group.position.set(x, y, z); p.group.rotation.y = ry; group.add(p.group); props.push(p); };
  const posts = makeStreetlampField({ style: 'post', max: 32 }), arms = makeStreetlampField({ style: 'arm', max: 16 }), items = makeItemField({ max: 8 }), beacons = makeBeaconField({ max: 16 });
  for (let i = 0; i < 30; i++) (i % 3 === 0 ? arms : posts).add(i % 2 ? 7 : -7, 0, -i * 5, i % 2 ? -Hf : Hf, { seed: i, flicker: i === 13 ? 0.6 : 0 });
  const words = ['BAR', 'OPEN', 'EATS', 'LIQUOR', 'GAS', '24H', 'BAR {mug}', '{burger} EATS', '{glass}', '{arrow} {bottle}', 'PIZZA', 'TACOS', 'PAWN', 'HOTEL'];
  for (let i = 0; i < 14; i++) put(makeNeonSign({ text: words[i], color: [0xff3a5a, 0x3ae0ff, 0xffb030][i % 3], seed: i }), i % 2 ? 9.9 : -9.9, 3.2, -6 - i * 10, i % 2 ? -Hf : Hf);
  for (let i = 0; i < 6; i++) put(makeFascia({ width: 6 + (i % 3), text: ['MARKET', 'BAR & GRILL', 'LIQUOR', 'DINER', 'HARDWARE', 'BOOKS'][i], awning: i % 2 === 0 }), i % 2 ? 9.9 : -9.9, 2.8, -12 - i * 22, i % 2 ? -Hf : Hf);
  for (let i = 0; i < 40; i++) { const k = ITEM_KINDS[i % ITEM_KINDS.length], x = ((i * 37) % 11) - 5, z = -3 - i * 3.4; items.add(k, x, 0, z, i); beacons.add(x, 0, z, ITEM_INFO[k].accent, 1, ITEM_INFO[k].beacon); }
  put(makeBarSet({ length: 6, stools: 7, tables: 3 }), -14, 0, -20, Hf); put(makeShopSet(), -14, 0, -50, Hf); put(makeGasStation(), 22, 0, -90, -Hf);
  group.add(posts.group, arms.group, items.group, beacons.group);
  return { group, counts: { lamps: posts.count + arms.count, signs: 20, items: items.count, beacons: beacons.count, sets: 3 },
    update(t: number, camera: THREE.Camera, viewer: number) { for (const p of props) p.update?.({ t, camera, viewerHeight: viewer }); posts.update(t); arms.update(t); items.update(t); beacons.update({ t, viewerHeight: viewer }); },
    dispose() { for (const p of props) p.dispose(); posts.dispose(); arms.dispose(); items.dispose(); beacons.dispose(); } };
}

/** Scenes that are not a single catalog prop: a billboard over a stand-in owner, a pooled effect, a field of beacons, a marker's owner behind cover, the worst street. */
export function stageExtra(s: Spec, scene: THREE.Scene, _camera: THREE.PerspectiveCamera): Extra | null {
  const clay = new THREE.MeshStandardMaterial({ color: 0xb9a48c, roughness: 0.9 }), brick = new THREE.MeshStandardMaterial({ color: 0x5a5f68, roughness: 0.9 }), made: THREE.Object3D[] = [];
  const owner = (h: number) => { const g = new THREE.Group(), b = new THREE.Mesh(new THREE.CapsuleGeometry(0.2 * h, 0.42 * h, 4, 10), clay), hd = new THREE.Mesh(new THREE.SphereGeometry(0.19 * h, 10, 8), clay); b.position.y = 0.41 * h; hd.position.y = 0.81 * h; b.castShadow = hd.castShadow = true; g.add(b, hd); scene.add(g); made.push(g); return g; };
  const slab = (w: number, h: number, d: number, x: number, y: number, z: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), brick); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; scene.add(m); made.push(m); };
  const scrub = () => { for (const o of made) { scene.remove(o); o.traverse((n) => (n as THREE.Mesh).geometry?.dispose()); } clay.dispose(); brick.dispose(); };
  if (s.scene === 'cover') { // a marker's owner behind a wall (0.2 m thick, `gap` metres away), under a roof slab, or in the open: state { bb, cover, gap, ownerHeight }
    const st = s.state ?? {}, h: number = st.ownerHeight ?? 1.7, cover: string = st.cover ?? 'wall', k = h / 1.7, zo = cover === 'wall' || cover === 'open' ? -(0.1 + (st.gap ?? 0.3 * h) + h * 0.13) : 0, b = (BOARDS[st.bb] ?? BOARDS.exposure)();
    if (cover === 'wall') slab(h * 8, h * 2.4, 0.2, 0, h * 1.2, 0); if (cover === 'roof') slab(8 * k, 0.2 * k, 8 * k, 0, 2.5 * k, 0);
    owner(h).position.z = zo; b.group.position.set(0, h * 1.04, zo); scene.add(b.group);
    return { center: new THREE.Vector3(0, h * 0.94, 0), radius: h * 2.2, marks: [b.group], handle: { update: (t, camera) => b.update?.({ camera, t, ownerHeight: h }), dispose: () => { b.dispose(); scrub(); } } };
  }
  if (s.scene === 'street') { // the worst street, between two blank walls for the signs to hang on
    const st = worstStreet(); scene.add(st.group); for (const x of [-10.4, 10.4]) slab(0.8, 7, 160, x, 3.5, -70);
    return { center: new THREE.Vector3(0, 2, -60), radius: 70, handle: { update: (t, camera) => st.update(t, camera, s.viewer ?? 1.7), dispose: () => { st.dispose(); scrub(); } } };
  }
  if (s.bb) {
    const h = s.state?.ownerHeight ?? 1.7, b = (BOARDS[s.bb] ?? BOARDS.exposure)(); owner(h); b.group.position.set(0, h * 1.08, 0); scene.add(b.group);
    return { center: new THREE.Vector3(0, h * 0.9, 0), radius: h, handle: { update: (t, camera) => b.update?.({ camera, t, ownerHeight: h, progress: 0.6, ...(s.state ?? {}) }), dispose: () => { b.dispose(); scrub(); } } };
  }
  if (s.fx) {
    const kind = ((FX_KINDS as readonly string[]).includes(s.fx) ? s.fx : 'smoke') as FxKind, h = s.state?.h ?? 1.7, fx = makePropFx({ seed: 7 }), [ey, dz] = FX_AT[kind]; owner(h); scene.add(fx.group); let at = -1;
    return { center: new THREE.Vector3(0, h * 0.55, dz * h), radius: h * 0.75, handle: { dispose: () => { fx.dispose(); scrub(); },
      update(t, camera) { // deterministic: always simulated from zero in fixed steps
        if (t < at || at < 0) { fx.clear(); fx.seed(7); at = 0; fx.emit(kind, 0, ey * h, dz * h, h, 0, kind === 'canSpray' ? 0.8 : 0.1, 1); }
        for (let n = 0; at + 1 / 60 <= t + 1e-9 && n < 3000; n++) { const before = at; at += 1 / 60; if (kind === 'smoke' && Math.floor(at / 0.2) !== Math.floor(before / 0.2)) fx.smoke(0, ey * h, dz * h, h); fx.update(1 / 60, camera); }
        fx.update(0, camera);
      } } };
  }
  if (s.scene === 'beacons') { // every ground item on a street grid with one shared beacon field, as a viewer of height s.viewer sees it
    const props = ITEM_KINDS.map((k, i) => { const p = makeItem(k); p.group.position.set(((i % 6) - 2.5) * 2.2, 0, -Math.floor(i / 6) * 2.4); scene.add(p.group); return p; }), field = makeBeaconField({ max: 64 });
    props.forEach((p, i) => field.add(p.group.position.x, 0, p.group.position.z, ITEM_INFO[ITEM_KINDS[i]].accent, 1, ITEM_INFO[ITEM_KINDS[i]].beacon)); scene.add(field.group);
    return { center: new THREE.Vector3(0, 0, -3.6), radius: 8, handle: { update: (t) => { field.update({ t, viewerHeight: s.viewer ?? 1.7 }); for (const p of props) p.update?.(t); }, dispose: () => { for (const p of props) p.dispose(); field.dispose(); scrub(); } } };
  }
  scrub(); return null;
}

const items = (light: Spec['light'], cam: Spec['cam'], ref = true): Tile[] => ITEM_KINDS.map((k) => ({ cap: k, spec: { obj: k, light, cam, ref: ref ? SIX : undefined, t: 0.4, yaw: k === 'knife' || k === 'cigarette' ? 0.9 : 0.35 } }));
const CRATE: [string, Params][] = [['closed', { lid: 0 }], ['opening 0.35', { lid: 0.35 }], ['opening 0.7', { lid: 0.7 }], ['open, common', { lid: 1 }], ['open, rare', { lid: 1, rarity: 'rare' }], ['open, very rare', { lid: 1, rarity: 'veryRare' }], ['looted husk', { looted: true }]];
/** a shop set seen four ways: customer side at human eye and at six-inch eye (night), an overview by day, emissive only */
const setTiles = (obj: string, human: Spec, six: Spec, over: Spec, p?: Params): Tile[] => [
  { cap: obj + ' / customer side, human eye 1.6 m, night', spec: { obj, p, light: 'night', fov: 62, ...human } }, { cap: obj + ' / customer side, six-inch eye 0.13 m, night', spec: { obj, p, light: 'night', fov: 62, ...six } },
  { cap: obj + ' / overview, studio light', spec: { obj, p, light: 'day', fov: 50, ...over } }, { cap: obj + ' / same view, no light at all (emissive only)', spec: { obj, p, light: 'dark', fov: 50, ...over } }];
const neon = CATALOG.find((e) => e.id === 'neon')!, fascia = CATALOG.find((e) => e.id === 'fascia')!;
type V3 = [number, number, number];
const at = (d: number, yaw: number, y: number): V3 => [Math.sin(yaw) * d, y, Math.cos(yaw) * d];
/**
 * Printed and lit faces as the GAME's camera sees them (Spec.game): a six-inch player's near plane is 6 mm, which leaves
 * about 6 mm of depth resolution at 25 m and 36 mm at 60 m. tools/capture/props.mjs renders each case again with ample
 * precision and counts the pixels that differ; the `zfight` sheet shows the game-camera frame.
 */
export const ZFIGHT: Tile[] = [
  ...[25, 40, 60].map((d) => ({ cap: `price_totem, six-inch eye, ${d} m`, spec: { obj: 'price_totem', light: 'night', fov: 62, game: 0.13, eye: at(d, 0.26, 0.13), look: [0, 2.9, 0] as V3, zoom: 4 } as Spec })),
  { cap: 'price_totem, human eye, 90 m', spec: { obj: 'price_totem', light: 'night', fov: 62, game: 1.6, eye: at(90, 0.26, 1.6), look: [0, 2.9, 0], zoom: 4 } },
  ...[15, 25, 40].map((d) => ({ cap: `fascia MARKET + awning, six-inch eye, ${d} m`, spec: { obj: 'fascia', p: { width: 6, text: 'MARKET', awning: true }, lift: 2.8, light: 'night', fov: 62, game: 0.13, eye: at(d, 0.3, 0.13), look: [0, 3, 0] as V3, zoom: d > 15 ? 4 : 2, ground: true } as Spec })),
  { cap: 'fascia MARKET + awning, human eye, 40 m', spec: { obj: 'fascia', p: { width: 6, text: 'MARKET', awning: true }, lift: 2.8, light: 'night', fov: 62, game: 1.6, eye: at(40, 0.3, 1.6), look: [0, 3, 0], zoom: 4 } },
  ...[12, 20, 35].map((d) => ({ cap: `gas_station, six-inch eye, ${d} m`, spec: { obj: 'gas_station', light: 'night', lightDist: 1.2, fov: 62, game: 0.13, eye: at(d, 0.5, 0.13), look: [0, 2.2, 0] as V3, zoom: d > 20 ? 2 : 1 } as Spec })),
  ...[8, 16].map((d) => ({ cap: `kiosk, six-inch eye, ${d} m`, spec: { obj: 'kiosk', light: 'night', fov: 62, game: 0.13, eye: at(d, 0.3, 0.13), look: [0, 1.6, 0] as V3, zoom: d > 8 ? 2 : 1 } as Spec })),
  ...[4, 12].map((d) => ({ cap: `back_bar, six-inch eye, ${d} m`, spec: { obj: 'back_bar', light: 'night', fov: 62, game: 0.13, eye: at(d, 0.3, 0.13), look: [0, 1.4, 0] as V3, zoom: d > 4 ? 2 : 1 } as Spec })),
  ...[5, 10].map((d) => ({ cap: `shop_set, six-inch eye, ${d} m`, spec: { obj: 'shop_set', light: 'night', fov: 62, game: 0.13, eye: at(d, 0.6, 0.13), look: [0, 1, 0] as V3, zoom: d > 5 ? 2 : 1 } as Spec })),
  ...(['cash_l', 'ammo', 'health', 'beer'] as const).flatMap((k) => [{ cap: `${k}, six-inch eye, 0.5 m`, spec: { obj: k, light: 'day', fov: 62, game: 0.13, eye: at(0.5, 0.5, 0.13), look: [0, 0.08, 0] as V3 } as Spec }, { cap: `${k}, human eye, 1.5 m`, spec: { obj: k, light: 'day', fov: 62, game: 1.6, eye: at(1.5, 0.5, 1.6), look: [0, 0.05, 0] as V3, zoom: 4 } as Spec }]),
];
/** A marker's owner behind cover, and the same owner with the cover taken away (`hidden` false: the marker must show). */
export const COVER: (Tile & { hidden: boolean })[] = (['exposure', 'bleed'] as const).flatMap((bb) => [
  ...([[1.7, [0.1, 0.3, 1]], [0.15, [0.02, 0.1]], [10, [0.5, 4]]] as [number, number[]][]).flatMap(([h, gaps]) => [
    ...gaps.map((gap) => ({ cap: `${bb}: ${h} m owner, ${gap} m behind a wall`, hidden: true, spec: { scene: 'cover', state: { bb, cover: 'wall', gap, ownerHeight: h }, light: 'day', fov: 62, game: h * 0.94, eye: [0, h * 0.94, h * 4.7] as V3, look: [0, h * 0.94, 0] as V3, frames: 5, t: 1 } as Spec })),
    { cap: `${bb}: ${h} m owner, same place, no wall`, hidden: false, spec: { scene: 'cover', state: { bb, cover: 'open', ownerHeight: h }, light: 'day', fov: 62, game: h * 0.94, eye: [0, h * 0.94, h * 4.7] as V3, look: [0, h * 0.94, 0] as V3, frames: 5, t: 1 } as Spec }]),
  ...[12, 40, 120].flatMap((y) => [true, false].map((roof) => ({ cap: `${bb}: 1.7 m owner ${roof ? 'under a roof' : 'with no roof'}, viewer ${y} m up`, hidden: roof, spec: { scene: 'cover', state: { bb, cover: roof ? 'roof' : 'none' }, light: 'day', fov: 62, eye: [0, y, y * 0.35] as V3, look: [0, 1.7, 0] as V3, frames: 5, t: 1 } as Spec }))),
  { cap: `${bb}: six-inch viewer looking up at a 1.7 m owner from 0.6 m`, hidden: false, spec: { scene: 'cover', state: { bb, cover: 'none' }, light: 'day', fov: 62, game: 0.13, eye: [0.1, 0.13, 0.6], look: [0, 1.9, 0], frames: 5, t: 1 } },
]);
/** A price tag on each counter's `tag` anchor, seen from where the customer stands. */
export const TAGS: Tile[] = ['bar_counter', 'checkout', 'kiosk'].flatMap((obj) => ([[0.13, 0], [0.13, 1.5], [1.6, 0]] as [number, number][]).map(([eye, back]) => ({ cap: `${obj}: tag seen from the customer anchor, eye ${eye} m${back ? ', ' + back + ' m further back' : ''}`, spec: { obj, tag: 'tag', from: ['customer', eye, back], light: 'night', fov: 62, game: eye, frames: 5 } as Spec })));
const BB_VIEW: [string, Spec][] = [['six-inch viewer, 1 m away', { eye: [0.25, 0.13, 1.0], look: [0, 1.5, 0] }], ['human viewer, 4 m away', { eye: [0.6, 1.6, 4], look: [0, 1.45, 0] }], ['300 m giant, looking down', { eye: [20, 280, 110], look: [0, 1, 0] }]];

export const SHEETS: Record<string, Sheet> = {
  'items-lit': { title: 'GROUND ITEMS, studio light. The clay figure is a six-inch (0.15 m) player.', cols: 6, w: 240, h: 200, tiles: () => items('day', 'hero') },
  'items-night': { title: 'GROUND ITEMS at night: one warm point light, emissive accents, bloom', cols: 6, w: 240, h: 200, tiles: () => items('night', 'hero') },
  'items-dark': { title: 'GROUND ITEMS with no light at all: only the emissive accent of each', cols: 11, w: 130, h: 110, tiles: () => items('dark', 'hero', false) },
  'items-six': { title: 'GROUND ITEMS at night from a six-inch player\'s eye (0.13 m), 62 degree game FOV', cols: 6, w: 240, h: 200, tiles: () => items('night', 'six', false) },
  'beacons': { title: 'PICKUP BEACONS, one field, 22 items 2.2 m apart. Cap: gem money, block supplies, cross medical, ball food / drink / smokes, pyramid vehicle.', cols: 2, w: 640, h: 360,
    tiles: () => [{ cap: 'six-inch player (eye 0.13 m): posts 0.72 m tall with a lit cap', spec: { scene: 'beacons', viewer: SIX, light: 'night', fov: 62, eye: [0, 0.13, 2.2], look: [0, 0.3, -4] } },
      { cap: 'human-size player (eye 1.6 m)', spec: { scene: 'beacons', viewer: 1.7, light: 'night', fov: 62, eye: [0, 1.6, 4], look: [0, 0.5, -3] } }, { cap: '20 m player (eye 18.6 m): columns 13 m tall', spec: { scene: 'beacons', viewer: 20, light: 'night', fov: 62, eye: [0, 18.6, 16], look: [0, 4, -4] } },
      { cap: '100 m player (eye 93 m): 22 beacons 2.2 m apart merge into one pillar of light at this size', spec: { scene: 'beacons', viewer: 100, light: 'night', fov: 62, eye: [0, 93, 70], look: [0, 30, -4] } }] },
  'crate': { title: 'LOOT CRATE states. Row 1: studio. Row 2: night, six-inch eye. Row 3: night, from a 20 m player. Row 4: no light at all.', cols: 7, w: 260, h: 200,
    tiles: () => [...CRATE.map(([cap, p]) => ({ cap, spec: { obj: 'crate', p, light: 'day', cam: 'hero', ref: SIX, yaw: 0.5, fit: [0, 0.22, 0, 0.5] } as Spec })), ...CRATE.map(([cap, p]) => ({ cap: cap + ' / six-inch', spec: { obj: 'crate', p, light: 'night', cam: 'six', yaw: 0.5, t: 0.5, fit: [0, 0.25, 0, 0.42] } as Spec })),
      ...CRATE.map(([cap, p]) => ({ cap: cap + ' / 20 m player', spec: { obj: 'crate', p, light: 'night', cam: 'giant', yaw: 0.5, t: 0.5, lightDist: 6, fit: [0, 0.25, 0, 0.42] } as Spec })), ...CRATE.map(([cap, p]) => ({ cap: cap + ' / dark', spec: { obj: 'crate', p, light: 'dark', cam: 'hero', yaw: 0.5, t: 0.5, fit: [0, 0.25, 0, 0.42] } as Spec }))] },
  'weapons': { title: 'DROPPED WEAPONS (character weapon models, on their side, lit rim). Row 1 studio, row 2 night, row 3 no light.', cols: 7, w: 240, h: 180,
    tiles: () => [...WEAPON_ORDER.map((w) => ({ cap: w, spec: { obj: 'dropped_' + w, light: 'day', cam: 'hero', yaw: 1.2 } as Spec })), ...WEAPON_ORDER.map((w) => ({ cap: w + ' / night', spec: { obj: 'dropped_' + w, light: 'night', cam: 'hero', yaw: 1.2 } as Spec })), ...WEAPON_ORDER.map((w) => ({ cap: w + ' / dark', spec: { obj: 'dropped_' + w, light: 'dark', cam: 'hero', yaw: 1.2 } as Spec }))] },
  'bar': { title: 'BAR SET (real-world metres). Staff (green) stand at serve, the buyer (blue) at customer in the stool-free aisle; red ball = item, yellow ball = tag.', cols: 2, w: 640, h: 400,
    tiles: () => [...setTiles('bar_set', { eye: [1.3, 1.6, 4.4], look: [-0.2, 1.25, -0.6], fit: [0, 1.2, 0, 3] }, { eye: [0.9, 0.13, 2.6], look: [-0.1, 0.95, -0.4], fit: [0, 1.2, 0, 3] }, { eye: [3.6, 3.4, 5.6], look: [0, 1.0, -0.2], fit: [0, 1.2, 0, 3.4] }),
      { cap: 'bar_set default, stand-ins on the anchors, from above', spec: { obj: 'bar_set', people: true, light: 'day', fov: 40, eye: [0.01, 9.5, 2.2], look: [0, 0.6, 0.3], fit: [0, 1.2, 0, 3.4] } },
      { cap: 'bar_set length 6, 7 stools, 3 tables: an odd stool count leaves the aisle clear', spec: { obj: 'bar_set', p: { length: 6, stools: 7, tables: 3 }, people: true, light: 'day', fov: 40, eye: [0.01, 11.5, 2.6], look: [0, 0.6, 0.4], fit: [0, 1.2, 0, 4.4] } }] },
  'shop': { title: 'SHOP SET (real-world metres): checkout, shelving, drinks fridge.', cols: 2, w: 640, h: 400,
    tiles: () => setTiles('shop_set', { eye: [0.2, 1.6, 5.4], look: [-0.3, 1.0, -0.6], fit: [0, 1.2, 0, 4] }, { eye: [-0.6, 0.13, 3.4], look: [-1.0, 0.75, 0.2], fit: [0, 1.2, 0, 4] }, { eye: [4.6, 4.6, 6.6], look: [-0.2, 0.8, -0.4], fit: [0, 1.2, 0, 4.4] }) },
  'gas': { title: 'GAS STATION (metres). Yellow boxes: the taxi\'s collision box (4.6 x 1.9 m) on the stop anchors. Blue: drivers on the pump anchors.', cols: 2, w: 640, h: 400,
    tiles: () => [...setTiles('gas_station', { eye: [5.5, 1.6, 13.5], look: [0.5, 2.3, -1], fit: [0, 3, -1, 11] }, { eye: [1.2, 0.13, 7.6], look: [-1.2, 1.5, 1.5], fit: [0, 3, -1, 11] }, { eye: [15, 9.5, 17], look: [1, 2, -1.5], fit: [0, 3, -1, 12] }),
      { cap: 'gas_station: a car at every stop anchor, a driver at every pump anchor (lane view, eye 1.7 m)', spec: { obj: 'gas_station', people: true, light: 'day', fov: 50, eye: [9.5, 1.7, 0.2], look: [0, 1.0, 0], fit: [0, 3, -1, 12] } },
      { cap: 'gas_station: the same from the side, under the canopy edge', spec: { obj: 'gas_station', people: true, light: 'day', fov: 55, eye: [-1.2, 3.6, 12.5], look: [0, 0.6, 0], fit: [0, 3, -1, 12] } },
      { cap: 'gas_station: kiosk, staff inside at serve, buyer at the hatch', spec: { obj: 'gas_station', people: true, light: 'day', fov: 45, eye: [3.2, 1.7, -3.2], look: [0.4, 1.3, -8.5], fit: [0, 3, -1, 12] } },
      { cap: 'fuel pump display at standing eye height (eye 1.6 m, in the middle lane)', spec: { obj: 'gas_station', people: false, light: 'night', lightDist: 1.2, fov: 50, eye: [-1.5, 1.6, 0.6], look: [-2.5, 1.4, 2.4], fit: [0, 3, -1, 12] } },
      { cap: 'gas_station width 24 (four pumps an island), cars and drivers', spec: { obj: 'gas_station', p: { width: 24 }, people: true, light: 'day', fov: 55, eye: [-3, 9, 21], look: [0, 0, 0], fit: [0, 3, -1, 20] } }] },
  'shop-pieces': { title: 'SHOP KIT, single pieces, night (one warm point light)', cols: 5, w: 280, h: 240,
    tiles: () => ['bar_counter', 'back_bar', 'stool', 'table', 'pendant', 'shelving', 'fridge', 'checkout', 'fuel_pump', 'kiosk', 'canopy', 'price_totem'].map((obj) => ({ cap: obj, spec: { obj, light: 'night', cam: obj === 'kiosk' || obj === 'canopy' ? 'human' : 'hero', yaw: obj === 'price_totem' ? 0.3 : 0.45, ...(obj === 'pendant' ? { lift: 2.4, fit: [0, 1.75, 0, 0.75] as Spec['fit'] } : {}) } as Spec })) },
  'signs': { title: 'SIGNS lit in the dark (no light but their own). Neon from the stroke font and {pictograms}; LIQUOR has one dying letter; fascias with and without awning.', cols: 4, w: 360, h: 200,
    tiles: () => [...(neon.variants ?? []).map((p) => ({ cap: `neon "${p.text}"${p.broken !== undefined ? ' (one letter dying)' : ''}`, spec: { obj: 'neon', p, light: 'dark', cam: 'front', t: 0.5, ground: false } as Spec })),
      { cap: 'neon "BAR {mug}" switched off, by day', spec: { obj: 'neon', p: { text: 'BAR {mug}', accent: 0xffb030 }, light: 'day', cam: 'front', ground: false, state: { on: 0 } } },
      { cap: 'neon "OPEN" mid-flicker (flicker: 1)', spec: { obj: 'neon', p: { text: 'OPEN', color: 0x35e0ff, flicker: 1 }, light: 'dark', cam: 'front', t: 2.13, ground: false } },
      ...(fascia.variants ?? []).map((p) => ({ cap: `fascia "${p.text}" ${p.width} m${p.awning ? ' + awning' : ''}`, spec: { obj: 'fascia', p, light: 'dark', cam: 'front', ground: false, yaw: 0.3 } as Spec })),
      { cap: 'fascia "MARKET" + awning by day', spec: { obj: 'fascia', p: { width: 8, text: 'MARKET', bg: 0x1e5a30, awning: true }, light: 'day', cam: 'front', ground: false, yaw: 0.3 } }] },
  'lamps': { title: 'STREETLAMPS at night. Each has an emissive head, a stand-in light cone and a ground pool (both removable), and a lamp anchor.', cols: 3, w: 420, h: 420,
    tiles: () => [{ cap: 'lamp_post, 4.2 m, hemisphere 0.06 only', spec: { obj: 'lamp_post', light: 'night', lightDist: 0.01, eye: [3.5, 1.6, 9], look: [0, 2.1, 0], fov: 50 } }, { cap: 'lamp_arm, 8 m', spec: { obj: 'lamp_arm', light: 'night', lightDist: 0.01, eye: [7, 1.6, 15], look: [0, 4, 1], fov: 50 } },
      { cap: 'lamp_post from a six-inch eye, 2 m away', spec: { obj: 'lamp_post', light: 'night', lightDist: 0.01, eye: [0.8, 0.13, 2.2], look: [0, 1.6, 0], fov: 62 } },
      { cap: 'lamp_post, studio light', spec: { obj: 'lamp_post', light: 'day', cam: 'hero', state: { on: 0 } } }, { cap: 'lamp_arm, studio light', spec: { obj: 'lamp_arm', light: 'day', cam: 'hero', state: { on: 0 } } },
      { cap: 'lamp_post with fakes off (fake: false): head only', spec: { obj: 'lamp_post', light: 'night', lightDist: 0.01, eye: [3.5, 1.6, 9], look: [0, 2.1, 0], fov: 50, state: { fake: false } } }] },
  'fields': { title: 'INSTANCED FIELDS and the worst street: 30 streetlamps, 20 signs, 40 items under beacons, 3 shop sets (see budgets for the draw calls).', cols: 2, w: 640, h: 400,
    tiles: () => [{ cap: 'lamp_field: 30 post lanterns, 4 draw calls; every fifth is failing', spec: { obj: 'lamp_field', light: 'night', lightDist: 0.004, fov: 62, eye: [0, 1.6, 96], look: [0, 3, 0], fit: [0, 2, 0, 90], t: 0.5 } },
      { cap: 'lamp_field style arm: 30 roadway masts, 4 draw calls', spec: { obj: 'lamp_field', p: { style: 'arm' }, light: 'night', lightDist: 0.004, fov: 62, eye: [0, 1.6, 96], look: [0, 5, 0], fit: [0, 2, 0, 90], t: 0.5 } },
      { cap: 'item_field: every kind twice, one draw per kind and live part, studio light', spec: { obj: 'item_field', light: 'day', cam: 'hero', t: 0.4 } }, { cap: 'item_field, no light at all', spec: { obj: 'item_field', light: 'dark', cam: 'hero', t: 0.4 } },
      { cap: 'the worst street at night from a 1.6 m eye (a dim stand-in for moonlight; real lights go on the lamp anchors)', spec: { scene: 'street', light: 'night', lightDist: 0.2, fov: 62, eye: [0, 1.6, 8], look: [0, 2.5, -60], t: 0.5 } },
      { cap: 'the worst street from 60 m up, no light at all', spec: { scene: 'street', light: 'dark', fov: 62, eye: [0, 60, 60], look: [0, 0, -70], t: 0.5 } }] },
  'zfight': { title: 'DEPTH PRECISION: printed and lit faces through the GAME camera (near 6 mm for a six-inch player, far 400 m). Zoomed tiles are 1080p pixels. Nothing may shimmer or tear.', cols: 4, w: 480, h: 270, tiles: () => ZFIGHT },
  'cover': { title: 'MARKERS AND COVER: the "!" and the bleed drop must not show through a wall or a roof; with the cover gone they must. Price tags stand on the counter edge (tag anchor).', cols: 4, w: 480, h: 270,
    tiles: () => [...COVER.filter((c) => /(1\.7 m owner, (0\.3 m behind|same place)|viewer 40 m|looking up)/.test(c.cap)), ...TAGS] },
  ...Object.fromEntries(BB_VIEW.map(([cap, view], i) => [['billboards-six', 'billboards-human', 'billboards-giant'][i], { title: `WORLD-SPACE UI over a 1.7 m stand-in, seen by a ${cap}. Each tile is a whole 16:9 screen at 62 degree FOV, half of 1080p.`, cols: 2, w: 960, h: 540,
    tiles: () => Object.keys(BOARDS).map((bb) => ({ cap: bb + (i === 0 && bb === 'price' ? ' (not drawn, rightly: from down here its anchor is behind the head. A tag stands on a counter\'s tag anchor: see the cover sheet)' : ''), spec: { bb, light: 'night', fov: 62, t: 1, ...view } as Spec })) } as Sheet])),
  'billboard-pop': { title: 'POP-IN of the "!" and the deploy-refused cross: t = 0.03, 0.08, 0.14, 0.2, 0.5 s (human viewer, 4 m)', cols: 5, w: 220, h: 200,
    tiles: () => ['exposure', 'refused'].flatMap((bb) => [0.03, 0.08, 0.14, 0.2, 0.5].map((t) => ({ cap: `${bb} t=${t}`, spec: { bb, light: 'night', fov: 62, t, eye: [0.6, 1.6, 4], look: [0, 1.45, 0] } as Spec }))) },
  'effects': { title: 'POOLED EFFECTS, five frames each, beside a 1.7 m stand-in. One warm point light (smoke and blood are lit, not glowing).', cols: 5, w: 260, h: 210,
    tiles: () => FX_KINDS.flatMap((fx) => FX_TIMES[fx].map((t) => ({ cap: `${fx} t=${t}s`, spec: { fx, t, light: 'night', fov: 40, bloom: true, ...FX_CAM[fx] } as Spec }))) },
};
