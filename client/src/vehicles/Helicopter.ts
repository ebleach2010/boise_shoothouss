/**
 * The helicopter (very rare deployable): an original light utility type. Pod-and-boom fuselage on skids, a
 * three-blade main rotor, a two-blade tail rotor on the left of a swept fin, and a chin turret under the nose.
 *
 * Two seats side by side: seat 0 the pilot (left), seat 1 the gunner (right), who aims the turret on its own with
 * setGun(yaw, pitch) - angles in the AIRFRAME's frame, the same convention as a player's aim (yaw 0 = nose,
 * positive to the left; pitch positive up), clamped to dims.gun. The `muzzle` anchor rides the barrel.
 * setRotor(spool) spins both rotors from tick(dt); as they come up to speed the solid blades fade into a blurred
 * disc. setRotorTilt leans the disc the way the cyclic pushes it. setInstruments feeds the panel in front of the
 * pilot (a canvas redrawn at most ten times a second; `camera_cockpit` is where a first-person camera sits).
 * setCrashed breaks the tail boom and bends the blades.
 * The tail rotor and the fin stand wholly BEHIND the main rotor's disc (dims.rotor.tailHub is derived from the rotor
 * radius), so the disc can lean any way without meeting them. With the skids on the ground the gun cannot be pointed
 * into it: the drawn pitch stops at dims.gun.pitchMinLanded until setGroundClearance / setInstruments say it is flying.
 * Lights: `head` is the searchlight under the nose, `sign` the navigation lights and the red beacon, `interior`
 * the cabin dome; the instrument lighting follows whichever of sign / interior is on.
 */
import * as THREE from 'three';
import { SURF, Sculpt, V3, keyed, smooth, xf } from './sculpt';
import { HELI_DIMS, HELI_SHAPE, VehicleDims, VehicleKind } from './dims';
import { Deform, PartPose, VehicleBase, clamp, dent, fin } from './view';

const L = { navL: 0, navR: 1, navT: 2, beacon: 3, search: 4, dome: 5 } as const;
const T = { tail: 1 } as const;
const NR = 9; // points round half a fuselage section, belly centre line to roof centre line
const UPPER = 0xe6e2d6, BAND = 0xd8531c, BELLY = 0x2a2e33, DARK = 0x17191c, STEEL = 0x6d7278, CHROME = 0xc9ced4;

function buildHeli(d: VehicleDims) {
  const B = new Sculpt(), G = new Sculpt(), R = new Sculpt(), TR = new Sculpt(), GUN = new Sculpt(), K = new Sculpt(); const rot = d.rotor!, gun = d.gun!, sk = d.skids!;
  // The tail is hung from the tail rotor hub, which dims puts a blade length and a gap behind the main disc: `e` is how
  // far that moves everything aft of the cabin compared with the short boom this was first drawn with.
  const tz = rot.tailHub[2], e = tz - 5.35, n0 = HELI_SHAPE.nose, zb = 3.0 + (2.5 + e) * 0.48, zt = tz - 0.15, ze = tz + 0.15; // boom: mid station, last full section, tip
  // ---- fuselage: superellipse sections lofted nose to tail
  const A = keyed([[n0, 0.02], [-3.15, 0.3], [-2.9, 0.56], [-2.5, 0.77], [-2.0, 0.88], [-1.7, 0.9], [0.6, 0.9], [1.2, 0.7], [1.9, 0.36], [3.0, 0.24], [zb, 0.17], [zt, 0.12], [ze, 0.03]]);
  const Bh = keyed([[n0, 0.02], [-3.15, 0.3], [-2.9, 0.52], [-2.5, 0.68], [-2.0, 0.76], [-1.7, 0.78], [0.6, 0.78], [1.2, 0.6], [1.9, 0.36], [3.0, 0.25], [zb, 0.18], [zt, 0.13], [ze, 0.03]]);
  const CY = keyed([[n0, 1.12], [-3.15, 1.13], [-2.9, 1.2], [-2.5, 1.31], [-2.0, 1.37], [-1.7, 1.38], [0.6, 1.38], [1.2, 1.5], [1.9, 1.62], [3.0, 1.7], [zb, 1.78], [zt, 1.84], [ze, 1.86]]);
  const NN = keyed([[-3.15, 2.2], [-2.0, 3], [0.6, 3], [1.9, 2]]);
  const zs = [n0, -3.15, -2.9, -2.5, -2.0, -1.7, -1.62, -0.78, -0.7, -0.55, 0.42, 0.6, 1.2, 1.9, 2.6, 3.0, (3.0 + zb) / 2, zb, (zb + zt) / 2, zt, ze]; const nu = zs.length; const P = new Float32Array(nu * NR * 3);
  // Glass: the windscreen with its chin windows and an eyebrow strip over the crew's heads (so the pilot sees up and
  // forward, not a roof), and a window in each door and each rear quarter.
  const glassAt = (z: number, j: number) => (z < -1.7 && z > -3.15 && ((j >= 4 && (j < 7 || z < -2.0)) || (j >= 2 && j <= 3 && z < -2.5))) || (j >= 4 && j <= 5 && ((z > -1.62 && z < -0.78) || (z > -0.55 && z < 0.42)));
  const pt = (z: number, j: number): V3 => { const t = -Math.PI / 2 + (j * Math.PI) / (NR - 1), e = 2 / NN(z), c = Math.cos(t), s = Math.sin(t); return [j === 0 || j === NR - 1 ? 0 : A(z) * Math.pow(Math.abs(c), e), CY(z) + Bh(z) * Math.sign(s) * Math.pow(Math.abs(s), e), z]; };
  for (let i = 0; i < nu; i++) for (let j = 0; j < NR; j++) { const p = pt(zs[i], j); P.set(p, (i * NR + j) * 3); }
  Sculpt.loft(P, nu, NR, (i, j) => {
    const z = (zs[i] + zs[i + 1]) / 2; B.tag(z > 2.6 ? T.tail : 0); G.tag(0);
    if (glassAt(z, j)) return G;
    if (z < 1.9) return B.ink(j <= 1 ? BELLY : j === 3 ? BAND : UPPER);
    return B.ink(j === 3 || j === 4 ? BAND : UPPER);
  });
  // the same skin again, facing inwards and a touch smaller: cabin walls for the cockpit camera
  const nc = zs.indexOf(0.6) + 1; const Q = new Float32Array(nc * NR * 3);
  for (let i = 0; i < nc; i++) for (let j = 0; j < NR; j++) { const p = pt(zs[i], NR - 1 - j); Q.set([p[0] * 0.975, CY(zs[i]) + (p[1] - CY(zs[i])) * 0.975, p[2]], (i * NR + j) * 3); }
  Sculpt.loft(Q, nc, NR, (i, jr) => {
    const z = (zs[i] + zs[i + 1]) / 2, j = NR - 2 - jr; if (i === 0) return null;
    if (glassAt(z, j)) return null;
    return B.tag(0).ink(j <= 1 ? 0x1c1e21 : 0x7d7c74, SURF.matte);
  });
  // door seams and a centre post, on the right half
  B.tag(0).ink(DARK, SURF.matte).decal();
  for (const z of [-1.7, -0.65]) for (let j = 1; j < 6; j++) { const a = pt(z - 0.012, j), b = pt(z + 0.012, j), c = pt(z + 0.012, j + 1), e = pt(z - 0.012, j + 1); B.face([[a[0] + 0.004, a[1], a[2]], [b[0] + 0.004, b[1], b[2]], [c[0] + 0.004, c[1], c[2]], [e[0] + 0.004, e[1], e[2]]], 1, 0, 0); }
  B.decal(false).ink(CHROME, SURF.chrome).box(0.02, 0.03, 0.14, xf(0.91, 1.2, -0.92)); // door handle
  B.ink(0xaab2b8, SURF.lamp + L.navR).rbox(0.05, 0.07, 0.12, 0.02, xf(0.915, 1.42, 0.3)); // nav lamp: clear lens, green on this side, red on the mirrored one
  // skids (right), cross tubes reach the belly
  B.ink(DARK, SURF.satin).tube([[sk.x, 0.34, sk.z0 - 0.32], [sk.x, 0.1, sk.z0 - 0.08], [sk.x, 0.05, sk.z0 + 0.2], [sk.x, 0.05, sk.z1], [sk.x, 0.08, sk.z1 + 0.22]], 0.05, 6);
  for (const z of [-1.3, 0.75]) B.ink(STEEL, SURF.satin).tube([[sk.x, 0.07, z], [sk.x - 0.12, 0.36, z], [sk.x - 0.5, 0.62, z], [0, 0.66, z]], 0.038, 6);
  B.ink(DARK, SURF.matte).box(0.16, 0.02, 0.9, xf(sk.x + 0.02, 0.105, -1.1)); // step
  // cabin: seats (right one; mirrored), floor, bulkhead
  const s0 = d.seats[1] ?? { x: 0.35, y: 0.98, z: -1.2 }; const sx = Math.abs(s0.x);
  B.ink(0x2f3338, SURF.matte).rbox(0.46, 0.13, 0.46, 0.04, xf(sx, s0.y - 0.065, s0.z)).rbox(0.46, 0.72, 0.1, 0.04, xf(sx, s0.y + 0.33, s0.z + 0.27, 0.12)).ink(BAND, SURF.matte).box(0.3, 0.14, 0.02, xf(sx, s0.y + 0.52, s0.z + 0.2, 0.12));
  B.ink(STEEL, SURF.satin).box(0.36, 0.26, 0.36, xf(sx, s0.y - 0.26, s0.z)).tube([[sx, 0.66, s0.z - 0.38], [sx, 1.08, s0.z - 0.3]], 0.016, 5).tube([[sx - 0.27, 0.7, s0.z + 0.1], [sx - 0.27, 0.92, s0.z - 0.18]], 0.016, 5); // seat base, cyclic, collective
  B.ink(0x1c1e21, SURF.matte).face([[0, 0.655, -2.95], [0.8, 0.655, -2.6], [0.84, 0.655, 0.58], [0, 0.655, 0.58]], 0, 1, 0).ink(0x8b8a82, SURF.matte).face([[0, 0.66, 0.58], [0.86, 0.66, 0.58], [0.86, 2.05, 0.58], [0, 2.05, 0.58]], 0, 0, -1);
  B.ink(0x121416, SURF.satin).rbox(0.14, 0.42, 0.6, 0.04, xf(0.06, 0.86, -1.86)); // centre pedestal (half), below the sight lines
  // ---- mirror the right half; the left nav lamp is the red one
  B.mirror(0, undefined, (c) => (c === SURF.lamp + L.navR ? SURF.lamp + L.navL : c)); G.mirror(0);
  // the instruments are a binnacle in front of the PILOT only, on a slim column: the gunner's side and the space either
  // side of it stay open down to the chin windows, which is where a pilot looks to land
  const px = d.seats[0]?.x ?? -0.35; B.ink(0x121416, SURF.satin).rbox(0.66, 0.3, 0.22, 0.06, xf(px - 0.08, 1.2, -2.13)).rbox(0.16, 0.5, 0.12, 0.04, xf(px - 0.08, 0.86, -2.16));
  B.ink(UPPER).tube([pt(-2.95, 8), pt(-2.5, 8), pt(-2.0, 8)], 0.028, 5); // windscreen centre post
  // ---- engine cowling, mast, hub
  const hub = rot.hub; const top = hub[1] - 0.5;
  B.ink(UPPER).rbox(0.92, top - 2.02, 2.7, 0.2, xf(0, (top + 2.02) / 2, 0.45), 2); B.ink(DARK, SURF.matte).box(0.6, 0.2, 0.02, xf(0, top - 0.17, -0.905)); // intake
  for (let i = 0; i < 4; i++) B.ink(DARK, SURF.matte).box(0.02, 0.05, 0.5, xf(0.462, top - 0.14 - i * 0.07, 0.9)).box(0.02, 0.05, 0.5, xf(-0.462, top - 0.14 - i * 0.07, 0.9)); // cooling louvres
  B.ink(STEEL, SURF.chrome).tube([[0.2, top - 0.2, 1.6], [0.26, top - 0.1, 1.86], [0.28, top + 0.02, 2.02]], 0.07, 8).ink(0x0b0b0d, SURF.matte).cyl(0.055, 0.055, 0.02, 8, xf(0.281, top + 0.022, 2.025, 0.9));
  B.ink(STEEL, SURF.satin).cyl(0.06, 0.07, hub[1] - top + 0.02, 8, xf(hub[0], (hub[1] + top) / 2, hub[2])).cyl(0.2, 0.2, 0.03, 12, xf(hub[0], top + 0.2, hub[2]));
  B.ink(0xb3261b, SURF.lamp + L.beacon).rbox(0.09, 0.09, 0.09, 0.035, xf(0, top + 0.045, 1.45));
  // ---- tail: fin, stabiliser, skid, gearbox, tail lamp (all tagged so a crash takes them with the boom)
  B.tag(T.tail);
  const prism = (poly: [number, number][], x0: number, x1: number) => { const a = poly.map(([z, y]): V3 => [x0, y, z]), b = poly.map(([z, y]): V3 => [x1, y, z]); B.face(a, -1, 0, 0).face(b, 1, 0, 0); for (let i = 0; i < poly.length; i++) { const j = (i + 1) % poly.length; const ny = poly[j][0] - poly[i][0], nz = -(poly[j][1] - poly[i][1]); B.face([a[i], a[j], b[j], b[i]], 0, -ny, -nz); } };
  const fy = HELI_SHAPE.finTop, zf = (z: number) => z + e; // the fin's leading edge starts behind the main disc: 5.5 m against a 5.2 m blade
  B.ink(UPPER); prism([[zf(4.7), 1.9], [zf(5.2), fy], [zf(5.72), fy], [zf(5.52), 1.8]], -0.035, 0.035); B.ink(BAND); prism([[zf(5.2 - 0.139), fy - 0.3], [zf(5.2), fy], [zf(5.72), fy], [zf(5.67), fy - 0.3]], -0.04, 0.04);
  B.ink(UPPER); prism([[zf(4.95), 1.74], [zf(5.5), 1.74], [zf(5.44), 1.38], [zf(5.25), 1.38]], -0.025, 0.025); B.ink(DARK, SURF.satin).tube([[0, 1.4, zf(5.3)], [0, 1.22, zf(5.52)]], 0.018, 4);
  const zst = tz - 1.5; B.ink(UPPER).rbox(1.7, 0.04, 0.42, 0.018, xf(0, 1.8, zst)).ink(BAND).box(0.03, 0.36, 0.46, xf(0.86, 1.82, zst)).box(0.03, 0.36, 0.46, xf(-0.86, 1.82, zst));
  const th = rot.tailHub; B.ink(STEEL, SURF.satin).ball(0.11, 8, 6, xf(th[0] + 0.2, th[1], th[2])).cyl(0.035, 0.035, 0.22, 6, xf(th[0] + 0.08, th[1], th[2], 0, 0, Math.PI / 2));
  B.ink(0xdfe6ea, SURF.lamp + L.navT).rbox(0.06, 0.06, 0.07, 0.02, xf(0, 1.86, ze + 0.03));
  // registration on the boom, between two of its stations so the line of letters lies along one straight run of skin
  const zc = (3.0 + zb) / 2; B.decal();
  for (const s of [-1, 1]) { const z0 = zc + 0.42 * s, z1 = zc - 0.42 * s, ux: V3 = [s * (A(z1) - A(z0)) , CY(z1) - CY(z0), z1 - z0], ul = Math.hypot(ux[0], ux[1], ux[2]); B.ink(DARK, SURF.paint).text('DR-208', [s * ((A(z0) + A(z1)) / 2 + 0.01), (CY(z0) + CY(z1)) / 2 + 0.01, zc], [ux[0] / ul, ux[1] / ul, ux[2] / ul], [0, 1, 0], 0.023); }
  B.tag(0).decal(false);
  // ---- searchlight and landing lamp under the nose, turret ring and ball
  for (const s of [-1, 1]) { B.ink(DARK, SURF.satin).cyl(0.085, 0.07, 0.12, 10, xf(s * 0.46, 0.66, -2.42, Math.PI / 2 - 0.45)); B.ink(0xc9d3dc, SURF.lamp + L.search).cyl(0.075, 0.075, 0.02, 10, xf(s * 0.46, 0.633, -2.474, Math.PI / 2 - 0.45)); }
  B.ink(0xf4ead2, SURF.lamp + L.dome).box(0.16, 0.02, 0.2, xf(0, 2.1, -1.15));
  const gp = gun.pivot; B.ink(DARK, SURF.satin).cyl(0.17, 0.2, Math.max(0.05, CY(gp[2]) - Bh(gp[2]) - gp[1] - 0.05), 12, xf(gp[0], (CY(gp[2]) - Bh(gp[2]) + gp[1] + 0.05) / 2, gp[2])).ink(STEEL, SURF.satin).ball(0.175, 12, 8, xf(gp[0], gp[1], gp[2]));
  B.ink(0x3a3d42, SURF.satin).tube([[gp[0] + 0.1, gp[1] + 0.1, gp[2] + 0.1], [gp[0] + 0.24, gp[1] + 0.16, gp[2] + 0.3], [gp[0] + 0.2, CY(gp[2] + 0.5) - Bh(gp[2] + 0.5) + 0.02, gp[2] + 0.5]], 0.045, 5, undefined, 0.5); // ammunition chute
  // ---- the gun itself (pitch frame: origin on the pivot, barrel along -Z)
  const bl = gun.barrel;
  GUN.ink(DARK, SURF.satin).box(0.05, 0.16, 0.2, xf(0.16, 0, -0.02)).box(0.05, 0.16, 0.2, xf(-0.16, 0, -0.02)).rbox(0.2, 0.17, 0.5, 0.04, xf(0, -0.02, -0.12)).cyl(0.02, 0.02, 0.42, 6, xf(0, 0, 0, 0, 0, Math.PI / 2));
  for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2 + 0.5; GUN.ink(0x2c2f33, SURF.chrome).cyl(0.016, 0.016, bl - 0.3, 6, xf(Math.cos(a) * 0.034, -0.02 + Math.sin(a) * 0.034, -(0.3 + bl) / 2, Math.PI / 2)); }
  GUN.ink(STEEL, SURF.satin).cyl(0.06, 0.06, 0.035, 10, xf(0, -0.02, -0.45, Math.PI / 2)).cyl(0.06, 0.06, 0.035, 10, xf(0, -0.02, -bl + 0.07, Math.PI / 2)).ink(0x0b0b0d, SURF.matte).cyl(0.045, 0.058, 0.07, 10, xf(0, -0.02, -bl - 0.0, Math.PI / 2), true);
  GUN.ink(DARK, SURF.satin).rbox(0.09, 0.07, 0.16, 0.02, xf(0, 0.1, -0.1)); GUN.ink(0x2d5f8a, SURF.chrome).cyl(0.03, 0.03, 0.012, 8, xf(0, 0.1, -0.186, Math.PI / 2)); // sight
  // ---- main rotor (hub frame, +Y up the mast): blade k lies along azimuth k * 120 degrees from aft; tagged 1..3
  const Rr = rot.radius; R.ink(STEEL, SURF.satin).cyl(0.16, 0.16, 0.12, 12, xf(0, 0.02, 0)).cyl(0.09, 0.05, 0.14, 8, xf(0, 0.13, 0));
  for (let k = 0; k < rot.blades; k++) {
    const a = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * ((Math.PI * 2) / rot.blades), sa = Math.sin(a), ca = Math.cos(a); const at = (r: number, y = 0): V3 => [sa * r, 0.02 + y - 0.1 * (r / Rr) ** 2, ca * r];
    R.tag(k + 1).ink(STEEL, SURF.satin).tube([at(0.12), at(0.55)], 0.045, 6);
    R.ink(0x25282c, SURF.satin).tube([at(0.5), at(0.8), at(Rr * 0.6), at(Rr - 0.42)], [0.016, 0.02, 0.02, 0.018], 6, undefined, 7.5);
    R.ink(0xf2b20a, SURF.paint).tube([at(Rr - 0.42), at(Rr - 0.08), at(Rr)], [0.018, 0.017, 0.008], 6, undefined, 7.5);
  }
  R.tag(0);
  // ---- tail rotor (hub frame, axis along X)
  TR.ink(STEEL, SURF.satin).cyl(0.05, 0.05, 0.12, 8, xf(0, 0, 0, 0, 0, Math.PI / 2));
  for (const s of [-1, 1]) { TR.ink(0x25282c, SURF.satin).tube([[0, s * 0.05, 0], [0, s * (rot.tailRadius - 0.16), 0]], 0.012, 6, undefined, 5.5); TR.ink(0xf2b20a, SURF.paint).tube([[0, s * (rot.tailRadius - 0.16), 0], [0, s * rot.tailRadius, 0]], [0.012, 0.006], 6, undefined, 5.5); }
  // ---- booster for a six-inch crew: a stack of seat cushions (unit height)
  for (let i = 0; i < 4; i++) K.ink(i % 2 ? BAND : 0x3a4046, SURF.matte).rbox(0.36, 0.235, 0.36, 0.06, xf(0, 0.125 + i * 0.25, 0, 0, (i - 1.5) * 0.1));
  return { B, G, R, TR, GUN, K, panel: { x: px - 0.08, y: 1.22, z: -2.0 }, navTail: [0, 1.86, ze + 0.1] as V3, boomEnd: ze };
}

/** The blur a spinning rotor leaves: a disc of radial streaks, opaque nowhere. Vertex colour carries alpha. */
function discGeometry(radius: number, streaks: number, axisX: boolean): THREE.BufferGeometry {
  const seg = 48; const rings: [number, number, number, number, number][] = [[0.06, 0.1, 0.1, 0.11, 0.0], [0.5, 0.1, 0.1, 0.11, 0.2], [0.9, 0.1, 0.1, 0.11, 0.26], [0.925, 0.85, 0.62, 0.05, 0.46], [0.99, 0.85, 0.62, 0.05, 0.4], [1.0, 0.85, 0.62, 0.05, 0.0]];
  const pos: number[] = [], col: number[] = [], nrm: number[] = [];
  const V = (ri: number, k: number) => { const [r, cr, cg, cb, al] = rings[ri]; const f = (k / seg) * Math.PI * 2; const streak = 0.55 + 0.45 * Math.pow(Math.abs(Math.cos((f * streaks) / 2)), 6); const x = Math.sin(f) * r * radius, z = Math.cos(f) * r * radius; if (axisX) { pos.push(0, x, z); nrm.push(1, 0, 0); } else { pos.push(x, 0, z); nrm.push(0, 1, 0); } col.push(cr, cg, cb, al * streak); };
  for (let k = 0; k < seg; k++) for (let i = 0; i < rings.length - 1; i++) { V(i, k); V(i + 1, k); V(i + 1, k + 1); V(i, k); V(i + 1, k + 1); V(i, k + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nrm), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 4)); g.computeBoundingSphere(); return g;
}

export class Helicopter extends VehicleBase {
  readonly kind: VehicleKind = 'heli';
  private tiltNode = new THREE.Object3D(); private rotor = new THREE.Object3D(); private tailNode = new THREE.Object3D(); private tail = new THREE.Object3D(); private gunYaw = new THREE.Object3D(); private gunPitch = new THREE.Object3D();
  private bladeMat: THREE.MeshStandardMaterial; private discMat: THREE.MeshStandardMaterial; private panelMat: THREE.MeshStandardMaterial; private blades: THREE.Mesh; private tailBlades: THREE.Mesh; private disc: THREE.Mesh; private tailDisc: THREE.Mesh;
  private bladeDeform: Deform; private tailPose = new PartPose(); private canvas: HTMLCanvasElement | null = null; private ctx: CanvasRenderingContext2D | null = null; private panelTex: THREE.CanvasTexture | null = null;
  private spool = 0; private angle = 0.35; private crashed = 0; private unfold = 1; private clock = 0; private panelAt = -1; private panelDirty = true; private inst = { alt: 0, speed: 0, rpm: 0 }; private gunA = { yaw: 0, pitch: 0 };
  private gunWant = 0; private gunFloor: number; private navTail: V3; private boomEnd: number;

  constructor(dims: VehicleDims = HELI_DIMS) {
    super(dims); const b = buildHeli(dims); const rot = dims.rotor!, gun = dims.gun!; this.gunFloor = gun.pitchMinLanded; this.navTail = b.navTail; this.boomEnd = b.boomEnd;
    this.mesh(b.B, this.body, 'body', this.mat, true); this.mesh(b.G, this.body, 'glass', this.glassMat, true).renderOrder = 2; this.glassMat.opacity = 0.3; this.glassMat.side = THREE.DoubleSide;
    this.bladeMat = this.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 })); this.bladeMat.name = 'heli-blades';
    this.discMat = this.own(new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.7, metalness: 0, opacity: 0 })); this.discMat.name = 'heli-rotor-blur';
    // main rotor: tilt (cyclic) -> spin -> blades + disc
    this.tiltNode.position.set(rot.hub[0], rot.hub[1], rot.hub[2]); this.tiltNode.add(this.rotor); this.body.add(this.tiltNode);
    this.blades = this.mesh(b.R, this.rotor, 'rotor-blades', this.bladeMat); this.bladeDeform = new Deform(this.blades.geometry, Uint8Array.from(b.R.tags));
    const dg = discGeometry(rot.radius, rot.blades, false), tg = discGeometry(rot.tailRadius, 2, true); this.geos.push(dg, tg);
    this.disc = new THREE.Mesh(dg, this.discMat); this.disc.name = 'rotor-disc'; this.disc.position.y = -0.04; this.disc.renderOrder = 3; this.rotor.add(this.disc);
    this.tailNode.position.set(rot.tailHub[0], rot.tailHub[1], rot.tailHub[2]); this.tailNode.add(this.tail); this.body.add(this.tailNode);
    this.tailBlades = this.mesh(b.TR, this.tail, 'tail-rotor-blades', this.bladeMat); this.tailDisc = new THREE.Mesh(tg, this.discMat); this.tailDisc.name = 'tail-rotor-disc'; this.tailDisc.renderOrder = 3; this.tail.add(this.tailDisc);
    // turret: yaw about the mast axis, then pitch
    this.gunYaw.position.set(gun.pivot[0], gun.pivot[1], gun.pivot[2]); this.gunYaw.add(this.gunPitch); this.body.add(this.gunYaw); this.mesh(b.GUN, this.gunPitch, 'gun');
    // instrument panel: its own small lit texture
    if (typeof document !== 'undefined') { this.canvas = document.createElement('canvas'); this.canvas.width = 512; this.canvas.height = 160; this.ctx = this.canvas.getContext('2d'); if (this.ctx) { this.panelTex = new THREE.CanvasTexture(this.canvas); this.panelTex.colorSpace = THREE.SRGBColorSpace; this.panelTex.anisotropy = 4; this.textures.push(this.panelTex); } }
    this.panelMat = this.own(new THREE.MeshStandardMaterial({ color: this.panelTex ? 0x30343a : 0x0d1012, map: this.panelTex, emissive: 0xffffff, emissiveMap: this.panelTex, emissiveIntensity: 0, roughness: 0.5, metalness: 0 })); this.panelMat.name = 'heli-panel';
    const pg = new THREE.PlaneGeometry(0.56, 0.175); this.geos.push(pg); const pm = new THREE.Mesh(pg, this.panelMat); pm.name = 'instrument-panel'; pm.position.set(b.panel.x, b.panel.y, b.panel.z); pm.rotation.x = -0.12; this.body.add(pm);
    this.boosterGeo = b.K.build(); this.geos.push(this.boosterGeo); this.addSeats();
    // anchors
    const A = (n: string, p: THREE.Object3D, x: number, y: number, z: number, yaw = 0, pitch = 0, color?: number, k: 'point' | 'spot' = 'point', intensity = 0.8, distance = 8) => this.anchor(n, p, x, y, z, yaw, pitch, color === undefined ? undefined : { kind: k, color, intensity, distance, angle: k === 'spot' ? 0.4 : undefined });
    A('searchlight', this.body, 0.46, 0.6, -2.5, 0, -0.45, 0xeaf2ff, 'spot', 90, 140); A('nav_l', this.body, -0.95, 1.42, 0.3, Math.PI / 2, 0, 0xff2010); A('nav_r', this.body, 0.95, 1.42, 0.3, -Math.PI / 2, 0, 0x20ff50); A('nav_tail', this.body, b.navTail[0], b.navTail[1], b.navTail[2], Math.PI, 0, 0xffffff);
    A('beacon', this.body, 0, rot.hub[1] - 0.4, 1.45, 0, 0, 0xff2010, 'point', 2, 14); A('interior', this.body, 0, 2.0, -1.15, 0, 0, 0xffe2b0, 'point', 0.7, 3);
    A('gun', this.gunYaw, 0, 0, 0); A('muzzle', this.gunPitch, 0, -0.02, -gun.barrel - 0.04); A('camera_gun', this.gunPitch, 0, 0.14, -0.2); A('camera_cockpit', this.body, dims.seats[0]?.x ?? -0.35, 1.62, (dims.seats[0]?.z ?? -1.2) + 0.12, 0, -0.1);
    A('rotor_hub', this.tiltNode, 0, 0, 0); A('tail_rotor', this.tailNode, 0, 0, 0, Math.PI / 2); A('exhaust', this.body, 0.28, rot.hub[1] - 0.46, 2.06, Math.PI, 0.5); A('smoke', this.body, 0, rot.hub[1] - 0.5, 0.9);
    A('skid_l', this.group, -dims.skids!.x, 0, (dims.skids!.z0 + dims.skids!.z1) / 2); A('skid_r', this.group, dims.skids!.x, 0, (dims.skids!.z0 + dims.skids!.z1) / 2); A('door_l', this.body, -1.0, 1.2, -1.15, Math.PI / 2); A('door_r', this.body, 1.0, 1.2, -1.15, -Math.PI / 2);
    this.pose = (p, n, tag) => {
      const D = this.damage; let w = 0; const x = p.x, y = p.y, z = p.z, s = Math.sign(x) || 1;
      const wf = D.front * smooth(-1.6, -3.2, z), wr = D.rear * smooth(1.2, this.boomEnd, z), ws = (s < 0 ? D.left : D.right) * smooth(0.3, 0.9, Math.abs(x)) * (1 - smooth(1.0, 2.2, z));
      // each push leaves out the axis it moves along: the seams and letters lying a few millimetres off the skin get exactly the skin's own push
      if (wf > 0.001) { p.z += wf * (0.3 + 0.15 * dent(x, y, 0)); p.y += wf * 0.06 * dent(z, x, 0, 1.7); w = wf; }
      if (ws > 0.001) { p.x -= s * ws * (0.14 + 0.1 * dent(z, y, 0)); w = Math.max(w, ws); }
      if (wr > 0.001) { p.x += wr * 0.08 * dent(z, y, 0, 0.7); p.y += wr * 0.07 * dent(0, z, 0, 1.1); w = Math.max(w, wr); }
      if (tag === T.tail && this.crashed > 0) { const k = this.crashed * smooth(2.6, 3.1, z + 0.5) * 0.06; p.x += k * dent(y, z, 0, 3); p.y += k * dent(z, 0, y, 3); this.tailPose.apply(p, n); w = Math.max(w, this.crashed * (1 - smooth(2.6, 3.4, z)) * 0.8); }
      return w;
    };
    this.applyLights(); this.repose(); this.poseBlades(); this.applyRotor(); this.drawPanel();
  }

  /** spool 0..1 = fraction of flight rpm. `phase` (rad) sets the blade position outright - for replays and screenshots. */
  setRotor(spool: number, phase?: number) { this.spool = clamp(fin(spool, this.spool), 0, 1); if (typeof phase === 'number' && Number.isFinite(phase)) this.angle = phase; this.applyRotor(); }
  /** Lean of the rotor disc relative to the mast (rad): pitch positive = front edge up, roll positive = right edge up. Clamped to dims.rotor.tilt. */
  setRotorTilt(pitch: number, roll: number) { const m = this.dims.rotor!.tilt; this.tiltNode.rotation.set(clamp(fin(pitch, 0), -m, m), 0, clamp(fin(roll, 0), -m, m)); }
  /** Turret aim in the airframe's frame: yaw 0 = nose, positive left; pitch positive up. Clamped to the mount's arc. */
  setGun(yaw: number, pitch: number) {
    const g = this.dims.gun!; this.gunA.yaw = clamp(fin(yaw, this.gunA.yaw), -g.yawLimit, g.yawLimit); this.gunWant = clamp(fin(pitch, this.gunWant), g.pitchMin, g.pitchMax);
    this.gunA.pitch = Math.min(g.pitchMax, Math.max(this.gunWant, this.gunFloor)); this.gunYaw.rotation.y = this.gunA.yaw; this.gunPitch.rotation.x = this.gunA.pitch;
  }
  /** The angles the gun is DRAWN at: the request, limited by the mount's arc and by the ground under it. */
  get gunAim(): Readonly<{ yaw: number; pitch: number }> { return this.gunA; }
  /**
   * How far the skids are above whatever is under the turret (m; 0 = landed, which is how a helicopter starts). The
   * drawn gun cannot depress into the ground: on the skids it stops at dims.gun.pitchMinLanded, and it gets its full
   * arc back about 0.7 m up. setInstruments feeds this from its altitude, so a caller that keeps the panel fed need
   * not call it; one that never does either has a gun that stays above the horizon line of a parked aircraft.
   */
  setGroundClearance(m: number) {
    const g = this.dims.gun!, h = Math.max(0, fin(m, 0)), k = (g.pivot[1] + h - HELI_SHAPE.gunHead - 0.03) / g.reach; const f = k >= 1 ? g.pitchMin : Math.max(g.pitchMin, -Math.asin(Math.max(0, k)));
    if (f !== this.gunFloor) { this.gunFloor = f; this.setGun(this.gunA.yaw, this.gunWant); }
  }
  /** Altitude above ground (m), air speed (m/s), rotor speed 0..1. The panel repaints at most ten times a second (from tick), or at once with `now`. The altitude also frees the gun's depression (setGroundClearance). */
  setInstruments(altitude: number, speed: number, rpm: number, now = false) { this.inst.alt = fin(altitude, this.inst.alt); this.inst.speed = fin(speed, this.inst.speed); this.inst.rpm = clamp(fin(rpm, this.inst.rpm), 0, 1.2); this.panelDirty = true; this.setGroundClearance(this.inst.alt); if (now) this.drawPanel(); }
  /** 0 = airworthy .. 1 = wreck: the tail boom snaps and hangs, the blades bend and one shears off. Rotors stop. */
  setCrashed(v: number | boolean) { const c = Math.round(clamp(v === true ? 1 : v === false ? 0 : fin(v, this.crashed), 0, 1) * 16) / 16; if (c === this.crashed) return; this.crashed = c; this.poseTail(); this.repose(); this.poseBlades(); this.applyRotor(); }
  get crash() { return this.crashed; }

  private poseTail() {
    const c = this.crashed; this.tailPose.set(0, 1.66, 2.75, 0.33 * c, 0.3 * c, 0.12 * c, 0, -0.1 * c, 0.05 * c); // the boom hangs until its skid is on the ground, no further
    const th = this.dims.rotor!.tailHub; this.tailNode.position.set(th[0], th[1], th[2]); this.tailNode.quaternion.identity();
    if (this.tailPose.active) { this.tailNode.position.applyMatrix4(this.tailPose.m); this.tailNode.quaternion.setFromRotationMatrix(this.tailPose.m); }
    const nt = this.anchors.nav_tail; if (nt) { nt.position.set(this.navTail[0], this.navTail[1], this.navTail[2]); if (this.tailPose.active) nt.position.applyMatrix4(this.tailPose.m); }
  }
  private poseBlades() {
    const c = this.crashed, R = this.dims.rotor!.radius, fold = 1 - this.unfold, n = this.dims.rotor!.blades; const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    this.bladeDeform.apply((p, nn, tag) => {
      if (!tag) return 0; const k = tag - 1; const r = Math.hypot(p.x, p.z), u = r / R; let w = 0;
      if (c > 0) {
        if (k === 0) { p.y -= c * 1.5 * u * u; w = c; } // one droops to the ground
        else if (k === 1) { if (u > 0.55) { p.y += c * (u - 0.55) * 2.2; w = c; } } // one is kinked upwards
        else if (u > 0.4) { const s = 1 - c * (1 - 0.4 / u); p.x *= s; p.z *= s; p.y -= c * 0.25; w = c; } // one sheared off short
      }
      if (fold > 0) { const a = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * ((Math.PI * 2) / n); q.setFromAxisAngle(up, -a * fold); p.applyQuaternion(q); nn.applyQuaternion(q); }
      return w;
    });
  }
  private applyRotor() {
    const live = this.crashed > 0.5 ? 0 : this.spool; const blur = smooth(0.3, 0.75, live) * this.unfold;
    this.rotor.rotation.y = this.angle; this.tail.rotation.x = this.angle * 5.2;
    this.bladeMat.opacity = 1 - blur; const tr = blur > 0.001; if (this.bladeMat.transparent !== tr) { this.bladeMat.transparent = tr; this.bladeMat.needsUpdate = true; }
    this.blades.visible = this.tailBlades.visible = blur < 0.995; this.disc.visible = this.tailDisc.visible = blur > 0.005; this.discMat.opacity = blur;
  }
  protected applyLights() {
    const s = this.lights; const blink = this.clock % 1.2 < 0.18 ? 1 : 0.06;
    this.lamps.set(L.navL, 0xff1a0c, 4 * s.sign * (1 - s.damageLeft)); this.lamps.set(L.navR, 0x18ff48, 4 * s.sign * (1 - s.damageRight)); this.lamps.set(L.navT, 0xffffff, 3.5 * s.sign);
    this.lamps.set(L.beacon, 0xff1a0c, 7 * s.sign * blink); this.lamps.set(L.search, 0xeaf2ff, 7.5 * s.head); this.lamps.set(L.dome, 0xffe2b0, 2 * s.interior);
    if (this.panelMat) this.panelMat.emissiveIntensity = this.panelTex ? 0.35 + 0.9 * Math.max(s.sign, s.interior) : 0;
    const b = this.anchors.beacon; if (b) b.userData.level = s.sign * blink; // the lighting system can read the blink instead of re-deriving it
  }
  protected applyDamage() { super.applyDamage(); this.glassMat.opacity = Math.min(this.glassMat.opacity, 0.62); this.anchors.smoke.userData.amount = Math.max(this.crashed, smooth(0.4, 1, Math.max(this.damage.front, this.damage.rear, this.damage.left, this.damage.right))); }
  protected deployParts(t: number) { const u = Math.round(smooth(0.72, 1, t) * 24) / 24; if (u !== this.unfold) { this.unfold = u; this.poseBlades(); this.applyRotor(); } }

  tick(dt: number) {
    super.tick(dt); dt = clamp(fin(dt, 0), 0, 0.1); this.clock += dt;
    if (this.crashed <= 0.5 && this.spool > 0 && dt > 0) { this.angle = (this.angle + this.spool * this.dims.rotor!.maxRpm * (Math.PI / 30) * dt) % (Math.PI * 2 * 5); this.rotor.rotation.y = this.angle; this.tail.rotation.x = this.angle * 5.2; }
    if (this.lights.sign > 0) this.applyLights(); // beacon blink
    if (this.panelDirty && this.clock - this.panelAt >= 0.1) this.drawPanel();
  }
  /** Three dials - ALT m, SPEED mph, ROTOR % - with the number under each, and a ROTOR LOW warning. */
  private drawPanel() {
    this.panelDirty = false; this.panelAt = this.clock; const g = this.ctx; if (!g || !this.canvas || !this.panelTex) return; const W = this.canvas.width, H = this.canvas.height;
    g.fillStyle = '#06080a'; g.fillRect(0, 0, W, H); g.textAlign = 'center'; g.textBaseline = 'middle';
    const mph = Math.abs(this.inst.speed) * 2.23694, pct = this.inst.rpm * 100;
    const dial = (cx: number, label: string, frac: number, text: string, hot: boolean) => {
      const cy = 66, r = 54; g.lineWidth = 5; g.strokeStyle = '#2c3a40'; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = '#8fd8cc'; g.lineWidth = 3; for (let i = 0; i <= 10; i++) { const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5; g.beginPath(); g.moveTo(cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4)); g.lineTo(cx + Math.cos(a) * (r - (i % 5 ? 11 : 17)), cy + Math.sin(a) * (r - (i % 5 ? 11 : 17))); g.stroke(); }
      const a = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5; g.strokeStyle = hot ? '#ff5a3c' : '#ffd45a'; g.lineWidth = 6; g.lineCap = 'round'; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * (r - 14), cy + Math.sin(a) * (r - 14)); g.stroke();
      g.fillStyle = '#9fb7b6'; g.font = '600 15px monospace'; g.fillText(label, cx, cy + 26); g.fillStyle = hot ? '#ff5a3c' : '#e9fff9'; g.font = '700 30px monospace'; g.fillText(text, cx, 140);
    };
    dial(86, 'ALT m', (this.inst.alt % 1000) / 1000, String(Math.max(0, Math.round(this.inst.alt))), false); dial(256, 'SPEED mph', mph / 160, String(Math.round(mph)), false); dial(426, 'ROTOR %', pct / 120, String(Math.round(pct)), pct < 85);
    if (pct < 85) { g.fillStyle = '#ff5a3c'; g.font = '700 13px monospace'; g.fillText('ROTOR LOW', 341, 16); }
    this.panelTex.needsUpdate = true;
  }
  dispose() { super.dispose(); this.canvas = null; this.ctx = null; }
}
export { HELI_DIMS };
