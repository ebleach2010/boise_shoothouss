import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { CONFIG, F, LightField, World, lightFalloff, type MapBuilding, type MapData, type MapRoad, type RGB, type Snapshot, type StaticLight } from '@dr/shared';
import { LIGHTING, LOOK, type LightingPreset } from '../src/config/lighting';
import type { Quality } from '../src/config/settings';
import type { GameCtx } from '../src/game/system';
import { FieldTextures, NEAR, NEAR_LAYERS, TILES0, TILES1, packInner, packTile, slotOf, texelOf, windowStart } from '../src/lighting/fieldtex';
import { BakeScheduler, bakeStages, raysFor } from '../src/lighting/bake';
import { DynamicLights, MASK, coneCore, coneScore, coneSpan, listScore, topK, wallMask } from '../src/lighting/dynamic';
import { MoonShadows, cascadeRadii } from '../src/lighting/moon';
import { FIELD_SAMPLERS, LitMaterials, MAX_SAMPLERS, countSamplers, isLit, lightChunks, makeUniforms, mapsLeft, patchSource, samplerUnits, type Surface } from '../src/lighting/shader';
import { concealFactor, exposureFor, lodForHeight, surfaceOf } from '../src/lighting/system';

/**
 * Build 1, the client half of the light model. Everything here runs without a GPU: the texture packing against a
 * fake renderer that copies bytes the way WebGL does, the choice of shadow casters, the preset table and its sampler
 * budget, the shader patch as text, the bake scheduler against a fake clock. What needs a real GL context (the
 * programs link, the picture) is measured by the capture scripts, not asserted here.
 */
const NONE = new Set<number>(); const Q = CONFIG.light.field.maxLum / 255;
const mkMap = (buildings: MapBuilding[], roads: MapRoad[] = []): MapData => ({
  meta: { name: 'test', radius: 400, source: '', license: '', seed: 1, tallest: { i: 0, h: 10, n: 't' }, center: { lon: 0, lat: 0, label: '' } },
  buildings, roads, areas: [], waterways: [], cars: [], trees: [], spawns: [],
});
const rect = (x0: number, z0: number, x1: number, z1: number, h: number, c = 'house', d?: number[]): MapBuilding => ({ h, c, p: [x0, z0, x1, z0, x1, z1, x0, z1], ...(d ? { d } : {}) });
/** One road, a solid house south of it and an enterable shop north of it (the town of shared/test/lightingField.test.ts). */
const town = () => {
  const w = new World(mkMap([rect(-10.5, 12.3, 10.5, 22.3, 9), rect(30.5, -28.5, 50.5, -8.5, 6, 'retail', [2, 0])], [{ c: 'primary', w: 10, p: [-150, 0, 150, 0] }]));
  const room = w.getInterior(w.buildings[1]); room.boxes.length = 0; room.partitions.length = 0;
  return w;
};
const lamp = (id: number, x: number, y: number, z: number, range: number, o: Partial<StaticLight> = {}): StaticLight => ({ id, kind: 'street', x, y, z, range, cr: 1, cg: 1, cb: 1, bid: -1, inside: false, ...o });

/** A renderer that does what WebGL's texSubImage does, on the CPU, and counts the calls. */
function fakeRenderer() {
  const r = {
    copies: 0,
    copyTextureToTexture(src: THREE.DataTexture, dst: THREE.DataTexture | THREE.DataArrayTexture, region: THREE.Box2 | null, pos: THREE.Vector3 | null) {
      r.copies++; const S = src.image.data as Uint8Array, D = dst.image.data as Uint8Array, sw = src.image.width, dw = dst.image.width, dh = dst.image.height;
      const x0 = region ? region.min.x : 0, y0 = region ? region.min.y : 0, w = region ? region.max.x - region.min.x : sw, h = region ? region.max.y - region.min.y : src.image.height;
      const dx = pos?.x ?? 0, dy = pos?.y ?? 0, base = (pos?.z ?? 0) * dw * dh * 4;
      if (dx < 0 || dy < 0 || dx + w > dw || dy + h > dh) throw new Error(`copy outside the texture: ${dx},${dy} ${w}x${h}`);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const s = ((y0 + j) * sw + x0 + i) * 4, d = base + ((dy + j) * dw + dx + i) * 4; D[d] = S[s]; D[d + 1] = S[s + 1]; D[d + 2] = S[s + 2]; D[d + 3] = S[s + 3]; }
    },
  };
  return r;
}
/** A GPU's bilinear fetch: texel centres at +0.5, `u`, `v` in texels, REPEAT or clamp. Returns r, g, b, a in 0..255. */
function bilinear(data: Uint8Array, w: number, h: number, layer: number, u: number, v: number, repeat: boolean, out: number[]): number[] {
  const x = u - 0.5, y = v - 0.5, i0 = Math.floor(x), j0 = Math.floor(y), fx = x - i0, fy = y - j0;
  const wrap = (i: number, n: number) => (repeat ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i)));
  const at = (i: number, j: number, c: number) => data[layer * w * h * 4 + (wrap(j, h) * w + wrap(i, w)) * 4 + c];
  for (let c = 0; c < 4; c++) out[c] = (at(i0, j0, c) * (1 - fx) + at(i0 + 1, j0, c) * fx) * (1 - fy) + (at(i0, j0 + 1, c) * (1 - fx) + at(i0 + 1, j0 + 1, c) * fx) * fy;
  return out;
}
/** shader.ts drField() in JavaScript: the far map, then the 2 m window, then the 1 m window (and its indoor layer). Red channel, in bytes. */
function drField(tex: FieldTextures, x: number, z: number, inside: boolean): number {
  const U = tex.uniforms, far = U.drFar.value.image, near = U.drNear.value.image, t = [0, 0, 0, 0], clamp01 = (v: number) => Math.min(1, Math.max(0, v));
  const fm = U.drFarMap.value; const fu = ((x - fm.x) * fm.z + fm.w) * far.width, fv = ((z - fm.y) * fm.z + fm.w) * far.height;
  let c = bilinear(far.data as Uint8Array, far.width, far.height, 0, fu, fv, false, t)[0];
  const blend = (layer: number, u: number, v: number, w: number) => { bilinear(near.data as Uint8Array, NEAR, NEAR, layer, u, v, true, t); c = c + (t[0] + (1 - t[3] / 255) * c - c) * w; };
  let W = U.drWin1.value, w = clamp01((W.z - Math.max(Math.abs(x - W.x), Math.abs(z - W.y))) * W.w); if (w > 0) blend(2, x * 0.5 + 0.5, z * 0.5 + 0.5, w);
  W = U.drWin0.value; w = clamp01((W.z - Math.max(Math.abs(x - W.x), Math.abs(z - W.y))) * W.w); if (w > 0) { blend(0, x + 0.5, z + 0.5, w); if (inside) blend(1, x + 0.5, z + 0.5, w); }
  return c;
}

describe('field textures: packing', () => {
  it('a tile owns n x n texels: corners 0 .. n - 1, the last row and column belong to the next tile', () => {
    const n = 4, src = new Uint8Array(5 * 5 * 3); for (let k = 0; k < 25; k++) { src[k * 3] = k; src[k * 3 + 1] = 100 + k; src[k * 3 + 2] = 200 + k; }
    const out = new Uint8Array(n * n * 4).fill(7); packTile(src, n, out);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const o = (j * n + i) * 4, k = j * 5 + i; expect([out[o], out[o + 1], out[o + 2], out[o + 3]]).toEqual([k, 100 + k, 200 + k, 255]); }
    packTile(null, n, out); for (let o = 0; o < out.length; o += 4) expect([out[o], out[o + 1], out[o + 2], out[o + 3]]).toEqual([0, 0, 0, 255]);   // "no indoor layer" is baked black, not "not baked"
  });
  it('toroidal addressing: a tile keeps its texels while the window moves, and never straddles the texture edge', () => {
    expect(NEAR % 40).toBe(0); expect(NEAR % 20).toBe(0); expect(TILES0).toBe(12); expect(TILES1).toBe(24); expect(NEAR_LAYERS).toBe(3);
    for (const [n, side] of [[40, TILES0], [20, TILES1]] as const) {
      const seen = new Set<number>();
      for (let ix = -30; ix < -30 + side; ix++) for (let iz = 17; iz < 17 + side; iz++) { seen.add(slotOf(ix, iz, side)); const tx = texelOf(ix, n, NEAR); expect(tx % n).toBe(0); expect(tx).toBeGreaterThanOrEqual(0); expect(tx + n).toBeLessThanOrEqual(NEAR); }
      expect(seen.size).toBe(side * side);   // every tile of a window has its own slot
      expect(texelOf(-1, n, NEAR)).toBe(NEAR - n); expect(texelOf(side, n, NEAR)).toBe(0); expect(slotOf(-1, -1, side)).toBe(side * side - 1);
    }
    expect(windowStart(0, 12)).toBe(-6); expect(windowStart(19.9, 12)).toBe(-6); expect(windowStart(20.1, 12)).toBe(-5); expect(windowStart(-401, 24)).toBe(-22);
  });
  it('the indoor layer is dilated one cell into the wall, never into the room', () => {
    const n = 4, w = 5, src = new Uint8Array(w * w * 3); const set = (i: number, j: number, v: number) => { src[(j * w + i) * 3] = v; src[(j * w + i) * 3 + 1] = v; src[(j * w + i) * 3 + 2] = v; };
    set(1, 1, 100); set(2, 1, 60);
    const out = new Uint8Array(n * n * 4); const asked: string[] = [];
    packInner(src, n, 0, 0, (x, z) => { asked.push(`${x},${z}`); return x === 30 && z === 10; }, out);   // the corner at cell (3, 1) stands in the room: it stays dark
    const px = (i: number, j: number) => out[(j * n + i) * 4];
    expect(px(1, 1)).toBe(100); expect(px(2, 1)).toBe(60); expect(px(0, 0)).toBe(100); expect(px(1, 0)).toBe(80); expect(px(3, 1)).toBe(0); expect(px(3, 3)).toBe(0);
    expect(asked).not.toContain('10,10');   // lit corners are never asked about
    for (let o = 3; o < out.length; o += 4) expect(out[o]).toBe(255);
  });
});

describe('field textures: the bytes the server samples reach the shader unchanged', () => {
  const world = town(); const street = lamp(0, 0, 7.5, 6.2, 20), shop = lamp(1, 40, 2.6, -18, 12, { inside: true, bid: 1, kind: 'room' as StaticLight['kind'] });
  const field = new LightField(world, [street, shop]); const r = fakeRenderer();
  const tex = new FieldTextures(r as unknown as THREE.WebGLRenderer, field, world, NONE);
  (field as unknown as { tile: () => never }).tile = () => { throw new Error('LightField.tile must never be called while drawing: it can stall for a tenth of a second'); };
  const rgb: RGB = { r: 0, g: 0, b: 0 };

  it('shows nothing before anything is baked, and never a tile that is still baking', () => {
    tex.update(3, 3, 0, 8); expect(r.copies).toBe(0); expect(tex.shown(0)).toBe(0); expect(tex.pending).toBe(0);
    expect(drField(tex, 0.5, 6.5, false)).toBe(0);
    field.bake(3, 3, 30, 0, NONE, 60);   // a few rays: the tile under the lamp is begun, not finished
    const begun = field.peek(0, 0, 0)!; expect(begun.left).toBeGreaterThan(0);
    tex.update(3, 3, 0, 8); expect(tex.shown(0)).toBe(0); expect(drField(tex, 0.5, 6.5, false)).toBe(0);
  });
  it('after the bake the shader reads what LightField.sample returns (open ground, all three levels)', () => {
    while (field.bake(3, 3, 400, 2, NONE, 1e6) > 0) { /* everything */ } while (field.bake(3, 3, 120, 1, NONE, 1e6) > 0) { /* */ } while (field.bake(3, 3, 60, 0, NONE, 1e6) > 0) { /* */ }
    for (let i = 0; i < 40 && (i < 3 || tex.pending > 0 || tex.uploaded > 0); i++) tex.update(3, 3, 0, 4);
    expect(tex.pending).toBe(0); expect(tex.shown(0)).toBeGreaterThan(8); expect(tex.shown(1)).toBeGreaterThan(8); expect(tex.shown(2)).toBeGreaterThan(8);
    expect(tex.uploaded).toBe(0);   // nothing changed: nothing is uploaded again
    let checked = 0;
    for (let x = -17.5; x <= 17.5; x += 2.5) for (const z of [0.5, 3.25, 6.5]) {   // the open street under the lamp
      const want = field.sample(x, z, NONE, rgb, 0).r, got = drField(tex, x, z, false) * Q;
      expect(Math.abs(got - want)).toBeLessThan(0.012); checked++;
    }
    expect(checked).toBeGreaterThan(40); expect(drField(tex, 0.5, 6.5, false) * Q).toBeGreaterThan(0.6);
    expect(drField(tex, 0.5, 6.5, false) * Q).toBeCloseTo(street.cr * lightFalloff(0.5 ** 2 + (CONFIG.light.field.sampleY - 7.5) ** 2 + 0.3 ** 2, 20), 1);
    // the room: its lamp lights the floor (inner layer) as LightField.sample says, and does not come through the wall onto the pavement outside
    expect(drField(tex, 40, -18, true) * Q).toBeGreaterThan(0.4); expect(Math.abs(drField(tex, 40.5, -17.5, true) * Q - field.sample(40.5, -17.5, NONE, rgb, 0).r)).toBeLessThan(0.02);
    expect(field.sample(56.5, -18.5, NONE, rgb, 0).r).toBeLessThan(0.02); expect(drField(tex, 56.5, -18.5, false) * Q).toBeLessThan(0.02);
  });
  it('2 m and 4 m cells take over where the 1 m window ends, without a step; a level no longer kept is not drawn from', () => {
    const fine = drField(tex, 0.5, 6.5, false);
    const u = tex.uniforms; expect(u.drWin0.value.z).toBe(NEAR / 2 - 1); expect(u.drWin1.value.z).toBe(NEAR - 2);
    tex.update(3, 3, 1, 4);   // a 15 m character: the 1 m level is no longer kept up to date, so the shader stops reading it (it could hold light the model has since lost)
    expect(u.drWin0.value.z).toBeLessThan(0); expect(u.drWin1.value.z).toBe(NEAR - 2);
    expect(Math.abs(drField(tex, 0.5, 6.5, false) * Q - field.sample(0.5, 6.5, NONE, rgb, 1).r)).toBeLessThan(0.06);   // drawn from the 2 m level
    tex.update(3, 3, 0, 4); expect(u.drWin0.value.z).toBe(NEAR / 2 - 1); expect(Math.abs(drField(tex, 0.5, 6.5, false) - fine)).toBeLessThan(1e-9);
    expect(u.drFarMap.value.x).toBeLessThanOrEqual(-400); expect(u.drFar.value.image.width % 10).toBe(0);
  });
  it('moving the window rewrites only what entered it; a destroyed building is baked and uploaded again', () => {
    const before = r.copies; tex.update(3, 3, 0, 4); expect(r.copies).toBe(before);                 // standing still: no upload at all
    tex.update(43, 3, 0, 64); expect(r.copies - before).toBeLessThanOrEqual(3 * 12 + 2 * 24 + 1);   // one tile further: at most one column of each level cleared or written, not the window
    expect(Math.abs(drField(tex, 0.5, 6.5, false) * Q - field.sample(0.5, 6.5, NONE, rgb, 0).r)).toBeLessThan(0.012);   // the lamp's tile kept its texels
    tex.update(403, 3, 0, 64); expect(tex.cleared).toBeGreaterThan(0); expect(tex.shown(0)).toBe(0);   // far away: the 1 m tiles left the window and their texels are blank again
    expect(Math.abs(drField(tex, 0.5, 6.5, false) * Q - field.sample(0.5, 6.5, NONE, rgb, 1).r)).toBeLessThan(0.06);    // the lamp is now drawn from the 2 m level
    for (let i = 0; i < 20; i++) tex.update(3, 3, 0, 64); expect(tex.pending).toBe(0);
    expect(Math.abs(drField(tex, 0.5, 6.5, false) * Q - field.sample(0.5, 6.5, NONE, rgb, 0).r)).toBeLessThan(0.012);   // and back
    const destroyed = new Set<number>([0]); const dark = field.sample(0.5, 14, NONE, rgb, 0).r; expect(dark).toBeLessThan(0.02);   // inside the solid house: no light
    field.invalidate(0); while (field.bake(3, 3, 60, 0, destroyed, 1e6) > 0) { /* */ }
    const tex2 = new FieldTextures(r as unknown as THREE.WebGLRenderer, field, world, destroyed); for (let i = 0; i < 40; i++) tex2.update(3, 3, 0, 8);
    expect(drField(tex2, 0.5, 14, false) * Q).toBeGreaterThan(0.3);   // the house is gone: the lamp reaches where it stood
    tex.dispose(); tex2.dispose();
  });
  it('a destroyed building: every tile on screen that the model dropped is cleared at once, on every level and the far map, and comes back from the new bake', () => {
    const w = town(); const lamps = [lamp(0, 0, 7.5, 6.2, 20), lamp(1, 0, 2.6, 11.5, 8, { kind: 'door' as StaticLight['kind'], bid: 0 })];
    const f = new LightField(w, lamps); const rr = fakeRenderer(); const D = new Set<number>(); const t = new FieldTextures(rr as unknown as THREE.WebGLRenderer, f, w, D);
    const all = () => { while (f.bake(3, 3, 600, 2, D, 1e6) > 0) { /* */ } while (f.bake(3, 3, 120, 1, D, 1e6) > 0) { /* */ } while (f.bake(3, 3, 60, 0, D, 1e6) > 0) { /* */ } for (let i = 0; i < 200; i++) t.update(3, 3, 0, 64); };
    all(); const lit = drField(t, 0.5, 11.0, false) * Q; expect(lit).toBeGreaterThan(0.3);   // the door lamp lights the pavement at the house's front
    const before = [t.shown(0), t.shown(1), t.shown(2)];
    D.add(0); f.invalidate(0); const n = t.invalidate(0);
    expect(n).toBeGreaterThan(0); expect(t.shown(0)).toBeLessThan(before[0]); expect(t.shown(1)).toBeLessThan(before[1]); expect(t.shown(2)).toBeLessThan(before[2]);
    // no texel of a dropped tile is left "baked": the shader falls back to nothing (the ambient) there, never to the old light
    const near = t.uniforms.drNear.value.image.data as Uint8Array, far = t.uniforms.drFar.value.image.data as Uint8Array;
    for (const [ix, iz] of [[0, 0], [-1, 0], [0, -1]] as const) {
      for (const [n, layer] of [[40, 0], [40, 1], [20, 2]] as const) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = texelOf(ix, n, NEAR) + i, y = texelOf(iz, n, NEAR) + j; expect(near[layer * NEAR * NEAR * 4 + (y * NEAR + x) * 4 + 3]).toBe(0);
      }
    }
    const fw = t.uniforms.drFar.value.image.width, fm = t.uniforms.drFarMap.value; const fx = Math.floor((0.5 - fm.x) / 4), fz = Math.floor((11 - fm.y) / 4);
    expect(far[(fz * fw + fx) * 4 + 3]).toBe(0);
    expect(drField(t, 0.5, 11.0, false)).toBe(0);
    // the new bake fills it in again: the door lamp is gone with its building, the street lamp now reaches where the house stood
    all(); expect(drField(t, 0.5, 11.0, false) * Q).toBeLessThan(lit); expect(drField(t, 0.5, 14, false) * Q).toBeGreaterThan(0.2);
    t.dispose();
  });
  it('a restored WebGL context: everything is uploaded again (the near array has no CPU copy of its tiles)', () => {
    const w = town(); const f = new LightField(w, [lamp(0, 0, 7.5, 6.2, 20)]); const rr = fakeRenderer(); const t = new FieldTextures(rr as unknown as THREE.WebGLRenderer, f, w, NONE);
    while (f.bake(3, 3, 600, 2, NONE, 1e6) > 0) { /* */ } while (f.bake(3, 3, 120, 1, NONE, 1e6) > 0) { /* */ } while (f.bake(3, 3, 60, 0, NONE, 1e6) > 0) { /* */ }
    for (let i = 0; i < 200; i++) t.update(3, 3, 0, 64); const v = drField(t, 0.5, 6.5, false); expect(v).toBeGreaterThan(50);
    (t.uniforms.drNear.value.image.data as Uint8Array).fill(0); (t.uniforms.drFar.value.image.data as Uint8Array).fill(0);   // what the GPU holds after a context loss
    t.restore(); expect(t.shown(0)).toBe(0);
    for (let i = 0; i < 200; i++) t.update(3, 3, 0, 64); expect(drField(t, 0.5, 6.5, false)).toBeCloseTo(v, 6);
    t.dispose();
  });
});

describe('which lights get a shadow map', () => {
  const cone = (o: Partial<Parameters<typeof coneScore>[0]>) => ({ kind: 'flash' as const, owner: 2, x: 0, y: 1.5, z: 0, dx: 0, dy: 0, dz: -1, cos: 0.9, range: 30, power: 1.4, exposes: true, ...o });
  it('my own flashlight first, then the headlights of the vehicle I sit in, then by how much light can reach the camera', () => {
    const mine = coneScore(cone({ owner: 7 }), 7, -1, 0, 2, 5), myCar = coneScore(cone({ kind: 'head', owner: 3, range: 45 }), 7, 3, 0, 2, 5);
    const near = coneScore(cone({ x: 10 }), 7, -1, 0, 2, 5), far = coneScore(cone({ x: 200 }), 7, -1, 0, 2, 5), strong = coneScore(cone({ x: 10, power: 2.8 }), 7, -1, 0, 2, 5);
    expect(mine).toBeGreaterThan(myCar); expect(myCar).toBeGreaterThan(strong); expect(strong).toBeGreaterThan(near); expect(near).toBeGreaterThan(far); expect(far).toBeGreaterThan(0);
    expect(coneScore(cone({ kind: 'bulb', cos: -1 }), 7, -1, 0, 2, 5)).toBe(-1);                    // not a cone: never a shadow map
    expect(coneScore(cone({ x: 30 / LOOK.coneShadowMin + 50 }), 7, -1, 0, 2, 5)).toBe(0);           // a 30 m cone seen from a giant's eye height: the plain list
    expect(coneScore(cone({ owner: 7, x: 5000 }), 7, -1, 0, 2, 5)).toBe(1e9);                        // mine keeps its map wherever the camera is
  });
  it('topK: best first, stable for ties, skips what is taken, takes nothing that scores 0 or less', () => {
    const s = new Float32Array([0.5, 3, 0, 3, -1, 9, 0.1]), out = new Int32Array(8);
    expect(topK(s, 7, 3, out)).toBe(3); expect([...out.slice(0, 3)]).toEqual([5, 1, 3]);
    expect(topK(s, 7, 8, out)).toBe(5); expect([...out.slice(0, 5)]).toEqual([5, 1, 3, 0, 6]);
    const skip = new Uint8Array(7); skip[5] = 1; skip[1] = 1; expect(topK(s, 7, 2, out, skip)).toBe(2); expect([...out.slice(0, 2)]).toEqual([3, 0]);
    expect(topK(s, 0, 4, out)).toBe(0); expect(topK(new Float32Array(4), 4, 4, out)).toBe(0);
  });
  it('lights without a shadow map: strong, wide and near first', () => {
    const b = (x: number, power: number, range: number) => listScore({ kind: 'bulb', owner: 1, x, y: 1, z: 0, dx: 0, dy: 0, dz: -1, cos: -1, range, power, exposes: false }, 0, 1, 0);
    expect(b(1, 0.55, 2.7)).toBeGreaterThan(b(20, 0.55, 2.7)); expect(b(5, 1.5, 14)).toBeGreaterThan(b(5, 0.55, 2.7)); expect(b(5, 1, 14)).toBeGreaterThan(b(5, 1, 3));
    expect(coneCore(Math.cos(0.3))).toBeGreaterThan(Math.cos(0.3)); expect(coneCore(Math.cos(0.3))).toBeLessThan(1); expect(coneCore(1)).toBe(1);
  });

  /** A GameCtx with three players on foot, all with a pistol and their flashlight on: me (id 7) at the origin, one 12 m away, one 300 m away. */
  function ctx(time: { ms: number }) {
    const alive = F.alive | F.flash, pos: Record<number, [number, number]> = { 7: [0, 0], 8: [12, 0], 9: [300, 0] };
    const snap = { time: 0, p: [7, 8, 9].map((i) => ({ i, h: 1.8, f: alive, vh: -1, w: 0 })), v: [] } as unknown as Snapshot;
    const g = { you: 7, latest: () => snap, renderTime: () => time.ms, playerPose: (id: number, out: { x: number; y: number; z: number; yaw: number; pitch: number }) => { const p = pos[id]; if (!p) return false; out.x = p[0]; out.z = p[1]; out.y = 0; out.yaw = 0; out.pitch = 0; return true; }, vehiclePose: () => false } as unknown as GameCtx;
    return g;
  }
  const preset = (o: Partial<LightingPreset>): LightingPreset => ({ ...LIGHTING.high, ...o });

  it('the pool goes to my own flashlight; the rest goes in the list; what does not fit is counted, not hidden', () => {
    const scene = new THREE.Scene(), u = makeUniforms(16, 8, 8), time = { ms: 1000 }, g = ctx(time);
    const dyn = new DynamicLights(scene, u, preset({ spotShadows: 1, dynLights: 3 }), []);
    expect(scene.children.filter((o) => (o as THREE.SpotLight).isSpotLight).length).toBe(1);
    dyn.update(g, new THREE.Vector3(0, 3, 4));
    expect(dyn.n).toBe(6);                                         // the model: three cones and three under-barrel bulbs
    expect(dyn.shadowed).toBe(1); expect(dyn.listed).toBe(3); expect(dyn.dropped).toBe(2); expect(dyn.shadowed + dyn.listed + dyn.dropped).toBe(dyn.n);
    const spot = dyn.spots[0]; expect(spot.intensity).toBeCloseTo(Math.PI * LOOK.scale * CONFIG.light.flash.power, 5); expect(Math.hypot(spot.position.x, spot.position.z)).toBeLessThan(0.5);
    expect(spot.shadow.needsUpdate).toBe(true); expect(spot.shadow.autoUpdate).toBe(false);
    expect(u.drDynCount.value).toBe(3); const P = u.drDynPos.value;
    for (let i = 0; i < 3; i++) expect(Math.hypot(P[i * 4], P[i * 4 + 2])).toBeLessThan(20);   // the two players near the camera, not the one 300 m away
    expect(dyn.bulbOf(7)).toBe(true); expect(dyn.bulbOf(99)).toBe(false);
    // a wider pool: the nearest other cone gets the second map, the far one stays in the list
    const wide = new DynamicLights(scene, u, preset({ spotShadows: 2, dynLights: 16 }), []); wide.update(g, new THREE.Vector3(0, 3, 4));
    expect(wide.shadowed).toBe(2); expect(wide.spots[1].position.x).toBeGreaterThan(10); expect(wide.spots[1].position.x).toBeLessThan(14); expect(wide.dropped).toBe(0); expect(wide.listed).toBe(4);
    dyn.dispose(); wide.dispose(); expect(scene.children.length).toBe(0);
  });
  it('a muzzle flash is a light for CONFIG.light.muzzle.ticks ticks after the shot, then gone; no flashlight means no cone', () => {
    const scene = new THREE.Scene(), u = makeUniforms(16, 8, 8), time = { ms: 1000 }, g = ctx(time); const tickMs = 1000 / CONFIG.tickRate;
    const dyn = new DynamicLights(scene, u, preset({ spotShadows: 0, dynLights: 16 }), []); const cam = new THREE.Vector3(0, 3, 4);
    dyn.update(g, cam); const base = dyn.n; expect(dyn.shadowed).toBe(0); expect(dyn.listed).toBe(base);   // no pool: the cones are drawn from the list, still there
    dyn.shot(8); dyn.update(g, cam); expect(dyn.n).toBe(base + 1); expect(dyn.list.slice(0, dyn.n).filter((l) => l.kind === 'muzzle').map((l) => l.owner)).toEqual([8]);
    time.ms += tickMs * (CONFIG.light.muzzle.ticks - 1); dyn.update(g, cam); expect(dyn.n).toBe(base + 1);
    time.ms += tickMs * 1.01; dyn.update(g, cam); expect(dyn.n).toBe(base);
    for (const p of g.latest()!.p) (p as { f: number }).f = F.alive; dyn.update(g, cam);
    expect(dyn.list.slice(0, dyn.n).every((l) => l.kind === 'bulb')).toBe(true); expect(dyn.n).toBe(3);   // the always-on bulbs remain
    dyn.dispose();
  });
  it('the lamps nearest the player: an indoor lamp only in its own room, a destroyed building\'s lamp never', () => {
    const scene = new THREE.Scene(), u = makeUniforms(16, 8, 8);
    const lights = [lamp(0, 5, 7.5, 0, 20), lamp(1, 30, 7.5, 0, 20), lamp(2, 6, 2.6, 3, 9, { inside: true, bid: 4 }), lamp(3, 4, 2.6, 0, 9, { bid: 5 }), lamp(4, 900, 7.5, 0, 20)];
    const dyn = new DynamicLights(scene, u, preset({ lamps: 2 }), lights);
    dyn.lamps(4, 1, 0, -1, NONE); expect(dyn.lampCount).toBe(2); const P = u.drLampPos.value; expect([P[0], P[4]].sort()).toEqual([4, 5]);   // the two outdoor lamps at hand; not the room's
    dyn.lamps(4, 1, 0, 4, NONE); expect(u.drLampPos.value[0]).toBe(6); expect(u.drLampPos.value[1]).toBeCloseTo(2.6, 5); expect(u.drLampPos.value[2]).toBe(3); expect(u.drLampCol.value[3]).toBe(1);        // in the room: its own lamp first, marked indoor
    dyn.lamps(4, 1, 0, -1, new Set([5])); expect([u.drLampPos.value[0], u.drLampPos.value[4]].sort((a, b) => a - b)).toEqual([5, 30]);         // building 5 is rubble: its door lamp is out
    expect(dyn.lightsInTile(0, 0).length).toBe(4); expect(dyn.lightsInTile(22, 0).length).toBe(1); expect(dyn.lightsInTile(3, 3).length).toBe(0);
    const none = new DynamicLights(scene, u, preset({ lamps: 0 }), lights); none.lamps(4, 1, 0, -1, NONE); expect(u.drLampCount.value).toBe(0);
    dyn.dispose(); none.dispose();
  });
});

describe('lights without a shadow map do not shine through walls (the model tests World.lineOfSight)', () => {
  /** shader.ts drWall() in JavaScript, for an outdoor fragment. */
  const wall = (d: Float32Array, az: number, span: number, ceil: number, lx: number, lz: number, x: number, z: number, inside = 0): number => {
    if ((ceil > 0 ? 1 : 0) !== inside || ceil === 0) return 0;
    const hd = Math.hypot(x - lx, z - lz); if (hd < 0.05) return 1; const per = MASK / span;
    let a = Math.atan2(z - lz, x - lx) - az; a -= 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
    let u = (a + 6 / per) * per - 0.5, i0, i1;
    if (span >= 2 * Math.PI - 1e-6) { u = ((u % 12) + 12) % 12; i0 = Math.floor(u); i1 = (i0 + 1) % 12; } else { u = Math.min(11, Math.max(0, u)); i0 = Math.floor(u); i1 = Math.min(i0 + 1, 11); }
    const lim = d[i0] + (d[i1] - d[i0]) * (u - i0); const t = Math.min(1, Math.max(0, (hd - lim - 0.08) / 0.37)); return 1 - t * t * (3 - 2 * t);
  };
  it('the geometry of review-truth/flash.mjs: a flashlight and a muzzle flash next to a solid house light the street, not the ground behind it', () => {
    const w = town(); const D = new Set<number>(), d = new Float32Array(MASK);   // the solid house spans x -10.5..10.5, z 12.3..22.3
    // a flashlight at the house's south wall pointing north into it (z+), as B did into building 2377
    const span = coneSpan(Math.cos(0.35), 0, -0.1, 1); expect(span).toBeLessThan(1.2);
    const ceil = wallMask(w, D, 0, 1.4, 10.5, 28, Math.PI / 2, span, d); expect(ceil).toBe(-1);
    for (let k = 0; k < MASK; k++) expect(d[k]).toBeLessThan(3);   // every ray stops at the wall 1.8 m away
    let behind = 0, front = 0;
    for (let x = -6; x <= 6; x += 1.5) for (let z = 23; z <= 34; z += 1.5) behind += wall(d, Math.PI / 2, span, ceil, 0, 10.5, x, z);
    expect(behind).toBe(0);
    front = wall(d, Math.PI / 2, span, ceil, 0, 10.5, 0, 11.8); expect(front).toBe(1);   // the lit face of the wall itself
    // a muzzle flash (omni) in the street south of the house: the street is lit all round, the back yard is not
    const om = new Float32Array(MASK); const c2 = wallMask(w, D, 0, 1.5, 6, 14, 0, 2 * Math.PI, om);
    expect(wall(om, 0, 2 * Math.PI, c2, 0, 6, -8, 2)).toBe(1); expect(wall(om, 0, 2 * Math.PI, c2, 0, 6, 9, 0)).toBe(1); expect(wall(om, 0, 2 * Math.PI, c2, 0, 6, 0, 18)).toBe(0); expect(wall(om, 0, 2 * Math.PI, c2, 0, 6, 0, 24)).toBe(0);
    // the same flash once the house is destroyed: nothing stops it
    D.add(0); wallMask(w, D, 0, 1.5, 6, 14, 0, 2 * Math.PI, om); expect(wall(om, 0, 2 * Math.PI, c2, 0, 6, 0, 18)).toBe(1);
  });
  it('an indoor light stays indoors and under the ceiling; an outdoor light never lights an indoor surface; nothing comes out of a solid building', () => {
    const w = town(); const D = new Set<number>(), d = new Float32Array(MASK);
    const ceil = wallMask(w, D, 40, 1.4, -18, 12, 0, 2 * Math.PI, d); expect(ceil).toBe(CONFIG.interior.ceiling);   // in the shop (x 30.5..50.5, z -28.5..-8.5)
    let leak = 0; for (let k = 0; k < MASK; k++) {   // every ray ends at the shop's walls (or at the range), but for one out through a door opening
      const a = (k + 0.5) * 2 * Math.PI / MASK - Math.PI, dx = Math.cos(a), dz = Math.sin(a);
      const toWall = Math.min(dx > 0 ? (50.5 - 40) / dx : dx < 0 ? (30.5 - 40) / dx : 1e9, dz > 0 ? (-8.5 + 18) / dz : dz < 0 ? (-28.5 + 18) / dz : 1e9);
      if (d[k] > Math.min(12, toWall) + 0.05) leak++;
    }
    expect(leak).toBeLessThanOrEqual(1);
    expect(wall(d, 0, 2 * Math.PI, ceil, 40, -18, 42, -18, 1)).toBe(1); expect(wall(d, 0, 2 * Math.PI, ceil, 40, -18, 42, -18, 0)).toBe(0);
    const out = new Float32Array(MASK); const c2 = wallMask(w, D, 40, 1.4, -5, 12, 0, 2 * Math.PI, out); expect(wall(out, 0, 2 * Math.PI, c2, 40, -5, 40, -9, 1)).toBe(0);
    expect(wallMask(w, D, 0, 1.4, 17, 12, 0, 2 * Math.PI, out)).toBe(0);   // inside the solid house
  });
  it('cone spans: narrow for a level beam, all round for an omni light or one pointing at the ground', () => {
    expect(coneSpan(-1, 0, 0, 1)).toBeCloseTo(2 * Math.PI, 6); expect(coneSpan(Math.cos(0.3), 0, -0.99, 0.1)).toBeCloseTo(2 * Math.PI, 6);
    expect(coneSpan(Math.cos(0.3), 1, 0, 0)).toBeCloseTo(0.6 + 0.12, 2);
  });
});

describe('concealment: a character the model says I cannot make out is drawn dim', () => {
  const E = CONFIG.exposure;
  it('seen (lit enough for the distance, close, or a giant): fully drawn; not seen: a dim shape, rising smoothly at the threshold', () => {
    expect(concealFactor(0.035, 3, 1.7, 1.7)).toBe(1);                         // within nearHeights of my height: seen whatever the light
    expect(concealFactor(1, 38, 1.7, 1.7)).toBe(1); expect(concealFactor(0.035, 38, 1.7, 13)).toBe(1);   // lit, or a giant
    const k = concealFactor(0.215, 38, 2.4, 2.4); expect(k).toBeLessThan(LOOK.conceal.floor);    // review-look pools: bulb floor at 38 m, the model says hidden
    expect(concealFactor(0.035, 60, 1.7, 1.7)).toBeLessThan(0.01);
    let prev = 0; for (let il = 0; il <= 0.6; il += 0.005) { const v = concealFactor(il, 38, 1.7, 1.7); expect(v).toBeGreaterThanOrEqual(prev - 1e-9); prev = v; }   // monotonic
    expect(concealFactor(E.seeThreshold + (E.seeFar - E.seeThreshold) * 38 / E.farDist, 38, 1.7, 1.7)).toBe(1);   // at the threshold: seen
  });
});

describe('presets', () => {
  const Qs: Quality[] = ['low', 'medium', 'high'];
  it('there are exactly three, and each costs no less than the one before in everything that costs', () => {
    expect(Object.keys(LIGHTING).sort()).toEqual(['high', 'low', 'medium']);
    const cost: (keyof LightingPreset)[] = ['moonCascades', 'moonMap', 'spotShadows', 'spotMap', 'dynLights', 'lamps', 'occluders', 'bloom', 'msaa', 'bakeMs', 'uploads'];
    for (let i = 1; i < 3; i++) { const a = LIGHTING[Qs[i - 1]], b = LIGHTING[Qs[i]]; for (const k of cost) expect(Number(b[k]), `${k} ${Qs[i]}`).toBeGreaterThanOrEqual(Number(a[k])); expect(b.fieldLod).toBeLessThanOrEqual(a.fieldLod); }
    expect(LIGHTING.low.moonCascades).toBe(0); expect(LIGHTING.low.bloom).toBe(0); expect(LIGHTING.low.aa).toBe('none'); expect(LIGHTING.low.env).toBe(false);
    expect(LIGHTING.high.moonCascades).toBe(3);   // cascades on high
    for (const q of Qs) { const p = LIGHTING[q]; expect(p.spotShadows).toBeGreaterThanOrEqual(1); expect(p.bakeMs).toBeLessThanOrEqual(4); expect(p.occluders === 0 || p.lamps > 0).toBe(true); expect(p.aa === 'msaa' ? p.msaa >= 2 : p.msaa === 0).toBe(true); }
  });
  it('the shader arrays hold what the presets ask for, and no preset can need more than 16 texture units', () => {
    const u = makeUniforms(16, 8, 8);
    for (const q of Qs) {
      const p = LIGHTING[q]; expect(p.dynLights).toBeLessThanOrEqual(u.drDynPos.value.length / 4); expect(p.lamps).toBeLessThanOrEqual(u.drLampPos.value.length / 4); expect(p.occluders).toBeLessThanOrEqual(u.drOccA.value.length / 4);
      // the fattest materials in the game: the prop kit's (map, normal, ORM, emissive = 4 maps), a vehicle's paint (ORM + emissive), the clay body (roughness + normal)
      expect(samplerUnits(p, 4), q).toBeLessThanOrEqual(MAX_SAMPLERS); expect(mapsLeft(p), q).toBeGreaterThanOrEqual(4);
    }
    expect(FIELD_SAMPLERS).toBe(2); expect(samplerUnits(LIGHTING.high, 4)).toBe(2 + 3 + 4 + 1 + 4); expect(samplerUnits(LIGHTING.low, 0)).toBe(2 + 4);   // low: no moon shadow, but a shadow map for every flashlight (4 players)
  });
  it('counts the active samplers of a compiled program, arrays element by element', () => {
    const S2D = 0x8B5E, SHADOW = 0x8B62, ARRAY = 0x8DC1, FLOAT = 0x1406;
    expect(countSamplers([{ type: S2D }, { type: FLOAT }, { type: ARRAY, size: 1 }, { type: SHADOW, size: 3 }, { seq: [{ type: S2D }, { seq: [{ type: SHADOW, size: 4 }] }] }])).toBe(1 + 1 + 3 + 1 + 4);
    expect(countSamplers([])).toBe(0);
  });
  it('sizes: field detail, exposure and cascades at 15 cm, 2.4 m, 39 m and 392 m', () => {
    expect([0.1524, 2.4, 39, 392].map(lodForHeight)).toEqual([0, 0, 1, 2]);
    expect(exposureFor(0.3)).toBe(1); expect(exposureFor(LOOK.exposure.from)).toBe(1); expect(exposureFor(8)).toBeCloseTo(1 + LOOK.exposure.perOctave, 6);
    expect(exposureFor(1e6)).toBe(LOOK.exposure.max); let prev = 0; for (let y = 0.1; y < 3000; y *= 1.7) { const e = exposureFor(y); expect(e).toBeGreaterThanOrEqual(prev); prev = e; }
    const out: number[] = [];
    for (const h of [0.1524, 2.4, 39, 392]) {
      cascadeRadii(h, 3, 1e9, out); expect(out.length).toBe(3); expect(out[0]).toBeGreaterThanOrEqual(LOOK.cascade.min * 0.9); expect(out[1]).toBeGreaterThan(out[0] * 3); expect(out[2]).toBeGreaterThan(out[1] * 3);
      expect(out[0]).toBeGreaterThan(h * 5); expect(out[0]).toBeLessThan(Math.max(LOOK.cascade.min, h * LOOK.cascade.heights) * 1.2);   // the first cascade is a few body heights around the player at every size
    }
    expect(cascadeRadii(2.4, 3, 1e9, [])).toEqual(cascadeRadii(2.45, 3, 1e9, []));   // quantised: growing a little does not move every texel
    expect(cascadeRadii(392, 3, 2000, [])).toEqual([2000, 2000, 2000]); expect(cascadeRadii(1.8, 0, 100, [1, 2])).toEqual([]);
  });
  it('a giant\'s cascades are not all drawn: one no wider than the one before it is parked, and a coarse one is drawn every LOOK.cascade.coarseEvery frames', () => {
    const scene = new THREE.Scene(), moon = new MoonShadows(scene, new THREE.Vector3(-0.45, 0.62, -0.64).normalize(), 3, 2048), focus = new THREE.Vector3();
    const fakeMap = {} as THREE.WebGLRenderTarget; let drawn = 0;
    const frame = (h: number, maxR: number) => { moon.update(focus, 0, -1, h, maxR); drawn += moon.drawn; for (const l of moon.lights) if (l.shadow.needsUpdate) { l.shadow.map = fakeMap; l.shadow.needsUpdate = false; } };
    frame(1.8, 2000); expect(moon.drawn).toBe(3); expect(moon.parked).toBe(0);   // the first frame draws every cascade once
    drawn = 0; for (let i = 0; i < 60; i++) frame(1.8, 2000); expect(drawn).toBe(60 + 20 + 10);   // 1, 1/3, 1/6 of the frames
    expect(moon.lights[0].shadow.camera.right).toBeCloseTo(cascadeRadii(1.8, 3, 2000, [])[0], 6);
    drawn = 0; for (let i = 0; i < 60; i++) frame(392, 2000); expect(moon.parked).toBe(2); expect(drawn).toBe(60 / LOOK.cascade.coarseEvery);   // one cascade holds the whole city: drawn every few frames, the two others not at all
    for (const l of moon.lights) { l.shadow.map = null; } moon.dispose(); expect(scene.children.length).toBe(0);
  });
});

describe('the shader patch (text only)', () => {
  const opt = { dyn: 16, lamps: 8, occ: 8 };
  it('three r170 still has the lines the patch replaces', () => {
    expect(THREE.REVISION).toBe('170'); const c = lightChunks();
    expect(c.begin).toContain('drMoonCol'); expect(c.begin).toContain('drField( drP.xz'); expect(c.begin).not.toContain('getDirectionalLightInfo');   // the moon is ours, not a three light
    expect(c.pars).toContain('pow2( lightDistance / cutoffDistance )'); expect(c.maps).not.toContain('getIBLIrradiance');   // the sky adds no diffuse light beyond the model's ambient
  });
  it('patches three\'s own Lambert and Standard shaders for every surface and leaves no include behind', () => {
    const L = THREE.ShaderLib.lambert, S = THREE.ShaderLib.standard;
    for (const lib of [L, S]) for (const surface of ['city', 'building', 'interior', 'road', 'water', 'character', 'vehicle', 'prop'] as Surface[]) {
      const o = patchSource(lib.vertexShader, lib.fragmentShader, surface, opt);
      expect(o.vertex).toContain('vDrWorld'); expect(o.fragment).toContain('#define DR_DYN 16'); expect(o.fragment).toContain('#define DR_LAMPS 8');
      for (const gone of ['#include <lights_pars_begin>', '#include <lights_fragment_begin>', '#include <lights_fragment_maps>', '#include <fog_fragment>']) expect(o.fragment).not.toContain(gone);
      expect(o.fragment.includes('#define DR_BUILDING')).toBe(surface === 'building'); expect(o.fragment.includes('#define DR_ROAD')).toBe(surface === 'road');
      expect((o.fragment.match(/sampler2DArray drNear;/g) ?? []).length).toBe(1); expect((o.fragment.match(/sampler2D drFar;/g) ?? []).length).toBe(1);   // the field: two samplers, declared once
    }
    expect(patchSource(L.vertexShader, L.fragmentShader, 'prop', { dyn: 6, lamps: 0, occ: 8 }).fragment).toContain('#define DR_OCC 0');   // no lamps: no body shadows either
    expect(() => patchSource('void main() {}', L.fragmentShader, 'prop', opt)).toThrow('lacks'); expect(() => patchSource(L.vertexShader, 'void main() {}', 'prop', opt)).toThrow('lacks');
  });
  it('the heat view uses the bands of tools/lighting/render.ts', () => {
    const f = patchSource(THREE.ShaderLib.lambert.vertexShader, THREE.ShaderLib.lambert.fragmentShader, 'city', opt).fragment;
    expect(f).toContain('v < 0.05 ? vec3( 0.0 ) : v < 0.12 ?'); expect(f).toContain('v < 0.3 ?'); expect(f).toContain('v < 0.45 ?'); expect(f).toContain('drHeat( drIllum )');
  });
  it('only materials three lights per fragment are patched; the surface comes from what CityRenderer names', () => {
    expect(isLit(new THREE.MeshLambertMaterial())).toBe(true); expect(isLit(new THREE.MeshStandardMaterial())).toBe(true); expect(isLit(new THREE.MeshBasicMaterial())).toBe(false); expect(isLit(new THREE.ShaderMaterial())).toBe(false);
    const m = (name: string, surface?: string) => { const x = new THREE.MeshLambertMaterial(); x.name = name; if (surface) x.userData.surface = surface; return x; };
    expect(surfaceOf(m('city-building'), 'city')).toBe('building'); expect(surfaceOf(m('city-interior'), 'city')).toBe('interior'); expect(surfaceOf(m('', 'road'), 'city')).toBe('road');
    expect(surfaceOf(m('', 'water'), 'city')).toBe('water'); expect(surfaceOf(m('x'), 'city')).toBe('city'); expect(surfaceOf(m('city-building'), 'vehicle')).toBe('vehicle');
  });
  it('taking the patch off gives every material back exactly as it was', () => {
    const u = makeUniforms(16, 8, 8), mats = new LitMaterials(u, {}, opt);
    const own = () => 'mine'; const a = new THREE.MeshLambertMaterial(), b = new THREE.MeshStandardMaterial(), c = new THREE.MeshBasicMaterial();
    const before = a.onBeforeCompile, keyA = a.customProgramCacheKey(); b.customProgramCacheKey = own; b.roughness = 0.4;
    expect(mats.apply(a, 'city')).toBe(true); expect(mats.apply(b, 'character')).toBe(true); expect(mats.apply(c, 'prop')).toBe(false); expect(mats.apply(a, 'city')).toBe(true); expect(mats.size).toBe(2);
    expect(a.customProgramCacheKey()).not.toBe(keyA); expect(a.customProgramCacheKey()).toContain('dr:city:16:8:8'); expect(b.customProgramCacheKey()).toBe('mine|dr:character:16:8:8');
    expect(mats.own(b)!.drOwn.value).not.toBe(mats.own(a)!.drOwn.value);   // a character has its own "lit by its own bulb" uniform; the city shares one
    b.roughness = 0.85; mats.onRestore(b, () => { b.roughness = 0.4; });
    mats.setOptions({ dyn: 6, lamps: 0, occ: 0 }); expect(a.customProgramCacheKey()).toContain('dr:city:6:0:0');   // a quality change: another program
    const sh = { vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader, uniforms: {} as Record<string, unknown> };
    a.onBeforeCompile(sh as never, null as never); expect(sh.fragmentShader).toContain('#define DR_DYN 6'); expect(sh.uniforms.drSky).toBe(u.drSky); expect(sh.uniforms.drInside).toBeDefined();
    mats.dispose(); expect(mats.size).toBe(0); expect(a.onBeforeCompile).toBe(before); expect(a.customProgramCacheKey()).toBe(keyA); expect(b.customProgramCacheKey).toBe(own); expect(b.roughness).toBe(0.4);
    expect(Object.prototype.hasOwnProperty.call(a, 'customProgramCacheKey')).toBe(false);
  });
  it('a material patched again in a later match is compiled afresh, not given the last match\'s program and uniforms; programs it no longer uses are released', () => {
    const props = new Map<THREE.Material, Record<string, unknown>>(); const list: { usedTimes: number; destroyed: boolean; destroy(): void }[] = [];
    const prog = (used: number) => { const p = { usedTimes: used, destroyed: false, destroy() { p.destroyed = true; } }; list.push(p); return p; };
    const r = { properties: { get: (m: THREE.Material) => props.get(m) ?? (props.set(m, {}), props.get(m)!) }, info: { programs: list } } as unknown as THREE.WebGLRenderer;
    const shared = new THREE.MeshStandardMaterial();   // a weapon part: lives from match to match
    const m1 = new LitMaterials(makeUniforms(16, 8, 8), {}, opt, r); m1.apply(shared, 'character');
    const solo = prog(1), common = prog(2);   // one program only this material used, one another material uses too
    const cached: Record<string, unknown> = { programs: new Map([['k', solo], ['j', common]]), currentProgram: solo }; props.set(shared, cached);   // what three holds after drawing it in match 1
    m1.dispose(); expect(cached.programs).toBeUndefined(); expect(cached.currentProgram).toBeUndefined();
    expect(solo.destroyed).toBe(true); expect(list).not.toContain(solo); expect(common.destroyed).toBe(false); expect(common.usedTimes).toBe(1); expect(list).toContain(common);
    const again = prog(1); cached.programs = new Map([['k', again]]); cached.currentProgram = again;   // drawn unpatched between matches
    const m2 = new LitMaterials(makeUniforms(16, 8, 8), {}, opt, r); m2.apply(shared, 'character'); expect(cached.programs).toBeUndefined(); expect(again.destroyed).toBe(true);
    const q = prog(1); cached.programs = new Map([['q', q]]);   // a quality change releases the old variant's programs too
    m2.setOptions({ ...opt, dyn: opt.dyn + 1 }); expect(q.destroyed).toBe(true); expect(cached.programs).toBeUndefined();
    const fresh = new THREE.MeshStandardMaterial(); m2.apply(fresh, 'prop'); expect(props.has(fresh)).toBe(false);   // first patch: three's cache is left alone
  });
});

describe('the bake scheduler', () => {
  it('stages: something coarse everywhere first, then detail under the feet, then the whole city', () => {
    const [d0, d1] = CONFIG.light.field.lodDist; const s0 = bakeStages(0, 2000);
    expect(s0[0]).toEqual({ lod: 2, radius: 160, map: false }); expect(s0[1]).toEqual({ lod: 0, radius: 30, map: false }); expect(s0.at(-1)).toEqual({ lod: 2, radius: 2000 + CONFIG.light.field.tile, map: true });
    expect(s0.filter((s) => s.lod === 0).map((s) => s.radius)).toEqual([30, d0]); expect(bakeStages(1, 2000).some((s) => s.lod === 0)).toBe(false);
    expect(bakeStages(2, 2000)).toEqual([{ lod: 2, radius: d1, map: false }, { lod: 2, radius: 2040, map: true }]);   // a giant: 4 m cells only
    const low = bakeStages(0, 2000, LIGHTING.low.near0); expect(low.filter((s) => s.lod === 0).map((s) => s.radius)).toEqual([30, 40]);   // low keeps 1 m cells near: the light inside rooms exists only there
    for (const q of ['low', 'medium', 'high'] as const) expect(LIGHTING[q].fieldLod).toBe(0);
    expect(raysFor(2, 7)).toBe(285); expect(raysFor(0.001, 7)).toBe(24); expect(raysFor(1000, 0.01)).toBe(6000);
  });
  it('spends about its milliseconds per frame, stops when the surroundings are baked and starts again when a building falls', () => {
    const work = new Map<string, number>(); let version = 0, clock = 0, calls = 0; const US = 20;   // every ray costs 20 us on this fake machine, three times the first estimate
    const field = { get version() { return version; }, bake(x: number, z: number, radius: number, lod: number, _d: Set<number>, budget: number) {
      calls++; const key = `${lod}:${radius}:${Math.floor(x / 40)}:${Math.floor(z / 40)}`; const left = work.get(key) ?? (radius === 300 ? 200 : 3000) /* 300: a patch of the whole-map stage */; const used = Math.min(left, Math.max(1, Math.floor(budget))); work.set(key, left - used); clock += used * US / 1000; return used;
    } } as unknown as LightField;
    const b = new BakeScheduler(field, 400, () => clock); let worst = 0, frames = 0, total = 0;
    for (; frames < 2000; frames++) { b.step(3, 3, 0, NONE, 2); worst = Math.max(worst, b.msFrame); total += b.raysFrame; if (b.stage < 0) break; expect(b.raysFrame).toBeGreaterThan(0); }
    expect(b.stage).toBe(-1); expect(frames).toBeLessThan(400); expect(total).toBeGreaterThan(5 * 3000 - 1);
    expect(worst).toBeLessThan(2 * 1.6);   // never much over the budget, even while its estimate of a ray's cost is still wrong
    expect(b.usPerRay).toBeGreaterThan(US * 0.8); expect(b.usPerRay).toBeLessThan(US * 1.2);
    calls = 0; for (let i = 0; i < 50; i++) b.step(3, 3, 0, NONE, 2); expect(calls).toBe(0); expect(b.raysFrame).toBe(0); expect(b.msFrame).toBe(0);   // a baked neighbourhood costs nothing per frame
    b.step(45, 3, 0, NONE, 2); expect(b.raysFrame).toBeGreaterThan(0);   // walked into the next tile
    for (let i = 0; i < 2000 && b.stage >= 0; i++) b.step(45, 3, 0, NONE, 2);
    version++; work.clear(); b.step(45, 3, 0, NONE, 2); expect(b.raysFrame).toBeGreaterThan(0); expect(b.stage).toBe(0);   // a building fell: baked again, nearest first
  });
});
