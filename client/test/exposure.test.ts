/**
 * Build 1, exposure (client/src/lighting/exposure, ui/panels/lighting.tsx): MeSnap.ex held back to the render clock,
 * my own il / xp, the "!" markers, the readable lights and the HUD panel. Fake snapshots and a small fake GameCtx; what
 * the server's light system really sends is tested in server/test/light*.test.ts.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CONFIG, F, newDynLight, type DynLight, type PSnap, type Snapshot } from '@dr/shared';
import { hudPanels, type GameCtx, type HudSlices, type Pose } from '../src/game/system';
import type { LightingApi } from '../src/lighting/api';
import { ExposureBuffer } from '../src/lighting/exposure/buffer';
import { SelfLight, seenFrom } from '../src/lighting/exposure/self';
import { Markers, MARKER_FADE, MARKER_HEAD } from '../src/lighting/exposure/markers';
import { ReadableLights } from '../src/lighting/exposure/beams';
import { LightPanel, litWords } from '../src/ui/panels/lighting';

vi.mock('../src/audio/Audio', () => ({ audio: { play: vi.fn(() => 0) } }));
const T = 1000 / CONFIG.tickRate;

describe('ExposureBuffer: MeSnap.ex applied at the render clock', () => {
  it('nothing before the first entry, then the newest entry at or before the render time', () => {
    const b = new ExposureBuffer();
    b.push(1000, [2]); b.push(1033, [2, 3]); b.push(1066, undefined); b.push(1100, [4]);
    expect(b.at(990)).toEqual([]);
    expect(b.at(1000)).toEqual([2]); expect(b.at(1040)).toEqual([2, 3]); expect(b.at(1070)).toEqual([]); expect(b.at(5000)).toEqual([4]);
  });
  it('arrival is not application: a list that arrived is not in force until the render clock reaches its time', () => {
    const b = new ExposureBuffer(); const delay = CONFIG.interpDelayMs;
    b.push(2000, []); b.push(2033, [7]);
    expect(b.at(2033 - delay)).toEqual([]);   // the frame drawn when the second snapshot arrives
    expect(b.at(2033)).toEqual([7]);
  });
  it('ignores reordered packets, replaces a repeated time, keeps the applied entry if the clock steps back', () => {
    const b = new ExposureBuffer();
    b.push(1000, [1]); b.push(1100, [2]); b.push(1050, [9]); expect(b.at(1060)).toEqual([1]);
    b.push(1100, [3]); expect(b.at(1100)).toEqual([3]);
    expect(b.at(1080)).toEqual([3]);   // resync backwards: no blink
    b.clear(); expect(b.at(5000)).toEqual([]); expect(b.size).toBe(0);
  });
  it('holds a bounded number of entries and drops what the clock has passed', () => {
    const b = new ExposureBuffer(16);
    for (let i = 0; i < 500; i++) b.push(i * T, [i]);
    expect(b.size).toBeLessThanOrEqual(16);
    expect(b.at(499 * T)).toEqual([499]); expect(b.size).toBe(1);
  });
});

describe('the list follows the snapshots once the server sends the private block', () => {
  it('a snapshot with me but without ex (omitted when empty) clears the markers once il has been seen', async () => {
    const ex = await import('../src/lighting/exposure');
    const scene = new THREE.Scene(); let t = 0;
    const g = { scene, renderTime: () => t, latest: () => null, character: () => null, camera: new THREE.PerspectiveCamera() } as unknown as GameCtx;
    const api = { g, scene, dynamicLights: () => [], dynamicCount: () => 0, concealOf: () => 1 } as unknown as LightingApi;
    ex.start(api);
    const snap = (time: number, me: Record<string, unknown>) => ({ t: 'snap', time, p: [], v: [], me } as unknown as Snapshot);
    ex.snapshot(api, snap(100, { il: 3, ex: [7] })); t = 150; ex.update(api, 0.016); expect(ex.listed()).toEqual([7]);
    ex.snapshot(api, snap(200, { xp: 0 })); t = 250; ex.update(api, 0.016); expect(ex.listed()).toEqual([]);   // no il this time, no ex: nobody
    ex.dispose(api);
  });
});

describe('SelfLight: MeSnap.il and xp', () => {
  it('no il from the server: unknown, no timer, no sting', () => {
    const s = new SelfLight(); expect(s.apply(undefined, 38, 0)).toBe(false); expect(s.known).toBe(false); expect(s.remaining(0)).toBe(0);
  });
  it('il is clamped to 0..15; xp counts down on the local clock from the last snapshot', () => {
    const s = new SelfLight(); s.apply(22, 38, 1000); expect(s.il).toBe(15);
    expect(s.remaining(1000)).toBeCloseTo(38 / CONFIG.tickRate, 5); expect(s.remaining(1500)).toBeCloseTo(38 / CONFIG.tickRate - 0.5, 5); expect(s.remaining(9000)).toBe(0);
    s.apply(-3, 0, 2000); expect(s.il).toBe(0); expect(s.remaining(2000)).toBe(0); expect(s.cause).toBeNull();
  });
  it('a beam-length exposure plays the sting once; my own shot does not; the cause sticks until it ends', () => {
    const s = new SelfLight(); const muzzle = Math.round(CONFIG.exposure.muzzleSeconds * CONFIG.tickRate), beam = Math.round(CONFIG.exposure.flashlightSeconds * CONFIG.tickRate);
    expect(s.apply(3, muzzle, 0)).toBe(false); expect(s.cause).toBe('shot');
    expect(s.apply(3, beam, 33)).toBe(true); expect(s.cause).toBe('beam');
    expect(s.apply(3, beam - 1, 66)).toBe(false);
    expect(s.apply(3, 4, 900)).toBe(false); expect(s.cause).toBe('beam');   // decayed below a muzzle's length: still the beam
    s.apply(3, 0, 1300); expect(s.cause).toBeNull();
    expect(s.apply(3, beam, 1400)).toBe(true); expect(s.stings).toBe(2);
  });
  it('seenFrom follows shared seeThreshold: dark, a distance, far', () => {
    expect(seenFrom(0)).toBe(0); expect(seenFrom(1)).toBe(0);
    expect(seenFrom(4)).toBeGreaterThan(10); expect(seenFrom(4)).toBeLessThan(90);
    expect(seenFrom(7)).toBe(Infinity); expect(seenFrom(15)).toBe(Infinity);
    expect(litWords(0)).toBe('DARK · SEEN <~10 M'); expect(litWords(15)).toBe('LIT · SEEN FAR'); expect(litWords(4)).toMatch(/^SEEN ~\d+ M$/);
  });
});

/** A GameCtx as far as the markers and lights use it. Players stand at fixed poses; `alive` and heights per id. */
function ctx(players: { i: number; x: number; z: number; h: number; alive?: boolean }[], you = 1) {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 2000); camera.position.set(0, 2, 10); camera.updateMatrixWorld();
  const snap: Snapshot = { t: 'snap', time: 0, p: players.map((p) => ({ i: p.i, x: p.x, z: p.z, h: p.h, f: p.alive === false ? 0 : F.alive, vh: -1, w: 0 } as PSnap)), v: [], pr: [] };
  const g = {
    scene, camera, you, world: null, destroyed: new Set<number>(), latest: () => snap, renderTime: () => 0, character: () => null,
    playerPose: (id: number, out: Pose) => { const p = players.find((q) => q.i === id); if (!p) return false; out.x = p.x; out.y = 0; out.z = p.z; out.yaw = 0; out.pitch = 0; return true; },
  } as unknown as GameCtx;
  return { g, scene, camera, snap };
}

describe('Markers: the "!" over listed players', () => {
  let c: ReturnType<typeof ctx>, m: Markers;
  beforeEach(() => { c = ctx([{ i: 1, x: 0, z: 0, h: 1.7 }, { i: 2, x: 3, z: 0, h: 2.4 }, { i: 3, x: -3, z: 0, h: 0.15 }, { i: 4, x: 5, z: 0, h: 39, alive: false }]); m = new Markers(c.scene); });
  it('only listed ids get one; never me, never the dead, never an unknown id', () => {
    m.update(c.g, [1, 2, 4, 99], 0.016);
    expect(m.isShown(2)).toBe(true); expect(m.isShown(1)).toBe(false); expect(m.isShown(4)).toBe(false); expect(m.isShown(99)).toBe(false); expect(m.isShown(3)).toBe(false);
    expect(m.shown).toBe(1); expect(m.skipped).toBe(3);
    const grp = m.group(2)!; expect(grp.position.y).toBeCloseTo(2.4 * MARKER_HEAD, 5); expect(grp.position.x).toBe(3);
  });
  it('the sprite is depth-tested and never writes depth (a wall in front hides it)', () => {
    m.update(c.g, [2], 0.016); const sp = m.group(2)!.children.find((o) => (o as THREE.Sprite).isSprite) as THREE.Sprite;
    expect(sp.material.depthTest).toBe(true); expect(sp.material.depthWrite).toBe(false);
  });
  it('pops in, then fades out over MARKER_FADE once its id leaves the list', () => {
    m.update(c.g, [3], 0.05); const sp = m.group(3)!.children.find((o) => (o as THREE.Sprite).isSprite) as THREE.Sprite;
    const s0 = sp.scale.y; m.update(c.g, [3], 0.2); expect(sp.scale.y).toBeGreaterThan(s0);   // grows out of the pop
    m.update(c.g, [], 0.05); expect(m.isShown(3)).toBe(true); expect(sp.material.opacity).toBeLessThan(1);   // fading
    m.update(c.g, [], MARKER_FADE); expect(m.isShown(3)).toBe(false); expect(m.group(3)!.visible).toBe(false);
  });
  it('makes one marker per id, reuses it, and disposes every one', () => {
    for (let k = 0; k < 50; k++) m.update(c.g, k % 2 ? [2, 3] : [], 0.1);
    expect(c.scene.children.filter((o) => o.name === 'exposure-marker')).toHaveLength(2);
    m.dispose(); expect(c.scene.children).toHaveLength(0);
  });
});

describe('ReadableLights: shaft, bulb glow and muzzle flash only where the model has a light', () => {
  function api(list: DynLight[], g: GameCtx): LightingApi { return { g, scene: g.scene, dynamicLights: () => list, dynamicCount: () => list.length, concealOf: () => 1 } as unknown as LightingApi; }
  const light = (kind: DynLight['kind'], owner: number, extra: Partial<DynLight> = {}) => Object.assign(newDynLight(), { kind, owner, x: 0, y: 1, z: 0, range: 28, power: 1, dx: 0, dy: 0, dz: -1 }, extra);
  it('one object per light of each kind, hidden again when the light goes, all disposed', () => {
    const c = ctx([{ i: 2, x: 0, z: 0, h: 1.7 }]); const list = [light('flash', 2, { cos: Math.cos(0.5), exposes: true }), light('bulb', 2), light('muzzle', 2), light('head', 9, { cos: 0.8 })];
    const r = new ReadableLights(api(list, c.g)); r.update();
    expect([r.beams, r.bulbsShown, r.muzzles]).toEqual([1, 1, 1]);
    const beam = c.scene.getObjectByName('exposure-beam') as THREE.Mesh; expect(beam.visible).toBe(true); expect(beam.scale.z).toBeCloseTo(28, 3);
    const mat = beam.material as THREE.ShaderMaterial; expect(mat.depthTest).toBe(true); expect(mat.depthWrite).toBe(false); expect(mat.blending).toBe(THREE.AdditiveBlending);
    list.length = 1; r.update(); expect((c.scene.getObjectByName('exposure-bulb') as THREE.Sprite).visible).toBe(false); expect((c.scene.getObjectByName('exposure-muzzle') as THREE.Sprite).visible).toBe(false);
    list.length = 0; r.update(); expect(beam.visible).toBe(false);
    r.dispose(); expect(c.scene.children).toHaveLength(0);
  });
  it('the shaft stops where the model\'s ray along the beam hits the city', () => {
    const c = ctx([{ i: 2, x: 0, z: 0, h: 1.7 }]); (c.g as { world: unknown }).world = { raycast: () => ({ t: 6, kind: 'building', id: 1 }) };
    const r = new ReadableLights(api([light('flash', 2, { cos: Math.cos(0.5), exposes: true })], c.g)); r.update();
    expect((c.scene.getObjectByName('exposure-beam') as THREE.Mesh).scale.z).toBeCloseTo(6, 3); r.dispose();
  });
});

describe('the HUD panel', () => {
  // registration follows the switch (lightingSwitch.test.ts): with it off, as in this tree, the view is tested directly
  const draw = (h: HudSlices) => renderToStaticMarkup(createElement(LightPanel, { hud: h }));
  it('is not registered while CONFIG.features.lighting is off', () => { expect(CONFIG.features.lighting || !hudPanels('top').some((p) => p.id === 'lighting')).toBe(true); });
  it('draws nothing without the field (no Build 1 on the server)', () => { expect(draw({})).toBe(''); });
  it('meter follows il; the EXPOSED chip shows the seconds and the cause', () => {
    const dark = draw({ exposure: { il: 0, xp: 0, cause: null } });
    expect(dark).toContain('DARK'); expect(dark).not.toContain('EXPOSED'); expect((dark.match(/class="on"/g) ?? []).length).toBe(0);
    const lit = draw({ exposure: { il: 9, xp: 1.2, cause: 'beam' } });
    expect((lit.match(/class="on"/g) ?? []).length).toBe(9); expect(lit).toContain('EXPOSED'); expect(lit).toContain('1.2s'); expect(lit).toContain('FLASHLIGHT ON YOU');
    expect(draw({ exposure: { il: 3, xp: 0.3, cause: 'shot' } })).toContain('YOU FIRED');
  });
});
