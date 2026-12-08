/**
 * The clay figure: a stocky little person with a big pear-shaped head, bead eyes under heavy brows, a knitted hat
 * with a rolled brim, a padded jacket in the player's colour, baggy dark trousers with thigh pockets, big boots,
 * mitten hands and a small pack with a bedroll (the camera spends the match behind them, so the back has to read).
 *
 * It is authored in the skeleton's rest pose (rig/skeleton.ts: height 1, facing -Z, arms hanging) out of overlapping
 * rounded lumps, and every vertex is tied to one or two bones, so the whole body is ONE skinned mesh: one draw call
 * however it is posed. A set of rigid segments would have been as cheap to animate but costs a draw call per segment
 * and leaves gaps or hard seams at elbows, knees and the waist when they bend; soft clay wants the blend.
 *
 * The geometry is built once and shared; each character only gets its own colour attribute.
 */
import * as THREE from 'three';
import { J } from './rig/skeleton';
import { Sculpt, SkinFn, rbox, xf } from './clay';

/** what each vertex is made of: decides its colour */
const enum T { skin, jacket, hat, brim, trousers, pocket, boots, sole, pack, roll, strap, dark, brow, trim, nose }
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const rigid = (b: number): SkinFn => (_x, _y, _z, o) => { o[0] = b; o[1] = b; o[2] = 0; };
/** A chain of bones down the body: bones[0] is the highest, joints[i] is the height of the joint between bones[i] and bones[i + 1], w the half-width of the blend. */
const chain = (bones: number[], joints: number[], w: number): SkinFn => (_x, y, _z, o) => {
  for (let i = 0; i < joints.length; i++) {
    if (y >= joints[i] + w) { o[0] = o[1] = bones[i]; o[2] = 0; return; }
    if (y > joints[i] - w) { o[0] = bones[i]; o[1] = bones[i + 1]; o[2] = smooth((joints[i] + w - y) / (2 * w)); return; }
  }
  o[0] = o[1] = bones[bones.length - 1]; o[2] = 0;
};
const sph = (r: number, ws = 12, hs = 9) => new THREE.SphereGeometry(r, ws, hs);
const cap = (r: number, len: number, cs = 4, rs = 11) => new THREE.CapsuleGeometry(r, len, cs, rs);
/** a ring lying flat (around the Y axis) */
const ring = (R: number, r: number, seg = 18) => new THREE.TorusGeometry(R, r, 6, seg).rotateX(Math.PI / 2);

let base: THREE.BufferGeometry | null = null;
function build(): THREE.BufferGeometry {
  const s = new Sculpt(), LUMP = 0.0042;
  const torso = chain([J.chest, J.spine, J.pelvis], [0.56, 0.47], 0.04), neck = chain([J.head, J.neck, J.chest], [0.715, 0.68], 0.015), head = rigid(J.head), chest = rigid(J.chest);

  // ---- trunk: a soft barrel, a little flat front to back, belly forward
  const profile = [[0.001, 0.335], [0.06, 0.34], [0.115, 0.365], [0.14, 0.41], [0.143, 0.45], [0.136, 0.5], [0.138, 0.56], [0.142, 0.61], [0.13, 0.655], [0.095, 0.69], [0.05, 0.705], [0.001, 0.708]].map(([r, y]) => new THREE.Vector2(r, y));
  const trunk = new THREE.LatheGeometry(profile, 20);
  s.add(trunk, xf(0, 0, 0, 1, 1, 0.86), 0, { tag: (_x, y) => (y < 0.432 ? T.trousers : T.jacket), skin: torso, lump: LUMP }); // one piece, two clays: the hem roll hides the join
  s.add(sph(0.1), xf(0, 0.475, -0.045, 1.15, 1, 0.9), 0, { tag: T.jacket, skin: torso, lump: LUMP }); // belly
  s.add(ring(0.141, 0.017), xf(0, 0.437, 0, 1, 1, 0.86), 0, { tag: T.trim, skin: torso }); // jacket hem
  s.add(rbox(0.012, 0.21, 0.012, 0.004), xf(0, 0.565, -0.1215), 0, { tag: T.dark, skin: torso }); // zip
  s.add(ring(0.073, 0.024, 16), xf(0, 0.694, 0.004, 1, 1, 1, 0.12), 0, { tag: T.trim, skin: chest }); // collar
  s.add(cap(0.058, 0.03), xf(0, 0.705, 0), 0, { tag: T.skin, skin: neck });

  // ---- head: big, widest at the jaw
  const skull = sph(1, 20, 14), sp = skull.attributes.position; // a pear: the lower half swells out into cheeks and jaw
  for (let i = 0; i < sp.count; i++) { const y = sp.getY(i), k = y < 0 ? Math.sin(Math.PI * Math.min(1, -y * 1.15)) : 0; sp.setX(i, sp.getX(i) * (1 + 0.17 * k)); sp.setZ(i, sp.getZ(i) * (1 + 0.07 * k)); }
  s.add(skull, xf(0, 0.835, -0.004, 0.15, 0.14, 0.144), 0, { tag: T.skin, skin: head, lump: LUMP });
  s.add(sph(0.024, 8, 6), xf(0, 0.812, -0.15, 1, 0.9, 1), 0, { tag: T.nose, skin: head });
  s.add(cap(0.0075, 0.04, 2, 6).rotateZ(Math.PI / 2), xf(0.006, 0.768, -0.148, 1, 1, 1, 0, 0, 0.09), 0, { tag: T.dark, skin: head }); // mouth: short, level, a touch lopsided
  for (const sx of [-1, 1]) {
    s.add(sph(0.017, 8, 6), xf(0.054 * sx, 0.842, -0.134, 1, 1.15, 0.6), 0, { tag: T.dark, skin: head }); // bead eye
    s.add(cap(0.0095, 0.04, 2, 6).rotateZ(Math.PI / 2), xf(0.057 * sx, 0.873, -0.131, 1, 1, 1, 0, -0.25 * sx, 0.22 * sx), 0, { tag: T.brow, skin: head }); // brow, low towards the nose
    s.add(sph(0.03, 8, 6), xf(0.152 * sx, 0.822, 0.006, 0.5, 1, 0.8), 0, { tag: T.skin, skin: head }); // ear
  }
  // ---- knitted hat: dome, rolled brim (lower at the back), nub
  s.add(new THREE.SphereGeometry(1, 20, 7, 0, Math.PI * 2, 0, Math.PI * 0.56), xf(0, 0.884, 0.002, 0.153, 0.101, 0.151, 0.12), 0, { tag: T.hat, skin: head, lump: LUMP });
  s.add(ring(0.143, 0.023, 22), xf(0, 0.895, 0.002, 1, 1, 0.98, 0.12), 0, { tag: T.brim, skin: head, lump: 0.002 });
  s.add(sph(0.021, 8, 6), xf(0, 0.981, 0.014), 0, { tag: T.brim, skin: head });

  for (const sx of [-1, 1]) {
    const L = sx < 0, X = 0.18 * sx, HX = 0.085 * sx;
    // ---- arm: padded sleeve, cuff, mitten with a thumb
    const arm = chain([L ? J.upperarm_l : J.upperarm_r, L ? J.forearm_l : J.forearm_r, L ? J.hand_l : J.hand_r], [0.485, 0.335], 0.03), hand = rigid(L ? J.hand_l : J.hand_r);
    s.add(sph(0.066, 12, 8), xf(0.172 * sx, 0.642, 0, 1, 0.95, 1), 0, { tag: T.jacket, skin: rigid(L ? J.clavicle_l : J.clavicle_r), lump: LUMP }); // shoulder pad: centred on the joint, so it never opens up
    s.add(cap(0.052, 0.14), xf(X, 0.565, 0), 0, { tag: T.jacket, skin: arm, lump: LUMP });
    s.add(cap(0.047, 0.11), xf(X, 0.41, 0), 0, { tag: T.jacket, skin: arm, lump: LUMP });
    s.add(ring(0.045, 0.014, 12), xf(X, 0.347, 0), 0, { tag: T.trim, skin: arm });
    s.add(sph(0.045, 12, 8), xf(X, 0.288, -0.004, 0.82, 1.15, 1), 0, { tag: T.skin, skin: hand, lump: 0.002 });
    s.add(sph(0.019, 8, 6), xf(X - 0.012 * sx, 0.306, -0.04, 1, 1.3, 1), 0, { tag: T.skin, skin: hand });
    // ---- leg: baggy trouser, pocket on the thigh, boot with a thick sole
    const leg = chain([J.pelvis, L ? J.thigh_l : J.thigh_r, L ? J.shin_l : J.shin_r, L ? J.foot_l : J.foot_r], [0.41, 0.23, 0.07], 0.03), foot = rigid(L ? J.foot_l : J.foot_r), shin = rigid(L ? J.shin_l : J.shin_r);
    s.add(cap(0.066, 0.1), xf(HX, 0.315, 0), 0, { tag: T.trousers, skin: leg, lump: LUMP });
    s.add(cap(0.057, 0.09), xf(HX, 0.15, 0), 0, { tag: T.trousers, skin: leg, lump: LUMP });
    s.add(rbox(0.03, 0.062, 0.072, 0.012), xf(HX + 0.064 * sx, 0.31, -0.004), 0, { tag: T.pocket, skin: rigid(L ? J.thigh_l : J.thigh_r) });
    s.add(cap(0.06, 0.03), xf(HX, 0.1, 0.002), 0, { tag: T.boots, skin: chain([L ? J.shin_l : J.shin_r, L ? J.foot_l : J.foot_r], [0.07], 0.025) }); // boot shaft
    s.add(ring(0.058, 0.012, 12), xf(HX, 0.137, 0.002), 0, { tag: T.sole, skin: shin });
    s.add(rbox(0.092, 0.07, 0.185, 0.032), xf(HX, 0.046, -0.04), 0, { tag: T.boots, skin: foot, lump: 0.002 });
    s.add(sph(0.046, 10, 6), xf(HX, 0.047, -0.094, 1, 0.82, 1.1), 0, { tag: T.boots, skin: foot }); // toe cap
    s.add(rbox(0.1, 0.022, 0.2, 0.01), xf(HX, 0.011, -0.04), 0, { tag: T.sole, skin: foot });
    // ---- pack strap round the shoulder
    s.add(new THREE.TorusGeometry(0.105, 0.012, 5, 18).rotateY(Math.PI / 2), xf(0.078 * sx, 0.6, 0.012, 1, 0.98, 1.18), 0, { tag: T.strap, skin: chest });
  }
  // ---- pack and bedroll
  s.add(rbox(0.19, 0.2, 0.09, 0.036), xf(0, 0.562, 0.148), 0, { tag: T.pack, skin: chest, lump: 0.003 });
  s.add(rbox(0.15, 0.07, 0.03, 0.012), xf(0, 0.6, 0.196), 0, { tag: T.strap, skin: chest }); // flap
  s.add(cap(0.031, 0.13, 3, 8).rotateZ(Math.PI / 2), xf(0, 0.688, 0.142), 0, { tag: T.roll, skin: chest, lump: 0.002 });
  return s.build();
}

/** how many triangles the body has (for budgets and the viewer's read-out) */
export function bodyTriangles(): number { base ??= build(); return base.index!.count / 3; }

const _c = new THREE.Color(), _w = new THREE.Color(0xffffff);
/** The palette for one player: the jacket, hat and trims carry the player's colour, the rest is the same on everyone. */
function palette(color: number): THREE.Color[] {
  const c = new THREE.Color(color), k = (hex: number) => new THREE.Color(hex), out: THREE.Color[] = [];
  out[T.skin] = k(0xd9a67e); out[T.nose] = k(0xcd8f6e); out[T.jacket] = c.clone(); out[T.hat] = c.clone().multiplyScalar(0.7); out[T.brim] = c.clone().lerp(_w, 0.5); out[T.trim] = c.clone().lerp(_w, 0.24);
  out[T.trousers] = k(0x3b4150); out[T.pocket] = k(0x4a5163); out[T.boots] = k(0x2b2422); out[T.sole] = k(0x9a917f); out[T.pack] = k(0x5b5f45); out[T.roll] = k(0xb9a37c); out[T.strap] = k(0x2e2a26);
  out[T.dark] = k(0x17130f); out[T.brow] = k(0x4b3627);
  return out;
}
/**
 * A body geometry for one character: shares positions, normals, weights and indices with every other character and
 * owns only its colours. Dispose it with the character; the shared buffers are re-uploaded if someone still needs them.
 */
export function makeBodyGeometry(color: number): THREE.BufferGeometry {
  base ??= build();
  const g = new THREE.BufferGeometry(); for (const n of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) g.setAttribute(n, base.attributes[n]); g.setIndex(base.index);
  const tags = base.userData.tags as Uint8Array, pos = base.attributes.position, pal = palette(color), col = new Float32Array(tags.length * 3);
  for (let i = 0; i < tags.length; i++) {
    // mottled like hand-mixed clay: big slow patches and a faint grain
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), shade = 1 + 0.07 * Math.sin(x * 31 + y * 17) * Math.sin(y * 23 - z * 29) + 0.035 * Math.sin(x * 91 + z * 77 + y * 53);
    _c.copy(pal[tags[i]]).multiplyScalar(shade); col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.5, 0), 1.4); g.boundingBox = new THREE.Box3(new THREE.Vector3(-1.2, -0.6, -1.2), new THREE.Vector3(1.2, 1.6, 1.2)); // generous: the pose moves the vertices, not the geometry
  return g;
}
