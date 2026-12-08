/**
 * Signage and street lighting: what makes the night city read.
 *  - makeNeonSign: text and simple pictograms bent into glowing tubes over a backing plate, with a flicker dial.
 *    The letterforms are an original single-stroke font defined below (polylines on a 4x6 grid, corners rounded
 *    like bent glass). Use invented generic words only: BAR, OPEN, EATS, LIQUOR, GAS, 24H ...
 *  - makeFascia: an internally lit shop sign box sized to a storefront width, optional striped awning underneath.
 *  - makeStreetlamp: two styles, each with an emissive head, a cheap additive light cone and a ground pool decal
 *    (both fakes can be switched off once real lights hang on the `lamp` anchor).
 *  - makeStreetlampField: a whole street of one style in four draw calls (instanced). Use it for the map's lamps;
 *    makeStreetlamp is for the odd single one.
 * Origin conventions: signs are centred on their own middle with the wall behind them at z = 0, facing +Z;
 * lamps stand on the ground at the origin.
 */
import * as THREE from 'three';
import { Builder, FONT, GLOW, LightHint, Prop, canvas2d, canvasTexture, glow, num, ownAdd, ownFace, ownFade, ownGlow, shareTex, softEdge } from './kit';

const PI = Math.PI, H = PI / 2;
// ---------------------------------------------------------------- stroke font
const O = [1, 0, 0, 1, 0, 5, 1, 6, 3, 6, 4, 5, 4, 1, 3, 0, 1, 0], P = [0, 0, 0, 6, 3, 6, 4, 5, 4, 4, 3, 3, 0, 3], S = [4, 5, 3, 6, 1, 6, 0, 5, 0, 4, 1, 3, 3, 3, 4, 2, 4, 1, 3, 0, 1, 0, 0, 1];
const star = (() => { const p: number[] = []; for (let i = 0; i <= 10; i++) { const a = H + (i * PI) / 5, r = i % 2 ? 1.25 : 3; p.push(3 + Math.cos(a) * r, 2.8 + Math.sin(a) * r); } return p; })();
/** glyph -> [advance width in grid units, strokes]. Strokes are flat x,y lists; a stroke that ends where it starts is a closed loop. */
const GLYPHS: Record<string, [number, number[][]]> = {
  A: [4, [[0, 0, 0, 4, 2, 6, 4, 4, 4, 0], [0, 2.5, 4, 2.5]]], B: [4, [[0, 0, 0, 6, 3, 6, 4, 5, 4, 4, 3, 3, 0, 3], [3, 3, 4, 2, 4, 1, 3, 0, 0, 0]]], C: [4, [[4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0, 3, 0, 4, 1]]],
  D: [4, [[0, 0, 0, 6, 2.5, 6, 4, 4.5, 4, 1.5, 2.5, 0, 0, 0]]], E: [4, [[4, 6, 0, 6, 0, 0, 4, 0], [0, 3, 3, 3]]], F: [4, [[4, 6, 0, 6, 0, 0], [0, 3, 3, 3]]],
  G: [4, [[4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0, 3, 0, 4, 1, 4, 3, 2, 3]]], H: [4, [[0, 0, 0, 6], [4, 0, 4, 6], [0, 3, 4, 3]]], I: [2, [[1, 0, 1, 6], [0, 0, 2, 0], [0, 6, 2, 6]]],
  J: [4, [[4, 6, 4, 1, 3, 0, 1, 0, 0, 1]]], K: [4, [[0, 0, 0, 6], [4, 6, 0, 2.5], [1.5, 3.6, 4, 0]]], L: [3.6, [[0, 6, 0, 0, 3.6, 0]]], M: [4.6, [[0, 0, 0, 6, 2.3, 3, 4.6, 6, 4.6, 0]]],
  N: [4, [[0, 0, 0, 6, 4, 0, 4, 6]]], O: [4, [O]], P: [4, [P]], Q: [4, [O, [2.5, 1.5, 4.2, -0.2]]], R: [4, [P, [2, 3, 4, 0]]], S: [4, [S]], T: [4, [[0, 6, 4, 6], [2, 6, 2, 0]]],
  U: [4, [[0, 6, 0, 1, 1, 0, 3, 0, 4, 1, 4, 6]]], V: [4, [[0, 6, 2, 0, 4, 6]]], W: [5, [[0, 6, 1.2, 0, 2.5, 4, 3.8, 0, 5, 6]]], X: [4, [[0, 0, 4, 6], [0, 6, 4, 0]]], Y: [4, [[0, 6, 2, 3, 4, 6], [2, 3, 2, 0]]], Z: [4, [[0, 6, 4, 6, 0, 0, 4, 0]]],
  0: [4, [O]], 1: [3, [[0.5, 4.6, 1.8, 6, 1.8, 0], [0.5, 0, 3, 0]]], 2: [4, [[0, 5, 1, 6, 3, 6, 4, 5, 4, 4, 0, 0, 4, 0]]], 3: [4, [[0, 5, 1, 6, 3, 6, 4, 5, 4, 4, 3, 3, 1.5, 3], [3, 3, 4, 2, 4, 1, 3, 0, 1, 0, 0, 1]]],
  4: [4, [[3, 0, 3, 6, 0, 2, 4, 2]]], 5: [4, [[4, 6, 0, 6, 0, 3.5, 3, 3.5, 4, 2.5, 4, 1, 3, 0, 1, 0, 0, 1]]], 6: [4, [[4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0, 3, 0, 4, 1, 4, 2.5, 3, 3.5, 0, 3.5]]],
  7: [4, [[0, 6, 4, 6, 1.5, 0]]], 8: [4, [[1, 3, 0, 4, 0, 5, 1, 6, 3, 6, 4, 5, 4, 4, 3, 3, 1, 3, 0, 2, 0, 1, 1, 0, 3, 0, 4, 1, 4, 2, 3, 3]]], 9: [4, [[0, 1, 1, 0, 3, 0, 4, 1, 4, 5, 3, 6, 1, 6, 0, 5, 0, 3.5, 1, 2.5, 4, 2.5]]],
  $: [4, [S, [2, -0.7, 2, 6.7]]], '!': [1.2, [[0.6, 6, 0.6, 2], [0.6, 0.5, 0.6, 0]]], '-': [3, [[0.3, 3, 2.7, 3]]], '.': [1, [[0.5, 0.5, 0.5, 0]]], '/': [3.4, [[0, 0, 3.4, 6]]],
  '&': [4.4, [[4.4, 0, 1, 4.5, 1, 5.4, 2, 6, 3, 5.4, 3, 4.5, 0, 2, 0, 1, 1, 0, 2.2, 0, 4.4, 2.4]]], ' ': [2.4, []],
  // pictograms, written {name} inside the text
  '{mug}': [5.6, [[0, 0, 0, 4.8, 4, 4.8, 4, 0, 0, 0], [4, 3.9, 5.6, 3.9, 5.6, 1.3, 4, 1.3], [0, 5.3, 1, 6.2, 2, 5.4, 3, 6.2, 4, 5.3]]], '{glass}': [5, [[0, 6, 2.5, 3, 5, 6, 0, 6], [2.5, 3, 2.5, 0], [1, 0, 4, 0]]],
  '{bottle}': [2.6, [[0, 0, 0, 3.5, 0.8, 4.6, 0.8, 6, 1.8, 6, 1.8, 4.6, 2.6, 3.5, 2.6, 0, 0, 0]]], '{burger}': [6, [[0, 3.7, 0.6, 5.2, 2, 6, 4, 6, 5.4, 5.2, 6, 3.7, 0, 3.7], [0, 2.7, 6, 2.7], [0, 1.7, 0.6, 0.5, 1.4, 0, 4.6, 0, 5.4, 0.5, 6, 1.7, 0, 1.7]]],
  '{arrow}': [5, [[0, 3, 5, 3], [3, 5, 5, 3, 3, 1]]], '{star}': [6, [star]], '{bolt}': [4.5, [[3, 6, 0.5, 2.8, 2.6, 2.8, 1.2, 0, 4.5, 3.6, 2.4, 3.6, 3, 6]]], '{drop}': [4, [[2, 6, 0.3, 2.6, 0, 1.6, 0.6, 0.5, 2, 0, 3.4, 0.5, 4, 1.6, 3.7, 2.6, 2, 6]]],
};
/** Characters and {pictograms} the neon generator can draw; anything else is skipped. */
export const NEON_GLYPHS = Object.keys(GLYPHS);
function tokens(text: string): string[] { const out: string[] = []; for (const m of String(text ?? '').toUpperCase().matchAll(/\{[A-Z]+\}|./gs)) { const k = m[0].startsWith('{') ? m[0].toLowerCase() : m[0]; if (GLYPHS[k] && out.length < 40) out.push(k); } return out; } // 40 glyphs is a long shopfront; more is a typo or an attack on the triangle budget

/** Round every corner of a polyline the way glass tube is bent. Returns x,y pairs; `closed` loops round the join too. */
function bend(p: number[], rad: number, sub: number): { pts: number[]; closed: boolean } {
  const n = p.length / 2, closed = n > 3 && Math.abs(p[0] - p[2 * n - 2]) < 1e-6 && Math.abs(p[1] - p[2 * n - 1]) < 1e-6, m = closed ? n - 1 : n, out: number[] = [];
  for (let i = 0; i < m; i++) {
    const x = p[2 * i], y = p[2 * i + 1]; if (!closed && (i === 0 || i === m - 1)) { out.push(x, y); continue; }
    const a = ((i - 1 + m) % m) * 2, c = ((i + 1) % m) * 2; let ix = p[a] - x, iy = p[a + 1] - y, ox = p[c] - x, oy = p[c + 1] - y; const il = Math.hypot(ix, iy) || 1, ol = Math.hypot(ox, oy) || 1; ix /= il; iy /= il; ox /= ol; oy /= ol;
    const d = Math.min(rad, il * 0.45, ol * 0.45), ax = x + ix * d, ay = y + iy * d, bx = x + ox * d, by = y + oy * d;
    for (let k = 0; k <= sub; k++) { const t = k / sub, u = 1 - t; out.push(u * u * ax + 2 * u * t * x + t * t * bx, u * u * ay + 2 * u * t * y + t * t * by); }
  }
  return { pts: out, closed };
}
/** A round tube along a flat polyline in the XY plane (z = 0). Open tubes get a fan cap at each end. */
function tubeGeometry(pts: number[], closed: boolean, r: number, radial: number): THREE.BufferGeometry {
  const n = pts.length / 2, pos: number[] = [], nrm: number[] = [], idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = closed ? ((i - 1 + n) % n) : Math.max(0, i - 1), c = closed ? (i + 1) % n : Math.min(n - 1, i + 1); let tx = pts[2 * c] - pts[2 * a], ty = pts[2 * c + 1] - pts[2 * a + 1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    for (let k = 0; k < radial; k++) { const ang = (k / radial) * PI * 2, cs = Math.cos(ang), sn = Math.sin(ang), nx = -ty * cs, ny = tx * cs; pos.push(pts[2 * i] + nx * r, pts[2 * i + 1] + ny * r, sn * r); nrm.push(nx, ny, sn); }
  }
  const segs = closed ? n : n - 1; for (let i = 0; i < segs; i++) { const a = i * radial, b = ((i + 1) % n) * radial; for (let k = 0; k < radial; k++) { const k2 = (k + 1) % radial; idx.push(a + k, b + k2, b + k, a + k, a + k2, b + k2); } }
  if (!closed) for (const [i, dir] of [[0, -1], [n - 1, 1]]) { const c = pos.length / 3, j = i === 0 ? 1 : n - 2; let tx = (pts[2 * i] - pts[2 * j]), ty = (pts[2 * i + 1] - pts[2 * j + 1]); const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    pos.push(pts[2 * i] + tx * r * 0.6, pts[2 * i + 1] + ty * r * 0.6, 0); nrm.push(tx, ty, 0); for (let k = 0; k < radial; k++) { const k2 = (k + 1) % radial; if (dir > 0) idx.push(i * radial + k, i * radial + k2, c); else idx.push(i * radial + k2, i * radial + k, c); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setIndex(idx); return g;
}

export interface NeonOpts { text?: string; color?: number; accent?: number; size?: number; flicker?: number; broken?: number; plate?: boolean; detail?: number; seed?: number; scale?: number }
export type NeonState = number | { t?: number; on?: number };
const hash = (n: number) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
/**
 * Neon sign. `text` may mix letters, digits and {pictograms} (see NEON_GLYPHS); `size` is the letter height in metres;
 * `accent` colours the pictograms; `flicker` 0..1 goes from a steady hum to a tired, stuttering sign; `broken` is the
 * index of one glyph that is nearly dead. update(t) or update({ t, on }) drives the flicker (deterministic in t).
 * Anchors: light (hint: point light in the sign's colour). group.userData.width / height give the plate size.
 */
export function makeNeonSign(opts?: NeonOpts | null): Prop<NeonState> {
  const o = opts ?? {}, toks = tokens(o.text ?? 'OPEN'), size = num(o.size, 0.45, 0.05, 20), u = size / 6, color = num(o.color, 0xff3a5a, 0, 0xffffff), accent = num(o.accent, color, 0, 0xffffff), flicker = num(o.flicker, 0.15, 0, 1), seed = num(o.seed, 1);
  const sub = num(o.detail, 1, 0, 3) >= 1 ? 2 : 1, radial = num(o.detail, 1, 0, 3) >= 2 ? 7 : 5, r = size * 0.036, gap = 1.5, broken = Math.round(num(o.broken, -1));
  const b = new Builder('neon', false), main = ownGlow(color, GLOW.neon), k = b.own('tube', main); let acc: THREE.MeshStandardMaterial | null = null, dead: THREE.MeshStandardMaterial | null = null;
  let total = 0; for (const t of toks) total += GLYPHS[t][0] + gap; total = Math.max(0, total - gap);
  const margin = size * 0.38, W = total * u + margin * 2, Hh = size + margin * 2, segs: number[] = []; let x = -total * u / 2, gi = 0;
  b.place(0, 0, 0, 0, () => {
    for (const t of toks) {
      const [adv, strokes] = GLYPHS[t]; let cls = k;
      if (t !== ' ' && gi === broken) { dead ??= ownGlow(color, GLOW.neon); cls = b.own('dead', dead); } else if (t.startsWith('{') && accent !== color) { acc ??= ownGlow(accent, GLOW.neon); cls = b.own('accent', acc); }
      for (const s of strokes) { const { pts, closed } = bend(s, 0.9, sub); const w: number[] = []; for (let i = 0; i < pts.length; i += 2) w.push(x + pts[i] * u, (pts[i + 1] - 3) * u); for (let i = 0; i + 3 < w.length; i += 2) segs.push(w[i], w[i + 1], w[i + 2], w[i + 3]); b.add(cls, 0xffffff, tubeGeometry(w, closed, r, radial), 0, 0, size * 0.1); }
      if (t !== ' ') gi++; x += (adv + gap) * u;
    }
    if (o.plate !== false) {
      b.box('matte', 0x0e1014, W, Hh, size * 0.06, 0, 0, size * 0.03); for (const sy of [-1, 1]) b.box('metal', 0x3a4048, W + size * 0.04, size * 0.04, size * 0.09, 0, sy * (Hh / 2), size * 0.045); for (const sx of [-1, 1]) b.box('metal', 0x3a4048, size * 0.04, Hh, size * 0.09, sx * (W / 2), 0, size * 0.045);
      // glow spilled on the plate: a coarse grid whose opacity follows the distance to the nearest tube
      const nx = Math.max(2, Math.min(40, Math.round(W / (size * 0.22)))), ny = 6, reach = size * 0.42;
      b.add(b.own('spill', ownFade(color, 0.9)), 0xffffff, new THREE.PlaneGeometry(W * 0.98, Hh * 0.96, nx, ny), 0, 0, size * 0.062, 0, 0, 0, (px, py) => {
        let d = 1e9; for (let i = 0; i < segs.length; i += 4) { const ax = segs[i], ay = segs[i + 1], dx = segs[i + 2] - ax, dy = segs[i + 3] - ay, l2 = dx * dx + dy * dy || 1e-9, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)); d = Math.min(d, Math.hypot(px - ax - dx * t, py - ay - dy * t)); }
        return Math.pow(Math.max(0, 1 - d / reach), 1.6) * 0.55; });
    }
    b.anchor('light', 0, 0, size * 0.8, 0, { kind: 'point', color, intensity: 14 * size * Math.max(1, total * u), distance: 4 + size * 10 });
  }, num(o.scale, 1, 0.01, 1000));
  const spill = b.finish<NeonState>();
  const mats = spill.materials as THREE.MeshStandardMaterial[], spillMat = mats.find((m) => m.transparent) ?? null;
  spill.update = (s: NeonState) => {
    const t = num(typeof s === 'number' ? s : s?.t, 0), on = typeof s === 'number' ? 1 : num(s?.on, 1, 0, 1);
    const buzz = 1 - flicker * 0.1 * (0.5 + 0.5 * Math.sin(t * 117 + seed)), drop = hash(Math.floor(t * 11) + seed * 31) < flicker * 0.22 ? 0.3 + 0.4 * hash(Math.floor(t * 47) + seed) : 1, f = on * buzz * drop;
    main.emissiveIntensity = GLOW.neon * f; if (acc) acc.emissiveIntensity = GLOW.neon * f; if (spillMat) spillMat.emissiveIntensity = 0.9 * f;
    if (dead) dead.emissiveIntensity = GLOW.neon * on * (hash(Math.floor(t * 9) + seed * 7) < 0.3 ? 0.9 * hash(Math.floor(t * 31) + seed * 3) : 0.04);
    (spill.anchors.light.userData.light as LightHint).intensity = 14 * size * Math.max(1, total * u) * f;
  };
  spill.group.userData.width = W; spill.group.userData.height = Hh; spill.update(0); return spill;
}

// ---------------------------------------------------------------- fascia and awning
export interface FasciaOpts { width?: number; height?: number; text?: string; color?: number; bg?: number; awning?: boolean; awningDepth?: number; stripe?: number; scale?: number }
const css = (c: number) => '#' + (c & 0xffffff).toString(16).padStart(6, '0');
function fasciaTexture(text: string, W: number, Hh: number, color: number, bg: number): THREE.Texture | null {
  return shareTex(`fascia:${text}:${W.toFixed(2)}:${Hh.toFixed(2)}:${color}:${bg}`, () => {
    const h = 128, w = Math.max(128, Math.min(2048, Math.round((h * W) / Hh))), cv = canvas2d(w, h); if (!cv) return null; const { c, g } = cv;
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, css(bg)); gr.addColorStop(1, '#000000'); g.fillStyle = css(bg); g.fillRect(0, 0, w, h); g.globalAlpha = 0.35; g.fillStyle = gr; g.fillRect(0, 0, w, h); g.globalAlpha = 1;
    g.strokeStyle = '#0c0d10'; g.lineWidth = 10; g.strokeRect(0, 0, w, h); g.strokeStyle = css(color); g.lineWidth = 5; g.strokeRect(9, 9, w - 18, h - 18); // dark box edge, then the painted border
    g.font = `900 78px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = css(color); g.fillText(text, w / 2, h / 2 + 4, w - 60);
    return canvasTexture(c);
  });
}
/**
 * Lit shop sign box across a storefront `width` metres wide, lettered with `text`, optional striped awning below it.
 * Origin: bottom centre of the box, on the wall plane (z = 0); the sign sticks out toward +Z.
 * The lit face IS the front of the box (the box has no front of its own), so there is nothing for it to z-fight with.
 * Anchors: sign (face centre), light_0.. (downlights under the box, one about every 1.6 m, hint: warm spot).
 */
export function makeFascia(opts?: FasciaOpts | null): Prop {
  const o = opts ?? {}, W = num(o.width, 6, 0.8, 60), Hh = num(o.height, 0.7, 0.2, 4), text = String(o.text ?? 'SHOP').toUpperCase().slice(0, 28), color = num(o.color, 0xffe9b0, 0, 0xffffff), bg = num(o.bg, 0x7a1c1c, 0, 0xffffff);
  const b = new Builder('fascia'), tex = b.holdTexture(fasciaTexture(text, W, Hh, color, bg));
  const face = b.own('face', ownFace(tex, bg, GLOW.screen * 1.2), true);
  b.place(0, 0, 0, 0, () => {
    b.shell('metal', 0x24272c, W, Hh, 0.16, 0, Hh / 2, 0.08, '+z'); b.quad(face, 0xffffff, W, Hh, 0, Hh / 2, 0.16); b.anchor('sign', 0, Hh / 2, 0.17);
    const n = Math.max(1, Math.round(W / 1.6)); for (let i = 0; i < n; i++) { const x = -W / 2 + (W * (i + 0.5)) / n; b.box('metal', 0x24272c, 0.16, 0.05, 0.16, x, -0.025, 0.2); b.cyl(glow(0xffe2b0, GLOW.lamp), 0xffffff, 0.05, 0.05, 0.012, x, -0.054, 0.2, 8);
      b.anchor('light_' + i, x, -0.07, 0.2, 0, { kind: 'spot', color: 0xffe2b0, intensity: 150, distance: 7, angle: 0.9 }); }
    if (o.awning) { // sloped canvas in two colours, flat valance along the front edge, two stays
      const d = num(o.awningDepth, 1.1, 0.4, 4), drop = d * 0.42, sw = 0.45, ns = Math.max(1, Math.round(W / sw)), ang = Math.atan2(drop, d), len = Math.hypot(d, drop), c2 = num(o.stripe, 0xf2ece0, 0, 0xffffff);
      for (let i = 0; i < ns; i++) { const w = W / ns, x = -W / 2 + w * (i + 0.5), col = i % 2 ? c2 : bg; b.box('matte', col, w, 0.02, len, x, -0.12 - drop / 2, d / 2, ang); b.box('matte', col, w, 0.2, 0.015, x, -0.12 - drop - 0.09, d); }
      for (const sx of [-1, 1]) b.cyl('metal', 0x24272c, 0.012, 0.012, len, sx * (W / 2 - 0.02), -0.14 - drop / 2, d / 2, 5, H + ang);
    }
  }, num(o.scale, 1, 0.01, 1000));
  const p = b.finish(); p.group.userData.width = W; p.group.userData.height = Hh; return p;
}

// ---------------------------------------------------------------- streetlamps
export interface LampOpts { style?: 'post' | 'arm'; height?: number; color?: number; on?: number; fake?: boolean; flicker?: number; seed?: number; scale?: number }
export interface LampState { t?: number; on?: number; fake?: boolean }
type LampStyle = 'post' | 'arm';
const CONE = 0.5; // emissive strength of the stand-in light cone
const lampStyle = (o: LampOpts | null | undefined): LampStyle => (o?.style === 'arm' ? 'arm' : 'post'), lampHeight = (o: LampOpts | null | undefined, st: LampStyle) => num(o?.height, st === 'arm' ? 8 : 4.2, 2, 30), lampColor = (o: LampOpts | null | undefined, st: LampStyle) => num(o?.color, st === 'arm' ? 0xffe2b8 : 0xffb86a, 0, 0xffffff);
/** How much of a failing lamp's light is left at time t (1 = steady). Deterministic in t. */
const lampFlicker = (flicker: number, seed: number, t: number) => (flicker > 0 && hash(Math.floor(t * 14) + seed * 13) < flicker * 0.5 ? 0.15 + 0.5 * hash(Math.floor(t * 53) + seed) : 1);
/** One lamp's geometry into `b`: ironwork in the shared metal class, head / cone / pool in the three classes given. Returns the hint for the real light. */
function lampParts(b: Builder, style: LampStyle, hgt: number, color: number, kh: string, kc: string, kp: string): LightHint {
  let lx = 0, ly = 0, lz = 0, pr = 0, hint: LightHint;
  if (style === 'post') {
    const IRON = 0x1c1e22, top = hgt - 0.62;
    b.cyl('metal', IRON, 0.15, 0.2, 0.12, 0, 0.06, 0, 8); b.cyl('metal', IRON, 0.1, 0.14, 0.5, 0, 0.37, 0, 8); b.cyl('metal', IRON, 0.12, 0.12, 0.05, 0, 0.645, 0, 8);
    b.cyl('metal', IRON, 0.055, 0.075, top - 0.67, 0, 0.67 + (top - 0.67) / 2, 0, 8); b.cyl('metal', IRON, 0.09, 0.07, 0.06, 0, top - 0.3, 0, 8); b.cyl('metal', IRON, 0.11, 0.06, 0.08, 0, top - 0.02, 0, 8);
    b.cyl(kh, 0xffffff, 0.15, 0.1, 0.36, 0, top + 0.2, 0, 6); for (let i = 0; i < 6; i++) { const a = (i / 6) * PI * 2 + PI / 6; b.box('metal', IRON, 0.014, 0.37, 0.014, Math.cos(a) * 0.132, top + 0.2, Math.sin(a) * 0.132, 0, -a, -0.135); } // lantern glass and its cage
    b.cyl('metal', IRON, 0.02, 0.2, 0.15, 0, top + 0.455, 0, 6); b.cyl('metal', IRON, 0.16, 0.17, 0.03, 0, top + 0.39, 0, 6); b.ball('metal', IRON, 0.03, 0, top + 0.56, 0, 1, 1.4, 1, 6);
    lx = 0; ly = top + 0.2; lz = 0; pr = hgt * 0.95; hint = { kind: 'point', color, intensity: 420, distance: hgt * 4.5 };
  } else {
    const GREY = 0x6a7078, reach = Math.min(2.4, hgt * 0.28);
    b.cyl('metal', GREY, 0.14, 0.16, 0.25, 0, 0.125, 0, 8); b.cyl('metal', GREY, 0.065, 0.1, hgt - 0.5, 0, 0.25 + (hgt - 0.5) / 2, 0, 8);
    b.tube('metal', GREY, [0, hgt - 0.3, 0, 0, hgt + 0.05, reach * 0.18, 0, hgt + 0.16, reach * 0.6, 0, hgt + 0.1, reach], 0.045, 8, 5);
    b.box('metal', 0x50565e, 0.26, 0.09, 0.62, 0, hgt + 0.08, reach + 0.26, 0.06); b.box(kh, 0xffffff, 0.2, 0.02, 0.46, 0, hgt + 0.025, reach + 0.27, 0.06);
    lx = 0; ly = hgt + 0.02; lz = reach + 0.27; pr = hgt * 0.75; hint = { kind: 'spot', color, intensity: 2600, distance: hgt * 4, angle: 1.05 };
  }
  // stand-ins for real light: one additive cone whose material fades it out toward its silhouette (softEdge), brightest
  // under the head and gone at the ground, and a soft pool on the ground
  b.add(kc, 0xffffff, new THREE.CylinderGeometry(0.12, pr * 0.8, ly, 16, 3, true), lx, ly / 2, lz, 0, 0, 0, (_x, y) => Math.pow(y / ly + 0.5, 1.8));
  b.add(kp, 0xffffff, new THREE.RingGeometry(0.001, pr, 20, 4), lx, 0.012, lz, -H, 0, 0, (x, y) => Math.pow(Math.max(0, 1 - Math.hypot(x, y) / pr), 1.7) * 0.85);
  b.anchor('lamp', lx, ly - 0.05, lz, 0, hint); b.anchor('pool', lx, 0, lz); return hint;
}
/**
 * Streetlamp. style 'post': a black cast-iron post-top lantern for sidewalks (about 4.2 m). style 'arm': a tall grey
 * roadway mast with an LED head on an arm reaching toward +Z (about 8 m).
 * update({ on, t, fake }): `on` 0..1 dims everything, `fake: false` hides the stand-in light cone and ground pool
 * (do that once a real light sits on the `lamp` anchor). `flicker` > 0 makes a failing lamp (needs t).
 * Anchors: lamp (hint: the real light), pool (centre of the lit patch on the ground).
 * Four draw calls each: for more than a few lamps use makeStreetlampField.
 */
export function makeStreetlamp(o?: LampOpts | null): Prop<LampState> {
  const style = lampStyle(o), hgt = lampHeight(o, style), color = lampColor(o, style), flicker = num(o?.flicker, 0, 0, 1), seed = num(o?.seed, 1);
  const b = new Builder('lamp_' + style), head = ownGlow(color, GLOW.lamp), cone = softEdge(ownAdd(color, CONE)), pool = ownFade(color, 0.55), kh = b.own('head', head), kc = b.own('cone', cone), kp = b.own('pool', pool);
  const st = { on: num(o?.on, 1, 0, 1), fake: o?.fake !== false, t: 0 }; let hint!: LightHint;
  b.place(0, 0, 0, 0, () => { hint = lampParts(b, style, hgt, color, kh, kc, kp); }, num(o?.scale, 1, 0.01, 1000));
  const base = hint.intensity;
  const p = b.finish<LampState>((u) => {
    if (u) { st.on = num(u.on, st.on, 0, 1); st.t = num(u.t, st.t); if (u.fake !== undefined) st.fake = !!u.fake; }
    const f = st.on * lampFlicker(flicker, seed, st.t);
    head.emissiveIntensity = GLOW.lamp * f; cone.emissiveIntensity = CONE * f; pool.emissiveIntensity = 0.55 * f; cone.visible = pool.visible = st.fake && f > 0; hint.intensity = base * f;
  });
  p.update!({}); return p;
}

export interface LampFieldOpts { style?: 'post' | 'arm'; height?: number; color?: number; max?: number; fake?: boolean }
/**
 * Every lamp of one style on the map in FOUR draw calls: one InstancedMesh each for the ironwork, the lit heads, the
 * stand-in cones and the ground pools (thirty single lamps are 120). Make one field per style.
 *   add(x, y, z, ry, { flicker, seed, on }) -> index; anchors lamp_<i> (with the LightHint for a real light) and pool_<i>
 *   setOn(i, on)   a lamp shot out or switched off: its lit parts are not drawn and its hint goes to 0
 *   update(t) or update({ t, on, fake })   `on` 0..1 dims the whole street, `fake: false` hides cones and pools;
 *                  failing lamps (flicker > 0) blink. Allocates nothing; matrices are rewritten only for a lamp
 *                  whose state changed this frame.
 * Instanced lamps cast no shadow (a 4 m post under its own light has none worth a shadow pass).
 */
export function makeStreetlampField(o?: LampFieldOpts | null) {
  const style = lampStyle(o), max = Math.round(num(o?.max, 64, 1, 2048)), proto = makeStreetlamp({ style, height: lampHeight(o, style), color: lampColor(o, style), fake: o?.fake }), base = (proto.anchors.lamp.userData.light as LightHint), full = base.intensity;
  const group = new THREE.Group(); group.name = 'lamps_' + style; const anchors: Record<string, THREE.Object3D> = {};
  interface Part { im: THREE.InstancedMesh; lit: boolean; tris: number }
  const parts: Part[] = []; proto.group.traverse((n) => { const src = n as THREE.Mesh; if (!src.isMesh) return; const im = new THREE.InstancedMesh(src.geometry, src.material, max); im.count = 0; im.name = 'lamps:' + src.name; im.receiveShadow = src.receiveShadow; im.castShadow = false; group.add(im); parts.push({ im, lit: src.name !== 'metal', tris: src.geometry.index!.count / 3 }); });
  interface Lamp { x: number; y: number; z: number; ry: number; flicker: number; seed: number; on: boolean; lit: boolean; hint: LightHint }
  const lamps: Lamp[] = [], m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3(), sph = new THREE.Sphere(); let dirty = true, dead = false, gOn = 1, time = 0;
  const matrix = (l: Lamp, shown: boolean) => m.compose(p.set(l.x, l.y, l.z), q.setFromEuler(e.set(0, l.ry, 0)), shown ? sc.set(1, 1, 1) : sc.set(0, 0, 0));
  const write = (i: number) => { const l = lamps[i]; for (let k = 0; k < parts.length; k++) { const part = parts[k]; part.im.setMatrixAt(i, matrix(l, !part.lit || l.lit)); part.im.instanceMatrix.needsUpdate = true; } };
  const field = {
    group, materials: proto.materials, anchors, tris: 0, draws: 0, style, hint: base,
    get count() { return lamps.length; },
    /** Stand a lamp at a world position, turned `ry` (an 'arm' lamp reaches toward its +Z). Returns its index, or -1 when the field is full. */
    add(x: number, y: number, z: number, ry = 0, lo?: { flicker?: number; seed?: number; on?: boolean } | null): number {
      if (lamps.length >= max) return -1; const i = lamps.length, hint: LightHint = { ...base, intensity: full };
      const l: Lamp = { x: num(x, 0), y: num(y, 0), z: num(z, 0), ry: num(ry, 0), flicker: num(lo?.flicker, 0, 0, 1), seed: num(lo?.seed, i + 1), on: lo?.on !== false, lit: lo?.on !== false, hint }; lamps.push(l);
      for (const [name, src] of [['lamp_' + i, proto.anchors.lamp], ['pool_' + i, proto.anchors.pool]] as const) { const a = new THREE.Object3D(); a.name = name; a.position.copy(src.position).applyMatrix4(matrix(l, true)); a.rotation.y = l.ry; if (src === proto.anchors.lamp) a.userData.light = hint; anchors[name] = a; group.add(a); }
      write(i); dirty = true; return i;
    },
    setOn(i: number, on: boolean) { const l = lamps[i]; if (l) l.on = !!on; },
    update(s?: number | LampState | null) {
      const u = s !== null && typeof s === 'object' ? s : null; time = num(typeof s === 'number' ? s : u?.t, time); gOn = num(u?.on, gOn, 0, 1); proto.update!({ on: gOn, fake: u?.fake });
      for (let i = 0; i < lamps.length; i++) { const l = lamps[i], f = l.on ? lampFlicker(l.flicker, l.seed, time) : 0, lit = f >= 1; l.hint.intensity = full * gOn * f; if (lit !== l.lit) { l.lit = lit; write(i); } }
      let tris = 0, draws = 0;
      for (let k = 0; k < parts.length; k++) { const part = parts[k], im = part.im;
        if (dirty) { im.count = lamps.length; im.boundingSphere ??= new THREE.Sphere(); im.boundingSphere.makeEmpty(); if (!im.geometry.boundingSphere) im.geometry.computeBoundingSphere(); for (const l of lamps) im.boundingSphere.union(sph.copy(im.geometry.boundingSphere!).applyMatrix4(matrix(l, true))); } // bounds from the lamps as if all lit: a dark one coming back on must not be culled
        im.visible = lamps.length > 0; if (im.visible && (im.material as THREE.Material).visible) { draws++; tris += lamps.length * part.tris; } }
      dirty = false; field.tris = tris; field.draws = draws;
    },
    dispose() { if (dead) return; dead = true; group.removeFromParent(); for (const part of parts) part.im.dispose(); proto.dispose(); },
  };
  field.update(0); return field;
}
export type StreetlampField = ReturnType<typeof makeStreetlampField>;
