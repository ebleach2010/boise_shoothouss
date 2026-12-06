/**
 * World-space UI: small camera-facing signs drawn to canvas textures. They are sprites, so they always face the
 * camera, and they are SIZE-AWARE: update({ camera, ownerHeight }) sets the world size from the distance to the
 * camera, clamped between a minimum and a maximum apparent size, so the same marker reads for a six-inch player a
 * metre away and for a 300 m giant looking down at a speck. Nominal size is a fraction of `ownerHeight`, the height
 * of the character (or object) the billboard belongs to.
 * Put the group at the point the sign should sit ON (it is anchored at its bottom centre). All artwork is original
 * and drawn in code. Sprite materials are unlit, untonemapped and not meant for the lighting patch.
 *
 * Markers other players may see (the "!", the bleed drop, price tags) must never be seen through a wall or a roof:
 *  - the sprite stays AT its anchor. It is never moved toward the camera in world space: a marker pulled half an
 *    owner-height forward ends up in front of the wall its owner is hiding behind.
 *  - so that the owner's own head does not cut into it, its DEPTH alone is biased toward the camera by at most a tenth
 *    of the owner's height (less than the owner's own radius, so less than the gap to any wall), and a viewer looking
 *    UP at it sees it raised (straight up, away from the head, never toward the viewer).
 *  - a sprite that grows with distance is metres tall for a far viewer and would stick out over the roof its owner
 *    stands under. So each of these markers also draws one invisible point just above its anchor inside a hardware
 *    occlusion query: when that point failed the depth test last frame, the whole marker is hidden, and a marker that
 *    has just appeared draws nothing until its first answer is in (one or two frames). No read-back stall, and it
 *    needs no knowledge of the world's geometry. It assumes ONE render of the scene per frame with update() before it;
 *    a second view of the same scene (a mirror, a minimap) would mix its answer in.
 * This is a second line of defence. WHO is shown a "!" at all is the server's line-of-sight decision.
 */
import * as THREE from 'three';
import { FONT, Prop, canvas2d, canvasTexture, num, releaseTex, shareTex, track } from './kit';

export interface BoardState { camera?: THREE.Camera; t?: number; ownerHeight?: number; visible?: boolean }
/** `bias`: depth-only bias toward the camera, in owner heights. `lift`: raised for a viewer below it. `probe`: height of the occlusion test point over the anchor, in owner heights. */
interface Sizing { size: number; minA: number; maxA: number; depthTest: boolean; bias?: number; lift?: boolean; probe?: number }
type G = CanvasRenderingContext2D;
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _s = new THREE.Vector3();
const rr = (g: G, x: number, y: number, w: number, h: number, r: number) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
const font = (g: G, px: number) => { g.font = `900 ${px}px ${FONT}`; g.textBaseline = 'middle'; };
const easeOutBack = (x: number) => { const c = 2.2; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
/** World height for a billboard `dist` metres from the camera: nominal, but never smaller or larger on screen than the clamps. */
export const boardHeight = (nominal: number, dist: number, minA: number, maxA: number) => Math.min(Math.max(nominal, dist * minA), Math.max(dist * maxA, 1e-6));
/** Depth-only bias in metres: `frac` owner heights, never more than 0.45 of the way to the camera. Keep frac under 0.13 (an owner's radius). */
export const boardBias = (frac: number, own: number, dist: number) => Math.max(0, Math.min(frac * own, dist * 0.45));
/**
 * How far (metres, straight up) a marker is raised for a viewer `dist` away of which `horiz` is horizontal. Nothing for
 * a viewer level with it or above it (from above the head is behind the marker anyway, and a raised marker would climb
 * toward the roof); up to half the owner's height for one looking steeply up past the owner's chin.
 */
export const boardLift = (own: number, dist: number, horiz: number, below: boolean) => (below && dist > 1e-6 ? own * Math.min(0.5, 0.25 * (dist / Math.max(horiz, dist * 0.05) - 1)) : 0);
/** Sprite vertex shader with a depth-only bias: x and y are untouched, z is taken from the point `depthBias` metres nearer the camera. */
const biasShader = (sh: { uniforms: Record<string, THREE.IUniform>; vertexShader: string }, u: THREE.IUniform) => {
  sh.uniforms.depthBias = u; sh.vertexShader = sh.vertexShader.replace('void main() {', 'uniform float depthBias;\nvoid main() {')
    .replace('gl_Position = projectionMatrix * mvPosition;', 'gl_Position = projectionMatrix * mvPosition;\n\tvec4 dbPos = projectionMatrix * vec4( mvPosition.xy, mvPosition.z + depthBias, mvPosition.w );\n\tgl_Position.z = dbPos.z / dbPos.w * gl_Position.w;');
};

const NONE = Object.freeze({});
/** What a depth-tested board adds to the Prop shape: its current depth bias (metres) and whether its anchor was hidden last frame. */
export interface BoardInfo { readonly depthBias: number; readonly occluded: boolean }
interface Board<S> extends Prop<S>, BoardInfo { sprite: THREE.Sprite; aspect: number }
type GL2 = WebGL2RenderingContext;
/** Common sprite plumbing. `tex` may be swapped later with setTexture (the old one is released). */
function board<S extends BoardState>(name: string, tex: THREE.Texture | null, aspect: number, z: Sizing, extra?: (s: S, self: { sprite: THREE.Sprite; k: number; alpha: number; dx: number }) => void): Board<S> & { setTexture(t: THREE.Texture | null, aspect: number): void } {
  const group = new THREE.Group(); group.name = name; const m = track(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: z.depthTest, depthWrite: false, toneMapped: false, fog: false }), 'materials');
  const bias: THREE.IUniform = { value: 0 }; if (z.depthTest) m.onBeforeCompile = (sh) => biasShader(sh, bias);
  const sprite = new THREE.Sprite(m); sprite.center.set(0.5, 0); sprite.renderOrder = 20; group.add(sprite); let dead = false; const fx = { sprite, k: 1, alpha: 1, dx: 0 }, materials: THREE.Material[] = [m];
  // ---- occlusion probe (depth-tested boards only): one point that writes nothing, drawn after the opaque world inside a query
  let dot: THREE.Points | null = null, gl: GL2 | null = null, query: WebGLQuery | null = null, flying = false, began = false, seen = -1 /* 1 seen, 0 hidden, -1 not known */, idle = 0, waits = 0;
  if (z.depthTest) {
    const pm = track(new THREE.PointsMaterial({ size: 4, sizeAttenuation: false, colorWrite: false, depthWrite: false, depthTest: true, transparent: true, fog: false }), 'materials'), pg = track(new THREE.BufferGeometry(), 'geometries');
    pg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)); dot = new THREE.Points(pg, pm); dot.name = name + '_probe'; dot.renderOrder = 19; group.add(dot); materials.push(pm);
    dot.onBeforeRender = (renderer) => {
      const g = renderer.getContext() as GL2; idle = 0; if (typeof g.createQuery !== 'function') return; if (g !== gl) { gl = g; query = g.createQuery(); flying = false; waits = 0; } if (!query) return; // no queries (WebGL 1): the plain depth test is all there is
      if (flying && g.getQueryParameter(query, g.QUERY_RESULT_AVAILABLE)) { seen = g.getQueryParameter(query, g.QUERY_RESULT) ? 1 : 0; flying = false; waits = 0; } // last frame's answer; until it is in, no new question
      if (!flying) { g.beginQuery(g.ANY_SAMPLES_PASSED, query); began = true; } else if (++waits > 8) seen = -1; // a driver that never answers must not hide the marker for good
      // The sprite is drawn right after this point (renderOrder 20 after 19). Until the anchor is KNOWN to be in view the
      // marker draws nothing: one or two frames late beats one frame through a roof. update() restores the opacity.
      if (seen !== 1 && waits <= 8) m.opacity = 0;
    };
    dot.onAfterRender = () => { if (began && gl) { gl.endQuery(gl.ANY_SAMPLES_PASSED); began = false; flying = true; } };
  }
  const p = { group, sprite, aspect, materials, anchors: {}, tris: 2, draws: dot ? 2 : 1,
    get depthBias() { return bias.value as number; }, get occluded() { return seen === 0; },
    update(s: S) {
      fx.k = 1; fx.alpha = 1; fx.dx = 0; extra?.(s ?? (NONE as S), fx); let dist = 5, lift = 0; const own = num(s?.ownerHeight, 1.7, 0.01, 5000); group.getWorldScale(_s); // undo any scale on the parents: sizes here are WORLD sizes
      if (s?.camera) {
        s.camera.getWorldPosition(_a); group.getWorldPosition(_b); dist = _a.distanceTo(_b);
        bias.value = boardBias(z.bias ?? 0, own, dist); if (z.lift) lift = boardLift(own, dist, Math.hypot(_a.x - _b.x, _a.z - _b.z), _a.y < _b.y);
      }
      const h = boardHeight(z.size * own, dist, z.minA, z.maxA) * fx.k, sx = _s.x || 1, sy = _s.y || 1, show = s?.visible !== false && fx.alpha > 0.01;
      sprite.scale.set((h * p.aspect) / sx, h / sy, 1); sprite.position.set((fx.dx * h) / sx, lift / sy, 0); m.opacity = fx.alpha;
      if (dot) { dot.position.y = (lift + (z.probe ?? 0) * own) / sy; dot.visible = show; if (++idle > 2) seen = -1; } // no answer for two frames (anchor off screen, or nothing rendered): fall back to the plain depth test
      sprite.visible = show && seen !== 0;
    },
    setTexture(t: THREE.Texture | null, a: number) { if (m.map !== t) { releaseTex(m.map); m.map = t; m.needsUpdate = true; } else releaseTex(t); p.aspect = a; },
    dispose() { if (dead) return; dead = true; group.removeFromParent(); releaseTex(m.map); m.map = null; m.dispose(); if (dot) { dot.geometry.dispose(); (dot.material as THREE.Material).dispose(); } if (gl && query) gl.deleteQuery(query); query = null; } };
  return p;
}
const shared = (key: string, w: number, h: number, draw: (g: G, w: number, h: number) => void) => shareTex('bb:' + key, () => { const cv = canvas2d(w, h); if (!cv) return null; draw(cv.g, w, h); return canvasTexture(cv.c); });

// ---------------------------------------------------------------- "!" exposure marker
function drawBang(g: G, w: number, h: number) {
  g.translate(w / 2, h / 2); g.rotate(0.1); g.translate(-w / 2, -h / 2); g.lineJoin = 'round';
  const body = () => { g.beginPath(); g.moveTo(w * 0.3, h * 0.07); g.quadraticCurveTo(w * 0.5, h * 0.02, w * 0.7, h * 0.07); g.lineTo(w * 0.59, h * 0.63); g.quadraticCurveTo(w * 0.5, h * 0.67, w * 0.41, h * 0.63); g.closePath(); };
  const dot = () => { g.beginPath(); g.arc(w / 2, h * 0.83, w * 0.14, 0, 7); };
  for (const shape of [body, dot]) { shape(); g.lineWidth = w * 0.2; g.strokeStyle = '#14060a'; g.stroke(); } for (const shape of [body, dot]) { shape(); g.lineWidth = w * 0.11; g.strokeStyle = '#ffffff'; g.stroke(); }
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#ff6a4a'); gr.addColorStop(0.6, '#ff2a2a'); gr.addColorStop(1, '#d81426'); g.fillStyle = gr; body(); g.fill(); dot(); g.fill();
}
/**
 * The "!" over a player caught in a flashlight beam or giving themselves away with a muzzle flash.
 * update({ camera, ownerHeight, t, duration }): t is seconds since it appeared; it pops in with an overshoot in the
 * first 0.18 s, throbs, and fades over the last 0.15 s when `duration` is given. Depth-tested and occlusion-probed
 * (see the top of this file): not seen through walls or roofs. Two draw calls: the sprite and its probe point.
 */
export function makeExposureMarker(): Prop<BoardState & { duration?: number }> & BoardInfo {
  return board<BoardState & { duration?: number }>('exposure', shared('bang', 128, 256, drawBang), 0.5, { size: 0.5, minA: 0.09, maxA: 0.17, depthTest: true, bias: 0.1, lift: true, probe: 0.1 }, (s, f) => {
    const t = num(s.t, 1, 0); f.k = t < 0.18 ? Math.max(0.05, easeOutBack(t / 0.18)) : 1 + 0.05 * Math.sin((t - 0.18) * 11); const d = num(s.duration, 0, 0); if (d > 0) f.alpha = Math.max(0, Math.min(1, (d - t) / 0.15));
  });
}

// ---------------------------------------------------------------- prompts ("E  BUY BEER  $20")
export interface PromptOpts { key?: string; text?: string; price?: number | null; afford?: boolean; icon?: 'seat' | null }
function promptTexture(o: Required<PromptOpts>): { tex: THREE.Texture | null; aspect: number } {
  const h = 112, pad = 18, keyW = Math.max(76, 40 + o.key.length * 34), price = o.price === null ? '' : '$' + Math.round(o.price);
  // measure first (a scratch context), so the texture is exactly as wide as its words
  const probe = canvas2d(8, 8); let tw = o.text.length * 34, pw = price.length * 36; if (probe) { font(probe.g, 50); tw = probe.g.measureText(o.text).width; font(probe.g, 54); pw = price ? probe.g.measureText(price).width : 0; }
  const iw = o.icon ? 70 : 0, w = Math.ceil(pad + keyW + 20 + iw + tw + (price ? 26 + pw : 0) + pad + 6);
  const tex = shared(`prompt:${o.key}:${o.text}:${price}:${o.afford}:${o.icon}`, w, h, (g) => {
    rr(g, 3, 3, w - 6, h - 6, 26); g.fillStyle = 'rgba(8,10,14,0.86)'; g.fill(); g.lineWidth = 4; g.strokeStyle = 'rgba(255,255,255,0.55)'; g.stroke();
    rr(g, pad, 20, keyW, h - 40, 14); g.fillStyle = '#f4f2ea'; g.fill(); g.fillStyle = '#b9b5a8'; g.fillRect(pad + 8, h - 30, keyW - 16, 6); font(g, 52); g.textAlign = 'center'; g.fillStyle = '#14161a'; g.fillText(o.key, pad + keyW / 2, h / 2 - 2);
    let x = pad + keyW + 20;
    if (o.icon === 'seat') { g.strokeStyle = '#7fd0ff'; g.lineWidth = 9; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(x + 14, 26); g.lineTo(x + 20, 66); g.lineTo(x + 52, 66); g.moveTo(x + 22, 66); g.lineTo(x + 18, 90); g.moveTo(x + 50, 66); g.lineTo(x + 54, 90); g.stroke(); x += iw; }
    font(g, 50); g.textAlign = 'left'; g.fillStyle = '#ffffff'; g.fillText(o.text, x, h / 2 + 1); x += tw + 26;
    if (price) { font(g, 54); g.fillStyle = o.afford ? '#7dffa0' : '#ff5a4a'; g.fillText(price, x, h / 2 + 1); }
  });
  return { tex, aspect: w / h };
}
const promptOpts = (o: PromptOpts | null | undefined, d: Required<PromptOpts>): Required<PromptOpts> => ({ key: String(o?.key ?? d.key).toUpperCase().slice(0, 5) || 'E', text: String(o?.text ?? d.text).toUpperCase().slice(0, 28), price: o?.price === null || o?.price === undefined ? (o && 'price' in o ? null : d.price) : num(o.price, 0, 0, 9999999), afford: o?.afford ?? d.afford, icon: o && 'icon' in o ? o.icon ?? null : d.icon });
/**
 * Interaction prompt: key cap, action, optional price (green when affordable, red when not).
 * makePrompt({ key: 'E', text: 'BUY BEER', price: 20 }). update({ camera, ownerHeight, text, price, afford }) re-letters it
 * only when the words change. Not depth-tested: it belongs to the local player's view.
 */
export function makePrompt(o?: PromptOpts | null): Prop<BoardState & PromptOpts> {
  let cur = promptOpts(o, { key: 'E', text: 'USE', price: null, afford: true, icon: null }); const first = promptTexture(cur);
  let lk: unknown, lt: unknown, lp: unknown, la: unknown; // last raw inputs: a caller that passes the same words every frame costs four compares, no garbage
  const p = board<BoardState & PromptOpts>('prompt', first.tex, first.aspect, { size: 0.16, minA: 0.062, maxA: 0.085, depthTest: false }, (s) => {
    if (s.key === lk && s.text === lt && s.price === lp && s.afford === la) return; lk = s.key; lt = s.text; lp = s.price; la = s.afford;
    if (s.key === undefined && s.text === undefined && s.price === undefined && s.afford === undefined) return;
    const n = promptOpts({ key: s.key ?? cur.key, text: s.text ?? cur.text, price: s.price === undefined ? cur.price : s.price, afford: s.afford ?? cur.afford, icon: cur.icon }, cur);
    if (n.key !== cur.key || n.text !== cur.text || n.price !== cur.price || n.afford !== cur.afford) { cur = n; const t = promptTexture(n); p.setTexture(t.tex, t.aspect); }
  });
  return p;
}
/** Seat prompt for vehicles: makeSeatPrompt({ key: 'F', seat: 'GUNNER' }). Same behaviour as makePrompt. */
export function makeSeatPrompt(o?: { key?: string; seat?: string } | null): Prop<BoardState & PromptOpts> {
  let cur = promptOpts({ key: o?.key ?? 'F', text: o?.seat ?? 'SEAT', price: null, icon: 'seat' }, { key: 'F', text: 'SEAT', price: null, afford: true, icon: 'seat' }); const first = promptTexture(cur);
  let lk: unknown, lt: unknown;
  const p = board<BoardState & PromptOpts>('seat_prompt', first.tex, first.aspect, { size: 0.16, minA: 0.062, maxA: 0.085, depthTest: false }, (s) => {
    if (s.key === lk && s.text === lt) return; lk = s.key; lt = s.text; if (s.key === undefined && s.text === undefined) return; const n = promptOpts({ key: s.key ?? cur.key, text: s.text ?? cur.text, price: null, icon: 'seat' }, cur);
    if (n.key !== cur.key || n.text !== cur.text) { cur = n; const t = promptTexture(n); p.setTexture(t.tex, t.aspect); }
  });
  return p;
}

// ---------------------------------------------------------------- bandage progress ring
/**
 * Bandage timer: a ring that fills clockwise with the seconds left in the middle.
 * update({ camera, ownerHeight, progress }) with progress 0..1, or update({ remaining }) in seconds; `duration`
 * (default 3 s) converts between the two. Redrawn only when the picture changes (40 ring steps / 0.1 s).
 */
export function makeBandageRing(o?: { duration?: number } | null): Prop<BoardState & { progress?: number; remaining?: number }> {
  const dur = num(o?.duration, 3, 0.1, 600), S = 192, cv = canvas2d(S, S), tex = cv ? track(canvasTexture(cv.c, false), 'textures') : null; let shown = -1;
  const draw = (prog: number, rem: number) => {
    const key = Math.round(prog * 40) * 1000 + Math.round(rem * 10); if (key === shown || !cv || !tex) return; shown = key; const g = cv.g, c = S / 2; g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(c, c, 86, 0, 7); g.fillStyle = 'rgba(8,10,14,0.84)'; g.fill(); g.beginPath(); g.arc(c, c, 68, 0, 7); g.lineWidth = 18; g.strokeStyle = 'rgba(255,255,255,0.2)'; g.stroke();
    g.beginPath(); g.arc(c, c, 68, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog); g.lineCap = 'round'; g.strokeStyle = prog >= 1 ? '#7dffa0' : '#ffffff'; g.stroke(); g.lineCap = 'butt';
    font(g, 58); g.textAlign = 'center'; g.fillStyle = '#ffffff'; g.fillText(rem.toFixed(1), c - 6, c + 2); font(g, 26); g.fillStyle = '#b8c0cc'; g.fillText('s', c + 50, c + 12); tex.needsUpdate = true;
  };
  draw(0, dur);
  return board<BoardState & { progress?: number; remaining?: number }>('bandage_ring', tex, 1, { size: 0.3, minA: 0.1, maxA: 0.15, depthTest: false }, (s) => {
    const prog = s.remaining !== undefined ? 1 - num(s.remaining, dur, 0, dur) / dur : num(s.progress, 0, 0, 1); draw(prog, (1 - prog) * dur);
  });
}

// ---------------------------------------------------------------- bleeding, price tag, deploy refused
function drawDrop(g: G, w: number, h: number) {
  const drop = () => { g.beginPath(); g.moveTo(w / 2, h * 0.08); g.bezierCurveTo(w * 0.56, h * 0.3, w * 0.84, h * 0.46, w * 0.84, h * 0.64); g.arc(w / 2, h * 0.64, w * 0.34, 0, Math.PI); g.bezierCurveTo(w * 0.16, h * 0.46, w * 0.44, h * 0.3, w / 2, h * 0.08); g.closePath(); };
  g.lineJoin = 'round'; drop(); g.lineWidth = w * 0.13; g.strokeStyle = '#14060a'; g.stroke(); drop(); g.lineWidth = w * 0.07; g.strokeStyle = '#ffffff'; g.stroke();
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#ff5a4a'); gr.addColorStop(1, '#b80f22'); g.fillStyle = gr; drop(); g.fill();
  g.beginPath(); g.ellipse(w * 0.38, h * 0.6, w * 0.07, h * 0.12, 0.5, 0, 7); g.fillStyle = 'rgba(255,255,255,0.55)'; g.fill();
}
/** Bleeding indicator: a red drop that beats. update({ camera, ownerHeight, t }). Depth-tested and occlusion-probed (others can see you bleed, not through walls or roofs). */
export function makeBleedIndicator(): Prop<BoardState> & BoardInfo {
  return board<BoardState>('bleed', shared('drop', 128, 128, drawDrop), 1, { size: 0.26, minA: 0.05, maxA: 0.1, depthTest: true, bias: 0.1, lift: true, probe: 0.1 }, (s, f) => { const t = num(s.t, 0), b = (t * 1.6) % 1; f.k = 1 + 0.16 * Math.exp(-b * 7) * Math.sin(b * 22); });
}
/**
 * Price tag for goods on a counter or shelf: makePriceTag({ price: 20, label: 'BEER' }). ownerHeight is ignored unless
 * you pass it; nominal height is 0.14 m, and never less than 7.5 % of the distance, which keeps the label's capitals
 * about 15 px tall at 1080p. Stand it on a counter's `tag` anchor (the front edge), not on `item`: from six inches up
 * the counter top is out of sight, its edge is not. Depth-tested and occlusion-probed.
 */
export function makePriceTag(o?: { price?: number; label?: string } | null): Prop<BoardState> & BoardInfo {
  const price = '$' + Math.round(num(o?.price, 0, 0, 9999999)), label = String(o?.label ?? '').toUpperCase().slice(0, 12), w = 256, h = 128;
  const tex = shared(`tag:${price}:${label}`, w, h, (g) => {
    g.beginPath(); g.moveTo(40, 8); g.lineTo(w - 14, 8); g.arcTo(w - 6, 8, w - 6, 16, 8); g.lineTo(w - 6, h - 16); g.arcTo(w - 6, h - 8, w - 14, h - 8, 8); g.lineTo(40, h - 8); g.lineTo(6, h / 2); g.closePath();
    g.fillStyle = '#ffe14a'; g.fill(); g.lineWidth = 6; g.strokeStyle = '#14161a'; g.stroke(); g.beginPath(); g.arc(40, h / 2, 9, 0, 7); g.fillStyle = '#14161a'; g.fill();
    g.textAlign = 'center'; g.fillStyle = '#14161a'; if (label) { font(g, 40); g.fillText(label, 150, 36, 184); font(g, 56); g.fillText(price, 150, 88, 184); } else { font(g, 76); g.fillText(price, 150, h / 2 + 3, 180); }
  });
  return board<BoardState>('price_tag', tex, 2, { size: 0.14 / 1.7, minA: 0.075, maxA: 0.1, depthTest: true, bias: 0.02, probe: 0.02 });
}
/**
 * "You can't deploy that here": a red no-entry cross, with the reason underneath when one is given (NO ROOM, INDOORS ...).
 * update({ camera, ownerHeight, t }): pops in and shakes for the first 0.35 s; fades over the last 0.2 s when `duration` is given.
 */
export function makeDeployRefused(o?: { text?: string } | null): Prop<BoardState & { duration?: number }> {
  const text = String(o?.text ?? '').toUpperCase().slice(0, 14), w = text ? 320 : 192, h = text ? 256 : 192;
  const tex = shared('refused:' + text, w, h, (g) => {
    const c = w / 2, cy = 96; g.beginPath(); g.arc(c, cy, 84, 0, 7); g.fillStyle = '#14060a'; g.fill(); g.beginPath(); g.arc(c, cy, 74, 0, 7); g.fillStyle = '#e8222e'; g.fill();
    g.lineCap = 'round'; g.lineWidth = 24; g.strokeStyle = '#ffffff'; g.beginPath(); g.moveTo(c - 34, cy - 34); g.lineTo(c + 34, cy + 34); g.moveTo(c + 34, cy - 34); g.lineTo(c - 34, cy + 34); g.stroke();
    if (text) { rr(g, 6, 190, w - 12, 60, 18); g.fillStyle = 'rgba(8,10,14,0.86)'; g.fill(); font(g, 42); g.textAlign = 'center'; g.fillStyle = '#ffffff'; g.fillText(text, c, 221, w - 36); }
  });
  return board<BoardState & { duration?: number }>('deploy_refused', tex, w / h, { size: 0.34, minA: text ? 0.14 : 0.1, maxA: text ? 0.2 : 0.15, depthTest: false }, (s, f) => {
    const t = num(s.t, 1, 0); f.k = t < 0.16 ? Math.max(0.05, easeOutBack(t / 0.16)) : 1; f.dx = t < 0.35 ? Math.sin(t * 60) * 0.06 * (1 - t / 0.35) : 0; const d = num(s.duration, 0, 0); if (d > 0) f.alpha = Math.max(0, Math.min(1, (d - t) / 0.2));
  });
}
