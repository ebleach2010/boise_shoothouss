/**
 * Prop kit core. Every prop in client/src/props is built the same way:
 *  - a Builder bakes primitives (already transformed and vertex-coloured) into one merged mesh per material class,
 *    so a whole bar counter or gas station costs a handful of draw calls, not one per plank;
 *  - the handful of standard materials is shared by every prop (reference counted), which keeps the number of
 *    material switches down and gives the lighting pass ONE place to patch them (onPropMaterial);
 *  - every geometry, material and texture the kit creates goes through a ledger, so dispose() can be proven to
 *    release everything (liveResources() returns zeros once every prop is disposed).
 *  - small static things (ground items, bottles, shelf stock) go one step further: class names starting "u:" all land
 *    in ONE mesh drawn with the "unified" material, whose roughness, metalness and glow come from two tiny palette
 *    textures looked up per vertex. A whole item is one draw call, and can be instanced.
 * Printed or lit faces never share a plane with the surface behind them: either the backing face is left out
 * (Builder.shell) or the material carries a polygon offset (DECAL). The game camera's near plane is 6 mm for a six-inch
 * player with the far plane at 400 m+, which leaves about 6 mm of depth resolution at 25 m: a sticker 2 mm proud of a
 * box z-fights from across the street without one of the two.
 * Nothing here needs a DOM: canvas textures are simply absent in node, where the unit tests run.
 */
import * as THREE from 'three';

export type Anchors = Record<string, THREE.Object3D>;
/**
 * What every factory returns. `materials` may contain materials shared with other props (patch idempotently, or use
 * onPropMaterial). `tris` / `draws` are the totals for everything under `group` with all parts visible.
 * Anchors are empty Object3Ds parented under `group`; an anchor's local -Z is its facing direction (the game's
 * convention for characters and vehicles). Light anchors carry `userData.light`, a suggestion for the real light.
 */
export interface Prop<S = number> { group: THREE.Group; materials: THREE.Material[]; anchors: Anchors; tris: number; draws: number; update?: (s: S) => void; dispose(): void }
export interface LightHint { kind: 'point' | 'spot'; color: number; intensity: number; distance: number; angle?: number }

/** Emissive strengths in one place. Values above 1 are meant to clip into bloom after tone mapping. */
export const GLOW = { accent: 1.8, strong: 3, neon: 2.6, lamp: 5, screen: 1.25, strip: 2.2, beam: 0.5, panel: 0.9 };
/**
 * Polygon offset for a face that lies on a backing surface (labels, screens, lit sign faces). The offset is measured in
 * depth-buffer steps, so it wins at any distance and any near plane. Spread it into the material's parameters.
 */
export const DECAL = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 } as const;

// ---------------------------------------------------------------- resource ledger
const live = { geometries: 0, materials: 0, textures: 0 };
/** Number of kit-created GPU resources not yet disposed. All zeros = nothing leaked. */
export const liveResources = () => ({ ...live });
export function track<T extends THREE.EventDispatcher<{ dispose: object }>>(o: T, k: keyof typeof live): T {
  live[k]++; const f = () => { live[k]--; o.removeEventListener('dispose', f); }; o.addEventListener('dispose', f); return o;
}

type MatHook = (m: THREE.Material) => void;
let hook: MatHook | null = null; const liveMats = new Set<THREE.Material>();
/** Lighting hook: `fn` is called once for every material the prop kit has alive now and for every one it creates later. */
export function onPropMaterial(fn: MatHook | null) { hook = fn; if (fn) for (const m of liveMats) fn(m); }
/** Register a material with the ledger and the lighting hook. Everything the kit draws with goes through here. */
export function mat<T extends THREE.Material>(m: T): T { track(m, 'materials'); liveMats.add(m); m.addEventListener('dispose', () => liveMats.delete(m)); hook?.(m); return m; }

interface Shared<T> { v: T; n: number }
const sharedMats = new Map<string, Shared<THREE.Material>>(), sharedTex = new Map<string, Shared<THREE.Texture>>();
export function shareMat(key: string, make: () => THREE.Material): THREE.Material {
  let s = sharedMats.get(key); if (!s) { s = { v: mat(make()), n: 0 }; s.v.userData.propKey = key; s.v.name = key; sharedMats.set(key, s); } s.n++; return s.v;
}
/** Give a material back: shared ones are disposed when their last user lets go, private ones at once. */
export function releaseMat(m: THREE.Material) {
  const key = m.userData.propKey as string | undefined; const s = key === undefined ? undefined : sharedMats.get(key);
  if (!s || s.v !== m) { m.dispose(); return; } if (--s.n <= 0) { sharedMats.delete(key!); m.dispose(); }
}
/** Shared texture; `make` may return null (no canvas in node), which is passed through and never counted. */
export function shareTex(key: string, make: () => THREE.Texture | null): THREE.Texture | null {
  let s = sharedTex.get(key); if (!s) { const t = make(); if (!t) return null; s = { v: track(t, 'textures'), n: 0 }; t.userData.propKey = key; sharedTex.set(key, s); } s.n++; return s.v;
}
export function releaseTex(t: THREE.Texture | null) {
  if (!t) return; const key = t.userData.propKey as string | undefined; const s = key === undefined ? undefined : sharedTex.get(key);
  if (!s || s.v !== t) { t.dispose(); return; } if (--s.n <= 0) { sharedTex.delete(key!); t.dispose(); }
}

// ---------------------------------------------------------------- canvas helpers (browser only)
export const HAS_DOM = typeof document !== 'undefined';
export function canvas2d(w: number, h: number): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } | null {
  if (!HAS_DOM) return null; const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); return g ? { c, g } : null;
}
export function canvasTexture(c: HTMLCanvasElement, mips = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.generateMipmaps = mips; t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; return t;
}
/** The one font stack for anything the kit letters. System fonts only; nothing is downloaded. */
export const FONT = '"Arial Black", "Helvetica Neue", Arial, "Liberation Sans", "DejaVu Sans", sans-serif';

// ---------------------------------------------------------------- small numeric helpers
/** Clamp a caller-supplied number; NaN, infinities and non-numbers fall back to the default. */
export const num = (v: unknown, d: number, lo = -Infinity, hi = Infinity) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
export const hex6 = (c: number) => (c & 0xffffff).toString(16).padStart(6, '0');
/** Bucket key for a static emissive part. */
export const glow = (color: number, k = GLOW.accent) => `glow:${hex6(color)}:${k}`;
/** Bucket key for an additive, vertex-alpha part (light cones, beacons). */
export const add = (color: number, k = GLOW.beam) => `add:${hex6(color)}:${k}`;
/** Bucket key for an alpha-blended emissive part (glow spill on a wall, light pool on the ground). */
export const fade = (color: number, k = 1) => `fade:${hex6(color)}:${k}`;
export function rng(seed: number) { let a = (seed | 0) || 1; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------------------------------------------------------------- shared materials
const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
let atlasProvider: (() => THREE.Texture | null) | null = null;
/** atlas.ts registers itself here so kit.ts has no import cycle with it. */
export function setAtlasProvider(f: () => THREE.Texture | null) { atlasProvider = f; }
interface Spec { m: THREE.Material; uv: boolean; opaque: boolean; cast?: boolean; texs?: (THREE.Texture | null)[] }

// ---- the unified material's palette: a 16 x 16 grid of UV cells, of which the bottom four rows are swatches.
// Cell 0 matte, 1 gloss, 2 metal (white in the albedo atlas, black in the glow texture, their own roughness/metalness);
// cells 3.. are glow colours, handed out as they are first asked for. The rows above belong to the label atlas.
const UNI_N = 16, UNI_PX = 4, UNI_ROWS = 4;
/** Emissive strength of the unified material: a swatch stores colour x k / UNI_GLOW, so k up to this value is exact. */
export const UNI_GLOW = 3;
const uniSlots = new Map<string, number>(), uniList: [color: number, k: number][] = []; let uniE: THREE.DataTexture | null = null; const _uc = new THREE.Color();
function paint(d: Uint8Array, slot: number, r: number, g: number, b: number) {
  const x0 = (slot % UNI_N) * UNI_PX, y0 = Math.floor(slot / UNI_N) * UNI_PX, W = UNI_N * UNI_PX;
  for (let y = y0; y < y0 + UNI_PX; y++) for (let x = x0; x < x0 + UNI_PX; x++) { const i = (y * W + x) * 4; d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255; }
}
function paintGlow(d: Uint8Array, slot: number, color: number, k: number) { _uc.setHex(color).multiplyScalar(Math.min(1, Math.max(0, k) / UNI_GLOW)); _uc.r = Math.min(1, _uc.r); _uc.g = Math.min(1, _uc.g); _uc.b = Math.min(1, _uc.b); _uc.convertLinearToSRGB(); paint(d, slot, Math.round(_uc.r * 255), Math.round(_uc.g * 255), Math.round(_uc.b * 255)); }
/** Palette cell for a glow colour and strength. More colours than cells (61) is a bug in the caller: the last cell is reused. */
function uniSlot(color: number, k: number): number {
  const key = hex6(color) + ':' + k; let s = uniSlots.get(key); if (s !== undefined) return s;
  if (uniList.length >= UNI_N * UNI_ROWS - 3) return UNI_N * UNI_ROWS - 1;
  s = 3 + uniList.length; uniList.push([color, k]); uniSlots.set(key, s); if (uniE) { paintGlow(uniE.image.data as Uint8Array, s, color, k); uniE.needsUpdate = true; } return s;
}
const dataTex = (d: Uint8Array<ArrayBuffer>, srgb: boolean) => { const t = new THREE.DataTexture(d, UNI_N * UNI_PX, UNI_N * UNI_PX); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true; return t; };
const uniEmissive = () => shareTex('uni:glow', () => { const d = new Uint8Array((UNI_N * UNI_PX) ** 2 * 4); for (let i = 3; i < d.length; i += 4) d[i] = 255; uniList.forEach(([c, k], i) => paintGlow(d, 3 + i, c, k)); const t = dataTex(d, true); uniE = t; t.addEventListener('dispose', () => { if (uniE === t) uniE = null; }); return t; });
/** green = roughness, blue = metalness (what MeshStandardMaterial reads from roughnessMap / metalnessMap) */
const uniSurface = () => shareTex('uni:surface', () => { const W = UNI_N * UNI_PX, d = new Uint8Array(W * W * 4); for (let i = 0; i < W * W; i++) { d[i * 4] = 255; d[i * 4 + 1] = Math.round((i < W * UNI_ROWS * UNI_PX ? 0.45 : 0.62) * 255); d[i * 4 + 3] = 255; } // printed card above, glow parts below
  paint(d, 0, 255, Math.round(0.86 * 255), 0); paint(d, 1, 255, Math.round(0.3 * 255), Math.round(0.05 * 255)); paint(d, 2, 255, Math.round(0.42 * 255), Math.round(0.6 * 255)); return dataTex(d, false); });
const UNIFIABLE = /^(matte|gloss|metal|label)$|^glow:/;
function resolve(cls: string): Spec {
  const [kind, a, b] = cls.split(':');
  switch (kind) {
    case 'matte': return { m: shareMat(cls, () => std({ vertexColors: true, roughness: 0.86, metalness: 0 })), uv: false, opaque: true };
    case 'gloss': return { m: shareMat(cls, () => std({ vertexColors: true, roughness: 0.3, metalness: 0.05 })), uv: false, opaque: true };
    case 'metal': return { m: shareMat(cls, () => std({ vertexColors: true, roughness: 0.42, metalness: 0.6 })), uv: false, opaque: true };
    case 'glass': return { m: shareMat(cls, () => std({ vertexColors: true, roughness: 0.06, metalness: 0.1, transparent: true, opacity: 0.38, depthWrite: false })), uv: false, opaque: false };
    case 'label': { const tex = atlasProvider?.() ?? null; return { m: shareMat(cls, () => std({ vertexColors: true, roughness: 0.62, metalness: 0, map: tex, ...DECAL })), uv: true, opaque: true, texs: [tex] }; }
    case 'screen': { const tex = atlasProvider?.() ?? null; // lit panels: the atlas IS the light. Without a canvas (node) it is a plain pale emitter.
      return { m: shareMat(cls, () => std({ color: 0x000000, roughness: 0.4, emissive: tex ? 0xffffff : 0x8fa4b0, emissiveMap: tex, emissiveIntensity: GLOW.screen, ...DECAL })), uv: true, opaque: false, texs: [tex] }; }
    case 'u': { const tex = atlasProvider?.() ?? null, e = uniEmissive(), orm = uniSurface(); // never casts a shadow: it is for small things, and a shadow pass would redraw every bottle on the shelf
      return { m: shareMat(cls, () => std({ vertexColors: true, map: tex, emissive: 0xffffff, emissiveMap: e, emissiveIntensity: UNI_GLOW, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1 })), uv: true, opaque: true, cast: false, texs: [tex, e, orm] }; }
    case 'glow': { const c = parseInt(a, 16), k = Number(b); return { m: shareMat(cls, () => std({ color: new THREE.Color(c).multiplyScalar(0.3), roughness: 0.45, emissive: c, emissiveIntensity: k })), uv: false, opaque: false }; }
    case 'add': { const c = parseInt(a, 16), k = Number(b); return { m: shareMat(cls, () => std({ color: 0x000000, emissive: c, emissiveIntensity: k, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: false })), uv: false, opaque: false }; }
    case 'fade': { const c = parseInt(a, 16), k = Number(b); return { m: shareMat(cls, () => std({ color: 0x000000, emissive: c, emissiveIntensity: k, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })), uv: false, opaque: false }; }
  }
  throw new Error('prop kit: unknown material class ' + cls);
}
/** A private emissive material for parts a prop animates on its own (pulsing, flicker, on/off). */
export const ownGlow = (color: number, k = GLOW.accent) => mat(std({ color: new THREE.Color(color).multiplyScalar(0.3), roughness: 0.45, emissive: color, emissiveIntensity: k }));
export const ownAdd = (color: number, k = GLOW.beam) => mat(std({ color: 0x000000, emissive: color, emissiveIntensity: k, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: false }));
export const ownFade = (color: number, k = 1) => mat(std({ color: 0x000000, emissive: color, emissiveIntensity: k, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
/** A private lit face carrying its own texture (a fascia's lettering, a price sign): emissive map, polygon offset. `fallback` is its colour without a canvas. */
/**
 * Soften an additive volume such as a lamp's light cone: its glow falls to nothing where the surface turns edge-on to
 * the eye, so the beam has no outline and one layer is enough. Chains onto any onBeforeCompile already on the material;
 * a lighting hook that later REPLACES onBeforeCompile loses the soft edge (the cone is drawn hard-edged, nothing breaks).
 */
export function softEdge<T extends THREE.Material>(m: T, power = 1.5): T {
  const prev = m.onBeforeCompile, key = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, r) => { prev.call(m, sh, r); sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n\ttotalEmissiveRadiance *= pow( abs( dot( normal, normalize( vViewPosition ) ) ), ${power.toFixed(2)} );`); };
  m.customProgramCacheKey = () => key.call(m) + ':soft' + power; return m;
}
export const ownFace = (tex: THREE.Texture | null, fallback: number, k = GLOW.screen) => mat(std({ color: 0x000000, roughness: 0.45, emissive: tex ? 0xffffff : fallback, emissiveMap: tex, emissiveIntensity: k, ...DECAL }));

// ---------------------------------------------------------------- builder
interface Bucket { spec: Spec; pos: number[]; nrm: number[]; col: number[]; uv: number[]; idx: number[]; own: boolean; shadow: boolean; cast: boolean }
const FACES = ['+x', '-x', '+y', '-y', '+z', '-z'];
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _v = new THREE.Vector3(), _n = new THREE.Vector3(), _n3 = new THREE.Matrix3(), _c = new THREE.Color();
export type UVRect = readonly [u0: number, v0: number, u1: number, v1: number];

export class Builder {
  anchors: Anchors = {}; group = new THREE.Group();
  private buckets = new Map<string, Bucket>(); private cur = new THREE.Matrix4(); private stack: THREE.Matrix4[] = [];
  private extraTex: (THREE.Texture | null)[] = []; private borrowed = new Set<THREE.Material>();
  /** `unify`: send every matte / gloss / metal / label / glow part to the unified material, so the whole prop is one draw call. */
  constructor(name = 'prop', private castShadows = true, private unify = false) { this.group.name = name; }

  /** Run `fn` with the builder moved / turned / scaled; used to place sub-assemblies (a stool, a pump) inside a set. */
  place(x: number, y: number, z: number, ry: number, fn: () => void, s = 1, rx = 0, rz = 0): this {
    this.stack.push(this.cur.clone()); _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(s, s, s)); this.cur.multiply(_m); fn(); this.cur.copy(this.stack.pop()!); return this;
  }
  /** Register a private material under a class name usable in every add call ("own:<name>"). */
  own(name: string, m: THREE.Material, uv = false, tex: THREE.Texture | null = null): string {
    const key = 'own:' + name; if (this.buckets.get(key)?.spec.m === m) return key; this.buckets.set(key, { spec: { m, uv, opaque: false, texs: [tex] }, pos: [], nrm: [], col: [], uv: [], idx: [], own: true, shadow: false, cast: false }); return key;
  }
  /** Register somebody else's material (a weapon model's) as a class: drawn with, listed in `materials`, never released or disposed here. */
  borrow(name: string, m: THREE.Material): string {
    const key = 'own:' + name; if (this.buckets.get(key)?.spec.m === m) return key; this.borrowed.add(m); this.buckets.set(key, { spec: { m, uv: false, opaque: true }, pos: [], nrm: [], col: [], uv: [], idx: [], own: true, shadow: true, cast: true }); return key;
  }
  /** A texture the prop owns outright (a fascia's lettering); released with the prop. */
  holdTexture(t: THREE.Texture | null) { this.extraTex.push(t); return t; }
  private bucket(cls: string): Bucket {
    let b = this.buckets.get(cls); if (!b) { const spec = resolve(cls); b = { spec, pos: [], nrm: [], col: [], uv: [], idx: [], own: false, shadow: spec.opaque, cast: spec.opaque && spec.cast !== false }; this.buckets.set(cls, b); } return b;
  }
  /** The part of a class name the unified material understands ("matte", "label", "glow:ff8a2a:1.5"), or null for an ordinary class. */
  private sub(cls: string): string | null { return cls.startsWith('u:') ? cls.slice(2) : this.unify && UNIFIABLE.test(cls) ? cls : null; }

  /**
   * Bake a geometry into the bucket for `cls`. The geometry is consumed. `alpha` (evaluated on the geometry's own
   * coordinates, before any transform) writes per-vertex opacity for the additive / fade classes; `rect` maps the
   * geometry's 0..1 UVs into an atlas rectangle for the label / screen classes.
   */
  add(cls: string, color: number, g: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, alpha?: ((x: number, y: number, z: number) => number) | null, rect?: UVRect | null): this {
    const sub = this.sub(cls), b = this.bucket(sub === null ? cls : 'u'); _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(1, 1, 1)).premultiply(this.cur); _n3.getNormalMatrix(_m);
    const pos = g.attributes.position, nrm = g.attributes.normal, uv = g.attributes.uv, base = b.pos.length / 3; _c.setHex(color); let su = -1, sv = 0;
    if (sub !== null && sub !== 'label') { // unified material, not printed: every vertex looks up one palette cell
      const [kind, hex, k] = sub.split(':'), slot = kind === 'matte' ? 0 : kind === 'gloss' ? 1 : kind === 'metal' ? 2 : uniSlot(parseInt(hex, 16) || 0, Number(k) || 0);
      su = ((slot % UNI_N) + 0.5) / UNI_N; sv = (Math.floor(slot / UNI_N) + 0.5) / UNI_N; if (slot > 2) _c.setHex(parseInt(hex, 16) || 0).multiplyScalar(0.3); // a glow part's own surface is a dark tint of its light, as in the glow classes
    }
    for (let i = 0; i < pos.count; i++) {
      _v.fromBufferAttribute(pos, i); let a = alpha ? alpha(_v.x, _v.y, _v.z) : 1; if (!(a >= 0)) a = 0; else if (a > 1) a = 1; /* a NaN here (pow of a rounding-error negative) renders the whole face black */ _v.applyMatrix4(_m); b.pos.push(_v.x, _v.y, _v.z);
      if (nrm) _n.fromBufferAttribute(nrm, i).applyMatrix3(_n3).normalize(); else _n.set(0, 1, 0); b.nrm.push(_n.x, _n.y, _n.z);
      b.col.push(_c.r, _c.g, _c.b, a);
      if (su >= 0) b.uv.push(su, sv);
      else if (b.spec.uv) { const u = uv ? uv.getX(i) : 0.5, v = uv ? uv.getY(i) : 0.5; if (rect) b.uv.push(rect[0] + (rect[2] - rect[0]) * u, rect[1] + (rect[3] - rect[1]) * v); else b.uv.push(u, v); }
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) b.idx.push(base + g.index.getX(i)); else for (let i = 0; i < pos.count; i++) b.idx.push(base + i);
    g.dispose(); return this;
  }
  // primitives: (class, colour, size..., position..., rotation...). All centred on their position unless noted.
  box(cls: string, color: number, w: number, h: number, d: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { return this.add(cls, color, new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz); }
  /**
   * A box with faces left out ("+z", "-y", "+x-x" ...). For a lit or printed face that REPLACES the side of a box
   * instead of lying on it: put the quad exactly where the missing face was and nothing is coplanar.
   */
  shell(cls: string, color: number, w: number, h: number, d: number, x: number, y: number, z: number, omit: string, rx = 0, ry = 0, rz = 0) {
    const g = new THREE.BoxGeometry(w, h, d), src = g.index!.array, keep: number[] = []; for (let f = 0; f < 6; f++) if (!omit.includes(FACES[f])) for (let i = 0; i < 6; i++) keep.push(src[f * 6 + i]);
    g.setIndex(keep); return this.add(cls, color, g, x, y, z, rx, ry, rz);
  }
  /** Cylinder / cone along Y: r0 at the top, r1 at the bottom. */
  cyl(cls: string, color: number, r0: number, r1: number, h: number, x = 0, y = 0, z = 0, seg = 10, rx = 0, ry = 0, rz = 0, open = false) { return this.add(cls, color, new THREE.CylinderGeometry(r0, r1, h, seg, 1, open), x, y, z, rx, ry, rz); }
  ball(cls: string, color: number, r: number, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, seg = 10) { return this.add(cls, color, new THREE.SphereGeometry(r, seg, Math.max(4, Math.round(seg * 0.7))).scale(sx, sy, sz), x, y, z); }
  /** Surface of revolution about Y from a flat list of radius,height pairs (bottom to top). */
  lathe(cls: string, color: number, profile: number[], x = 0, y = 0, z = 0, seg = 10, rx = 0, ry = 0, rz = 0) {
    const pts: THREE.Vector2[] = []; for (let i = 0; i < profile.length; i += 2) pts.push(new THREE.Vector2(Math.max(0, profile[i]), profile[i + 1]));
    return this.add(cls, color, new THREE.LatheGeometry(pts, seg), x, y, z, rx, ry, rz);
  }
  /** Flat rectangle facing +Z (rotate it to taste); `rect` picks the atlas area for label / screen classes. */
  quad(cls: string, color: number, w: number, h: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, rect?: UVRect | null) { return this.add(cls, color, new THREE.PlaneGeometry(w, h), x, y, z, rx, ry, rz, null, rect); }
  /** Part of a cylinder wall carrying an atlas rectangle (a bottle label). `arc` is how far round it wraps, centred on +Z. */
  wrap(cls: string, color: number, r: number, h: number, x = 0, y = 0, z = 0, rect?: UVRect | null, arc = Math.PI * 2, seg = 10, r1 = r) {
    return this.add(cls, color, new THREE.CylinderGeometry(r, r1, h, seg, 1, true, -arc / 2, arc), x, y, z, 0, 0, 0, null, rect);
  }
  /** Round tube through points (hoses, cords, handles). */
  tube(cls: string, color: number, pts: number[], r: number, seg = 8, radial = 5, closed = false) {
    const v: THREE.Vector3[] = []; for (let i = 0; i < pts.length; i += 3) v.push(new THREE.Vector3(pts[i], pts[i + 1], pts[i + 2]));
    return this.add(cls, color, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(v, closed), seg, r, radial, closed));
  }
  /** Named mount point in the builder's current frame. `ry` turns its facing (-Z) direction. */
  anchor(name: string, x: number, y: number, z: number, ry = 0, light?: LightHint): THREE.Object3D {
    const o = new THREE.Object3D(); o.name = name; _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(1, 1, 1)).premultiply(this.cur); _m.decompose(o.position, o.quaternion, o.scale); o.scale.set(1, 1, 1); // anchors never carry a prop's scale: whatever is hung on one keeps its own size
    if (light) o.userData.light = light; this.anchors[name] = o; this.group.add(o); return o;
  }

  /** Turn the buckets into meshes. `mesh(cls)` on the result finds one again (to hide, spin or scale a part). */
  finish<S = number>(update?: (s: S) => void): Prop<S> & { mesh(cls: string): THREE.Mesh | undefined } {
    const geos: THREE.BufferGeometry[] = [], mats: THREE.Material[] = [], texs: (THREE.Texture | null)[] = [...this.extraTex], byCls = new Map<string, THREE.Mesh>(); let tris = 0, draws = 0;
    for (const [cls, b] of this.buckets) {
      for (const t of b.spec.texs ?? []) if (t) texs.push(t);
      if (!b.idx.length) { mats.push(b.spec.m); continue; }
      const g = track(new THREE.BufferGeometry(), 'geometries');
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 4));
      if (b.spec.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      g.setIndex(b.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(b.idx, 1) : new THREE.Uint16BufferAttribute(b.idx, 1)); g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, b.spec.m); mesh.name = cls; mesh.castShadow = this.castShadows && b.cast; mesh.receiveShadow = b.shadow;
      this.group.add(mesh); byCls.set(cls, mesh); geos.push(g); mats.push(b.spec.m); tris += b.idx.length / 3; draws++;
    }
    this.buckets.clear(); let dead = false; const group = this.group, borrowed = this.borrowed;
    return { group, materials: mats, anchors: this.anchors, tris, draws, update, mesh: (cls) => byCls.get(cls),
      dispose() { if (dead) return; dead = true; group.removeFromParent(); for (const g of geos) g.dispose(); for (const m of mats) if (!borrowed.has(m)) releaseMat(m); for (const t of texs) releaseTex(t); } };
  }
}

/** Glue several finished props into one (a crate is a base plus a hinged lid). Children keep their own groups. */
export function combine<S = number>(name: string, parts: Prop<never>[], update?: (s: S) => void, anchors: Anchors = {}): Prop<S> {
  const group = new THREE.Group(); group.name = name; const materials: THREE.Material[] = []; let tris = 0, draws = 0;
  for (const p of parts) { if (!p.group.parent) group.add(p.group); for (const m of p.materials) if (!materials.includes(m)) materials.push(m); Object.assign(anchors, { ...p.anchors, ...anchors }); tris += p.tris; draws += p.draws; }
  let dead = false;
  return { group, materials, anchors, tris, draws, update, dispose() { if (dead) return; dead = true; group.removeFromParent(); for (const p of parts) p.dispose(); } };
}
