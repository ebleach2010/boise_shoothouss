/**
 * Audit 08 (browser client): GPU resources leaked on every match restart (about 1000 geometries per PLAY AGAIN) and
 * each grenade / rocket leaked a geometry and a material. The live proof is renderer.info.memory over three PLAY
 * AGAIN cycles (in the report); here: what the sweep releases, and that projectiles bring no GPU resources of their own.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import type { Snapshot } from '@dr/shared';
import { disposeTree } from '../src/game/dispose';
import { Combat } from '../src/game/combat';
import type { Core } from '../src/game/core';
import { Game } from '../src/game/Game';
import { GameSystems } from '../src/game/system';
import { MaterialHooks } from '../src/game/materials';
import { Passes } from '../src/game/passes';
import { Vehicles } from '../src/game/vehicles';

/** Counts `dispose` events on everything a scene can hold. */
function tracked() {
  const out = new Set<unknown>(); const watch = <T extends THREE.EventDispatcher<{ dispose: object }>>(x: T) => { x.addEventListener('dispose', () => out.add(x)); return x; };
  return { out, watch };
}

describe('disposeTree', () => {
  it('releases geometries (instanced ones too), materials and their textures under the root, each once', () => {
    const { out, watch } = tracked();
    const tex = watch(new THREE.Texture()); const geo = watch(new THREE.BoxGeometry()); const mat = watch(new THREE.MeshBasicMaterial({ map: tex }));
    const igeo = watch(new THREE.BoxGeometry()); const imat = watch(new THREE.MeshLambertMaterial());
    const smat = watch(new THREE.SpriteMaterial()); const shader = watch(new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: watch(new THREE.Texture()) } } }));
    const root = new THREE.Scene(); const child = new THREE.Group();
    child.add(new THREE.Mesh(geo, mat), new THREE.Mesh(geo, mat), new THREE.InstancedMesh(igeo, imat, 4), new THREE.Sprite(smat), new THREE.Mesh(new THREE.PlaneGeometry(), shader));
    root.add(child, new THREE.PointLight());
    let n = 0; geo.addEventListener('dispose', () => n++);
    disposeTree(root);
    expect(out.has(geo) && out.has(mat) && out.has(tex) && out.has(igeo) && out.has(imat) && out.has(smat) && out.has(shader)).toBe(true);
    expect(n).toBe(1);
  });
  it('without materials it releases geometries only (mid-match: shared materials stay linked)', () => {
    const { out, watch } = tracked(); const geo = watch(new THREE.BoxGeometry()); const mat = watch(new THREE.MeshBasicMaterial());
    const g = new THREE.Group(); g.add(new THREE.Mesh(geo, mat)); disposeTree(g, false);
    expect([out.has(geo), out.has(mat)]).toEqual([true, false]);
  });
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('Game.teardown (what PLAY AGAIN and LEAVE run)', () => {
  it('releases every geometry, material and texture of the match scene: taxis, beams, projectiles, effects, lights', () => {
    // a Game without a renderer (none in node): the real teardown on the real scene, the real vehicle and combat
    // pieces filling it; the pieces teardown only clears (players, pickups, spots) are stand-ins
    const ctx2d = new Proxy({}, { get: () => () => ({ addColorStop() {} }) }); // the beam's soft texture draws into a canvas: any call is fine
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx2d }) });
    const g = Object.create(Game.prototype) as Game & Record<string, unknown>;
    const systems = new GameSystems(); const scene = new THREE.Scene();
    Object.assign(g, { scene, systems, mats: new MaterialHooks(systems), passes: new Passes(), city: null, fx: undefined, running: true,
      input: { enabled: true, clearOffers() {} }, players: { clear() {} }, pickups: { clear() {} }, spots: { clear() {} } });
    const vehicles = new Vehicles(g as unknown as Core); const combat = new Combat(g as unknown as Core); Object.assign(g, { vehicles, combat });
    vehicles.snapshot({ time: 0, v: [0, 1, 2].map((i) => ({ i, x: i * 5, z: 0, yw: 0, sp: 0, f: 3, dr: -1 })) } as unknown as Snapshot);
    combat.snapshot({ pr: [[0, 0, 1, 2, 3], [1, 1, 4, 5, 6]] } as unknown as Snapshot);
    const tex = new THREE.Texture(); scene.add(new THREE.Sprite(new THREE.SpriteMaterial({ map: tex })), new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial(), 8), new THREE.PointLight());
    const all = new Set<THREE.EventDispatcher<{ dispose: object }>>(); const freed = new Set<unknown>();
    scene.traverse((o) => {
      const d = o as THREE.Mesh; if (d.geometry) all.add(d.geometry);
      for (const m of d.material ? (Array.isArray(d.material) ? d.material : [d.material]) : []) { all.add(m); const t = (m as THREE.MeshBasicMaterial).map; if (t) all.add(t); }
    });
    for (const x of all) x.addEventListener('dispose', () => freed.add(x));
    expect(vehicles.map.size).toBe(3); expect(all.size).toBeGreaterThan(20);
    (g as unknown as { teardown(): void }).teardown();
    expect([...all].filter((x) => !freed.has(x)).map((x) => (x as { type?: string }).type)).toEqual([]);
    expect(scene.children.length).toBe(0); expect(vehicles.map.size).toBe(0);
  });
});

describe('projectiles in flight', () => {
  it('a hundred grenades and rockets share two geometries and two materials', () => {
    const scene = new THREE.Scene(); const c = new Combat({ scene } as unknown as Core);
    const geos = new Set<unknown>(), mats = new Set<unknown>();
    for (let k = 0; k < 50; k++) {
      c.snapshot({ pr: [[k * 2, 0, 1, 2, 3], [k * 2 + 1, 1, 4, 5, 6]] } as unknown as Snapshot);
      for (const o of scene.children) { geos.add((o as THREE.Mesh).geometry); mats.add((o as THREE.Mesh).material); }
    }
    c.snapshot({ pr: [] } as unknown as Snapshot); expect(scene.children.length).toBe(0);
    expect([geos.size, mats.size]).toEqual([2, 2]);
  });
});

describe('kill feed: a kill from the grave', () => {
  it('credited to the thrower, no growth shown (the server marks it `late`)', async () => {
    const { hud } = await import('../src/game/store');
    const bursts: number[] = []; const fx = { confetti() {}, growBurst: (_p: unknown, h: number) => bursts.push(h) };
    const pl = (id: number, name: string) => [id, { id, x: 0, z: 0, s: { h: 0.15 }, info: { name, color: id } }] as const;
    const c = new Combat({ scene: new THREE.Scene(), you: 9, fx, players: new Map([pl(0, 'Alice'), pl(1, 'Bob')]), pred: { me: { x: 0, z: 0 } }, world: {} } as unknown as Core);
    hud.feed = [];
    c.present({ k: 'kill', v: 1, by: 0, w: 5, h: 0.1524, streak: 0, late: 1 });
    expect(hud.feed.map((f) => [f.text, f.sub])).toEqual([['Alice eliminated Bob', 'FROM THE GRAVE · NO GROWTH']]); expect(bursts).toEqual([]);
    c.present({ k: 'kill', v: 1, by: 0, w: 1, h: 0.3048, streak: 1 });
    expect(hud.feed[1].sub).toBe('Alice HAS GROWN TO 30.5 CM'); expect(bursts).toEqual([0.3048]);
  });
});
